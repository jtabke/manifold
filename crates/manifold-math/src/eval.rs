//! Expression evaluator and batch statement solver with cycle detection and gates.

use std::collections::{BTreeMap, HashMap, HashSet};

use manifold_units::{
    display, is_core_unit, lookup_unit, scale_unit_value, unit_label, Dimension, Quantity,
};

use crate::ast::{BinaryOp, CheckedConstraint, Expr, MathError, Relation, Statement};
use crate::builtins::{call_builtin, is_builtin_function, lookup_constant};
use crate::parser::{is_comment_or_blank, parse_statement};

#[derive(Debug, Clone, Default)]
pub struct Solved {
    pub statements: BTreeMap<String, Statement>,
    pub values: BTreeMap<String, Quantity>,
    pub errors: BTreeMap<String, String>,
    pub constraints: BTreeMap<String, CheckedConstraint>,
}

/// Pre-parsed statements for fast repeated scalar evaluation (e.g. 2D Feasible Maps, Back-Solve).
#[derive(Debug, Clone, Default)]
pub struct ParsedLines {
    pub statements: BTreeMap<String, Statement>,
    pub by_name: HashMap<String, String>,
    pub parse_errors: BTreeMap<String, String>,
}

/// Lightweight fast-path result skipping statement clones and boundary-note formatting.
#[derive(Debug, Clone, Default)]
pub struct FastSolved {
    pub values: BTreeMap<String, Quantity>,
    pub constraints: Vec<(String, Relation, Quantity, Quantity, bool, String)>,
    pub error_count: u32,
}

/// Parse `(id, source_line)` pairs once for reuse across many scalar evaluations.
pub fn parse_lines(lines: &[(String, String)]) -> ParsedLines {
    let mut statements = BTreeMap::new();
    let mut by_name: HashMap<String, String> = HashMap::new();
    let mut parse_errors = BTreeMap::new();

    for (id, text) in lines {
        if is_comment_or_blank(text) {
            continue;
        }
        match parse_statement(text) {
            Ok(stmt) => {
                if stmt.relation == Relation::Assign {
                    if let Some(prev_id) = by_name.get(&stmt.name) {
                        parse_errors.insert(id.clone(), format!("{} is already defined.", stmt.name));
                        parse_errors.insert(prev_id.clone(), format!("{} is defined twice.", stmt.name));
                    } else {
                        by_name.insert(stmt.name.clone(), id.clone());
                    }
                }
                statements.insert(id.clone(), stmt);
            }
            Err(err) => {
                parse_errors.insert(id.clone(), err.to_string());
            }
        }
    }

    ParsedLines {
        statements,
        by_name,
        parse_errors,
    }
}

/// Fast nominal scalar solver over pre-parsed statements (skips re-parsing and display formatting).
pub fn solve_parsed_fast(
    parsed: &ParsedLines,
    overrides: &BTreeMap<String, Quantity>,
) -> FastSolved {
    solve_parsed_fast_internal(parsed, overrides, None)
}

/// Fast correlated-draw scalar solver over pre-parsed statements (`draw_idx == 0` is nominal).
pub fn solve_parsed_fast_draw(
    parsed: &ParsedLines,
    overrides: &BTreeMap<String, Quantity>,
    draw_idx: usize,
    draw_count: usize,
    block_seed: u64,
) -> FastSolved {
    let draw = if draw_idx == 0 {
        None
    } else {
        Some(DrawConfig {
            draw_idx,
            draw_count,
            block_seed,
        })
    };
    solve_parsed_fast_internal(parsed, overrides, draw)
}

fn solve_parsed_fast_internal(
    parsed: &ParsedLines,
    overrides: &BTreeMap<String, Quantity>,
    draw: Option<DrawConfig>,
) -> FastSolved {
    let mut ctx = SolverCtx {
        statements: &parsed.statements,
        by_name: &parsed.by_name,
        overrides,
        values: BTreeMap::new(),
        errors: parsed.parse_errors.clone(),
        visiting: HashSet::new(),
        call_stack: HashSet::new(),
        call_depth: 0,
        solve_depth: 0,
        current_target: None,
        draw,
    };

    let mut constraints = Vec::new();

    for (id, stmt) in &parsed.statements {
        if ctx.errors.contains_key(id) {
            continue;
        }
        if stmt.params.is_some() {
            if ctx.has_function_cycle(&stmt.name) {
                ctx.errors.insert(
                    id.clone(),
                    format!("Circular function definition involving {}.", stmt.name),
                );
            }
            continue;
        }
        if stmt.relation == Relation::Assign {
            if let Err(err) = ctx.resolve(&stmt.name) {
                ctx.errors.insert(id.clone(), err.to_string());
            }
        } else {
            let res = (|| -> Result<(Quantity, Quantity, bool), MathError> {
                let actual = ctx.resolve(&stmt.name)?;
                let bound_seed = ctx
                    .draw
                    .map(|dc| dc.block_seed.wrapping_add(997))
                    .unwrap_or(0);
                let bound = ctx.eval_in_scope(&stmt.expression, None, bound_seed)?;
                if !actual.dimension.same(bound.dimension) {
                    return Err(MathError::Eval("Unit mismatch in constraint.".to_string()));
                }
                if actual.absolute != bound.absolute {
                    return Err(MathError::Eval("Temperature convention mismatch.".to_string()));
                }
                let pass = stmt.relation.passes(actual.value, bound.value);
                Ok((actual, bound, pass))
            })();
            match res {
                Ok((actual, bound, pass)) => {
                    constraints.push((id.clone(), stmt.relation, actual, bound, pass, stmt.raw.clone()));
                }
                Err(err) => {
                    ctx.errors.insert(id.clone(), err.to_string());
                }
            }
        }
    }

    let error_count = ctx.errors.len() as u32;
    FastSolved {
        values: ctx.values,
        constraints,
        error_count,
    }
}

/// Evaluate a single expression with a symbol resolver and optional user-function invoker.
pub fn evaluate_expr<R, F>(
    expr: &Expr,
    resolve: &mut R,
    invoke: &mut F,
) -> Result<Quantity, MathError>
where
    R: FnMut(&str) -> Result<Quantity, MathError>,
    F: FnMut(&str, &[Quantity]) -> Result<Option<Quantity>, MathError>,
{
    evaluate_expr_inner(expr, resolve, invoke, 0)
}

type DynResolver<'a> = dyn FnMut(&str) -> Result<Quantity, MathError> + 'a;
type DynInvoker<'a> = dyn FnMut(&str, &[Quantity]) -> Result<Option<Quantity>, MathError> + 'a;

