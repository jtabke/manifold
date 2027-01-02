//! Universal MCP Server (`manifold mcp`) over JSON-RPC 2.0 stdio.
//! Exposes 5 orthogonal tools with total `tools/list` schema strictly < 6 KB,
//! full JSON-RPC 2.0 compliance, live `manifoldd` proposal routing, and registry-gated plugins.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use manifold_eval::{
    evaluate_document_with_plugins, prepare_edit_with_plugins, resolve_plugin_card_inputs,
    sensitivity, solve_for, sweep_with_scale, PluginResultStore,
};
use manifold_graph::GraphEngine;
use manifold_protocol::{CardStatus, CommandBatch, PluginEvalResponse, Value};
use manifold_units::Quantity;
use serde_json::{json, Value as JsonValue};

use crate::plugin_host::{describe_plugin, run_plugin_cached, PluginRegistry};
use crate::storage::{file_fingerprint, load_workspace, local_http_request, save_workspace};

pub struct McpContext {
    pub engine: GraphEngine,
    pub file_path: Option<PathBuf>,
    pub last_fingerprint: Option<(SystemTime, u64)>,
    pub daemon_url: Option<String>,
    pub daemon_token: Option<String>,
    pub allow_direct_apply: bool,
    pub plugin_registry: PluginRegistry,
    pub daemon_registered_plugins: Vec<String>,
    pub plugin_cache: PluginResultStore,
}

impl McpContext {
    pub fn new(engine: GraphEngine, file_path: Option<PathBuf>) -> Self {
        let last_fingerprint = file_path.as_deref().and_then(file_fingerprint);
        Self {
            engine,
            file_path,
            last_fingerprint,
            daemon_url: None,
            daemon_token: None,
            allow_direct_apply: false,
            plugin_registry: PluginRegistry::default(),
            daemon_registered_plugins: Vec::new(),
            plugin_cache: PluginResultStore::new(),
        }
    }

    fn effective_registered_plugins(&self) -> Vec<String> {
        let mut all: BTreeSet<String> = self
            .plugin_registry
            .ids()
            .into_iter()
            .map(str::to_string)
            .collect();
        for id in &self.daemon_registered_plugins {
            all.insert(id.clone());
        }
        all.into_iter().collect()
    }

    fn sync_from_source(&mut self) -> Result<Vec<JsonValue>, String> {
        if let Some(url) = self.daemon_url.clone() {
            let (status, bytes) =
                local_http_request(&url, "GET", "/api/archive", self.daemon_token.as_deref(), None)?;
            if status != 200 {
                return Err(format!("manifoldd GET /api/archive returned HTTP {status}"));
            }
            self.engine = GraphEngine::load_archive(&bytes).map_err(|e| e.to_string())?;
            let (st2, state_bytes) =
                local_http_request(&url, "GET", "/api/state", self.daemon_token.as_deref(), None)?;
            if st2 == 200 {
                if let Ok(v) = serde_json::from_slice::<JsonValue>(&state_bytes) {
                    if let Some(obj) = v.get("pluginResults").and_then(JsonValue::as_object) {
                        for (h, raw) in obj {
                            if let Ok(resp) = serde_json::from_value::<PluginEvalResponse>(raw.clone()) {
                                self.plugin_cache.insert(h.clone(), resp);
                            }
                        }
                    }
                    if let Some(arr) = v.get("registeredPlugins").and_then(JsonValue::as_array) {
                        self.daemon_registered_plugins = arr
                            .iter()
                            .filter_map(JsonValue::as_str)
                            .map(str::to_string)
                            .collect();
                    }
                    if let Some(arr) = v.get("proposals").and_then(JsonValue::as_array) {
                        return Ok(arr.clone());
                    }
                }
            }
            return Ok(Vec::new());
        }
        if let Some(path) = self.file_path.as_deref() {
            let fp = file_fingerprint(path);
            if fp.is_some() && fp != self.last_fingerprint {
                self.engine = load_workspace(path)?;
                self.last_fingerprint = fp;
            }
        }
        Ok(Vec::new())
    }
}

/// Compact 5-tool MCP manifest strictly under the 6 KB schema budget.
pub fn mcp_tools_list() -> JsonValue {
    let cap = json!({
        "name": "capabilities",
        "description": "Get authoritative Manifold Card+Link+Case schemas and JSON examples by topic.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "topic": { "type": "string", "enum": ["commands", "card", "link", "case", "explore"] }
            }
        }
    });
    let inspect = json!({
        "name": "inspect_graph",
        "description": "Read revision, Cards, Links, Cases, gates and equations. Check constraintHealth for ungroundedHardGates and mutedGates, then explore with action audit.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "cardIds": { "type": "array", "items": { "type": "string" } },
                "caseIds": { "type": "array", "items": { "type": "string" } },
                "tag": { "type": "string" },
                "include": {
                    "type": "array",
                    "items": { "type": "string", "enum": ["summary", "equations", "links", "cases", "compareMatrix", "assets", "data", "sketch"] }
                }
            }
        }
    });
    let prepare = json!({
        "name": "prepare_edit",
        "description": "After audit and verification, propose a CommandBatch for review. Check diff.changeClasses, gate deltas and issues. Never mute or relax verified gates without human authorization. Stages in manifoldd when connected.",
        "inputSchema": {
            "type": "object",
            "required": ["batch"],
            "properties": {
                "batch": {
                    "type": "object",
                    "required": ["expectedRevision", "commands"],
                    "properties": {
                        "expectedRevision": { "type": "integer" },
                        "summary": { "type": "string" },
                        "commands": { "type": "array", "items": { "type": "object" } }
                    }
                },
                "apply": { "type": "boolean", "description": "Apply directly only in standalone or --allow-direct-apply mode." }
            }
        }
    });
    let explore = json!({
        "name": "explore",
        "description": "Run physics and layout queries. Start with action audit. Use recommendedQuestions and decisionReversals to verify ungrounded blockers with the human or a source before back_solve or sizing hardware. Then propose via prepare_edit.",
        "inputSchema": {
            "type": "object",
            "required": ["action"],
            "properties": {
                "action": { "type": "string", "enum": ["impact", "sensitivity", "sweep", "solve_for", "pareto", "feasible_map_2d", "feasible_map_3d", "back_solve", "adversarial_stress", "bound", "calibrate", "tornado", "audit", "auto_organize"] },
                "cardId": { "type": "string" },
                "cardIds": { "type": "array", "items": { "type": "string" } },
                "symbol": { "type": "string" },
                "maximize": { "type": "boolean" },
                "gateLineIndex": { "type": "integer" },
                "inputCardId": { "type": "string" },
                "inputSymbol": { "type": "string" },
                "min": { "type": "number" },
                "max": { "type": "number" },
                "unit": { "type": "string" },
                "steps": { "type": "integer" },
                "logScale": { "type": "boolean" },
                "xCardId": { "type": "string" },
                "xSymbol": { "type": "string" },
                "xMin": { "type": "number" },
                "xMax": { "type": "number" },
                "xUnit": { "type": "string" },
                "yCardId": { "type": "string" },
                "ySymbol": { "type": "string" },
                "yMin": { "type": "number" },
                "yMax": { "type": "number" },
                "yUnit": { "type": "string" },
                "resolution": { "type": "integer" },
                "relaxPct": { "type": "number" },
                "targetMarginPct": { "type": "number" },
                "maxDeltaPct": { "type": "number" },
                "targets": { "type": "array", "items": { "type": "object" } },
                "knobs": { "type": "array" },
                "caseIds": { "type": "array", "items": { "type": "string" } },
                "outputs": { "type": "array", "items": { "type": "string" } }
            }
        }
    });
    let plugin = json!({
        "name": "run_plugin",
        "description": "Describe or evaluate a registered local compute plugin (by cardId or pluginId+inputs) with SI checks and caching.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "action": { "type": "string", "enum": ["describe", "evaluate"] },
                "pluginId": { "type": "string" },
                "cardId": { "type": "string" },
                "corner": { "type": "string" },
                "inputs": { "type": "object" },
                "timeoutMs": { "type": "integer" }
            }
        }
    });
    JsonValue::Array(vec![cap, inspect, prepare, explore, plugin])
}

pub fn handle_mcp_request(req: &JsonValue, ctx: &mut McpContext) -> Option<JsonValue> {
    let method = req.get("method").and_then(JsonValue::as_str).unwrap_or("");
    if method.starts_with("notifications/") {
        return None;
    }
    let id = req.get("id")?.clone();
    let params = req.get("params").cloned().unwrap_or(json!({}));

    match method {
        "initialize" => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "manifold", "version": env!("CARGO_PKG_VERSION") }
            }
        })),
        "ping" => Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
        "tools/list" => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "tools": mcp_tools_list() }
        })),
        "tools/call" => {
            let name = params.get("name").and_then(JsonValue::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            let tool_res = match call_tool(name, &args, ctx) {
                Ok((val, is_err)) => json!({
                    "content": [{ "type": "text", "text": serde_json::to_string(&val).unwrap_or_default() }],
                    "isError": is_err
                }),
                Err(msg) => json!({
                    "content": [{ "type": "text", "text": msg }],
                    "isError": true
                }),
            };
            Some(json!({ "jsonrpc": "2.0", "id": id, "result": tool_res }))
        }
        _ => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Method not found: {method}") }
        })),
    }
}

