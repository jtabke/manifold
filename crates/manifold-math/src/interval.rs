//! Outward-rounded IEEE-754 Interval & First-Order Affine Arithmetic for guaranteed bounds.
//!
//! Preserves linear correlation (`x - x == 0`) across multi-card causal chains while enclosing
//! IEEE-754 rounding error via `f64::next_down()` / `f64::next_up()`.

use std::collections::BTreeMap;

use manifold_units::{lookup_unit, Dimension, Quantity};

use crate::ast::{canonicalize_unit_token, BinaryOp, Expr, MathError};
use crate::builtins::lookup_constant;

#[inline]
fn round_down(v: f64) -> f64 {
    if v.is_finite() { v.next_down() } else { v }
}

#[inline]
fn round_up(v: f64) -> f64 {
    if v.is_finite() { v.next_up() } else { v }
}

/// Outward-rounded closed interval `[lo, hi]`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Interval {
    pub lo: f64,
    pub hi: f64,
}

#[allow(clippy::should_implement_trait)]
impl Interval {
    pub fn point(v: f64) -> Self {
        Self { lo: v, hi: v }
    }

    pub fn new(lo: f64, hi: f64) -> Self {
        if lo <= hi { Self { lo, hi } } else { Self { lo: hi, hi: lo } }
    }

    pub fn is_finite(self) -> bool {
        self.lo.is_finite() && self.hi.is_finite()
    }

    pub fn width(self) -> f64 {
        round_up(self.hi - self.lo)
    }

    pub fn mid(self) -> f64 {
        0.5 * self.lo + 0.5 * self.hi
    }

    pub fn add(self, rhs: Self) -> Self {
        Self::new(round_down(self.lo + rhs.lo), round_up(self.hi + rhs.hi))
    }

    pub fn sub(self, rhs: Self) -> Self {
        Self::new(round_down(self.lo - rhs.hi), round_up(self.hi - rhs.lo))
    }

    pub fn neg(self) -> Self {
        Self { lo: -self.hi, hi: -self.lo }
    }

    pub fn mul(self, rhs: Self) -> Self {
        let p = [self.lo * rhs.lo, self.lo * rhs.hi, self.hi * rhs.lo, self.hi * rhs.hi];
        let lo = p.iter().copied().fold(f64::INFINITY, f64::min);
        let hi = p.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        Self::new(round_down(lo), round_up(hi))
    }

    pub fn div(self, rhs: Self) -> Result<Self, MathError> {
        if rhs.lo <= 0.0 && rhs.hi >= 0.0 {
            return Err(MathError::Eval("Division interval crosses zero".into()));
        }
        let inv = Self::new(round_down(1.0 / rhs.hi), round_up(1.0 / rhs.lo));
        Ok(self.mul(inv))
    }

    pub fn abs(self) -> Self {
        if self.lo >= 0.0 { self }
        else if self.hi <= 0.0 { self.neg() }
        else { Self::new(0.0, self.lo.abs().max(self.hi.abs())) }
    }

    pub fn sqrt(self) -> Result<Self, MathError> {
        if self.hi < 0.0 {
            return Err(MathError::Eval("sqrt of negative interval".into()));
        }
        let lo = if self.lo <= 0.0 { 0.0 } else { round_down(self.lo.sqrt()) };
        Ok(Self::new(lo, round_up(self.hi.sqrt())))
    }

    pub fn exp(self) -> Self {
        Self::new(round_down(self.lo.exp()).max(0.0), round_up(self.hi.exp()))
    }

    pub fn ln(self) -> Result<Self, MathError> {
        if self.lo <= 0.0 {
            return Err(MathError::Eval("ln interval includes non-positive values".into()));
        }
        Ok(Self::new(round_down(self.lo.ln()), round_up(self.hi.ln())))
    }