fn evaluate_expr_inner(
    expr: &Expr,
    resolve: &mut DynResolver<'_>,
    invoke: &mut DynInvoker<'_>,
    solve_depth: usize,
) -> Result<Quantity, MathError> {
    match expr {
        Expr::Number(v) => {
            if !v.is_finite() {
                return Err(MathError::Eval("The number is not finite.".to_string()));
            }
            Ok(Quantity::scalar(*v))
        }
        Expr::Constant(name) => {
            let v = lookup_constant(name)
                .ok_or_else(|| MathError::Eval("Unsupported scientific constant.".to_string()))?;
            Ok(Quantity::scalar(v))
        }
        Expr::Unit(name) => {
            if name == "degC" {
                return Err(MathError::Eval(
                    "Write an absolute temperature as a number followed by °C.".to_string(),
                ));
            }
            if name == "degF" {
                return Err(MathError::Eval(
                    "Write an absolute temperature as a number followed by °F.".to_string(),
                ));
            }
            lookup_unit(name)
                .ok_or_else(|| MathError::Eval("Unsupported engineering unit.".to_string()))
        }
        Expr::Name { name, param } => {
            if name == "degC" {
                return Err(MathError::Eval(
                    "Write an absolute temperature as a number followed by °C.".to_string(),
                ));
            }
            if name == "degF" {
                return Err(MathError::Eval(
                    "Write an absolute temperature as a number followed by °F.".to_string(),
                ));
            }
            if !*param && is_core_unit(name) {
                if let Some(u) = lookup_unit(name) {
                    return Ok(u);
                }
            }
            resolve(name)
        }
        Expr::UnaryNeg(inner) => {
            let q = evaluate_expr_inner(inner, resolve, invoke, solve_depth)?;
            Ok(q.checked_neg()?)
        }
        Expr::Uncertain {
            nominal,
            spread,
            is_percent,
        } => {
            // Nominal-mode evaluation: if nominal is bare scalar and spread has a unit
            // (e.g. `1.2 ± 0.15 K/W`), adopt spread's unit for nominal.
            let nom = evaluate_expr_inner(nominal, resolve, invoke, solve_depth)?;
            let sp = evaluate_expr_inner(spread, resolve, invoke, solve_depth)?;
            if !*is_percent && nom.dimension.is_dimensionless() && !sp.dimension.is_dimensionless()
            {
                // Extract the unit scale from `spread` if it's `number * unit`
                if let Some(unit_q) = extract_trailing_unit_scale_dyn(spread, resolve, invoke)? {
                    return Ok(nom.checked_mul(unit_q)?);
                }
                return Ok(Quantity::new(nom.value, sp.dimension));
            }
            Ok(nom)
        }
        Expr::Call { name, args } => {
            if name == "solve" && args.len() == 3 {
                if solve_depth >= MAX_SOLVE_DEPTH {
                    return Err(MathError::Eval(
                        "Nested solve() depth exceeds maximum of 4.".to_string(),
                    ));
                }
                let Expr::Name { name: var_name, .. } = &args[1] else {
                    return Err(MathError::Eval(
                        "solve(residual, var, guess) requires a variable name as its second argument."
                            .to_string(),
                    ));
                };
                let guess = evaluate_expr_inner(&args[2], resolve, invoke, solve_depth)?;
                if !guess.value.is_finite() {
                    return Err(MathError::Eval(
                        "solve() initial guess must be a finite real number.".to_string(),
                    ));
                }
                if guess.absolute {
                    return Err(MathError::Eval(
                        "solve() initial guess must use Kelvin or a non-affine unit, not °C/°F."
                            .to_string(),
                    ));
                }
                let dim = guess.dimension;
                let root_x = solve_root_1d(guess.value, |x| {
                    let bound_q = Quantity {
                        value: x,
                        dimension: dim,
                        absolute: false,
                    };
                    let mut scoped_resolve = |sym: &str| {
                        if sym == var_name {
                            Ok(bound_q)
                        } else {
                            resolve(sym)
                        }
                    };
                    let r = evaluate_expr_inner(
                        &args[0],
                        &mut scoped_resolve,
                        invoke,
                        solve_depth + 1,
                    )?;
                    if !r.value.is_finite() {
                        return Err(MathError::Eval(
                            "solve() residual is not finite.".to_string(),
                        ));
                    }
                    Ok(r.value)
                })?;
                return Ok(Quantity {
                    value: root_x,
                    dimension: dim,
                    absolute: false,
                });
            }
            if name == "state" && args.len() == 2 {
                let init_q = evaluate_expr_inner(&args[0], resolve, invoke, solve_depth)?;
                let rate_q = evaluate_expr_inner(&args[1], resolve, invoke, solve_depth)?;
                validate_state_dimensions(init_q, rate_q)?;
                return Ok(init_q);
            }
            if name == "prev" && args.len() == 2 {
                return evaluate_expr_inner(&args[1], resolve, invoke, solve_depth);
            }
            let mut eval_args = Vec::with_capacity(args.len());
            for a in args {
                eval_args.push(evaluate_expr_inner(a, resolve, invoke, solve_depth)?);
            }
            if is_builtin_function(name) {
                return call_builtin(name, &eval_args);
            }
            if let Some(res) = invoke(name, &eval_args)? {
                return Ok(res);
            }
            if eval_args.len() == 1 {
                let lhs = resolve(name)?;
                return Ok(lhs.checked_mul(eval_args[0])?);
            }
            Err(MathError::Eval(format!(
                "Unsupported scientific function {name}."
            )))
        }
        Expr::Binary { op, left, right } => {
            // Handle affine °C and °F literals
            if *op == BinaryOp::Mul {
                if let Expr::Unit(u) | Expr::Name { name: u, .. } = right.as_ref() {
                    if u == "degC" {
                        let n = evaluate_expr_inner(left, resolve, invoke, solve_depth)?;
                        if !n.dimension.is_dimensionless() || n.absolute {
                            return Err(MathError::Eval(
                                "°C needs a plain numeric value.".to_string(),
                            ));
                        }
                        return Ok(Quantity::from_celsius(n.value));
                    }
                    if u == "degF" {
                        let n = evaluate_expr_inner(left, resolve, invoke, solve_depth)?;
                        if !n.dimension.is_dimensionless() || n.absolute {
                            return Err(MathError::Eval(
                                "°F needs a plain numeric value.".to_string(),
                            ));
                        }
                        return Ok(Quantity::from_fahrenheit(n.value));
                    }
                    if u == "lb" && is_signed_number(left) {
                        let n = evaluate_expr_inner(left, resolve, invoke, solve_depth)?;
                        let unit_q = lookup_unit("lb").unwrap();
                        return Ok(Quantity::new(
                            scale_unit_value(n.value, unit_q.value),
                            unit_q.dimension,
                        ));
                    }
                }
            }
            let a = evaluate_expr_inner(left, resolve, invoke, solve_depth)?;
            let b = evaluate_expr_inner(right, resolve, invoke, solve_depth)?;
            let res = match op {
                BinaryOp::Add => a.checked_add(b)?,
                BinaryOp::Sub => a.checked_sub(b)?,
                BinaryOp::Mul => a.checked_mul(b)?,
                BinaryOp::Div => a.checked_div(b)?,
                BinaryOp::Pow => a.checked_pow(b)?,
            };
            Ok(res)
        }
    }
}

