//! Out-of-process Compute Plugin host (JSON-RPC 2.0 over stdio) with human-owned registry,
//! bounded stdout/stderr, clamped timeouts, and content-hash caching.

use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use manifold_eval::{plugin_input_hash, PluginResultStore};
use manifold_protocol::{ComputePluginManifest, PluginEvalRequest, PluginEvalResponse, Value};
use manifold_units::Quantity;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};

const MAX_PLUGIN_STDOUT_BYTES: u64 = 16 * 1024 * 1024;
const MAX_PLUGIN_STDERR_BYTES: u64 = 64 * 1024;
const MIN_TIMEOUT_MS: u32 = 100;
const MAX_TIMEOUT_MS: u32 = 60_000;

/// Human-configured entry in a local plugin allowlist registry.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisteredPlugin {
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
}

/// Human-owned allowlist mapping `pluginId -> { program, args }`.
/// MCP agents can ONLY invoke plugins registered here (never arbitrary `program`/`args`).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PluginRegistry {
    pub plugins: BTreeMap<String, RegisteredPlugin>,
}

impl PluginRegistry {
    pub fn load_file(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("Failed reading plugin registry '{}': {e}", path.display()))?;
        serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid plugin registry JSON '{}': {e}", path.display()))
    }

    pub fn get(&self, plugin_id: &str) -> Option<&RegisteredPlugin> {
        self.plugins.get(plugin_id)
    }

    pub fn ids(&self) -> Vec<&str> {
        self.plugins.keys().map(String::as_str).collect()
    }
}

/// Execute a trusted local plugin command (`describe`) over JSON-RPC 2.0 stdio.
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
    let clamped_timeout = timeout_ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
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
        timeout_ms: clamped_timeout,
    };
    let params = serde_json::to_value(&req).map_err(|e| e.to_string())?;
    let raw = call_jsonrpc_stdio(program, args, "evaluate", params, clamped_timeout)?;
    let parsed: PluginEvalResponse =
        serde_json::from_value(raw).map_err(|e| format!("Invalid plugin eval response: {e}"))?;

    // Verify every returned output & artifact before accepting into cache/graph!
    for (name, val) in &parsed.outputs {
        match val {
            Value::Scalar { value, unit, .. } => {
                Quantity::from_unit(*value, unit).map_err(|e| {
                    format!("Plugin output '{name}' returned invalid quantity ({value} {unit}): {e}")
                })?;
            }
            Value::AxisSeries {
                x_values,
                values,
                unit,
                ..
            } => {
                if x_values.len() != values.len() || values.len() > 10_000 {
                    return Err(format!(
                        "Plugin AxisSeries '{name}' has invalid length (x={}, y={}, max=10000).",
                        x_values.len(),
                        values.len()
                    ));
                }
                if !x_values.iter().all(|v| v.is_finite()) || !values.iter().all(|v| v.is_finite())
                {
                    return Err(format!(
                        "Plugin AxisSeries '{name}' contains non-finite (NaN/Inf) values."
                    ));
                }
                Quantity::from_unit(1.0, unit).map_err(|e| {
                    format!("Plugin AxisSeries '{name}' has invalid unit '{unit}': {e}")
                })?;
            }
            _ => {}
        }
    }
    if parsed.artifacts.len() > 4 {
        return Err(format!(
            "Plugin returned {} artifacts (max 4).",
            parsed.artifacts.len()
        ));
    }
    for art in &parsed.artifacts {
        validate_plugin_artifact(&art.name, &art.mime, &art.data_base64)?;
    }

    cache.insert(hash.clone(), parsed.clone());
    Ok((hash, parsed, false))
}

