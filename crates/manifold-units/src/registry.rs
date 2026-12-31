//! Engineering unit table and compound unit expression parser.

use std::f64::consts::PI;

use crate::{Dimension, Quantity, UnitError};

const LB_TO_KG: f64 = 0.45359237;
const IN_TO_M: f64 = 0.0254;
const MIL_TO_M: f64 = IN_TO_M * 1e-3;
const FT_TO_M: f64 = 0.3048;
const NMI_TO_M: f64 = 1852.0;
const MILE_TO_M: f64 = 1609.344;
const G_STD: f64 = 9.80665;
const LBF_TO_N: f64 = LB_TO_KG * G_STD;
const PSI_TO_PA: f64 = LBF_TO_N / (IN_TO_M * IN_TO_M);
const GAL_TO_M3: f64 = 231.0 * IN_TO_M * IN_TO_M * IN_TO_M;
const CFM_TO_M3_S: f64 = (FT_TO_M * FT_TO_M * FT_TO_M) / 60.0;
const GPM_TO_M3_S: f64 = GAL_TO_M3 / 60.0;
const LPM_TO_M3_S: f64 = 1e-3 / 60.0;
const HP_TO_W: f64 = 550.0 * FT_TO_M * LBF_TO_N;
const ATM_TO_PA: f64 = 101_325.0;
const INH2O_TO_PA: f64 = 1000.0 * G_STD * IN_TO_M;
const MMHG_TO_PA: f64 = 13_595.1 * G_STD * 1e-3;
const EV_TO_J: f64 = 1.602_176_634e-19;
const ANGSTROM_TO_M: f64 = 1e-10;

fn normalize_unit_char(c: char) -> char {
    match c {
        'μ' => 'µ',
        '\u{2126}' => 'Ω',
        '\u{212B}' => 'Å',
        other => other,
    }
}

fn is_unit_ident_start(c: char) -> bool {
    c.is_alphabetic() || matches!(c, 'µ' | 'μ' | 'Ω' | '\u{2126}' | 'Å' | '\u{212B}' | '_')
}

fn is_unit_ident_continue(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, 'µ' | 'μ' | 'Ω' | '\u{2126}' | 'Å' | '\u{212B}' | '_')
}

fn scale_pow10(coeff: f64, exp: i32) -> f64 {
    if exp == 0 {
        coeff
    } else if exp > 0 {
        coeff * 10f64.powi(exp)
    } else {
        coeff / 10f64.powi(-exp)
    }
}

/// Look up a single named unit (excluding affine `degC`/`degF`).
///
/// Supports exact unit names as well as systematic SI prefix decomposition
/// (`a, f, p, n, u, µ, μ, m, c, d, da, h, k, M, G, T, P, E`) across all SI
/// base, derived, and metric-accepted roots.
pub fn lookup_unit(name: &str) -> Option<Quantity> {
    if name.is_ascii()
        || !name
            .chars()
            .any(|c| matches!(c, 'μ' | '\u{2126}' | '\u{212B}'))
    {
        lookup_unit_normalized(name)
    } else {
        let normalized: String = name.chars().map(normalize_unit_char).collect();
        lookup_unit_normalized(&normalized)
    }
}

fn lookup_unit_normalized(name: &str) -> Option<Quantity> {
    if let Some(q) = lookup_exact_unit(name) {
        return Some(q);
    }
    lookup_prefixed_si_unit(name)
}

