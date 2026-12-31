//! WebAssembly bridge (`wasm-bindgen`) for running the Manifold v2 `Card + Link + Case` engine.

use std::collections::BTreeMap;

use manifold_eval::{
    evaluate_active, evaluate_compare_matrix, evaluate_document_with_plugins,
    evaluate_with_overrides, prepare_edit, sensitivity, solve_for, sweep, PluginResultStore,
};
use manifold_graph::GraphEngine;
use manifold_protocol::{
    Case, CaseId, CaseKind, CaseStatus, CommandBatch, DispatchResponse, PluginEvalResponse, Rect,
};
use manifold_spatial::{route_all_links, SpatialIndex};
use manifold_units::Quantity;
use serde::Deserialize;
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