/// Solve a list of `(id, source_line)` pairs with optional symbol overrides.
pub fn solve_lines(
    lines: &[(String, String)],
    overrides: &BTreeMap<String, Quantity>,
) -> Solved {
    solve_lines_internal(lines, overrides, None)
}

#[derive(Debug, Clone, Copy)]
struct DrawConfig {
    draw_idx: usize,
    draw_count: usize,
    block_seed: u64,
}

fn solve_lines_internal(
    lines: &[(String, String)],
    overrides: &BTreeMap<String, Quantity>,
    draw: Option<DrawConfig>,
) -> Solved {
    let mut statements = BTreeMap::new();
    let mut by_name: HashMap<String, String> = HashMap::new();
    let mut errors = BTreeMap::new();

    for (id, text) in lines {
        if is_comment_or_blank(text) {
            continue;
        }
        match parse_statement(text) {
            Ok(stmt) => {
                if stmt.relation == Relation::Assign {
                    if let Some(prev_id) = by_name.get(&stmt.name) {
                        errors.insert(id.clone(), format!("{} is already defined.", stmt.name));
                        errors.insert(prev_id.clone(), format!("{} is defined twice.", stmt.name));
                    } else {
                        by_name.insert(stmt.name.clone(), id.clone());
                    }
                }
                statements.insert(id.clone(), stmt);
            }
            Err(err) => {
                errors.insert(id.clone(), err.to_string());
            }
        }
    }

    let mut ctx = SolverCtx {
        statements: &statements,
        by_name: &by_name,
        overrides,
        values: BTreeMap::new(),
        errors,
        visiting: HashSet::new(),
        call_stack: HashSet::new(),
        call_depth: 0,
        solve_depth: 0,
        current_target: None,
        draw,
    };

    let mut constraints = BTreeMap::new();

    for (id, stmt) in &statements {
        if ctx.errors.contains_key(id) {
            continue;
        }
        if stmt.params.is_some() {
            if ctx.has_function_cycle(&stmt.name) {
                ctx.errors.insert(
                    id.clone(),
                    format!("Circular function definition involving {}.", stmt.name),
                );
            }
            continue;
        }
        if stmt.relation == Relation::Assign {
            if let Err(err) = ctx.resolve(&stmt.name) {
                ctx.errors.insert(id.clone(), err.to_string());
            }
        } else {
            let res = (|| -> Result<CheckedConstraint, MathError> {
                let actual = ctx.resolve(&stmt.name)?;
                let bound_seed = ctx
                    .draw
                    .map(|dc| dc.block_seed.wrapping_add(997))
                    .unwrap_or(0);
                let bound = ctx.eval_in_scope(&stmt.expression, None, bound_seed)?;
                if !actual.dimension.same(bound.dimension) {
                    let actual_u = unit_label(actual);
                    let bound_u = unit_label(bound);
                    return Err(MathError::Eval(format!(
                        "The result {} has units {}, but its limit has units {}. Check the units of {} and its inputs.",
                        stmt.name,
                        if actual_u.is_empty() { "1" } else { &actual_u },
                        if bound_u.is_empty() { "1" } else { &bound_u },
                        stmt.name
                    )));
                }
                if actual.absolute != bound.absolute {
                    return Err(MathError::Eval(format!(
                        "The result {} and its limit mix absolute temperature and a temperature difference. Use matching temperature conventions.",
                        stmt.name
                    )));
                }
                let pass = stmt.relation.passes(actual.value, bound.value);
                let boundary = comparison_detail(actual, bound, pass);
                Ok(CheckedConstraint {
                    id: id.clone(),
                    name: stmt.name.clone(),
                    relation: stmt.relation,
                    pass,
                    actual,
                    bound,
                    boundary,
                    raw: stmt.raw.clone(),
                })
            })();
            match res {
                Ok(c) => {
                    constraints.insert(id.clone(), c);
                }
                Err(err) => {
                    ctx.errors.insert(id.clone(), err.to_string());
                }
            }
        }
    }

    let SolverCtx { values, errors, .. } = ctx;
    Solved {
        statements,
        values,
        errors,
        constraints,
    }
}

fn comparison_detail(actual: Quantity, bound: Quantity, pass: bool) -> Option<String> {
    let delta = actual.value - bound.value;
    if delta == 0.0 {
        return if pass {
            None
        } else {
            Some("Equal values fail a strict limit.".to_string())
        };
    }
    let scale = actual.value.abs().max(bound.value.abs());
    if delta.abs() > 1e-3 * scale || display(actual, None) != display(bound, None) {
        return None;
    }
    let unit = if actual.absolute {
        "K".to_string()
    } else {
        unit_label(actual)
    };
    let msg = format!(
        "Rounded readings coincide. Actual {}, limit {}, actual minus limit {} {}",
        actual.value, bound.value, delta, unit
    );
    Some(msg.trim().to_string())
}

struct SolverCtx<'a> {
    statements: &'a BTreeMap<String, Statement>,
    by_name: &'a HashMap<String, String>,
    overrides: &'a BTreeMap<String, Quantity>,
    values: BTreeMap<String, Quantity>,
    errors: BTreeMap<String, String>,
    visiting: HashSet<String>,
    call_stack: HashSet<String>,
    call_depth: usize,
    solve_depth: usize,
    current_target: Option<String>,
    draw: Option<DrawConfig>,
}

impl<'a> SolverCtx<'a> {
    fn has_function_cycle(&self, start: &str) -> bool {
        let mut seen = HashSet::new();
        self.fn_cycle_dfs(start, start, &mut seen)
    }

    fn fn_cycle_dfs(&self, start: &str, current: &str, seen: &mut HashSet<String>) -> bool {
        let Some(id) = self.by_name.get(current) else {
            return false;
        };
        let Some(stmt) = self.statements.get(id) else {
            return false;
        };
        if stmt.params.is_none() {
            return false;
        }
        let mut calls = HashSet::new();
        collect_direct_calls(&stmt.expression, &mut calls);
        for callee in calls {
            if callee == start {
                return true;
            }
            if seen.insert(callee.clone()) && self.fn_cycle_dfs(start, &callee, seen) {
                return true;
            }
        }
        false
    }