fn lookup_exact_unit(name: &str) -> Option<Quantity> {
    let q = match name {
        // Power
        "W" => Quantity::new(1.0, Dimension::POWER),
        "hp" => Quantity::new(HP_TO_W, Dimension::POWER),
        "VA" | "VAR" => Quantity::new(1.0, Dimension::POWER),

        // Force
        "N" => Quantity::new(1.0, Dimension::FORCE),
        "lbf" => Quantity::new(LBF_TO_N, Dimension::FORCE),
        "kgf" => Quantity::new(G_STD, Dimension::FORCE),

        // Energy & Torque
        "J" => Quantity::new(1.0, Dimension::ENERGY),
        "Wh" => Quantity::new(3600.0, Dimension::ENERGY),
        "Nm" => Quantity::new(1.0, Dimension::ENERGY),
        "BTU" => Quantity::new(1055.05585262, Dimension::ENERGY),
        "cal" => Quantity::new(4.184, Dimension::ENERGY),
        "eV" => Quantity::new(EV_TO_J, Dimension::ENERGY),

        // Pressure
        "Pa" => Quantity::new(1.0, Dimension::PRESSURE),
        "bar" => Quantity::new(1e5, Dimension::PRESSURE),
        "psi" | "psig" | "psia" => Quantity::new(PSI_TO_PA, Dimension::PRESSURE),
        "ksi" => Quantity::new(1e3 * PSI_TO_PA, Dimension::PRESSURE),
        "atm" => Quantity::new(ATM_TO_PA, Dimension::PRESSURE),
        "torr" => Quantity::new(ATM_TO_PA / 760.0, Dimension::PRESSURE),
        "inH2O" => Quantity::new(INH2O_TO_PA, Dimension::PRESSURE),
        "mmHg" => Quantity::new(MMHG_TO_PA, Dimension::PRESSURE),

        // Length
        "m" => Quantity::new(1.0, Dimension::LENGTH),
        "in" => Quantity::new(IN_TO_M, Dimension::LENGTH),
        "ft" => Quantity::new(FT_TO_M, Dimension::LENGTH),
        "mi" => Quantity::new(MILE_TO_M, Dimension::LENGTH),
        "nmi" => Quantity::new(NMI_TO_M, Dimension::LENGTH),
        "mil" | "thou" => Quantity::new(MIL_TO_M, Dimension::LENGTH),
        "Å" => Quantity::new(ANGSTROM_TO_M, Dimension::LENGTH),

        // Volume & Volumetric Flow
        "L" => Quantity::new(1e-3, Dimension::VOLUME),
        "gal" => Quantity::new(GAL_TO_M3, Dimension::VOLUME),
        "cfm" => Quantity::new(CFM_TO_M3_S, Dimension::VOLUME_FLOW),
        "gpm" => Quantity::new(GPM_TO_M3_S, Dimension::VOLUME_FLOW),
        "LPM" | "lpm" => Quantity::new(LPM_TO_M3_S, Dimension::VOLUME_FLOW),

        // Speed
        "mph" => Quantity::new(MILE_TO_M / 3600.0, Dimension::VELOCITY),
        "knot" | "kt" => Quantity::new(NMI_TO_M / 3600.0, Dimension::VELOCITY),

        // Time
        "s" => Quantity::new(1.0, Dimension::TIME),
        "min" => Quantity::new(60.0, Dimension::TIME),
        "h" => Quantity::new(3600.0, Dimension::TIME),
        "day" => Quantity::new(86_400.0, Dimension::TIME),
        "yr" => Quantity::new(365.25 * 86_400.0, Dimension::TIME),

        // Mass
        "kg" => Quantity::new(1.0, Dimension::MASS),
        "g" => Quantity::new(1e-3, Dimension::MASS),
        "tonne" | "t" => Quantity::new(1e3, Dimension::MASS),
        "lb" => Quantity::new(LB_TO_KG, Dimension::MASS),
        "oz" => Quantity::new(LB_TO_KG / 16.0, Dimension::MASS),

        // Temperature
        "K" => Quantity::new(1.0, Dimension::TEMPERATURE),

        // Coherent SI Angles & Rotational Speed
        "rad" | "sr" => Quantity::scalar(1.0),
        "deg" => Quantity::scalar(PI / 180.0),
        "rpm" => Quantity::new(PI / 30.0, Dimension::FREQUENCY),

        // Frequency
        "Hz" => Quantity::new(1.0, Dimension::FREQUENCY),

        // Electrical & Electromagnetics
        "A" => Quantity::new(1.0, Dimension::CURRENT),
        "V" => Quantity::new(1.0, Dimension::VOLTAGE),
        "ohm" | "Ohm" | "Ω" => Quantity::new(1.0, Dimension::RESISTANCE),
        "F" => Quantity::new(1.0, Dimension::CAPACITANCE),
        "H" => Quantity::new(1.0, Dimension::INDUCTANCE),
        "C" => Quantity::new(1.0, Dimension::CHARGE),
        "Ah" => Quantity::new(3600.0, Dimension::CHARGE),
        "T" => Quantity::new(1.0, Dimension::MAGNETIC_FLUX_DENSITY),
        "Wb" => Quantity::new(1.0, Dimension::MAGNETIC_FLUX),
        "S" => Quantity::new(1.0, Dimension::CONDUCTANCE),

        // Photometry & Other SI Base
        "mol" => Quantity::new(1.0, Dimension::AMOUNT),
        "cd" | "lm" => Quantity::new(1.0, Dimension::LUMINOUS),
        "lx" => Quantity::new(1.0, Dimension::ILLUMINANCE),

        // Information, RF/Logarithmic & Dimensionless Ratios
        "bit" => Quantity::scalar(1.0),
        "B" => Quantity::scalar(8.0),
        "kB" | "KB" => Quantity::scalar(8.0 * 1e3),
        "MB" => Quantity::scalar(8.0 * 1e6),
        "GB" => Quantity::scalar(8.0 * 1e9),
        "TB" => Quantity::scalar(8.0 * 1e12),
        "PB" => Quantity::scalar(8.0 * 1e15),
        "KiB" => Quantity::scalar(8.0 * 1024.0),
        "MiB" => Quantity::scalar(8.0 * 1_048_576.0),
        "GiB" => Quantity::scalar(8.0 * 1_073_741_824.0),
        "TiB" => Quantity::scalar(8.0 * 1_099_511_627_776.0),
        "bps" => Quantity::new(1.0, Dimension::FREQUENCY),
        "kbps" => Quantity::new(1e3, Dimension::FREQUENCY),
        "Mbps" => Quantity::new(1e6, Dimension::FREQUENCY),
        "Gbps" => Quantity::new(1e9, Dimension::FREQUENCY),
        "Tbps" => Quantity::new(1e12, Dimension::FREQUENCY),
        "ppm" => Quantity::scalar(1e-6),
        "ppb" => Quantity::scalar(1e-9),
        "dB" | "dBm" | "dBW" | "dBi" => Quantity::scalar(1.0),
        "ea" | "USD" => Quantity::scalar(1.0),

        _ => return None,
    };
    Some(q)
}

