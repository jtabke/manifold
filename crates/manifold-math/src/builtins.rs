//! Built-in scientific constants and engineering functions (v2/v3 parity).

use std::f64::consts::{E, PI};

use manifold_units::{Dimension, Quantity};

use crate::ast::MathError;

pub fn lookup_constant(name: &str) -> Option<f64> {
    match name {
        "pi" => Some(PI),
        "e" => Some(E),
        _ => None,
    }
}

pub fn builtin_arity(name: &str) -> Option<(usize, usize)> {
    let arity = match name {
        "sqrt" | "abs" | "sin" | "cos" | "tan" | "exp" | "ln" | "log10" | "asin" | "acos"
        | "atan" | "sinh" | "cosh" | "tanh" | "floor" | "ceil" | "round" | "cbrt" | "step"
        | "db20" | "db10" | "undb20" | "undb10" | "not" | "abs_K" | "to_C" | "to_F" => (1, 1),
        "atan2" | "z_mag" | "z_phase" | "norm2" | "state" | "prev" | "and" | "or" => (2, 2),
        "clamp" | "select" | "smoothstep" | "norm3" => (3, 3),
        "solve" => (3, 5),
        "if_lt" | "if_le" | "if_gt" | "if_ge" | "z_rlc_mag" | "z_rlc_phase" | "z_par_mag"
        | "dot2" | "cross_z" => (4, 4),
        "dot3" => (6, 6),
        "min" | "max" => (2, 16),
        "interp" => (5, 33),
        _ => return None,
    };
    Some(arity)
}

pub fn is_builtin_function(name: &str) -> bool {
    builtin_arity(name).is_some()
}

fn finite(n: f64) -> Result<f64, MathError> {
    if !n.is_finite() {
        return Err(MathError::Eval(
            "The result is not a finite real number.".to_string(),
        ));
    }
    Ok(n)
}

fn bare(name: &str, q: Quantity) -> Result<f64, MathError> {
    if !q.dimension.is_dimensionless() {
        return Err(MathError::Eval(format!(
            "{name} needs a dimensionless argument."
        )));
    }
    finite(q.value)
}

