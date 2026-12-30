//! WebAssembly bridge (`wasm-bindgen`) for running the Manifold v2 Rust engine in browsers & Node.

use manifold_eval::{evaluate_document, prepare_edit};
use manifold_graph::GraphEngine;
use manifold_protocol::{CommandBatch, DispatchResponse, Rect};
use manifold_spatial::{route_all_wires, SpatialIndex};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct WasmEngine {
    graph: GraphEngine,
    spatial: SpatialIndex,
}

#[wasm_bindgen]
impl WasmEngine {
    #[wasm_bindgen(constructor)]
    pub fn new(doc_id: &str) -> Self {
        let graph = GraphEngine::new(doc_id);
        let spatial = SpatialIndex::from_document(graph.document());
        Self { graph, spatial }
    }

    #[wasm_bindgen(js_name = fromArchive)]
    pub fn from_archive(bytes: &[u8]) -> Result<WasmEngine, JsValue> {
        let graph = GraphEngine::load_archive(bytes).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let spatial = SpatialIndex::from_document(graph.document());
        Ok(Self { graph, spatial })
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

    #[wasm_bindgen(js_name = evaluateJson)]
    pub fn evaluate_json(&self, corner_id: Option<String>) -> Result<String, JsValue> {
        let snap = evaluate_document(self.graph.document(), corner_id.as_deref());
        serde_json::to_string(&snap).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen(js_name = dispatchBatchJson)]
    pub fn dispatch_batch_json(&mut self, batch_json: &str) -> Result<String, JsValue> {
        let batch: CommandBatch =
            serde_json::from_str(batch_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
        let res = self
            .graph
            .apply_batch(&batch)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        self.spatial = SpatialIndex::from_document(self.graph.document());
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

    #[wasm_bindgen(js_name = routeWiresJson)]
    pub fn route_wires_json(&self) -> Result<String, JsValue> {
        let wires = route_all_wires(self.graph.document());
        serde_json::to_string(&wires).map_err(|e| JsValue::from_str(&e.to_string()))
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
