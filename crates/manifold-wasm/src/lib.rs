//! WebAssembly bridge (`wasm-bindgen`) for running the Manifold v2 `Card + Link + Case` engine.

use std::collections::{BTreeMap, BTreeSet};

use manifold_eval::{
    evaluate_active, evaluate_compare_matrix, evaluate_document_with_plugins,
    evaluate_with_overrides, prepare_edit, sensitivity, solve_for, sweep, PluginResultStore,
};
use manifold_graph::GraphEngine;
use manifold_protocol::{
    CardStatus, Case, CaseId, CaseKind, CaseStatus, CommandBatch, DispatchResponse,
    PluginEvalResponse, Rect, SymbolEval, Tab, Value,
};
use manifold_spatial::{route_all_links, SpatialIndex};
use manifold_units::{is_known_unit, parse_unit_expression, Dimension, Quantity};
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
    active_counts: BTreeMap<String, f64>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct FeasibleMap2DOptions {
    x_card_id: Option<String>,
    x_symbol: Option<String>,
    x_min: Option<f64>,
    x_max: Option<f64>,
    y_card_id: Option<String>,
    y_symbol: Option<String>,
    y_min: Option<f64>,
    y_max: Option<f64>,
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

    #[wasm_bindgen(js_name = fromArchive)]
    pub fn from_archive(bytes: &[u8]) -> Result<WasmEngine, JsValue> {
        let graph =
            GraphEngine::load_archive(bytes).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let spatial = SpatialIndex::from_document(graph.document());
        Ok(Self {
            graph,
            spatial,
            plugins: PluginResultStore::new(),
        })
    }

    #[wasm_bindgen(js_name = saveArchive)]
    pub fn save_archive(&self) -> Result<Vec<u8>, JsValue> {
        self.graph
            .save_archive()
            .map_err(|e| JsValue::from_str(&e.to_string()))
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

    /// Lazy Compare Matrix evaluation across selected (or all) Cases.
    #[wasm_bindgen(js_name = compareCasesJson)]
    pub fn compare_cases_json(&self, case_ids_json: Option<String>) -> Result<String, JsValue> {
        let parsed: Option<Vec<CaseId>> = match case_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let matrix =
            evaluate_compare_matrix(self.graph.document(), parsed.as_deref(), &self.plugins);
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
    pub fn sweep_json(
        &self,
        input_card_id: &str,
        input_symbol: &str,
        min: f64,
        max: f64,
        steps: u32,
    ) -> Result<String, JsValue> {
        let res = sweep(
            self.graph.document(),
            input_card_id,
            input_symbol,
            min,
            max,
            steps as usize,
            None,
        );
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
    ) -> Result<String, JsValue> {
        let res = solve_for(
            self.graph.document(),
            gate_card_id,
            gate_line_idx,
            input_card_id,
            input_symbol,
            min,
            max,
            None,
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = paretoExploreJson)]
    pub fn pareto_explore_json(
        &self,
        case_ids_json: Option<String>,
        objective_symbol: Option<String>,
    ) -> Result<String, JsValue> {
        let parsed: Option<Vec<CaseId>> = match case_ids_json {
            Some(s) if !s.trim().is_empty() => {
                Some(serde_json::from_str(&s).map_err(|e| JsValue::from_str(&e.to_string()))?)
            }
            _ => None,
        };
        let res = manifold_eval::pareto_explore_with_plugins(
            self.graph.document(),
            parsed.as_deref(),
            objective_symbol.as_deref(),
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
        let res = manifold_eval::feasible_map_2d_with_plugins(
            self.graph.document(),
            opts.x_card_id.as_deref(),
            opts.x_symbol.as_deref(),
            opts.x_min,
            opts.x_max,
            opts.y_card_id.as_deref(),
            opts.y_symbol.as_deref(),
            opts.y_min,
            opts.y_max,
            opts.resolution,
            opts.case_ids.as_deref(),
            &self.plugins,
        );
        serde_json::to_string(&res).map_err(|e| JsValue::from_str(&e.to_string()))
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

    /// Evaluates any candidate `Case` overlay (Pareto, 2D Map, Back-Solve, Stress Test)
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
}