    fn resolve(&mut self, name: &str) -> Result<Quantity, MathError> {
        if let Some(&q) = self.overrides.get(name) {
            return Ok(q);
        }
        if let Some(&q) = self.values.get(name) {
            return Ok(q);
        }
        let id = self
            .by_name
            .get(name)
            .ok_or_else(|| MathError::Eval(format!("Define {name} with a value and units.")))?;
        if let Some(err) = self.errors.get(id) {
            return Err(MathError::Eval(err.clone()));
        }
        let stmt = &self.statements[id];
        if let Some(params) = &stmt.params {
            return Err(MathError::Eval(format!(
                "Call {name}({}) with {} argument{}.",
                params.join(", "),
                params.len(),
                if params.len() == 1 { "" } else { "s" }
            )));
        }
        if !self.visiting.insert(name.to_string()) {
            return Err(MathError::Eval(format!(
                "Circular dependency involving {name}."
            )));
        }
        let mut sym_seed = self.draw.map(|dc| dc.block_seed).unwrap_or(0);
        if self.draw.is_some() {
            for b in name.as_bytes() {
                sym_seed = sym_seed.wrapping_mul(31).wrapping_add(*b as u64);
            }
        }
        let prev_target = self.current_target.replace(name.to_string());
        let res = self.eval_in_scope(&stmt.expression, None, sym_seed);
        self.current_target = prev_target;
        self.visiting.remove(name);
        let q = res?;
        self.values.insert(name.to_string(), q);
        Ok(q)
    }

    fn invoke_user_fn(
        &mut self,
        name: &str,
        args: &[Quantity],
        source_seed: u64,
    ) -> Result<Option<Quantity>, MathError> {
        let Some(id) = self.by_name.get(name) else {
            return Ok(None);
        };
        let stmt = &self.statements[id];
        let Some(params) = &stmt.params else {
            return Ok(None);
        };
        if let Some(err) = self.errors.get(id) {
            return Err(MathError::Eval(err.clone()));
        }
        if args.len() != params.len() {
            return Err(MathError::Eval(format!(
                "Function {name} expects {} argument{}, got {}.",
                params.len(),
                if params.len() == 1 { "" } else { "s" },
                args.len()
            )));
        }
        if !self.call_stack.insert(name.to_string()) {
            return Err(MathError::Eval(format!(
                "Circular function call involving {name}."
            )));
        }
        if self.call_depth >= 8 {
            self.call_stack.remove(name);
            return Err(MathError::Eval(
                "Function call nesting exceeds 8 levels.".to_string(),
            ));
        }
        let mut locals = HashMap::new();
        for (p, &a) in params.iter().zip(args.iter()) {
            locals.insert(p.clone(), a);
        }
        self.call_depth += 1;
        let res = self.eval_in_scope(
            &stmt.expression,
            Some(&locals),
            source_seed.wrapping_add(73),
        );
        self.call_depth -= 1;
        self.call_stack.remove(name);
        Ok(Some(res?))
    }

    fn extract_trailing_unit_scale(
        &mut self,
        spread: &Expr,
        locals: Option<&HashMap<String, Quantity>>,
        source_seed: u64,
    ) -> Result<Option<Quantity>, MathError> {
        if let Expr::Binary {
            op: BinaryOp::Mul,
            left,
            right,
        } = spread
        {
            if is_signed_number(left) {
                let unit_q = self.eval_in_scope(right, locals, source_seed)?;
                return Ok(Some(unit_q));
            }
        }
        Ok(None)
    }