    pub fn pow_scalar(self, exp: f64) -> Result<Self, MathError> {
        if !exp.is_finite() {
            return Err(MathError::Eval("Non-finite exponent".into()));
        }
        if (exp - 0.0).abs() < 1e-12 {
            return Ok(Self::point(1.0));
        }
        let rounded = exp.round();
        if (exp - rounded).abs() < 1e-12 {
            let n = rounded as i32;
            if n < 0 {
                return Self::point(1.0).div(self.pow_scalar(-exp)?);
            }
            if n % 2 == 0 {
                let a = self.abs();
                return Ok(Self::new(round_down(a.lo.powi(n)), round_up(a.hi.powi(n))));
            }
            return Ok(Self::new(round_down(self.lo.powi(n)), round_up(self.hi.powi(n))));
        }
        if self.lo < 0.0 {
            return Err(MathError::Eval("Fractional power of negative interval".into()));
        }
        let a = self.lo.powf(exp);
        let b = self.hi.powf(exp);
        Ok(Self::new(round_down(a.min(b)), round_up(a.max(b))))
    }

    pub fn sin(self) -> Self {
        if self.width() >= std::f64::consts::TAU {
            return Self::new(-1.0, 1.0);
        }
        let mut lo = self.lo.sin().min(self.hi.sin());
        let mut hi = self.lo.sin().max(self.hi.sin());
        let tau = std::f64::consts::TAU;
        let k_min = ((self.lo - std::f64::consts::FRAC_PI_2) / tau).ceil() as i64;
        let k_max = ((self.hi - std::f64::consts::FRAC_PI_2) / tau).floor() as i64;
        if k_min <= k_max { hi = 1.0; }
        let k2_min = ((self.lo + std::f64::consts::FRAC_PI_2) / tau).ceil() as i64;
        let k2_max = ((self.hi + std::f64::consts::FRAC_PI_2) / tau).floor() as i64;
        if k2_min <= k2_max { lo = -1.0; }
        Self::new(round_down(lo).max(-1.0), round_up(hi).min(1.0))
    }

    pub fn cos(self) -> Self {
        self.add(Self::point(std::f64::consts::FRAC_PI_2)).sin()
    }
}

/// First-order Affine Form: `center + sum_i (terms[i] * eps_i) + [-err, +err]`, with `eps_i in [-1, 1]`.
#[derive(Debug, Clone, PartialEq)]
pub struct Affine {
    pub center: f64,
    pub terms: BTreeMap<usize, f64>,
    pub err: f64,
}

#[allow(clippy::should_implement_trait)]
impl Affine {
    pub fn constant(v: f64) -> Self {
        Self { center: v, terms: BTreeMap::new(), err: 0.0 }
    }

    pub fn from_noise(noise_id: usize, lo: f64, hi: f64) -> Self {
        let mid = 0.5 * lo + 0.5 * hi;
        let rad = round_up((hi - mid).abs().max((mid - lo).abs()));
        let mut terms = BTreeMap::new();
        if rad > 0.0 {
            terms.insert(noise_id, rad);
        }
        Self { center: mid, terms, err: 0.0 }
    }

    pub fn from_interval(iv: Interval) -> Self {
        let mid = iv.mid();
        let rad = round_up((iv.hi - mid).abs().max((mid - iv.lo).abs()));
        Self { center: mid, terms: BTreeMap::new(), err: rad }
    }

    pub fn radius(&self) -> f64 {
        let mut r = self.err.max(0.0);
        for &c in self.terms.values() {
            r = round_up(r + c.abs());
        }
        r
    }

    pub fn to_interval(&self) -> Interval {
        let r = self.radius();
        Interval::new(round_down(self.center - r), round_up(self.center + r))
    }

    pub fn neg(&self) -> Self {
        Self {
            center: -self.center,
            terms: self.terms.iter().map(|(&k, &v)| (k, -v)).collect(),
            err: self.err,
        }
    }

    pub fn scale(&self, k: f64) -> Self {
        if k == 0.0 {
            return Self::constant(0.0);
        }
        let mut err = round_up(self.err * k.abs());
        let mut terms = BTreeMap::new();
        for (&id, &v) in &self.terms {
            let prod = v * k;
            err = round_up(err + (round_up(prod) - prod).abs());
            if prod != 0.0 {
                terms.insert(id, prod);
            }
        }
        let c = self.center * k;
        err = round_up(err + (round_up(c) - c).abs());
        Self { center: c, terms, err }
    }

