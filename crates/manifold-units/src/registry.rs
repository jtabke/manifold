//! Engineering unit table and compound unit expression parser.

use std::f64::consts::PI;

use crate::{Dimension, Quantity, UnitError};

const LB_TO_KG: f64 = 0.45359237;
const IN_TO_M: f64 = 0.0254;
const FT_TO_M: f64 = 0.3048;
const NMI_TO_M: f64 = 1852.0;
const MILE_TO_M: f64 = 1609.344;
const G_STD: f64 = 9.80665;
const LBF_TO_N: f64 = LB_TO_KG * G_STD;
const PSI_TO_PA: f64 = LBF_TO_N / (IN_TO_M * IN_TO_M);
const GAL_TO_M3: f64 = 231.0 * IN_TO_M * IN_TO_M * IN_TO_M;
const HP_TO_W: f64 = 550.0 * FT_TO_M * LBF_TO_N;
const ATM_TO_PA: f64 = 101_325.0;

/// Look up a single named unit (excluding affine `degC`/`degF`).
pub fn lookup_unit(name: &str) -> Option<Quantity> {
    let q = match name {
        // Core SI + Mechanical + Thermal
        "W" => Quantity::new(1.0, Dimension::POWER),
        "kW" => Quantity::new(1e3, Dimension::POWER),
        "MW" => Quantity::new(1e6, Dimension::POWER),
        "mW" => Quantity::new(1e-3, Dimension::POWER),
        "uW" | "µW" => Quantity::new(1e-6, Dimension::POWER),
        "hp" => Quantity::new(HP_TO_W, Dimension::POWER),

        "N" => Quantity::new(1.0, Dimension::FORCE),
        "kN" => Quantity::new(1e3, Dimension::FORCE),
        "MN" => Quantity::new(1e6, Dimension::FORCE),
        "lbf" => Quantity::new(LBF_TO_N, Dimension::FORCE),
        "kgf" => Quantity::new(G_STD, Dimension::FORCE),

        "J" => Quantity::new(1.0, Dimension::ENERGY),
        "kJ" => Quantity::new(1e3, Dimension::ENERGY),
        "MJ" => Quantity::new(1e6, Dimension::ENERGY),
        "Wh" => Quantity::new(3600.0, Dimension::ENERGY),
        "kWh" => Quantity::new(3_600_000.0, Dimension::ENERGY),
        "Nm" => Quantity::new(1.0, Dimension::ENERGY),
        "BTU" => Quantity::new(1055.05585262, Dimension::ENERGY),
        "cal" => Quantity::new(4.184, Dimension::ENERGY),
        "eV" => Quantity::new(1.602_176_634e-19, Dimension::ENERGY),

        "Pa" => Quantity::new(1.0, Dimension::PRESSURE),
        "kPa" => Quantity::new(1e3, Dimension::PRESSURE),
        "MPa" => Quantity::new(1e6, Dimension::PRESSURE),
        "GPa" => Quantity::new(1e9, Dimension::PRESSURE),
        "bar" => Quantity::new(1e5, Dimension::PRESSURE),
        "mbar" => Quantity::new(1e2, Dimension::PRESSURE),
        "psi" => Quantity::new(PSI_TO_PA, Dimension::PRESSURE),
        "ksi" => Quantity::new(1e3 * PSI_TO_PA, Dimension::PRESSURE),
        "atm" => Quantity::new(ATM_TO_PA, Dimension::PRESSURE),
        "torr" => Quantity::new(ATM_TO_PA / 760.0, Dimension::PRESSURE),

        "m" => Quantity::new(1.0, Dimension::LENGTH),
        "km" => Quantity::new(1e3, Dimension::LENGTH),
        "cm" => Quantity::new(1e-2, Dimension::LENGTH),
        "mm" => Quantity::new(1e-3, Dimension::LENGTH),
        "um" | "µm" => Quantity::new(1e-6, Dimension::LENGTH),
        "nm" => Quantity::new(1e-9, Dimension::LENGTH),
        "in" => Quantity::new(IN_TO_M, Dimension::LENGTH),
        "ft" => Quantity::new(FT_TO_M, Dimension::LENGTH),
        "nmi" => Quantity::new(NMI_TO_M, Dimension::LENGTH),

        // Volume
        "L" => Quantity::new(1e-3, Dimension::VOLUME),
        "mL" => Quantity::new(1e-6, Dimension::VOLUME),
        "gal" => Quantity::new(GAL_TO_M3, Dimension::VOLUME),

        // Speed
        "mph" => Quantity::new(MILE_TO_M / 3600.0, Dimension::VELOCITY),
        "knot" => Quantity::new(NMI_TO_M / 3600.0, Dimension::VELOCITY),

        "s" => Quantity::new(1.0, Dimension::TIME),
        "ms" => Quantity::new(1e-3, Dimension::TIME),
        "us" | "µs" => Quantity::new(1e-6, Dimension::TIME),
        "ns" => Quantity::new(1e-9, Dimension::TIME),
        "min" => Quantity::new(60.0, Dimension::TIME),
        "h" => Quantity::new(3600.0, Dimension::TIME),
        "day" => Quantity::new(86_400.0, Dimension::TIME),
        "yr" => Quantity::new(365.25 * 86_400.0, Dimension::TIME),

        "kg" => Quantity::new(1.0, Dimension::MASS),
        "g" => Quantity::new(1e-3, Dimension::MASS),
        "mg" => Quantity::new(1e-6, Dimension::MASS),
        "tonne" => Quantity::new(1e3, Dimension::MASS),
        "lb" => Quantity::new(LB_TO_KG, Dimension::MASS),
        "oz" => Quantity::new(LB_TO_KG / 16.0, Dimension::MASS),

        "K" => Quantity::new(1.0, Dimension::TEMPERATURE),

        // Angles & Rotational speed
        "rad" => Quantity::new(1.0, Dimension::ANGLE),
        "deg" => Quantity::new(PI / 180.0, Dimension::ANGLE),
        "rpm" => Quantity::new(
            PI / 30.0,
            Dimension::new([0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 1.0]),
        ),

        // Frequency
        "Hz" => Quantity::new(1.0, Dimension::FREQUENCY),
        "kHz" => Quantity::new(1e3, Dimension::FREQUENCY),
        "MHz" => Quantity::new(1e6, Dimension::FREQUENCY),
        "GHz" => Quantity::new(1e9, Dimension::FREQUENCY),

        // Electrical
        "A" => Quantity::new(1.0, Dimension::CURRENT),
        "mA" => Quantity::new(1e-3, Dimension::CURRENT),
        "uA" | "µA" => Quantity::new(1e-6, Dimension::CURRENT),

        "V" => Quantity::new(1.0, Dimension::VOLTAGE),
        "mV" => Quantity::new(1e-3, Dimension::VOLTAGE),
        "kV" => Quantity::new(1e3, Dimension::VOLTAGE),

        "ohm" | "Ω" => Quantity::new(1.0, Dimension::RESISTANCE),
        "mOhm" | "mΩ" => Quantity::new(1e-3, Dimension::RESISTANCE),
        "kOhm" | "kΩ" => Quantity::new(1e3, Dimension::RESISTANCE),
        "MOhm" | "MΩ" => Quantity::new(1e6, Dimension::RESISTANCE),

        "F" => Quantity::new(1.0, Dimension::CAPACITANCE),
        "mF" => Quantity::new(1e-3, Dimension::CAPACITANCE),
        "uF" | "µF" => Quantity::new(1e-6, Dimension::CAPACITANCE),
        "nF" => Quantity::new(1e-9, Dimension::CAPACITANCE),
        "pF" => Quantity::new(1e-12, Dimension::CAPACITANCE),

        "H" => Quantity::new(1.0, Dimension::INDUCTANCE),
        "mH" => Quantity::new(1e-3, Dimension::INDUCTANCE),
        "uH" | "µH" => Quantity::new(1e-6, Dimension::INDUCTANCE),
        "nH" => Quantity::new(1e-9, Dimension::INDUCTANCE),

        "C" => Quantity::new(1.0, Dimension::CHARGE),
        "Ah" => Quantity::new(3600.0, Dimension::CHARGE),
        "mAh" => Quantity::new(3.6, Dimension::CHARGE),

        // Electromagnetics & Conductance
        "T" => Quantity::new(1.0, Dimension::MAGNETIC_FLUX_DENSITY),
        "Wb" => Quantity::new(1.0, Dimension::MAGNETIC_FLUX),
        "S" => Quantity::new(1.0, Dimension::CONDUCTANCE),

        // Information & Dimensionless ratios
        "bit" => Quantity::scalar(1.0),
        "B" => Quantity::scalar(8.0),
        "kbps" => Quantity::new(1e3, Dimension::FREQUENCY),
        "Mbps" => Quantity::new(1e6, Dimension::FREQUENCY),
        "Gbps" => Quantity::new(1e9, Dimension::FREQUENCY),
        "ppm" => Quantity::scalar(1e-6),

        // Other SI base
        "mol" => Quantity::new(1.0, Dimension::AMOUNT),
        "cd" => Quantity::new(1.0, Dimension::LUMINOUS),

        _ => return None,
    };
    Some(q)
}

