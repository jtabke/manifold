//! Expression evaluator and batch statement solver with cycle detection and gates.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use manifold_units::{
    display, is_core_unit, lookup_unit, scale_unit_value, unit_label, Dimension, Quantity,
};

use crate::ast::{
    canonicalize_unit_token, is_reserved_unit_name, is_unit_expression, BinaryOp,
    CheckedConstraint, Expr, MathError, Relation, Statement,
};
use crate::builtins::{call_builtin, is_builtin_function, lookup_constant};
use crate::parser::{is_comment_or_blank, parse_statement};

#[derive(Debug, Clone, Default)]
pub struct Solved {
    pub statements: BTreeMap<String, Statement>,
    pub values: BTreeMap<String, Quantity>,
    pub display_units: BTreeMap<String, String>,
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
        visiting: Vec::new(),
        call_stack: Vec::new(),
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
            if let Some(chain) = ctx.find_function_cycle(&stmt.name) {
                ctx.errors.insert(
                    id.clone(),
                    format!("Circular function definition: {}", chain.join(" -> ")),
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
            let canon = canonicalize_unit_token(name);
            lookup_unit(&canon)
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
            if !*param && is_reserved_unit_name(name) {
                if let Some(u) = lookup_unit(name) {
                    return Ok(u);
                }
            }
            match resolve(name) {
                Ok(q) => Ok(q),
                Err(err) => {
                    if !*param && is_core_unit(name) {
                        if let Some(u) = lookup_unit(name) {
                            return Ok(u);
                        }
                    }
                    Err(err)
                }
            }
        }
        Expr::UnaryNeg(inner) => {
            let q = evaluate_expr_inner(inner, resolve, invoke, solve_depth)?;
            Ok(q.checked_neg()?)
        }
        Expr::Uncertain {
            nominal,
            spread,
            is_percent,
        } => eval_uncertain_with(nominal, spread, *is_percent, None, |sub, _| {
            evaluate_expr_inner(sub, resolve, invoke, solve_depth)
        }),
        Expr::Call { name, args } => {
            if name == "solve" && (3..=5).contains(&args.len()) {
                if solve_depth >= MAX_SOLVE_DEPTH {
                    return Err(MathError::Eval(
                        "Nested solve() depth exceeds maximum of 4.".to_string(),
                    ));
                }
                let Expr::Name { name: var_name, .. } = &args[1] else {
                    return Err(MathError::Eval(
                        "solve(residual, var, guess[, lo[, hi]]) requires a variable name as its second argument."
                            .to_string(),
                    ));
                };
                let guess = evaluate_expr_inner(&args[2], resolve, invoke, solve_depth)?;
                let (lo_bound, hi_bound) = parse_solve_bounds(args, guess, |sub, _| {
                    evaluate_expr_inner(sub, resolve, invoke, solve_depth)
                })?;
                let dim = guess.dimension;
                let is_abs = guess.absolute;
                let root_x = solve_root_1d(guess.value, (lo_bound, hi_bound), |x| {
                    let bound_q = Quantity {
                        value: x,
                        dimension: dim,
                        absolute: is_abs,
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
                    validate_solve_residual(r)
                })?;
                return Ok(Quantity {
                    value: root_x,
                    dimension: dim,
                    absolute: is_abs,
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
            if let Some(res) = try_eval_short_circuit(name, args, |sub, _| {
                evaluate_expr_inner(sub, resolve, invoke, solve_depth)
            })? {
                return Ok(res);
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
        visiting: Vec::new(),
        call_stack: Vec::new(),
        call_depth: 0,
        solve_depth: 0,
        current_target: None,
        draw,
    };

    let mut constraints = BTreeMap::new();
    let mut display_units = BTreeMap::new();

    for (id, stmt) in &statements {
        if ctx.errors.contains_key(id) {
            continue;
        }
        if stmt.params.is_some() {
            if let Some(chain) = ctx.find_function_cycle(&stmt.name) {
                ctx.errors.insert(
                    id.clone(),
                    format!("Circular function definition: {}", chain.join(" -> ")),
                );
            }
            continue;
        }
        if stmt.relation == Relation::Assign {
            match ctx.resolve(&stmt.name) {
                Ok(q) => {
                    if let Some(ref target_u) = stmt.display_unit {
                        if let Err(err) = q.to_unit(target_u) {
                            let actual_u = unit_label(q);
                            let actual_label = if actual_u.is_empty() {
                                "dimensionless"
                            } else {
                                &actual_u
                            };
                            let msg = match err {
                                manifold_units::UnitError::TemperatureConventionMismatch => {
                                    format!(
                                        "Cannot display '{actual_label}' in '{target_u}' (cannot convert relative temperature difference into absolute scale)."
                                    )
                                }
                                _ => format!(
                                    "Cannot display '{actual_label}' in '{target_u}' (incompatible dimensions)."
                                ),
                            };
                            ctx.errors.insert(id.clone(), msg);
                        } else {
                            display_units.insert(stmt.name.clone(), target_u.clone());
                        }
                    }
                }
                Err(err) => {
                    ctx.errors.insert(id.clone(), err.to_string());
                }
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
        display_units,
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
    let unit = if actual.absolute || bound.absolute {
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
    visiting: Vec<String>,
    call_stack: Vec<String>,
    call_depth: usize,
    solve_depth: usize,
    current_target: Option<String>,
    draw: Option<DrawConfig>,
}

impl<'a> SolverCtx<'a> {
    fn find_function_cycle(&self, start: &str) -> Option<Vec<String>> {
        let mut seen = HashSet::new();
        let mut path = vec![start.to_string()];
        self.fn_cycle_dfs(start, start, &mut seen, &mut path)
    }

    fn fn_cycle_dfs(
        &self,
        start: &str,
        current: &str,
        seen: &mut HashSet<String>,
        path: &mut Vec<String>,
    ) -> Option<Vec<String>> {
        let id = self.by_name.get(current)?;
        let stmt = self.statements.get(id)?;
        stmt.params.as_ref()?;
        let mut calls = BTreeSet::new();
        collect_direct_calls(&stmt.expression, &mut calls);
        for callee in calls {
            if callee == start {
                let mut cycle = path.clone();
                cycle.push(callee);
                return Some(cycle);
            }
            if seen.insert(callee.clone()) {
                path.push(callee.clone());
                if let Some(cycle) = self.fn_cycle_dfs(start, &callee, seen, path) {
                    return Some(cycle);
                }
                path.pop();
            }
        }
        None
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
        if let Some(pos) = self.visiting.iter().position(|v| v == name) {
            let mut chain: Vec<&str> = self.visiting[pos..].iter().map(String::as_str).collect();
            chain.push(name);
            return Err(MathError::Eval(format!(
                "Circular dependency: {}",
                chain.join(" -> ")
            )));
        }
        self.visiting.push(name.to_string());
        let mut sym_seed = self.draw.map(|dc| dc.block_seed).unwrap_or(0);
        if self.draw.is_some() {
            for b in name.as_bytes() {
                sym_seed = sym_seed.wrapping_mul(31).wrapping_add(*b as u64);
            }
        }
        let prev_target = self.current_target.replace(name.to_string());
        let res = self.eval_in_scope(&stmt.expression, None, sym_seed);
        self.current_target = prev_target;
        self.visiting.pop();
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
        if let Some(pos) = self.call_stack.iter().position(|v| v == name) {
            let mut chain: Vec<&str> = self.call_stack[pos..].iter().map(String::as_str).collect();
            chain.push(name);
            return Err(MathError::Eval(format!(
                "Circular function call: {}",
                chain.join(" -> ")
            )));
        }
        if self.call_depth >= 8 {
            return Err(MathError::Eval(
                "Function call nesting exceeds 8 levels.".to_string(),
            ));
        }
        self.call_stack.push(name.to_string());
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
        self.call_stack.pop();
        Ok(Some(res?))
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
                let canon = canonicalize_unit_token(name);
                lookup_unit(&canon)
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
                if self.overrides.contains_key(name)
                    || self.values.contains_key(name)
                    || self.by_name.contains_key(name)
                {
                    return self.resolve(name);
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
                let draw_z = self.draw.map(|dc| {
                    correlated_draw_unit_interval(source_seed, dc.draw_idx, dc.draw_count)
                });
                eval_uncertain_with(nominal, spread, *is_percent, draw_z, |sub, offset| {
                    self.eval_in_scope(sub, locals, source_seed.wrapping_add(offset))
                })
            }
            Expr::Call { name, args } => {
                if name == "solve" && (3..=5).contains(&args.len()) {
                    if self.solve_depth >= MAX_SOLVE_DEPTH {
                        return Err(MathError::Eval(
                            "Nested solve() depth exceeds maximum of 4.".to_string(),
                        ));
                    }
                    let Expr::Name { name: var_name, .. } = &args[1] else {
                        return Err(MathError::Eval(
                            "solve(residual, var, guess[, lo[, hi]]) requires a variable name as its second argument."
                                .to_string(),
                        ));
                    };
                    let guess =
                        self.eval_in_scope(&args[2], locals, source_seed.wrapping_add(33))?;
                    let (lo_bound, hi_bound) = parse_solve_bounds(args, guess, |sub, offset| {
                        self.eval_in_scope(sub, locals, source_seed.wrapping_add(offset))
                    })?;
                    let dim = guess.dimension;
                    let is_abs = guess.absolute;
                    let residual_seed = source_seed.wrapping_add(31);
                    let mut inner_locals = locals.cloned().unwrap_or_default();
                    self.solve_depth += 1;
                    let root_res = solve_root_1d(guess.value, (lo_bound, hi_bound), |x| {
                        inner_locals.insert(
                            var_name.clone(),
                            Quantity {
                                value: x,
                                dimension: dim,
                                absolute: is_abs,
                            },
                        );
                        let r = self.eval_in_scope(&args[0], Some(&inner_locals), residual_seed)?;
                        validate_solve_residual(r)
                    });
                    self.solve_depth -= 1;
                    let root_x = root_res?;
                    return Ok(Quantity {
                        value: root_x,
                        dimension: dim,
                        absolute: is_abs,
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
                if let Some(res) = try_eval_short_circuit(name, args, |sub, offset| {
                    self.eval_in_scope(sub, locals, source_seed.wrapping_add(offset))
                })? {
                    return Ok(res);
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AffineTempScale {
    Celsius,
    Fahrenheit,
}

fn extract_affine_temp_spread(spread: &Expr) -> Option<(&Expr, AffineTempScale)> {
    if let Expr::Binary {
        op: BinaryOp::Mul,
        left,
        right,
    } = spread
    {
        if let Expr::Unit(u) | Expr::Name { name: u, .. } = right.as_ref() {
            if u == "degC" {
                return Some((left.as_ref(), AffineTempScale::Celsius));
            }
            if u == "degF" {
                return Some((left.as_ref(), AffineTempScale::Fahrenheit));
            }
        }
    }
    None
}

fn unit_scale_expr_from_spread(spread: &Expr) -> Option<Expr> {
    match spread {
        Expr::Binary {
            op: BinaryOp::Mul,
            left,
            right,
        } => {
            if is_signed_number(left) {
                Some((**right).clone())
            } else {
                let inner = unit_scale_expr_from_spread(left)?;
                Some(Expr::Binary {
                    op: BinaryOp::Mul,
                    left: Box::new(inner),
                    right: right.clone(),
                })
            }
        }
        Expr::Binary {
            op: BinaryOp::Div,
            left,
            right,
        } => {
            let inner = unit_scale_expr_from_spread(left)?;
            Some(Expr::Binary {
                op: BinaryOp::Div,
                left: Box::new(inner),
                right: right.clone(),
            })
        }
        _ => None,
    }
}

/// Evaluate `nominal ± spread` (or `nominal ± pct%`) consistently across nominal and draw modes.
///
/// - Handles affine temperature tolerances like `25 ± 5 °C` (`25 °C ± 5 K`), `25 °C ± 5 °C`,
///   and `77 ± 9 °F` (`77 °F ± 5 K`) so the spread is treated as a temperature *difference*.
/// - Rejects percentage tolerance on affine `°C`/`°F` temperatures (`25 °C ± 10%`) where
///   multiplicative percentage scaling is physically undefined (use Kelvin or an explicit `± ΔT`).
/// - Lifts compound unit scales like `10 ± 2 km/h` and `1.2 ± 0.15 K/W` onto bare nominals.
fn eval_uncertain_with<E>(
    nominal: &Expr,
    spread: &Expr,
    is_percent: bool,
    draw_z: Option<f64>,
    mut eval_sub: E,
) -> Result<Quantity, MathError>
where
    E: FnMut(&Expr, u64) -> Result<Quantity, MathError>,
{
    let mut nom = eval_sub(nominal, 0)?;
    if is_percent {
        let sp = eval_sub(spread, 1)?;
        if !sp.dimension.is_dimensionless() || sp.absolute {
            return Err(MathError::Eval(
                "Percentage tolerance must be dimensionless.".to_string(),
            ));
        }
        if nom.absolute {
            return Err(MathError::Eval(
                "Percentage tolerance (± %) is undefined for absolute °C/°F temperatures; use an explicit temperature difference (e.g. 25 ± 5 °C or 25 °C ± 5 K) or use Kelvin."
                    .to_string(),
            ));
        }
        if !sp.value.is_finite() {
            return Err(MathError::Eval(
                "The result is not a finite real number.".to_string(),
            ));
        }
        if let Some(z) = draw_z {
            let mag = nom.value.abs() * (sp.value.abs() / 100.0);
            let delta = Quantity::new(z * mag, nom.dimension);
            return Ok(nom.checked_add(delta)?);
        }
        return Ok(nom);
    }

    let sp = if let Some((num_expr, scale)) = extract_affine_temp_spread(spread) {
        let s_num = eval_sub(num_expr, 1)?;
        if !s_num.dimension.is_dimensionless() || s_num.absolute || !s_num.value.is_finite() {
            return Err(MathError::Eval(
                "± spread for °C/°F needs a plain numeric value.".to_string(),
            ));
        }
        if nom.dimension.is_dimensionless() && !nom.absolute {
            nom = match scale {
                AffineTempScale::Celsius => Quantity::from_celsius(nom.value),
                AffineTempScale::Fahrenheit => Quantity::from_fahrenheit(nom.value),
            };
        } else if !nom.dimension.same(Dimension::TEMPERATURE) {
            return Err(MathError::Eval(
                "Nominal value and ± spread must share the same units.".to_string(),
            ));
        }
        let delta_k = match scale {
            AffineTempScale::Celsius => s_num.value.abs(),
            AffineTempScale::Fahrenheit => s_num.value.abs() * 5.0 / 9.0,
        };
        Quantity::new(delta_k, Dimension::TEMPERATURE)
    } else {
        let sp = eval_sub(spread, 1)?;
        if sp.absolute {
            return Err(MathError::Eval(
                "± spread for a temperature must be a temperature difference (e.g. ± 5 K or ± 5 °C)."
                    .to_string(),
            ));
        }
        if nom.dimension.is_dimensionless()
            && !nom.absolute
            && !sp.dimension.is_dimensionless()
        {
            if let Some(unit_expr) = unit_scale_expr_from_spread(spread) {
                if is_unit_expression(&unit_expr) {
                    let unit_q = eval_sub(&unit_expr, 2)?;
                    nom = nom.checked_mul(unit_q)?;
                } else {
                    nom = Quantity::new(nom.value, sp.dimension);
                }
            } else {
                nom = Quantity::new(nom.value, sp.dimension);
            }
        }
        if !nom.dimension.same(sp.dimension) {
            return Err(MathError::Eval(
                "Nominal value and ± spread must share the same units.".to_string(),
            ));
        }
        sp
    };

    if let Some(z) = draw_z {
        let delta = Quantity::new(z * sp.value.abs(), sp.dimension);
        return Ok(nom.checked_add(delta)?);
    }
    Ok(nom)
}

/// Short-circuit evaluation for conditional and boolean special forms (`select`, `if_lt`, `if_le`,
/// `if_gt`, `if_ge`, `and`, `or`) so untaken branches are never evaluated.
fn try_eval_short_circuit<E>(
    name: &str,
    args: &[Expr],
    mut eval_sub: E,
) -> Result<Option<Quantity>, MathError>
where
    E: FnMut(&Expr, u64) -> Result<Quantity, MathError>,
{
    match (name, args.len()) {
        ("select", 3) => {
            let cond = eval_sub(&args[0], 31)?;
            if cond.absolute {
                return Err(MathError::Eval(
                    "Use temperature differences in functions, not absolute Celsius temperatures."
                        .to_string(),
                ));
            }
            if !cond.value.is_finite() {
                return Err(MathError::Eval(
                    "The result is not a finite real number.".to_string(),
                ));
            }
            let chosen = if cond.value > 0.0 {
                eval_sub(&args[1], 32)?
            } else {
                eval_sub(&args[2], 33)?
            };
            if !chosen.value.is_finite() {
                return Err(MathError::Eval(
                    "The result is not a finite real number.".to_string(),
                ));
            }
            Ok(Some(chosen))
        }
        ("if_lt" | "if_le" | "if_gt" | "if_ge", 4) => {
            let x = eval_sub(&args[0], 31)?;
            let y = eval_sub(&args[1], 32)?;
            if !x.dimension.same(y.dimension) {
                return Err(MathError::Eval(format!(
                    "{name} compared values must share the same units."
                )));
            }
            if !x.value.is_finite() || !y.value.is_finite() {
                return Err(MathError::Eval(
                    "The result is not a finite real number.".to_string(),
                ));
            }
            let take_a = match name {
                "if_lt" => x.value < y.value,
                "if_le" => x.value <= y.value,
                "if_gt" => x.value > y.value,
                "if_ge" => x.value >= y.value,
                _ => unreachable!(),
            };
            let chosen = if take_a {
                eval_sub(&args[2], 33)?
            } else {
                eval_sub(&args[3], 34)?
            };
            if !chosen.value.is_finite() {
                return Err(MathError::Eval(
                    "The result is not a finite real number.".to_string(),
                ));
            }
            Ok(Some(chosen))
        }
        ("and", 2) => {
            let a = eval_sub(&args[0], 31)?;
            if a.absolute {
                return Err(MathError::Eval(
                    "Use temperature differences in functions, not absolute Celsius temperatures."
                        .to_string(),
                ));
            }
            if !a.value.is_finite() {
                return Err(MathError::Eval(
                    "The result is not a finite real number.".to_string(),
                ));
            }
            if a.value == 0.0 {
                return Ok(Some(Quantity::scalar(0.0)));
            }
            let b = eval_sub(&args[1], 32)?;
            if b.absolute {
                return Err(MathError::Eval(
                    "Use temperature differences in functions, not absolute Celsius temperatures."
                        .to_string(),
                ));
            }
            if !b.value.is_finite() {
                return Err(MathError::Eval(
                    "The result is not a finite real number.".to_string(),
                ));
            }
            Ok(Some(Quantity::scalar(if b.value != 0.0 { 1.0 } else { 0.0 })))
        }
        ("or", 2) => {
            let a = eval_sub(&args[0], 31)?;
            if a.absolute {
                return Err(MathError::Eval(
                    "Use temperature differences in functions, not absolute Celsius temperatures."
                        .to_string(),
                ));
            }
            if !a.value.is_finite() {
                return Err(MathError::Eval(
                    "The result is not a finite real number.".to_string(),
                ));
            }
            if a.value != 0.0 {
                return Ok(Some(Quantity::scalar(1.0)));
            }
            let b = eval_sub(&args[1], 32)?;
            if b.absolute {
                return Err(MathError::Eval(
                    "Use temperature differences in functions, not absolute Celsius temperatures."
                        .to_string(),
                ));
            }
            if !b.value.is_finite() {
                return Err(MathError::Eval(
                    "The result is not a finite real number.".to_string(),
                ));
            }
            Ok(Some(Quantity::scalar(if b.value != 0.0 { 1.0 } else { 0.0 })))
        }
        _ => Ok(None),
    }
}

fn parse_solve_bounds<E>(
    args: &[Expr],
    guess: Quantity,
    mut eval_sub: E,
) -> Result<(Option<f64>, Option<f64>), MathError>
where
    E: FnMut(&Expr, u64) -> Result<Quantity, MathError>,
{
    if !guess.value.is_finite() {
        return Err(MathError::Eval(
            "solve() initial guess must be a finite real number.".to_string(),
        ));
    }
    let lo_bound = if args.len() >= 4 {
        let lo_q = eval_sub(&args[3], 34)?;
        if !lo_q.value.is_finite() {
            return Err(MathError::Eval(
                "solve() lower bound must be a finite real number.".to_string(),
            ));
        }
        if !lo_q.dimension.same(guess.dimension) {
            return Err(MathError::Eval(
                "solve() lower bound must share the same units as the initial guess.".to_string(),
            ));
        }
        Some(lo_q.value)
    } else {
        None
    };
    let hi_bound = if args.len() >= 5 {
        let hi_q = eval_sub(&args[4], 35)?;
        if !hi_q.value.is_finite() {
            return Err(MathError::Eval(
                "solve() upper bound must be a finite real number.".to_string(),
            ));
        }
        if !hi_q.dimension.same(guess.dimension) {
            return Err(MathError::Eval(
                "solve() upper bound must share the same units as the initial guess.".to_string(),
            ));
        }
        if let Some(lo) = lo_bound {
            if lo >= hi_q.value {
                return Err(MathError::Eval(
                    "solve() lower bound must be strictly less than upper bound.".to_string(),
                ));
            }
        }
        Some(hi_q.value)
    } else {
        None
    };
    Ok((lo_bound, hi_bound))
}

fn validate_solve_residual(r: Quantity) -> Result<f64, MathError> {
    if !r.value.is_finite() {
        return Err(MathError::Eval(
            "solve() residual is not finite.".to_string(),
        ));
    }
    if r.absolute {
        return Err(MathError::Eval(
            "solve() residual cannot be an absolute °C/°F temperature; subtract matching temperatures or use abs_K()."
                .to_string(),
        ));
    }
    Ok(r.value)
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
    if let Some(unit_expr) = unit_scale_expr_from_spread(spread) {
        if is_unit_expression(&unit_expr) {
            let unit_q = evaluate_expr(&unit_expr, resolve, invoke)?;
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
            let z = correlated_draw_unit_interval(source_seed, draw_idx, draw_count);
            eval_uncertain_with(nominal, spread, *is_percent, Some(z), |sub, offset| {
                evaluate_expr_draw_inner(
                    sub,
                    draw_idx,
                    draw_count,
                    source_seed.wrapping_add(offset),
                    resolve,
                    invoke,
                    solve_depth,
                )
            })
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
                    if u == "lb" && is_signed_number(left) {
                        let n = evaluate_expr_draw_inner(
                            left,
                            draw_idx,
                            draw_count,
                            source_seed,
                            resolve,
                            invoke,
                            solve_depth,
                        )?;
                        let unit_q = lookup_unit("lb").unwrap();
                        return Ok(Quantity::new(
                            scale_unit_value(n.value, unit_q.value),
                            unit_q.dimension,
                        ));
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
            if name == "solve" && (3..=5).contains(&args.len()) {
                if solve_depth >= MAX_SOLVE_DEPTH {
                    return Err(MathError::Eval(
                        "Nested solve() depth exceeds maximum of 4.".to_string(),
                    ));
                }
                let Expr::Name { name: var_name, .. } = &args[1] else {
                    return Err(MathError::Eval(
                        "solve(residual, var, guess[, lo[, hi]]) requires a variable name as its second argument."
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
                let (lo_bound, hi_bound) = parse_solve_bounds(args, guess, |sub, offset| {
                    evaluate_expr_draw_inner(
                        sub,
                        draw_idx,
                        draw_count,
                        source_seed.wrapping_add(offset),
                        resolve,
                        invoke,
                        solve_depth,
                    )
                })?;
                let dim = guess.dimension;
                let is_abs = guess.absolute;
                let residual_seed = source_seed.wrapping_add(31);
                let root_x = solve_root_1d(guess.value, (lo_bound, hi_bound), |x| {
                    let bound_q = Quantity {
                        value: x,
                        dimension: dim,
                        absolute: is_abs,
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
                    validate_solve_residual(r)
                })?;
                return Ok(Quantity {
                    value: root_x,
                    dimension: dim,
                    absolute: is_abs,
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
            if let Some(res) = try_eval_short_circuit(name, args, |sub, offset| {
                evaluate_expr_draw_inner(
                    sub,
                    draw_idx,
                    draw_count,
                    source_seed.wrapping_add(offset),
                    resolve,
                    invoke,
                    solve_depth,
                )
            })? {
                return Ok(res);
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

/// Damp a candidate step into optional `[lo, hi]` bounds, approaching a boundary halfway
/// rather than landing directly on a potential open-domain singularity (e.g. `ln(0)`).
fn damp_into_bounds(xc: f64, x_try: f64, lo: Option<f64>, hi: Option<f64>) -> f64 {
    if let Some(l) = lo {
        if x_try < l {
            return if xc > l { l + 0.5 * (xc - l) } else { l };
        }
    }
    if let Some(h) = hi {
        if x_try > h {
            return if xc < h { h - 0.5 * (h - xc) } else { h };
        }
    }
    x_try
}

/// 1D implicit root-finder: scale-relative, domain-bounded hybrid secant + bracket search -> Brent's method.
fn solve_root_1d<F>(
    raw_x0: f64,
    bounds: (Option<f64>, Option<f64>),
    mut eval_f: F,
) -> Result<f64, MathError>
where
    F: FnMut(f64) -> Result<f64, MathError>,
{
    const MAX_EVALS: usize = 80;
    const F_TOL: f64 = 1e-12;
    const X_TOL: f64 = 1e-12;
    const F_ACCEPT: f64 = 1e-6;

    let (lo, hi) = bounds;
    let mut evals = 0usize;
    let mut call_f = |evals: &mut usize, x: f64| -> Result<f64, MathError> {
        if *evals >= MAX_EVALS {
            return Err(MathError::Eval(
                "solve() did not converge within 80 evaluations.".to_string(),
            ));
        }
        if let Some(l) = lo {
            if x < l {
                return Err(MathError::Eval(
                    "solve() stepped below lower bound.".to_string(),
                ));
            }
        }
        if let Some(h) = hi {
            if x > h {
                return Err(MathError::Eval(
                    "solve() stepped above upper bound.".to_string(),
                ));
            }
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

    // Clamp initial guess into [lo, hi]; if an endpoint is singular (e.g. ln(0)), fall back to interior midpoint.
    let mut x0 = raw_x0;
    if let Some(l) = lo {
        if x0 < l {
            x0 = l;
        }
    }
    if let Some(h) = hi {
        if x0 > h {
            x0 = h;
        }
    }
    let f0 = match call_f(&mut evals, x0) {
        Ok(v) => v,
        Err(first_err) => {
            if let (Some(l), Some(h)) = (lo, hi) {
                let mid = l + 0.5 * (h - l);
                if (mid - x0).abs() > 0.0 {
                    x0 = mid;
                    call_f(&mut evals, x0)?
                } else {
                    return Err(first_err);
                }
            } else {
                return Err(first_err);
            }
        }
    };
    if f0 == 0.0 {
        return Ok(x0);
    }

    // Characteristic x-scale purely relative to guess / bounds (never hardcoded 1e-4 / 0.1).
    let x_scale = if x0.abs() > 0.0 {
        x0.abs()
    } else if let (Some(l), Some(h)) = (lo, hi) {
        (h - l).abs().max(f64::MIN_POSITIVE)
    } else if let Some(l) = lo.filter(|v| v.abs() > 0.0) {
        l.abs()
    } else if let Some(h) = hi.filter(|v| v.abs() > 0.0) {
        h.abs()
    } else {
        1.0
    };

    // Choose proportional finite-difference probe x1 inside [lo, hi].
    let mut base_dx = x_scale * 1e-5;
    if x0 + base_dx == x0 {
        base_dx = x_scale * 1e-3;
    }
    if let (Some(l), Some(h)) = (lo, hi) {
        base_dx = base_dx.min(0.25 * (h - l));
    }
    let probe_candidates = [
        x0 + base_dx,
        x0 - base_dx,
        x0 + 0.1 * base_dx,
        x0 - 0.1 * base_dx,
    ];
    let mut x1_opt: Option<(f64, f64)> = None;
    let mut last_probe_err: Option<MathError> = None;
    for cand in probe_candidates {
        if (cand - x0).abs() == 0.0 {
            continue;
        }
        match call_f(&mut evals, cand) {
            Ok(val) => {
                x1_opt = Some((cand, val));
                break;
            }
            Err(e) => last_probe_err = Some(e),
        }
    }
    let Some((x1, f1)) = x1_opt else {
        return Err(last_probe_err.unwrap_or_else(|| {
            MathError::Eval("solve() could not evaluate finite-difference probe.".to_string())
        }));
    };
    if f1 == 0.0 {
        return Ok(x1);
    }

    // Scale-relative residual norm (NEVER clamped by `.max(1.0)` so pA / pF / nm solve accurately).
    let slope_scale = ((f1 - f0) / (x1 - x0)).abs() * x_scale;
    let f_scale = f0.abs().max(slope_scale);
    if f0.abs() <= F_TOL * f_scale {
        return Ok(x0);
    }
    if f1.abs() <= F_TOL * f_scale {
        return Ok(x1);
    }

    let mut bracket: Option<(f64, f64, f64, f64)> = if f0 * f1 < 0.0 {
        Some((x0, f0, x1, f1))
    } else {
        None
    };

    // Phase 1: Damped secant iterations (fast superlinear convergence; captures bracket on sign flip)
    if bracket.is_none() {
        let mut xp = x0;
        let mut fp = f0;
        let mut xc = x1;
        let mut fc = f1;
        while evals < 28 {
            let denom = fc - fp;
            if denom.abs() <= f64::MIN_POSITIVE * 1e6 {
                break;
            }
            let raw_step = -fc * (xc - xp) / denom;
            if !raw_step.is_finite() {
                break;
            }
            let cur_scale = xc.abs().max((xc - xp).abs()).max(x_scale * 1e-3);
            let max_step = 10.0 * cur_scale;
            let mut step = raw_step.clamp(-max_step, max_step);
            let mut accepted = None;
            for _ in 0..4 {
                let xn = damp_into_bounds(xc, xc + step, lo, hi);
                if !xn.is_finite() || (xn - xc).abs() <= f64::EPSILON * xc.abs() {
                    break;
                }
                match call_f(&mut evals, xn) {
                    Ok(v) => {
                        accepted = Some((xn, v));
                        break;
                    }
                    Err(_) => {
                        step *= 0.5;
                    }
                }
            }
            let Some((xn, fn_val)) = accepted else {
                break;
            };
            if fn_val.abs() <= F_TOL * f_scale {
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

    // Phase 2: Scale-relative / bounded bracket search
    if bracket.is_none() {
        if let (Some(l), Some(h)) = (lo, hi) {
            // Bounded search: probe endpoints (backing off slightly if singular) and interior grid.
            let span = h - l;
            let mut samples: Vec<(f64, f64)> = vec![(x0, f0), (x1, f1)];
            // Endpoints and near-endpoint probes
            let mut probe_pts: Vec<f64> = vec![l, l + 1e-9 * span, h, h - 1e-9 * span];
            // Geometric probes if bounds are positive and span multiple decades
            if l > 0.0 && h / l > 100.0 {
                let log_lo = l.ln();
                let log_hi = h.ln();
                for k in 1..8 {
                    let frac = k as f64 / 8.0;
                    probe_pts.push((log_lo + frac * (log_hi - log_lo)).exp());
                }
            } else if l >= 0.0 && h > 0.0 && x0 > 0.0 {
                // Approach l geometrically from x0 for open lower bounds like ln(x) on [0, 100]
                let mut cur = x0;
                for _ in 0..8 {
                    cur = l + 0.25 * (cur - l);
                    probe_pts.push(cur);
                }
            }
            // Linear interior probes across [l, h]
            for k in 1..8 {
                probe_pts.push(l + (k as f64 / 8.0) * span);
            }
            for pt in probe_pts {
                if evals >= 50 {
                    break;
                }
                if let Ok(val) = call_f(&mut evals, pt) {
                    if val.abs() <= F_TOL * f_scale {
                        return Ok(pt);
                    }
                    samples.push((pt, val));
                    // Check immediately against x0 and adjacent sorted samples
                    samples.sort_by(|a, b| a.0.total_cmp(&b.0));
                    for win in samples.windows(2) {
                        if win[0].1 * win[1].1 < 0.0 {
                            bracket = Some((win[0].0, win[0].1, win[1].0, win[1].1));
                            break;
                        }
                    }
                    if bracket.is_some() {
                        break;
                    }
                }
            }
        } else {
            // Unbounded or one-sided bound: proportional symmetric expansion around x0.
            let mut h = x_scale * 0.1;
            let mut last_lo_x = x0;
            let mut last_hi_x = x0;
            let mut tried_lo_edge = false;
            let mut tried_hi_edge = false;
            while evals + 2 < 52 && h.is_finite() {
                let mut progressed = false;
                let cand_hi = match hi {
                    Some(ub) if x0 + h >= ub => {
                        if !tried_hi_edge {
                            tried_hi_edge = true;
                            Some(ub)
                        } else if ub - last_hi_x > f64::EPSILON * ub.abs() {
                            Some(last_hi_x + 0.5 * (ub - last_hi_x))
                        } else {
                            None
                        }
                    }
                    _ => Some(x0 + h),
                };
                if let Some(x_hi) = cand_hi {
                    progressed = true;
                    if let Ok(f_hi) = call_f(&mut evals, x_hi) {
                        last_hi_x = x_hi;
                        if f_hi.abs() <= F_TOL * f_scale {
                            return Ok(x_hi);
                        }
                        if f0 * f_hi < 0.0 {
                            bracket = Some((x0, f0, x_hi, f_hi));
                            break;
                        }
                    }
                }
                let cand_lo = match lo {
                    Some(lb) if x0 - h <= lb => {
                        if !tried_lo_edge {
                            tried_lo_edge = true;
                            Some(lb)
                        } else if last_lo_x - lb > f64::EPSILON * lb.abs() {
                            Some(lb + 0.5 * (last_lo_x - lb))
                        } else {
                            None
                        }
                    }
                    _ => Some(x0 - h),
                };
                if let Some(x_lo) = cand_lo {
                    progressed = true;
                    if let Ok(f_lo) = call_f(&mut evals, x_lo) {
                        last_lo_x = x_lo;
                        if f_lo.abs() <= F_TOL * f_scale {
                            return Ok(x_lo);
                        }
                        if f0 * f_lo < 0.0 {
                            bracket = Some((x_lo, f_lo, x0, f0));
                            break;
                        }
                    }
                }
                if !progressed {
                    break;
                }
                h *= 2.0;
            }
        }
    }

    // Phase 3: Brent's method on the sign-change bracket
    let Some((mut a, mut fa, mut b, mut fb)) = bracket else {
        return Err(MathError::Eval(
            "solve() did not converge or bracket a root. Try a closer initial guess or explicit bounds."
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
        if fb.abs() <= F_TOL * f_scale {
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
        let tol1 = 2.0 * f64::EPSILON * b.abs() + 0.5 * X_TOL * b.abs() + 1e-300;
        let xm = 0.5 * (c - b);
        if fb.abs() <= F_TOL * f_scale {
            return Ok(b);
        }
        if xm.abs() <= tol1 {
            if fb.abs() <= F_ACCEPT * f_scale {
                return Ok(b);
            }
            return Err(MathError::Eval(
                "solve() bracket collapsed around a discontinuity without converging.".to_string(),
            ));
        }
        if e.abs() >= tol1 && fa.abs() > fb.abs() {
            let s = fb / fa;
            let (mut p, mut q) =
                if (a - c).abs() <= f64::EPSILON * a.abs().max(c.abs()) {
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

    if fb.abs() <= F_ACCEPT * f_scale {
        return Ok(b);
    }
    Err(MathError::Eval(
        "solve() did not converge within 80 evaluations. Try a closer initial guess or tighter bounds."
            .to_string(),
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

fn collect_direct_calls(expr: &Expr, out: &mut BTreeSet<String>) {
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
        Expr::Uncertain {
            nominal, spread, ..
        } => {
            collect_direct_calls(nominal, out);
            collect_direct_calls(spread, out);
        }
        Expr::Binary { left, right, .. } => {
            collect_direct_calls(left, out);
            collect_direct_calls(right, out);
        }
        _ => {}
    }
}