fn capabilities_for_topic(topic: &str, ctx: &McpContext) -> JsonValue {
    match topic {
        "card" => json!({
            "topic": "card",
            "example": {
                "op": "addCard",
                "alias": "reactor",
                "card": {
                    "id": "", "name": "Reactor", "revision": 0,
                    "bounds": { "x": 100, "y": 100, "width": 280, "height": 140 },
                    "planes": [
                        { "visible": true, "opacity": 1.0 },
                        { "visible": true, "opacity": 1.0 },
                        { "visible": true, "opacity": 1.0 }
                    ],
                    "tags": ["power"], "muted": false, "count": 1.0,
                    "model": {
                        "tabs": [{ "id": "default", "name": "Default", "fidelity": { "kind": "equations" }, "lines": ["P = 10 ± 0.5 kW", "P >= 8 kW"] }],
                        "activeTab": "default", "symbols": {}, "iterative": false
                    },
                    "markup": [], "metadata": {}
                }
            },
            "symbolMeta": {
                "unit?": "string",
                "lock": "tunable|sacred",
                "role": "design|condition|assumption|limit",
                "optimize?": "minimize|maximize",
                "rollup": "sum|max|min",
                "busOp": "sum|max|min",
                "scaleBy": "none|installedCount|activeCount"
            },
            "gateMeta": {
                "tier": "hard|target|hypothesis",
                "muted": "bool",
                "provenance?": "measured|cited|plugin|estimate|target",
                "rationale?": "string"
            },
            "tabFidelityVariants": [
                { "kind": "equations" },
                { "kind": "plugin", "pluginId": "plugin.id" },
                { "kind": "linked", "cardId": "referenced-card-id" }
            ],
            "uncertaintySyntax": "x = 10 ± 0.5 kW or x = 25 mOhm ± 10%",
            "visualViewKinds": ["plot", "feasibleMap2D", "feasibleMap3D", "pareto", "tornado", "blueprint2D", "compareMatrix"],
            "sketchFrame": { "unit": "m|mm|in", "aspectLock": true, "yUp": true, "pad": 0.1, "sharedAutoFit": true },
            "sketchModifiers": ["array (linear|grid|radial, count, active?, inactiveStyle)", "mirror (x|y|xy)", "transform (tx, ty, rotDeg, scale)", "stack (x|y, gap, align)", "trim (progress, label?)", "colorize (gate?|heatmap?)"],
            "sketchMarks": ["pen", "line (arrow?)", "rect (fill?)", "circle", "arc", "path", "sampledCurve (var, from, to, samples, xExpr, yExpr, colorExpr?)", "dimension (boundsOf?)", "text ({sym})", "group (tabId?, visibleIf?, mate?, modifiers)", "handles (direct CAD scrubbers bound to cardId.symbol)"],
            "implicitSolverSyntax": "x = solve(residual_expr, x, guess_with_unit)"
        }),
        "link" => json!({
            "topic": "link",
            "example": {
                "op": "addLink",
                "link": {
                    "id": "",
                    "from": { "anchor": "symbol", "cardId": "$reactor", "symbol": "P" },
                    "to": { "anchor": "symbol", "cardId": "$bus", "symbol": "P_in" },
                    "kind": { "type": "flow" },
                    "muted": false,
                    "waypoints": []
                }
            },
            "anchorVariants": ["symbol (cardId, symbol)", "card (cardId)", "region (cardId, page, rect)"],
            "kindVariants": ["flow (label?)", "provenance (pinnedRevision, intent)"]
        }),
        "case" => json!({
            "topic": "case",
            "example": {
                "op": "upsertCase",
                "case": {
                    "id": "night", "name": "336h Night", "status": "draft",
                    "kind": { "kind": "overlay" },
                    "overrides": { "c1.T_sink": "120 K" },
                    "tabSelections": {}, "mutedCards": [], "mutedGates": {}, "activeCounts": {},
                    "addedCards": [], "addedLinks": []
                }
            },
            "statusValues": ["draft", "proposed", "adopted", "archived"],
            "kindVariants": [
                { "kind": "overlay" },
                { "kind": "sequence", "steps": [{ "caseId": "phase1", "durationS": 3600.0, "label": "Optional label" }] }
            ],
            "sequenceStateFunctions": ["state(init_expr, rate_expr)", "prev(sym, init_expr)"],
            "sequenceIntegration": "RK4 sub-stepped integration emitting <sym>_series AxisSeries with substep gate checking"
        }),
        "explore" => json!({
            "topic": "explore",
            "actions": {
                "impact": { "required": ["cardId"] },
                "sensitivity": { "required": ["cardId", "symbol"], "optional": ["caseIds"] },
                "sweep": { "required": ["cardId", "symbol", "min", "max"], "optional": ["unit", "steps", "logScale", "caseIds", "outputs"] },
                "solve_for": { "required": ["cardId", "gateLineIndex", "inputCardId", "inputSymbol", "min", "max"], "optional": ["unit", "caseIds"] },
                "pareto": { "optional": ["symbol", "maximize", "caseIds"] },
                "feasible_map_2d": { "optional": ["xCardId", "xSymbol", "xMin", "xMax", "xUnit", "yCardId", "ySymbol", "yMin", "yMax", "yUnit", "resolution", "caseIds"] },
                "feasible_map_3d": { "optional": ["xCardId", "xSymbol", "xMin", "xMax", "xUnit", "yCardId", "ySymbol", "yMin", "yMax", "yUnit", "zCardId", "zSymbol", "zMin", "zMax", "zUnit", "resolution", "caseIds"] },
                "back_solve": { "optional": ["cardId", "gateLineIndex", "targetMarginPct", "maxDeltaPct", "caseIds"] },
                "adversarial_stress": { "optional": ["caseIds"] },
                "bound": { "optional": ["cardId", "gateLineIndex", "maxBoxes", "caseIds"] },
                "calibrate": { "required": ["targets"], "optional": ["knobs", "maxDeltaPct", "caseIds"] },
                "tornado": { "optional": ["cardId", "gateLineIndex", "caseIds"] },
                "audit": { "optional": ["relaxPct", "caseIds"], "returns": "ConstraintAuditResult (loadBearing, gateRelaxations, decisionReversals, recommendedQuestions, coverage)" },
                "auto_organize": { "optional": ["cardIds"], "returns": "CommandBatch ready for prepare_edit" }
            },
            "registeredPlugins": ctx.effective_registered_plugins()
        }),
        _ => json!({
            "primitives": ["Card", "Link", "Case"],
            "topic": "commands",
            "batchEnvelope": { "expectedRevision": 0, "summary": "Short human description", "commands": [] },
            "commands": {
                "addCard": { "card": "Card", "alias?": "string (referenced as $alias in later commands)" },
                "moveCards": { "moves": [{ "cardId": "id", "x": 0, "y": 0, "width?": 280, "height?": 140 }] },
                "updateCard": { "cardId": "id", "patch": { "name?": "str", "parentId?": "id|null", "bounds?": "Rect", "visual?": "VisualLayer|null", "model?": "ModelLayer|null", "data?": "DataLayer|null" } },
                "deleteCards": { "cardIds": ["id"] },
                "setActiveTab": { "cardId": "id", "tabId": "id" },
                "upsertTab": { "cardId": "id", "tab": "Tab", "activate": true },
                "patchTabLines": { "cardId": "id", "tabId": "id", "lines": ["x = 10 kW"] },
                "removeTab": { "cardId": "id", "tabId": "id" },
                "setSymbolMeta": { "cardId": "id", "symbol": "sym", "meta": "SymbolMeta" },
                "setGateMeta": { "cardId": "id", "gateKey": "T_j<=", "meta": "GateMeta|null" },
                "setMuted": { "cardId": "id", "muted": true },
                "setTags": { "cardId": "id", "tags": ["subsystem"] },
                "setPlanes": { "cardId": "id", "planes": "PlaneState[3]" },
                "setCount": { "cardId": "id", "count": 4, "activeCount?": 3 },
                "setIterative": { "cardId": "id", "iterative": true },
                "renameSymbol": { "cardId": "id", "oldName": "old_sym", "newName": "new_sym" },
                "addLink": { "link": "Link", "alias?": "string (referenced as $alias in later commands)" },
                "updateLink": { "linkId": "id", "kind?": "LinkKind", "from?": "LinkAnchor", "to?": "LinkAnchor", "busOp?": "sum|max|min", "pinnedRevision?": "u64|null" },
                "setLinkMuted": { "linkId": "id", "muted": true },
                "deleteLinks": { "linkIds": ["id"] },
                "upsertCase": { "case": "Case" },
                "setActiveCases": { "caseIds": ["nominal"] },
                "adoptCase": { "caseId": "id" },
                "deleteCase": { "caseId": "id" },
                "attachMarkup": { "cardId": "id", "strokes": ["MarkupStroke"] },
                "clearMarkup": { "cardId": "id" },
                "setCardData": { "cardId": "id", "data": { "asset": "", "columns": [{ "name": "mass", "unit": "kg" }], "inlineCsv": "part,mass [kg]\nA,1.2\nB,2.0", "keyColumn": "part" } },
                "renameDocument": { "id": "new-doc-id" },
                "patchSketch": { "cardId": "id", "frame?": "SketchFrame", "upsert": ["SketchMark (ScalarOrExpr coords, id?)"], "remove": ["markId"], "modifiers?": ["SketchModifier"] }
            },
            "seriesAndTableFunctions": ["min(series)", "max(series)", "mean(series)", "at(series, x)", "lookup(table, keyOrIdx, col)", "interp(table, xCol, xVal, yCol)", "interp2d(table, xCol, xVal, yCol, yVal, zCol)"],
            "mathBuiltins": ["solve(residual, var, guess)", "state(init, rate)", "prev(sym, init)"],
            "registeredPlugins": ctx.effective_registered_plugins()
        }),
    }
}

