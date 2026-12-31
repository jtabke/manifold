//! SI dimensional analysis, engineering unit registry, conversions, and formatting.
//!
//! Dimensions are represented as 8 SI base exponents in order:
//! `[kg, m, s, K, A, mol, cd, rad]`.

pub mod format;
pub mod registry;

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub use format::{
    automatic_reading, display, display_in_unit, format_reading, reading_unit, typeset_unit,
    unit_label, FormatMode, NumberFormat, Reading,
};
pub use registry::{
    is_bracket_only_unit, is_core_unit, is_known_unit, lookup_unit, parse_unit_expression,
    scale_unit_value, unscale_unit_value,
};

/// Base SI dimension names in canonical order.
pub const BASE_DIMENSION_NAMES: [&str; 8] = ["kg", "m", "s", "K", "A", "mol", "cd", "rad"];

/// Tolerance for comparing floating-point dimension exponents.
pub const DIM_EPS: f64 = 1e-12;

/// 8-component SI dimension vector: `[kg, m, s, K, A, mol, cd, rad]`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Dimension(pub [f64; 8]);

impl Dimension {
    pub const SCALAR: Self = Self([0.0; 8]);
    pub const MASS: Self = Self([1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const LENGTH: Self = Self([0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const TIME: Self = Self([0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const TEMPERATURE: Self = Self([0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0]);
    pub const CURRENT: Self = Self([0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0]);
    pub const AMOUNT: Self = Self([0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    pub const LUMINOUS: Self = Self([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0]);
    pub const ANGLE: Self = Self([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0]);

    pub const FORCE: Self = Self([1.0, 1.0, -2.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const ENERGY: Self = Self([1.0, 2.0, -2.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const POWER: Self = Self([1.0, 2.0, -3.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const PRESSURE: Self = Self([1.0, -1.0, -2.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const FREQUENCY: Self = Self([0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const VOLTAGE: Self = Self([1.0, 2.0, -3.0, 0.0, -1.0, 0.0, 0.0, 0.0]);
    pub const RESISTANCE: Self = Self([1.0, 2.0, -3.0, 0.0, -2.0, 0.0, 0.0, 0.0]);
    pub const CAPACITANCE: Self = Self([-1.0, -2.0, 4.0, 0.0, 2.0, 0.0, 0.0, 0.0]);
    pub const INDUCTANCE: Self = Self([1.0, 2.0, -2.0, 0.0, -2.0, 0.0, 0.0, 0.0]);
    pub const CHARGE: Self = Self([0.0, 0.0, 1.0, 0.0, 1.0, 0.0, 0.0, 0.0]);
    pub const VOLUME: Self = Self([0.0, 3.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const VELOCITY: Self = Self([0.0, 1.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const MAGNETIC_FLUX_DENSITY: Self = Self([1.0, 0.0, -2.0, 0.0, -1.0, 0.0, 0.0, 0.0]);
    pub const MAGNETIC_FLUX: Self = Self([1.0, 2.0, -2.0, 0.0, -1.0, 0.0, 0.0, 0.0]);
    pub const CONDUCTANCE: Self = Self([-1.0, -2.0, 3.0, 0.0, 2.0, 0.0, 0.0, 0.0]);

    pub const fn new(exponents: [f64; 8]) -> Self {
        Self(exponents)
    }

    pub fn from_4(kg: f64, m: f64, s: f64, k: f64) -> Self {
        Self([kg, m, s, k, 0.0, 0.0, 0.0, 0.0]).normalized()
    }

    pub fn normalized(mut self) -> Self {
        for x in &mut self.0 {
            if x.abs() < DIM_EPS {
                *x = 0.0;
            }
        }
        self
    }

    pub fn same(self, other: Self) -> bool {
        self.0
            .iter()
            .zip(other.0.iter())
            .all(|(a, b)| (a - b).abs() < DIM_EPS)
    }

    pub fn is_dimensionless(self) -> bool {
        self.0.iter().all(|x| x.abs() < DIM_EPS)
    }

    pub fn mul_dim(self, other: Self) -> Self {
        let mut out = [0.0; 8];
        for i in 0..8 {
            out[i] = self.0[i] + other.0[i];
        }
        Self(out).normalized()
    }

    pub fn div_dim(self, other: Self) -> Self {
        let mut out = [0.0; 8];
        for i in 0..8 {
            out[i] = self.0[i] - other.0[i];
        }
        Self(out).normalized()
    }

    pub fn scale(self, factor: f64) -> Self {
        let mut out = [0.0; 8];
        for i in 0..8 {
            out[i] = self.0[i] * factor;
        }
        Self(out).normalized()
    }

    pub fn div_scale(self, divisor: f64) -> Self {
        let mut out = [0.0; 8];
        for i in 0..8 {
            out[i] = self.0[i] / divisor;
        }
        Self(out).normalized()
    }

    pub fn canonical_unit(self) -> String {
        let mut parts = Vec::new();
        for (i, &exp) in self.0.iter().enumerate() {
            if exp.abs() < DIM_EPS {
                continue;
            }
            if (exp - 1.0).abs() < DIM_EPS {
                parts.push(BASE_DIMENSION_NAMES[i].to_string());
            } else if (exp - exp.round()).abs() < DIM_EPS {
                parts.push(format!("{}^{}", BASE_DIMENSION_NAMES[i], exp.round() as i64));
            } else {
                parts.push(format!("{}^{}", BASE_DIMENSION_NAMES[i], exp));
            }
        }
        if parts.is_empty() {
            "1".to_string()
        } else {
            parts.join("*")
        }
    }
}

impl PartialEq for Dimension {
    fn eq(&self, other: &Self) -> bool {
        self.same(*other)
    }
}

/// Physical quantity stored in canonical SI base units.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Quantity {
    pub value: f64,
    pub dimension: Dimension,
    /// True for affine absolute temperatures (e.g. `25 °C` stored as `298.15 K`).
    #[serde(default, skip_serializing_if = "is_false")]
    pub absolute: bool,
}

fn is_false(b: &bool) -> bool {
    !*b
}

impl PartialEq for Quantity {
    fn eq(&self, other: &Self) -> bool {
        self.value.to_bits() == other.value.to_bits()
            && self.absolute == other.absolute
            && self.dimension.same(other.dimension)
    }
}

impl Quantity {
    pub const fn scalar(value: f64) -> Self {
        Self {
            value,
            dimension: Dimension::SCALAR,
            absolute: false,
        }
    }

    pub const fn new(value: f64, dimension: Dimension) -> Self {
        Self {
            value,
            dimension,
            absolute: false,
        }
    }

    pub fn from_celsius(celsius: f64) -> Self {
        Self {
            value: celsius + 273.15,
            dimension: Dimension::TEMPERATURE,
            absolute: true,
        }
    }

    pub fn from_fahrenheit(fahrenheit: f64) -> Self {
        Self {
            value: (fahrenheit - 32.0) * 5.0 / 9.0 + 273.15,
            dimension: Dimension::TEMPERATURE,
            absolute: true,
        }
    }

    pub fn from_unit(value: f64, unit: &str) -> Result<Self, UnitError> {
        if !value.is_finite() {
            return Err(UnitError::NonFinite);
        }
        let trimmed = unit.trim();
        if trimmed == "°C" || trimmed == "degC" {
            return Ok(Self::from_celsius(value));
        }
        if trimmed == "°F" || trimmed == "degF" {
            return Ok(Self::from_fahrenheit(value));
        }
        let u = parse_unit_expression(trimmed)?;
        let scaled = scale_unit_value(value, u.value);
        if !scaled.is_finite() {
            return Err(UnitError::NonFinite);
        }
        Ok(Self {
            value: scaled,
            dimension: u.dimension,
            absolute: false,
        })
    }

    /// Convert this quantity into a target unit string, returning the numeric value in that unit.
    pub fn to_unit(self, target_unit: &str) -> Result<f64, UnitError> {
        let trimmed = target_unit.trim();
        if trimmed == "°C" || trimmed == "degC" {
            if !self.dimension.same(Dimension::TEMPERATURE) {
                return Err(UnitError::DimensionMismatch {
                    expected: "°C".to_string(),
                    actual: unit_label(self),
                });
            }
            if !self.absolute {
                return Err(UnitError::TemperatureConventionMismatch);
            }
            return Ok(self.value - 273.15);
        }
        if trimmed == "°F" || trimmed == "degF" {
            if !self.dimension.same(Dimension::TEMPERATURE) {
                return Err(UnitError::DimensionMismatch {
                    expected: "°F".to_string(),
                    actual: unit_label(self),
                });
            }
            if !self.absolute {
                return Err(UnitError::TemperatureConventionMismatch);
            }
            return Ok((self.value - 273.15) * 9.0 / 5.0 + 32.0);
        }
        let u = parse_unit_expression(trimmed)?;
        if !self.dimension.same(u.dimension) {
            return Err(UnitError::DimensionMismatch {
                expected: trimmed.to_string(),
                actual: unit_label(self),
            });
        }
        let result = unscale_unit_value(self.value, u.value);
        if !result.is_finite() {
            return Err(UnitError::NonFinite);
        }
        Ok(result)
    }

    pub fn checked_add(self, rhs: Self) -> Result<Self, UnitError> {
        if !self.dimension.same(rhs.dimension) {
            return Err(UnitError::AddMismatch);
        }
        if self.absolute && rhs.absolute {
            return Err(UnitError::AddTwoAbsoluteTemperatures);
        }
        let value = self.value + rhs.value;
        if !value.is_finite() {
            return Err(UnitError::NonFinite);
        }
        Ok(Self {
            value,
            dimension: self.dimension,
            absolute: self.absolute || rhs.absolute,
        })
    }

    pub fn checked_sub(self, rhs: Self) -> Result<Self, UnitError> {
        if !self.dimension.same(rhs.dimension) {
            return Err(UnitError::AddMismatch);
        }
        if !self.absolute && rhs.absolute {
            return Err(UnitError::SubAbsoluteFromRelative);
        }
        let value = self.value - rhs.value;
        if !value.is_finite() {
            return Err(UnitError::NonFinite);
        }
        Ok(Self {
            value,
            dimension: self.dimension,
            absolute: self.absolute && !rhs.absolute,
        })
    }

    pub fn checked_neg(self) -> Result<Self, UnitError> {
        if self.absolute {
            return Err(UnitError::NegateAbsoluteTemperature);
        }
        Ok(Self {
            value: -self.value,
            dimension: self.dimension,
            absolute: false,
        })
    }

    pub fn checked_mul(self, rhs: Self) -> Result<Self, UnitError> {
        if self.absolute || rhs.absolute {
            return Err(UnitError::AbsoluteTemperatureInProduct);
        }
        let value = self.value * rhs.value;
        if !value.is_finite() {
            return Err(UnitError::NonFinite);
        }
        Ok(Self {
            value,
            dimension: self.dimension.mul_dim(rhs.dimension),
            absolute: false,
        })
    }

    pub fn checked_div(self, rhs: Self) -> Result<Self, UnitError> {
        if self.absolute || rhs.absolute {
            return Err(UnitError::AbsoluteTemperatureInProduct);
        }
        if rhs.value == 0.0 {
            return Err(UnitError::DivisionByZero);
        }
        let value = self.value / rhs.value;
        if !value.is_finite() {
            return Err(UnitError::NonFinite);
        }
        Ok(Self {
            value,
            dimension: self.dimension.div_dim(rhs.dimension),
            absolute: false,
        })
    }

    pub fn checked_pow(self, rhs: Self) -> Result<Self, UnitError> {
        if self.absolute || rhs.absolute {
            return Err(UnitError::AbsoluteTemperatureInProduct);
        }
        if !rhs.dimension.is_dimensionless() || rhs.value.abs() > 12.0 {
            return Err(UnitError::InvalidExponent);
        }
        let exp = rhs.value;
        let value = real_power(self.value, exp);
        if !value.is_finite() {
            return Err(UnitError::NonFinite);
        }
        let dimension = if self.dimension.is_dimensionless() || exp == 0.0 {
            Dimension::SCALAR
        } else {
            self.dimension.scale(exp)
        };
        Ok(Self {
            value,
            dimension,
            absolute: false,
        })
    }
}

fn gcd(mut a: u64, mut b: u64) -> u64 {
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a.max(1)
}

fn exponent_fraction(raw: f64) -> (u64, u64) {
    let mut value = raw.abs();
    let scale = if value >= 1.0 {
        10f64.powi(1 + value.log10().floor() as i32)
    } else {
        1.0
    };
    value /= scale;
    let (mut a, mut b, mut c, mut d) = (0u64, 1u64, 1u64, 1u64);
    let (mut n, mut denom) = (0u64, 1u64);
    let limit = 10_000_000u64;
    while b <= limit && d <= limit {
        let mid = (a + c) as f64 / (b + d) as f64;
        if value == mid {
            if b + d <= limit {
                n = a + c;
                denom = b + d;
            } else if d > b {
                n = c;
                denom = d;
            } else {
                n = a;
                denom = b;
            }
            break;
        }
        let lower = value > mid;
        let mut low = 1u64;
        let mut high = if lower {
            (limit - b) / d + 1
        } else {
            (limit - d) / b + 1
        };
        while low < high {
            let steps = (low + high).div_ceil(2);
            let same_dir = if lower {
                value > (a + steps * c) as f64 / (b + steps * d) as f64
            } else {
                value < (c + steps * a) as f64 / (d + steps * b) as f64
            };
            if same_dir {
                low = steps;
            } else {
                high = steps - 1;
            }
        }
        if lower {
            a += low * c;
            b += low * d;
        } else {
            c += low * a;
            d += low * b;
        }
        if b > limit {
            n = c;
            denom = d;
        } else {
            n = a;
            denom = b;
        }
    }
    let scaled_n = (n as f64 * scale).round() as u64;
    let div = gcd(scaled_n, denom);
    (scaled_n / div, denom / div)
}

pub fn real_power(base: f64, exp: f64) -> f64 {
    if base < 0.0 && exp.fract() != 0.0 {
        let (num, den) = exponent_fraction(exp);
        let approx = exp.signum() * (num as f64 / den as f64);
        if (exp == approx || ((exp - approx) / exp).abs() < 1e-14) && den % 2 == 1 {
            let sign = if num % 2 == 1 { -1.0 } else { 1.0 };
            return sign * (-base).powf(exp);
        }
    }
    base.powf(exp)
}

#[derive(Debug, Error, Clone, PartialEq)]
pub enum UnitError {
    #[error("Unsupported engineering unit: {0}")]
    UnsupportedUnit(String),
    #[error("Invalid unit expression: {0}")]
    InvalidUnitExpression(String),
    #[error("Units do not match across addition or subtraction.")]
    AddMismatch,
    #[error("Unit mismatch: expected {expected}, got {actual}.")]
    DimensionMismatch { expected: String, actual: String },
    #[error("Cannot convert a relative temperature difference (K) into an absolute temperature scale (°C/°F).")]
    TemperatureConventionMismatch,
    #[error("Adding two absolute Celsius temperatures is undefined. Use a temperature difference in K.")]
    AddTwoAbsoluteTemperatures,
    #[error("Subtract an absolute temperature from another absolute temperature.")]
    SubAbsoluteFromRelative,
    #[error("Negate the Celsius number before its unit.")]
    NegateAbsoluteTemperature,
    #[error("Use temperature differences in K in products and quotients.")]
    AbsoluteTemperatureInProduct,
    #[error("Division by zero.")]
    DivisionByZero,
    #[error("Powers need a dimensionless exponent from −12 to 12.")]
    InvalidExponent,
    #[error("The result is not a finite real number.")]
    NonFinite,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_conversions_and_compound_expressions() {
        let q = Quantity::from_unit(65.0, "W").unwrap();
        assert_eq!(q.value, 65.0);
        assert_eq!(q.dimension, Dimension::POWER);
        assert!((q.to_unit("kW").unwrap() - 0.065).abs() < 1e-12);

        let r = Quantity::from_unit(25.0, "mOhm").unwrap();
        assert!((r.value - 0.025).abs() < 1e-12);
        assert_eq!(r.dimension, Dimension::RESISTANCE);

        let h = Quantity::from_unit(60.0, "W/(m^2*K)").unwrap();
        assert_eq!(h.dimension, Dimension::from_4(1.0, 0.0, -3.0, -1.0));
        assert!((h.to_unit("W/(m^2*K)").unwrap() - 60.0).abs() < 1e-12);

        // Roundtrip typeset unicode superscripts (negative & higher powers)
        let typeset = typeset_unit("kg*m^2*s^-12");
        assert_eq!(typeset, "kg·m²·s⁻¹²");
        let parsed = parse_unit_expression(&typeset).unwrap();
        assert_eq!(parsed.dimension, Dimension::from_4(1.0, 2.0, -12.0, 0.0));
        let m4 = parse_unit_expression("m⁴").unwrap();
        assert_eq!(m4.dimension, Dimension::from_4(0.0, 4.0, 0.0, 0.0));
        assert_eq!(typeset_unit("77 degF"), "77 °F");

        let k = Quantity::from_unit(10.0, "N/mm").unwrap();
        assert!((k.value - 10_000.0).abs() < 1e-9);
        assert_eq!(k.dimension, Dimension::from_4(1.0, 0.0, -2.0, 0.0));

        let lb = Quantity::from_unit(220.0, "lb").unwrap();
        assert_eq!(lb.value, 99.7903214);
        assert_eq!(lb.to_unit("lb").unwrap(), 220.0);
    }

    #[test]
    fn affine_temperature_rules() {
        let t_amb = Quantity::from_celsius(25.0);
        let dt = Quantity::from_unit(5.0, "K").unwrap();
        let t2 = t_amb.checked_add(dt).unwrap();
        assert!(t2.absolute);
        assert!((t2.to_unit("°C").unwrap() - 30.0).abs() < 1e-12);

        let t_hot = Quantity::from_celsius(100.0);
        let diff = t_hot.checked_sub(t_amb).unwrap();
        assert!(!diff.absolute);
        assert!((diff.value - 75.0).abs() < 1e-12);

        assert_eq!(
            dt.to_unit("°C"),
            Err(UnitError::TemperatureConventionMismatch)
        );
        assert_eq!(
            t_amb.checked_add(t_hot),
            Err(UnitError::AddTwoAbsoluteTemperatures)
        );
        assert_eq!(
            dt.checked_sub(t_amb),
            Err(UnitError::SubAbsoluteFromRelative)
        );
        assert_eq!(
            t_amb.checked_mul(Quantity::scalar(2.0)),
            Err(UnitError::AbsoluteTemperatureInProduct)
        );
    }

    #[test]
    fn formatting_parity_with_v1() {
        assert_eq!(display(Quantity::scalar(0.1 + 0.2), None), "0.3");
        assert_eq!(display(Quantity::scalar(-0.0), None), "0");
        assert_eq!(
            display(
                Quantity::scalar(-0.004),
                Some(NumberFormat::fixed(2))
            ),
            "0.00"
        );
        assert_eq!(
            display(
                Quantity::scalar(1.005),
                Some(NumberFormat::fixed(2))
            ),
            "1.01"
        );
        assert_eq!(
            display(
                Quantity::scalar(1.2),
                Some(NumberFormat::fixed(3))
            ),
            "1.200"
        );
        assert_eq!(
            display(Quantity::new(0.00000123456, Dimension::LENGTH), None),
            "1.235 µm"
        );
        assert_eq!(
            display(Quantity::new(-999.99, Dimension::LENGTH), None),
            "-1 km"
        );
        assert_eq!(
            display(Quantity::new(0.003, Dimension::VOLTAGE), None),
            "3 mV"
        );
        assert_eq!(
            display(Quantity::new(4700.0, Dimension::RESISTANCE), None),
            "4.7 kΩ"
        );
        assert_eq!(
            display(Quantity::new(5000.0, Dimension::FREQUENCY), None),
            "5 kHz"
        );
        assert_eq!(
            display(Quantity::new(0.001, Dimension::MASS), None),
            "1 g"
        );
        assert_eq!(
            display(Quantity::new(12_345_678.0, Dimension::PRESSURE), None),
            "12.35 MPa"
        );
        assert_eq!(
            display_in_unit(Quantity::new(0.04, Dimension::LENGTH), "m", None).unwrap(),
            "0.04 m"
        );
        assert_eq!(
            display_in_unit(
                Quantity::new(0.04, Dimension::LENGTH),
                "mm",
                Some(NumberFormat::fixed(2))
            )
            .unwrap(),
            "40.00 mm"
        );
        assert_eq!(
            display(
                Quantity::new(0.04, Dimension::LENGTH),
                Some(NumberFormat::scientific(3))
            ),
            "4 × 10⁻² m"
        );
        assert_eq!(
            display(
                Quantity::new(0.04, Dimension::LENGTH),
                Some(NumberFormat::engineering(3))
            ),
            "40 × 10⁻³ m"
        );
        assert_eq!(display(Quantity::scalar(1e-21), None), "1 × 10⁻²¹");
        assert_eq!(typeset_unit("kg*m^2*s^-12"), "kg·m²·s⁻¹²");
        assert_eq!(typeset_unit("m × s^(−2)"), "m·s⁻²");
        assert_eq!(
            display(
                Quantity::scalar(1.234),
                Some(NumberFormat::scientific(3))
            ),
            "1.23 × 10⁰"
        );
    }

    #[test]
    fn everyday_engineering_units_conversions_and_dimensions() {
        // Volume
        let l = Quantity::from_unit(1.0, "L").unwrap();
        assert_eq!(l.dimension, Dimension::VOLUME);
        assert!((l.value - 1e-3).abs() < 1e-15);
        assert!((l.to_unit("mL").unwrap() - 1000.0).abs() < 1e-9);
        let gal = Quantity::from_unit(1.0, "gal").unwrap();
        assert!((gal.to_unit("L").unwrap() - 3.785411784).abs() < 1e-9);

        // Pressure
        let atm = Quantity::from_unit(1.0, "atm").unwrap();
        assert_eq!(atm.dimension, Dimension::PRESSURE);
        assert!((atm.value - 101_325.0).abs() < 1e-9);
        assert!((atm.to_unit("torr").unwrap() - 760.0).abs() < 1e-9);
        let ksi = Quantity::from_unit(1.0, "ksi").unwrap();
        assert!((ksi.to_unit("psi").unwrap() - 1000.0).abs() < 1e-9);

        // Power & Energy
        let hp = Quantity::from_unit(1.0, "hp").unwrap();
        assert_eq!(hp.dimension, Dimension::POWER);
        assert!((hp.value - 745.6998715822702).abs() < 1e-9);
        let btu = Quantity::from_unit(1.0, "BTU").unwrap();
        assert_eq!(btu.dimension, Dimension::ENERGY);
        assert!((btu.value - 1055.05585262).abs() < 1e-9);
        let cal = Quantity::from_unit(1.0, "cal").unwrap();
        assert!((cal.value - 4.184).abs() < 1e-12);
        let ev = Quantity::from_unit(1.0, "eV").unwrap();
        assert!((ev.value - 1.602_176_634e-19).abs() < 1e-31);

        // Time
        let day = Quantity::from_unit(1.0, "day").unwrap();
        assert_eq!(day.dimension, Dimension::TIME);
        assert!((day.to_unit("h").unwrap() - 24.0).abs() < 1e-12);
        let yr = Quantity::from_unit(1.0, "yr").unwrap();
        assert!((yr.to_unit("day").unwrap() - 365.25).abs() < 1e-12);

        // Speed
        let mph = Quantity::from_unit(60.0, "mph").unwrap();
        assert_eq!(mph.dimension, Dimension::VELOCITY);
        assert!((mph.value - 60.0 * 0.44704).abs() < 1e-12);
        let kt = Quantity::from_unit(1.0, "knot").unwrap();
        assert!((kt.value - 1852.0 / 3600.0).abs() < 1e-12);

        // Electromagnetics & Conductance
        let b_field = Quantity::from_unit(2.0, "T").unwrap();
        let area = Quantity::from_unit(0.5, "m^2").unwrap();
        let flux = b_field.checked_mul(area).unwrap();
        assert_eq!(flux.dimension, Dimension::MAGNETIC_FLUX);
        assert!((flux.to_unit("Wb").unwrap() - 1.0).abs() < 1e-12);

        let r = Quantity::from_unit(4.0, "ohm").unwrap();
        let g = Quantity::scalar(1.0).checked_div(r).unwrap();
        assert_eq!(g.dimension, Dimension::CONDUCTANCE);
        assert!((g.to_unit("S").unwrap() - 0.25).abs() < 1e-12);

        // Mass & Force
        let t = Quantity::from_unit(1.5, "tonne").unwrap();
        assert!((t.to_unit("kg").unwrap() - 1500.0).abs() < 1e-12);
        let oz = Quantity::from_unit(16.0, "oz").unwrap();
        assert!((oz.to_unit("lb").unwrap() - 1.0).abs() < 1e-12);
        let kgf = Quantity::from_unit(1.0, "kgf").unwrap();
        assert_eq!(kgf.dimension, Dimension::FORCE);
        assert!((kgf.value - 9.80665).abs() < 1e-12);

        // Information & Dimensionless ratios
        let bytes = Quantity::from_unit(1000.0, "B").unwrap();
        assert_eq!(bytes.dimension, Dimension::SCALAR);
        assert!((bytes.to_unit("bit").unwrap() - 8000.0).abs() < 1e-12);
        let rate = Quantity::from_unit(1.0, "Mbps").unwrap();
        let dur = Quantity::from_unit(8.0, "s").unwrap();
        let transferred = rate.checked_mul(dur).unwrap();
        assert!((transferred.to_unit("B").unwrap() - 1_000_000.0).abs() < 1e-9);
        let gbps = Quantity::from_unit(1.0, "Gbps").unwrap();
        assert!((gbps.to_unit("kbps").unwrap() - 1_000_000.0).abs() < 1e-6);
        let ppm = Quantity::from_unit(250.0, "ppm").unwrap();
        assert_eq!(ppm.dimension, Dimension::SCALAR);
        assert!((ppm.value - 250e-6).abs() < 1e-15);
    }
}
