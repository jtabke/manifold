//! WebAssembly bridge (`wasm-bindgen`) for running the Manifold v2 `Card + Link + Case` engine.

mod export;

use std::collections::{BTreeMap, BTreeSet};

use manifold_eval::{
    evaluate_active, evaluate_compare_matrix, evaluate_document_with_plugins,
    evaluate_sequence_step, evaluate_with_overrides, pareto_explore_configured, prepare_edit,
    sensitivity, solve_for, sweep_with_scale, PluginResultStore,
};
use manifold_graph::GraphEngine;
use manifold_protocol::{
    CardStatus, Case, CaseId, CaseKind, CaseStatus, CommandBatch, DispatchResponse,
    FeasibleMap2DResult, FeasibleMap3DResult, GoalSeekResult, PluginEvalResponse, Rect, SweepResult, SymbolEval, Tab,
    Value,
};
use manifold_spatial::{route_all_links, SpatialIndex};
use manifold_units::{
    compatible_units_for_quantity, display, display_in_unit, is_known_unit, list_common_units,
    parse_unit_expression, reading_unit, Dimension, Quantity,
};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TransientOverride {
    card_id: String,
    symbol: String,
    value: f64,
    unit: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct CaseOverlayPreview {
    summary: Option<String>,
    overrides: BTreeMap<String, String>,
    tab_selections: BTreeMap<String, String>,
    muted_cards: Vec<String>,
    muted_gates: BTreeMap<String, Vec<String>>,
    active_counts: BTreeMap<String, f64>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct FeasibleMap2DOptions {
    x_card_id: Option<String>,
    x_symbol: Option<String>,
    x_min: Option<f64>,
    x_max: Option<f64>,
    x_unit: Option<String>,
    y_card_id: Option<String>,
    y_symbol: Option<String>,
    y_min: Option<f64>,
    y_max: Option<f64>,
    y_unit: Option<String>,
    resolution: Option<usize>,
    case_ids: Option<Vec<CaseId>>,
    muted_gates: BTreeMap<String, Vec<String>>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct AuditConstraintsOptions {
    relax_pct: Option<f64>,
    case_ids: Option<Vec<CaseId>>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct FeasibleMap3DOptions {
    x_card_id: Option<String>,
    x_symbol: Option<String>,
    x_min: Option<f64>,
    x_max: Option<f64>,
    x_unit: Option<String>,
    y_card_id: Option<String>,
    y_symbol: Option<String>,
    y_min: Option<f64>,
    y_max: Option<f64>,
    y_unit: Option<String>,
    z_card_id: Option<String>,
    z_symbol: Option<String>,
    z_min: Option<f64>,
    z_max: Option<f64>,
    z_unit: Option<String>,
    resolution: Option<usize>,
    case_ids: Option<Vec<CaseId>>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct BackSolveOptions {
    gate_card_id: Option<String>,
    gate_line_index: Option<u32>,
    target_margin_pct: Option<f64>,
    max_delta_pct: Option<f64>,
    case_ids: Option<Vec<CaseId>>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct VarianceTornadoOptions {
    gate_card_id: Option<String>,
    gate_line_index: Option<u32>,
    case_ids: Option<Vec<CaseId>>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum CalibrateKnobSpec {
    Pair(String, String),
    Obj {
        #[serde(rename = "cardId")]
        card_id: String,
        symbol: String,
    },
    Dotted(String),
}

impl CalibrateKnobSpec {
    fn into_pair(self) -> Option<(String, String)> {
        match self {
            Self::Pair(c, s) => Some((c, s)),
            Self::Obj { card_id, symbol } => Some((card_id, symbol)),
            Self::Dotted(raw) => raw
                .split_once('.')
                .map(|(c, s)| (c.to_string(), s.to_string())),
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct CalibrateOptions {
    targets: Vec<manifold_protocol::CalibrateTarget>,
    knobs: Option<Vec<CalibrateKnobSpec>>,
    max_delta_pct: Option<f64>,
    case_ids: Option<Vec<CaseId>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct PortCandidate {
    card_id: String,
    symbol: String,
    unit: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct PortCompatibility {
    source_unit: String,
    compatible: Vec<PortCandidate>,
    incompatible: Vec<PortCandidate>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct WasmGoalSeekResult {
    #[serde(flatten)]
    base: GoalSeekResult,
    #[serde(skip_serializing_if = "Option::is_none")]
    solution_unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    solution_in_unit: Option<f64>,
    solution_display: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ConvertedQuantity {
    value: f64,
    si_value: f64,
    unit: String,
    formatted: String,
    auto_formatted: String,
    absolute: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct CompatibleUnitOption {
    unit: String,
    value: f64,
    formatted: String,
}

fn compatible_units_for_value_data(
    si_value: f64,
    unit: &str,
    absolute: bool,
) -> Vec<CompatibleUnitOption> {
    if !si_value.is_finite() {
        return Vec::new();
    }
    let trimmed = unit.trim();
    if trimmed.is_empty() || trimmed == "1" {
        return Vec::new();
    }
    let q = if matches!(trimmed, "°C" | "degC" | "°F" | "degF") {
        Quantity {
            value: si_value,
            dimension: Dimension::TEMPERATURE,
            absolute: true,
        }
    } else {
        let Ok(parsed) = parse_unit_expression(trimmed) else {
            return Vec::new();
        };
        Quantity {
            value: si_value,
            dimension: parsed.dimension,
            absolute: absolute && parsed.dimension.same(Dimension::TEMPERATURE),
        }
    };
    compatible_units_for_quantity(q)
        .into_iter()
        .filter_map(|u| {
            let val = q.to_unit(u).ok()?;
            let formatted = display_in_unit(q, u, None).ok()?;
            Some(CompatibleUnitOption {
                unit: u.to_string(),
                value: if val == 0.0 { 0.0 } else { val },
                formatted,
            })
        })
        .collect()
}

fn convert_bound_for_symbol(
    raw: f64,
    unit: Option<&str>,
    base: Option<(Dimension, bool)>,
) -> Result<f64, String> {
    if !raw.is_finite() {
        return Err("Bound must be a finite number.".to_string());
    }
    let Some(u) = unit.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(raw);
    };
    let q = Quantity::from_unit(raw, u).map_err(|e| e.to_string())?;
    if let Some((base_dim, base_abs)) = base {
        if !q.dimension.same(base_dim) {
            return Err(format!(
                "Unit '{u}' is dimensionally incompatible with symbol unit (expected {}, got {}).",
                base_dim.canonical_unit(),
                q.dimension.canonical_unit()
            ));
        }
        if q.absolute && !base_abs {
            return Err(format!(
                "Absolute temperature unit '{u}' cannot be used for a relative temperature quantity."
            ));
        }
        if base_abs {
            let c = q.value - 273.15;
            return Ok(if c.abs() <= 1e-12 { 0.0 } else { c });
        }
        return Ok(q.value);
    }
    Ok(if q.absolute {
        let c = q.value - 273.15;
        if c.abs() <= 1e-12 { 0.0 } else { c }
    } else {
        q.value
    })
}

fn eval_reading_to_quantity(reading: f64, dim: Dimension, absolute: bool) -> Quantity {
    Quantity {
        value: if absolute { reading + 273.15 } else { reading },
        dimension: dim,
        absolute,
    }
}

fn format_quantity_in_unit(q: Quantity, unit: &str) -> Result<String, String> {
    let trimmed = unit.trim();
    if trimmed.is_empty() {
        return Ok(display(q, None));
    }
    if trimmed == "1" {
        let _ = q.to_unit("1").map_err(|e| e.to_string())?;
        return Ok(display(q, None));
    }
    display_in_unit(q, trimmed, None).map_err(|e| e.to_string())
}

fn convert_quantity_data(
    value: f64,
    from_unit: &str,
    to_unit: &str,
    absolute: bool,
) -> Result<ConvertedQuantity, String> {
    if !value.is_finite() {
        return Err("Quantity value must be finite.".to_string());
    }
    let from_trimmed = from_unit.trim();
    let mut q = Quantity::from_unit(value, from_trimmed).map_err(|e| e.to_string())?;
    if absolute && q.dimension.same(Dimension::TEMPERATURE) {
        q.absolute = true;
    }
    let to_trimmed = to_unit.trim();
    let (converted_val, unit_label, formatted) = if to_trimmed.is_empty() {
        let v = if q.absolute {
            let c = q.value - 273.15;
            if c.abs() <= 1e-12 { 0.0 } else { c }
        } else {
            q.value
        };
        (v, reading_unit(q), display(q, None))
    } else if to_trimmed == "1" {
        let v = q.to_unit("1").map_err(|e| e.to_string())?;
        (v, String::new(), display(q, None))
    } else {
        let v = q.to_unit(to_trimmed).map_err(|e| e.to_string())?;
        let f = display_in_unit(q, to_trimmed, None).map_err(|e| e.to_string())?;
        (v, to_trimmed.to_string(), f)
    };
    let auto_formatted = display(q, None);
    Ok(ConvertedQuantity {
        value: if converted_val == 0.0 {
            0.0
        } else {
            converted_val
        },
        si_value: if q.value == 0.0 { 0.0 } else { q.value },
        unit: unit_label,
        formatted,
        auto_formatted,
        absolute: q.absolute,
    })
}

fn format_in_unit_data(si_value: f64, unit: &str, absolute: bool) -> Result<String, String> {
    if !si_value.is_finite() {
        return Err("Quantity value must be finite.".to_string());
    }
    let trimmed = unit.trim();
    if trimmed.is_empty() || trimmed == "1" {
        return Ok(display(Quantity::scalar(si_value), None));
    }
    if trimmed == "°C" || trimmed == "degC" || trimmed == "°F" || trimmed == "degF" {
        let q = Quantity {
            value: si_value,
            dimension: Dimension::TEMPERATURE,
            absolute,
        };
        return display_in_unit(q, trimmed, None).map_err(|e| e.to_string());
    }
    let parsed = parse_unit_expression(trimmed).map_err(|e| e.to_string())?;
    let q = Quantity {
        value: si_value,
        dimension: parsed.dimension,
        absolute: absolute && parsed.dimension.same(Dimension::TEMPERATURE),
    };
    display_in_unit(q, trimmed, None).map_err(|e| e.to_string())
}

fn parse_unit_dim(unit: &str) -> Option<(Dimension, bool)> {
    let trimmed = unit.trim();
    if trimmed == "°C" || trimmed == "degC" || trimmed == "°F" || trimmed == "degF" {
        return Some((Dimension::TEMPERATURE, true));
    }
    parse_unit_expression(trimmed)
        .ok()
        .map(|q| (q.dimension, false))
}

fn resolve_eval_unit(se: &SymbolEval) -> Option<(Dimension, bool, String)> {
    if se.error.is_some() {
        return None;
    }
    match &se.value {
        Value::Scalar { unit, absolute, .. } | Value::Ensemble { unit, absolute, .. } => {
            let trimmed = unit.trim();
            if *absolute {
                let label = if trimmed.is_empty() {
                    "°C".to_string()
                } else {
                    trimmed.to_string()
                };
                return Some((Dimension::TEMPERATURE, true, label));
            }
            let (dim, abs) = parse_unit_dim(trimmed)?;
            let label = if trimmed.is_empty() && dim.is_dimensionless() {
                "1".to_string()
            } else {
                trimmed.to_string()
            };
            Some((dim, abs, label))
        }
        Value::AxisSeries { unit, .. } => {
            let trimmed = unit.trim();
            let (dim, abs) = parse_unit_dim(trimmed)?;
            let label = if trimmed.is_empty() && dim.is_dimensionless() {
                "1".to_string()
            } else {
                trimmed.to_string()
            };
            Some((dim, abs, label))
        }
        Value::TableRef { .. } => None,
    }
}

fn resolve_meta_unit(unit: &str) -> Option<(Dimension, bool, String)> {
    let trimmed = unit.trim();
    if trimmed.is_empty() {
        return None;
    }
    let (dim, abs) = parse_unit_dim(trimmed)?;
    Some((dim, abs, trimmed.to_string()))
}

fn is_valid_ident(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn is_reserved_or_constant(ident: &str) -> bool {
    matches!(
        ident,
        "pi" | "e"
            | "tau"
            | "inf"
            | "nan"
            | "true"
            | "false"
            | "if"
            | "then"
            | "else"
            | "in"
            | "as"
            | "fn"
            | "degC"
            | "degF"
    )
}

fn strip_inline_comment(line: &str) -> &str {
    let hash_pos = line.find('#');
    let slash_pos = line.find("//");
    let cut = match (hash_pos, slash_pos) {
        (Some(a), Some(b)) => Some(a.min(b)),
        (Some(a), None) => Some(a),
        (None, Some(b)) => Some(b),
        (None, None) => None,
    };
    match cut {
        Some(idx) => &line[..idx],
        None => line,
    }
}

fn collect_tab_candidate_symbols(tab: &Tab, out: &mut BTreeSet<String>) {
    for raw_line in &tab.lines {
        let stripped = strip_inline_comment(raw_line).trim();
        if stripped.is_empty() {
            continue;
        }
        let normalized = stripped
            .replace(":=", "=")
            .replace("°C", "degC")
            .replace("°F", "degF");

        // Skip function declaration header (`fn f(x, y) = ...`); scan body excluding params.
        let mut fn_params: BTreeSet<String> = BTreeSet::new();
        let expr_str = if normalized.starts_with("fn ") || normalized.starts_with("fn\t") {
            let rest = normalized[2..].trim_start();
            let Some(open) = rest.find('(') else {
                continue;
            };
            let Some(close_rel) = rest[open + 1..].find(')') else {
                continue;
            };
            let close = open + 1 + close_rel;
            for p in rest[open + 1..close].split(',') {
                let p = p.trim();
                if is_valid_ident(p) {
                    fn_params.insert(p.to_string());
                }
            }
            let after_close = rest[close + 1..].trim_start();
            match after_close.strip_prefix('=') {
                Some(body) => body,
                None => continue,
            }
        } else if let Some(eq_idx) = find_assignment_eq(&normalized) {
            let lhs = normalized[..eq_idx].trim();
            if is_valid_ident(lhs) && !is_reserved_or_constant(lhs) {
                out.insert(lhs.to_string());
            }
            &normalized[eq_idx + 1..]
        } else {
            &normalized
        };

        scan_expr_identifiers(expr_str, &fn_params, out);
    }
}

fn find_assignment_eq(s: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        if b == b'=' {
            let prev = if i > 0 { Some(bytes[i - 1]) } else { None };
            let next = bytes.get(i + 1).copied();
            if matches!(prev, Some(b'<' | b'>' | b'!' | b'=')) || next == Some(b'=') {
                continue;
            }
            return Some(i);
        }
    }
    None
}

fn scan_expr_identifiers(expr: &str, excluded: &BTreeSet<String>, out: &mut BTreeSet<String>) {
    let bytes = expr.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    let mut after_number = false;
    let mut in_unit_expr = false;
    let mut unit_paren_depth: usize = 0;

    while i < len {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
            continue;
        }
        // Skip string literals
        if b == b'"' || b == b'\'' {
            let quote = b;
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i += 2;
                    continue;
                }
                if bytes[i] == quote {
                    i += 1;
                    break;
                }
                i += 1;
            }
            after_number = false;
            in_unit_expr = false;
            unit_paren_depth = 0;
            continue;
        }
        // Skip bracketed unit annotations `[kW]`
        if b == b'[' {
            i += 1;
            while i < len && bytes[i] != b']' {
                i += 1;
            }
            if i < len {
                i += 1;
            }
            after_number = false;
            in_unit_expr = false;
            unit_paren_depth = 0;
            continue;
        }
        // Numbers (including scientific notation like `1e-3`)
        if b.is_ascii_digit()
            || (b == b'.' && i + 1 < len && bytes[i + 1].is_ascii_digit())
        {
            while i < len && (bytes[i].is_ascii_digit() || bytes[i] == b'.') {
                i += 1;
            }
            if i < len && (bytes[i] == b'e' || bytes[i] == b'E') {
                let mut j = i + 1;
                if j < len && (bytes[j] == b'+' || bytes[j] == b'-') {
                    j += 1;
                }
                if j < len && bytes[j].is_ascii_digit() {
                    i = j;
                    while i < len && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                }
            }
            if !in_unit_expr {
                after_number = true;
            }
            continue;
        }
        // Identifiers
        if b.is_ascii_alphabetic() || b == b'_' {
            let start = i;
            i += 1;
            while i < len && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let ident = &expr[start..i];
            // Check if followed by `(` (function call)
            let mut look = i;
            while look < len && bytes[look].is_ascii_whitespace() {
                look += 1;
            }
            let is_call = look < len && bytes[look] == b'(';

            if (after_number || in_unit_expr) && !is_call && is_known_unit(ident) {
                after_number = false;
                in_unit_expr = true;
                continue;
            }
            after_number = false;
            in_unit_expr = false;
            unit_paren_depth = 0;

            if !is_call && !is_reserved_or_constant(ident) && !excluded.contains(ident) {
                out.insert(ident.to_string());
            }
            continue;
        }
        // Punctuation / operators
        match b {
            b'/' | b'^' if in_unit_expr => {
                // Stay in unit expression for compound units like `W/kg`, `m/s^2`
            }
            b'*' if in_unit_expr && unit_paren_depth > 0 => {
                // Stay in unit expression inside `W/(m^2*K)`
            }
            b'(' if in_unit_expr => {
                unit_paren_depth += 1;
            }
            b')' if in_unit_expr && unit_paren_depth > 0 => {
                unit_paren_depth -= 1;
            }
            _ => {
                after_number = false;
                in_unit_expr = false;
                unit_paren_depth = 0;
            }
        }
        i += 1;
    }
}

fn format_transient_override_line(item: &TransientOverride) -> Result<String, String> {
    if !item.value.is_finite() {
        return Err(format!(
            "Transient override for '{}.{}' must be a finite number.",
            item.card_id, item.symbol
        ));
    }
    let unit = item.unit.trim();
    if unit.is_empty() || unit == "1" {
        Ok(format!("{} = {}", item.symbol, item.value))
    } else {
        let _ = Quantity::from_unit(item.value, unit).map_err(|e| e.to_string())?;
        Ok(format!("{} = {} {}", item.symbol, item.value, unit))
    }
}

fn line_assigns_symbol(line: &str, symbol: &str) -> bool {
    let stripped = strip_inline_comment(line).trim();
    if stripped.is_empty() || stripped.starts_with("fn ") || stripped.starts_with("fn\t") {
        return false;
    }
    let normalized = stripped.replace(":=", "=");
    let Some(eq_idx) = find_assignment_eq(&normalized) else {
        return false;
    };
    normalized[..eq_idx].trim() == symbol
}

fn apply_transient_overrides_to_doc(
    doc: &mut manifold_protocol::Document,
    overrides: &[TransientOverride],
) -> Result<(), String> {
    for item in overrides {
        let replacement = format_transient_override_line(item)?;
        let Some(card) = doc.cards.get_mut(&item.card_id) else {
            continue;
        };
        let Some(model) = card.model.as_mut() else {
            continue;
        };
        let tab_idx = model
            .tabs
            .iter()
            .position(|t| t.id == model.active_tab)
            .unwrap_or(0);
        let Some(tab) = model.tabs.get_mut(tab_idx) else {
            continue;
        };
        if let Some(slot) = tab
            .lines
            .iter_mut()
            .find(|line| line_assigns_symbol(line, &item.symbol))
        {
            *slot = replacement;
        } else {
            tab.lines.push(replacement);
        }
    }
    Ok(())
}

#[wasm_bindgen]
pub struct WasmEngine {
    graph: GraphEngine,
    spatial: SpatialIndex,
    plugins: PluginResultStore,
}

#[wasm_bindgen]
impl WasmEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(doc_id: &str) -> Self {
        let graph = GraphEngine::new(doc_id);
        let spatial = SpatialIndex::from_document(graph.document());
        Self {
            graph,
            spatial,
            plugins: PluginResultStore::new(),
        }
    }

    /// Load a workspace transparently from EITHER `.manifold` ZIP bytes OR canonical `.manifold.json` bytes.
    #[wasm_bindgen(js_name = fromArchive)]
    pub fn from_archive(bytes: &[u8]) -> Result<WasmEngine, JsValue> {
        Self::from_workspace_bytes_inner(bytes).map_err(|e| JsValue::from_str(&e))
    }

    /// Semantic alias for `fromArchive`: transparently loads `.manifold` ZIP or `.manifold.json` bytes.
    #[wasm_bindgen(js_name = fromWorkspaceBytes)]
    pub fn from_workspace_bytes(bytes: &[u8]) -> Result<WasmEngine, JsValue> {
        Self::from_archive(bytes)
    }

    #[wasm_bindgen(js_name = saveArchive)]
    pub fn save_archive(&self) -> Result<Vec<u8>, JsValue> {
        self.graph
            .save_archive()
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Export the workspace as deterministic, Git-diffable canonical `.manifold.json` text.
    #[wasm_bindgen(js_name = saveCanonicalJson)]
    pub fn save_canonical_json(&self) -> Result<String, JsValue> {
        self.graph
            .save_canonical_json()
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Export a self-contained Markdown design-review report (optionally scoped to `case_id`).
    #[wasm_bindgen(js_name = exportMarkdown)]
    pub fn export_markdown(&self, case_id: Option<String>) -> String {
        let case_slice = case_id
            .filter(|s| !s.trim().is_empty())
            .map(|id| vec![id]);
        let snap = evaluate_document_with_plugins(
            self.graph.document(),
            case_slice.as_deref(),
            &self.plugins,
        );
        export::render_markdown(self.graph.document(), &snap)
    }

    /// Export a spreadsheet-ready RFC-4180 CSV table with affine temperature (`°C`/`°F`) accuracy.
    #[wasm_bindgen(js_name = exportCsv)]
    pub fn export_csv(&self, case_id: Option<String>) -> String {
        let case_slice = case_id
            .filter(|s| !s.trim().is_empty())
            .map(|id| vec![id]);
        let snap = evaluate_document_with_plugins(
            self.graph.document(),
            case_slice.as_deref(),
            &self.plugins,
        );
        export::render_csv(self.graph.document(), &snap)
    }

    /// Current monotonic document revision as a JS `number`.
    pub fn revision(&self) -> f64 {
        self.graph.revision() as f64
    }

    #[wasm_bindgen(js_name = documentJson)]
    pub fn document_json(&self) -> Result<String, JsValue> {
        serde_json::to_string(self.graph.document())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Full evaluation (active Cases + Compare Matrix + stale links).
    #[wasm_bindgen(js_name = evaluateJson)]
    pub fn evaluate_json(&self, case_ids_json: Option<String>) -> Result<String, JsValue> {
        let parsed: Option<Vec<CaseId>> = match case_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let snap = evaluate_document_with_plugins(
            self.graph.document(),
            parsed.as_deref(),
            &self.plugins,
        );
        serde_json::to_string(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Fast hot-path evaluation (active Cases only, skips Compare Matrix).
    #[wasm_bindgen(js_name = evaluateActiveJson)]
    pub fn evaluate_active_json(&self, case_ids_json: Option<String>) -> Result<String, JsValue> {
        let parsed: Option<Vec<CaseId>> = match case_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let snap = evaluate_active(self.graph.document(), parsed.as_deref(), &self.plugins);
        serde_json::to_string(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Evaluate a `CaseKind::Sequence` up to and including `step_index`, returning the true
    /// integrated (RK4 `state()`, `prev()`, and cumulative rate-integral) snapshot at that step.
    #[wasm_bindgen(js_name = evaluateSequenceStepJson)]
    pub fn evaluate_sequence_step_json(&self, case_id: &str, step_index: usize) -> String {
        let snap = evaluate_sequence_step(self.graph.document(), case_id, step_index, &self.plugins);
        serde_json::to_string(&snap).unwrap_or_else(|_| "{}".to_string())
    }

    /// Lazy Compare Matrix evaluation across selected (or all) Cases,
    /// optionally applying transient scrubbed overrides without mutating the Document.
    #[wasm_bindgen(js_name = compareCasesJson)]
    pub fn compare_cases_json(
        &self,
        case_ids_json: Option<String>,
        overrides_json: Option<String>,
    ) -> Result<String, JsValue> {
        let parsed: Option<Vec<CaseId>> = match case_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let overrides: Vec<TransientOverride> = match overrides_json {
            Some(s) if !s.trim().is_empty() => {
                serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?
            }
            _ => Vec::new(),
        };
        let matrix = if overrides.is_empty() {
            evaluate_compare_matrix(self.graph.document(), parsed.as_deref(), &self.plugins)
        } else {
            let mut doc = self.graph.document().clone();
            apply_transient_overrides_to_doc(&mut doc, &overrides)
                .map_err(|e| JsValue::from_str(&e))?;
            evaluate_compare_matrix(&doc, parsed.as_deref(), &self.plugins)
        };
        serde_json::to_string(&matrix).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// 60fps transient preview evaluation with temporary overrides (zero revision/Undo mutation).
    #[wasm_bindgen(js_name = previewEvaluateJson)]
    pub fn preview_evaluate_json(
        &self,
        overrides_json: &str,
        case_ids_json: Option<String>,
    ) -> Result<String, JsValue> {
        let items: Vec<TransientOverride> =
            serde_json::from_str(overrides_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let mut map: BTreeMap<String, BTreeMap<String, Quantity>> = BTreeMap::new();
        for item in items {
            let q = Quantity::from_unit(item.value, &item.unit)
                .map_err(|e| JsValue::from_str(&e.to_string()))?;
            map.entry(item.card_id)
                .or_default()
                .insert(item.symbol, q);
        }
        let parsed: Option<Vec<CaseId>> = match case_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let snap =
            evaluate_with_overrides(self.graph.document(), parsed.as_deref(), &map, &self.plugins);
        serde_json::to_string(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = putPluginResultJson)]
    pub fn put_plugin_result_json(
        &mut self,
        input_hash: &str,
        response_json: &str,
    ) -> Result<(), JsValue> {
        let resp: PluginEvalResponse =
            serde_json::from_str(response_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.plugins.insert(input_hash.to_string(), resp);
        Ok(())
    }

    #[wasm_bindgen(js_name = dispatchBatchJson)]
    pub fn dispatch_batch_json(&mut self, batch_json: &str) -> Result<String, JsValue> {
        let batch: CommandBatch =
            serde_json::from_str(batch_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let res = self
            .graph
            .apply_batch(&batch)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        if res.geometry_changed {
            self.spatial = SpatialIndex::from_document(self.graph.document());
        }
        let resp = DispatchResponse {
            revision: res.revision,
            aliases: res.aliases,
            diff: res.diff,
        };
        serde_json::to_string(&resp).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = prepareEditJson)]
    pub fn prepare_edit_json(&self, batch_json: &str) -> Result<String, JsValue> {
        let batch: CommandBatch =
            serde_json::from_str(batch_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let proposal = prepare_edit(&self.graph, &batch);
        serde_json::to_string(&proposal).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Evaluate a CommandBatch on a transient clone without mutating Document or Undo history.
    #[wasm_bindgen(js_name = previewBatchJson)]
    pub fn preview_batch_json(&self, batch_json: &str) -> Result<String, JsValue> {
        let batch: CommandBatch =
            serde_json::from_str(batch_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let mut clone = self.graph.clone();
        clone
            .apply_batch(&batch)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let snap = evaluate_active(clone.document(), None, &self.plugins);
        serde_json::to_string(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Upstream & downstream causal cones for NX cross-highlighting and Photoshop Focus mode.
    #[wasm_bindgen(js_name = impactGraphJson)]
    pub fn impact_graph_json(&self, focus_card_id: &str) -> Result<String, JsValue> {
        let impact = self.graph.impact_graph(focus_card_id);
        serde_json::to_string(&impact).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Classify candidate target ports on all other non-muted model cards by dimensional compatibility.
    #[wasm_bindgen(js_name = compatiblePortsJson)]
    pub fn compatible_ports_json(
        &self,
        from_card_id: &str,
        from_symbol: &str,
    ) -> Result<String, JsValue> {
        let result = self.compatible_ports_data(from_card_id, from_symbol);
        serde_json::to_string(&result).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = sweepJson)]
    #[allow(clippy::too_many_arguments)]
    pub fn sweep_json(
        &self,
        input_card_id: &str,
        input_symbol: &str,
        min: f64,
        max: f64,
        steps: u32,
        unit: Option<String>,
        log_scale: Option<bool>,
    ) -> Result<String, JsValue> {
        let res = self
            .sweep_data(
                input_card_id,
                input_symbol,
                min,
                max,
                steps,
                unit.as_deref(),
                log_scale.unwrap_or(false),
            )
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = sensitivityJson)]
    pub fn sensitivity_json(
        &self,
        target_card_id: &str,
        target_symbol: &str,
    ) -> Result<String, JsValue> {
        let res = sensitivity(self.graph.document(), target_card_id, target_symbol, None);
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = solveForJson)]
    #[allow(clippy::too_many_arguments)]
    pub fn solve_for_json(
        &self,
        gate_card_id: &str,
        gate_line_idx: u32,
        input_card_id: &str,
        input_symbol: &str,
        min: f64,
        max: f64,
        unit: Option<String>,
    ) -> Result<String, JsValue> {
        let res = self
            .solve_for_data(
                gate_card_id,
                gate_line_idx,
                input_card_id,
                input_symbol,
                min,
                max,
                unit.as_deref(),
            )
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = paretoExploreJson)]
    pub fn pareto_explore_json(
        &self,
        case_ids_json: Option<String>,
        objective_symbol: Option<String>,
        maximize: Option<bool>,
    ) -> Result<String, JsValue> {
        let parsed: Option<Vec<CaseId>> = match case_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let res = pareto_explore_configured(
            self.graph.document(),
            parsed.as_deref(),
            objective_symbol.as_deref(),
            maximize.unwrap_or(false),
            &self.plugins,
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = feasibleMap2DJson)]
    pub fn feasible_map_2d_json(&self, options_json: Option<String>) -> Result<String, JsValue> {
        let opts: FeasibleMap2DOptions = match options_json {
            Some(s) if !s.trim().is_empty() => {
                serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?
            }
            _ => FeasibleMap2DOptions::default(),
        };
        let res = self
            .feasible_map_2d_data(opts)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = feasibleMap3DJson)]
    pub fn feasible_map_3d_json(&self, options_json: Option<String>) -> Result<String, JsValue> {
        let opts: FeasibleMap3DOptions = match options_json {
            Some(s) if !s.trim().is_empty() => {
                serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?
            }
            _ => FeasibleMap3DOptions::default(),
        };
        let res = self
            .feasible_map_3d_data(opts)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Convert a quantity from `from_unit` into `to_unit` using Rust `manifold-units`.
    /// Set `absolute = true` when converting an absolute Kelvin value (e.g. `298.15 K` -> `25 °C`).
    #[wasm_bindgen(js_name = convertQuantityJson)]
    pub fn convert_quantity_json(
        &self,
        value: f64,
        from_unit: &str,
        to_unit: &str,
        absolute: bool,
    ) -> Result<String, JsValue> {
        let res = convert_quantity_data(value, from_unit, to_unit, absolute)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Format a canonical SI base value (e.g. `Value::Scalar.value`) directly in `unit`.
    #[wasm_bindgen(js_name = formatInUnit)]
    pub fn format_in_unit(
        &self,
        si_value: f64,
        unit: &str,
        absolute: bool,
    ) -> Result<String, JsValue> {
        format_in_unit_data(si_value, unit, absolute).map_err(|e| JsValue::from_str(&e))
    }

    /// Curated engineering units registry from `manifold-units::list_common_units()` for UI autocomplete.
    #[wasm_bindgen(js_name = commonUnitsJson)]
    pub fn common_units_json(&self) -> String {
        serde_json::to_string(list_common_units()).unwrap_or_else(|_| "[]".to_string())
    }

    /// Dimension-matched live unit conversion candidates for an evaluated SI quantity.
    #[wasm_bindgen(js_name = compatibleUnitsForValueJson)]
    pub fn compatible_units_for_value_json(
        &self,
        si_value: f64,
        unit: &str,
        absolute: bool,
    ) -> String {
        let items = compatible_units_for_value_data(si_value, unit, absolute);
        serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string())
    }

    #[wasm_bindgen(js_name = backSolveJson)]
    pub fn back_solve_json(&self, options_json: Option<String>) -> Result<String, JsValue> {
        let opts: BackSolveOptions = match options_json {
            Some(s) if !s.trim().is_empty() => {
                serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?
            }
            _ => BackSolveOptions::default(),
        };
        let res = manifold_eval::back_solve_with_plugins(
            self.graph.document(),
            opts.gate_card_id.as_deref(),
            opts.gate_line_index,
            opts.target_margin_pct,
            opts.max_delta_pct,
            opts.case_ids.as_deref(),
            &self.plugins,
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = adversarialStressJson)]
    pub fn adversarial_stress_json(&self, case_ids_json: Option<String>) -> Result<String, JsValue> {
        let parsed: Option<Vec<CaseId>> = match case_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let res = manifold_eval::adversarial_stress_with_plugins(
            self.graph.document(),
            parsed.as_deref(),
            &self.plugins,
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = verifyBoundsJson)]
    pub fn verify_bounds_json(&self, options_json: Option<String>) -> Result<String, JsValue> {
        #[derive(Default, Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct BoundOpts {
            card_id: Option<String>,
            gate_line_index: Option<usize>,
            max_boxes: Option<u32>,
            case_ids: Option<Vec<CaseId>>,
        }
        let opts: BoundOpts = match options_json {
            Some(s) if !s.trim().is_empty() => {
                serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?
            }
            _ => BoundOpts::default(),
        };
        let gate_filter = opts.card_id.as_deref().zip(opts.gate_line_index);
        let res = manifold_eval::verify_bounds(
            self.graph.document(),
            opts.case_ids.as_deref(),
            gate_filter,
            opts.max_boxes.unwrap_or(64),
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = emitBoundLeanCert)]
    pub fn emit_bound_lean_cert(&self, result_json: &str) -> Result<String, JsValue> {
        let res: manifold_protocol::BoundVerifyResult =
            serde_json::from_str(result_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        Ok(manifold_eval::emit_lean_certificate(&self.graph.document().id, &res))
    }

    #[wasm_bindgen(js_name = calibrateJson)]
    pub fn calibrate_json(&self, options_json: &str) -> Result<String, JsValue> {
        let opts: CalibrateOptions =
            serde_json::from_str(options_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let knob_pairs: Option<Vec<(String, String)>> = opts.knobs.map(|list| {
            list.into_iter()
                .filter_map(CalibrateKnobSpec::into_pair)
                .collect()
        });
        let res = manifold_eval::calibrate_with_plugins(
            self.graph.document(),
            &opts.targets,
            knob_pairs.as_deref(),
            opts.max_delta_pct,
            opts.case_ids.as_deref(),
            &self.plugins,
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = varianceTornadoJson)]
    pub fn variance_tornado_json(&self, options_json: Option<String>) -> Result<String, JsValue> {
        let opts: VarianceTornadoOptions = match options_json {
            Some(s) if !s.trim().is_empty() => {
                serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?
            }
            _ => VarianceTornadoOptions::default(),
        };
        let res = manifold_eval::variance_tornado_with_plugins(
            self.graph.document(),
            opts.gate_card_id.as_deref(),
            opts.gate_line_index,
            opts.case_ids.as_deref(),
            &self.plugins,
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = auditConstraintsJson)]
    pub fn audit_constraints_json(&self, options_json: Option<String>) -> Result<String, JsValue> {
        let opts: AuditConstraintsOptions = match options_json {
            Some(s) if !s.trim().is_empty() => {
                serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?
            }
            _ => AuditConstraintsOptions::default(),
        };
        let res = manifold_eval::audit_constraints_with_plugins(
            self.graph.document(),
            opts.case_ids.as_deref(),
            opts.relax_pct,
            &self.plugins,
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Evaluates any candidate `Case` overlay (Pareto, 2D Map, Back-Solve, Stress Test, or Alt+Hold Gate Lift)
    /// transiently without mutating the document or Undo stack.
    #[wasm_bindgen(js_name = previewCaseOverlayJson)]
    pub fn preview_case_overlay_json(&self, overlay_json: &str) -> Result<String, JsValue> {
        let cand: CaseOverlayPreview =
            serde_json::from_str(overlay_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let mut temp_doc = self.graph.document().clone();
        let probe_id = "__overlay_preview__".to_string();
        temp_doc.cases.push(Case {
            id: probe_id.clone(),
            name: cand.summary.unwrap_or_else(|| "Preview Overlay".to_string()),
            status: CaseStatus::Draft,
            author: None,
            kind: CaseKind::Overlay,
            overrides: cand.overrides,
            tab_selections: cand.tab_selections,
            muted_cards: cand.muted_cards,
            muted_gates: cand.muted_gates,
            active_counts: cand.active_counts,
            added_cards: Vec::new(),
            added_links: Vec::new(),
        });
        let mut cases = temp_doc.active_cases.clone();
        cases.push(probe_id);
        let snap = evaluate_active(&temp_doc, Some(&cases), &self.plugins);
        serde_json::to_string(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = autoOrganizeBatchJson)]
    pub fn auto_organize_batch_json(&self, card_ids_json: Option<String>) -> Result<String, JsValue> {
        let parsed: Option<Vec<String>> = match card_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let batch =
            manifold_graph::layout::build_auto_organize_batch(self.graph.document(), parsed.as_deref());
        serde_json::to_string(&batch).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn undo(&mut self) -> bool {
        let changed = self.graph.undo();
        if changed {
            self.spatial = SpatialIndex::from_document(self.graph.document());
        }
        changed
    }

    pub fn redo(&mut self) -> bool {
        let changed = self.graph.redo();
        if changed {
            self.spatial = SpatialIndex::from_document(self.graph.document());
        }
        changed
    }

    #[wasm_bindgen(js_name = canUndo)]
    pub fn can_undo(&self) -> bool {
        self.graph.can_undo()
    }

    #[wasm_bindgen(js_name = canRedo)]
    pub fn can_redo(&self) -> bool {
        self.graph.can_redo()
    }

    #[wasm_bindgen(js_name = hitTestJson)]
    pub fn hit_test_json(&self, x: f64, y: f64) -> Result<String, JsValue> {
        let hits = self.spatial.hit_test_point(x, y);
        serde_json::to_string(&hits).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = queryRectJson)]
    pub fn query_rect_json(
        &self,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    ) -> Result<String, JsValue> {
        let hits = self.spatial.query_rect(Rect {
            x,
            y,
            width,
            height,
        });
        serde_json::to_string(&hits).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = routeLinksJson)]
    pub fn route_links_json(&self) -> Result<String, JsValue> {
        let links = route_all_links(self.graph.document());
        serde_json::to_string(&links).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = putAsset)]
    pub fn put_asset(&mut self, bytes: &[u8], mime: &str, filename: Option<String>) -> String {
        self.graph.put_asset(bytes.to_vec(), mime, filename)
    }

    #[wasm_bindgen(js_name = getAsset)]
    pub fn get_asset(&self, hash: &str) -> Option<Vec<u8>> {
        self.graph.get_asset(hash).map(|b| b.to_vec())
    }
}

impl WasmEngine {
    fn from_workspace_bytes_inner(bytes: &[u8]) -> Result<Self, String> {
        let graph = GraphEngine::load_workspace_bytes(bytes).map_err(|e| e.to_string())?;
        let spatial = SpatialIndex::from_document(graph.document());
        Ok(Self {
            graph,
            spatial,
            plugins: PluginResultStore::new(),
        })
    }

    fn resolve_symbol_base_unit(
        &self,
        card_id: &str,
        symbol: &str,
        case_ids: Option<&[CaseId]>,
    ) -> Option<(Dimension, bool, String)> {
        let doc = self.graph.document();
        let snap = evaluate_active(doc, case_ids, &self.plugins);
        snap.cards
            .get(card_id)
            .and_then(|ce| ce.symbols.get(symbol))
            .and_then(resolve_eval_unit)
            .or_else(|| {
                doc.cards
                    .get(card_id)
                    .and_then(|c| c.model.as_ref())
                    .and_then(|m| m.symbols.get(symbol))
                    .and_then(|meta| meta.unit.as_deref())
                    .and_then(resolve_meta_unit)
            })
    }

    #[allow(clippy::too_many_arguments)]
    fn sweep_data(
        &self,
        input_card_id: &str,
        input_symbol: &str,
        min: f64,
        max: f64,
        steps: u32,
        unit: Option<&str>,
        log_scale: bool,
    ) -> Result<SweepResult, String> {
        let unit_opt = unit.map(str::trim).filter(|s| !s.is_empty());
        let base_info = unit_opt.and_then(|_| {
            self.resolve_symbol_base_unit(input_card_id, input_symbol, None)
        });
        let base_constraint = base_info.as_ref().map(|(dim, abs, _)| (*dim, *abs));

        let min_eval = convert_bound_for_symbol(min, unit_opt, base_constraint)?;
        let max_eval = convert_bound_for_symbol(max, unit_opt, base_constraint)?;

        let mut res = sweep_with_scale(
            self.graph.document(),
            input_card_id,
            input_symbol,
            min_eval,
            max_eval,
            steps as usize,
            None,
            log_scale,
        );

        if let Some(u) = unit_opt {
            let parsed_u = Quantity::from_unit(min, u).map_err(|e| e.to_string())?;
            let (dim, abs) = base_constraint.unwrap_or((parsed_u.dimension, parsed_u.absolute));
            let converted_xs: Vec<f64> = res
                .x_values
                .iter()
                .map(|&x| {
                    let q = eval_reading_to_quantity(x, dim, abs);
                    q.to_unit(u).map(|v| if v == 0.0 { 0.0 } else { v })
                })
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;

            res.x_values = converted_xs.clone();
            if u != "1" {
                res.input_unit = u.to_string();
            }
            for val in res.series.values_mut() {
                if let Value::AxisSeries {
                    x_values, x_unit, ..
                } = val
                {
                    *x_values = converted_xs.clone();
                    *x_unit = if u == "1" { None } else { Some(u.to_string()) };
                }
            }
        }

        Ok(res)
    }

    #[allow(clippy::too_many_arguments)]
    fn solve_for_data(
        &self,
        gate_card_id: &str,
        gate_line_idx: u32,
        input_card_id: &str,
        input_symbol: &str,
        min: f64,
        max: f64,
        unit: Option<&str>,
    ) -> Result<WasmGoalSeekResult, String> {
        let unit_opt = unit.map(str::trim).filter(|s| !s.is_empty());
        let base_info = self.resolve_symbol_base_unit(input_card_id, input_symbol, None);
        let base_constraint = base_info.as_ref().map(|(dim, abs, _)| (*dim, *abs));

        let min_eval = convert_bound_for_symbol(min, unit_opt, base_constraint)?;
        let max_eval = convert_bound_for_symbol(max, unit_opt, base_constraint)?;

        let res = solve_for(
            self.graph.document(),
            gate_card_id,
            gate_line_idx,
            input_card_id,
            input_symbol,
            min_eval,
            max_eval,
            None,
        );

        let (solution_unit, solution_in_unit, solution_display) = if let Some(u) = unit_opt {
            let parsed_u = Quantity::from_unit(min, u).map_err(|e| e.to_string())?;
            let (dim, abs) = base_constraint.unwrap_or((parsed_u.dimension, parsed_u.absolute));
            if res.input_value.is_finite() {
                let q = eval_reading_to_quantity(res.input_value, dim, abs);
                let in_u = q.to_unit(u).ok().map(|v| if v == 0.0 { 0.0 } else { v });
                let disp = format_quantity_in_unit(q, u)
                    .unwrap_or_else(|_| res.input_formatted.clone());
                let unit_out = if u == "1" { None } else { Some(u.to_string()) };
                (unit_out, in_u, disp)
            } else {
                let unit_out = if u == "1" { None } else { Some(u.to_string()) };
                (unit_out, None, res.input_formatted.clone())
            }
        } else {
            let base_unit = base_info
                .map(|(_, _, u)| u)
                .filter(|u| !u.is_empty() && u != "1");
            let in_u = res
                .input_value
                .is_finite()
                .then_some(if res.input_value == 0.0 {
                    0.0
                } else {
                    res.input_value
                });
            (base_unit, in_u, res.input_formatted.clone())
        };

        Ok(WasmGoalSeekResult {
            base: res,
            solution_unit,
            solution_in_unit,
            solution_display,
        })
    }

    fn feasible_map_2d_data(
        &self,
        opts: FeasibleMap2DOptions,
    ) -> Result<FeasibleMap2DResult, String> {
        let x_unit = opts.x_unit.as_deref().map(str::trim).filter(|s| !s.is_empty());
        let y_unit = opts.y_unit.as_deref().map(str::trim).filter(|s| !s.is_empty());

        let x_base = if x_unit.is_some() {
            match (opts.x_card_id.as_deref(), opts.x_symbol.as_deref()) {
                (Some(c), Some(s)) if !c.trim().is_empty() && !s.trim().is_empty() => self
                    .resolve_symbol_base_unit(c, s, opts.case_ids.as_deref())
                    .map(|(dim, abs, _)| (dim, abs)),
                _ => None,
            }
        } else {
            None
        };
        let y_base = if y_unit.is_some() {
            match (opts.y_card_id.as_deref(), opts.y_symbol.as_deref()) {
                (Some(c), Some(s)) if !c.trim().is_empty() && !s.trim().is_empty() => self
                    .resolve_symbol_base_unit(c, s, opts.case_ids.as_deref())
                    .map(|(dim, abs, _)| (dim, abs)),
                _ => None,
            }
        } else {
            None
        };

        let x_min = match opts.x_min {
            Some(v) => Some(convert_bound_for_symbol(v, x_unit, x_base)?),
            None => None,
        };
        let x_max = match opts.x_max {
            Some(v) => Some(convert_bound_for_symbol(v, x_unit, x_base)?),
            None => None,
        };
        let y_min = match opts.y_min {
            Some(v) => Some(convert_bound_for_symbol(v, y_unit, y_base)?),
            None => None,
        };
        let y_max = match opts.y_max {
            Some(v) => Some(convert_bound_for_symbol(v, y_unit, y_base)?),
            None => None,
        };

        if !opts.muted_gates.is_empty() {
            let mut temp_doc = self.graph.document().clone();
            let probe_id = "__lift_preview__".to_string();
            temp_doc.cases.push(Case {
                id: probe_id.clone(),
                name: "Lifted Wall Preview".to_string(),
                status: CaseStatus::Draft,
                author: None,
                kind: CaseKind::Overlay,
                overrides: BTreeMap::new(),
                tab_selections: BTreeMap::new(),
                muted_cards: Vec::new(),
                muted_gates: opts.muted_gates,
                active_counts: BTreeMap::new(),
                added_cards: Vec::new(),
                added_links: Vec::new(),
            });
            let mut cases = opts
                .case_ids
                .unwrap_or_else(|| temp_doc.active_cases.clone());
            cases.push(probe_id);
            return Ok(manifold_eval::feasible_map_2d_with_plugins(
                &temp_doc,
                opts.x_card_id.as_deref(),
                opts.x_symbol.as_deref(),
                x_min,
                x_max,
                opts.y_card_id.as_deref(),
                opts.y_symbol.as_deref(),
                y_min,
                y_max,
                opts.resolution,
                Some(&cases),
                &self.plugins,
            ));
        }

        Ok(manifold_eval::feasible_map_2d_with_plugins(
            self.graph.document(),
            opts.x_card_id.as_deref(),
            opts.x_symbol.as_deref(),
            x_min,
            x_max,
            opts.y_card_id.as_deref(),
            opts.y_symbol.as_deref(),
            y_min,
            y_max,
            opts.resolution,
            opts.case_ids.as_deref(),
            &self.plugins,
        ))
    }

    fn feasible_map_3d_data(
        &self,
        opts: FeasibleMap3DOptions,
    ) -> Result<FeasibleMap3DResult, String> {
        let conv = |raw: Option<f64>, u: Option<&str>, c: Option<&str>, s: Option<&str>| -> Result<Option<f64>, String> {
            let unit = u.map(str::trim).filter(|v| !v.is_empty());
            let base = if unit.is_some() {
                match (c, s) {
                    (Some(cid), Some(sym)) if !cid.trim().is_empty() && !sym.trim().is_empty() => self
                        .resolve_symbol_base_unit(cid, sym, opts.case_ids.as_deref())
                        .map(|(dim, abs, _)| (dim, abs)),
                    _ => None,
                }
            } else {
                None
            };
            match raw {
                Some(v) => Ok(Some(convert_bound_for_symbol(v, unit, base)?)),
                None => Ok(None),
            }
        };
        let x_min = conv(opts.x_min, opts.x_unit.as_deref(), opts.x_card_id.as_deref(), opts.x_symbol.as_deref())?;
        let x_max = conv(opts.x_max, opts.x_unit.as_deref(), opts.x_card_id.as_deref(), opts.x_symbol.as_deref())?;
        let y_min = conv(opts.y_min, opts.y_unit.as_deref(), opts.y_card_id.as_deref(), opts.y_symbol.as_deref())?;
        let y_max = conv(opts.y_max, opts.y_unit.as_deref(), opts.y_card_id.as_deref(), opts.y_symbol.as_deref())?;
        let z_min = conv(opts.z_min, opts.z_unit.as_deref(), opts.z_card_id.as_deref(), opts.z_symbol.as_deref())?;
        let z_max = conv(opts.z_max, opts.z_unit.as_deref(), opts.z_card_id.as_deref(), opts.z_symbol.as_deref())?;

        Ok(manifold_eval::feasible_map_3d_with_plugins(
            self.graph.document(),
            opts.x_card_id.as_deref(),
            opts.x_symbol.as_deref(),
            x_min,
            x_max,
            opts.y_card_id.as_deref(),
            opts.y_symbol.as_deref(),
            y_min,
            y_max,
            opts.z_card_id.as_deref(),
            opts.z_symbol.as_deref(),
            z_min,
            z_max,
            opts.resolution,
            opts.case_ids.as_deref(),
            &self.plugins,
        ))
    }

    fn compatible_ports_data(
        &self,
        from_card_id: &str,
        from_symbol: &str,
    ) -> PortCompatibility {
        let doc = self.graph.document();
        let snap = evaluate_active(doc, None, &self.plugins);

        // Resolve source (Dimension, absolute, unit_str) from active eval first, then SymbolMeta.unit.
        let src_info = snap
            .cards
            .get(from_card_id)
            .and_then(|ce| {
                ce.symbols
                    .get(from_symbol)
                    .or_else(|| ce.subtree_rollups.get(from_symbol))
            })
            .and_then(resolve_eval_unit)
            .or_else(|| {
                doc.cards
                    .get(from_card_id)
                    .and_then(|c| c.model.as_ref())
                    .and_then(|m| m.symbols.get(from_symbol))
                    .and_then(|meta| meta.unit.as_deref())
                    .and_then(resolve_meta_unit)
            });

        let source_unit = src_info
            .as_ref()
            .map(|(_, _, u)| u.clone())
            .unwrap_or_default();
        let src_constraint = src_info.map(|(dim, abs, _)| (dim, abs));

        let mut compatible = Vec::new();
        let mut incompatible = Vec::new();

        for card in doc.cards.values() {
            if card.id == from_card_id || card.muted {
                continue;
            }
            let card_eval = snap.cards.get(&card.id);
            if card_eval.is_some_and(|ce| matches!(ce.status, CardStatus::Muted)) {
                continue;
            }
            let Some(model) = &card.model else {
                continue;
            };

            let mut candidate_symbols: BTreeSet<String> = model.symbols.keys().cloned().collect();
            let active_tab_id = card_eval
                .and_then(|ce| ce.active_tab.as_deref())
                .unwrap_or(&model.active_tab);
            if let Some(tab) = model
                .tabs
                .iter()
                .find(|t| t.id == active_tab_id)
                .or_else(|| model.tabs.first())
            {
                collect_tab_candidate_symbols(tab, &mut candidate_symbols);
            }
            if let Some(ce) = card_eval {
                for sym in ce.symbols.keys() {
                    candidate_symbols.insert(sym.clone());
                }
            }

            for sym in candidate_symbols {
                let dst_info = model
                    .symbols
                    .get(&sym)
                    .and_then(|meta| meta.unit.as_deref())
                    .and_then(resolve_meta_unit)
                    .or_else(|| {
                        card_eval
                            .and_then(|ce| ce.symbols.get(&sym))
                            .and_then(resolve_eval_unit)
                    });

                match (src_constraint, dst_info) {
                    (Some((src_dim, src_abs)), Some((dst_dim, dst_abs, dst_unit))) => {
                        let candidate = PortCandidate {
                            card_id: card.id.clone(),
                            symbol: sym,
                            unit: dst_unit,
                        };
                        if src_dim.same(dst_dim) && src_abs == dst_abs {
                            compatible.push(candidate);
                        } else {
                            incompatible.push(candidate);
                        }
                    }
                    (_, dst_info) => {
                        compatible.push(PortCandidate {
                            card_id: card.id.clone(),
                            symbol: sym,
                            unit: dst_info.map(|(_, _, u)| u).unwrap_or_default(),
                        });
                    }
                }
            }
        }

        PortCompatibility {
            source_unit,
            compatible,
            incompatible,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{
        Card, Command, CommandBatch, ModelLayer, SymbolMeta, Tab, TabFidelity,
    };

    fn make_model_card(
        id: &str,
        lines: &[&str],
        symbols: BTreeMap<String, SymbolMeta>,
        muted: bool,
    ) -> Card {
        Card {
            id: id.to_string(),
            parent_id: None,
            name: id.to_string(),
            revision: 0,
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: 240.0,
                height: 160.0,
            },
            planes: manifold_protocol::default_planes(),
            tags: Vec::new(),
            muted,
            count: 1.0,
            active_count: None,
            visual: None,
            model: Some(ModelLayer {
                tabs: vec![Tab {
                    id: "main".to_string(),
                    name: "Main".to_string(),
                    fidelity: TabFidelity::Equations,
                    lines: lines.iter().map(|s| (*s).to_string()).collect(),
                    note: None,
                }],
                active_tab: "main".to_string(),
                symbols,
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: Vec::new(),
            metadata: BTreeMap::new(),
        }
    }

    #[test]
    fn compatible_ports_classifies_dimensions_temperatures_and_unconstrained() {
        let mut engine = WasmEngine::new("test-ports");

        let src_card = make_model_card(
            "src",
            &["P_out = 40 kW", "T_hot = 80 °C"],
            BTreeMap::new(),
            false,
        );

        let mut dst_meta = BTreeMap::new();
        dst_meta.insert(
            "P_declared".to_string(),
            SymbolMeta {
                unit: Some("kW".to_string()),
                ..SymbolMeta::default()
            },
        );
        let dst_card = make_model_card(
            "dst",
            &[
                "P_in = 10 kW",
                "m_load = 50 kg",
                "P_sum = P_free + 5 kW",
                "T_abs = 25 °C",
                "dT = 10 K",
            ],
            dst_meta,
            false,
        );

        let muted_card = make_model_card("muted", &["P_muted = 10 kW"], BTreeMap::new(), true);

        let batch = CommandBatch {
            summary: Some("add cards".to_string()),
            expected_revision: 0,
            commands: vec![
                Command::AddCard {
                    card: src_card,
                    alias: None,
                },
                Command::AddCard {
                    card: dst_card,
                    alias: None,
                },
                Command::AddCard {
                    card: muted_card,
                    alias: None,
                },
            ],
        };
        engine.graph.apply_batch(&batch).expect("apply batch");

        let power = engine.compatible_ports_data("src", "P_out");
        assert_eq!(power.source_unit, "W");
        // Muted and self cards are excluded.
        assert!(power.compatible.iter().all(|c| c.card_id == "dst"));
        assert!(power.incompatible.iter().all(|c| c.card_id == "dst"));

        assert!(power
            .compatible
            .iter()
            .any(|c| c.symbol == "P_in" && c.unit == "W"));
        assert!(power
            .compatible
            .iter()
            .any(|c| c.symbol == "P_declared" && c.unit == "kW"));
        assert!(power
            .compatible
            .iter()
            .any(|c| c.symbol == "P_free" && c.unit.is_empty()));
        assert!(power
            .incompatible
            .iter()
            .any(|c| c.symbol == "m_load" && c.unit == "kg"));

        let temp = engine.compatible_ports_data("src", "T_hot");
        assert_eq!(temp.source_unit, "°C");
        assert!(temp
            .compatible
            .iter()
            .any(|c| c.symbol == "T_abs" && c.unit == "°C"));
        assert!(temp
            .incompatible
            .iter()
            .any(|c| c.symbol == "dT" && c.unit == "K"));
    }

    #[test]
    fn transparent_zip_and_canonical_json_load_and_export_with_celsius() {
        let mut engine = WasmEngine::new("thermal-bridge");
        let card = make_model_card(
            "therm",
            &[
                "T_amb = 25 °C",
                "T_cold = -40 °C",
                "dT = 10 K",
                "P_heat = 2.5 kW",
                "T_amb <= 60 °C",
            ],
            BTreeMap::from([(
                "P_heat".to_string(),
                SymbolMeta {
                    unit: Some("kW".to_string()),
                    rollup: Some(manifold_protocol::RollupKind::Sum),
                    ..SymbolMeta::default()
                },
            )]),
            false,
        );
        engine
            .graph
            .apply_batch(&CommandBatch {
                summary: Some("add thermal card".to_string()),
                expected_revision: 0,
                commands: vec![
                    Command::AddCard { card, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "hot".to_string(),
                            name: "Hot Case".to_string(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([(
                                "therm.T_amb".to_string(),
                                "75 °C".to_string(),
                            )]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: Vec::new(),
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: Vec::new(),
                            added_links: Vec::new(),
                        },
                    },
                ],
            })
            .expect("apply batch");

        // 1. Canonical JSON save + transparent reload via from_workspace_bytes_inner
        let canonical_json = engine.graph.save_canonical_json().expect("save json");
        let from_json =
            WasmEngine::from_workspace_bytes_inner(canonical_json.as_bytes()).expect("load json");
        assert_eq!(from_json.graph.document(), engine.graph.document());

        // 2. ZIP save + transparent reload via from_workspace_bytes_inner
        let zip_bytes = engine.graph.save_archive().expect("save zip");
        let from_zip = WasmEngine::from_workspace_bytes_inner(&zip_bytes).expect("load zip");
        assert_eq!(from_zip.graph.document(), engine.graph.document());

        // 3. Markdown export (nominal & scoped case)
        let md_nominal = engine.export_markdown(None);
        assert!(md_nominal.contains("# Manifold Design Review Report: thermal-bridge"));
        assert!(md_nominal.contains("1/1 passing"));
        assert!(md_nominal.contains("25 °C"));

        let md_hot = engine.export_markdown(Some("hot".to_string()));
        assert!(md_hot.contains("0/1 passing"));
        assert!(md_hot.contains("75 °C"));

        // 4. CSV export must emit °C numeric values (25 and -40), NOT Kelvin (298.15 / 233.15)
        let csv = engine.export_csv(None);
        assert!(
            csv.contains("therm,therm,,false,symbol,T_amb,25,°C,25 °C"),
            "Expected °C reading 25 in CSV, got:\n{csv}"
        );
        assert!(
            csv.contains("therm,therm,,false,symbol,T_cold,-40,°C,-40 °C"),
            "Expected °C reading -40 in CSV, got:\n{csv}"
        );
        assert!(
            csv.contains("therm,therm,,false,symbol,dT,10,K,10 K"),
            "Expected relative K reading 10 in CSV, got:\n{csv}"
        );
        assert!(
            !csv.contains("298.15"),
            "CSV must not leak Kelvin 298.15 for °C symbol:\n{csv}"
        );
    }

    #[test]
    fn unit_safe_sweep_solve_for_and_feasible_map_2d() {
        let mut engine = WasmEngine::new("unit-safe-explore");
        let card = make_model_card(
            "pwr",
            &[
                "P_supply = 50 kW",
                "P_load = 30 kW",
                "P_margin = P_supply - P_load",
                "P_supply >= P_load",
                "T_core = 25 °C",
                "T_core <= 100 °C",
            ],
            BTreeMap::new(),
            false,
        );
        engine
            .graph
            .apply_batch(&CommandBatch {
                summary: Some("add power & thermal card".to_string()),
                expected_revision: 0,
                commands: vec![Command::AddCard { card, alias: None }],
            })
            .expect("apply batch");

        // 1. Unit-safe log-scale sweep in kW: [10, 100] kW -> geometric midpoint = sqrt(1000) kW
        let sw = engine
            .sweep_data("pwr", "P_load", 10.0, 100.0, 3, Some("kW"), true)
            .expect("sweep in kW");
        assert_eq!(sw.input_unit, "kW");
        assert_eq!(sw.x_values.len(), 3);
        assert!((sw.x_values[0] - 10.0).abs() < 1e-9);
        assert!((sw.x_values[1] - 1000.0_f64.sqrt()).abs() < 1e-9);
        assert!((sw.x_values[2] - 100.0).abs() < 1e-9);
        // At 10 kW and ~31.6 kW both gates pass (2); at 100 kW power gate fails (1).
        assert_eq!(sw.passing_gates, vec![2, 2, 1]);
        for v in sw.series.values() {
            if let Value::AxisSeries { x_unit, x_values, .. } = v {
                assert_eq!(x_unit.as_deref(), Some("kW"));
                assert_eq!(x_values, &sw.x_values);
            }
        }

        // Dimension mismatch in sweep is rejected cleanly
        assert!(engine
            .sweep_data("pwr", "P_load", 10.0, 100.0, 3, Some("kg"), false)
            .is_err());

        // Affine °F sweep: [68 °F, 248 °F] = [20 °C, 120 °C] crosses 100 °C gate
        let sw_f = engine
            .sweep_data("pwr", "T_core", 68.0, 248.0, 3, Some("°F"), false)
            .expect("sweep in °F");
        assert_eq!(sw_f.input_unit, "°F");
        assert!((sw_f.x_values[0] - 68.0).abs() < 1e-9);
        assert!((sw_f.x_values[2] - 248.0).abs() < 1e-9);
        assert_eq!(sw_f.passing_gates, vec![2, 2, 1]);

        // 2. Unit-safe solve_for in kW and MW
        let sol_kw = engine
            .solve_for_data("pwr", 3, "pwr", "P_load", 10.0, 100.0, Some("kW"))
            .expect("solve in kW");
        assert!(sol_kw.base.converged);
        assert!(
            (sol_kw.base.input_value - 50_000.0).abs() < 1e-2,
            "expected ~50000 W, got {}",
            sol_kw.base.input_value
        );
        assert!(
            (sol_kw.solution_in_unit.unwrap() - 50.0).abs() < 1e-5,
            "expected ~50 kW, got {:?}",
            sol_kw.solution_in_unit
        );
        assert_eq!(sol_kw.solution_unit.as_deref(), Some("kW"));
        assert_eq!(sol_kw.solution_display, "50 kW");

        let sol_mw = engine
            .solve_for_data("pwr", 3, "pwr", "P_load", 0.01, 0.1, Some("MW"))
            .expect("solve in MW");
        assert!(sol_mw.base.converged);
        assert!(
            (sol_mw.solution_in_unit.unwrap() - 0.05).abs() < 1e-6,
            "expected ~0.05 MW, got {:?}",
            sol_mw.solution_in_unit
        );
        assert_eq!(sol_mw.solution_display, "0.05 MW");

        // Affine °F solve_for: T_core <= 100 °C -> boundary at 212 °F
        let sol_f = engine
            .solve_for_data("pwr", 5, "pwr", "T_core", 68.0, 300.0, Some("°F"))
            .expect("solve in °F");
        assert!(sol_f.base.converged);
        assert!((sol_f.solution_in_unit.unwrap() - 212.0).abs() < 1e-4);
        assert_eq!(sol_f.solution_display, "212 °F");

        // 3. Unit-safe feasible_map_2d with xUnit/yUnit
        let map = engine
            .feasible_map_2d_data(FeasibleMap2DOptions {
                x_card_id: Some("pwr".to_string()),
                x_symbol: Some("P_supply".to_string()),
                x_min: Some(20.0),
                x_max: Some(80.0),
                x_unit: Some("kW".to_string()),
                y_card_id: Some("pwr".to_string()),
                y_symbol: Some("P_load".to_string()),
                y_min: Some(10.0),
                y_max: Some(70.0),
                y_unit: Some("kW".to_string()),
                resolution: Some(5),
                case_ids: None,
                muted_gates: BTreeMap::new(),
            })
            .expect("feasible_map_2d in kW");
        assert_eq!(map.resolution, 5);
        assert!((map.x_values[0] - 20_000.0).abs() < 1e-6);
        assert!((map.x_values[4] - 80_000.0).abs() < 1e-6);
        assert!((map.y_values[0] - 10_000.0).abs() < 1e-6);
        assert!((map.y_values[4] - 70_000.0).abs() < 1e-6);
        assert!(engine
            .feasible_map_2d_data(FeasibleMap2DOptions {
                x_card_id: Some("pwr".to_string()),
                x_symbol: Some("P_supply".to_string()),
                x_min: Some(10.0),
                x_max: Some(20.0),
                x_unit: Some("kg".to_string()),
                ..FeasibleMap2DOptions::default()
            })
            .is_err());
    }

    #[test]
    fn unit_conversion_formatting_and_common_units() {
        let engine = WasmEngine::new("units-test");

        let kw = convert_quantity_data(34_000.0, "W", "kW", false).expect("W -> kW");
        assert!((kw.value - 34.0).abs() < 1e-12);
        assert!((kw.si_value - 34_000.0).abs() < 1e-12);
        assert_eq!(kw.formatted, "34 kW");

        let c_from_k = convert_quantity_data(298.15, "K", "°C", true).expect("K abs -> °C");
        assert!((c_from_k.value - 25.0).abs() < 1e-12);
        assert_eq!(c_from_k.formatted, "25 °C");
        assert!(c_from_k.absolute);

        let f_from_c = convert_quantity_data(25.0, "°C", "°F", true).expect("°C -> °F");
        assert!((f_from_c.value - 77.0).abs() < 1e-12);
        assert_eq!(f_from_c.formatted, "77 °F");

        // Relative K cannot convert to absolute °C
        assert!(convert_quantity_data(10.0, "K", "°C", false).is_err());
        // Dimension mismatch fails cleanly
        assert!(convert_quantity_data(10.0, "kW", "kg", false).is_err());

        assert_eq!(format_in_unit_data(298.15, "°C", true).unwrap(), "25 °C");
        assert_eq!(format_in_unit_data(298.15, "°F", true).unwrap(), "77 °F");
        assert_eq!(format_in_unit_data(34_000.0, "kW", false).unwrap(), "34 kW");
        assert_eq!(format_in_unit_data(0.75, "1", false).unwrap(), "0.75");
        assert!(format_in_unit_data(10.0, "°C", false).is_err());

        let units: Vec<String> =
            serde_json::from_str(&engine.common_units_json()).expect("common units json");
        assert!(units.len() > 20);
        assert!(units.contains(&"kW".to_string()));
        assert!(units.contains(&"degC".to_string()));
    }

    #[test]
    fn sequence_step_evaluation_and_pareto_maximize() {
        let mut engine = WasmEngine::new("seq-pareto");
        let card = make_model_card(
            "pwr",
            &[
                "P_in = 20 W",
                "P_load = 30 W",
                "P_net = P_in - P_load",
                "P_in >= P_load",
            ],
            BTreeMap::from([(
                "P_in".to_string(),
                SymbolMeta {
                    rollup: Some(manifold_protocol::RollupKind::Sum),
                    ..SymbolMeta::default()
                },
            )]),
            false,
        );
        engine
            .graph
            .apply_batch(&CommandBatch {
                summary: Some("add sequence card".to_string()),
                expected_revision: 0,
                commands: vec![
                    Command::AddCard { card, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "boost".to_string(),
                            name: "Boost".to_string(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([("pwr.P_in".to_string(), "50 W".to_string())]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: Vec::new(),
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: Vec::new(),
                            added_links: Vec::new(),
                        },
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "mission".to_string(),
                            name: "Mission Seq".to_string(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Sequence {
                                steps: vec![
                                    manifold_protocol::SequenceStep {
                                        case_id: "nominal".to_string(),
                                        duration_s: 10.0,
                                        label: Some("Dip".to_string()),
                                    },
                                    manifold_protocol::SequenceStep {
                                        case_id: "boost".to_string(),
                                        duration_s: 10.0,
                                        label: Some("Recover".to_string()),
                                    },
                                ],
                            },
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: Vec::new(),
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: Vec::new(),
                            added_links: Vec::new(),
                        },
                    },
                ],
            })
            .expect("apply batch");

        let step0: manifold_protocol::EvaluatedSnapshot =
            serde_json::from_str(&engine.evaluate_sequence_step_json("mission", 0))
                .expect("step 0 json");
        assert_eq!(step0.passing_gates, 0);
        let Value::Scalar { value: e0, .. } = step0.cards["pwr"].symbols["E_net"].value else {
            panic!("expected scalar E_net at step 0");
        };
        assert!((e0 - (-100.0)).abs() < 1e-9);

        let step1: manifold_protocol::EvaluatedSnapshot =
            serde_json::from_str(&engine.evaluate_sequence_step_json("mission", 1))
                .expect("step 1 json");
        assert_eq!(step1.passing_gates, 1);
        let Value::Scalar { value: e1, .. } = step1.cards["pwr"].symbols["E_net"].value else {
            panic!("expected scalar E_net at step 1");
        };
        assert!((e1 - 100.0).abs() < 1e-9);

        // Pareto explore with maximize=true vs maximize=false
        let p_min: manifold_protocol::ParetoResult = serde_json::from_str(
            &engine
                .pareto_explore_json(None, Some("P_in".to_string()), Some(false))
                .expect("pareto min"),
        )
        .expect("parse pareto min");
        let p_max: manifold_protocol::ParetoResult = serde_json::from_str(
            &engine
                .pareto_explore_json(None, Some("P_in".to_string()), Some(true))
                .expect("pareto max"),
        )
        .expect("parse pareto max");
        assert_eq!(p_min.objective_symbol, "P_in");
        assert_eq!(p_max.objective_symbol, "P_in");
        assert!(p_max.evaluated_count > 0);
    }

    #[test]
    fn compatible_units_for_value_and_compound_conversions() {
        let engine = WasmEngine::new("units-menu");

        // Torque: 212.5 Nm -> includes Nm and lbf*ft with accurate converted values
        let raw = engine.compatible_units_for_value_json(212.5, "Nm", false);
        let parsed: Vec<serde_json::Value> = serde_json::from_str(&raw).expect("valid json");
        let nm = parsed
            .iter()
            .find(|v| v["unit"] == "Nm")
            .expect("Nm candidate");
        assert!((nm["value"].as_f64().unwrap() - 212.5).abs() < 1e-9);
        assert_eq!(nm["formatted"], "212.5 Nm");

        let lbfft = parsed
            .iter()
            .find(|v| v["unit"] == "lbf*ft")
            .expect("lbf*ft candidate");
        let expected_lbfft = 212.5 / (0.45359237 * 9.80665 * 0.3048);
        assert!((lbfft["value"].as_f64().unwrap() - expected_lbfft).abs() < 1e-6);
        assert!(lbfft["formatted"].as_str().unwrap().contains("lbf·ft"));

        // Absolute temperature: 298.15 K (25 °C) -> degC, degF, K
        let temp_raw = engine.compatible_units_for_value_json(298.15, "°C", true);
        let temp_parsed: Vec<serde_json::Value> =
            serde_json::from_str(&temp_raw).expect("valid temp json");
        assert_eq!(temp_parsed.len(), 3);
        assert_eq!(temp_parsed[0]["unit"], "degC");
        assert_eq!(temp_parsed[0]["formatted"], "25 °C");
        assert_eq!(temp_parsed[1]["unit"], "degF");
        assert_eq!(temp_parsed[1]["formatted"], "77 °F");
        assert_eq!(temp_parsed[2]["unit"], "K");

        // Dimensionless returns []
        assert_eq!(engine.compatible_units_for_value_json(42.0, "", false), "[]");
        assert_eq!(engine.compatible_units_for_value_json(42.0, "1", false), "[]");

        // Compound conversions via convert_quantity_data
        let c1 = convert_quantity_data(100.0, "Nm", "lbf*ft", false).unwrap();
        assert!((c1.value - 100.0 / (0.45359237 * 9.80665 * 0.3048)).abs() < 1e-6);
        let c2 = convert_quantity_data(36.0, "km/h", "m/s", false).unwrap();
        assert!((c2.value - 10.0).abs() < 1e-12);
        let c3 = convert_quantity_data(1.0, "kW", "BTU/h", false).unwrap();
        assert!((c3.value - 3600.0 * 1000.0 / 1055.05585262).abs() < 1e-6);
        let c4 = convert_quantity_data(0.25, "Nm/A", "V/(rad/s)", false).unwrap();
        assert!((c4.value - 0.25).abs() < 1e-12);
    }

    #[test]
    fn compare_cases_json_reflects_live_scrubbed_overrides_across_cases() {
        let mut engine = WasmEngine::new("compare-scrub");
        let card = make_model_card(
            "pwr",
            &[
                "P_supply = 50 kW",
                "P_load = 30 kW",
                "P_margin = P_supply - P_load",
                "P_supply >= P_load",
            ],
            BTreeMap::new(),
            false,
        );
        engine
            .graph
            .apply_batch(&CommandBatch {
                summary: Some("add card and cases".to_string()),
                expected_revision: 0,
                commands: vec![
                    Command::AddCard { card, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "high_supply".to_string(),
                            name: "High Supply".to_string(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([(
                                "pwr.P_supply".to_string(),
                                "80 kW".to_string(),
                            )]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: Vec::new(),
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: Vec::new(),
                            added_links: Vec::new(),
                        },
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "pinned_load".to_string(),
                            name: "Pinned Load".to_string(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([(
                                "pwr.P_load".to_string(),
                                "20 kW".to_string(),
                            )]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: Vec::new(),
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: Vec::new(),
                            added_links: Vec::new(),
                        },
                    },
                ],
            })
            .expect("apply batch");

        let rev_before = engine.graph.revision();

        // Baseline compare without overrides: all cases pass the power gate (1/1).
        let base_json = engine
            .compare_cases_json(None, None)
            .expect("baseline compare");
        let base: manifold_protocol::CompareMatrix =
            serde_json::from_str(&base_json).expect("parse baseline matrix");
        let col_idx = |m: &manifold_protocol::CompareMatrix, id: &str| {
            m.columns
                .iter()
                .position(|c| c.case_id == id)
                .expect("case column")
        };
        assert_eq!(base.columns[col_idx(&base, "nominal")].passing_gates, 1);
        assert_eq!(base.columns[col_idx(&base, "high_supply")].passing_gates, 1);
        assert_eq!(base.columns[col_idx(&base, "pinned_load")].passing_gates, 1);

        // Live scrub P_load -> 60 kW:
        // - nominal (P_supply = 50 kW) now sees P_load = 60 kW -> P_margin = -10 kW, gate fails (0/1)
        // - high_supply (P_supply = 80 kW) sees P_load = 60 kW -> P_margin = 20 kW, gate passes (1/1)
        // - pinned_load explicitly overrides pwr.P_load = 20 kW -> keeps P_margin = 30 kW, gate passes (1/1)
        let overrides = r#"[{"cardId":"pwr","symbol":"P_load","value":60,"unit":"kW"}]"#;
        let scrubbed_json = engine
            .compare_cases_json(None, Some(overrides.to_string()))
            .expect("scrubbed compare");
        let scrubbed: manifold_protocol::CompareMatrix =
            serde_json::from_str(&scrubbed_json).expect("parse scrubbed matrix");

        let nom_col = col_idx(&scrubbed, "nominal");
        let high_col = col_idx(&scrubbed, "high_supply");
        let pin_col = col_idx(&scrubbed, "pinned_load");

        assert_eq!(scrubbed.columns[nom_col].passing_gates, 0);
        assert_eq!(scrubbed.columns[high_col].passing_gates, 1);
        assert_eq!(scrubbed.columns[pin_col].passing_gates, 1);

        let margin_row = scrubbed
            .rows
            .iter()
            .find(|r| r.label.contains("P_margin"))
            .expect("P_margin row");
        assert_eq!(margin_row.cells[nom_col].value, Some(-10_000.0));
        assert_eq!(margin_row.cells[high_col].value, Some(20_000.0));
        assert_eq!(margin_row.cells[pin_col].value, Some(30_000.0));

        // Document and revision remain untouched (transient preview only).
        assert_eq!(engine.graph.revision(), rev_before);
        let original_lines = &engine.graph.document().cards["pwr"]
            .model
            .as_ref()
            .unwrap()
            .tabs[0]
            .lines;
        assert_eq!(original_lines[1], "P_load = 30 kW");
    }
}
