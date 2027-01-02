//! Engineering number and unit formatting with v1 parity.

use serde::{Deserialize, Serialize};

use crate::{BASE_DIMENSION_NAMES, DIM_EPS, Dimension, Quantity, UnitError};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FormatMode {
    Significant,
    Fixed,
    Engineering,
    Scientific,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct NumberFormat {
    pub mode: FormatMode,
    pub digits: u8,
}

impl Default for NumberFormat {
    fn default() -> Self {
        Self {
            mode: FormatMode::Significant,
            digits: 4,
        }
    }
}

impl NumberFormat {
    pub const fn significant(digits: u8) -> Self {
        Self {
            mode: FormatMode::Significant,
            digits,
        }
    }
    pub const fn fixed(digits: u8) -> Self {
        Self {
            mode: FormatMode::Fixed,
            digits,
        }
    }
    pub const fn engineering(digits: u8) -> Self {
        Self {
            mode: FormatMode::Engineering,
            digits,
        }
    }
    pub const fn scientific(digits: u8) -> Self {
        Self {
            mode: FormatMode::Scientific,
            digits,
        }
    }

    pub fn is_valid(self) -> bool {
        let min = if self.mode == FormatMode::Fixed { 0 } else { 1 };
        self.digits >= min && self.digits <= 15
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reading {
    pub number: String,
    pub unit: String,
}

impl Reading {
    pub fn text(&self) -> String {
        if self.unit.is_empty() {
            self.number.clone()
        } else {
            format!("{} {}", self.number, self.unit)
        }
    }
}

fn superscript_str(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '-' => '⁻',
            '0' => '⁰',
            '1' => '¹',
            '2' => '²',
            '3' => '³',
            '4' => '⁴',
            '5' => '⁵',
            '6' => '⁶',
            '7' => '⁷',
            '8' => '⁸',
            '9' => '⁹',
            other => other,
        })
        .collect()
}

/// Display-only unit typesetting (e.g. `kg*m^2*s^-12` -> `kg·m²·s⁻¹²`).
pub fn typeset_unit(label: &str) -> String {
    let mut s = label
        .replace("degC", "°C")
        .replace("degF", "°F")
        .replace('−', "-");
    // Replace `*` and `×` (with optional surrounding spaces) by `·`
    let mut out = String::with_capacity(s.len());
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '*' || chars[i] == '×' {
            while out.ends_with(' ') {
                out.pop();
            }
            out.push('·');
            i += 1;
            while i < chars.len() && chars[i] == ' ' {
                i += 1;
            }
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    s = out;

    // Convert `^(n)` or `^n` to superscripts
    let chars: Vec<char> = s.chars().collect();
    let mut result = String::with_capacity(s.len());
    let mut idx = 0;
    while idx < chars.len() {
        if chars[idx] == '^' {
            let mut j = idx + 1;
            while j < chars.len() && chars[j] == ' ' {
                j += 1;
            }
            let paren = j < chars.len() && chars[j] == '(';
            if paren {
                j += 1;
                while j < chars.len() && chars[j] == ' ' {
                    j += 1;
                }
            }
            let mut sign = String::new();
            if j < chars.len() && (chars[j] == '-' || chars[j] == '+') {
                if chars[j] == '-' {
                    sign.push('-');
                }
                j += 1;
            }
            let start_digits = j;
            while j < chars.len() && chars[j].is_ascii_digit() {
                j += 1;
            }
            let end_digits = j;
            if paren {
                while j < chars.len() && chars[j] == ' ' {
                    j += 1;
                }
                if j < chars.len() && chars[j] == ')' {
                    j += 1;
                } else {
                    result.push('^');
                    idx += 1;
                    continue;
                }
            }
            if end_digits > start_digits {
                let num: String = chars[start_digits..end_digits].iter().collect();
                result.push_str(&superscript_str(&format!("{sign}{num}")));
                idx = j;
                continue;
            }
        }
        result.push(chars[idx]);
        idx += 1;
    }
    result
}

/// Canonical unit label for a quantity's dimension (matches v1 `unitLabel`).
pub fn unit_label(q: Quantity) -> String {
    if q.absolute {
        return "°C".to_string();
    }
    let d = q.dimension;
    if d.is_dimensionless() {
        return String::new();
    }
    let table: &[(Dimension, &str)] = &[
        (Dimension::POWER, "W"),
        (Dimension::FORCE, "N"),
        (Dimension::ENERGY, "J"),
        (Dimension::PRESSURE, "Pa"),
        (Dimension::LENGTH, "m"),
        (Dimension::TIME, "s"),
        (Dimension::MASS, "kg"),
        (Dimension::TEMPERATURE, "K"),
        (Dimension::from_4(0.0, 2.0, 0.0, 0.0), "m²"),
        (Dimension::from_4(1.0, 0.0, -3.0, -1.0), "W/(m²·K)"),
    ];
    for &(dim, label) in table {
        if d.same(dim) {
            return label.to_string();
        }
    }
    let mut parts = Vec::new();
    for (i, &exp) in d.0.iter().enumerate() {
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
    parts.join("·")
}

/// Display-friendly unit alias for a quantity (matches v1 `readingUnit`).
pub fn reading_unit(q: Quantity) -> String {
    if q.absolute {
        return "°C".to_string();
    }
    let d = q.dimension;
    let aliases: &[(Dimension, &str)] = &[
        (Dimension::VOLTAGE, "V"),
        (Dimension::RESISTANCE, "Ω"),
        (Dimension::CAPACITANCE, "F"),
        (Dimension::INDUCTANCE, "H"),
        (Dimension::CHARGE, "C"),
        (Dimension::MAGNETIC_FLUX_DENSITY, "T"),
        (Dimension::MAGNETIC_FLUX, "Wb"),
        (Dimension::CONDUCTANCE, "S"),
        (Dimension::ILLUMINANCE, "lx"),
        (Dimension::FREQUENCY, "Hz"),
        (
            Dimension::new([0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 1.0]),
            "rad/s",
        ),
        (Dimension::from_4(-1.0, -2.0, 3.0, 1.0), "K/W"),
        (Dimension::from_4(1.0, 2.0, -3.0, -1.0), "W/K"),
        (Dimension::from_4(1.0, 1.0, -3.0, -1.0), "W/(m·K)"),
        (Dimension::from_4(1.0, 0.0, -3.0, 0.0), "W/m²"),
        (Dimension::from_4(0.0, 2.0, -3.0, 0.0), "W/kg"),
        (Dimension::from_4(0.0, 2.0, -2.0, 0.0), "J/kg"),
        (Dimension::from_4(0.0, 2.0, -2.0, -1.0), "J/(kg·K)"),
        (Dimension::from_4(1.0, 2.0, -2.0, -1.0), "J/K"),
        (Dimension::from_4(1.0, 0.0, -2.0, 0.0), "N/m"),
        (Dimension::from_4(0.0, 1.0, -1.0, 0.0), "m/s"),
        (Dimension::from_4(0.0, 1.0, -2.0, 0.0), "m/s²"),
        (Dimension::from_4(1.0, -3.0, 0.0, 0.0), "kg/m³"),
        (Dimension::from_4(0.0, 3.0, -1.0, 0.0), "m³/s"),
    ];
    for &(dim, label) in aliases {
        if d.same(dim) {
            return label.to_string();
        }
    }
    unit_label(q)
}

const PREFIXES: [&str; 13] = [
    "a", "f", "p", "n", "µ", "m", "", "k", "M", "G", "T", "P", "E",
];

fn is_simple_prefix_unit(unit: &str) -> bool {
    matches!(
        unit,
        "m" | "kg"
            | "s"
            | "A"
            | "mol"
            | "cd"
            | "rad"
            | "W"
            | "N"
            | "Pa"
            | "J"
            | "V"
            | "Hz"
            | "Ω"
            | "F"
            | "H"
            | "C"
            | "T"
            | "Wb"
            | "S"
    )
}

fn strip_neg_zero(s: String) -> String {
    if let Some(rest) = s.strip_prefix('-') {
        if rest.chars().all(|c| c == '0' || c == '.') {
            return rest.to_string();
        }
    }
    s
}

fn trim_trailing_zeros(mut s: String) -> String {
    if s.contains('.') {
        while s.ends_with('0') {
            s.pop();
        }
        if s.ends_with('.') {
            s.pop();
        }
    }
    strip_neg_zero(s)
}

/// Round half-away-from-zero for fixed decimal places (matching JS Intl.NumberFormat).
fn format_fixed(value: f64, digits: u8) -> String {
    if value == 0.0 {
        return format!("{:.*}", digits as usize, 0.0);
    }
    // Use exact decimal rounding half-away-from-zero via scaling
    let sign = if value < 0.0 { "-" } else { "" };
    let abs = value.abs();
    let factor = 10f64.powi(digits as i32);
    // Tiny nudge (1e-12 relative) avoids binary float 1.005 -> 1.00499999999999999 rounding down
    let scaled = (abs * factor + 1e-12 * (abs * factor).max(1.0)).round();
    if !scaled.is_finite() {
        return strip_neg_zero(format!("{sign}{:.*}", digits as usize, abs));
    }
    if scaled == 0.0 {
        return format!("{:.*}", digits as usize, 0.0);
    }
    let rounded = scaled / factor;
    strip_neg_zero(format!("{sign}{:.*}", digits as usize, rounded))
}

/// Format a non-zero finite value into `(mantissa_str, exponent)` for scientific or engineering notation.
fn split_sci_or_eng(value: f64, engineering: bool, digits: u8) -> (String, i32) {
    let sign = if value < 0.0 { "-" } else { "" };
    let abs = value.abs();
    let d = (digits as usize).max(1);
    let sci = format!("{:.*e}", d - 1, abs);
    let Some((mant_str, exp_str)) = sci.split_once('e') else {
        return (trim_trailing_zeros(format!("{sign}{sci}")), 0);
    };
    let exp: i32 = exp_str.parse().unwrap_or(0);

    if !engineering {
        let m = trim_trailing_zeros(format!("{sign}{mant_str}"));
        return (m, exp);
    }

    let eng_exp = exp.div_euclid(3) * 3;
    let shift = (exp - eng_exp) as usize;
    let mant_val: f64 = mant_str.parse().unwrap_or(0.0);
    let scaled = mant_val * 10f64.powi(shift as i32);
    let frac_digits = (d - 1).saturating_sub(shift);
    let m = trim_trailing_zeros(format!("{sign}{:.*}", frac_digits, scaled));
    (m, eng_exp)
}

/// Format a number with `digits` maximum significant digits in standard decimal notation.
fn format_significant_standard(value: f64, digits: u8) -> String {
    if value == 0.0 {
        return "0".to_string();
    }
    let (mant_str, exp) = split_sci_or_eng(value, false, digits);
    let neg = mant_str.starts_with('-');
    let body = mant_str.strip_prefix('-').unwrap_or(&mant_str);
    let digits_only: String = body.chars().filter(|&c| c != '.').collect();
    let len = digits_only.len() as i32;
    let sign = if neg { "-" } else { "" };

    let out = if exp >= 0 {
        let int_len = exp + 1;
        if int_len >= len {
            let zeros = "0".repeat((int_len - len) as usize);
            format!("{sign}{digits_only}{zeros}")
        } else {
            let split = int_len as usize;
            format!("{sign}{}.{}", &digits_only[..split], &digits_only[split..])
        }
    } else {
        let zeros = "0".repeat((-exp - 1) as usize);
        format!("{sign}0.{zeros}{digits_only}")
    };
    trim_trailing_zeros(out)
}

pub fn format_reading(
    value: f64,
    label: &str,
    format: Option<NumberFormat>,
    auto_unit: bool,
) -> Reading {
    let unit = typeset_unit(label);
    let fmt = format
        .filter(|f| f.is_valid())
        .unwrap_or_default();
    if !value.is_finite() {
        return Reading {
            number: "—".to_string(),
            unit: String::new(),
        };
    }
    if fmt.mode == FormatMode::Fixed {
        return Reading {
            number: format_fixed(value, fmt.digits),
            unit,
        };
    }
    if value == 0.0 {
        return Reading {
            number: "0".to_string(),
            unit,
        };
    }
    let engineering = fmt.mode != FormatMode::Scientific;
    let (mantissa, power) = split_sci_or_eng(value, engineering, fmt.digits);

    if fmt.mode == FormatMode::Significant {
        if auto_unit && is_simple_prefix_unit(&unit) {
            let idx = 6 + (power / 3) + if unit == "kg" { 1 } else { 0 };
            if (0..PREFIXES.len() as i32).contains(&idx) {
                let prefix = PREFIXES[idx as usize];
                let root = if unit == "kg" { "g" } else { unit.as_str() };
                return Reading {
                    number: mantissa,
                    unit: format!("{prefix}{root}"),
                };
            }
        }
        if (-6..6).contains(&power) {
            return Reading {
                number: format_significant_standard(value, fmt.digits),
                unit,
            };
        }
    }

    Reading {
        number: format!("{mantissa} × 10{}", superscript_str(&power.to_string())),
        unit,
    }
}

pub fn automatic_reading(q: Quantity, format: Option<NumberFormat>) -> Reading {
    let value = if q.absolute {
        let c = q.value - 273.15;
        if c.abs() <= 1e-12 { 0.0 } else { c }
    } else {
        q.value
    };
    format_reading(value, &reading_unit(q), format, true)
}

pub fn display(q: Quantity, format: Option<NumberFormat>) -> String {
    automatic_reading(q, format).text()
}

pub fn display_in_unit(
    q: Quantity,
    target_unit: &str,
    format: Option<NumberFormat>,
) -> Result<String, UnitError> {
    let trimmed = target_unit.trim();
    let val = q.to_unit(trimmed)?;
    let label = if trimmed == "1" { "" } else { trimmed };
    Ok(format_reading(val, label, format, false).text())
}

fn format_ascii_number(value: f64) -> String {
    if !value.is_finite() || value == 0.0 {
        return "0".to_string();
    }
    let (mant_str, exp) = split_sci_or_eng(value, false, 12);
    if (-4..6).contains(&exp) {
        format_significant_standard(value, 12)
    } else {
        format!("{mant_str}e{exp}")
    }
}

fn push_ascii_base_factor(parts: &mut Vec<String>, name: &str, mut exp: f64) {
    while exp.abs() > 12.0 + DIM_EPS {
        let step = if exp > 0.0 { 12 } else { -12 };
        parts.push(format!("{name}^{step}"));
        exp -= step as f64;
    }
    if exp.abs() < DIM_EPS {
        return;
    }
    if (exp - 1.0).abs() < DIM_EPS {
        parts.push(name.to_string());
    } else if (exp - exp.round()).abs() < DIM_EPS {
        parts.push(format!("{name}^{}", exp.round() as i64));
    } else {
        parts.push(format!("{name}^{exp}"));
    }
}

fn ascii_unit_label(q: Quantity) -> String {
    let d = q.dimension;
    if d.is_dimensionless() {
        return String::new();
    }
    // Every alias below is pure ASCII, non-bracket-only, and has scale 1.0 in SI.
    let aliases: &[(Dimension, &str)] = &[
        (Dimension::POWER, "W"),
        (Dimension::FORCE, "N"),
        (Dimension::ENERGY, "J"),
        (Dimension::PRESSURE, "Pa"),
        (Dimension::LENGTH, "m"),
        (Dimension::TIME, "s"),
        (Dimension::MASS, "kg"),
        (Dimension::TEMPERATURE, "K"),
        (Dimension::CURRENT, "A"),
        (Dimension::AMOUNT, "mol"),
        (Dimension::LUMINOUS, "cd"),
        (Dimension::VOLTAGE, "V"),
        (Dimension::RESISTANCE, "ohm"),
        (Dimension::CAPACITANCE, "F"),
        (Dimension::INDUCTANCE, "H"),
        (Dimension::CHARGE, "A*s"),
        (Dimension::MAGNETIC_FLUX_DENSITY, "T"),
        (Dimension::MAGNETIC_FLUX, "Wb"),
        (Dimension::CONDUCTANCE, "S"),
        (Dimension::ILLUMINANCE, "lx"),
        (Dimension::FREQUENCY, "Hz"),
        (Dimension::from_4(0.0, 2.0, 0.0, 0.0), "m^2"),
        (Dimension::from_4(1.0, 0.0, -3.0, -1.0), "W/(m^2*K)"),
        (Dimension::from_4(-1.0, -2.0, 3.0, 1.0), "K/W"),
        (Dimension::from_4(1.0, 2.0, -3.0, -1.0), "W/K"),
        (Dimension::from_4(1.0, 1.0, -3.0, -1.0), "W/(m*K)"),
        (Dimension::from_4(1.0, 0.0, -3.0, 0.0), "W/m^2"),
        (Dimension::from_4(0.0, 2.0, -3.0, 0.0), "W/kg"),
        (Dimension::from_4(0.0, 2.0, -2.0, 0.0), "J/kg"),
        (Dimension::from_4(0.0, 2.0, -2.0, -1.0), "J/(kg*K)"),
        (Dimension::from_4(1.0, 2.0, -2.0, -1.0), "J/K"),
        (Dimension::from_4(1.0, 0.0, -2.0, 0.0), "N/m"),
        (Dimension::from_4(0.0, 1.0, -1.0, 0.0), "m/s"),
        (Dimension::from_4(0.0, 1.0, -2.0, 0.0), "m/s^2"),
        (Dimension::from_4(1.0, -3.0, 0.0, 0.0), "kg/m^3"),
        (Dimension::from_4(0.0, 3.0, -1.0, 0.0), "m^3/s"),
    ];
    for &(dim, label) in aliases {
        if d.same(dim) {
            return label.to_string();
        }
    }
    let mut parts = Vec::new();
    for (i, &exp) in d.0.iter().enumerate() {
        if exp.abs() < DIM_EPS {
            continue;
        }
        push_ascii_base_factor(&mut parts, BASE_DIMENSION_NAMES[i], exp);
    }
    parts.join("*")
}

/// Format a quantity into a guaranteed ASCII-only, machine-parseable string using `e`-notation.
///
/// Never emits Unicode multiplication/superscripts (`× 10ⁿ`), Unicode symbols (`°C`, `Ω`, `µ`),
/// or unregistered prefixes. For affine temperatures (`°C`), emits `{val} degC`. For dimensioned
/// quantities, emits `{val} {ascii_unit}` where `parse_unit_expression(ascii_unit)` is guaranteed
/// to succeed.
pub fn format_parseable(q: Quantity) -> String {
    if q.absolute {
        let c = if q.value.is_finite() {
            let diff = q.value - 273.15;
            if diff.abs() <= 1e-12 { 0.0 } else { diff }
        } else {
            0.0
        };
        return format!("{} degC", format_ascii_number(c));
    }
    let num = format_ascii_number(q.value);
    if q.dimension.is_dimensionless() {
        return num;
    }
    let unit = ascii_unit_label(q);
    if unit.is_empty() {
        num
    } else {
        format!("{num} {unit}")
    }
}