    fn eval_in_scope(
        &mut self,
        expr: &Expr,
        locals: Option<&HashMap<String, Quantity>>,
        source_seed: u64,
    ) -> Result<Quantity, MathError> {
        match expr {
            Expr::Number(v) => {
                if !v.is_finite() {
                    return Err(MathError::Eval("The number is not finite.".to_string()));
                }
                Ok(Quantity::scalar(*v))
            }
            Expr::Constant(name) => {
                let v = lookup_constant(name)
                    .ok_or_else(|| MathError::Eval("Unsupported scientific constant.".to_string()))?;
                Ok(Quantity::scalar(v))
            }
            Expr::Unit(name) => {
                if name == "degC" {
                    return Err(MathError::Eval(
                        "Write an absolute temperature as a number followed by °C.".to_string(),
                    ));
                }
                if name == "degF" {
                    return Err(MathError::Eval(
                        "Write an absolute temperature as a number followed by °F.".to_string(),
                    ));
                }
                lookup_unit(name)
                    .ok_or_else(|| MathError::Eval("Unsupported engineering unit.".to_string()))
            }
            Expr::Name { name, param } => {
                if let Some(loc) = locals {
                    if let Some(&q) = loc.get(name) {
                        return Ok(q);
                    }
                }
                if name == "degC" {
                    return Err(MathError::Eval(
                        "Write an absolute temperature as a number followed by °C.".to_string(),
                    ));
                }
                if name == "degF" {
                    return Err(MathError::Eval(
                        "Write an absolute temperature as a number followed by °F.".to_string(),
                    ));
                }
                if !*param && is_core_unit(name) {
                    if let Some(u) = lookup_unit(name) {
                        return Ok(u);
                    }
                }
                self.resolve(name)
            }
            Expr::UnaryNeg(inner) => {
                Ok(self.eval_in_scope(inner, locals, source_seed)?.checked_neg()?)
            }
            Expr::Uncertain {
                nominal,
                spread,
                is_percent,
            } => {
                let mut nom = self.eval_in_scope(nominal, locals, source_seed)?;
                let sp = self.eval_in_scope(spread, locals, source_seed.wrapping_add(1))?;
                if !*is_percent
                    && nom.dimension.is_dimensionless()
                    && !sp.dimension.is_dimensionless()
                {
                    if let Some(unit_q) =
                        self.extract_trailing_unit_scale(spread, locals, source_seed)?
                    {
                        nom = nom.checked_mul(unit_q)?;
                    } else {
                        nom = Quantity::new(nom.value, sp.dimension);
                    }
                }
                if let Some(dc) = self.draw {
                    let z = correlated_draw_unit_interval(source_seed, dc.draw_idx, dc.draw_count);
                    let delta = if *is_percent {
                        if !sp.dimension.is_dimensionless() {
                            return Err(MathError::Eval(
                                "Percentage tolerance must be dimensionless.".to_string(),
                            ));
                        }
                        let mag = nom.value.abs() * (sp.value / 100.0);
                        Quantity::new(z * mag, nom.dimension)
                    } else {
                        if !nom.dimension.same(sp.dimension) {
                            return Err(MathError::Eval(
                                "Nominal value and ± spread must share the same units.".to_string(),
                            ));
                        }
                        Quantity::new(z * sp.value.abs(), sp.dimension)
                    };
                    return Ok(nom.checked_add(delta)?);
                }
                Ok(nom)
            }
            Expr::Call { name, args } => {
                if name == "solve" && args.len() == 3 {
                    if self.solve_depth >= MAX_SOLVE_DEPTH {
                        return Err(MathError::Eval(
                            "Nested solve() depth exceeds maximum of 4.".to_string(),
                        ));
                    }
                    let Expr::Name { name: var_name, .. } = &args[1] else {
                        return Err(MathError::Eval(
                            "solve(residual, var, guess) requires a variable name as its second argument."
                                .to_string(),
                        ));
                    };
                    let guess =
                        self.eval_in_scope(&args[2], locals, source_seed.wrapping_add(33))?;
                    if !guess.value.is_finite() {
                        return Err(MathError::Eval(
                            "solve() initial guess must be a finite real number.".to_string(),
                        ));
                    }
                    if guess.absolute {
                        return Err(MathError::Eval(
                            "solve() initial guess must use Kelvin or a non-affine unit, not °C/°F."
                                .to_string(),
                        ));
                    }
                    let dim = guess.dimension;
                    let residual_seed = source_seed.wrapping_add(31);
                    let mut inner_locals = locals.cloned().unwrap_or_default();
                    self.solve_depth += 1;
                    let root_res = solve_root_1d(guess.value, |x| {
                        inner_locals.insert(
                            var_name.clone(),
                            Quantity {
                                value: x,
                                dimension: dim,
                                absolute: false,
                            },
                        );
                        let r = self.eval_in_scope(&args[0], Some(&inner_locals), residual_seed)?;
                        if !r.value.is_finite() {
                            return Err(MathError::Eval(
                                "solve() residual is not finite.".to_string(),
                            ));
                        }
                        Ok(r.value)
                    });
                    self.solve_depth -= 1;
                    let root_x = root_res?;
                    return Ok(Quantity {
                        value: root_x,
                        dimension: dim,
                        absolute: false,
                    });
                }
                if name == "state" && args.len() == 2 {
                    let init_q =
                        self.eval_in_scope(&args[0], locals, source_seed.wrapping_add(31))?;
                    let inserted_target = if let Some(target) = self.current_target.clone() {
                        if !self.values.contains_key(&target) {
                            self.values.insert(target.clone(), init_q);
                            Some(target)
                        } else {
                            None
                        }
                    } else {
                        None
                    };
                    let rate_res =
                        self.eval_in_scope(&args[1], locals, source_seed.wrapping_add(32));
                    let rate_q = match rate_res {
                        Ok(q) => q,
                        Err(e) => {
                            if let Some(target) = inserted_target {
                                self.values.remove(&target);
                            }
                            return Err(e);
                        }
                    };
                    if let Err(e) = validate_state_dimensions(init_q, rate_q) {
                        if let Some(target) = inserted_target {
                            self.values.remove(&target);
                        }
                        return Err(e);
                    }
                    return Ok(init_q);
                }
                if name == "prev" && args.len() == 2 {
                    return self.eval_in_scope(&args[1], locals, source_seed.wrapping_add(32));
                }
                let mut eval_args = Vec::with_capacity(args.len());
                for (idx, a) in args.iter().enumerate() {
                    eval_args.push(self.eval_in_scope(
                        a,
                        locals,
                        source_seed.wrapping_add(idx as u64 + 31),
                    )?);
                }
                if is_builtin_function(name) {
                    return call_builtin(name, &eval_args);
                }
                if let Some(res) = self.invoke_user_fn(name, &eval_args, source_seed)? {
                    return Ok(res);
                }
                if eval_args.len() == 1 {
                    let lhs = if let Some(loc) = locals {
                        if let Some(&q) = loc.get(name) {
                            q
                        } else {
                            self.resolve(name)?
                        }
                    } else {
                        self.resolve(name)?
                    };
                    return Ok(lhs.checked_mul(eval_args[0])?);
                }
                Err(MathError::Eval(format!(
                    "Unsupported scientific function {name}."
                )))
            }
            Expr::Binary { op, left, right } => {
                if *op == BinaryOp::Mul {
                    if let Expr::Unit(u) | Expr::Name { name: u, .. } = right.as_ref() {
                        if u == "degC" {
                            let n = self.eval_in_scope(left, locals, source_seed)?;
                            if !n.dimension.is_dimensionless() || n.absolute {
                                return Err(MathError::Eval(
                                    "°C needs a plain numeric value.".to_string(),
                                ));
                            }
                            return Ok(Quantity::from_celsius(n.value));
                        }
                        if u == "degF" {
                            let n = self.eval_in_scope(left, locals, source_seed)?;
                            if !n.dimension.is_dimensionless() || n.absolute {
                                return Err(MathError::Eval(
                                    "°F needs a plain numeric value.".to_string(),
                                ));
                            }
                            return Ok(Quantity::from_fahrenheit(n.value));
                        }
                        if u == "lb" && is_signed_number(left) {
                            let n = self.eval_in_scope(left, locals, source_seed)?;
                            let unit_q = lookup_unit("lb").unwrap();
                            return Ok(Quantity::new(
                                scale_unit_value(n.value, unit_q.value),
                                unit_q.dimension,
                            ));
                        }
                    }
                }
                let a = self.eval_in_scope(left, locals, source_seed)?;
                let b = self.eval_in_scope(right, locals, source_seed.wrapping_add(17))?;
                let res = match op {
                    BinaryOp::Add => a.checked_add(b)?,
                    BinaryOp::Sub => a.checked_sub(b)?,
                    BinaryOp::Mul => a.checked_mul(b)?,
                    BinaryOp::Div => a.checked_div(b)?,
                    BinaryOp::Pow => a.checked_pow(b)?,
                };
                Ok(res)
            }
        }
    }
}

fn is_signed_number(expr: &Expr) -> bool {
    match expr {
        Expr::Number(_) => true,
        Expr::UnaryNeg(inner) => matches!(inner.as_ref(), Expr::Number(_)),
        _ => false,
    }
}

/// When a user writes `1.2 ± 0.15 K/W`, the parser groups `0.15 * (K/W)` on the right of `±`.
/// Extract the trailing unit factor (`1 K/W`) so nominal `1.2` gets scaled to `1.2 K/W` cleanly.
pub fn extract_trailing_unit_scale<R, F>(
    spread: &Expr,
    resolve: &mut R,
    invoke: &mut F,
) -> Result<Option<Quantity>, MathError>
where
    R: FnMut(&str) -> Result<Quantity, MathError>,
    F: FnMut(&str, &[Quantity]) -> Result<Option<Quantity>, MathError>,
{
    if let Expr::Binary {
        op: BinaryOp::Mul,
        left,
        right,
    } = spread
    {
        if is_signed_number(left) {
            let unit_q = evaluate_expr(right, resolve, invoke)?;
            return Ok(Some(unit_q));
        }
    }
    Ok(None)
}

/// Check whether an expression contains any `±` uncertainty literal.
pub fn has_uncertainty(expr: &Expr) -> bool {
    match expr {
        Expr::Uncertain { .. } => true,
        Expr::UnaryNeg(inner) => has_uncertainty(inner),
        Expr::Binary { left, right, .. } => has_uncertainty(left) || has_uncertainty(right),
        Expr::Call { args, .. } => args.iter().any(has_uncertainty),
        _ => false,
    }
}

