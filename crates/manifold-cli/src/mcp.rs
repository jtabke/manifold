//! Universal MCP Server (`manifold mcp`) over JSON-RPC 2.0 stdio.
//! Exposes 5 orthogonal tools with total `tools/list` schema strictly < 6 KB,
//! full JSON-RPC 2.0 compliance, live `manifoldd` proposal routing, and registry-gated plugins.

use std::collections::{BTreeMap, HashSet};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use manifold_eval::{
    evaluate_document_with_plugins, prepare_edit_with_plugins, resolve_plugin_card_inputs,
    sensitivity, solve_for, sweep, PluginResultStore,
};
use manifold_graph::GraphEngine;
use manifold_protocol::{CardStatus, CommandBatch, PluginEvalResponse};
use manifold_units::Quantity;
use serde_json::{json, Value as JsonValue};

use crate::plugin_host::{describe_plugin, run_plugin_cached, PluginRegistry};
use crate::storage::{file_fingerprint, load_existing, local_http_request, write_file_atomic};

pub struct McpContext {
    pub engine: GraphEngine,
    pub file_path: Option<PathBuf>,
    pub last_fingerprint: Option<(SystemTime, u64)>,
    pub daemon_url: Option<String>,
    pub daemon_token: Option<String>,
    pub allow_direct_apply: bool,
    pub plugin_registry: PluginRegistry,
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
            plugin_cache: PluginResultStore::new(),
        }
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
                self.engine = load_existing(path)?;
                self.last_fingerprint = fp;
            }
        }
        Ok(Vec::new())
    }
}

