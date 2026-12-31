//! Out-of-process Compute Plugin host (JSON-RPC 2.0 over stdio) with human-owned registry,
//! bounded stdout/stderr, clamped timeouts, declared-unit input conversion, and content-hash caching.

use std::collections::{BTreeMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use manifold_eval::{
    evaluate_document_with_plugins, plugin_input_hash, resolve_plugin_card_inputs,
    PluginResultStore,
};
use manifold_protocol::{
    CardStatus, ComputePluginManifest, Document, PluginEvalRequest, PluginEvalResponse, Value,
};
use manifold_units::{Dimension, Quantity};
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

fn resolve_registry_relative_path(raw: &str, registry_dir: &Path, is_program: bool) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return raw.to_string();
    }
    let p = Path::new(trimmed);
    if p.is_absolute() {
        return raw.to_string();
    }
    // Keep bare executable names like "python3" on PATH; only resolve relative paths for `program`.
    if is_program && !trimmed.contains('/') && !trimmed.contains('\\') && !trimmed.starts_with('.') {
        return raw.to_string();
    }
    let from_reg = registry_dir.join(p);
    if from_reg.exists() {
        return from_reg
            .canonicalize()
            .unwrap_or(from_reg)
            .to_string_lossy()
            .into_owned();
    }
    if p.exists() {
        return p
            .canonicalize()
            .unwrap_or_else(|_| p.to_path_buf())
            .to_string_lossy()
            .into_owned();
    }
    if let Some(parent) = registry_dir.parent() {
        let from_parent = parent.join(p);
        if from_parent.exists() {
            return from_parent
                .canonicalize()
                .unwrap_or(from_parent)
                .to_string_lossy()
                .into_owned();
        }
    }
    raw.to_string()
}

impl PluginRegistry {
    pub fn load_file(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("Failed reading plugin registry '{}': {e}", path.display()))?;
        let mut reg: Self = serde_json::from_str(&raw)
            .map_err(|e| format!("Invalid plugin registry JSON '{}': {e}", path.display()))?;

        let abs_path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        let registry_dir = abs_path
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));

        for entry in reg.plugins.values_mut() {
            entry.program = resolve_registry_relative_path(&entry.program, registry_dir, true);
            for arg in &mut entry.args {
                *arg = resolve_registry_relative_path(arg, registry_dir, false);
            }
        }
        Ok(reg)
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

