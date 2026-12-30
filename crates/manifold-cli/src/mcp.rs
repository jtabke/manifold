//! Universal MCP Server (`manifold mcp`) over JSON-RPC 2.0 stdio.
//! Exposes 5 orthogonal tools with total `tools/list` schema strictly < 6 KB.

use std::collections::BTreeMap;
use std::io::{self, BufRead, Write};
use std::path::Path;

use manifold_eval::{
    evaluate_document, prepare_edit, sensitivity, solve_for, sweep, PluginResultStore,
};
use manifold_graph::GraphEngine;
use manifold_protocol::CommandBatch;
use manifold_units::Quantity;
use serde_json::{json, Value as JsonValue};

use crate::plugin_host::run_plugin_cached;

/// Compact 5-tool MCP manifest strictly under the 6 KB schema budget.
pub fn mcp_tools_list() -> JsonValue {
    json!([
        {
            "name": "capabilities",
            "description": "Discover Manifold v2 Card+Link+Case command schemas and topics.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "topic": { "type": "string", "enum": ["commands", "card", "link", "case", "explore"] }
                }
            }
        },
        {
            "name": "inspect_graph",
            "description": "Return bounded summary of Cards, Links, Cases, gates, Compare Matrix, and stale links.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "caseIds": { "type": "array", "items": { "type": "string" } },
                    "tag": { "type": "string" }
                }
            }
        },
        {
            "name": "prepare_edit",
            "description": "Stage an atomic CommandBatch and return Proposal diff, semantic changes, gate deltas, and issues without mutating live state.",
            "inputSchema": {
                "type": "object",
                "required": ["batch"],
                "properties": {
                    "batch": { "type": "object" },
                    "apply": { "type": "boolean", "description": "Optional: apply immediately only in explicit direct-edit mode." }
                }
            }
        },
        {
            "name": "explore",
            "description": "Run sub-millisecond Rust physics queries: impact_graph, sensitivity, sweep, or solve_for.",
            "inputSchema": {
                "type": "object",
                "required": ["action"],
                "properties": {
                    "action": { "type": "string", "enum": ["impact", "sensitivity", "sweep", "solve_for"] },
                    "cardId": { "type": "string" },
                    "symbol": { "type": "string" },
                    "gateLineIndex": { "type": "integer" },
                    "inputCardId": { "type": "string" },
                    "inputSymbol": { "type": "string" },
                    "min": { "type": "number" },
                    "max": { "type": "number" },
                    "steps": { "type": "integer" }
                }
            }
        },
        {
            "name": "run_plugin",
            "description": "Run a trusted local compute plugin (JSON-RPC stdio) with SI unit checks and content-hash caching.",
            "inputSchema": {
                "type": "object",
                "required": ["program", "pluginId", "inputs"],
                "properties": {
                    "program": { "type": "string" },
                    "args": { "type": "array", "items": { "type": "string" } },
                    "pluginId": { "type": "string" },
                    "corner": { "type": "string" },
                    "inputs": { "type": "object" },
                    "timeoutMs": { "type": "integer" }
                }
            }
        }
    ])
}

