//! Crash-safe atomic `.manifold` persistence, validation, and local daemon HTTP helper.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};

use manifold_graph::GraphEngine;

const MAX_ARCHIVE_FILE_BYTES: u64 = 256 * 1024 * 1024;
static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// Returns true when `path` uses a `.json` extension (e.g. `.manifold.json` or `.json`).
pub fn is_json_workspace_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("json"))
}

/// Crash-safe atomic file write: write to sibling temp file, `sync_all`, then `rename`.
pub fn write_file_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let stem = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("workspace.manifold");
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(".{stem}.{}.{seq}.tmp", std::process::id()));

    let write_res = (|| -> Result<(), String> {
        let mut f = File::create(&tmp_path)
            .map_err(|e| format!("Failed creating temp file {}: {e}", tmp_path.display()))?;
        f.write_all(bytes)
            .map_err(|e| format!("Failed writing temp file {}: {e}", tmp_path.display()))?;
        f.sync_all()
            .map_err(|e| format!("Failed syncing temp file {}: {e}", tmp_path.display()))?;
        drop(f);
        fs::rename(&tmp_path, path)
            .map_err(|e| format!("Failed replacing {}: {e}", path.display()))?;
        Ok(())
    })();

    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

/// Transparently load either a `.manifold` ZIP archive or a canonical `.json` workspace
/// (auto-detected by `.json` extension or leading `{`), with explicit existence, type, and size checks.
pub fn load_workspace(path: &Path) -> Result<GraphEngine, String> {
    let meta = fs::metadata(path)
        .map_err(|e| format!("Cannot open workspace '{}': {e}", path.display()))?;
    if meta.is_dir() {
        return Err(format!(
            "Workspace path '{}' is a directory, expected a .manifold or .json file.",
            path.display()
        ));
    }
    if meta.len() == 0 {
        return Err(format!(
            "Workspace file '{}' is empty (0 bytes).",
            path.display()
        ));
    }
    if meta.len() > MAX_ARCHIVE_FILE_BYTES {
        return Err(format!(
            "Workspace file '{}' ({} bytes) exceeds 256 MiB limit.",
            path.display(),
            meta.len()
        ));
    }
    let bytes =
        fs::read(path).map_err(|e| format!("Failed reading '{}': {e}", path.display()))?;
    if is_json_workspace_path(path) || manifold_graph::is_canonical_json_bytes(&bytes) {
        GraphEngine::load_canonical_json(&bytes).map_err(|e| e.to_string())
    } else {
        GraphEngine::load_archive(&bytes).map_err(|e| e.to_string())
    }
}

/// Atomically persist a workspace as canonical JSON when `path` ends with `.json`,
/// otherwise as a `.manifold` v2 ZIP archive.
pub fn save_workspace(eng: &GraphEngine, path: &Path) -> Result<(), String> {
    if is_json_workspace_path(path) {
        let json = eng.save_canonical_json().map_err(|e| e.to_string())?;
        write_file_atomic(path, json.as_bytes())
    } else {
        let bytes = eng.save_archive().map_err(|e| e.to_string())?;
        write_file_atomic(path, &bytes)
    }
}

/// Return `(modified_time, byte_len)` for lightweight external-change detection.
pub fn file_fingerprint(path: &Path) -> Option<(SystemTime, u64)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta.modified().ok()?;
    Some((mtime, meta.len()))
}

/// Generate a 256-bit random hex bearer token (using OS entropy on Unix).
pub fn generate_session_token() -> String {
    let mut bytes = [0u8; 32];
    if let Ok(mut f) = File::open("/dev/urandom") {
        let _ = f.read_exact(&mut bytes);
    } else {
        let now = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let pid = std::process::id() as u128;
        let mix = now ^ (pid << 64) ^ 0x9e37_79b9_7f4a_7c15_u128;
        for (i, b) in bytes.iter_mut().enumerate() {
            *b = ((mix >> ((i % 16) * 8)) as u8).wrapping_add(i as u8);
        }
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Minimal zero-dependency HTTP/1.1 client for talking to local `manifoldd` (`http://127.0.0.1:<port>`).
pub fn local_http_request(
    base_url: &str,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&[u8]>,
) -> Result<(u16, Vec<u8>), String> {
    let stripped = base_url
        .trim_end_matches('/')
        .strip_prefix("http://")
        .ok_or_else(|| format!("Daemon URL must start with http:// (got '{base_url}')"))?;
    let host_port = stripped.split('/').next().unwrap_or(stripped);
    let mut stream = TcpStream::connect(host_port)
        .map_err(|e| format!("Failed connecting to manifoldd at {host_port}: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let payload = body.unwrap_or(&[]);
    let mut req = format!(
        "{method} {path} HTTP/1.1\r\nHost: {host_port}\r\nConnection: close\r\n"
    );
    if let Some(tok) = token {
        if !tok.is_empty() {
            req.push_str(&format!("Authorization: Bearer {tok}\r\n"));
        }
    }
    if body.is_some() {
        req.push_str("Content-Type: application/json\r\n");
        req.push_str(&format!("Content-Length: {}\r\n", payload.len()));
    }
    req.push_str("\r\n");

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("HTTP write failed: {e}"))?;
    if !payload.is_empty() {
        stream
            .write_all(payload)
            .map_err(|e| format!("HTTP body write failed: {e}"))?;
    }

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|e| format!("HTTP read failed: {e}"))?;
    let split = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| "Malformed HTTP response from manifoldd".to_string())?;
    let header_str = String::from_utf8_lossy(&raw[..split]);
    let status = header_str
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| format!("Malformed HTTP status line: {header_str}"))?;
    let resp_body = raw[split + 4..].to_vec();
    Ok((status, resp_body))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use manifold_protocol::{
        default_planes, Card, Command, CommandBatch, ModelLayer, Rect, Tab, TabFidelity,
    };

    #[test]
    fn save_workspace_and_load_workspace_preserve_manifold_json_across_mutations() {
        let tmp = std::env::temp_dir().join(format!(
            "manifold-storage-json-{}.manifold.json",
            std::process::id()
        ));
        let mut eng = GraphEngine::new("json-preserve");
        save_workspace(&eng, &tmp).expect("initial save");
        let raw0 = fs::read_to_string(&tmp).expect("read initial json");
        assert!(raw0.trim_start().starts_with('{'), "expected canonical JSON, got: {raw0}");

        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: Some("Add card".into()),
            commands: vec![Command::AddCard {
                alias: None,
                card: Card {
                    id: "c1".into(),
                    parent_id: None,
                    name: "Stage 1".into(),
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
                            lines: vec!["x = 42 N".into()],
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
            }],
        })
        .expect("apply batch");
        save_workspace(&eng, &tmp).expect("save after mutation");

        let raw1 = fs::read(&tmp).expect("read raw bytes");
        assert!(!raw1.starts_with(b"PK\x03\x04"), "must NOT overwrite .manifold.json with ZIP bytes");
        assert!(manifold_graph::is_canonical_json_bytes(&raw1));

        let reloaded = load_workspace(&tmp).expect("reload .manifold.json");
        assert_eq!(reloaded.revision(), 1);
        assert!(reloaded.document().cards.contains_key("c1"));

        let _ = fs::remove_file(&tmp);
    }
}