    pub fn add(&self, rhs: &Self) -> Self {
        let mut terms = self.terms.clone();
        let mut err = round_up(self.err + rhs.err);
        for (&id, &rv) in &rhs.terms {
            let lv = terms.get(&id).copied().unwrap_or(0.0);
            let sum = lv + rv;
            let eps = (round_up(sum) - sum).abs();
            err = round_up(err + eps);
            if sum == 0.0 { terms.remove(&id); } else { terms.insert(id, sum); }
        }
        let c = self.center + rhs.center;
        err = round_up(err + (round_up(c) - c).abs());
        Self { center: c, terms, err }
    }

    pub fn sub(&self, rhs: &Self) -> Self {
        self.add(&rhs.neg())
    }

    pub fn mul(&self, rhs: &Self) -> Self {
        if self.terms.is_empty() && self.err == 0.0 {
            return rhs.scale(self.center);
        }
        if rhs.terms.is_empty() && rhs.err == 0.0 {
            return self.scale(rhs.center);
        }
        let r_a = self.radius();
        let r_b = rhs.radius();
        let lin = self.scale(rhs.center).add(&rhs.scale(self.center));
        let c_corr = -self.center * rhs.center;
        let quad_err = round_up(r_a * r_b);
        let mut out = lin.add(&Self::constant(c_corr));
        out.err = round_up(out.err + quad_err);
        out
    }

    pub fn div(&self, rhs: &Self) -> Result<Self, MathError> {
        let iv_b = rhs.to_interval();
        if iv_b.lo <= 0.0 && iv_b.hi >= 0.0 {
            return Err(MathError::Eval("Division interval crosses zero".into()));
        }
        if rhs.terms.is_empty() && rhs.err == 0.0 {
            return Ok(self.scale(1.0 / rhs.center));
        }
        // Chebyshev linear enclosure of 1/y over [lo, hi] (same sign)
        let neg = iv_b.hi < 0.0;
        let (a, b) = if neg { (-iv_b.hi, -iv_b.lo) } else { (iv_b.lo, iv_b.hi) };
        let alpha = -1.0 / (a * b);
        let p = (a * b).sqrt();
        let f_a = 1.0 / a;
        let f_p = 1.0 / p;
        let d_a = f_a - alpha * a;
        let d_p = f_p - alpha * p;
        let beta = 0.5 * (d_a + d_p);
        let delta = round_up(0.5 * (d_a - d_p).abs() + (round_up(beta) - beta).abs());
        let inv_b = if neg {
            rhs.neg().scale(alpha).add(&Self { center: beta, terms: BTreeMap::new(), err: delta }).neg()
        } else {
            rhs.scale(alpha).add(&Self { center: beta, terms: BTreeMap::new(), err: delta })
        };
        Ok(self.mul(&inv_b))
    }

    /// Monotonic/nonlinear unary fallback: tight interval enclosure wrapped cleanly.
    pub fn from_unary_interval(iv: Interval) -> Self {
        Self::from_interval(iv)
    }
}

#[derive(Debug, Clone)]
pub struct AffineQuantity {
    pub val: Affine,
    pub dim: Dimension,
    pub absolute: bool,
}

impl AffineQuantity {
    pub fn from_scalar(q: Quantity) -> Self {
        Self { val: Affine::constant(q.value), dim: q.dimension, absolute: q.absolute }
    }

    pub fn to_interval(&self) -> Interval {
        self.val.to_interval()
    }
}

fn affine_unit_from_name(u: &str) -> Result<AffineQuantity, MathError> {
    let canon = canonicalize_unit_token(u);
    let def = lookup_unit(&canon).ok_or_else(|| MathError::Eval(format!("Unknown unit {u}")))?;
    Ok(AffineQuantity { val: Affine::constant(def.value), dim: def.dimension, absolute: def.absolute })
}