fn extract_trailing_unit_scale_dyn(
    spread: &Expr,
    resolve: &mut DynResolver<'_>,
    invoke: &mut DynInvoker<'_>,
) -> Result<Option<Quantity>, MathError> {
    if let Expr::Binary {
        op: BinaryOp::Mul,
        left,
        right,
    } = spread
    {
        if is_signed_number(left) {
            let unit_q = evaluate_expr_inner(right, resolve, invoke, 0)?;
            return Ok(Some(unit_q));
        }
    }
    Ok(None)
}

/// Evaluate a single expression for a specific correlated draw `draw_idx` out of `draw_count`,
/// using deterministic Van der Corput / Halton quasi-random mapping in `[-1, +1]` keyed by
/// `(source_seed, draw_idx)` so `x[k] - x[k] == 0` identically across the entire graph!
pub fn evaluate_expr_draw<R, F>(
    expr: &Expr,
    draw_idx: usize,
    draw_count: usize,
    source_seed: u64,
    resolve: &mut R,
    invoke: &mut F,
) -> Result<Quantity, MathError>
where
    R: FnMut(&str) -> Result<Quantity, MathError>,
    F: FnMut(&str, &[Quantity]) -> Result<Option<Quantity>, MathError>,
{
    evaluate_expr_draw_inner(expr, draw_idx, draw_count, source_seed, resolve, invoke, 0)
}

fn evaluate_expr_draw_inner(
    expr: &Expr,
    draw_idx: usize,
    draw_count: usize,
    source_seed: u64,
    resolve: &mut DynResolver<'_>,
    invoke: &mut DynInvoker<'_>,
    solve_depth: usize,
) -> Result<Quantity, MathError> {
    match expr {
        Expr::Uncertain {
            nominal,
            spread,
            is_percent,
        } => {
            let mut nom = evaluate_expr_draw_inner(
                nominal,
                draw_idx,
                draw_count,
                source_seed,
                resolve,
                invoke,
                solve_depth,
            )?;
            let sp = evaluate_expr_draw_inner(
                spread,
                draw_idx,
                draw_count,
                source_seed.wrapping_add(1),
                resolve,
                invoke,
                solve_depth,
            )?;
            if !*is_percent && nom.dimension.is_dimensionless() && !sp.dimension.is_dimensionless() {
                if let Some(unit_q) = extract_trailing_unit_scale_dyn(spread, resolve, invoke)? {
                    nom = nom.checked_mul(unit_q)?;
                } else {
                    nom = Quantity::new(nom.value, sp.dimension);
                }
            }
            let z = correlated_draw_unit_interval(source_seed, draw_idx, draw_count);
            let delta = if *is_percent {
                if !sp.dimension.is_dimensionless() {
                    return Err(MathError::Eval("Percentage tolerance must be dimensionless.".to_string()));
                }
                let mag = nom.value.abs() * (sp.value / 100.0);
                Quantity::new(z * mag, nom.dimension)
            } else {
                if !nom.dimension.same(sp.dimension) {
                    return Err(MathError::Eval("Nominal value and ± spread must share the same units.".to_string()));
                }
                Quantity::new(z * sp.value.abs(), sp.dimension)
            };
            Ok(nom.checked_add(delta)?)
        }
        Expr::UnaryNeg(inner) => Ok(evaluate_expr_draw_inner(
            inner,
            draw_idx,
            draw_count,
            source_seed,
            resolve,
            invoke,
            solve_depth,
        )?
        .checked_neg()?),
        Expr::Binary { op, left, right } => {
            if *op == BinaryOp::Mul {
                if let Expr::Unit(u) | Expr::Name { name: u, .. } = right.as_ref() {
                    if u == "degC" {
                        let n = evaluate_expr_draw_inner(
                            left,
                            draw_idx,
                            draw_count,
                            source_seed,
                            resolve,
                            invoke,
                            solve_depth,
                        )?;
                        if !n.dimension.is_dimensionless() || n.absolute {
                            return Err(MathError::Eval("°C needs a plain numeric value.".to_string()));
                        }
                        return Ok(Quantity::from_celsius(n.value));
                    }
                    if u == "degF" {
                        let n = evaluate_expr_draw_inner(
                            left,
                            draw_idx,
                            draw_count,
                            source_seed,
                            resolve,
                            invoke,
                            solve_depth,
                        )?;
                        if !n.dimension.is_dimensionless() || n.absolute {
                            return Err(MathError::Eval("°F needs a plain numeric value.".to_string()));
                        }
                        return Ok(Quantity::from_fahrenheit(n.value));
                    }
                }
            }
            let a = evaluate_expr_draw_inner(
                left,
                draw_idx,
                draw_count,
                source_seed,
                resolve,
                invoke,
                solve_depth,
            )?;
            let b = evaluate_expr_draw_inner(
                right,
                draw_idx,
                draw_count,
                source_seed.wrapping_add(17),
                resolve,
                invoke,
                solve_depth,
            )?;
            let res = match op {
                BinaryOp::Add => a.checked_add(b)?,
                BinaryOp::Sub => a.checked_sub(b)?,
                BinaryOp::Mul => a.checked_mul(b)?,
                BinaryOp::Div => a.checked_div(b)?,
                BinaryOp::Pow => a.checked_pow(b)?,
            };
            Ok(res)
        }
        Expr::Call { name, args } => {
            if name == "solve" && args.len() == 3 {
                if solve_depth >= MAX_SOLVE_DEPTH {
                    return Err(MathError::Eval(
                        "Nested solve() depth exceeds maximum of 4.".to_string(),
                    ));
                }
                let Expr::Name { name: var_name, .. } = &args[1] else {
                    return Err(MathError::Eval(
                        "solve(residual, var, guess) requires a variable name as its second argument."
                            .to_string(),
                    ));
                };
                let guess = evaluate_expr_draw_inner(
                    &args[2],
                    draw_idx,
                    draw_count,
                    source_seed.wrapping_add(33),
                    resolve,
                    invoke,
                    solve_depth,
                )?;
                if !guess.value.is_finite() {
                    return Err(MathError::Eval(
                        "solve() initial guess must be a finite real number.".to_string(),
                    ));
                }
                if guess.absolute {
                    return Err(MathError::Eval(
                        "solve() initial guess must use Kelvin or a non-affine unit, not °C/°F."
                            .to_string(),
                    ));
                }
                let dim = guess.dimension;
                let residual_seed = source_seed.wrapping_add(31);
                let root_x = solve_root_1d(guess.value, |x| {
                    let bound_q = Quantity {
                        value: x,
                        dimension: dim,
                        absolute: false,
                    };
                    let mut scoped_resolve = |sym: &str| {
                        if sym == var_name {
                            Ok(bound_q)
                        } else {
                            resolve(sym)
                        }
                    };
                    let r = evaluate_expr_draw_inner(
                        &args[0],
                        draw_idx,
                        draw_count,
                        residual_seed,
                        &mut scoped_resolve,
                        invoke,
                        solve_depth + 1,
                    )?;
                    if !r.value.is_finite() {
                        return Err(MathError::Eval(
                            "solve() residual is not finite.".to_string(),
                        ));
                    }
                    Ok(r.value)
                })?;
                return Ok(Quantity {
                    value: root_x,
                    dimension: dim,
                    absolute: false,
                });
            }
            if name == "state" && args.len() == 2 {
                let init_q = evaluate_expr_draw_inner(
                    &args[0],
                    draw_idx,
                    draw_count,
                    source_seed.wrapping_add(31),
                    resolve,
                    invoke,
                    solve_depth,
                )?;
                let rate_q = evaluate_expr_draw_inner(
                    &args[1],
                    draw_idx,
                    draw_count,
                    source_seed.wrapping_add(32),
                    resolve,
                    invoke,
                    solve_depth,
                )?;
                validate_state_dimensions(init_q, rate_q)?;
                return Ok(init_q);
            }
            if name == "prev" && args.len() == 2 {
                return evaluate_expr_draw_inner(
                    &args[1],
                    draw_idx,
                    draw_count,
                    source_seed.wrapping_add(32),
                    resolve,
                    invoke,
                    solve_depth,
                );
            }
            let mut eval_args = Vec::with_capacity(args.len());
            for (idx, a) in args.iter().enumerate() {
                eval_args.push(evaluate_expr_draw_inner(
                    a,
                    draw_idx,
                    draw_count,
                    source_seed.wrapping_add(idx as u64 + 31),
                    resolve,
                    invoke,
                    solve_depth,
                )?);
            }
            if is_builtin_function(name) {
                return call_builtin(name, &eval_args);
            }
            if let Some(res) = invoke(name, &eval_args)? {
                return Ok(res);
            }
            if eval_args.len() == 1 {
                let lhs = resolve(name)?;
                return Ok(lhs.checked_mul(eval_args[0])?);
            }
            Err(MathError::Eval(format!(
                "Unsupported scientific function {name}."
            )))
        }
        other => evaluate_expr_inner(other, resolve, invoke, solve_depth),
    }
}