pub fn call_builtin(name: &str, args: &[Quantity]) -> Result<Quantity, MathError> {
    let (low, high) = builtin_arity(name)
        .ok_or_else(|| MathError::Eval(format!("Unsupported scientific function {name}.")))?;
    if args.len() < low || args.len() > high {
        let range = if low == high {
            low.to_string()
        } else {
            format!("{low}–{high}")
        };
        return Err(MathError::Eval(format!(
            "Use {range} arguments for {name}."
        )));
    }

    // Functions that allow affine temperatures (°C/°F) in branches, bounds, or conversions
    match name {
        "abs_K" => {
            let t = args[0];
            if !t.dimension.same(Dimension::TEMPERATURE) {
                return Err(MathError::Eval(
                    "abs_K requires a temperature argument (K, °C, or °F).".to_string(),
                ));
            }
            return Ok(Quantity::new(finite(t.value)?, Dimension::TEMPERATURE));
        }
        "to_C" => {
            let t = args[0];
            if !t.dimension.same(Dimension::TEMPERATURE) {
                return Err(MathError::Eval(
                    "to_C requires a temperature argument (K, °C, or °F).".to_string(),
                ));
            }
            return Ok(Quantity::scalar(finite(t.value - 273.15)?));
        }
        "to_F" => {
            let t = args[0];
            if !t.dimension.same(Dimension::TEMPERATURE) {
                return Err(MathError::Eval(
                    "to_F requires a temperature argument (K, °C, or °F).".to_string(),
                ));
            }
            return Ok(Quantity::scalar(finite(
                (t.value - 273.15) * 9.0 / 5.0 + 32.0,
            )?));
        }
        "step" => {
            let x = args[0];
            if x.absolute {
                return Err(MathError::Eval(
                    "Use temperature differences in functions, not absolute Celsius temperatures."
                        .to_string(),
                ));
            }
            let v = if finite(x.value)? < 0.0 { 0.0 } else { 1.0 };
            return Ok(Quantity::scalar(v));
        }
        "select" => {
            let (cond, a, b) = (args[0], args[1], args[2]);
            if cond.absolute {
                return Err(MathError::Eval(
                    "Use temperature differences in functions, not absolute Celsius temperatures."
                        .to_string(),
                ));
            }
            if !a.dimension.same(b.dimension) {
                return Err(MathError::Eval(
                    "select branches must share the same units.".to_string(),
                ));
            }
            finite(cond.value)?;
            finite(a.value)?;
            finite(b.value)?;
            return Ok(if cond.value > 0.0 { a } else { b });
        }
        "if_lt" | "if_le" | "if_gt" | "if_ge" => {
            let (x, y, a, b) = (args[0], args[1], args[2], args[3]);
            if !x.dimension.same(y.dimension) {
                return Err(MathError::Eval(format!(
                    "{name} compared values must share the same units."
                )));
            }
            if !a.dimension.same(b.dimension) {
                return Err(MathError::Eval(format!(
                    "{name} branches must share the same units."
                )));
            }
            let xv = finite(x.value)?;
            let yv = finite(y.value)?;
            finite(a.value)?;
            finite(b.value)?;
            let take_a = match name {
                "if_lt" => xv < yv,
                "if_le" => xv <= yv,
                "if_gt" => xv > yv,
                "if_ge" => xv >= yv,
                _ => unreachable!(),
            };
            return Ok(if take_a { a } else { b });
        }
        "smoothstep" => {
            let (e0, e1, x) = (args[0], args[1], args[2]);
            if !e0.dimension.same(e1.dimension) || !e0.dimension.same(x.dimension) {
                return Err(MathError::Eval(
                    "smoothstep needs arguments with matching units.".to_string(),
                ));
            }
            let span = finite(e1.value)? - finite(e0.value)?;
            if span == 0.0 {
                return Err(MathError::Eval(
                    "smoothstep requires edge0 and edge1 to be distinct.".to_string(),
                ));
            }
            let raw = (finite(x.value)? - e0.value) / span;
            let t = raw.clamp(0.0, 1.0);
            return Ok(Quantity::scalar(finite(t * t * (3.0 - 2.0 * t))?));
        }
        "min" | "max" => {
            let first = args[0];
            let mut best = finite(first.value)?;
            for &q in &args[1..] {
                if !first.dimension.same(q.dimension) {
                    return Err(MathError::Eval(format!(
                        "{name} needs arguments with compatible units."
                    )));
                }
                let v = finite(q.value)?;
                if (name == "min" && v < best) || (name == "max" && v > best) {
                    best = v;
                }
            }
            return Ok(Quantity {
                value: best,
                dimension: first.dimension,
                absolute: first.absolute,
            });
        }
        "clamp" => {
            let (x, lo, hi) = (args[0], args[1], args[2]);
            if !x.dimension.same(lo.dimension) || !x.dimension.same(hi.dimension) {
                return Err(MathError::Eval(
                    "clamp needs arguments with matching units.".to_string(),
                ));
            }
            let (xv, lov, hiv) = (finite(x.value)?, finite(lo.value)?, finite(hi.value)?);
            if lov > hiv {
                return Err(MathError::Eval(
                    "clamp lower bound must not exceed upper bound.".to_string(),
                ));
            }
            return Ok(Quantity {
                value: xv.clamp(lov, hiv),
                dimension: x.dimension,
                absolute: x.absolute,
            });
        }
        "interp" => {
            if args.len() < 5 || args.len() % 2 == 0 {
                return Err(MathError::Eval(
                    "interp needs x followed by 2–16 (x_i, y_i) datasheet curve pairs.".to_string(),
                ));
            }
            let x = args[0];
            let xv = finite(x.value)?;
            let x_dim = x.dimension;
            let y_dim = args[2].dimension;
            let y_abs = args[2].absolute;
            let n_knots = (args.len() - 1) / 2;
            let mut prev_x = f64::NEG_INFINITY;
            for k in 0..n_knots {
                let xi = args[1 + 2 * k];
                let yi = args[2 + 2 * k];
                if !xi.dimension.same(x_dim) {
                    return Err(MathError::Eval(
                        "interp x-knots must share the same units as x.".to_string(),
                    ));
                }
                if !yi.dimension.same(y_dim) {
                    return Err(MathError::Eval(
                        "interp y-knots must share matching units.".to_string(),
                    ));
                }
                let xiv = finite(xi.value)?;
                finite(yi.value)?;
                if xiv <= prev_x {
                    return Err(MathError::Eval(
                        "interp x-knots must be strictly increasing.".to_string(),
                    ));
                }
                prev_x = xiv;
            }
            if xv <= args[1].value {
                return Ok(Quantity {
                    value: finite(args[2].value)?,
                    dimension: y_dim,
                    absolute: y_abs,
                });
            }
            let last_idx = 1 + 2 * (n_knots - 1);
            if xv >= args[last_idx].value {
                return Ok(Quantity {
                    value: finite(args[last_idx + 1].value)?,
                    dimension: y_dim,
                    absolute: y_abs,
                });
            }
            for k in 0..(n_knots - 1) {
                let x0 = args[1 + 2 * k].value;
                let y0 = args[2 + 2 * k].value;
                let x1 = args[1 + 2 * (k + 1)].value;
                let y1 = args[2 + 2 * (k + 1)].value;
                if xv <= x1 {
                    let t = (xv - x0) / (x1 - x0);
                    return Ok(Quantity {
                        value: finite(y0 + t * (y1 - y0))?,
                        dimension: y_dim,
                        absolute: y_abs,
                    });
                }
            }
            return Ok(Quantity {
                value: finite(args[last_idx + 1].value)?,
                dimension: y_dim,
                absolute: y_abs,
            });
        }
        _ => {}
    }

    if args.iter().any(|q| q.absolute) {
        return Err(MathError::Eval(
            "Use temperature differences in functions, not absolute Celsius temperatures."
                .to_string(),
        ));
    }

    match name {
        "abs" => Ok(Quantity::new(finite(args[0].value.abs())?, args[0].dimension)),
        "sqrt" => {
            let a = args[0];
            let v = finite(a.value.sqrt())?;
            let dim = if a.dimension.is_dimensionless() {
                Dimension::SCALAR
            } else {
                a.dimension.div_scale(2.0)
            };
            Ok(Quantity::new(v, dim))
        }
        "cbrt" => {
            let a = args[0];
            let v = finite(a.value.cbrt())?;
            let dim = if a.dimension.is_dimensionless() {
                Dimension::SCALAR
            } else {
                a.dimension.div_scale(3.0)
            };
            Ok(Quantity::new(v, dim))
        }
        "sin" | "cos" | "tan" => {
            let a = args[0];
            for &exp in &a.dimension.0[..7] {
                if exp.abs() >= manifold_units::DIM_EPS {
                    return Err(MathError::Eval(format!(
                        "{name} needs a dimensionless or angle argument."
                    )));
                }
            }
            let rad_exp = a.dimension.0[7];
            if rad_exp.abs() >= manifold_units::DIM_EPS
                && (rad_exp - 1.0).abs() >= manifold_units::DIM_EPS
            {
                return Err(MathError::Eval(format!(
                    "{name} needs a dimensionless or angle argument."
                )));
            }
            let v = match name {
                "sin" => a.value.sin(),
                "cos" => a.value.cos(),
                "tan" => a.value.tan(),
                _ => unreachable!(),
            };
            Ok(Quantity::scalar(finite(v)?))
        }
        "asin" | "acos" => {
            let n = bare(name, args[0])?;
            if !(-1.0..=1.0).contains(&n) {
                return Err(MathError::Eval(format!(
                    "{name} needs an argument from −1 to 1."
                )));
            }
            let v = if name == "asin" { n.asin() } else { n.acos() };
            Ok(Quantity::new(finite(v)?, Dimension::ANGLE))
        }
        "atan" => {
            let n = bare(name, args[0])?;
            Ok(Quantity::new(finite(n.atan())?, Dimension::ANGLE))
        }
        "sinh" => Ok(Quantity::scalar(finite(bare(name, args[0])?.sinh())?)),
        "cosh" => Ok(Quantity::scalar(finite(bare(name, args[0])?.cosh())?)),
        "tanh" => Ok(Quantity::scalar(finite(bare(name, args[0])?.tanh())?)),
        "floor" => Ok(Quantity::scalar(finite(bare(name, args[0])?.floor())?)),
        "ceil" => Ok(Quantity::scalar(finite(bare(name, args[0])?.ceil())?)),
        "round" => Ok(Quantity::scalar(finite(bare(name, args[0])?.round())?)),
        "exp" => Ok(Quantity::scalar(finite(bare(name, args[0])?.exp())?)),
        "ln" | "log10" => {
            let n = bare(name, args[0])?;
            if n <= 0.0 {
                return Err(MathError::Eval(format!(
                    "{name} needs a positive argument."
                )));
            }
            let v = if name == "ln" { n.ln() } else { n.log10() };
            Ok(Quantity::scalar(finite(v)?))
        }
        "db20" | "db10" => {
            let n = bare(name, args[0])?;
            if n <= 0.0 {
                return Err(MathError::Eval(format!(
                    "{name} needs a positive argument."
                )));
            }
            let mult = if name == "db20" { 20.0 } else { 10.0 };
            Ok(Quantity::scalar(finite(mult * n.log10())?))
        }
        "undb20" | "undb10" => {
            let n = bare(name, args[0])?;
            let div = if name == "undb20" { 20.0 } else { 10.0 };
            Ok(Quantity::scalar(finite(10.0_f64.powf(n / div))?))
        }
        "and" => {
            let a = finite(args[0].value)?;
            let b = finite(args[1].value)?;
            Ok(Quantity::scalar(if a != 0.0 && b != 0.0 { 1.0 } else { 0.0 }))
        }
        "or" => {
            let a = finite(args[0].value)?;
            let b = finite(args[1].value)?;
            Ok(Quantity::scalar(if a != 0.0 || b != 0.0 { 1.0 } else { 0.0 }))
        }
        "not" => {
            let a = finite(args[0].value)?;
            Ok(Quantity::scalar(if a == 0.0 { 1.0 } else { 0.0 }))
        }
        "atan2" => {
            let (a, b) = (args[0], args[1]);
            if !a.dimension.same(b.dimension) {
                return Err(MathError::Eval(
                    "atan2 needs arguments with compatible units.".to_string(),
                ));
            }
            if a.value == 0.0 && b.value == 0.0 {
                return Err(MathError::Eval(
                    "atan2 is undefined when both arguments are zero.".to_string(),
                ));
            }
            Ok(Quantity::new(
                finite(a.value.atan2(b.value))?,
                Dimension::ANGLE,
            ))
        }
        "z_mag" | "norm2" => {
            let (a, b) = (args[0], args[1]);
            if !a.dimension.same(b.dimension) {
                return Err(MathError::Eval(format!(
                    "{name} needs arguments with matching units."
                )));
            }
            Ok(Quantity::new(
                finite(finite(a.value)?.hypot(finite(b.value)?))?,
                a.dimension,
            ))
        }
        "z_phase" => {
            let (re, im) = (args[0], args[1]);
            if !re.dimension.same(im.dimension) {
                return Err(MathError::Eval(
                    "z_phase needs arguments with matching units.".to_string(),
                ));
            }
            let (rv, iv) = (finite(re.value)?, finite(im.value)?);
            if rv == 0.0 && iv == 0.0 {
                return Err(MathError::Eval(
                    "z_phase is undefined when both arguments are zero.".to_string(),
                ));
            }
            Ok(Quantity::new(finite(iv.atan2(rv))?, Dimension::ANGLE))
        }
        "z_rlc_mag" | "z_rlc_phase" => {
            let (r, l, c, f) = (args[0], args[1], args[2], args[3]);
            if !r.dimension.same(Dimension::RESISTANCE) {
                return Err(MathError::Eval(format!("{name} requires R in ohm.")));
            }
            if !l.dimension.same(Dimension::INDUCTANCE) {
                return Err(MathError::Eval(format!("{name} requires L in H.")));
            }
            if !c.dimension.same(Dimension::CAPACITANCE) {
                return Err(MathError::Eval(format!("{name} requires C in F.")));
            }
            if !f.dimension.same(Dimension::FREQUENCY) {
                return Err(MathError::Eval(format!("{name} requires f in Hz (1/s).")));
            }
            let (rv, lv, cv, fv) = (
                finite(r.value)?,
                finite(l.value)?,
                finite(c.value)?,
                finite(f.value)?,
            );
            if fv <= 0.0 {
                return Err(MathError::Eval(format!(
                    "{name} requires positive frequency."
                )));
            }
            if cv <= 0.0 {
                return Err(MathError::Eval(format!(
                    "{name} requires positive capacitance."
                )));
            }
            let w = 2.0 * PI * fv;
            let x = finite(w * lv - 1.0 / (w * cv))?;
            if name == "z_rlc_mag" {
                Ok(Quantity::new(finite(rv.hypot(x))?, Dimension::RESISTANCE))
            } else {
                if rv == 0.0 && x == 0.0 {
                    return Err(MathError::Eval(
                        "z_rlc_phase is undefined when total impedance is zero.".to_string(),
                    ));
                }
                Ok(Quantity::new(finite(x.atan2(rv))?, Dimension::ANGLE))
            }
        }
        "z_par_mag" => {
            let (r1, x1, r2, x2) = (args[0], args[1], args[2], args[3]);
            if !r1.dimension.same(x1.dimension)
                || !r1.dimension.same(r2.dimension)
                || !r1.dimension.same(x2.dimension)
            {
                return Err(MathError::Eval(
                    "z_par_mag needs arguments with matching units.".to_string(),
                ));
            }
            let (a, b, c, d) = (
                finite(r1.value)?,
                finite(x1.value)?,
                finite(r2.value)?,
                finite(x2.value)?,
            );
            if (a == 0.0 && b == 0.0) || (c == 0.0 && d == 0.0) {
                return Ok(Quantity::new(0.0, r1.dimension));
            }
            let m_sum = (a + c).hypot(b + d);
            if m_sum == 0.0 {
                return Err(MathError::Eval(
                    "z_par_mag is singular when z1 + z2 = 0 (parallel resonance).".to_string(),
                ));
            }
            Ok(Quantity::new(
                finite((a.hypot(b) * c.hypot(d)) / m_sum)?,
                r1.dimension,
            ))
        }
        "norm3" => {
            let (x, y, z) = (args[0], args[1], args[2]);
            if !x.dimension.same(y.dimension) || !x.dimension.same(z.dimension) {
                return Err(MathError::Eval(
                    "norm3 needs arguments with matching units.".to_string(),
                ));
            }
            let v = finite((x.value * x.value + y.value * y.value + z.value * z.value).sqrt())?;
            Ok(Quantity::new(v, x.dimension))
        }
        "dot2" => {
            let (ax, ay, bx, by) = (args[0], args[1], args[2], args[3]);
            if !ax.dimension.same(ay.dimension) || !bx.dimension.same(by.dimension) {
                return Err(MathError::Eval(
                    "dot2 needs matching units within each vector.".to_string(),
                ));
            }
            let v = finite(ax.value * bx.value + ay.value * by.value)?;
            Ok(Quantity::new(v, ax.dimension.mul_dim(bx.dimension)))
        }
        "dot3" => {
            let (ax, ay, az, bx, by, bz) =
                (args[0], args[1], args[2], args[3], args[4], args[5]);
            if !ax.dimension.same(ay.dimension)
                || !ax.dimension.same(az.dimension)
                || !bx.dimension.same(by.dimension)
                || !bx.dimension.same(bz.dimension)
            {
                return Err(MathError::Eval(
                    "dot3 needs matching units within each vector.".to_string(),
                ));
            }
            let v = finite(ax.value * bx.value + ay.value * by.value + az.value * bz.value)?;
            Ok(Quantity::new(v, ax.dimension.mul_dim(bx.dimension)))
        }
        "cross_z" => {
            let (ax, ay, bx, by) = (args[0], args[1], args[2], args[3]);
            if !ax.dimension.same(ay.dimension) || !bx.dimension.same(by.dimension) {
                return Err(MathError::Eval(
                    "cross_z needs matching units within each vector.".to_string(),
                ));
            }
            let v = finite(ax.value * by.value - ay.value * bx.value)?;
            Ok(Quantity::new(v, ax.dimension.mul_dim(bx.dimension)))
        }
        _ => Err(MathError::Eval(format!(
            "Unsupported scientific function {name}."
        ))),
    }
}