/// Core v1 reserved unit symbols that cannot be shadowed by variable names.
pub fn is_core_unit(name: &str) -> bool {
    matches!(
        name,
        "W" | "kW"
            | "N"
            | "J"
            | "Pa"
            | "MPa"
            | "GPa"
            | "Wh"
            | "m"
            | "cm"
            | "mm"
            | "s"
            | "kg"
            | "K"
            | "degC"
            | "degF"
    )
}

/// Units that must be bracketed (`[lb]`, `[nmi]`, `[C]`) in source expressions to avoid
/// colliding with user variable names.
pub fn is_bracket_only_unit(name: &str) -> bool {
    matches!(name, "lb" | "nmi" | "C")
}

pub fn is_known_unit(name: &str) -> bool {
    lookup_unit(name).is_some()
}

/// Exact decimal scaling for `lb` so `220 lb` and `99.7903214 kg` land on the exact same f64.
pub fn scale_unit_value(value: f64, scale: f64) -> f64 {
    if scale != LB_TO_KG || !value.is_finite() || value == 0.0 {
        return value * scale;
    }
    if value.fract() == 0.0 && value.abs() <= (9_007_199_254_740_991.0 / 45_359_237.0) {
        return (value as i64 as f64 * 45_359_237.0) / 1e8;
    }
    // Fall back to string decimal multiplication for fractional pounds
    let s = format!("{value}");
    if let Some(exact) = decimal_mul_lb(&s) {
        return exact;
    }
    value * scale
}