/// Evaluate a `manifold-math` `Expr` in outward-rounded Affine Arithmetic.
pub fn eval_expr_affine(
    expr: &Expr,
    env: &BTreeMap<String, AffineQuantity>,
) -> Result<AffineQuantity, MathError> {
    match expr {
        Expr::Number(n) => Ok(AffineQuantity { val: Affine::constant(*n), dim: Dimension::new([0.0; 8]), absolute: false }),
        Expr::Constant(c) => {
            let v = lookup_constant(c).ok_or_else(|| MathError::Eval(format!("Unknown constant {c}")))?;
            Ok(AffineQuantity { val: Affine::constant(v), dim: Dimension::new([0.0; 8]), absolute: false })
        }
        Expr::Unit(u) => affine_unit_from_name(u),
        Expr::Name { name, .. } => {
            if let Some(q) = env.get(name) {
                return Ok(q.clone());
            }
            if let Ok(q) = affine_unit_from_name(name) {
                return Ok(q);
            }
            Err(MathError::Eval(format!("Unbound symbol {name}")))
        }
        Expr::UnaryNeg(inner) => {
            let q = eval_expr_affine(inner, env)?;
            Ok(AffineQuantity { val: q.val.neg(), dim: q.dim, absolute: false })
        }
        Expr::Uncertain { nominal, .. } => eval_expr_affine(nominal, env),
        Expr::Binary { op, left, right } => {
            // Handle affine temperature literals like `25 °C` or `70 degF`
            if matches!(op, BinaryOp::Mul) {
                if let Expr::Unit(u) = right.as_ref() {
                    let canon = canonicalize_unit_token(u);
                    if matches!(canon.as_ref(), "°C" | "degC" | "°F" | "degF") {
                        let lq = eval_expr_affine(left, env)?;
                        if lq.dim.is_dimensionless() {
                            let (scale, offset) = if matches!(canon.as_ref(), "°F" | "degF") {
                                (5.0 / 9.0, 459.67 * 5.0 / 9.0)
                            } else {
                                (1.0, 273.15)
                            };
                            let def = lookup_unit(&canon).unwrap();
                            let scaled = lq.val.scale(scale).add(&Affine::constant(offset));
                            return Ok(AffineQuantity { val: scaled, dim: def.dimension, absolute: true });
                        }
                    }
                }
            }
            let l = eval_expr_affine(left, env)?;
            let r = eval_expr_affine(right, env)?;
            match op {
                BinaryOp::Add => {
                    if !l.dim.same(r.dim) {
                        return Err(MathError::Eval("Dimension mismatch in addition".into()));
                    }
                    Ok(AffineQuantity { val: l.val.add(&r.val), dim: l.dim, absolute: l.absolute || r.absolute })
                }
                BinaryOp::Sub => {
                    if !l.dim.same(r.dim) {
                        return Err(MathError::Eval("Dimension mismatch in subtraction".into()));
                    }
                    Ok(AffineQuantity { val: l.val.sub(&r.val), dim: l.dim, absolute: l.absolute && !r.absolute })
                }
                BinaryOp::Mul => {
                    if (l.absolute && !r.dim.is_dimensionless()) || (r.absolute && !l.dim.is_dimensionless()) {
                        return Err(MathError::Eval("Cannot multiply absolute temperature by dimensioned quantity".into()));
                    }
                    Ok(AffineQuantity { val: l.val.mul(&r.val), dim: l.dim.mul_dim(r.dim), absolute: false })
                }
                BinaryOp::Div => {
                    if (l.absolute && !r.dim.is_dimensionless()) || (r.absolute && !l.dim.is_dimensionless()) {
                        return Err(MathError::Eval("Cannot divide absolute temperature by dimensioned quantity".into()));
                    }
                    Ok(AffineQuantity { val: l.val.div(&r.val)?, dim: l.dim.div_dim(r.dim), absolute: false })
                }
                BinaryOp::Pow => {
                    let r_iv = r.to_interval();
                    if !r.dim.is_dimensionless() || (r_iv.hi - r_iv.lo).abs() > 1e-12 {
                        return Err(MathError::Eval("Non-constant exponent in affine bound".into()));
                    }
                    let exp = r_iv.mid();
                    let l_iv = l.to_interval();
                    let out_iv = l_iv.pow_scalar(exp)?;
                    let out_dim = l.dim.scale(exp);
                    let val = if (exp - 1.0).abs() < 1e-12 { l.val }
                        else if (exp - 2.0).abs() < 1e-12 { l.val.mul(&l.val) }
                        else { Affine::from_unary_interval(out_iv) };
                    Ok(AffineQuantity { val, dim: out_dim, absolute: false })
                }
            }
        }
        Expr::Call { name, args } => {
            let fn_name = name.to_ascii_lowercase();
            let ev_args: Vec<AffineQuantity> = args.iter().map(|a| eval_expr_affine(a, env)).collect::<Result<_, _>>()?;
            match (fn_name.as_str(), ev_args.as_slice()) {
                ("sqrt", [a]) => Ok(AffineQuantity { val: Affine::from_unary_interval(a.to_interval().sqrt()?), dim: a.dim.scale(0.5), absolute: false }),
                ("abs", [a]) => Ok(AffineQuantity { val: Affine::from_unary_interval(a.to_interval().abs()), dim: a.dim, absolute: false }),
                ("exp", [a]) => Ok(AffineQuantity { val: Affine::from_unary_interval(a.to_interval().exp()), dim: Dimension::new([0.0; 8]), absolute: false }),
                ("ln", [a]) => Ok(AffineQuantity { val: Affine::from_unary_interval(a.to_interval().ln()?), dim: Dimension::new([0.0; 8]), absolute: false }),
                ("sin", [a]) => Ok(AffineQuantity { val: Affine::from_unary_interval(a.to_interval().sin()), dim: Dimension::new([0.0; 8]), absolute: false }),
                ("cos", [a]) => Ok(AffineQuantity { val: Affine::from_unary_interval(a.to_interval().cos()), dim: Dimension::new([0.0; 8]), absolute: false }),
                ("min", [a, b]) if a.dim.same(b.dim) => {
                    let (ia, ib) = (a.to_interval(), b.to_interval());
                    Ok(AffineQuantity { val: Affine::from_interval(Interval::new(ia.lo.min(ib.lo), ia.hi.min(ib.hi))), dim: a.dim, absolute: a.absolute && b.absolute })
                }
                ("max", [a, b]) if a.dim.same(b.dim) => {
                    let (ia, ib) = (a.to_interval(), b.to_interval());
                    Ok(AffineQuantity { val: Affine::from_interval(Interval::new(ia.lo.max(ib.lo), ia.hi.max(ib.hi))), dim: a.dim, absolute: a.absolute && b.absolute })
                }
                ("clamp", [x, lo, hi]) if x.dim.same(lo.dim) && x.dim.same(hi.dim) => {
                    let (ix, il, ih) = (x.to_interval(), lo.to_interval(), hi.to_interval());
                    Ok(AffineQuantity { val: Affine::from_interval(Interval::new(ix.lo.max(il.lo).min(ih.hi), ix.hi.max(il.lo).min(ih.hi))), dim: x.dim, absolute: x.absolute })
                }
                _ => Err(MathError::Eval(format!("Unsupported function `{name}` in affine bound"))),
            }
        }
    }
}

