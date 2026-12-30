//! Expression evaluator and batch statement solver with cycle detection and gates.

use std::collections::{BTreeMap, HashMap, HashSet};

use manifold_units::{
    display, is_core_unit, lookup_unit, scale_unit_value, unit_label, Quantity,
};

use crate::ast::{BinaryOp, CheckedConstraint, Expr, MathError, Relation, Statement};
use crate::builtins::{call_builtin, is_builtin_function, lookup_constant};
use crate::parser::parse_statement;

#[derive(Debug, Clone, Default)]
pub struct Solved {
    pub statements: BTreeMap<String, Statement>,
    pub values: BTreeMap<String, Quantity>,
    pub errors: BTreeMap<String, String>,
    pub constraints: BTreeMap<String, CheckedConstraint>,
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
            let q = evaluate_expr(inner, resolve, invoke)?;
            Ok(q.checked_neg()?)
        }
        Expr::Call { name, args } => {
            let mut eval_args = Vec::with_capacity(args.len());
            for a in args {
                eval_args.push(evaluate_expr(a, resolve, invoke)?);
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
                        let n = evaluate_expr(left, resolve, invoke)?;
                        if !n.dimension.is_dimensionless() || n.absolute {
                            return Err(MathError::Eval(
                                "°C needs a plain numeric value.".to_string(),
                            ));
                        }
                        return Ok(Quantity::from_celsius(n.value));
                    }
                    if u == "degF" {
                        let n = evaluate_expr(left, resolve, invoke)?;
                        if !n.dimension.is_dimensionless() || n.absolute {
                            return Err(MathError::Eval(
                                "°F needs a plain numeric value.".to_string(),
                            ));
                        }
                        return Ok(Quantity::from_fahrenheit(n.value));
                    }
                    if u == "lb" && is_signed_number(left) {
                        let n = evaluate_expr(left, resolve, invoke)?;
                        let unit_q = lookup_unit("lb").unwrap();
                        return Ok(Quantity::new(
                            scale_unit_value(n.value, unit_q.value),
                            unit_q.dimension,
                        ));
                    }
                }
            }
            let a = evaluate_expr(left, resolve, invoke)?;
            let b = evaluate_expr(right, resolve, invoke)?;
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
    let mut statements = BTreeMap::new();
    let mut by_name: HashMap<String, String> = HashMap::new();
    let mut errors = BTreeMap::new();

    for (id, text) in lines {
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
                let bound = ctx.eval_in_scope(&stmt.expression, None)?;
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
        let res = self.eval_in_scope(&stmt.expression, None);
        self.visiting.remove(name);
        let q = res?;
        self.values.insert(name.to_string(), q);
        Ok(q)
    }

    fn invoke_user_fn(
        &mut self,
        name: &str,
        args: &[Quantity],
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
        let res = self.eval_in_scope(&stmt.expression, Some(&locals));
        self.call_depth -= 1;
        self.call_stack.remove(name);
        Ok(Some(res?))
    }

    fn eval_in_scope(
        &mut self,
        expr: &Expr,
        locals: Option<&HashMap<String, Quantity>>,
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
            Expr::UnaryNeg(inner) => Ok(self.eval_in_scope(inner, locals)?.checked_neg()?),
            Expr::Call { name, args } => {
                let mut eval_args = Vec::with_capacity(args.len());
                for a in args {
                    eval_args.push(self.eval_in_scope(a, locals)?);
                }
                if is_builtin_function(name) {
                    return call_builtin(name, &eval_args);
                }
                if let Some(res) = self.invoke_user_fn(name, &eval_args)? {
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
                            let n = self.eval_in_scope(left, locals)?;
                            if !n.dimension.is_dimensionless() || n.absolute {
                                return Err(MathError::Eval(
                                    "°C needs a plain numeric value.".to_string(),
                                ));
                            }
                            return Ok(Quantity::from_celsius(n.value));
                        }
                        if u == "degF" {
                            let n = self.eval_in_scope(left, locals)?;
                            if !n.dimension.is_dimensionless() || n.absolute {
                                return Err(MathError::Eval(
                                    "°F needs a plain numeric value.".to_string(),
                                ));
                            }
                            return Ok(Quantity::from_fahrenheit(n.value));
                        }
                        if u == "lb" && is_signed_number(left) {
                            let n = self.eval_in_scope(left, locals)?;
                            let unit_q = lookup_unit("lb").unwrap();
                            return Ok(Quantity::new(
                                scale_unit_value(n.value, unit_q.value),
                                unit_q.dimension,
                            ));
                        }
                    }
                }
                let a = self.eval_in_scope(left, locals)?;
                let b = self.eval_in_scope(right, locals)?;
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