fn decimal_mul_lb(s: &str) -> Option<f64> {
    let neg = s.starts_with('-');
    let body = s.strip_prefix('-').unwrap_or(s);
    let (mantissa, exp) = match body.split_once(['e', 'E']) {
        Some((m, e)) => (m, e.parse::<i32>().ok()?),
        None => (body, 0),
    };
    let (int_part, frac_part) = match mantissa.split_once('.') {
        Some((i, f)) => (i, f),
        None => (mantissa, ""),
    };
    let digits = format!("{int_part}{frac_part}");
    let coeff: u128 = digits.parse().ok()?;
    let prod = coeff.checked_mul(45_359_237)?;
    let total_exp = exp - frac_part.len() as i32 - 8;
    let formatted = format!("{}{}e{}", if neg { "-" } else { "" }, prod, total_exp);
    formatted.parse::<f64>().ok()
}

/// Recover the shortest pound reading that maps back to the exact stored SI value.
pub fn unscale_unit_value(value: f64, scale: f64) -> f64 {
    let raw = value / scale;
    if scale != LB_TO_KG || !raw.is_finite() {
        return raw;
    }
    for digits in 1usize..=16 {
        // Format with `digits` significant digits via scientific notation
        let sci = format!("{:.*e}", digits - 1, raw);
        if let Ok(shown) = sci.parse::<f64>() {
            if scale_unit_value(shown, scale) == value {
                return shown;
            }
        }
    }
    raw
}

/// Parse a standalone compound unit string like `"W/(m^2*K)"`, `"K/W"`, `"N/mm"`, `"1"`, `"m^2"`.
pub fn parse_unit_expression(input: &str) -> Result<Quantity, UnitError> {
    let trimmed = input.trim();
    if trimmed.is_empty() || trimmed == "1" {
        return Ok(Quantity::scalar(1.0));
    }
    if let Some(direct) = lookup_unit(trimmed) {
        return Ok(direct);
    }
    let normalized = expand_unicode_superscripts(
        &trimmed
            .replace(['×', '·'], "*")
            .replace('−', "-"),
    );

    let tokens = tokenize_unit(&normalized)?;
    let mut parser = UnitParser { tokens, pos: 0 };
    let q = parser.parse_product()?;
    if parser.pos != parser.tokens.len() {
        return Err(UnitError::InvalidUnitExpression(input.to_string()));
    }
    Ok(q)
}

fn superscript_char(c: char) -> Option<char> {
    match c {
        '⁻' => Some('-'),
        '⁰' => Some('0'),
        '¹' => Some('1'),
        '²' => Some('2'),
        '³' => Some('3'),
        '⁴' => Some('4'),
        '⁵' => Some('5'),
        '⁶' => Some('6'),
        '⁷' => Some('7'),
        '⁸' => Some('8'),
        '⁹' => Some('9'),
        _ => None,
    }
}

