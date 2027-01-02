//! Canonical, edit-resilient `GateKey` extraction for inequality gates on `ModelLayer` tabs.
//!
//! Keys are based on `(lhs_symbol, normalized_ascii_op)` with `#2`, `#3`, ... disambiguation
//! for repeated `(lhs, op)` pairs in the same tab (e.g. `"T_j<="`, `"mass<=#2"`).
//! This survives line insertions/deletions, bound edits (`125 °C -> 140 °C`), unit rewrites,
//! and `<=` ↔ `≤` glyph changes without requiring `manifold-math` in `manifold-graph`.

use std::collections::{BTreeMap, HashMap};

/// Strip trailing `#` or `//` inline comments while respecting double-quoted strings.
pub fn strip_inline_comment(line: &str) -> &str {
    let bytes = line.as_bytes();
    let mut in_str = false;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' {
            in_str = !in_str;
            i += 1;
            continue;
        }
        if !in_str {
            if b == b'#' {
                return &line[..i];
            }
            if b == b'/' && i + 1 < bytes.len() && bytes[i + 1] == b'/' {
                return &line[..i];
            }
        }
        i += 1;
    }
    line
}

fn is_ident_start(c: char) -> bool {
    c.is_ascii_alphabetic() || c == '_'
}

fn is_ident_cont(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// Parse the leading `(lhs_symbol, normalized_op, rhs_trimmed)` of an inequality gate line.
/// Returns `None` for comments, blanks, assignments (`=`, `:=`), `fn ...`, or non-gate lines.
pub fn parse_gate_header(line: &str) -> Option<(String, &'static str, &str)> {
    let clean = strip_inline_comment(line).trim();
    if clean.is_empty() || clean.starts_with("fn ") || clean.starts_with("fn\t") {
        return None;
    }

    let mut chars = clean.char_indices().peekable();
    let (_, first) = *chars.peek()?;
    if !is_ident_start(first) {
        return None;
    }
    let mut lhs_end = 0;
    for (idx, c) in chars {
        if is_ident_cont(c) {
            lhs_end = idx + c.len_utf8();
        } else {
            break;
        }
    }
    let lhs = &clean[..lhs_end];
    if lhs.is_empty() {
        return None;
    }
    let rest = clean[lhs_end..].trim_start();
    let (op, after_op) = if let Some(r) = rest.strip_prefix("<=") {
        ("<=", r)
    } else if let Some(r) = rest.strip_prefix(">=") {
        (">=", r)
    } else if let Some(r) = rest.strip_prefix('≤') {
        ("<=", r)
    } else if let Some(r) = rest.strip_prefix('≥') {
        (">=", r)
    } else if let Some(r) = rest.strip_prefix('<') {
        ("<", r)
    } else {
        let r = rest.strip_prefix('>')?;
        (">", r)
    };

    let rhs = after_op.trim();
    if rhs.is_empty() {
        return None;
    }
    Some((lhs.to_string(), op, rhs))
}

/// Normalize RHS text for fuzzy migration matching in `PatchTabLines`.
pub fn normalize_rhs(rhs: &str) -> String {
    rhs.chars().filter(|c| !c.is_whitespace()).collect()
}

/// Compute deterministic `line_index -> GateKey` mapping for all gate lines in a tab.
pub fn compute_tab_gate_keys(lines: &[String]) -> BTreeMap<u32, String> {
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut out = BTreeMap::new();
    for (idx, line) in lines.iter().enumerate() {
        if let Some((lhs, op, _)) = parse_gate_header(line) {
            let base = format!("{lhs}{op}");
            let count = seen.entry(base.clone()).or_insert(0);
            *count += 1;
            let key = if *count == 1 {
                base
            } else {
                format!("{base}#{}", *count)
            };
            out.insert(idx as u32, key);
        }
    }
    out
}

/// If `key` belongs to `old_sym` (e.g. `"old_sym<="` or `"old_sym<=#2"`), return the renamed key.
pub fn rename_gate_key_symbol(key: &str, old_sym: &str, new_sym: &str) -> Option<String> {
    let rest = key.strip_prefix(old_sym)?;
    if rest.starts_with('<') || rest.starts_with('>') {
        Some(format!("{new_sym}{rest}"))
    } else {
        None
    }
}

/// Extract the LHS symbol name from a canonical `GateKey` (e.g. `"T_j<="` -> `"T_j"`).
pub fn gate_key_symbol(key: &str) -> &str {
    key.find(['<', '>']).map(|i| &key[..i]).unwrap_or(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ascii_and_unicode_gates_and_ignores_assignments() {
        assert_eq!(
            parse_gate_header("T_j <= 125 degC # datasheet"),
            Some(("T_j".to_string(), "<=", "125 degC"))
        );
        assert_eq!(
            parse_gate_header("T_j ≤ 125 degC"),
            Some(("T_j".to_string(), "<=", "125 degC"))
        );
        assert_eq!(
            parse_gate_header("V_bus >= 96 V // nominal floor"),
            Some(("V_bus".to_string(), ">=", "96 V"))
        );
        assert_eq!(
            parse_gate_header("mass <= lookup(bom, \"A\", \"limit\")"),
            Some(("mass".to_string(), "<=", "lookup(bom, \"A\", \"limit\")"))
        );
        assert_eq!(parse_gate_header("P = 10 kW"), None);
        assert_eq!(parse_gate_header("fn area(r) = pi * r^2"), None);
        assert_eq!(parse_gate_header("# T_j <= 125 degC"), None);
    }

    #[test]
    fn computes_stable_disambiguated_keys() {
        let lines = vec![
            "# header".to_string(),
            "mass = 8 kg".to_string(),
            "mass <= 10 kg".to_string(),
            "mass <= 8.5 kg".to_string(),
            "T_j >= -40 degC".to_string(),
            "T_j <= 125 degC".to_string(),
        ];
        let keys = compute_tab_gate_keys(&lines);
        assert_eq!(keys.get(&2).map(String::as_str), Some("mass<="));
        assert_eq!(keys.get(&3).map(String::as_str), Some("mass<=#2"));
        assert_eq!(keys.get(&4).map(String::as_str), Some("T_j>="));
        assert_eq!(keys.get(&5).map(String::as_str), Some("T_j<="));
    }

    #[test]
    fn renames_symbol_prefix_without_partial_collision() {
        assert_eq!(
            rename_gate_key_symbol("T_j<=#2", "T_j", "T_junction"),
            Some("T_junction<=#2".to_string())
        );
        assert_eq!(rename_gate_key_symbol("T_j_max<=", "T_j", "T_junction"), None);
    }
}