fn convert_input_for_port(q: Quantity, port_unit: &str) -> Result<Value, String> {
    let trimmed = port_unit.trim();
    let target = if trimmed.is_empty() { "1" } else { trimmed };
    let is_abs_temp = matches!(target, "°C" | "degC" | "°F" | "degF");
    let converted = if is_abs_temp && q.dimension.same(Dimension::TEMPERATURE) && !q.absolute {
        Quantity {
            absolute: true,
            ..q
        }
        .to_unit(target)
    } else {
        q.to_unit(target)
    }
    .map_err(|e| e.to_string())?;
    Ok(Value::Scalar {
        value: converted,
        unit: target.to_string(),
        absolute: is_abs_temp,
    })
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

    // Query manifest so every scalar input is converted to its declared port unit (e.g. mm, mOhm, kW)
    // BEFORE crossing the JSON-RPC boundary.
    let manifest = describe_plugin(program, args)?;
    let port_units: BTreeMap<&str, &str> = manifest
        .inputs
        .iter()
        .map(|p| (p.name.as_str(), p.unit.as_str()))
        .collect();

    let mut wire_inputs: BTreeMap<String, Value> = BTreeMap::new();
    for (k, q) in inputs {
        let val = if let Some(&declared_unit) = port_units.get(k.as_str()) {
            convert_input_for_port(*q, declared_unit).map_err(|e| {
                format!(
                    "Plugin '{plugin_id}' input '{k}' cannot convert to declared unit '{declared_unit}': {e}"
                )
            })?
        } else {
            let unit = manifold_units::reading_unit(*q);
            Value::Scalar {
                value: if q.absolute { q.value - 273.15 } else { q.value },
                unit: if unit.is_empty() { "1".into() } else { unit },
                absolute: q.absolute,
            }
        };
        wire_inputs.insert(k.clone(), val);
    }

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

/// Evaluate all registered compute-plugin cards reachable under `case_ids` (supporting chained
/// plugin cards via bounded fixed-point passes) and store results into `cache`.
pub fn evaluate_document_plugins(
    doc: &Document,
    case_ids: Option<&[String]>,
    registry: &PluginRegistry,
    cache: &mut PluginResultStore,
) -> Result<usize, String> {
    if registry.plugins.is_empty() {
        return Ok(0);
    }
    let mut executed = 0usize;
    let mut attempted: HashSet<(String, String)> = HashSet::new();
    let max_passes = doc.cards.len().max(1) + 1;

    for _ in 0..max_passes {
        let snap = evaluate_document_with_plugins(doc, case_ids, cache);
        let pending: Vec<(String, String, String)> = snap
            .cards
            .iter()
            .filter_map(|(cid, ce)| match &ce.status {
                CardStatus::PendingPlugin {
                    plugin_id,
                    input_hash,
                } if registry.get(plugin_id).is_some()
                    && !attempted.contains(&(cid.clone(), input_hash.clone())) =>
                {
                    Some((cid.clone(), plugin_id.clone(), input_hash.clone()))
                }
                _ => None,
            })
            .collect();

        if pending.is_empty() {
            break;
        }

        let mut progressed = false;
        for (cid, _plugin_id, hash) in pending {
            attempted.insert((cid.clone(), hash));
            let resolved = resolve_plugin_card_inputs(doc, &cid, case_ids, cache)?;
            if let Some(entry) = registry.get(&resolved.plugin_id) {
                let (_, _, hit) = run_plugin_cached(
                    &entry.program,
                    &entry.args,
                    &resolved.plugin_id,
                    &resolved.case_key,
                    &resolved.inputs,
                    15_000,
                    cache,
                )?;
                if !hit {
                    executed += 1;
                }
                progressed = true;
            }
        }
        if !progressed {
            break;
        }
    }

    Ok(executed)
}

/// Evaluate registered plugins for the requested case set and optionally for every defined Case
/// in `doc.cases` (so Compare Matrix / HTML case switchers have populated plugin outputs).
pub fn evaluate_workspace_plugins_for_cases(
    doc: &Document,
    requested_cases: Option<&[String]>,
    include_all_cases: bool,
    registry: &PluginRegistry,
    cache: &mut PluginResultStore,
) -> Result<usize, String> {
    if registry.plugins.is_empty() {
        return Ok(0);
    }
    let mut executed = evaluate_document_plugins(doc, requested_cases, registry, cache)?;
    if include_all_cases {
        for case in &doc.cases {
            let single = [case.id.clone()];
            executed += evaluate_document_plugins(doc, Some(&single), registry, cache)?;
        }
    }
    Ok(executed)
}

/// Extract ranges of validated benign `<!doctype svg ...>` declarations (no internal `[` subset).
/// Returns `Err` if any `<!doctype` declaration is malformed, non-SVG, or contains an internal DTD subset.
fn validate_svg_doctypes(name: &str, lower: &str) -> Result<Vec<(usize, usize)>, String> {
    let mut ranges = Vec::new();
    let mut search_from = 0usize;
    while let Some(rel) = lower[search_from..].find("<!doctype") {
        let start = search_from + rel;
        let Some(end_rel) = lower[start..].find('>') else {
            return Err(format!(
                "SVG artifact '{name}' rejected by security policy (unterminated DOCTYPE)."
            ));
        };
        let end = start + end_rel;
        let decl = &lower[start..=end];
        if decl.contains('[') {
            return Err(format!(
                "SVG artifact '{name}' rejected by security policy (DOCTYPE internal subset forbidden)."
            ));
        }
        let after_kw = decl["<!doctype".len()..decl.len() - 1].trim_start();
        let is_svg_root = after_kw == "svg"
            || after_kw
                .strip_prefix("svg")
                .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_whitespace()));
        if !is_svg_root {
            return Err(format!(
                "SVG artifact '{name}' rejected by security policy (non-SVG DOCTYPE forbidden)."
            ));
        }
        ranges.push((start, end));
        search_from = end + 1;
    }
    Ok(ranges)
}