fn call_tool(name: &str, args: &JsonValue, ctx: &mut McpContext) -> Result<(JsonValue, bool), String> {
    match name {
        "capabilities" => {
            let topic = args.get("topic").and_then(JsonValue::as_str).unwrap_or("commands");
            Ok((capabilities_for_topic(topic, ctx), false))
        }
        "inspect_graph" => {
            let pending_proposals = ctx.sync_from_source()?;
            let case_ids: Option<Vec<String>> = args
                .get("caseIds")
                .and_then(|v| serde_json::from_value(v.clone()).ok());
            let card_filter: Option<HashSet<String>> = args
                .get("cardIds")
                .and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok())
                .map(|v| v.into_iter().collect());
            let tag = args.get("tag").and_then(JsonValue::as_str);
            let include_vec: Vec<String> = args
                .get("include")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_else(|| vec!["summary".into(), "links".into()]);
            let include: HashSet<&str> = include_vec.iter().map(String::as_str).collect();
            let detail_cards = card_filter.is_some() || include.contains("equations");

            let doc = ctx.engine.document();
            let snap = evaluate_document_with_plugins(doc, case_ids.as_deref(), &ctx.plugin_cache);
            let cards: Vec<JsonValue> = doc
                .cards
                .values()
                .filter(|c| card_filter.as_ref().is_none_or(|f| f.contains(&c.id)))
                .filter(|c| tag.is_none_or(|t| c.tags.iter().any(|x| x == t)))
                .map(|c| {
                    let ce = snap.cards.get(&c.id);
                    let symbol_values: Option<BTreeMap<&String, JsonValue>> = ce
                        .filter(|e| !e.symbols.is_empty())
                        .map(|e| {
                            e.symbols
                                .iter()
                                .map(|(k, v)| (k, summarize_symbol_value(&v.value)))
                                .collect()
                        });
                    let mut obj = json!({
                        "id": c.id,
                        "name": c.name,
                        "tags": c.tags,
                        "muted": c.muted,
                        "count": c.count,
                        "activeCount": c.active_count,
                        "parentId": c.parent_id,
                        "bounds": c.bounds,
                        "status": ce.map(|e| &e.status),
                        "activeTab": ce.and_then(|e| e.active_tab.clone()),
                        "symbols": ce.map(|e| e.symbols.iter().map(|(k, v)| (k, &v.formatted)).collect::<BTreeMap<_, _>>()),
                        "gates": ce.map(|e| &e.gates),
                        "errors": ce.map(|e| &e.errors),
                    });
                    if let Some(map) = obj.as_object_mut() {
                        if let Some(model) = &c.model {
                            map.insert("iterative".into(), json!(model.iterative));
                        }
                        if let Some(sv) = symbol_values {
                            map.insert("symbolValues".into(), json!(sv));
                        }
                        if let Some(arts) = ce.map(|e| &e.artifacts).filter(|a| !a.is_empty()) {
                            map.insert("artifacts".into(), serde_json::to_value(arts).unwrap_or(json!([])));
                        }
                        if let Some(data) = &c.data {
                            if let Some(tbl) = manifold_eval::tables::ParsedTable::from_data_layer(data) {
                                let cols: Vec<_> = tbl
                                    .columns
                                    .iter()
                                    .map(|col| json!({ "name": col.name, "unit": col.unit }))
                                    .collect();
                                let max_rows = if include.contains("data") { 100 } else { 3 };
                                let sample_rows: Vec<_> = tbl.rows.iter().take(max_rows).cloned().collect();
                                map.insert(
                                    "dataSummary".into(),
                                    json!({
                                        "columns": cols,
                                        "rowCount": tbl.row_count(),
                                        "keyColumn": data.key_column,
                                        "sampleRows": sample_rows,
                                        "truncated": tbl.row_count() > max_rows
                                    }),
                                );
                            }
                        }
                        if include.contains("sketch") {
                            if let Some(manifold_protocol::VisualLayer::Sketch { .. }) = &c.visual {
                                map.insert("visual".into(), serde_json::to_value(&c.visual).unwrap_or(json!(null)));
                            }
                            if !c.markup.is_empty() {
                                map.insert("markup".into(), serde_json::to_value(&c.markup).unwrap_or(json!([])));
                            }
                            if let Some(sk) = ce.and_then(|e| e.sketch.as_ref()) {
                                map.insert(
                                    "evaluatedSketch".into(),
                                    json!({
                                        "primitiveCount": sk.primitives.len(),
                                        "bbox": sk.bbox,
                                        "unit": sk.unit,
                                        "errors": sk.errors,
                                        "warnings": sk.warnings
                                    }),
                                );
                            }
                        }
                        if detail_cards {
                            if let Some(model) = &c.model {
                                map.insert("tabs".into(), serde_json::to_value(&model.tabs).unwrap_or(json!([])));
                                map.insert("symbolMeta".into(), serde_json::to_value(&model.symbols).unwrap_or(json!({})));
                                map.insert("gateMeta".into(), json!(model.gates));
                            }
                            map.insert("planes".into(), serde_json::to_value(c.planes).unwrap_or(json!([])));
                        }
                    }
                    obj
                })
                .collect();

            let mut out = json!({
                "docId": doc.id,
                "revision": doc.revision,
                "activeCases": snap.active_cases,
                "passingGates": snap.passing_gates,
                "totalGates": snap.total_gates,
                "constraintHealth": {
                    "advisoryPassingGates": snap.advisory_passing_gates,
                    "advisoryTotalGates": snap.advisory_total_gates,
                    "mutedGates": snap.muted_gates,
                    "ungroundedHardGates": snap.ungrounded_hard_gates,
                    "topLoadBearing": snap.load_bearing.iter().take(5).collect::<Vec<_>>(),
                },
                "caseErrors": snap.case_errors,
                "cards": cards,
                "staleLinks": snap.stale_links,
            });
            if let Some(map) = out.as_object_mut() {
                if include.contains("links") {
                    let eval_by_id: BTreeMap<&str, _> =
                        snap.links.iter().map(|l| (l.link_id.as_str(), l)).collect();
                    let links: Vec<JsonValue> = doc
                        .links
                        .values()
                        .map(|l| {
                            let ev = eval_by_id.get(l.id.as_str());
                            json!({
                                "id": l.id,
                                "from": l.from,
                                "to": l.to,
                                "kind": l.kind,
                                "muted": l.muted,
                                "status": ev.map(|e| &e.status),
                                "formatted": ev.map(|e| e.formatted.as_str()),
                                "message": ev.and_then(|e| e.message.as_deref()),
                            })
                        })
                        .collect();
                    map.insert("links".into(), json!(links));
                }
                if include.contains("cases") {
                    map.insert("cases".into(), serde_json::to_value(&doc.cases).unwrap_or(json!([])));
                } else {
                    map.insert(
                        "cases".into(),
                        json!(doc.cases.iter().map(|c| json!({"id": c.id, "name": c.name, "status": c.status})).collect::<Vec<_>>()),
                    );
                }
                if include.contains("compareMatrix") {
                    map.insert(
                        "compareMatrix".into(),
                        serde_json::to_value(&snap.compare_matrix).unwrap_or(json!(null)),
                    );
                }
                if include.contains("assets") {
                    map.insert(
                        "assets".into(),
                        serde_json::to_value(&doc.assets).unwrap_or(json!({})),
                    );
                }
                if !pending_proposals.is_empty() {
                    map.insert("pendingProposals".into(), json!(pending_proposals));
                }
                let pending_plugins: Vec<JsonValue> = snap
                    .cards
                    .iter()
                    .filter_map(|(cid, ce)| match &ce.status {
                        CardStatus::PendingPlugin { plugin_id, input_hash } => Some(json!({
                            "cardId": cid,
                            "pluginId": plugin_id,
                            "inputHash": input_hash
                        })),
                        _ => None,
                    })
                    .collect();
                if !pending_plugins.is_empty() {
                    map.insert("pendingPlugins".into(), json!(pending_plugins));
                }
                let registered = ctx.effective_registered_plugins();
                if !registered.is_empty() {
                    map.insert("registeredPlugins".into(), json!(registered));
                }
            }
            Ok((out, false))
        }
        "prepare_edit" => {
            let _ = ctx.sync_from_source()?;
            let batch_val = args
                .get("batch")
                .ok_or_else(|| "Missing required 'batch' argument.".to_string())?;
            let batch: CommandBatch = serde_json::from_value(batch_val.clone())
                .map_err(|e| format!("Invalid CommandBatch: {e}"))?;
            let apply_now = args.get("apply").and_then(JsonValue::as_bool).unwrap_or(false);

            // Live `manifoldd` mode: route proposals to daemon so the human sees them in Chromium!
            if let Some(url) = ctx.daemon_url.clone() {
                if apply_now && !ctx.allow_direct_apply {
                    return Ok((
                        json!({
                            "error": "Direct apply is disabled in daemon mode; omit apply=true to stage a Proposal for human review in the browser.",
                            "currentRevision": ctx.engine.revision()
                        }),
                        true,
                    ));
                }
                let body = serde_json::to_vec(&batch).map_err(|e| e.to_string())?;
                let endpoint = if apply_now { "/api/dispatch" } else { "/api/proposals" };
                let (status, resp_bytes) = local_http_request(
                    &url,
                    "POST",
                    endpoint,
                    ctx.daemon_token.as_deref(),
                    Some(&body),
                )?;
                let mut val: JsonValue = serde_json::from_slice(&resp_bytes)
                    .unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&resp_bytes) }));
                let ok = (200..300).contains(&status)
                    && val.get("canApply").and_then(JsonValue::as_bool).unwrap_or(true);
                if let Some(obj) = val.as_object_mut() {
                    obj.insert("stagedInDaemon".into(), json!(!apply_now && ok));
                    obj.insert("applied".into(), json!(apply_now && ok));
                    obj.insert("currentRevision".into(), json!(ctx.engine.revision()));
                }
                return Ok((val, !ok));
            }

            let proposal = prepare_edit_with_plugins(&ctx.engine, &batch, &ctx.plugin_cache);
            let mut applied = false;
            if apply_now {
                if !proposal.can_apply {
                    let mut val = serde_json::to_value(&proposal).map_err(|e| e.to_string())?;
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert("applied".into(), json!(false));
                        obj.insert("currentRevision".into(), json!(ctx.engine.revision()));
                    }
                    return Ok((val, true));
                }
                ctx.engine
                    .apply_batch(&batch)
                    .map_err(|e| format!("Apply failed: {e}"))?;
                if let Some(p) = ctx.file_path.as_deref() {
                    if let Err(e) = save_workspace(&ctx.engine, p) {
                        ctx.engine.undo();
                        return Err(e);
                    }
                    ctx.last_fingerprint = file_fingerprint(p);
                }
                applied = true;
            }
            let mut val = serde_json::to_value(&proposal).map_err(|e| e.to_string())?;
            if let Some(obj) = val.as_object_mut() {
                obj.insert("applied".into(), json!(applied));
                obj.insert("currentRevision".into(), json!(ctx.engine.revision()));
            }
            Ok((val, !proposal.can_apply))
        }
        "explore" => {
            let _ = ctx.sync_from_source()?;
            let action = args.get("action").and_then(JsonValue::as_str).unwrap_or("");
            let card_id = args.get("cardId").and_then(JsonValue::as_str).unwrap_or("");
            let symbol = args.get("symbol").and_then(JsonValue::as_str).unwrap_or("");
            let case_ids: Option<Vec<String>> = args
                .get("caseIds")
                .and_then(|v| serde_json::from_value(v.clone()).ok());
            let unit_opt = args.get("unit").and_then(JsonValue::as_str);
            let convert_bound = |raw: f64| -> Result<f64, String> {
                match unit_opt {
                    Some(u) if !u.trim().is_empty() => {
                        let q = Quantity::from_unit(raw, u).map_err(|e| e.to_string())?;
                        Ok(if q.absolute { q.value - 273.15 } else { q.value })
                    }
                    _ => Ok(raw),
                }
            };
            match action {
                "impact" => Ok((
                    serde_json::to_value(ctx.engine.impact_graph(card_id))
                        .map_err(|e| e.to_string())?,
                    false,
                )),
                "sensitivity" => Ok((
                    serde_json::to_value(sensitivity(
                        ctx.engine.document(),
                        card_id,
                        symbol,
                        case_ids.as_deref(),
                    ))
                    .map_err(|e| e.to_string())?,
                    false,
                )),
                "sweep" => {
                    let min = convert_bound(args.get("min").and_then(JsonValue::as_f64).unwrap_or(0.0))?;
                    let max = convert_bound(args.get("max").and_then(JsonValue::as_f64).unwrap_or(100.0))?;
                    let steps = args.get("steps").and_then(JsonValue::as_u64).unwrap_or(11).clamp(2, 200) as usize;
                    let log_scale = args
                        .get("logScale")
                        .and_then(JsonValue::as_bool)
                        .unwrap_or(false);
                    let mut res = sweep_with_scale(
                        ctx.engine.document(),
                        card_id,
                        symbol,
                        min,
                        max,
                        steps,
                        case_ids.as_deref(),
                        log_scale,
                    );
                    if let Some(outputs) = args
                        .get("outputs")
                        .and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok())
                    {
                        let keep: HashSet<String> = outputs.into_iter().collect();
                        res.series.retain(|k, _| {
                            keep.contains(k)
                                || k.rsplit_once(" · ").is_some_and(|(_, sym)| keep.contains(sym))
                                || k.rsplit_once('.').is_some_and(|(_, sym)| keep.contains(sym))
                        });
                    }
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "auto_organize" => {
                    let selected: Option<Vec<String>> = args
                        .get("cardIds")
                        .and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok())
                        .filter(|v| !v.is_empty());
                    let batch = manifold_graph::layout::build_auto_organize_batch(
                        ctx.engine.document(),
                        selected.as_deref(),
                    );
                    let moved_count = batch
                        .commands
                        .first()
                        .map(|c| match c {
                            manifold_protocol::Command::MoveCards { moves } => moves.len(),
                            _ => 0,
                        })
                        .unwrap_or(0);
                    Ok((
                        json!({
                            "movedCount": moved_count,
                            "batch": batch,
                            "hint": "Pass 'batch' to prepare_edit to stage or apply this layout."
                        }),
                        false,
                    ))
                }
                "pareto" => {
                    let obj = args.get("symbol").and_then(JsonValue::as_str);
                    let maximize = args
                        .get("maximize")
                        .and_then(JsonValue::as_bool)
                        .unwrap_or(false);
                    let res = manifold_eval::pareto_explore_configured(
                        ctx.engine.document(),
                        case_ids.as_deref(),
                        obj,
                        maximize,
                        &ctx.plugin_cache,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "tornado" => {
                    let gate_cid = args
                        .get("cardId")
                        .and_then(JsonValue::as_str)
                        .filter(|s| !s.trim().is_empty());
                    let gate_line = args
                        .get("gateLineIndex")
                        .and_then(JsonValue::as_u64)
                        .map(|v| v as u32);
                    let res = manifold_eval::variance_tornado_with_plugins(
                        ctx.engine.document(),
                        gate_cid,
                        gate_line,
                        case_ids.as_deref(),
                        &ctx.plugin_cache,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "feasible_map_2d" => {
                    let convert_opt_bound = |raw: Option<f64>, u: Option<&str>| -> Result<Option<f64>, String> {
                        match (raw, u) {
                            (Some(v), Some(unit)) if !unit.trim().is_empty() => {
                                let q = Quantity::from_unit(v, unit).map_err(|e| e.to_string())?;
                                Ok(Some(if q.absolute { q.value - 273.15 } else { q.value }))
                            }
                            (other, _) => Ok(other),
                        }
                    };
                    let x_unit = args.get("xUnit").and_then(JsonValue::as_str);
                    let y_unit = args.get("yUnit").and_then(JsonValue::as_str);
                    let x_min = convert_opt_bound(args.get("xMin").and_then(JsonValue::as_f64), x_unit)?;
                    let x_max = convert_opt_bound(args.get("xMax").and_then(JsonValue::as_f64), x_unit)?;
                    let y_min = convert_opt_bound(args.get("yMin").and_then(JsonValue::as_f64), y_unit)?;
                    let y_max = convert_opt_bound(args.get("yMax").and_then(JsonValue::as_f64), y_unit)?;
                    let res = manifold_eval::feasible_map_2d_with_plugins(
                        ctx.engine.document(),
                        args.get("xCardId").and_then(JsonValue::as_str),
                        args.get("xSymbol").and_then(JsonValue::as_str),
                        x_min,
                        x_max,
                        args.get("yCardId").and_then(JsonValue::as_str),
                        args.get("ySymbol").and_then(JsonValue::as_str),
                        y_min,
                        y_max,
                        args.get("resolution")
                            .and_then(JsonValue::as_u64)
                            .map(|v| v as usize),
                        case_ids.as_deref(),
                        &ctx.plugin_cache,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "feasible_map_3d" => {
                    let conv = |raw: Option<f64>, u: Option<&str>| -> Result<Option<f64>, String> {
                        match (raw, u) {
                            (Some(v), Some(unit)) if !unit.trim().is_empty() => {
                                let q = Quantity::from_unit(v, unit).map_err(|e| e.to_string())?;
                                Ok(Some(if q.absolute { q.value - 273.15 } else { q.value }))
                            }
                            (other, _) => Ok(other),
                        }
                    };
                    let xu = args.get("xUnit").and_then(JsonValue::as_str);
                    let yu = args.get("yUnit").and_then(JsonValue::as_str);
                    let zu = args.get("zUnit").and_then(JsonValue::as_str);
                    let res = manifold_eval::feasible_map_3d_with_plugins(
                        ctx.engine.document(),
                        args.get("xCardId").and_then(JsonValue::as_str),
                        args.get("xSymbol").and_then(JsonValue::as_str),
                        conv(args.get("xMin").and_then(JsonValue::as_f64), xu)?,
                        conv(args.get("xMax").and_then(JsonValue::as_f64), xu)?,
                        args.get("yCardId").and_then(JsonValue::as_str),
                        args.get("ySymbol").and_then(JsonValue::as_str),
                        conv(args.get("yMin").and_then(JsonValue::as_f64), yu)?,
                        conv(args.get("yMax").and_then(JsonValue::as_f64), yu)?,
                        args.get("zCardId").and_then(JsonValue::as_str),
                        args.get("zSymbol").and_then(JsonValue::as_str),
                        conv(args.get("zMin").and_then(JsonValue::as_f64), zu)?,
                        conv(args.get("zMax").and_then(JsonValue::as_f64), zu)?,
                        args.get("resolution").and_then(JsonValue::as_u64).map(|v| v as usize),
                        case_ids.as_deref(),
                        &ctx.plugin_cache,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "back_solve" => {
                    let gate_cid = args
                        .get("cardId")
                        .and_then(JsonValue::as_str)
                        .filter(|s| !s.trim().is_empty());
                    let gate_line = args
                        .get("gateLineIndex")
                        .and_then(JsonValue::as_u64)
                        .map(|v| v as u32);
                    let target_margin = args.get("targetMarginPct").and_then(JsonValue::as_f64);
                    let max_delta = args.get("maxDeltaPct").and_then(JsonValue::as_f64);
                    let res = manifold_eval::back_solve_with_plugins(
                        ctx.engine.document(),
                        gate_cid,
                        gate_line,
                        target_margin,
                        max_delta,
                        case_ids.as_deref(),
                        &ctx.plugin_cache,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "adversarial_stress" => {
                    let res = manifold_eval::adversarial_stress_with_plugins(
                        ctx.engine.document(),
                        case_ids.as_deref(),
                        &ctx.plugin_cache,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "bound" => {
                    let card_id = args.get("cardId").and_then(JsonValue::as_str);
                    let gate_line = args.get("gateLineIndex").and_then(JsonValue::as_u64).map(|v| v as usize);
                    let max_boxes = args.get("maxBoxes").and_then(JsonValue::as_u64).map(|v| v as u32).unwrap_or(64);
                    let res = manifold_eval::verify_bounds(
                        ctx.engine.document(),
                        case_ids.as_deref(),
                        card_id.zip(gate_line),
                        max_boxes,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "audit" => {
                    let relax_pct = args.get("relaxPct").and_then(JsonValue::as_f64);
                    let res = manifold_eval::audit_constraints_with_plugins(
                        ctx.engine.document(),
                        case_ids.as_deref(),
                        relax_pct,
                        &ctx.plugin_cache,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "calibrate" => {
                    let targets_val = args
                        .get("targets")
                        .ok_or_else(|| "Missing required 'targets' array for calibrate.".to_string())?;
                    let targets: Vec<manifold_protocol::CalibrateTarget> =
                        serde_json::from_value(targets_val.clone())
                            .map_err(|e| format!("Invalid calibrate targets: {e}"))?;
                    let knobs: Option<Vec<(String, String)>> = args.get("knobs").and_then(|v| {
                        v.as_array().map(|arr| {
                            arr.iter()
                                .filter_map(|item| {
                                    if let Some(s) = item.as_str() {
                                        s.split_once('.')
                                            .map(|(c, sym)| (c.to_string(), sym.to_string()))
                                    } else if let Some(pair) = item.as_array() {
                                        if pair.len() == 2 {
                                            Some((
                                                pair[0].as_str()?.to_string(),
                                                pair[1].as_str()?.to_string(),
                                            ))
                                        } else {
                                            None
                                        }
                                    } else if let Some(obj) = item.as_object() {
                                        Some((
                                            obj.get("cardId")?.as_str()?.to_string(),
                                            obj.get("symbol")?.as_str()?.to_string(),
                                        ))
                                    } else {
                                        None
                                    }
                                })
                                .collect()
                        })
                    });
                    let max_delta = args.get("maxDeltaPct").and_then(JsonValue::as_f64);
                    let res = manifold_eval::calibrate_with_plugins(
                        ctx.engine.document(),
                        &targets,
                        knobs.as_deref(),
                        max_delta,
                        case_ids.as_deref(),
                        &ctx.plugin_cache,
                    );
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, false))
                }
                "solve_for" => {
                    let gate_line = args
                        .get("gateLineIndex")
                        .and_then(JsonValue::as_u64)
                        .unwrap_or(0) as u32;
                    let in_card = args
                        .get("inputCardId")
                        .and_then(JsonValue::as_str)
                        .unwrap_or(card_id);
                    let in_sym = args
                        .get("inputSymbol")
                        .and_then(JsonValue::as_str)
                        .unwrap_or(symbol);
                    let min = convert_bound(args.get("min").and_then(JsonValue::as_f64).unwrap_or(0.0))?;
                    let max = convert_bound(args.get("max").and_then(JsonValue::as_f64).unwrap_or(100.0))?;
                    let res = solve_for(
                        ctx.engine.document(),
                        card_id,
                        gate_line,
                        in_card,
                        in_sym,
                        min,
                        max,
                        case_ids.as_deref(),
                    );
                    let is_err = !res.converged;
                    Ok((serde_json::to_value(res).map_err(|e| e.to_string())?, is_err))
                }
                _ => Err(format!("Unsupported explore action: {action}")),
            }
        }
        "run_plugin" => {
            let action = args
                .get("action")
                .and_then(JsonValue::as_str)
                .unwrap_or("evaluate");
            let timeout_ms = args
                .get("timeoutMs")
                .and_then(JsonValue::as_u64)
                .unwrap_or(10_000)
                .min(60_000) as u32;

            // Live `manifoldd` mode: when evaluating a graph cardId, delegate to daemon so
            // browser + daemon plugin caches stay live and synchronized, AND summarize the
            // response so megabyte base64 SVG/PNG blobs never flood the agent's context window!
            if action == "evaluate" {
                if let (Some(url), Some(card_id)) = (
                    ctx.daemon_url.clone(),
                    args.get("cardId").and_then(JsonValue::as_str),
                ) {
                    let body = serde_json::to_vec(&json!({
                        "cardId": card_id,
                        "timeoutMs": timeout_ms
                    }))
                    .map_err(|e| e.to_string())?;
                    let (status, resp_bytes) = local_http_request(
                        &url,
                        "POST",
                        "/api/plugins/run",
                        ctx.daemon_token.as_deref(),
                        Some(&body),
                    )?;
                    let mut parsed: JsonValue = serde_json::from_slice(&resp_bytes)
                        .unwrap_or_else(|_| json!({ "status": status }));
                    if status >= 400 {
                        return Ok((parsed, true));
                    }
                    if let (Some(h), Some(r)) = (
                        parsed.get("inputHash").and_then(JsonValue::as_str).map(str::to_string),
                        parsed.get("response").cloned(),
                    ) {
                        if let Ok(pr) = serde_json::from_value::<PluginEvalResponse>(r) {
                            ctx.plugin_cache.insert(h, pr.clone());
                            if let Some(obj) = parsed.as_object_mut() {
                                obj.insert("response".into(), summarize_plugin_response(&pr));
                            }
                        }
                    }
                    return Ok((parsed, false));
                }
            }

            if action == "describe"
                && args.get("cardId").and_then(JsonValue::as_str).is_none()
                && args.get("pluginId").and_then(JsonValue::as_str).is_none()
            {
                let _ = ctx.sync_from_source()?;
                if let Some(url) = ctx.daemon_url.clone() {
                    if let Ok((200, bytes)) = local_http_request(
                        &url,
                        "GET",
                        "/api/plugins",
                        ctx.daemon_token.as_deref(),
                        None,
                    ) {
                        if let Ok(mut v) = serde_json::from_slice::<JsonValue>(&bytes) {
                            if let Some(obj) = v.as_object_mut() {
                                obj.insert(
                                    "registeredPlugins".into(),
                                    json!(ctx.effective_registered_plugins()),
                                );
                            }
                            return Ok((v, false));
                        }
                    }
                }
                let mut items = Vec::new();
                for (id, entry) in &ctx.plugin_registry.plugins {
                    let manifest = describe_plugin(&entry.program, &entry.args).ok();
                    items.push(json!({ "id": id, "manifest": manifest }));
                }
                return Ok((
                    json!({
                        "registeredPlugins": ctx.effective_registered_plugins(),
                        "plugins": items
                    }),
                    false,
                ));
            }

            if let Some(card_id) = args.get("cardId").and_then(JsonValue::as_str) {
                let _ = ctx.sync_from_source()?;
                let resolved = resolve_plugin_card_inputs(
                    ctx.engine.document(),
                    card_id,
                    None,
                    &ctx.plugin_cache,
                )?;
                if action == "describe" {
                    if let Some(entry) = ctx.plugin_registry.get(&resolved.plugin_id) {
                        let manifest = describe_plugin(&entry.program, &entry.args)?;
                        return Ok((serde_json::to_value(manifest).map_err(|e| e.to_string())?, false));
                    }
                    if let Some(manifest) = describe_plugin_from_daemon(ctx, &resolved.plugin_id)? {
                        return Ok((manifest, false));
                    }
                    return Err(format!(
                        "Plugin '{}' is not registered in --plugins. Registered: {:?}",
                        resolved.plugin_id,
                        ctx.effective_registered_plugins()
                    ));
                }
                let entry = ctx
                    .plugin_registry
                    .get(&resolved.plugin_id)
                    .cloned()
                    .ok_or_else(|| {
                        format!(
                            "Plugin '{}' is not registered in --plugins. Registered: {:?}",
                            resolved.plugin_id,
                            ctx.effective_registered_plugins()
                        )
                    })?;
                let (hash, resp, cache_hit) = run_plugin_cached(
                    &entry.program,
                    &entry.args,
                    &resolved.plugin_id,
                    &resolved.case_key,
                    &resolved.inputs,
                    timeout_ms,
                    &mut ctx.plugin_cache,
                )?;
                return Ok((
                    json!({
                        "cardId": card_id,
                        "pluginId": resolved.plugin_id,
                        "inputHash": hash,
                        "cacheHit": cache_hit,
                        "response": summarize_plugin_response(&resp)
                    }),
                    false,
                ));
            }

            let plugin_id = args
                .get("pluginId")
                .and_then(JsonValue::as_str)
                .ok_or_else(|| "Missing 'pluginId' or 'cardId'".to_string())?;
            if action == "describe" {
                if let Some(entry) = ctx.plugin_registry.get(plugin_id) {
                    let manifest = describe_plugin(&entry.program, &entry.args)?;
                    return Ok((serde_json::to_value(manifest).map_err(|e| e.to_string())?, false));
                }
                let _ = ctx.sync_from_source();
                if let Some(manifest) = describe_plugin_from_daemon(ctx, plugin_id)? {
                    return Ok((manifest, false));
                }
                return Err(format!(
                    "Plugin '{plugin_id}' is not registered in the human-configured plugin registry. Registered plugins: {:?}",
                    ctx.effective_registered_plugins()
                ));
            }
            let corner = args
                .get("corner")
                .and_then(JsonValue::as_str)
                .unwrap_or("nominal");
            let raw_inputs = args
                .get("inputs")
                .and_then(JsonValue::as_object)
                .ok_or_else(|| "Missing 'inputs' object".to_string())?;
            let entry_opt = ctx.plugin_registry.get(plugin_id).cloned();
            if entry_opt.is_none() {
                if let Some(url) = ctx.daemon_url.clone() {
                    let body = serde_json::to_vec(&json!({
                        "pluginId": plugin_id,
                        "corner": corner,
                        "inputs": raw_inputs,
                        "timeoutMs": timeout_ms
                    }))
                    .map_err(|e| e.to_string())?;
                    let (status, resp_bytes) = local_http_request(
                        &url,
                        "POST",
                        "/api/plugins/run",
                        ctx.daemon_token.as_deref(),
                        Some(&body),
                    )?;
                    let mut parsed: JsonValue = serde_json::from_slice(&resp_bytes)
                        .unwrap_or_else(|_| json!({ "status": status }));
                    if status >= 400 {
                        return Ok((parsed, true));
                    }
                    if let (Some(h), Some(r)) = (
                        parsed.get("inputHash").and_then(JsonValue::as_str).map(str::to_string),
                        parsed.get("response").cloned(),
                    ) {
                        if let Ok(pr) = serde_json::from_value::<PluginEvalResponse>(r) {
                            ctx.plugin_cache.insert(h, pr.clone());
                            if let Some(obj) = parsed.as_object_mut() {
                                obj.insert("response".into(), summarize_plugin_response(&pr));
                            }
                        }
                    }
                    return Ok((parsed, false));
                }
            }
            let entry = entry_opt.ok_or_else(|| {
                format!(
                    "Plugin '{plugin_id}' is not registered in the human-configured plugin registry. Registered plugins: {:?}",
                    ctx.effective_registered_plugins()
                )
            })?;
            let mut inputs = BTreeMap::new();
            for (k, v) in raw_inputs {
                let val = v
                    .get("value")
                    .and_then(JsonValue::as_f64)
                    .ok_or_else(|| format!("Input '{k}' missing numeric 'value'"))?;
                let unit = v.get("unit").and_then(JsonValue::as_str).unwrap_or("1");
                let q = Quantity::from_unit(val, unit).map_err(|e| e.to_string())?;
                inputs.insert(k.clone(), q);
            }
            let (hash, resp, cache_hit) = run_plugin_cached(
                &entry.program,
                &entry.args,
                plugin_id,
                corner,
                &inputs,
                timeout_ms,
                &mut ctx.plugin_cache,
            )?;
            Ok((
                json!({
                    "inputHash": hash,
                    "cacheHit": cache_hit,
                    "response": summarize_plugin_response(&resp)
                }),
                false,
            ))
        }
        _ => Err(format!("Unknown tool: {name}")),
    }
}

fn describe_plugin_from_daemon(ctx: &McpContext, plugin_id: &str) -> Result<Option<JsonValue>, String> {
    let Some(url) = ctx.daemon_url.as_deref() else {
        return Ok(None);
    };
    let (status, bytes) =
        local_http_request(url, "GET", "/api/plugins", ctx.daemon_token.as_deref(), None)?;
    if status != 200 {
        return Ok(None);
    }
    let val: JsonValue = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if let Some(arr) = val.get("plugins").and_then(JsonValue::as_array) {
        for item in arr {
            if item.get("id").and_then(JsonValue::as_str) == Some(plugin_id) {
                if let Some(manifest) = item.get("manifest").filter(|m| !m.is_null()) {
                    return Ok(Some(manifest.clone()));
                }
            }
        }
    }
    Ok(None)
}

/// Compact context-safe numeric representation of a `Value` for `inspect_graph`
/// (raw SI scalar / Ensemble statistics without raw Monte-Carlo draw arrays or 500-pt series).
fn summarize_symbol_value(val: &Value) -> JsonValue {
    match val {
        Value::Scalar {
            value,
            unit,
            absolute,
        } => {
            let mut obj = json!({ "value": value, "unit": unit });
            if *absolute {
                if let Some(map) = obj.as_object_mut() {
                    map.insert("absolute".into(), json!(true));
                }
            }
            obj
        }
        Value::Ensemble {
            nominal,
            min,
            max,
            unit,
            absolute,
            std_dev,
            p05,
            p95,
            ..
        } => {
            let mut obj = json!({
                "kind": "ensemble",
                "nominal": nominal,
                "min": min,
                "max": max,
                "unit": unit,
            });
            if let Some(map) = obj.as_object_mut() {
                if *absolute {
                    map.insert("absolute".into(), json!(true));
                }
                if let Some(sd) = std_dev {
                    map.insert("stdDev".into(), json!(sd));
                }
                if let Some(lo) = p05 {
                    map.insert("p05".into(), json!(lo));
                }
                if let Some(hi) = p95 {
                    map.insert("p95".into(), json!(hi));
                }
            }
            obj
        }
        Value::AxisSeries {
            axis,
            x_unit,
            values,
            unit,
            ..
        } => {
            let min_v = values.iter().copied().fold(f64::INFINITY, f64::min);
            let max_v = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            json!({
                "kind": "axisSeries",
                "axis": axis,
                "xUnit": x_unit,
                "unit": unit,
                "count": values.len(),
                "min": if min_v.is_finite() { Some(min_v) } else { None },
                "max": if max_v.is_finite() { Some(max_v) } else { None }
            })
        }
        Value::TableRef { asset, .. } => json!({ "kind": "tableRef", "asset": asset }),
    }
}

/// Compact context-safe summary of `PluginEvalResponse`: never dumps raw 500-pt float arrays
/// or base64 SVG/PNG blobs into an MCP agent's context window!
fn summarize_plugin_response(resp: &PluginEvalResponse) -> JsonValue {
    let mut outputs = serde_json::Map::new();
    for (k, v) in &resp.outputs {
        let summarized = match v {
            manifold_protocol::Value::AxisSeries {
                axis,
                x_unit,
                x_values,
                values,
                unit,
                label,
            } => {
                let n = values.len();
                let min_v = values.iter().copied().fold(f64::INFINITY, f64::min);
                let max_v = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                let mean_v = if n > 0 { values.iter().sum::<f64>() / (n as f64) } else { 0.0 };
                let step = (n / 10).max(1);
                let samples: Vec<JsonValue> = x_values
                    .iter()
                    .zip(values.iter())
                    .step_by(step)
                    .take(10)
                    .map(|(x, y)| json!([x, y]))
                    .collect();
                json!({
                    "kind": "axisSeries",
                    "axis": axis,
                    "xUnit": x_unit,
                    "unit": unit,
                    "label": label,
                    "count": n,
                    "xRange": [x_values.first(), x_values.last()],
                    "min": min_v,
                    "max": max_v,
                    "mean": mean_v,
                    "first": values.first(),
                    "last": values.last(),
                    "samples": samples
                })
            }
            other => serde_json::to_value(other).unwrap_or(json!(null)),
        };
        outputs.insert(k.clone(), summarized);
    }
    let artifacts: Vec<JsonValue> = resp
        .artifacts
        .iter()
        .map(|a| {
            json!({
                "name": a.name,
                "mime": a.mime,
                "byteLength": a.data_base64.len()
            })
        })
        .collect();
    json!({
        "outputs": outputs,
        "artifacts": artifacts,
        "warnings": resp.warnings
    })
}

pub fn run_mcp_stdio(ctx: &mut McpContext) -> io::Result<()> {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let req = match serde_json::from_str::<JsonValue>(&line) {
            Ok(v) => v,
            Err(e) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": null,
                    "error": { "code": -32700, "message": format!("Parse error: {e}") }
                });
                if let Ok(line) = serde_json::to_string(&err_resp) {
                    writeln!(stdout, "{line}")?;
                }
                stdout.flush()?;
                continue;
            }
        };
        if let Some(resp) = handle_mcp_request(&req, ctx) {
            if let Ok(line) = serde_json::to_string(&resp) {
                writeln!(stdout, "{line}")?;
            }
            stdout.flush()?;
        }
    }
    Ok(())
}

/// Convenience helper for unit tests calling `handle_mcp_request` with a bare engine.
#[allow(dead_code)]
pub fn handle_mcp_request_simple(
    req: &JsonValue,
    engine: &mut GraphEngine,
    file_path: Option<&Path>,
) -> Option<JsonValue> {
    let mut ctx = McpContext::new(engine.clone(), file_path.map(Path::to_path_buf));
    let out = handle_mcp_request(req, &mut ctx);
    *engine = ctx.engine;
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{
        default_planes, Card, Command, ModelLayer, Rect, Tab, TabFidelity,
    };

    #[test]
    fn audit_then_preview_surfaces_requirement_changes_and_gate_warnings() {
        let mut engine = GraphEngine::new("audit");
        let mut call = |id: u32, name: &str, arguments: JsonValue| -> JsonValue {
            let req = json!({
                "jsonrpc": "2.0", "id": id, "method": "tools/call",
                "params": { "name": name, "arguments": arguments }
            });
            let resp = handle_mcp_request_simple(&req, &mut engine, None).unwrap();
            assert_eq!(resp["result"]["isError"], false, "{resp}");
            serde_json::from_str(resp["result"]["content"][0]["text"].as_str().unwrap()).unwrap()
        };
        let cited = json!({ "kind": "cited", "reference": "Fixture spec, section 1" });
        let setup = call(
            1,
            "prepare_edit",
            json!({
                "apply": true,
                "batch": { "expectedRevision": 0, "commands": [{
                    "op": "addCard", "card": {
                        "id": "c", "name": "Fixture",
                        "bounds": { "x": 0, "y": 0, "width": 240, "height": 160 },
                        "model": {
                            "activeTab": "t",
                            "tabs": [{ "id": "t", "name": "Test", "fidelity": { "kind": "equations" },
                                "lines": ["x = 11", "x <= 10", "x >= 5"] }],
                            "gates": { "x>=": { "tier": "hard", "provenance": cited } }
                        }
                    }
                }] }
            }),
        );
        let audit = call(2, "explore", json!({ "action": "audit" }));
        assert_eq!(audit["coverage"]["ungroundedHardGates"], 1);
        assert_eq!(audit["loadBearing"][0]["gateKey"], "x<=");
        assert!(audit["recommendedQuestions"][0]
            .as_str()
            .unwrap()
            .contains("x <= 10"));

        let preview = call(
            3,
            "prepare_edit",
            json!({
                "batch": { "expectedRevision": setup["currentRevision"], "commands": [
                    { "op": "patchTabLines", "cardId": "c", "tabId": "t",
                      "lines": ["x = 11", "x <= 9", "x >= 5"] },
                    { "op": "setGateMeta", "cardId": "c", "gateKey": "x>=",
                      "meta": { "tier": "hard", "muted": true, "provenance": cited } }
                ] }
            }),
        );
        assert_eq!(preview["applied"], false);
        assert_eq!(preview["currentRevision"], setup["currentRevision"]);
        assert_eq!(
            preview["diff"]["changeClasses"],
            json!(["requirementChange"])
        );
        for code in ["ungrounded_hard_gate", "verified_gate_muted"] {
            assert!(
                preview["issues"].as_array().unwrap().iter().any(|issue| {
                    issue["severity"] == "warning"
                        && issue["code"] == code
                        && issue["cardId"] == "c"
                }),
                "{preview}"
            );
        }
    }

    #[test]
    fn mcp_tools_list_stays_under_6kb_and_calibrate_roundtrips() {
        let manifest_bytes = serde_json::to_string(&mcp_tools_list()).unwrap().len();
        assert!(
            manifest_bytes < 6144,
            "mcp_tools_list() exceeded 6 KB budget: {manifest_bytes} bytes"
        );

        let mut engine = GraphEngine::new("mcp-cal-test");
        let thermal = Card {
            id: "th".into(),
            parent_id: None,
            name: "Thermal Plate".into(),
            revision: 0,
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: 260.0,
                height: 160.0,
            },
            planes: default_planes(),
            tags: vec![],
            muted: false,
            count: 1.0,
            active_count: None,
            visual: None,
            model: Some(ModelLayer {
                tabs: vec![Tab {
                    id: "default".into(),
                    name: "Default".into(),
                    fidelity: TabFidelity::Equations,
                    lines: vec![
                        "T_amb = 25 °C".into(),
                        "Q = 50 W".into(),
                        "R_th = 0.5 K/W".into(),
                        "T_j = T_amb + Q * R_th".into(),
                    ],
                    note: None,
                }],
                active_tab: "default".into(),
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        };
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add thermal card".into()),
                commands: vec![Command::AddCard {
                    card: thermal,
                    alias: None,
                }],
            })
            .unwrap();

        // Synthetic bench data generated with true R_th = 0.8 K/W:
        // Q = 50 W -> T_j = 65 °C, Q = 100 W -> T_j = 105 °C
        let req = json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": {
                "name": "explore",
                "arguments": {
                    "action": "calibrate",
                    "knobs": ["th.R_th"],
                    "targets": [
                        {
                            "cardId": "th",
                            "symbol": "T_j",
                            "measured": "65 °C",
                            "operatingOverrides": { "th.Q": "50 W" }
                        },
                        {
                            "cardId": "th",
                            "symbol": "T_j",
                            "measured": "105 °C",
                            "operatingOverrides": { "th.Q": "100 W" }
                        }
                    ]
                }
            }
        });
        let resp = handle_mcp_request_simple(&req, &mut engine, None).expect("MCP response");
        let is_err = resp["result"]["isError"].as_bool().unwrap_or(true);
        assert!(!is_err, "unexpected MCP error: {resp}");
        let text = resp["result"]["content"][0]["text"].as_str().unwrap();
        let cal: manifold_protocol::CalibrateResult = serde_json::from_str(text).unwrap();
        assert!(cal.converged, "expected calibration convergence: {cal:?}");
        assert!(cal.rmse_after_pct < 0.1, "got rmse_after={}", cal.rmse_after_pct);
        assert!(cal.r_squared > 0.999, "got r2={}", cal.r_squared);
        assert!(cal.overrides.contains_key("th.R_th"));
    }

    #[test]
    fn autonomous_coengineering_diagnoses_and_hardens_failing_system() {
        use manifold_protocol::{
            AdversarialStressResult, BackSolveResult, Case, CaseKind, CaseStatus,
            FeasibleMap2DResult, Link, LinkAnchor, LinkKind, TornadoResult,
        };

        let mut engine = GraphEngine::new("mcp-coeng-test");

        // Build a failing 2-card coupled system with ± uncertainties:
        // Card 1 ("src"): produces P_gen from tunable area A and efficiency eta (± uncertainties)
        // Card 2 ("load"): receives P_in from src.P_gen, computes margin against P_req with failing gate
        let src_card = Card {
            id: "src".into(),
            parent_id: None,
            name: "Generator".into(),
            revision: 0,
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: 260.0,
                height: 160.0,
            },
            planes: default_planes(),
            tags: vec!["supply".into()],
            muted: false,
            count: 1.0,
            active_count: None,
            visual: None,
            model: Some(ModelLayer {
                tabs: vec![Tab {
                    id: "default".into(),
                    name: "Default".into(),
                    fidelity: TabFidelity::Equations,
                    lines: vec![
                        "flux = 1000 ± 50 W/m^2".into(),
                        "area = 8.0 ± 0.2 m^2".into(),
                        "eff = 0.20 ± 0.01".into(),
                        "P_gen = flux * area * eff".into(),
                    ],
                    note: None,
                }],
                active_tab: "default".into(),
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        };

        let load_card = Card {
            id: "load".into(),
            parent_id: None,
            name: "Subsystem Load".into(),
            revision: 0,
            bounds: Rect {
                x: 340.0,
                y: 0.0,
                width: 260.0,
                height: 160.0,
            },
            planes: default_planes(),
            tags: vec!["demand".into()],
            muted: false,
            count: 1.0,
            active_count: None,
            visual: None,
            model: Some(ModelLayer {
                tabs: vec![Tab {
                    id: "default".into(),
                    name: "Default".into(),
                    fidelity: TabFidelity::Equations,
                    lines: vec![
                        "P_req = 2000 ± 80 W".into(),
                        "P_in >= P_req".into(),
                    ],
                    note: None,
                }],
                active_tab: "default".into(),
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        };

        let flow_link = Link {
            id: "l1".into(),
            from: LinkAnchor::Symbol {
                card_id: "src".into(),
                symbol: "P_gen".into(),
            },
            to: LinkAnchor::Symbol {
                card_id: "load".into(),
                symbol: "P_in".into(),
            },
            kind: LinkKind::Flow {
                label: Some("power".into()),
            },
            muted: false,
            waypoints: vec![],
        };

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Create failing 2-card system".into()),
                commands: vec![
                    Command::AddCard {
                        card: src_card,
                        alias: None,
                    },
                    Command::AddCard {
                        card: load_card,
                        alias: None,
                    },
                    Command::AddLink {
                        link: flow_link,
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let mut ctx = McpContext::new(engine, None);

        // Verify capabilities expose tornado, maximize, and TabFidelity::Linked
        let cap_explore = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 0, "method": "tools/call",
                "params": { "name": "capabilities", "arguments": { "topic": "explore" } }
            }),
            &mut ctx,
        )
        .unwrap();
        let cap_explore_txt = cap_explore["result"]["content"][0]["text"].as_str().unwrap();
        assert!(cap_explore_txt.contains("\"tornado\""), "{cap_explore_txt}");
        assert!(cap_explore_txt.contains("\"maximize\""), "{cap_explore_txt}");

        let cap_card = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 100, "method": "tools/call",
                "params": { "name": "capabilities", "arguments": { "topic": "card" } }
            }),
            &mut ctx,
        )
        .unwrap();
        let cap_card_txt = cap_card["result"]["content"][0]["text"].as_str().unwrap();
        assert!(cap_card_txt.contains("\"linked\""), "{cap_card_txt}");

        // 1. Agent calls `inspect_graph` and detects failing gate (1600 W < 2000 W)
        let inspect_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": { "name": "inspect_graph", "arguments": { "include": ["summary", "equations", "links"] } }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(inspect_resp["result"]["isError"], false);
        let inspect_val: JsonValue =
            serde_json::from_str(inspect_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        let initial_rev = inspect_val["revision"].as_u64().unwrap();
        assert_eq!(inspect_val["totalGates"].as_u64(), Some(1));
        assert_eq!(inspect_val["passingGates"].as_u64(), Some(0));

        // 2a. Agent calls `explore(action="feasible_map_2d")`
        let map_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 2, "method": "tools/call",
                "params": {
                    "name": "explore",
                    "arguments": {
                        "action": "feasible_map_2d",
                        "xCardId": "src",
                        "xSymbol": "area",
                        "yCardId": "src",
                        "ySymbol": "eff",
                        "resolution": 7
                    }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(map_resp["result"]["isError"], false);
        let map_res: FeasibleMap2DResult =
            serde_json::from_str(map_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        assert_eq!(map_res.resolution, 7);
        assert_eq!(map_res.passing_gates.len(), 49);
        assert_eq!(map_res.total_gates, 1);

        // 2b. Agent calls `explore(action="adversarial_stress")`
        let stress_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {
                    "name": "explore",
                    "arguments": { "action": "adversarial_stress" }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(stress_resp["result"]["isError"], false);
        let stress_res: AdversarialStressResult =
            serde_json::from_str(stress_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        assert_eq!(stress_res.total_gates, 1);
        assert!(!stress_res.scenarios.is_empty());

        // 2c. Agent calls `explore(action="tornado")` to identify top uncertainty drivers
        let tornado_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                "params": {
                    "name": "explore",
                    "arguments": { "action": "tornado" }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(tornado_resp["result"]["isError"], false);
        let tornado_res: TornadoResult =
            serde_json::from_str(tornado_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        assert_eq!(tornado_res.gate_card_id, "load");
        assert!(
            !tornado_res.drivers.is_empty(),
            "expected ± uncertainty variance drivers in tornado output"
        );

        // 2d. Agent calls `explore(action="back_solve")` to synthesize hardening overrides
        let back_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 5, "method": "tools/call",
                "params": {
                    "name": "explore",
                    "arguments": {
                        "action": "back_solve",
                        "targetMarginPct": 10.0,
                        "maxDeltaPct": 60.0
                    }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(back_resp["result"]["isError"], false);
        let back_res: BackSolveResult =
            serde_json::from_str(back_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        assert!(back_res.converged, "expected back_solve convergence: {back_res:?}");
        assert_eq!(back_res.after_passing_gates, back_res.total_gates);
        assert!(!back_res.overrides.is_empty());

        // 3. Agent uses `back_solve.overrides` to stage & apply a hardened Case via `prepare_edit`
        let hardened_case = Case {
            id: "hardened".into(),
            name: "Hardened Design".into(),
            status: CaseStatus::Proposed,
            author: Some("mcp-agent".into()),
            kind: CaseKind::Overlay,
            overrides: back_res.overrides,
            tab_selections: BTreeMap::new(),
            muted_cards: vec![],
            muted_gates: BTreeMap::new(),
            active_counts: BTreeMap::new(),
            added_cards: vec![],
            added_links: vec![],
        };
        let batch = CommandBatch {
            expected_revision: initial_rev,
            summary: Some("Apply back_solve hardened Case".into()),
            commands: vec![
                Command::UpsertCase { case: hardened_case },
                Command::SetActiveCases {
                    case_ids: vec!["hardened".into()],
                },
            ],
        };
        let prep_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 6, "method": "tools/call",
                "params": {
                    "name": "prepare_edit",
                    "arguments": { "batch": batch, "apply": true }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(prep_resp["result"]["isError"], false, "{prep_resp}");
        let prep_val: JsonValue =
            serde_json::from_str(prep_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        assert_eq!(prep_val["canApply"], true);
        assert_eq!(prep_val["applied"], true);

        // 4. Verify via `inspect_graph` that passing_gates == total_gates!
        let verify_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 7, "method": "tools/call",
                "params": { "name": "inspect_graph", "arguments": {} }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(verify_resp["result"]["isError"], false);
        let verify_val: JsonValue =
            serde_json::from_str(verify_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        assert_eq!(verify_val["totalGates"].as_u64(), Some(1));
        assert_eq!(
            verify_val["passingGates"].as_u64(),
            verify_val["totalGates"].as_u64(),
            "expected hardened system to pass all gates: {verify_val}"
        );
    }

    #[test]
    fn mcp_preserves_manifold_json_on_apply_and_reloads_external_json_edits() {
        let tmp_json = std::env::temp_dir().join(format!(
            "manifold-mcp-json-{}.manifold.json",
            std::process::id()
        ));
        let eng = GraphEngine::new("mcp-json-ws");
        save_workspace(&eng, &tmp_json).expect("seed .manifold.json");

        let mut ctx = McpContext::new(eng, Some(tmp_json.clone()));
        let batch = CommandBatch {
            expected_revision: 0,
            summary: Some("Add card".into()),
            commands: vec![Command::AddCard {
                alias: None,
                card: Card {
                    id: "c1".into(),
                    parent_id: None,
                    name: "Heater".into(),
                    revision: 0,
                    bounds: Rect { x: 0.0, y: 0.0, width: 220.0, height: 120.0 },
                    planes: default_planes(),
                    tags: vec![],
                    muted: false,
                    count: 1.0,
                    active_count: None,
                    visual: None,
                    model: Some(ModelLayer {
                        tabs: vec![Tab {
                            id: "default".into(),
                            name: "Default".into(),
                            fidelity: TabFidelity::Equations,
                            lines: vec!["Q = 50 ± 5 W".into()],
                            note: None,
                        }],
                        active_tab: "default".into(),
                        symbols: BTreeMap::new(),
                        gates: BTreeMap::new(),
                        iterative: true,
                    }),
                    data: None,
                    markup: vec![],
                    metadata: BTreeMap::new(),
                },
            }],
        };
        let resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": { "name": "prepare_edit", "arguments": { "batch": batch, "apply": true } }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(resp["result"]["isError"], false);

        // Verify disk file is STILL canonical JSON (not overwritten with ZIP bytes!)
        let disk_bytes = std::fs::read(&tmp_json).unwrap();
        assert!(manifold_graph::is_canonical_json_bytes(&disk_bytes));

        // Simulate external mutation directly on the `.manifold.json` file
        let mut ext_eng = load_workspace(&tmp_json).unwrap();
        ext_eng
            .apply_batch(&CommandBatch {
                expected_revision: ext_eng.revision(),
                summary: Some("External edit".into()),
                commands: vec![Command::PatchTabLines {
                    card_id: "c1".into(),
                    tab_id: "default".into(),
                    lines: vec!["Q = 80 ± 4 W".into()],
                }],
            })
            .unwrap();
        save_workspace(&ext_eng, &tmp_json).unwrap();
        // Force fingerprint mismatch in case same-second mtime & identical length
        ctx.last_fingerprint = None;

        // `inspect_graph` reloads `.manifold.json` without crashing, exposes `iterative` & `symbolValues`!
        let insp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 2, "method": "tools/call",
                "params": { "name": "inspect_graph", "arguments": {} }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(insp["result"]["isError"], false, "{insp}");
        let val: JsonValue =
            serde_json::from_str(insp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(val["revision"], 2);
        let card = &val["cards"][0];
        assert_eq!(card["iterative"], true);
        let q_sv = &card["symbolValues"]["Q"];
        assert_eq!(q_sv["kind"], "ensemble");
        assert!((q_sv["nominal"].as_f64().unwrap() - 80.0).abs() < 1e-6);
        assert!(q_sv["stdDev"].as_f64().is_some());
        assert!(q_sv["p05"].as_f64().is_some());
        assert!(q_sv["p95"].as_f64().is_some());

        let _ = std::fs::remove_file(&tmp_json);
    }

    #[test]
    fn mcp_explore_supports_log_scale_sweep_feasible_map_units_auto_organize_and_new_commands() {
        let mut engine = GraphEngine::new("mcp-explore-new");
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard {
                        alias: None,
                        card: Card {
                            id: "c1".into(),
                            parent_id: None,
                            name: "Stage 1".into(),
                            revision: 0,
                            bounds: Rect { x: 0.0, y: 0.0, width: 240.0, height: 120.0 },
                            planes: default_planes(),
                            tags: vec![],
                            muted: false,
                            count: 1.0,
                            active_count: None,
                            visual: None,
                            model: Some(ModelLayer {
                                tabs: vec![Tab {
                                    id: "default".into(),
                                    name: "Default".into(),
                                    fidelity: TabFidelity::Equations,
                                    lines: vec![
                                        "P = 2 kW".into(),
                                        "T_amb = 25 °C".into(),
                                        "R_th = 0.02 K/W".into(),
                                        "T_j = T_amb + P * R_th".into(),
                                        "T_j <= 100 °C".into(),
                                    ],
                                    note: None,
                                }],
                                active_tab: "default".into(),
                                symbols: BTreeMap::new(),
                                gates: BTreeMap::new(),
                                iterative: false,
                            }),
                            data: None,
                            markup: vec![],
                            metadata: BTreeMap::new(),
                        },
                    },
                    Command::AddCard {
                        alias: None,
                        card: Card {
                            id: "c2".into(),
                            parent_id: None,
                            name: "Stage 2".into(),
                            revision: 0,
                            bounds: Rect { x: 10.0, y: 10.0, width: 240.0, height: 120.0 },
                            planes: default_planes(),
                            tags: vec![],
                            muted: false,
                            count: 1.0,
                            active_count: None,
                            visual: None,
                            model: None,
                            data: None,
                            markup: vec![],
                            metadata: BTreeMap::new(),
                        },
                    },
                ],
            })
            .unwrap();

        let mut ctx = McpContext::new(engine, None);

        // 1. capabilities(commands) documents all 4 new Wave 2A commands & full updateCard.patch
        let cap = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": { "name": "capabilities", "arguments": { "topic": "commands" } }
            }),
            &mut ctx,
        )
        .unwrap();
        let cap_txt = cap["result"]["content"][0]["text"].as_str().unwrap();
        for expected in ["setIterative", "renameSymbol", "updateLink", "renameDocument", "bounds?", "visual?", "model?", "data?"] {
            assert!(cap_txt.contains(expected), "missing '{expected}' in capabilities(commands): {cap_txt}");
        }

        // 2. sweep with logScale=true from 1 to 100 kW (3 steps -> midpoint 10 kW = 10000 W)
        let sweep_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 2, "method": "tools/call",
                "params": {
                    "name": "explore",
                    "arguments": {
                        "action": "sweep",
                        "cardId": "c1",
                        "symbol": "P",
                        "min": 1.0,
                        "max": 100.0,
                        "unit": "kW",
                        "steps": 3,
                        "logScale": true
                    }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(sweep_resp["result"]["isError"], false);
        let sweep_val: JsonValue =
            serde_json::from_str(sweep_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        let xs = sweep_val["xValues"].as_array().unwrap();
        assert!((xs[0].as_f64().unwrap() - 1000.0).abs() < 1e-3);
        assert!((xs[1].as_f64().unwrap() - 10_000.0).abs() < 1e-2, "expected log midpoint 10000 W, got {xs:?}");
        assert!((xs[2].as_f64().unwrap() - 100_000.0).abs() < 1e-2);

        // 3. feasible_map_2d with xUnit="kW" and yUnit="°C"
        let fmap_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {
                    "name": "explore",
                    "arguments": {
                        "action": "feasible_map_2d",
                        "xCardId": "c1", "xSymbol": "P", "xMin": 1.0, "xMax": 5.0, "xUnit": "kW",
                        "yCardId": "c1", "ySymbol": "T_amb", "yMin": 20.0, "yMax": 60.0, "yUnit": "°C",
                        "resolution": 5
                    }
                }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(fmap_resp["result"]["isError"], false);
        let fmap_val: JsonValue =
            serde_json::from_str(fmap_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        let fx = fmap_val["xValues"].as_array().unwrap();
        let fy = fmap_val["yValues"].as_array().unwrap();
        assert!((fx[0].as_f64().unwrap() - 1000.0).abs() < 1e-3);
        assert!((fx[4].as_f64().unwrap() - 5000.0).abs() < 1e-3);
        assert!((fy[0].as_f64().unwrap() - 20.0).abs() < 1e-3);
        assert!((fy[4].as_f64().unwrap() - 60.0).abs() < 1e-3);

        // 4. auto_organize produces a valid CommandBatch ready for prepare_edit
        let org_resp = handle_mcp_request(
            &json!({
                "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                "params": { "name": "explore", "arguments": { "action": "auto_organize" } }
            }),
            &mut ctx,
        )
        .unwrap();
        assert_eq!(org_resp["result"]["isError"], false);
        let org_val: JsonValue =
            serde_json::from_str(org_resp["result"]["content"][0]["text"].as_str().unwrap())
                .unwrap();
        let org_batch: CommandBatch = serde_json::from_value(org_val["batch"].clone()).unwrap();
        assert_eq!(org_batch.expected_revision, ctx.engine.revision());
    }

    #[tokio::test]
    async fn mcp_daemon_run_plugin_summarizes_payload_and_forwards_registered_plugins() {
        use std::sync::{Arc, Mutex};
        use tokio::sync::broadcast;
        use crate::daemon::{build_router, DaemonState};
        use crate::plugin_host::RegisteredPlugin;

        let tmp_path = std::env::temp_dir().join(format!(
            "manifold-mcp-daemon-plug-{}.manifold.json",
            std::process::id()
        ));
        let mut eng = GraphEngine::new("daemon-plug-mcp");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: None,
            commands: vec![Command::AddCard {
                alias: None,
                card: Card {
                    id: "rc".into(),
                    parent_id: None,
                    name: "RC Thermal".into(),
                    revision: 0,
                    bounds: Rect { x: 0.0, y: 0.0, width: 260.0, height: 160.0 },
                    planes: default_planes(),
                    tags: vec![],
                    muted: false,
                    count: 1.0,
                    active_count: None,
                    visual: None,
                    model: Some(ModelLayer {
                        tabs: vec![Tab {
                            id: "rc".into(),
                            name: "RC".into(),
                            fidelity: TabFidelity::Plugin {
                                plugin_id: "thermal.transient_rc".into(),
                            },
                            lines: vec![
                                "P_pulse = 120 W".into(),
                                "duty = 0.4".into(),
                                "period = 10 s".into(),
                                "R_th = 0.8 K/W".into(),
                                "C_th = 15 J/K".into(),
                                "T_amb = 25 °C".into(),
                            ],
                            note: None,
                        }],
                        active_tab: "rc".into(),
                        symbols: BTreeMap::new(),
                        gates: BTreeMap::new(),
                        iterative: false,
                    }),
                    data: None,
                    markup: vec![],
                    metadata: BTreeMap::new(),
                },
            }],
        })
        .unwrap();
        save_workspace(&eng, &tmp_path).unwrap();

        let rc_script = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../plugins/python-sdk/examples/thermal_transient.py");
        let mut reg = PluginRegistry::default();
        reg.plugins.insert(
            "thermal.transient_rc".into(),
            RegisteredPlugin {
                program: "python3".into(),
                args: vec![rc_script.to_string_lossy().to_string()],
            },
        );

        let token = "mcp-daemon-tok".to_string();
        let (tx, _) = broadcast::channel(32);
        let state = Arc::new(DaemonState {
            engine: Mutex::new(eng),
            file_path: tmp_path.clone(),
            proposals: Mutex::new(BTreeMap::new()),
            plugin_registry: reg,
            plugin_cache: Mutex::new(PluginResultStore::new()),
            tx,
            token: token.clone(),
            allowed_origins: vec![],
        });
        let app = build_router(state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let base_url = format!("http://{addr}");
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        // MCP client has NO local `--plugins` registry — it must discover & describe from daemon!
        let (insp_val, desc_val, eval_text) = tokio::task::spawn_blocking(move || {
            let mut ctx = McpContext::new(GraphEngine::new("remote"), None);
            ctx.daemon_url = Some(base_url);
            ctx.daemon_token = Some(token);

            let insp = handle_mcp_request(
                &json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "inspect_graph", "arguments": {} } }),
                &mut ctx,
            )
            .unwrap();
            assert_eq!(insp["result"]["isError"], false);
            let insp_val: JsonValue =
                serde_json::from_str(insp["result"]["content"][0]["text"].as_str().unwrap())
                    .unwrap();

            let desc = handle_mcp_request(
                &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": { "name": "run_plugin", "arguments": { "action": "describe", "pluginId": "thermal.transient_rc" } } }),
                &mut ctx,
            )
            .unwrap();
            assert_eq!(desc["result"]["isError"], false, "{desc}");
            let desc_val: JsonValue =
                serde_json::from_str(desc["result"]["content"][0]["text"].as_str().unwrap())
                    .unwrap();

            let eval = handle_mcp_request(
                &json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "run_plugin", "arguments": { "cardId": "rc" } } }),
                &mut ctx,
            )
            .unwrap();
            assert_eq!(eval["result"]["isError"], false, "{eval}");
            let eval_text = eval["result"]["content"][0]["text"].as_str().unwrap().to_string();
            (insp_val, desc_val, eval_text)
        })
        .await
        .unwrap();

        assert_eq!(insp_val["registeredPlugins"], json!(["thermal.transient_rc"]));
        assert_eq!(desc_val["id"], "thermal.transient_rc");
        // Critical: daemon run_plugin MUST summarize AxisSeries and strip base64 artifact blobs!
        assert!(
            !eval_text.contains("dataBase64"),
            "daemon run_plugin leaked raw base64 artifact into MCP context: {eval_text}"
        );
        let eval_val: JsonValue = serde_json::from_str(&eval_text).unwrap();
        assert_eq!(eval_val["response"]["outputs"]["T_j_curve"]["count"], 201);
        assert!(eval_val["response"]["artifacts"][0]["byteLength"].as_u64().unwrap() > 100);

        server.abort();
        let _ = std::fs::remove_file(&tmp_path);
    }
}