/// Zero-dependency strict security gate for plugin visual artifacts (PNG & SVG only).
/// Neutralizes SVG XSS/XXE/SSRF and PNG decompression bombs before caching or serving.
pub fn validate_plugin_artifact(name: &str, mime: &str, data_base64: &str) -> Result<Vec<u8>, String> {
    let bytes = decode_base64(data_base64)
        .ok_or_else(|| format!("Artifact '{name}' has invalid base64."))?;
    match mime {
        "image/png" => {
            if bytes.len() > 2 * 1024 * 1024 {
                return Err(format!("PNG artifact '{name}' exceeds 2 MiB limit."));
            }
            if bytes.len() < 24 || &bytes[0..8] != b"\x89PNG\r\n\x1a\n" {
                return Err(format!("Artifact '{name}' is not a valid PNG."));
            }
            let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
            let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
            if w == 0 || h == 0 || w > 4096 || h > 4096 {
                return Err(format!(
                    "PNG artifact '{name}' dimensions {w}x{h} exceed 4096x4096 cap."
                ));
            }
            Ok(bytes)
        }
        "image/svg+xml" => {
            if bytes.len() > 512 * 1024 {
                return Err(format!("SVG artifact '{name}' exceeds 512 KiB limit."));
            }
            let text = std::str::from_utf8(&bytes)
                .map_err(|_| format!("SVG artifact '{name}' is not valid UTF-8."))?;
            let lower = text.to_ascii_lowercase();
            for forbidden in [
                "<!doctype",
                "<!entity",
                "<script",
                "<foreignobject",
                "<iframe",
                "<object",
                "<embed",
                "javascript:",
                "http://",
                "https://",
                "@import",
            ] {
                if lower.contains(forbidden) {
                    return Err(format!(
                        "SVG artifact '{name}' rejected by security policy (contains '{forbidden}')."
                    ));
                }
            }
            // Reject inline event handlers (`onload=`, `onclick=`, etc.)
            for chunk in lower.split("on").skip(1) {
                if let Some(eq) = chunk.find('=') {
                    let ident = chunk[..eq].trim();
                    if !ident.is_empty() && ident.len() <= 24 && ident.chars().all(|c| c.is_ascii_alphabetic()) {
                        return Err(format!(
                            "SVG artifact '{name}' rejected by security policy (event handler 'on{ident}')."
                        ));
                    }
                }
            }
            Ok(bytes)
        }
        _ => Err(format!(
            "Artifact '{name}' uses disallowed MIME '{mime}' (only image/png and image/svg+xml allowed)."
        )),
    }
}

pub fn decode_base64(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0u8;
    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            break;
        }
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        buf = (buf << 6) | (v as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }
    Some(out)
}

fn call_jsonrpc_stdio(
    program: &str,
    args: &[String],
    method: &str,
    params: JsonValue,
    timeout_ms: u32,
) -> Result<JsonValue, String> {
    let clamped_timeout = timeout_ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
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
    let stderr = child.stderr.take();

    // Drain stderr concurrently (capped at 64 KiB) so noisy plugins never deadlock on full pipe!
    let stderr_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(err) = stderr {
            let _ = err.take(MAX_PLUGIN_STDERR_BYTES).read_to_end(&mut buf);
        }
        String::from_utf8_lossy(&buf).trim().to_string()
    });

    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(stdout.take(MAX_PLUGIN_STDOUT_BYTES));
        let mut line = String::new();
        let res = reader.read_line(&mut line).map(|_| line);
        let _ = tx.send(res);
    });

    let deadline = Duration::from_millis(clamped_timeout as u64);
    let started = Instant::now();
    let line = match rx.recv_timeout(deadline) {
        Ok(Ok(l)) if !l.trim().is_empty() => l,
        Ok(Ok(_)) => {
            let _ = child.kill();
            let _ = child.wait();
            let err_tail = stderr_handle.join().unwrap_or_default();
            return Err(if err_tail.is_empty() {
                "Plugin exited without returning a JSON-RPC response.".to_string()
            } else {
                format!("Plugin exited without returning a JSON-RPC response. stderr: {err_tail}")
            });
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

    // Bounded 200 ms grace wait after receiving response so hung shutdowns never block the host.
    let grace_deadline = Instant::now() + Duration::from_millis(200);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < grace_deadline => {
                std::thread::sleep(Duration::from_millis(10));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
        }
    }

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