pub fn handle_mcp_request(
    req: &JsonValue,
    engine: &mut GraphEngine,
    file_path: Option<&Path>,
    plugin_cache: &mut PluginResultStore,
) -> Option<JsonValue> {
    let id = req.get("id")?.clone();
    let method = req.get("method").and_then(JsonValue::as_str).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or(json!({}));

    let result = match method {
        "initialize" => Ok(json!({
            "protocolVersion": "2024-11-05",
            "capabilities": { "tools": {} },
            "serverInfo": { "name": "manifold-v2", "version": env!("CARGO_PKG_VERSION") }
        })),
        "tools/list" => Ok(json!({ "tools": mcp_tools_list() })),
        "tools/call" => {
            let name = params.get("name").and_then(JsonValue::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            call_tool(name, &args, engine, file_path, plugin_cache).map(|val| {
                json!({
                    "content": [{ "type": "text", "text": serde_json::to_string(&val).unwrap_or_default() }]
                })
            })
        }
        _ => Err(format!("Unsupported MCP method: {method}")),
    };

    Some(match result {
        Ok(res) => json!({ "jsonrpc": "2.0", "id": id, "result": res }),
        Err(msg) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": msg } }),
    })
}

fn call_tool(
    name: &str,
    args: &JsonValue,
    engine: &mut GraphEngine,
    file_path: Option<&Path>,
    plugin_cache: &mut PluginResultStore,
) -> Result<JsonValue, String> {
    match name {
        "capabilities" => {
            let topic = args.get("topic").and_then(JsonValue::as_str).unwrap_or("commands");
            Ok(json!({
                "primitives": ["Card", "Link", "Case"],
                "topic": topic,
                "commands": [
                    "addCard", "moveCards", "updateCard", "deleteCards",
                    "setActiveTab", "upsertTab", "patchTabLines", "removeTab",
                    "setSymbolMeta", "setMuted", "setTags", "setPlanes", "setCount",
                    "addLink", "setLinkMuted", "deleteLinks",
                    "upsertCase", "setActiveCases", "adoptCase", "deleteCase",
                    "attachMarkup", "clearMarkup"
                ],
                "uncertaintySyntax": "x = 10 ± 0.5 kW or x = 25 mOhm ± 10%"
            }))
        }
        "inspect_graph" => {
            let case_ids: Option<Vec<String>> = args
                .get("caseIds")
                .and_then(|v| serde_json::from_value(v.clone()).ok());
            let tag = args.get("tag").and_then(JsonValue::as_str);
            let doc = engine.document();
            let snap = evaluate_document(doc, case_ids.as_deref());
            let cards: Vec<JsonValue> = doc
                .cards
                .values()
                .filter(|c| tag.is_none_or(|t| c.tags.iter().any(|x| x == t)))
                .map(|c| {
                    let ce = snap.cards.get(&c.id);
                    json!({
                        "id": c.id,
                        "name": c.name,
                        "tags": c.tags,
                        "muted": c.muted,
                        "count": c.count,
                        "activeTab": ce.and_then(|e| e.active_tab.clone()),
                        "symbols": ce.map(|e| e.symbols.iter().map(|(k, v)| (k, &v.formatted)).collect::<BTreeMap<_, _>>()),
                        "gates": ce.map(|e| &e.gates),
                    })
                })
                .collect();
            Ok(json!({
                "docId": doc.id,
                "revision": doc.revision,
                "activeCases": snap.active_cases,
                "passingGates": snap.passing_gates,
                "totalGates": snap.total_gates,
                "cards": cards,
                "links": snap.links,
                "cases": doc.cases.iter().map(|c| json!({"id": c.id, "name": c.name, "status": c.status})).collect::<Vec<_>>(),
                "compareMatrix": snap.compare_matrix,
                "staleLinks": snap.stale_links
            }))
        }
        "prepare_edit" => {
            let batch_val = args
                .get("batch")
                .ok_or_else(|| "Missing required 'batch' argument.".to_string())?;
            let batch: CommandBatch = serde_json::from_value(batch_val.clone())
                .map_err(|e| format!("Invalid CommandBatch: {e}"))?;
            let proposal = prepare_edit(engine, &batch);
            let apply_now = args.get("apply").and_then(JsonValue::as_bool).unwrap_or(false);
            if apply_now && proposal.can_apply {
                engine
                    .apply_batch(&batch)
                    .map_err(|e| format!("Apply failed: {e}"))?;
                if let Some(p) = file_path {
                    let bytes = engine.save_archive().map_err(|e| e.to_string())?;
                    std::fs::write(p, bytes).map_err(|e| e.to_string())?;
                }
            }
            serde_json::to_value(&proposal).map_err(|e| e.to_string())
        }
        "explore" => {
            let action = args.get("action").and_then(JsonValue::as_str).unwrap_or("");
            let card_id = args.get("cardId").and_then(JsonValue::as_str).unwrap_or("");
            let symbol = args.get("symbol").and_then(JsonValue::as_str).unwrap_or("");
            match action {
                "impact" => {
                    serde_json::to_value(engine.impact_graph(card_id)).map_err(|e| e.to_string())
                }
                "sensitivity" => serde_json::to_value(sensitivity(
                    engine.document(),
                    card_id,
                    symbol,
                    None,
                ))
                .map_err(|e| e.to_string()),
                "sweep" => {
                    let min = args.get("min").and_then(JsonValue::as_f64).unwrap_or(0.0);
                    let max = args.get("max").and_then(JsonValue::as_f64).unwrap_or(100.0);
                    let steps = args.get("steps").and_then(JsonValue::as_u64).unwrap_or(11) as usize;
                    serde_json::to_value(sweep(
                        engine.document(),
                        card_id,
                        symbol,
                        min,
                        max,
                        steps,
                        None,
                    ))
                    .map_err(|e| e.to_string())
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
                    let min = args.get("min").and_then(JsonValue::as_f64).unwrap_or(0.0);
                    let max = args.get("max").and_then(JsonValue::as_f64).unwrap_or(100.0);
                    serde_json::to_value(solve_for(
                        engine.document(),
                        card_id,
                        gate_line,
                        in_card,
                        in_sym,
                        min,
                        max,
                        None,
                    ))
                    .map_err(|e| e.to_string())
                }
                _ => Err(format!("Unsupported explore action: {action}")),
            }
        }
        "run_plugin" => {
            let program = args
                .get("program")
                .and_then(JsonValue::as_str)
                .ok_or_else(|| "Missing 'program'".to_string())?;
            let prog_args: Vec<String> = args
                .get("args")
                .and_then(|v| serde_json::from_value(v.clone()).ok())
                .unwrap_or_default();
            let plugin_id = args
                .get("pluginId")
                .and_then(JsonValue::as_str)
                .ok_or_else(|| "Missing 'pluginId'".to_string())?;
            let corner = args
                .get("corner")
                .and_then(JsonValue::as_str)
                .unwrap_or("nominal");
            let timeout_ms = args
                .get("timeoutMs")
                .and_then(JsonValue::as_u64)
                .unwrap_or(10_000) as u32;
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
                let unit = v
                    .get("unit")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("1");
                let q = Quantity::from_unit(val, unit).map_err(|e| e.to_string())?;
                inputs.insert(k.clone(), q);
            }
            let (hash, resp, cache_hit) = run_plugin_cached(
                program,
                &prog_args,
                plugin_id,
                corner,
                &inputs,
                timeout_ms,
                plugin_cache,
            )?;
            Ok(json!({
                "inputHash": hash,
                "cacheHit": cache_hit,
                "response": resp
            }))
        }
        _ => Err(format!("Unknown tool: {name}")),
    }
}

pub fn run_mcp_stdio(engine: &mut GraphEngine, file_path: Option<&Path>) -> io::Result<()> {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    let mut plugin_cache = PluginResultStore::new();
    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let Ok(req) = serde_json::from_str::<JsonValue>(&line) else {
            continue;
        };
        if let Some(resp) = handle_mcp_request(&req, engine, file_path, &mut plugin_cache) {
            writeln!(stdout, "{}", serde_json::to_string(&resp).unwrap())?;
            stdout.flush()?;
        }
    }
    Ok(())
}