fn is_xmlns_attribute_value(lower: &str, uri_start: usize) -> bool {
    let prefix = lower[..uri_start].trim_end();
    let Some(before_quote) = prefix.strip_suffix('"').or_else(|| prefix.strip_suffix('\'')) else {
        return false;
    };
    let Some(before_eq) = before_quote.trim_end().strip_suffix('=') else {
        return false;
    };
    let attr_tail = before_eq.trim_end();
    let attr_start = attr_tail
        .rfind(|c: char| !(c.is_ascii_alphanumeric() || c == ':' || c == '-' || c == '_'))
        .map(|i| i + 1)
        .unwrap_or(0);
    let attr_name = &attr_tail[attr_start..];
    attr_name == "xmlns"
        || attr_name
            .strip_prefix("xmlns:")
            .is_some_and(|ns| !ns.is_empty() && ns.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
}

fn validate_svg_urls(name: &str, lower: &str, doctype_ranges: &[(usize, usize)]) -> Result<(), String> {
    const ALLOWED_XMLNS_URIS: [&str; 6] = [
        "http://www.w3.org/2000/svg",
        "https://www.w3.org/2000/svg",
        "http://www.w3.org/1999/xlink",
        "https://www.w3.org/1999/xlink",
        "http://www.w3.org/2000/xmlns/",
        "https://www.w3.org/2000/xmlns/",
    ];

    for scheme in ["http://", "https://"] {
        let mut search_from = 0usize;
        while let Some(rel) = lower[search_from..].find(scheme) {
            let start = search_from + rel;
            let end = lower[start..]
                .find(|c: char| c.is_ascii_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | ')'))
                .map(|off| start + off)
                .unwrap_or(lower.len());
            let uri = &lower[start..end];

            let in_benign_doctype = doctype_ranges
                .iter()
                .any(|&(ds, de)| start > ds && end <= de)
                && (uri.starts_with("http://www.w3.org/graphics/svg/")
                    || uri.starts_with("https://www.w3.org/graphics/svg/"));

            let is_allowed_xmlns =
                ALLOWED_XMLNS_URIS.contains(&uri) && is_xmlns_attribute_value(lower, start);

            if !in_benign_doctype && !is_allowed_xmlns {
                return Err(format!(
                    "SVG artifact '{name}' rejected by security policy (external URL '{uri}' forbidden)."
                ));
            }
            search_from = end;
        }
    }

    // Explicitly block protocol-relative or active schemes inside `href=` / `xlink:href=` / `src=`
    let bytes = lower.as_bytes();
    for attr in ["href", "src"] {
        let mut search_from = 0usize;
        while let Some(rel) = lower[search_from..].find(attr) {
            let start = search_from + rel;
            let boundary_ok = start == 0 || {
                let prev = bytes[start - 1];
                !(prev.is_ascii_alphanumeric() || prev == b'-' || prev == b'_')
            };
            let after_attr = start + attr.len();
            if boundary_ok {
                let rest = lower[after_attr..].trim_start();
                if let Some(after_eq) = rest.strip_prefix('=') {
                    let val_raw = after_eq.trim_start();
                    let val = if let Some(q) = val_raw.strip_prefix('"') {
                        q.split('"').next().unwrap_or("")
                    } else if let Some(q) = val_raw.strip_prefix('\'') {
                        q.split('\'').next().unwrap_or("")
                    } else {
                        val_raw
                            .split(|c: char| c.is_ascii_whitespace() || c == '>')
                            .next()
                            .unwrap_or("")
                    }
                    .trim();
                    if val.starts_with("//")
                        || val.starts_with("http://")
                        || val.starts_with("https://")
                        || val.starts_with("javascript:")
                        || val.starts_with("vbscript:")
                        || val.starts_with("data:text/html")
                    {
                        return Err(format!(
                            "SVG artifact '{name}' rejected by security policy (unsafe {attr}='{val}')."
                        ));
                    }
                }
            }
            search_from = after_attr;
        }
    }
    Ok(())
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
                "<!entity",
                "<script",
                "<foreignobject",
                "<iframe",
                "<object",
                "<embed",
                "javascript:",
                "vbscript:",
                "data:text/html",
                "@import",
            ] {
                if lower.contains(forbidden) {
                    return Err(format!(
                        "SVG artifact '{name}' rejected by security policy (contains '{forbidden}')."
                    ));
                }
            }

            let doctype_ranges = validate_svg_doctypes(name, &lower)?;
            validate_svg_urls(name, &lower, &doctype_ranges)?;

            // Reject inline event handlers (`onload=`, `onclick=`, `<svg/onerror=...>`, etc.)
            // using identifier-boundary scanning so `<polygon points="...">` and `version="1.1"` pass.
            let bytes_lower = lower.as_bytes();
            let mut i = 0usize;
            while i + 3 < bytes_lower.len() {
                if bytes_lower[i] == b'o' && bytes_lower[i + 1] == b'n' {
                    let prev_ok = i == 0 || {
                        let prev = bytes_lower[i - 1];
                        !(prev.is_ascii_alphanumeric() || prev == b'-' || prev == b'_' || prev == b':')
                    };
                    if prev_ok {
                        let mut j = i + 2;
                        while j < bytes_lower.len() && bytes_lower[j].is_ascii_alphabetic() {
                            j += 1;
                        }
                        let ident_len = j - (i + 2);
                        if ident_len > 0 && ident_len <= 24 {
                            let mut k = j;
                            while k < bytes_lower.len() && bytes_lower[k].is_ascii_whitespace() {
                                k += 1;
                            }
                            if k < bytes_lower.len() && bytes_lower[k] == b'=' {
                                let ident = &lower[i + 2..j];
                                return Err(format!(
                                    "SVG artifact '{name}' rejected by security policy (event handler 'on{ident}')."
                                ));
                            }
                        }
                    }
                }
                i += 1;
            }
            Ok(bytes)
        }
        _ => Err(format!(
            "Artifact '{name}' uses disallowed MIME '{mime}' (only image/png and image/svg+xml allowed)."
        )),
    }
}

