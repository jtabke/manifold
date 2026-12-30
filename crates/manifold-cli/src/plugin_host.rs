//! Out-of-process Compute Plugin host (JSON-RPC 2.0 over stdio) with timeout & content-hash caching.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use manifold_eval::{plugin_input_hash, PluginResultStore};
use manifold_protocol::{ComputePluginManifest, PluginEvalRequest, PluginEvalResponse, Value};
use manifold_units::Quantity;
use serde_json::{json, Value as JsonValue};

/// Execute a trusted local plugin command (`describe` or `evaluate`) over JSON-RPC 2.0 stdio
/// with strict timeout enforcement and SI unit verification on every returned output.
pub fn describe_plugin(program: &str, args: &[String]) -> Result<ComputePluginManifest, String> {
    let resp = call_jsonrpc_stdio(program, args, "describe", json!({}), 5_000)?;
    serde_json::from_value(resp).map_err(|e| format!("Invalid plugin manifest: {e}"))
}

pub fn run_plugin_cached(
    program: &str,
    args: &[String],
    plugin_id: &str,
    corner: &str,
    inputs: &BTreeMap<String, Quantity>,
    timeout_ms: u32,
    cache: &mut PluginResultStore,
) -> Result<(String, PluginEvalResponse, bool), String> {
    let hash = plugin_input_hash(plugin_id, corner, inputs);
    if let Some(hit) = cache.get(&hash) {
        return Ok((hash, hit.clone(), true));
    }

    let wire_inputs: BTreeMap<String, Value> = inputs
        .iter()
        .map(|(k, q)| {
            let unit = manifold_units::reading_unit(*q);
            (
                k.clone(),
                Value::Scalar {
                    value: if q.absolute { q.value - 273.15 } else { q.value },
                    unit: if unit.is_empty() { "1".into() } else { unit },
                    absolute: q.absolute,
                },
            )
        })
        .collect();

    let req = PluginEvalRequest {
        inputs: wire_inputs,
        corner: corner.to_string(),
        timeout_ms,
    };
    let params = serde_json::to_value(&req).map_err(|e| e.to_string())?;
    let raw = call_jsonrpc_stdio(program, args, "evaluate", params, timeout_ms)?;
    let parsed: PluginEvalResponse =
        serde_json::from_value(raw).map_err(|e| format!("Invalid plugin eval response: {e}"))?;

    // Verify every returned output unit with `manifold-units` before accepting into the graph!
    for (name, val) in &parsed.outputs {
        if let Value::Scalar { value, unit, .. } = val {
            Quantity::from_unit(*value, unit).map_err(|e| {
                format!("Plugin output '{name}' returned invalid quantity ({value} {unit}): {e}")
            })?;
        }
    }

    cache.insert(hash.clone(), parsed.clone());
    Ok((hash, parsed, false))
}

fn call_jsonrpc_stdio(
    program: &str,
    args: &[String],
    method: &str,
    params: JsonValue,
    timeout_ms: u32,
) -> Result<JsonValue, String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn plugin '{program}': {e}"))?;

    let req_line = serde_json::to_string(&json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": method,
        "params": params
    }))
    .map_err(|e| e.to_string())?;

    if let Some(mut stdin) = child.stdin.take() {
        writeln!(stdin, "{req_line}").map_err(|e| format!("Failed writing plugin stdin: {e}"))?;
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to capture plugin stdout".to_string())?;

    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let res = reader.read_line(&mut line).map(|_| line);
        let _ = tx.send(res);
    });

    let deadline = Duration::from_millis(timeout_ms.max(100) as u64);
    let started = Instant::now();
    let line = match rx.recv_timeout(deadline) {
        Ok(Ok(l)) if !l.trim().is_empty() => l,
        Ok(Ok(_)) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Plugin exited without returning a JSON-RPC response.".to_string());
        }
        Ok(Err(e)) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("Plugin read error: {e}"));
        }
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!(
                "Plugin timed out after {} ms.",
                started.elapsed().as_millis()
            ));
        }
    };

    let _ = child.wait();
    let envelope: JsonValue =
        serde_json::from_str(&line).map_err(|e| format!("Invalid JSON-RPC from plugin: {e}"))?;
    if let Some(err) = envelope.get("error") {
        return Err(format!("Plugin error: {err}"));
    }
    envelope
        .get("result")
        .cloned()
        .ok_or_else(|| "Plugin JSON-RPC response missing 'result'.".to_string())
}