const MAX_SOLVE_DEPTH: usize = 4;

fn validate_state_dimensions(init_q: Quantity, rate_q: Quantity) -> Result<(), MathError> {
    if rate_q.absolute {
        return Err(MathError::Eval(
            "state() rate must be a rate of change, not an absolute Celsius/Fahrenheit temperature."
                .to_string(),
        ));
    }
    let expected_dim = rate_q.dimension.mul_dim(Dimension::TIME);
    if !init_q.dimension.same(expected_dim) {
        let init_u = unit_label(init_q);
        let rate_u = unit_label(rate_q);
        return Err(MathError::Eval(format!(
            "state() unit mismatch: initial value has units {}, but rate ({}) * s does not match.",
            if init_u.is_empty() { "1" } else { &init_u },
            if rate_u.is_empty() { "1" } else { &rate_u },
        )));
    }
    Ok(())
}

/// 1D implicit root-finder: hybrid secant + automatic bracket expansion -> Brent's method.
fn solve_root_1d<F>(x0: f64, mut eval_f: F) -> Result<f64, MathError>
where
    F: FnMut(f64) -> Result<f64, MathError>,
{
    const MAX_EVALS: usize = 40;
    const TOL: f64 = 1e-9;

    let mut evals = 0usize;
    let mut call_f = |evals: &mut usize, x: f64| -> Result<f64, MathError> {
        if *evals >= MAX_EVALS {
            return Err(MathError::Eval(
                "solve() did not converge within 40 evaluations.".to_string(),
            ));
        }
        *evals += 1;
        let y = eval_f(x)?;
        if !y.is_finite() {
            return Err(MathError::Eval(
                "solve() residual is not finite.".to_string(),
            ));
        }
        Ok(y)
    };

    let f0 = call_f(&mut evals, x0)?;
    let f_scale = f0.abs().max(1.0);
    if f0.abs() <= TOL * f_scale {
        return Ok(x0);
    }

    let dx = if x0.abs() > 1e-6 { x0 * 1e-4 } else { 1e-4 };
    let x1 = x0 + dx;
    let f1 = call_f(&mut evals, x1)?;
    if f1.abs() <= TOL * f_scale {
        return Ok(x1);
    }

    let mut bracket: Option<(f64, f64, f64, f64)> = if f0 * f1 < 0.0 {
        Some((x0, f0, x1, f1))
    } else {
        None
    };

    // Phase 1: Secant iterations (fast superlinear convergence; captures bracket if sign flips)
    if bracket.is_none() {
        let mut xp = x0;
        let mut fp = f0;
        let mut xc = x1;
        let mut fc = f1;
        while evals < 16 {
            let denom = fc - fp;
            if denom.abs() < 1e-30 {
                break;
            }
            let max_step = 10.0 * xc.abs().max(1.0);
            let step = (-fc * (xc - xp) / denom).clamp(-max_step, max_step);
            let xn = xc + step;
            if !xn.is_finite() || (xn - xc).abs() <= f64::EPSILON * xc.abs().max(1.0) {
                break;
            }
            let fn_val = match call_f(&mut evals, xn) {
                Ok(v) => v,
                Err(_) => break,
            };
            if fn_val.abs() <= TOL * f_scale {
                return Ok(xn);
            }
            if fc * fn_val < 0.0 {
                bracket = Some((xc, fc, xn, fn_val));
                break;
            }
            if f0 * fn_val < 0.0 {
                bracket = Some((x0, f0, xn, fn_val));
                break;
            }
            xp = xc;
            fp = fc;
            xc = xn;
            fc = fn_val;
        }
    }

    // Phase 2: Automatic symmetric bracket expansion around x0
    if bracket.is_none() {
        let mut h = x0.abs().max(1.0) * 0.1;
        while evals + 2 < MAX_EVALS && h.is_finite() {
            let x_hi = x0 + h;
            if let Ok(f_hi) = call_f(&mut evals, x_hi) {
                if f_hi.abs() <= TOL * f_scale {
                    return Ok(x_hi);
                }
                if f0 * f_hi < 0.0 {
                    bracket = Some((x0, f0, x_hi, f_hi));
                    break;
                }
            }
            let x_lo = x0 - h;
            if let Ok(f_lo) = call_f(&mut evals, x_lo) {
                if f_lo.abs() <= TOL * f_scale {
                    return Ok(x_lo);
                }
                if f0 * f_lo < 0.0 {
                    bracket = Some((x_lo, f_lo, x0, f0));
                    break;
                }
            }
            h *= 2.0;
        }
    }

    // Phase 3: Brent's method on the sign-change bracket
    let Some((mut a, mut fa, mut b, mut fb)) = bracket else {
        return Err(MathError::Eval(
            "solve() did not converge or bracket a root within 40 evaluations. Try a closer initial guess."
                .to_string(),
        ));
    };

    if fa.abs() < fb.abs() {
        std::mem::swap(&mut a, &mut b);
        std::mem::swap(&mut fa, &mut fb);
    }
    let mut c = a;
    let mut fc = fa;
    let mut d = b - a;
    let mut e = d;

    while evals < MAX_EVALS {
        if fb.abs() <= TOL * f_scale {
            return Ok(b);
        }
        if (fb > 0.0 && fc > 0.0) || (fb < 0.0 && fc < 0.0) {
            c = a;
            fc = fa;
            d = b - a;
            e = d;
        }
        if fc.abs() < fb.abs() {
            a = b;
            b = c;
            c = a;
            fa = fb;
            fb = fc;
            fc = fa;
        }
        let tol1 = 2.0 * f64::EPSILON * b.abs() + 0.5 * TOL * b.abs().max(1.0);
        let xm = 0.5 * (c - b);
        if xm.abs() <= tol1 || fb.abs() <= TOL * f_scale {
            return Ok(b);
        }
        if e.abs() >= tol1 && fa.abs() > fb.abs() {
            let s = fb / fa;
            let (mut p, mut q) = if (a - c).abs() <= f64::EPSILON * a.abs().max(1.0) {
                (2.0 * xm * s, 1.0 - s)
            } else {
                let q0 = fa / fc;
                let r = fb / fc;
                (
                    s * (2.0 * xm * q0 * (q0 - r) - (b - a) * (r - 1.0)),
                    (q0 - 1.0) * (r - 1.0) * (s - 1.0),
                )
            };
            if p > 0.0 {
                q = -q;
            }
            p = p.abs();
            let min1 = 3.0 * xm * q - (tol1 * q).abs();
            let min2 = (e * q).abs();
            if 2.0 * p < min1.min(min2) {
                e = d;
                d = p / q;
            } else {
                d = xm;
                e = d;
            }
        } else {
            d = xm;
            e = d;
        }
        a = b;
        fa = fb;
        if d.abs() > tol1 {
            b += d;
        } else {
            b += if xm >= 0.0 { tol1 } else { -tol1 };
        }
        fb = call_f(&mut evals, b)?;
    }

    if fb.abs() <= 1e-6 * f_scale {
        return Ok(b);
    }
    Err(MathError::Eval(
        "solve() did not converge within 40 evaluations. Try a closer initial guess.".to_string(),
    ))
}