fn expand_unicode_superscripts(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if let Some(first) = superscript_char(c) {
            out.push('^');
            out.push(first);
            while let Some(&next) = chars.peek() {
                if let Some(mapped) = superscript_char(next) {
                    out.push(mapped);
                    chars.next();
                } else {
                    break;
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq)]
enum UnitTok {
    Ident(String),
    Number(f64),
    Star,
    Slash,
    Caret,
    LParen,
    RParen,
}

fn tokenize_unit(s: &str) -> Result<Vec<UnitTok>, UnitError> {
    let mut tokens = Vec::new();
    let mut chars = s.chars().peekable();
    while let Some(&ch) = chars.peek() {
        if ch.is_whitespace() {
            chars.next();
            continue;
        }
        match ch {
            '*' => {
                chars.next();
                tokens.push(UnitTok::Star);
            }
            '/' => {
                chars.next();
                tokens.push(UnitTok::Slash);
            }
            '^' => {
                chars.next();
                tokens.push(UnitTok::Caret);
            }
            '(' => {
                chars.next();
                tokens.push(UnitTok::LParen);
            }
            ')' => {
                chars.next();
                tokens.push(UnitTok::RParen);
            }
            '-' | '+' | '0'..='9' | '.' => {
                let mut num = String::new();
                if ch == '-' || ch == '+' {
                    num.push(ch);
                    chars.next();
                }
                while let Some(&c) = chars.peek() {
                    if c.is_ascii_digit() || c == '.' {
                        num.push(c);
                        chars.next();
                    } else {
                        break;
                    }
                }
                let val = num
                    .parse::<f64>()
                    .map_err(|_| UnitError::InvalidUnitExpression(s.to_string()))?;
                tokens.push(UnitTok::Number(val));
            }
            c if c.is_alphabetic() || c == 'µ' || c == 'μ' || c == 'Ω' || c == '_' => {
                let mut ident = String::new();
                while let Some(&c) = chars.peek() {
                    if c.is_alphanumeric() || c == 'µ' || c == 'μ' || c == 'Ω' || c == '_' {
                        ident.push(if c == 'μ' { 'µ' } else { c });
                        chars.next();
                    } else {
                        break;
                    }
                }
                tokens.push(UnitTok::Ident(ident));
            }
            _ => return Err(UnitError::InvalidUnitExpression(s.to_string())),
        }
    }
    Ok(tokens)
}

struct UnitParser {
    tokens: Vec<UnitTok>,
    pos: usize,
}

impl UnitParser {
    fn peek(&self) -> Option<&UnitTok> {
        self.tokens.get(self.pos)
    }

    fn parse_product(&mut self) -> Result<Quantity, UnitError> {
        let mut left = self.parse_power()?;
        while let Some(tok) = self.peek() {
            match tok {
                UnitTok::Star => {
                    self.pos += 1;
                    let right = self.parse_power()?;
                    left = left.checked_mul(right)?;
                }
                UnitTok::Slash => {
                    self.pos += 1;
                    let right = self.parse_power()?;
                    left = left.checked_div(right)?;
                }
                UnitTok::Ident(_) | UnitTok::LParen => {
                    let right = self.parse_power()?;
                    left = left.checked_mul(right)?;
                }
                _ => break,
            }
        }
        Ok(left)
    }

    fn parse_power(&mut self) -> Result<Quantity, UnitError> {
        let base = self.parse_primary()?;
        if matches!(self.peek(), Some(UnitTok::Caret)) {
            self.pos += 1;
            let exp = match self.peek().cloned() {
                Some(UnitTok::Number(n)) => {
                    self.pos += 1;
                    n
                }
                Some(UnitTok::LParen) => {
                    self.pos += 1;
                    let n = match self.peek().cloned() {
                        Some(UnitTok::Number(n)) => {
                            self.pos += 1;
                            n
                        }
                        _ => return Err(UnitError::InvalidExponent),
                    };
                    if !matches!(self.peek(), Some(UnitTok::RParen)) {
                        return Err(UnitError::InvalidUnitExpression(
                            "Missing closing parenthesis".to_string(),
                        ));
                    }
                    self.pos += 1;
                    n
                }
                _ => return Err(UnitError::InvalidExponent),
            };
            return base.checked_pow(Quantity::scalar(exp));
        }
        Ok(base)
    }

    fn parse_primary(&mut self) -> Result<Quantity, UnitError> {
        match self.peek().cloned() {
            Some(UnitTok::LParen) => {
                self.pos += 1;
                let inner = self.parse_product()?;
                if !matches!(self.peek(), Some(UnitTok::RParen)) {
                    return Err(UnitError::InvalidUnitExpression(
                        "Missing closing parenthesis".to_string(),
                    ));
                }
                self.pos += 1;
                Ok(inner)
            }
            Some(UnitTok::Ident(name)) => {
                self.pos += 1;
                lookup_unit(&name).ok_or(UnitError::UnsupportedUnit(name))
            }
            Some(UnitTok::Number(1.0)) => {
                self.pos += 1;
                Ok(Quantity::scalar(1.0))
            }
            _ => Err(UnitError::InvalidUnitExpression(
                "Expected unit symbol".to_string(),
            )),
        }
    }
}