fn lookup_si_prefixable_root(root: &str) -> Option<(f64, i32, Dimension)> {
    let entry = match root {
        // SI base (mass prefixes apply to `g`, never `kg`)
        "m" => (1.0, 0, Dimension::LENGTH),
        "g" => (1.0, -3, Dimension::MASS),
        "s" => (1.0, 0, Dimension::TIME),
        "K" => (1.0, 0, Dimension::TEMPERATURE),
        "A" => (1.0, 0, Dimension::CURRENT),
        "mol" => (1.0, 0, Dimension::AMOUNT),
        "cd" => (1.0, 0, Dimension::LUMINOUS),

        // Coherent SI derived
        "rad" | "sr" => (1.0, 0, Dimension::SCALAR),
        "Hz" => (1.0, 0, Dimension::FREQUENCY),
        "N" => (1.0, 0, Dimension::FORCE),
        "Pa" => (1.0, 0, Dimension::PRESSURE),
        "J" => (1.0, 0, Dimension::ENERGY),
        "W" => (1.0, 0, Dimension::POWER),
        "C" => (1.0, 0, Dimension::CHARGE),
        "V" => (1.0, 0, Dimension::VOLTAGE),
        "F" => (1.0, 0, Dimension::CAPACITANCE),
        "ohm" | "Ohm" | "Ω" => (1.0, 0, Dimension::RESISTANCE),
        "S" => (1.0, 0, Dimension::CONDUCTANCE),
        "Wb" => (1.0, 0, Dimension::MAGNETIC_FLUX),
        "T" => (1.0, 0, Dimension::MAGNETIC_FLUX_DENSITY),
        "H" => (1.0, 0, Dimension::INDUCTANCE),
        "lm" => (1.0, 0, Dimension::LUMINOUS),
        "lx" => (1.0, 0, Dimension::ILLUMINANCE),

        // SI-accepted / metric hardware roots
        "L" => (1.0, -3, Dimension::VOLUME),
        "Wh" => (3600.0, 0, Dimension::ENERGY),
        "Ah" => (3600.0, 0, Dimension::CHARGE),
        "Nm" => (1.0, 0, Dimension::ENERGY),
        "eV" => (EV_TO_J, 0, Dimension::ENERGY),
        "bar" => (1.0, 5, Dimension::PRESSURE),
        "VA" | "VAR" => (1.0, 0, Dimension::POWER),
        "cal" => (4.184, 0, Dimension::ENERGY),

        _ => return None,
    };
    Some(entry)
}