/// Compact 5-tool MCP manifest strictly under the 6 KB schema budget.
pub fn mcp_tools_list() -> JsonValue {
    json!([
        {
            "name": "capabilities",
            "description": "Get authoritative Manifold Card+Link+Case schemas and JSON examples by topic.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "topic": { "type": "string", "enum": ["commands", "card", "link", "case", "explore"] }
                }
            }
        },
        {
            "name": "inspect_graph",
            "description": "Inspect Cards, Links, Cases, gates, equations, and optional Compare Matrix or assets.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "cardIds": { "type": "array", "items": { "type": "string" } },
                    "caseIds": { "type": "array", "items": { "type": "string" } },
                    "tag": { "type": "string" },
                    "include": {
                        "type": "array",
                        "items": { "type": "string", "enum": ["summary", "equations", "links", "cases", "compareMatrix", "assets", "data"] }
                    }
                }
            }
        },
        {
            "name": "prepare_edit",
            "description": "Stage a CommandBatch and return Proposal diff, semantic changes, gate deltas, and issues. Routes to live manifoldd when connected.",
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
        },
        {
            "name": "explore",
            "description": "Run Rust physics queries: impact, sensitivity, sweep, solve_for, pareto, feasible_map_2d, back_solve, adversarial_stress, calibrate, or tornado.",
            "inputSchema": {
                "type": "object",
                "required": ["action"],
                "properties": {
                    "action": { "type": "string", "enum": ["impact", "sensitivity", "sweep", "solve_for", "pareto", "feasible_map_2d", "back_solve", "adversarial_stress", "calibrate", "tornado"] },
                    "cardId": { "type": "string" },
                    "symbol": { "type": "string" },
                    "maximize": { "type": "boolean" },
                    "gateLineIndex": { "type": "integer" },
                    "inputCardId": { "type": "string" },
                    "inputSymbol": { "type": "string" },
                    "min": { "type": "number" },
                    "max": { "type": "number" },
                    "unit": { "type": "string" },
                    "steps": { "type": "integer" },
                    "xCardId": { "type": "string" },
                    "xSymbol": { "type": "string" },
                    "xMin": { "type": "number" },
                    "xMax": { "type": "number" },
                    "yCardId": { "type": "string" },
                    "ySymbol": { "type": "string" },
                    "yMin": { "type": "number" },
                    "yMax": { "type": "number" },
                    "resolution": { "type": "integer" },
                    "targetMarginPct": { "type": "number" },
                    "maxDeltaPct": { "type": "number" },
                    "targets": { "type": "array", "items": { "type": "object" } },
                    "knobs": { "type": "array" },
                    "caseIds": { "type": "array", "items": { "type": "string" } },
                    "outputs": { "type": "array", "items": { "type": "string" } }
                }
            }
        },
        {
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
        }
    ])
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
                "rollup": "sum|max|min",
                "busOp": "sum|max|min",
                "scaleBy": "none|installedCount|activeCount"
            },
            "tabFidelityVariants": [
                { "kind": "equations" },
                { "kind": "plugin", "pluginId": "plugin.id" },
                { "kind": "linked", "cardId": "referenced-card-id" }
            ],
            "uncertaintySyntax": "x = 10 ± 0.5 kW or x = 25 mOhm ± 10%",
            "visualViewKinds": ["plot", "feasibleMap2D", "blueprint2D", "compareMatrix"],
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
                    "tabSelections": {}, "mutedCards": [], "activeCounts": {},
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
                "sweep": { "required": ["cardId", "symbol", "min", "max"], "optional": ["unit", "steps", "caseIds", "outputs"] },
                "solve_for": { "required": ["cardId", "gateLineIndex", "inputCardId", "inputSymbol", "min", "max"], "optional": ["unit", "caseIds"] },
                "pareto": { "optional": ["symbol", "maximize", "caseIds"] },
                "feasible_map_2d": { "optional": ["xCardId", "xSymbol", "xMin", "xMax", "yCardId", "ySymbol", "yMin", "yMax", "resolution", "caseIds"] },
                "back_solve": { "optional": ["cardId", "gateLineIndex", "targetMarginPct", "maxDeltaPct", "caseIds"] },
                "adversarial_stress": { "optional": ["caseIds"] },
                "calibrate": { "required": ["targets"], "optional": ["knobs", "maxDeltaPct", "caseIds"] },
                "tornado": { "optional": ["cardId", "gateLineIndex", "caseIds"] }
            },
            "registeredPlugins": ctx.plugin_registry.ids()
        }),
        _ => json!({
            "primitives": ["Card", "Link", "Case"],
            "topic": "commands",
            "batchEnvelope": { "expectedRevision": 0, "summary": "Short human description", "commands": [] },
            "commands": {
                "addCard": { "card": "Card", "alias?": "string (referenced as $alias in later commands)" },
                "moveCards": { "moves": [{ "cardId": "id", "x": 0, "y": 0, "width?": 280, "height?": 140 }] },
                "updateCard": { "cardId": "id", "patch": { "name?": "str", "parentId?": "id|null" } },
                "deleteCards": { "cardIds": ["id"] },
                "setActiveTab": { "cardId": "id", "tabId": "id" },
                "upsertTab": { "cardId": "id", "tab": "Tab", "activate": true },
                "patchTabLines": { "cardId": "id", "tabId": "id", "lines": ["x = 10 kW"] },
                "removeTab": { "cardId": "id", "tabId": "id" },
                "setSymbolMeta": { "cardId": "id", "symbol": "sym", "meta": "SymbolMeta" },
                "setMuted": { "cardId": "id", "muted": true },
                "setTags": { "cardId": "id", "tags": ["subsystem"] },
                "setPlanes": { "cardId": "id", "planes": "PlaneState[3]" },
                "setCount": { "cardId": "id", "count": 4, "activeCount?": 3 },
                "addLink": { "link": "Link", "alias?": "string (referenced as $alias in later commands)" },
                "setLinkMuted": { "linkId": "id", "muted": true },
                "deleteLinks": { "linkIds": ["id"] },
                "upsertCase": { "case": "Case" },
                "setActiveCases": { "caseIds": ["nominal"] },
                "adoptCase": { "caseId": "id" },
                "deleteCase": { "caseId": "id" },
                "attachMarkup": { "cardId": "id", "strokes": ["MarkupStroke"] },
                "clearMarkup": { "cardId": "id" },
                "setCardData": { "cardId": "id", "data": { "asset": "", "columns": [{ "name": "mass", "unit": "kg" }], "inlineCsv": "part,mass [kg]\nA,1.2\nB,2.0", "keyColumn": "part" } }
            },
            "seriesAndTableFunctions": ["min(series)", "max(series)", "mean(series)", "at(series, x)", "lookup(table, keyOrIdx, col)", "interp(table, xCol, xVal, yCol)"],
            "mathBuiltins": ["solve(residual, var, guess)", "state(init, rate)", "prev(sym, init)"],
            "registeredPlugins": ctx.plugin_registry.ids()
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
                        if detail_cards {
                            if let Some(model) = &c.model {
                                map.insert("tabs".into(), serde_json::to_value(&model.tabs).unwrap_or(json!([])));
                                map.insert("symbolMeta".into(), serde_json::to_value(&model.symbols).unwrap_or(json!({})));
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
                "caseErrors": snap.case_errors,
                "cards": cards,
                "staleLinks": snap.stale_links,
            });
            let map = out.as_object_mut().unwrap();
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
            if !ctx.plugin_registry.plugins.is_empty() {
                map.insert("registeredPlugins".into(), json!(ctx.plugin_registry.ids()));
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
                    let bytes = ctx.engine.save_archive().map_err(|e| {
                        ctx.engine.undo();
                        e.to_string()
                    })?;
                    if let Err(e) = write_file_atomic(p, &bytes) {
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
                    let mut res = sweep(
                        ctx.engine.document(),
                        card_id,
                        symbol,
                        min,
                        max,
                        steps,
                        case_ids.as_deref(),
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
                    let res = manifold_eval::feasible_map_2d_with_plugins(
                        ctx.engine.document(),
                        args.get("xCardId").and_then(JsonValue::as_str),
                        args.get("xSymbol").and_then(JsonValue::as_str),
                        args.get("xMin").and_then(JsonValue::as_f64),
                        args.get("xMax").and_then(JsonValue::as_f64),
                        args.get("yCardId").and_then(JsonValue::as_str),
                        args.get("ySymbol").and_then(JsonValue::as_str),
                        args.get("yMin").and_then(JsonValue::as_f64),
                        args.get("yMax").and_then(JsonValue::as_f64),
                        args.get("resolution")
                            .and_then(JsonValue::as_u64)
                            .map(|v| v as usize),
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
            // browser + daemon plugin caches stay live and synchronized!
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
                    let parsed: JsonValue = serde_json::from_slice(&resp_bytes)
                        .unwrap_or_else(|_| json!({ "status": status }));
                    if status >= 400 {
                        return Ok((parsed, true));
                    }
                    if let (Some(h), Some(r)) = (
                        parsed.get("inputHash").and_then(JsonValue::as_str),
                        parsed.get("response"),
                    ) {
                        if let Ok(pr) = serde_json::from_value::<PluginEvalResponse>(r.clone()) {
                            ctx.plugin_cache.insert(h.to_string(), pr);
                        }
                    }
                    return Ok((parsed, false));
                }
            }

            if let Some(card_id) = args.get("cardId").and_then(JsonValue::as_str) {
                let _ = ctx.sync_from_source()?;
                let resolved = resolve_plugin_card_inputs(
                    ctx.engine.document(),
                    card_id,
                    None,
                    &ctx.plugin_cache,
                )?;
                let entry = ctx
                    .plugin_registry
                    .get(&resolved.plugin_id)
                    .cloned()
                    .ok_or_else(|| {
                        format!(
                            "Plugin '{}' is not registered in --plugins. Registered: {:?}",
                            resolved.plugin_id,
                            ctx.plugin_registry.ids()
                        )
                    })?;
                if action == "describe" {
                    let manifest = describe_plugin(&entry.program, &entry.args)?;
                    return Ok((serde_json::to_value(manifest).map_err(|e| e.to_string())?, false));
                }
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
            let entry = ctx.plugin_registry.get(plugin_id).cloned().ok_or_else(|| {
                format!(
                    "Plugin '{plugin_id}' is not registered in the human-configured plugin registry. Registered plugins: {:?}",
                    ctx.plugin_registry.ids()
                )
            })?;
            if action == "describe" {
                let manifest = describe_plugin(&entry.program, &entry.args)?;
                return Ok((serde_json::to_value(manifest).map_err(|e| e.to_string())?, false));
            }
            let corner = args
                .get("corner")
                .and_then(JsonValue::as_str)
                .unwrap_or("nominal");
            let raw_inputs = args
                .get("inputs")
                .and_then(JsonValue::as_object)
                .ok_or_else(|| "Missing 'inputs' object".to_string())?;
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
                writeln!(stdout, "{}", serde_json::to_string(&err_resp).unwrap())?;
                stdout.flush()?;
                continue;
            }
        };
        if let Some(resp) = handle_mcp_request(&req, ctx) {
            writeln!(stdout, "{}", serde_json::to_string(&resp).unwrap())?;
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
}