pub fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn svg_artifact_validator_allows_w3c_xmlns_and_benign_doctype_while_blocking_xss_and_ssrf() {
        let valid_w3c_svg = concat!(
            r#"<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" viewBox="0 0 100 100">"#,
            r#"<defs><rect id="box" width="10" height="10"/></defs>"#,
            r##"<polygon points="0,0 50,50 0,50" fill="#38bdf8"/>"##,
            r##"<use xlink:href="#box" x="10" y="10"/>"##,
            r#"</svg>"#
        );
        let ok_b64 = encode_base64(valid_w3c_svg.as_bytes());
        assert!(
            validate_plugin_artifact("plot.svg", "image/svg+xml", &ok_b64).is_ok(),
            "standard W3C SVG with xmlns, xlink, benign DOCTYPE, and <polygon points> must pass"
        );

        let attacks = [
            r#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><rect onclick = "evil()"/></svg>"#,
            r#"<svg/onerror=alert(1)></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)">x</a></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/leak.png"/></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="http://evil.example/leak.png"/></svg>"#,
            r#"<svg xmlns="http://www.w3.org/2000/svg"><image href="http://www.w3.org/2000/svg"/></svg>"#,
            r#"<!DOCTYPE svg [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]><svg>&xxe;</svg>"#,
        ];
        for attack in attacks {
            let b64 = encode_base64(attack.as_bytes());
            assert!(
                validate_plugin_artifact("bad.svg", "image/svg+xml", &b64).is_err(),
                "SVG attack should have been rejected: {attack}"
            );
        }
    }

    #[test]
    fn plugin_registry_resolves_relative_paths_against_registry_parent_dir() {
        let base = std::env::temp_dir().join(format!("manifold-reg-rel-{}", std::process::id()));
        let sub = base.join("scripts");
        let _ = std::fs::create_dir_all(&sub);
        let script_path = sub.join("echo_plugin.py");
        std::fs::write(&script_path, "# dummy plugin\n").unwrap();

        let reg_path = base.join("registry.json");
        std::fs::write(
            &reg_path,
            r#"{
              "plugins": {
                "demo.echo": {
                  "program": "python3",
                  "args": ["scripts/echo_plugin.py", "--flag"]
                }
              }
            }"#,
        )
        .unwrap();

        let reg = PluginRegistry::load_file(&reg_path).expect("load registry");
        let entry = reg.get("demo.echo").expect("demo.echo entry");
        assert_eq!(entry.program, "python3");
        let expected = script_path.canonicalize().unwrap().to_string_lossy().to_string();
        assert_eq!(entry.args[0], expected);
        assert_eq!(entry.args[1], "--flag");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn run_plugin_converts_scalar_inputs_to_declared_port_units_before_rpc() {
        let sdk_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins/python-sdk");
        let script_path = std::env::temp_dir().join(format!(
            "manifold-unit-echo-{}.py",
            std::process::id()
        ));
        let script = format!(
            concat!(
                "import sys\n",
                "sys.path.insert(0, {:?})\n",
                "from manifold_plugin import block\n",
                "@block(\n",
                "    id='test.unit_echo',\n",
                "    name='Unit Echo',\n",
                "    inputs=[('L', 'mm'), ('P', 'kW'), ('R', 'mOhm'), ('T', 'degC')],\n",
                "    outputs=[('L_mm', '1'), ('P_kw', '1'), ('R_mohm', '1'), ('T_c', '1')],\n",
                ")\n",
                "def solve(inputs, _corner):\n",
                "    return {{\n",
                "        'L_mm': (inputs['L'], '1'),\n",
                "        'P_kw': (inputs['P'], '1'),\n",
                "        'R_mohm': (inputs['R'], '1'),\n",
                "        'T_c': (inputs['T'], '1'),\n",
                "    }}\n",
                "if __name__ == '__main__':\n",
                "    solve.serve_stdio()\n"
            ),
            sdk_dir.canonicalize().unwrap().to_string_lossy()
        );
        std::fs::write(&script_path, script).unwrap();
        let args = vec![script_path.to_string_lossy().to_string()];

        let mut inputs = BTreeMap::new();
        // Manifold stores SI: 1.5 m -> must reach plugin as 1500 mm, 2500 W -> 2.5 kW, 0.025 ohm -> 25 mOhm, 300 K -> 26.85 degC!
        inputs.insert("L".into(), Quantity::from_unit(1.5, "m").unwrap());
        inputs.insert("P".into(), Quantity::from_unit(2500.0, "W").unwrap());
        inputs.insert("R".into(), Quantity::from_unit(0.025, "ohm").unwrap());
        inputs.insert("T".into(), Quantity::from_unit(300.0, "K").unwrap());

        let mut cache = PluginResultStore::new();
        let (_, resp, _) = run_plugin_cached(
            "python3",
            &args,
            "test.unit_echo",
            "nominal",
            &inputs,
            5_000,
            &mut cache,
        )
        .expect("unit-converted eval");

        let get_val = |k: &str| match resp.outputs.get(k) {
            Some(Value::Scalar { value, .. }) => *value,
            other => panic!("expected scalar for {k}, got {other:?}"),
        };
        assert!((get_val("L_mm") - 1500.0).abs() < 1e-6, "got {}", get_val("L_mm"));
        assert!((get_val("P_kw") - 2.5).abs() < 1e-6, "got {}", get_val("P_kw"));
        assert!((get_val("R_mohm") - 25.0).abs() < 1e-6, "got {}", get_val("R_mohm"));
        assert!((get_val("T_c") - 26.85).abs() < 1e-6, "got {}", get_val("T_c"));

        // Dimension mismatch (kg passed to mm input) must error before spawning evaluate!
        let mut bad_inputs = inputs.clone();
        bad_inputs.insert("L".into(), Quantity::from_unit(10.0, "kg").unwrap());
        let err = run_plugin_cached(
            "python3",
            &args,
            "test.unit_echo",
            "bad-dim",
            &bad_inputs,
            5_000,
            &mut cache,
        );
        assert!(err.is_err(), "expected dimension mismatch error");

        let _ = std::fs::remove_file(&script_path);
    }
}