/// Helper to convert a nominal ± spread `Expr::Uncertain` into SI `[lo, hi]` bounds,
/// handling `10 ± 1 A` (unit on spread), `25 mOhm ± 10%` (unit on nominal), and `25 ± 5 °C`.
pub fn extract_uncertain_si_bounds(
    expr: &Expr,
    env: &BTreeMap<String, AffineQuantity>,
) -> Option<(f64, f64, Dimension, bool)> {
    match expr {
        Expr::Uncertain { nominal, spread, is_percent } => {
            let nom = eval_expr_affine(nominal, env).ok()?;
            let sp = eval_expr_affine(spread, env).ok()?;
            if *is_percent {
                let n = nom.val.center;
                let delta = (n.abs() * sp.val.center / 100.0).abs();
                return Some((round_down(n - delta), round_up(n + delta), nom.dim, nom.absolute));
            }
            if nom.dim.is_dimensionless() && !sp.dim.is_dimensionless() {
                if let Expr::Binary { op: BinaryOp::Mul, left: sp_num, right: sp_unit } = spread.as_ref() {
                    if let Expr::Unit(u) = sp_unit.as_ref() {
                        let canon = canonicalize_unit_token(u);
                        if matches!(canon.as_ref(), "°C" | "degC" | "°F" | "degF") {
                            let raw_n = nom.val.center;
                            let raw_d = eval_expr_affine(sp_num, env).ok()?.val.center.abs();
                            let lo = Quantity::from_unit(raw_n - raw_d, &canon).ok()?.value;
                            let hi = Quantity::from_unit(raw_n + raw_d, &canon).ok()?.value;
                            return Some((round_down(lo), round_up(hi), sp.dim, true));
                        }
                    }
                    let u_q = eval_expr_affine(sp_unit, env).ok()?;
                    let n = nom.val.center * u_q.val.center;
                    let d = sp.val.center.abs();
                    return Some((round_down(n - d), round_up(n + d), sp.dim, false));
                }
            }
            let n = nom.val.center;
            let delta = sp.val.center.abs();
            Some((round_down(n - delta), round_up(n + delta), nom.dim, nom.absolute))
        }
        Expr::Binary { op: BinaryOp::Mul, left, right } => {
            if let Expr::Uncertain { nominal, spread, is_percent } = left.as_ref() {
                let u_q = eval_expr_affine(right, env).ok()?;
                let nom = eval_expr_affine(nominal, env).ok()?;
                let sp = eval_expr_affine(spread, env).ok()?;
                let raw_n = nom.val.center;
                let raw_d = if *is_percent { (raw_n.abs() * sp.val.center / 100.0).abs() } else { sp.val.center.abs() };
                if let Expr::Unit(u) = right.as_ref() {
                    let canon = canonicalize_unit_token(u);
                    if matches!(canon.as_ref(), "°C" | "degC" | "°F" | "degF") {
                        let lo = Quantity::from_unit(raw_n - raw_d, &canon).ok()?.value;
                        let hi = Quantity::from_unit(raw_n + raw_d, &canon).ok()?.value;
                        let dim = lookup_unit(&canon)?.dimension;
                        return Some((round_down(lo), round_up(hi), dim, true));
                    }
                }
                let n = raw_n * u_q.val.center;
                let d = (raw_d * u_q.val.center).abs();
                return Some((round_down(n - d), round_up(n + d), nom.dim.mul_dim(u_q.dim), false));
            }
            None
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn affine_cancellation_eliminates_dependency_blowup() {
        let x = Affine::from_noise(0, 10.0, 20.0);
        let diff = x.sub(&x);
        let iv = diff.to_interval();
        assert!(iv.lo <= 0.0 && iv.hi >= 0.0 && iv.width() < 1e-12, "got [{}, {}]", iv.lo, iv.hi);
    }

    #[test]
    fn nonlinear_enclosures_contain_all_samples() {
        let x = Affine::from_noise(0, 2.0, 5.0);
        let y = Affine::from_noise(1, 0.7, 0.95);
        // f(x, y) = x^2 / y
        let f_aff = x.mul(&x).div(&y).expect("div");
        let iv = f_aff.to_interval();
        for i in 0..=20 {
            let xv = 2.0 + (i as f64 / 20.0) * 3.0;
            for j in 0..=20 {
                let yv = 0.7 + (j as f64 / 20.0) * 0.25;
                let val = (xv * xv) / yv;
                assert!(val >= iv.lo && val <= iv.hi, "sample {val} outside [{}, {}]", iv.lo, iv.hi);
            }
        }
    }
}