fn lookup_prefixed_si_unit(name: &str) -> Option<Quantity> {
    if let Some(rest) = name.strip_prefix("da") {
        if !rest.is_empty() {
            if let Some((coeff, base_exp, dim)) = lookup_si_prefixable_root(rest) {
                return Some(Quantity::new(scale_pow10(coeff, 1 + base_exp), dim));
            }
        }
    }

    let first = name.chars().next()?;
    let prefix_exp = match first {
        'a' => -18,
        'f' => -15,
        'p' => -12,
        'n' => -9,
        'u' | 'µ' | 'μ' => -6,
        'm' => -3,
        'c' => -2,
        'd' => -1,
        'h' => 2,
        'k' => 3,
        'M' => 6,
        'G' => 9,
        'T' => 12,
        'P' => 15,
        'E' => 18,
        _ => return None,
    };
    let rest = &name[first.len_utf8()..];
    if rest.is_empty() {
        return None;
    }
    let (coeff, base_exp, dim) = lookup_si_prefixable_root(rest)?;
    Some(Quantity::new(scale_pow10(coeff, prefix_exp + base_exp), dim))
}

const COMMON_UNITS: &[&str] = &[
    // Power
    "W", "mW", "uW", "kW", "MW", "GW", "hp", "VA", "kVA", "VAR",
    // Force
    "N", "mN", "kN", "MN", "lbf", "kgf",
    // Energy & Torque
    "J", "mJ", "uJ", "kJ", "MJ", "GJ", "Wh", "mWh", "kWh", "MWh", "Nm", "mNm", "cNm", "kNm",
    "BTU", "cal", "kcal", "eV", "keV", "MeV", "GeV",
    // Pressure
    "Pa", "mPa", "hPa", "kPa", "MPa", "GPa", "bar", "mbar", "psi", "ksi", "psig", "psia", "atm",
    "torr", "mmHg", "inH2O",
    // Length
    "m", "km", "cm", "mm", "um", "nm", "pm", "Å", "in", "ft", "mi", "nmi", "mil", "thou",
    // Volume & Flow
    "L", "mL", "uL", "gal", "cfm", "gpm", "LPM",
    // Speed
    "m/s", "mph", "knot",
    // Time
    "s", "ms", "us", "ns", "ps", "ks", "min", "h", "day", "yr",
    // Mass
    "kg", "g", "mg", "ug", "Mg", "tonne", "lb", "oz",
    // Temperature
    "K", "mK", "degC", "degF", "°C", "°F",
    // Angle & Rotation
    "rad", "mrad", "deg", "sr", "rpm", "rad/s",
    // Frequency
    "Hz", "kHz", "MHz", "GHz", "THz",
    // Electrical & Electromagnetics
    "A", "mA", "uA", "nA", "pA", "kA", "V", "mV", "uV", "nV", "kV", "ohm", "Ohm", "mOhm", "uOhm",
    "kOhm", "MOhm", "GOhm", "F", "mF", "uF", "nF", "pF", "H", "mH", "uH", "nH", "C", "mC", "uC",
    "nC", "pC", "Ah", "mAh", "T", "mT", "uT", "Wb", "mWb", "S", "mS", "uS",
    // Photometry & Chemistry
    "lm", "lx", "cd", "mol", "mmol",
    // Information, RF & BOM
    "bit", "B", "KB", "MB", "GB", "TB", "bps", "kbps", "Mbps", "Gbps", "ppm", "dB", "dBm", "dBW",
    "dBi", "ea", "USD",
    // Common Thermal / Mechanical Compounds
    "K/W", "W/K", "W/(m*K)", "W/(m^2*K)", "N/mm", "kg/m^3",
];

