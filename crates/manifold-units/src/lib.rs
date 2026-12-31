//! SI dimensional analysis, engineering unit registry, conversions, and formatting.
//!
//! Dimensions are represented as 8 SI base exponents in order:
//! `[kg, m, s, K, A, mol, cd, rad]`.

pub mod format;
pub mod registry;

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub use format::{
    automatic_reading, display, display_in_unit, format_parseable, format_reading, reading_unit,
    typeset_unit, unit_label, FormatMode, NumberFormat, Reading,
};
pub use registry::{
    compatible_units_for_quantity, is_bracket_only_unit, is_core_unit, is_known_unit,
    list_common_units, lookup_unit, parse_unit_expression, scale_unit_value, unscale_unit_value,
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
    /// Coherent dimensionless plane angle (SI `rad = m/m = 1`).
    pub const ANGLE: Self = Self::SCALAR;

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
    pub const VOLUME_FLOW: Self = Self([0.0, 3.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const VELOCITY: Self = Self([0.0, 1.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    pub const MAGNETIC_FLUX_DENSITY: Self = Self([1.0, 0.0, -2.0, 0.0, -1.0, 0.0, 0.0, 0.0]);
    pub const MAGNETIC_FLUX: Self = Self([1.0, 2.0, -2.0, 0.0, -1.0, 0.0, 0.0, 0.0]);
    pub const CONDUCTANCE: Self = Self([-1.0, -2.0, 3.0, 0.0, 2.0, 0.0, 0.0, 0.0]);
    pub const ILLUMINANCE: Self = Self([0.0, -2.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0]);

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
                    actual: display_unit_for_error(self),
                });
            }
            if !self.absolute {
                return Err(UnitError::TemperatureConventionMismatch);
            }
            let c = self.value - 273.15;
            return Ok(if c.abs() <= 1e-12 { 0.0 } else { c });
        }
        if trimmed == "°F" || trimmed == "degF" {
            if !self.dimension.same(Dimension::TEMPERATURE) {
                return Err(UnitError::DimensionMismatch {
                    expected: "°F".to_string(),
                    actual: display_unit_for_error(self),
                });
            }
            if !self.absolute {
                return Err(UnitError::TemperatureConventionMismatch);
            }
            let f = (self.value - 273.15) * 9.0 / 5.0 + 32.0;
            return Ok(if f.abs() <= 1e-12 { 0.0 } else { f });
        }
        let u = parse_unit_expression(trimmed)?;
        if !self.dimension.same(u.dimension) {
            return Err(UnitError::DimensionMismatch {
                expected: trimmed.to_string(),
                actual: display_unit_for_error(self),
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
            return Err(UnitError::AddMismatch(
                display_unit_for_error(self),
                display_unit_for_error(rhs),
            ));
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
            return Err(UnitError::AddMismatch(
                display_unit_for_error(self),
                display_unit_for_error(rhs),
            ));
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
        if !rhs.dimension.is_dimensionless()
            || !rhs.value.is_finite()
            || (!self.dimension.is_dimensionless() && rhs.value.abs() > 12.0)
        {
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

fn display_unit_for_error(q: Quantity) -> String {
    let u = reading_unit(q);
    if u.is_empty() {
        "dimensionless".to_string()
    } else {
        u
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
    #[error("Cannot add or subtract incompatible units: {0} and {1}.")]
    AddMismatch(String, String),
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
    #[error("Powers need a dimensionless exponent (and between −12 and 12 for quantities with units).")]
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

    #[test]
    fn rotational_physics_rad_coherence() {
        use std::f64::consts::PI;

        // rad, deg, sr are coherent dimensionless; rpm and rad/s have Dimension::FREQUENCY (s^-1)
        let rad = Quantity::from_unit(1.0, "rad").unwrap();
        assert_eq!(rad.dimension, Dimension::SCALAR);
        assert_eq!(rad.dimension, Dimension::ANGLE);
        assert_eq!(rad.value, 1.0);

        let deg180 = Quantity::from_unit(180.0, "deg").unwrap();
        assert_eq!(deg180.dimension, Dimension::SCALAR);
        assert!((deg180.value - PI).abs() < 1e-15);
        assert!((deg180.to_unit("rad").unwrap() - PI).abs() < 1e-15);

        let omega_rpm = Quantity::from_unit(3000.0, "rpm").unwrap();
        assert_eq!(omega_rpm.dimension, Dimension::FREQUENCY);
        assert!((omega_rpm.value - 100.0 * PI).abs() < 1e-12);
        assert!((omega_rpm.to_unit("rad/s").unwrap() - 100.0 * PI).abs() < 1e-12);

        let omega_rads = Quantity::from_unit(100.0 * PI, "rad/s").unwrap();
        assert_eq!(omega_rads.dimension, Dimension::FREQUENCY);
        assert!((omega_rads.to_unit("rpm").unwrap() - 3000.0).abs() < 1e-12);

        // P = tau * omega: 10 Nm * 3000 rpm == 1000*pi W
        let tau = Quantity::from_unit(10.0, "Nm").unwrap();
        let power = tau.checked_mul(omega_rpm).unwrap();
        assert_eq!(power.dimension, Dimension::POWER);
        assert!((power.to_unit("W").unwrap() - 1000.0 * PI).abs() < 1e-9);

        // v = omega * r -> m/s
        let r = Quantity::from_unit(0.1, "m").unwrap();
        let vel = omega_rpm.checked_mul(r).unwrap();
        assert_eq!(vel.dimension, Dimension::VELOCITY);
        assert!((vel.to_unit("m/s").unwrap() - 10.0 * PI).abs() < 1e-12);

        // X_L = omega * L -> ohm
        let omega_ac = Quantity::from_unit(1000.0, "rad/s").unwrap();
        let l = Quantity::from_unit(10.0, "mH").unwrap();
        let xl = omega_ac.checked_mul(l).unwrap();
        assert_eq!(xl.dimension, Dimension::RESISTANCE);
        assert!((xl.to_unit("ohm").unwrap() - 10.0).abs() < 1e-12);
        assert!((xl.to_unit("Ohm").unwrap() - 10.0).abs() < 1e-12);

        // K_t == K_e: Nm/A and V/(rad/s) have identical dimensions and SI scale
        let kt = Quantity::from_unit(0.25, "Nm/A").unwrap();
        let ke = Quantity::from_unit(0.25, "V/(rad/s)").unwrap();
        assert_eq!(kt.dimension, ke.dimension);
        assert!((kt.value - ke.value).abs() < 1e-15);
        assert!((kt.to_unit("V/(rad/s)").unwrap() - 0.25).abs() < 1e-15);
        assert!((ke.to_unit("Nm/A").unwrap() - 0.25).abs() < 1e-15);
        assert!((kt.checked_sub(ke).unwrap().value).abs() < 1e-15);
    }

    #[test]
    fn systematic_si_prefixes_unicode_and_hardware_units() {
        // Systematic SI prefixes across base & derived units
        let cases: &[(&str, f64, Dimension)] = &[
            ("Mg", 1e3, Dimension::MASS),
            ("ug", 1e-9, Dimension::MASS),
            ("dag", 1e-2, Dimension::MASS),
            ("Ohm", 1.0, Dimension::RESISTANCE),
            ("mΩ", 1e-3, Dimension::RESISTANCE),
            ("mOhm", 1e-3, Dimension::RESISTANCE),
            ("uOhm", 1e-6, Dimension::RESISTANCE),
            ("µΩ", 1e-6, Dimension::RESISTANCE),
            ("μΩ", 1e-6, Dimension::RESISTANCE),
            ("m\u{2126}", 1e-3, Dimension::RESISTANCE),
            ("GOhm", 1e9, Dimension::RESISTANCE),
            ("nC", 1e-9, Dimension::CHARGE),
            ("uC", 1e-6, Dimension::CHARGE),
            ("pC", 1e-12, Dimension::CHARGE),
            ("uF", 1e-6, Dimension::CAPACITANCE),
            ("µF", 1e-6, Dimension::CAPACITANCE),
            ("μF", 1e-6, Dimension::CAPACITANCE),
            ("nH", 1e-9, Dimension::INDUCTANCE),
            ("mNm", 1e-3, Dimension::ENERGY),
            ("cNm", 1e-2, Dimension::ENERGY),
            ("kNm", 1e3, Dimension::ENERGY),
            ("nA", 1e-9, Dimension::CURRENT),
            ("pA", 1e-12, Dimension::CURRENT),
            ("kA", 1e3, Dimension::CURRENT),
            ("uV", 1e-6, Dimension::VOLTAGE),
            ("nV", 1e-9, Dimension::VOLTAGE),
            ("mJ", 1e-3, Dimension::ENERGY),
            ("uJ", 1e-6, Dimension::ENERGY),
            ("GJ", 1e9, Dimension::ENERGY),
            ("mWh", 3.6, Dimension::ENERGY),
            ("MWh", 3.6e9, Dimension::ENERGY),
            ("mN", 1e-3, Dimension::FORCE),
            ("daN", 10.0, Dimension::FORCE),
            ("mrad", 1e-3, Dimension::SCALAR),
            ("GW", 1e9, Dimension::POWER),
            ("nW", 1e-9, Dimension::POWER),
            ("pW", 1e-12, Dimension::POWER),
            ("mPa", 1e-3, Dimension::PRESSURE),
            ("hPa", 1e2, Dimension::PRESSURE),
            ("pm", 1e-12, Dimension::LENGTH),
            ("fm", 1e-15, Dimension::LENGTH),
            ("am", 1e-18, Dimension::LENGTH),
            ("dm", 1e-1, Dimension::LENGTH),
            ("dam", 1e1, Dimension::LENGTH),
            ("hm", 1e2, Dimension::LENGTH),
            ("Em", 1e18, Dimension::LENGTH),
            ("Pm", 1e15, Dimension::LENGTH),
            ("ks", 1e3, Dimension::TIME),
            ("THz", 1e12, Dimension::FREQUENCY),
            ("mK", 1e-3, Dimension::TEMPERATURE),
            ("uS", 1e-6, Dimension::CONDUCTANCE),
            ("mT", 1e-3, Dimension::MAGNETIC_FLUX_DENSITY),
            ("uWb", 1e-6, Dimension::MAGNETIC_FLUX),
            ("keV", 1.602_176_634e-16, Dimension::ENERGY),
            ("MeV", 1.602_176_634e-13, Dimension::ENERGY),
            ("GeV", 1.602_176_634e-10, Dimension::ENERGY),
            ("kVA", 1e3, Dimension::POWER),
            ("kVAR", 1e3, Dimension::POWER),
        ];
        for &(unit, expected_val, expected_dim) in cases {
            let q = lookup_unit(unit).unwrap_or_else(|| panic!("expected unit `{unit}` to resolve"));
            assert_eq!(q.dimension, expected_dim, "dimension mismatch for `{unit}`");
            let rel = (q.value - expected_val).abs() / expected_val.abs().max(1e-30);
            assert!(
                rel < 1e-12,
                "value mismatch for `{unit}`: got {}, expected {expected_val}",
                q.value
            );
        }

        // Reject double prefix on kg
        assert!(lookup_unit("kkg").is_none());
        assert!(lookup_unit("mkg").is_none());

        // Hardware & everyday units
        let mil = Quantity::from_unit(1000.0, "mil").unwrap();
        assert!((mil.to_unit("in").unwrap() - 1.0).abs() < 1e-12);
        let thou = Quantity::from_unit(1000.0, "thou").unwrap();
        assert!((thou.to_unit("in").unwrap() - 1.0).abs() < 1e-12);

        let mi = Quantity::from_unit(1.0, "mi").unwrap();
        assert!((mi.value - 1609.344).abs() < 1e-12);

        let cfm = Quantity::from_unit(1.0, "cfm").unwrap();
        assert_eq!(cfm.dimension, Dimension::VOLUME_FLOW);
        assert!((cfm.value - 0.3048_f64.powi(3) / 60.0).abs() < 1e-15);

        let gpm = Quantity::from_unit(1.0, "gpm").unwrap();
        assert_eq!(gpm.dimension, Dimension::VOLUME_FLOW);
        assert!((gpm.to_unit("LPM").unwrap() - 3.785411784).abs() < 1e-9);

        let lpm = Quantity::from_unit(60.0, "LPM").unwrap();
        assert!((lpm.value - 1e-3).abs() < 1e-15);

        assert!((Quantity::from_unit(1.0, "KB").unwrap().to_unit("B").unwrap() - 1e3).abs() < 1e-12);
        assert!((Quantity::from_unit(1.0, "MB").unwrap().to_unit("KB").unwrap() - 1e3).abs() < 1e-12);
        assert!((Quantity::from_unit(1.0, "GB").unwrap().to_unit("MB").unwrap() - 1e3).abs() < 1e-12);
        assert!((Quantity::from_unit(1.0, "TB").unwrap().to_unit("GB").unwrap() - 1e3).abs() < 1e-12);

        for db_unit in ["dB", "dBm", "dBW", "dBi", "ea", "USD", "sr"] {
            let q = Quantity::from_unit(12.0, db_unit).unwrap();
            assert_eq!(q.dimension, Dimension::SCALAR);
            assert_eq!(q.value, 12.0);
        }

        let va = Quantity::from_unit(500.0, "VA").unwrap();
        assert_eq!(va.dimension, Dimension::POWER);
        assert_eq!(va.value, 500.0);
        let var = Quantity::from_unit(300.0, "VAR").unwrap();
        assert_eq!(var.dimension, Dimension::POWER);
        assert_eq!(var.value, 300.0);

        let inh2o = Quantity::from_unit(1.0, "inH2O").unwrap();
        assert_eq!(inh2o.dimension, Dimension::PRESSURE);
        assert!((inh2o.value - 249.08891).abs() < 1e-9);

        let mmhg = Quantity::from_unit(1.0, "mmHg").unwrap();
        assert_eq!(mmhg.dimension, Dimension::PRESSURE);
        assert!((mmhg.value - 133.322387415).abs() < 1e-9);

        let psig = Quantity::from_unit(15.0, "psig").unwrap();
        let psia = Quantity::from_unit(15.0, "psia").unwrap();
        assert!((psig.to_unit("psi").unwrap() - 15.0).abs() < 1e-12);
        assert!((psia.to_unit("psi").unwrap() - 15.0).abs() < 1e-12);

        let flux = Quantity::from_unit(1000.0, "lm").unwrap();
        let area = Quantity::from_unit(2.0, "m^2").unwrap();
        let illum = flux.checked_div(area).unwrap();
        assert_eq!(illum.dimension, Dimension::ILLUMINANCE);
        assert!((illum.to_unit("lx").unwrap() - 500.0).abs() < 1e-12);

        let ang1 = Quantity::from_unit(10.0, "Å").unwrap();
        let ang2 = Quantity::from_unit(10.0, "\u{212B}").unwrap();
        assert!((ang1.to_unit("nm").unwrap() - 1.0).abs() < 1e-12);
        assert!((ang2.to_unit("nm").unwrap() - 1.0).abs() < 1e-12);
        assert!(parse_unit_expression("1/Å").is_ok());

        // Autocomplete common unit list: non-empty, unique, every entry valid in from_unit
        let common = list_common_units();
        assert!(common.len() > 80);
        let mut seen = std::collections::HashSet::new();
        for &u in common {
            assert!(seen.insert(u), "duplicate unit `{u}` in list_common_units");
            assert!(
                Quantity::from_unit(1.0, u).is_ok(),
                "list_common_units entry `{u}` failed Quantity::from_unit"
            );
        }
    }

    #[test]
    fn electrical_si_prefix_formatting() {
        assert_eq!(display(Quantity::from_unit(10.0, "uF").unwrap(), None), "10 µF");
        assert_eq!(display(Quantity::from_unit(100.0, "pF").unwrap(), None), "100 pF");
        assert_eq!(display(Quantity::from_unit(100.0, "nH").unwrap(), None), "100 nH");
        assert_eq!(display(Quantity::from_unit(4.7, "uH").unwrap(), None), "4.7 µH");
        assert_eq!(display(Quantity::from_unit(50.0, "nC").unwrap(), None), "50 nC");
        assert_eq!(display(Quantity::from_unit(25.0, "mT").unwrap(), None), "25 mT");
        assert_eq!(display(Quantity::from_unit(15.0, "uWb").unwrap(), None), "15 µWb");
        assert_eq!(display(Quantity::from_unit(2.5, "mS").unwrap(), None), "2.5 mS");
    }

    #[test]
    fn format_parseable_ascii_round_trip() {
        let samples = vec![
            Quantity::scalar(0.0),
            Quantity::scalar(-0.0),
            Quantity::scalar(1.0),
            Quantity::scalar(-42.5),
            Quantity::scalar(1e-15),
            Quantity::scalar(1e15),
            Quantity::scalar(1.23456789e-15),
            Quantity::scalar(-9.87654321e14),
            Quantity::from_celsius(0.0),
            Quantity::from_celsius(25.0),
            Quantity::from_celsius(-40.0),
            Quantity::from_celsius(100.0),
            Quantity::from_fahrenheit(77.0),
            Quantity::from_unit(1e-15, "W").unwrap(),
            Quantity::from_unit(1e15, "W").unwrap(),
            Quantity::from_unit(4.7, "kΩ").unwrap(),
            Quantity::from_unit(25.0, "mΩ").unwrap(),
            Quantity::from_unit(10.0, "µF").unwrap(),
            Quantity::from_unit(100.0, "pF").unwrap(),
            Quantity::from_unit(100.0, "nH").unwrap(),
            Quantity::from_unit(50.0, "nC").unwrap(),
            Quantity::from_unit(6.45, "Mg").unwrap(),
            Quantity::from_unit(10.0, "Nm").unwrap(),
            Quantity::from_unit(60.0, "W/(m^2*K)").unwrap(),
            Quantity::from_unit(0.8, "K/W").unwrap(),
            Quantity::from_unit(2.5, "mS").unwrap(),
            Quantity::from_unit(15.0, "uWb").unwrap(),
            Quantity::from_unit(25.0, "mT").unwrap(),
            Quantity::from_unit(500.0, "lx").unwrap(),
            Quantity::from_unit(3000.0, "rpm").unwrap(),
            // Fractional & high-power custom dimensions
            Quantity::new(3.5, Dimension::from_4(0.0, 0.5, 0.0, 0.0)),
            Quantity::new(2.0, Dimension::from_4(0.0, 15.0, -14.0, 0.0)),
        ];

        for q in samples {
            let formatted = format_parseable(q);
            assert!(
                formatted.is_ascii(),
                "format_parseable produced non-ASCII `{formatted}` for {q:?}"
            );
            assert!(
                !formatted.contains('×'),
                "format_parseable must never contain `×`: `{formatted}`"
            );

            if q.dimension.is_dimensionless() {
                let parsed: f64 = formatted
                    .parse()
                    .unwrap_or_else(|e| panic!("failed parsing scalar `{formatted}`: {e}"));
                let expected = if q.value == 0.0 { 0.0 } else { q.value };
                let tol = expected.abs() * 1e-10 + 1e-15;
                assert!(
                    (parsed - expected).abs() <= tol,
                    "scalar mismatch for `{formatted}`: got {parsed}, expected {expected}"
                );
            } else {
                let (val_str, unit_str) = formatted
                    .split_once(' ')
                    .unwrap_or_else(|| panic!("expected `val unit`, got `{formatted}`"));
                let val: f64 = val_str
                    .parse()
                    .unwrap_or_else(|e| panic!("failed parsing value `{val_str}` in `{formatted}`: {e}"));
                if q.absolute {
                    assert_eq!(unit_str, "degC");
                } else {
                    let parsed_u = parse_unit_expression(unit_str).unwrap_or_else(|e| {
                        panic!("parse_unit_expression failed on `{unit_str}` from `{formatted}`: {e}")
                    });
                    assert_eq!(parsed_u.dimension, q.dimension);
                    assert!(!is_bracket_only_unit(unit_str));
                }
                let roundtripped = Quantity::from_unit(val, unit_str).unwrap_or_else(|e| {
                    panic!("Quantity::from_unit failed on `{formatted}`: {e}")
                });
                assert_eq!(roundtripped.dimension, q.dimension);
                assert_eq!(roundtripped.absolute, q.absolute);
                let tol = q.value.abs() * 1e-10 + 1e-12;
                assert!(
                    (roundtripped.value - q.value).abs() <= tol,
                    "round-trip mismatch for `{formatted}`: got {}, expected {}",
                    roundtripped.value,
                    q.value
                );
            }
        }

        // Exact expected forms for representative inputs
        assert_eq!(format_parseable(Quantity::from_celsius(25.0)), "25 degC");
        assert_eq!(format_parseable(Quantity::from_unit(4.7, "kΩ").unwrap()), "4700 ohm");
        assert_eq!(format_parseable(Quantity::from_unit(10.0, "µF").unwrap()), "1e-5 F");
        assert_eq!(format_parseable(Quantity::from_unit(6.45, "Mg").unwrap()), "6450 kg");
        assert_eq!(format_parseable(Quantity::from_unit(1e-15, "W").unwrap()), "1e-15 W");
        assert_eq!(format_parseable(Quantity::from_unit(1e15, "W").unwrap()), "1e15 W");
        assert_eq!(format_parseable(Quantity::scalar(f64::NAN)), "0");
    }

    #[test]
    fn dimensionless_arbitrary_exponents_and_dimensioned_bounds() {
        // Arbitrary finite powers on dimensionless scalars
        let p16 = Quantity::scalar(2.0).checked_pow(Quantity::scalar(16.0)).unwrap();
        assert_eq!(p16.value, 65_536.0);
        assert_eq!(p16.dimension, Dimension::SCALAR);

        let p24 = Quantity::scalar(2.0).checked_pow(Quantity::scalar(24.0)).unwrap();
        assert_eq!(p24.value, 16_777_216.0);

        let compound = Quantity::scalar(1.05).checked_pow(Quantity::scalar(20.0)).unwrap();
        assert!((compound.value - 1.05_f64.powi(20)).abs() < 1e-12);

        let tiny = Quantity::scalar(10.0).checked_pow(Quantity::scalar(-15.0)).unwrap();
        assert!((tiny.value - 1e-15).abs() < 1e-27);

        let neg_odd = Quantity::scalar(-2.0).checked_pow(Quantity::scalar(15.0)).unwrap();
        assert_eq!(neg_odd.value, -32_768.0);

        // Overflow returns NonFinite
        assert_eq!(
            Quantity::scalar(10.0).checked_pow(Quantity::scalar(400.0)),
            Err(UnitError::NonFinite)
        );
        // Non-finite exponent rejected
        assert_eq!(
            Quantity::scalar(1.0).checked_pow(Quantity::scalar(f64::NAN)),
            Err(UnitError::InvalidExponent)
        );
        assert_eq!(
            Quantity::scalar(1.0).checked_pow(Quantity::scalar(f64::INFINITY)),
            Err(UnitError::InvalidExponent)
        );

        // Dimensioned bases still enforce |exp| <= 12
        let meter = Quantity::from_unit(2.0, "m").unwrap();
        assert!(meter.checked_pow(Quantity::scalar(12.0)).is_ok());
        assert_eq!(
            meter.checked_pow(Quantity::scalar(13.0)),
            Err(UnitError::InvalidExponent)
        );
        assert_eq!(
            meter.checked_pow(Quantity::scalar(-13.0)),
            Err(UnitError::InvalidExponent)
        );
        // Dimensioned exponent always rejected
        assert_eq!(
            Quantity::scalar(2.0).checked_pow(meter),
            Err(UnitError::InvalidExponent)
        );
    }

    #[test]
    fn helpful_add_mismatch_error_messages() {
        let len = Quantity::from_unit(10.0, "m").unwrap();
        let mass = Quantity::from_unit(5.0, "kg").unwrap();
        let err = len.checked_add(mass).unwrap_err();
        assert_eq!(err, UnitError::AddMismatch("m".to_string(), "kg".to_string()));
        let msg = err.to_string();
        assert!(msg.contains("m") && msg.contains("kg"), "got `{msg}`");

        let v = Quantity::from_unit(12.0, "V").unwrap();
        let a = Quantity::from_unit(2.0, "A").unwrap();
        let err_va = v.checked_sub(a).unwrap_err();
        assert_eq!(err_va, UnitError::AddMismatch("V".to_string(), "A".to_string()));
        assert!(err_va.to_string().contains("V") && err_va.to_string().contains("A"));

        let err_dimless = Quantity::scalar(10.0).checked_add(len).unwrap_err();
        assert_eq!(
            err_dimless,
            UnitError::AddMismatch("dimensionless".to_string(), "m".to_string())
        );
    }

    #[test]
    fn affine_temperature_safety_and_display_in_unit() {
        let k300 = Quantity::from_unit(300.0, "K").unwrap();
        let c100 = Quantity::from_celsius(100.0);
        let c25 = Quantity::from_celsius(25.0);
        let dk5 = Quantity::from_unit(5.0, "K").unwrap();

        // 300 K vs 100 °C: Kelvin conversion succeeds for absolute °C; relative K cannot convert to °C or subtract °C
        assert!((c100.to_unit("K").unwrap() - 373.15).abs() < 1e-12);
        assert!(c100.to_unit("K").unwrap() > k300.to_unit("K").unwrap());
        assert_eq!(k300.to_unit("°C"), Err(UnitError::TemperatureConventionMismatch));
        assert_eq!(
            display_in_unit(k300, "degC", None),
            Err(UnitError::TemperatureConventionMismatch)
        );
        assert_eq!(k300.checked_sub(c100), Err(UnitError::SubAbsoluteFromRelative));

        // Commutative 25 °C + 5 K and 5 K + 25 °C
        let sum1 = c25.checked_add(dk5).unwrap();
        let sum2 = dk5.checked_add(c25).unwrap();
        assert!(sum1.absolute && sum2.absolute);
        assert!((sum1.to_unit("°C").unwrap() - 30.0).abs() < 1e-12);
        assert!((sum2.to_unit("°C").unwrap() - 30.0).abs() < 1e-12);

        // Near-zero Fahrenheit / Celsius round-trip dust snaps cleanly to 0
        let f0 = Quantity::from_fahrenheit(0.0);
        assert_eq!(f0.to_unit("degF").unwrap(), 0.0);
        assert_eq!(display_in_unit(f0, "degF", None).unwrap(), "0 °F");
        let c0 = Quantity::from_celsius(0.1)
            .checked_sub(Quantity::from_unit(0.1, "K").unwrap())
            .unwrap();
        assert_eq!(display(c0, None), "0 °C");

        // Reliable display_in_unit for degF, K, psi, Nm, rpm, kWh
        assert_eq!(display_in_unit(c100, "degF", None).unwrap(), "212 °F");
        assert_eq!(display_in_unit(c25, " degF ", None).unwrap(), "77 °F");
        assert_eq!(
            display_in_unit(c100, "K", Some(NumberFormat::fixed(2))).unwrap(),
            "373.15 K"
        );
        assert_eq!(
            display_in_unit(Quantity::from_unit(1.0, "atm").unwrap(), "psi", Some(NumberFormat::fixed(2))).unwrap(),
            "14.70 psi"
        );
        assert_eq!(
            display_in_unit(Quantity::from_unit(10.0, "J").unwrap(), "Nm", None).unwrap(),
            "10 Nm"
        );
        assert_eq!(
            display_in_unit(
                Quantity::from_unit(100.0 * std::f64::consts::PI, "rad/s").unwrap(),
                "rpm",
                None
            )
            .unwrap(),
            "3000 rpm"
        );
        assert_eq!(
            display_in_unit(Quantity::from_unit(3.6, "MJ").unwrap(), "kWh", None).unwrap(),
            "1 kWh"
        );
    }

    #[test]
    fn compatible_units_and_compound_registry_coverage() {
        // Verify all required engineering & compound units resolve cleanly via parse_unit_expression
        let required_non_affine = [
            "hp", "BTU/h", "lbf*ft", "lbf*in", "ft^2", "in^2", "cm^2", "mm^2", "km/h", "mph",
            "ft/s", "kt", "L/min", "L/h", "degC/W", "K/W", "K/mW", "oz", "lb", "t", "lbf", "kgf",
            "bar", "psi", "atm", "kPa", "MPa", "inH2O", "mmHg", "rpm", "rad/s", "Hz", "kHz",
            "MHz", "GHz", "Wh", "kWh", "MWh", "mNm", "Nm", "kNm", "K", "mil", "in", "ft", "mi",
            "µm", "mm", "cm", "m", "km", "mW", "W", "kW", "MW", "µA", "mA", "A", "mV", "V", "kV",
            "mOhm", "ohm", "kOhm", "MOhm", "pF", "nF", "µF", "mF", "nH", "µH", "mH", "H",
        ];
        for u in required_non_affine {
            assert!(
                parse_unit_expression(u).is_ok(),
                "expected parse_unit_expression({u:?}) to succeed"
            );
        }
        assert_eq!(
            display_in_unit(Quantity::from_unit(1.5, "K/W").unwrap(), "degC/W", None).unwrap(),
            "1.5 °C/W"
        );

        // Power
        let power_units = compatible_units_for_quantity(Quantity::from_unit(100.0, "W").unwrap());
        for expected in ["mW", "W", "kW", "MW", "hp", "BTU/h"] {
            assert!(power_units.contains(&expected), "power missing {expected}: {power_units:?}");
        }

        // Torque / Energy
        let torque_units = compatible_units_for_quantity(Quantity::from_unit(10.0, "Nm").unwrap());
        for expected in ["mNm", "Nm", "kNm", "lbf*ft", "lbf*in", "J", "kJ", "Wh", "kWh", "BTU"] {
            assert!(torque_units.contains(&expected), "torque/energy missing {expected}: {torque_units:?}");
        }

        // Length
        let len_units = compatible_units_for_quantity(Quantity::from_unit(1.0, "m").unwrap());
        for expected in ["µm", "mm", "cm", "m", "km", "mil", "in", "ft", "mi"] {
            assert!(len_units.contains(&expected), "length missing {expected}: {len_units:?}");
        }

        // Mass
        let mass_units = compatible_units_for_quantity(Quantity::from_unit(1.0, "kg").unwrap());
        for expected in ["mg", "g", "kg", "t", "oz", "lb"] {
            assert!(mass_units.contains(&expected), "mass missing {expected}: {mass_units:?}");
        }

        // Pressure
        let press_units = compatible_units_for_quantity(Quantity::from_unit(1.0, "bar").unwrap());
        for expected in ["Pa", "kPa", "MPa", "bar", "psi", "atm", "mmHg", "inH2O"] {
            assert!(press_units.contains(&expected), "pressure missing {expected}: {press_units:?}");
        }

        // Temperature (absolute vs relative delta)
        let abs_temp_units = compatible_units_for_quantity(Quantity::from_celsius(25.0));
        assert_eq!(abs_temp_units, vec!["degC", "degF", "K"]);
        let rel_temp_units = compatible_units_for_quantity(Quantity::from_unit(10.0, "K").unwrap());
        assert_eq!(rel_temp_units, vec!["K"]);

        // Angular speed / Frequency
        let freq_units = compatible_units_for_quantity(Quantity::from_unit(3000.0, "rpm").unwrap());
        for expected in ["rpm", "rad/s", "Hz", "kHz", "MHz", "GHz"] {
            assert!(freq_units.contains(&expected), "freq missing {expected}: {freq_units:?}");
        }

        // Speed
        let speed_units = compatible_units_for_quantity(Quantity::from_unit(10.0, "m/s").unwrap());
        for expected in ["m/s", "km/h", "mph", "ft/s", "kt"] {
            assert!(speed_units.contains(&expected), "speed missing {expected}: {speed_units:?}");
        }

        // Resistance
        let res_units = compatible_units_for_quantity(Quantity::from_unit(100.0, "ohm").unwrap());
        for expected in ["mOhm", "ohm", "kOhm", "MOhm"] {
            assert!(res_units.contains(&expected), "resistance missing {expected}: {res_units:?}");
        }

        // Capacitance
        let cap_units = compatible_units_for_quantity(Quantity::from_unit(10.0, "µF").unwrap());
        for expected in ["pF", "nF", "µF", "mF", "F"] {
            assert!(cap_units.contains(&expected), "capacitance missing {expected}: {cap_units:?}");
        }

        // Dimensionless scalar returns empty
        assert!(compatible_units_for_quantity(Quantity::scalar(42.0)).is_empty());
    }

    #[test]
    fn format_parseable_and_compatible_units_edge_cases() {
        for &v in &[0.0, -0.0, 1e-18, 1e18, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let q = Quantity::new(v, Dimension::POWER);
            let s = format_parseable(q);
            assert!(s.is_ascii(), "format_parseable must stay ASCII: {s}");
            assert!(!compatible_units_for_quantity(q).is_empty());
            let abs_q = Quantity::from_celsius(v);
            let abs_s = format_parseable(abs_q);
            assert!(abs_s.is_ascii() && abs_s.ends_with(" degC"), "got {abs_s}");
            assert!(!display(q, Some(NumberFormat::fixed(4))).is_empty());
        }
        let nan_dim = Quantity::new(1.0, Dimension::new([f64::NAN; 8]));
        assert!(compatible_units_for_quantity(nan_dim).is_empty());
    }
}
