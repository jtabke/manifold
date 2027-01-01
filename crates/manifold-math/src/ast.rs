//! AST, statement, and error types for Manifold engineering math.

use std::borrow::Cow;
use std::collections::BTreeSet;

use manifold_units::{is_core_unit, Quantity, UnitError};
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::builtins::is_builtin_function;

/// Multi-letter core units and affine temperatures remain reserved as unit names,
/// whereas single-letter physics symbols (`m`, `N`, `J`, `K`, `W`, `s`) may be defined
/// as variables, function parameters, or `solve()` unknowns while still working as
/// trailing units (`5 m`, `10 W`, `2 s`).
pub(crate) fn is_reserved_unit_name(name: &str) -> bool {
    name == "degC" || name == "degF" || (is_core_unit(name) && name.len() > 1)
}

/// Normalize Unicode variants (`μ` U+03BC -> `µ` U+00B5, `Ω` U+2126 -> `Ω` U+03A9)
/// when looking up unit tokens in `manifold-units`.
pub(crate) fn canonicalize_unit_token(name: &str) -> Cow<'_, str> {
    if name.contains('μ') || name.contains('Ω') {
        Cow::Owned(name.replace('μ', "µ").replace('Ω', "Ω"))
    } else {
        Cow::Borrowed(name)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum BinaryOp {
    Add,
    Sub,
    Mul,
    Div,
    Pow,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Expr {
    Number(f64),
    Name {
        name: String,
        #[serde(default)]
        param: bool,
    },
    Unit(String),
    Constant(String),
    Call {
        name: String,
        args: Vec<Expr>,
    },
    UnaryNeg(Box<Expr>),
    /// Nominal ± spread uncertainty literal (e.g. `1.2 ± 0.15 K/W` or `25 mOhm ± 10%`).
    Uncertain {
        nominal: Box<Expr>,
        spread: Box<Expr>,
        is_percent: bool,
    },
    Binary {
        op: BinaryOp,
        left: Box<Expr>,
        right: Box<Expr>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Relation {
    Assign,
    Le,
    Ge,
    Lt,
    Gt,
}

impl Relation {
    pub fn glyph(self) -> &'static str {
        match self {
            Self::Assign => ":=",
            Self::Le => "≤",
            Self::Ge => "≥",
            Self::Lt => "<",
            Self::Gt => ">",
        }
    }

    pub fn passes(self, actual: f64, bound: f64) -> bool {
        match self {
            Self::Assign => true,
            Self::Le => actual <= bound,
            Self::Ge => actual >= bound,
            Self::Lt => actual < bound,
            Self::Gt => actual > bound,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Statement {
    pub name: String,
    pub relation: Relation,
    pub expression: Expr,
    pub raw: String,
    #[serde(default)]
    pub anonymous: bool,
    #[serde(default)]
    pub params: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_unit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheckedConstraint {
    pub id: String,
    pub name: String,
    pub relation: Relation,
    pub pass: bool,
    pub actual: Quantity,
    pub bound: Quantity,
    pub boundary: Option<String>,
    pub raw: String,
}

#[derive(Debug, Error, Clone, PartialEq)]
pub enum MathError {
    #[error("{0}")]
    Parse(String),
    #[error("{0}")]
    Eval(String),
    #[error(transparent)]
    Unit(#[from] UnitError),
}

/// Collect all variable and user-function names referenced by an expression.
pub fn references(expr: &Expr) -> Vec<String> {
    let mut out = BTreeSet::new();
    collect_refs(expr, &mut out);
    out.into_iter().collect()
}

fn collect_refs(expr: &Expr, out: &mut BTreeSet<String>) {
    match expr {
        Expr::Name { name, param } => {
            if !*param && !is_reserved_unit_name(name) {
                out.insert(name.clone());
            }
        }
        Expr::Call { name, args } => {
            if name == "solve" && (3..=5).contains(&args.len()) {
                let mut inner = BTreeSet::new();
                collect_refs(&args[0], &mut inner);
                if let Expr::Name { name: var_name, .. } = &args[1] {
                    inner.remove(var_name);
                }
                out.extend(inner);
                for a in &args[2..] {
                    collect_refs(a, out);
                }
                return;
            }
            if name == "prev" && args.len() == 2 {
                collect_refs(&args[1], out);
                return;
            }
            if !is_builtin_function(name) {
                out.insert(name.clone());
            }
            for a in args {
                collect_refs(a, out);
            }
        }
        Expr::UnaryNeg(inner) => collect_refs(inner, out),
        Expr::Uncertain {
            nominal, spread, ..
        } => {
            collect_refs(nominal, out);
            collect_refs(spread, out);
        }
        Expr::Binary { left, right, .. } => {
            collect_refs(left, out);
            collect_refs(right, out);
        }
        Expr::Number(_) | Expr::Unit(_) | Expr::Constant(_) => {}
    }
}

fn is_numeric_literal(expr: &Expr) -> bool {
    match expr {
        Expr::Number(_) => true,
        Expr::UnaryNeg(inner) => is_numeric_literal(inner),
        _ => false,
    }
}

pub fn is_unit_expression(expr: &Expr) -> bool {
    match expr {
        Expr::Unit(_) => true,
        Expr::Name { name, .. } => manifold_units::lookup_unit(name).is_some(),
        Expr::Binary {
            op: BinaryOp::Pow,
            left,
            right,
        } => is_unit_expression(left) && is_numeric_literal(right),
        Expr::Binary {
            op: BinaryOp::Mul | BinaryOp::Div,
            left,
            right,
        } => is_unit_expression(left) && is_unit_expression(right),
        _ => false,
    }
}

/// True when the expression is a pure quantity literal (e.g. `25 °C`, `-20`, `12 W/(m^2*K)`)
/// rather than arithmetic like `2 + 3` or `(2 m)*(3 m)`.
pub fn is_quantity_literal(expr: &Expr) -> bool {
    if is_numeric_literal(expr) {
        return true;
    }
    match expr {
        Expr::UnaryNeg(inner) => is_quantity_literal(inner),
        Expr::Uncertain {
            nominal, spread, ..
        } => is_quantity_literal(nominal) && is_quantity_literal(spread),
        Expr::Binary {
            op: BinaryOp::Mul | BinaryOp::Div,
            left,
            right,
        } => is_quantity_literal(left) && is_unit_expression(right),
        _ => false,
    }
}