#[inline]
fn splitmix64(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E3779B97F4A7C15);
    x = (x ^ (x >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94D049BB133111EB);
    x ^ (x >> 31)
}

#[inline]
fn gcd_usize(mut a: usize, mut b: usize) -> usize {
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a
}

/// Acklam's rational approximation to the inverse standard normal CDF `Φ⁻¹(p)` for `p ∈ (0, 1)`.
/// Relative error < 1.15e-9 across the entire open unit interval.
fn inv_norm_cdf(p: f64) -> f64 {
    const A: [f64; 6] = [
        -3.969683028665376e+01,
        2.209460984245205e+02,
        -2.759285104469687e+02,
        1.38357751867269e+02,
        -3.066479806614716e+01,
        2.506628277459239e+00,
    ];
    const B: [f64; 5] = [
        -5.447609879822406e+01,
        1.615858368580409e+02,
        -1.556989798598866e+02,
        6.680131188771972e+01,
        -1.328068155288572e+01,
    ];
    const C: [f64; 6] = [
        -7.784894002430293e-03,
        -3.223964580411365e-01,
        -2.400758277161838e+00,
        -2.549732539343734e+00,
        4.374664141464968e+00,
        2.938163982698783e+00,
    ];
    const D: [f64; 4] = [
        7.784695709041462e-03,
        3.224671290700398e-01,
        2.445134137142996e+00,
        3.754408661907416e+00,
    ];
    const P_LOW: f64 = 0.02425;
    const P_HIGH: f64 = 1.0 - P_LOW;

    let p = p.clamp(1e-12, 1.0 - 1e-12);
    if p < P_LOW {
        let q = (-2.0 * p.ln()).sqrt();
        (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5])
            / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0)
    } else if p <= P_HIGH {
        let q = p - 0.5;
        let r = q * q;
        (((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q
            / (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1.0)
    } else {
        let q = (-2.0 * (1.0 - p).ln()).sqrt();
        -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5])
            / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0)
    }
}

/// Deterministic correlated sample in `[-1.0, +1.0]` for draw `draw_idx` of `draw_count`.
/// Draw 0 is always nominal (`0.0`); draw 1 is `-1.0`; draw 2 is `+1.0` (exact `±3σ` worst-case bounds);
/// draws `3..draw_count` use deterministic stratified Latin Hypercube + Acklam inverse-normal `Φ⁻¹(u) / 3.0`
/// clamped to `[-1, 1]` so `±` represents `3σ` while remaining strictly deterministic (`x[k] - x[k] == 0`).
fn correlated_draw_unit_interval(seed: u64, draw_idx: usize, draw_count: usize) -> f64 {
    match draw_idx {
        0 => 0.0,
        1 => -1.0,
        2 => 1.0,
        k => {
            let m = draw_count.saturating_sub(3).max(1);
            let idx = (k - 3) % m;
            let h = splitmix64(seed);
            let offset = (h as usize) % m;
            let mut stride = (((h >> 32) as usize) % m).max(1);
            if m > 1 {
                while gcd_usize(stride, m) != 1 {
                    stride += 1;
                    if stride >= m {
                        stride = 1;
                    }
                }
            }
            let stratum = (idx.wrapping_mul(stride).wrapping_add(offset)) % m;
            let jh = splitmix64(seed ^ (k as u64).wrapping_mul(0x9E3779B97F4A7C15));
            let jitter = ((jh >> 11) as f64 + 0.5) / ((1u64 << 53) as f64);
            let u = ((stratum as f64) + jitter) / (m as f64);
            (inv_norm_cdf(u) / 3.0).clamp(-1.0, 1.0)
        }
    }
}

/// Solve a set of statements for a specific correlated draw index (`draw_idx == 0` is nominal).
pub fn solve_lines_draw(
    lines: &[(String, String)],
    overrides: &BTreeMap<String, Quantity>,
    draw_idx: usize,
    draw_count: usize,
    block_seed: u64,
) -> Solved {
    if draw_idx == 0 {
        return solve_lines(lines, overrides);
    }
    solve_lines_internal(
        lines,
        overrides,
        Some(DrawConfig {
            draw_idx,
            draw_count,
            block_seed,
        }),
    )
}

fn collect_direct_calls(expr: &Expr, out: &mut HashSet<String>) {
    match expr {
        Expr::Call { name, args } => {
            if !is_builtin_function(name) {
                out.insert(name.clone());
            }
            for a in args {
                collect_direct_calls(a, out);
            }
        }
        Expr::UnaryNeg(inner) => collect_direct_calls(inner, out),
        Expr::Binary { left, right, .. } => {
            collect_direct_calls(left, out);
            collect_direct_calls(right, out);
        }
        _ => {}
    }
}