/// Return a curated list of common engineering units for autocomplete consumers.
pub fn list_common_units() -> &'static [&'static str] {
    COMMON_UNITS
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

/// Curated, ordered candidate table of common engineering units (simple and compound)
/// used for purely dimensional compatibility lookup.
const COMPATIBLE_UNIT_CANDIDATES: &[&str] = &[
    // Power
    "mW", "W", "kW", "MW", "hp", "BTU/h",
    // Torque & Energy
    "mNm", "Nm", "kNm", "lbf*ft", "lbf*in", "mJ", "J", "kJ", "MJ", "Wh", "kWh", "MWh", "BTU",
    "cal", "kcal",
    // Force
    "mN", "N", "kN", "MN", "lbf", "kgf",
    // Length
    "µm", "mm", "cm", "m", "km", "mil", "in", "ft", "mi",
    // Area
    "mm^2", "cm^2", "m^2", "in^2", "ft^2",
    // Volume
    "mL", "L", "m^3", "gal",
    // Volumetric Flow
    "L/min", "L/h", "m^3/s", "cfm", "gpm",
    // Mass
    "mg", "g", "kg", "t", "oz", "lb",
    // Density
    "kg/m^3", "g/cm^3",
    // Pressure
    "Pa", "kPa", "MPa", "GPa", "bar", "mbar", "psi", "ksi", "atm", "mmHg", "inH2O",
    // Time
    "ns", "µs", "ms", "s", "min", "h", "day",
    // Speed / Velocity
    "mm/s", "m/s", "km/h", "mph", "ft/s", "kt",
    // Acceleration
    "m/s^2", "ft/s^2",
    // Angular Speed & Frequency
    "rpm", "rad/s", "Hz", "kHz", "MHz", "GHz",
    // Thermal
    "K/W", "degC/W", "K/mW", "W/K", "mW/K", "W/(m*K)", "W/(m^2*K)", "W/m^2", "kW/m^2", "W/cm^2",
    // Stiffness & Specific Quantities
    "N/m", "N/mm", "lbf/in", "J/kg", "kJ/kg", "Wh/kg", "W/kg", "kW/kg", "Nm/A", "mNm/A",
    "V/(rad/s)",
    // Electrical & Electromagnetics
    "µA", "mA", "A", "kA",
    "mV", "V", "kV",
    "mOhm", "ohm", "kOhm", "MOhm",
    "µS", "mS", "S",
    "pF", "nF", "µF", "mF", "F",
    "nH", "µH", "mH", "H",
    "mC", "C", "mAh", "Ah",
    "µT", "mT", "T",
    "mWb", "Wb",
];

/// Return an ordered list of common engineering units that are dimensionally compatible
/// with `q`. Purely dimensional lookup with zero domain hardcoding.
pub fn compatible_units_for_quantity(q: Quantity) -> Vec<&'static str> {
    if q.dimension.is_dimensionless() {
        return Vec::new();
    }
    if q.dimension.same(Dimension::TEMPERATURE) {
        return if q.absolute {
            vec!["degC", "degF", "K"]
        } else {
            vec!["K"]
        };
    }
    COMPATIBLE_UNIT_CANDIDATES
        .iter()
        .copied()
        .filter(|&candidate| {
            parse_unit_expression(candidate)
                .map(|u| u.dimension.same(q.dimension))
                .unwrap_or(false)
        })
        .collect()
}

/// Units that must be bracketed (`[lb]`, `[nmi]`, `[C]`, `[t]`) in source expressions to avoid
/// colliding with user variable names.
pub fn is_bracket_only_unit(name: &str) -> bool {
    matches!(name, "lb" | "nmi" | "C" | "t")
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
            .replace("°C", "degC")
            .replace("°F", "degF")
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
            c if is_unit_ident_start(c) => {
                let mut ident = String::new();
                while let Some(&c) = chars.peek() {
                    if is_unit_ident_continue(c) {
                        ident.push(normalize_unit_char(c));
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
                if self.tokens.len() > 1 {
                    if name == "degC" {
                        return Ok(Quantity::new(1.0, Dimension::TEMPERATURE));
                    }
                    if name == "degF" {
                        return Ok(Quantity::new(5.0 / 9.0, Dimension::TEMPERATURE));
                    }
                }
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
