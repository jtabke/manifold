//! Non-executable `.manifold` v2 ZIP archive reader and writer.
//!
//! Archive layout:
//! - `manifest.json` (`{ "format": "manifold-v2", "version": 2 }`)
//! - `document.json` (serialized `Document`)
//! - `assets/<sha256>` (content-addressed binary assets verified on load)

use std::collections::{BTreeMap, HashSet};
use std::io::{Cursor, Read, Write};

use manifold_protocol::{AssetHash, Document, Edge, NodeKind, PortDirection};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::commands::{validate_corner_acyclic, validate_node_kind, validate_rect};
use crate::{sha256_hex, GraphError};

const MAX_ENTRY_BYTES: u64 = 64 * 1024 * 1024; // 64 MiB per entry
const MAX_TOTAL_BYTES: u64 = 256 * 1024 * 1024; // 256 MiB total decompressed archive cap
const MAX_ARCHIVE_ENTRIES: usize = 4096;

const ARCHIVE_FORMAT_VERSION: u32 = 2;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveManifest {
    format: String,
    version: u32,
    #[serde(default = "default_min_reader")]
    min_reader_version: u32,
}

fn default_min_reader() -> u32 {
    2
}

pub fn write_archive(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
) -> Result<Vec<u8>, GraphError> {
    let cursor = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(cursor);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let manifest = ArchiveManifest {
        format: "manifold-v2".to_string(),
        version: ARCHIVE_FORMAT_VERSION,
        min_reader_version: 2,
    };
    let manifest_json =
        serde_json::to_vec_pretty(&manifest).map_err(|e| GraphError::Archive(e.to_string()))?;
    zip.start_file("manifest.json", opts)
        .map_err(|e| GraphError::Archive(e.to_string()))?;
    zip.write_all(&manifest_json)
        .map_err(|e| GraphError::Archive(e.to_string()))?;

    let doc_json =
        serde_json::to_vec_pretty(doc).map_err(|e| GraphError::Archive(e.to_string()))?;
    zip.start_file("document.json", opts)
        .map_err(|e| GraphError::Archive(e.to_string()))?;
    zip.write_all(&doc_json)
        .map_err(|e| GraphError::Archive(e.to_string()))?;

    let referenced_assets: HashSet<&str> = doc
        .assets
        .keys()
        .map(String::as_str)
        .chain(doc.nodes.values().filter_map(|n| match &n.kind {
            NodeKind::Media { asset, .. } | NodeKind::Data { asset, .. } => Some(asset.as_str()),
            _ => None,
        }))
        .collect();

    let store_opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (hash, bytes) in assets {
        if !referenced_assets.contains(hash.as_str()) {
            continue;
        }
        let path = format!("assets/{hash}");
        zip.start_file(path, store_opts)
            .map_err(|e| GraphError::Archive(e.to_string()))?;
        zip.write_all(bytes)
            .map_err(|e| GraphError::Archive(e.to_string()))?;
    }

    let cursor = zip
        .finish()
        .map_err(|e| GraphError::Archive(e.to_string()))?;
    Ok(cursor.into_inner())
}

pub fn read_archive(bytes: &[u8]) -> Result<(Document, BTreeMap<AssetHash, Vec<u8>>), GraphError> {
    let cursor = Cursor::new(bytes);
    let mut zip = ZipArchive::new(cursor).map_err(|e| GraphError::Archive(e.to_string()))?;

    if zip.len() > MAX_ARCHIVE_ENTRIES {
        return Err(GraphError::Archive(format!(
            "Archive has {} entries, exceeding limit of {MAX_ARCHIVE_ENTRIES}.",
            zip.len()
        )));
    }

    let mut manifest: Option<ArchiveManifest> = None;
    let mut document: Option<Document> = None;
    let mut assets: BTreeMap<AssetHash, Vec<u8>> = BTreeMap::new();
    let mut total_bytes: u64 = 0;

    for i in 0..zip.len() {
        let mut entry = zip
            .by_index(i)
            .map_err(|e| GraphError::Archive(e.to_string()))?;
        let name = entry.name().to_string();
        if name.starts_with('/') || name.contains("..") || name.contains('\\') {
            return Err(GraphError::Archive(format!("Unsafe archive entry path: {name}")));
        }
        if entry.size() > MAX_ENTRY_BYTES {
            return Err(GraphError::Archive(format!(
                "Archive entry {name} exceeds size limit."
            )));
        }

        let mut buf = Vec::with_capacity(entry.size().min(1024 * 1024) as usize);
        entry
            .by_ref()
            .take(MAX_ENTRY_BYTES + 1)
            .read_to_end(&mut buf)
            .map_err(|e| GraphError::Archive(e.to_string()))?;
        if buf.len() as u64 > MAX_ENTRY_BYTES {
            return Err(GraphError::Archive(format!(
                "Archive entry {name} exceeded decompressed size limit."
            )));
        }
        total_bytes = total_bytes.saturating_add(buf.len() as u64);
        if total_bytes > MAX_TOTAL_BYTES {
            return Err(GraphError::Archive(
                "Archive exceeded total decompressed size limit.".to_string(),
            ));
        }

        if name == "manifest.json" {
            let m: ArchiveManifest =
                serde_json::from_slice(&buf).map_err(|e| GraphError::Archive(e.to_string()))?;
            if m.format != "manifold-v2" || m.min_reader_version > ARCHIVE_FORMAT_VERSION {
                return Err(GraphError::Archive(format!(
                    "Unsupported archive format {} v{} (requires reader >= v{}).",
                    m.format, m.version, m.min_reader_version
                )));
            }
            manifest = Some(m);
        } else if name == "document.json" {
            let doc: Document =
                serde_json::from_slice(&buf).map_err(|e| GraphError::Archive(e.to_string()))?;
            document = Some(doc);
        } else if let Some(hash) = name.strip_prefix("assets/") {
            if hash.is_empty() || hash.contains('/') {
                return Err(GraphError::Archive(format!(
                    "Invalid asset path in archive: {name}"
                )));
            }
            let actual_hash = sha256_hex(&buf);
            if actual_hash != hash {
                return Err(GraphError::Archive(format!(
                    "Asset hash mismatch for {name}: expected {hash}, got {actual_hash}."
                )));
            }
            assets.insert(hash.to_string(), buf);
        }
    }

    if manifest.is_none() {
        return Err(GraphError::Archive("Missing manifest.json in archive.".to_string()));
    }
    let doc = document
        .ok_or_else(|| GraphError::Archive("Missing document.json in archive.".to_string()))?;
    validate_loaded_document(&doc, &assets)?;
    Ok((doc, assets))
}

fn validate_loaded_document(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
) -> Result<(), GraphError> {
    if doc.corners.is_empty() {
        return Err(GraphError::Archive(
            "Document must define at least one operating corner.".to_string(),
        ));
    }
    if !doc.corners.iter().any(|c| c.id == doc.active_corner) {
        return Err(GraphError::Archive(format!(
            "Active corner '{}' does not exist in document.",
            doc.active_corner
        )));
    }
    validate_corner_acyclic(&doc.corners)?;

    for (key, node) in &doc.nodes {
        if key != &node.id {
            return Err(GraphError::Archive(format!(
                "Node map key '{key}' does not match node.id '{}'.",
                node.id
            )));
        }
        validate_rect(&node.id, node.bounds)?;
        validate_node_kind(&node.id, &node.kind)?;
        match &node.kind {
            NodeKind::Media { asset, .. } | NodeKind::Data { asset, .. }
                if !assets.contains_key(asset) =>
            {
                return Err(GraphError::Archive(format!(
                    "Node '{}' references missing asset '{asset}'.",
                    node.id
                )));
            }
            _ => {}
        }
    }

    let mut driven_inputs: HashSet<(&str, &str)> = HashSet::new();
    for (key, edge) in &doc.edges {
        match edge {
            Edge::Wire {
                id,
                from_node,
                from_port,
                to_node,
                to_port,
                ..
            } => {
                if key != id {
                    return Err(GraphError::Archive(format!(
                        "Edge map key '{key}' does not match edge.id '{id}'."
                    )));
                }
                if from_node == to_node {
                    return Err(GraphError::Archive(format!(
                        "Wire '{id}' is a self-loop on '{from_node}'."
                    )));
                }
                let src = doc.nodes.get(from_node).ok_or_else(|| {
                    GraphError::Archive(format!("Wire '{id}' references missing source '{from_node}'."))
                })?;
                let dst = doc.nodes.get(to_node).ok_or_else(|| {
                    GraphError::Archive(format!("Wire '{id}' references missing target '{to_node}'."))
                })?;
                let src_ok = matches!(&src.kind, NodeKind::Block { ports, .. } if ports.iter().any(|p| p.id == *from_port && p.direction == PortDirection::Out));
                let dst_ok = matches!(&dst.kind, NodeKind::Block { ports, .. } if ports.iter().any(|p| p.id == *to_port && p.direction == PortDirection::In));
                if !src_ok || !dst_ok {
                    return Err(GraphError::Archive(format!(
                        "Wire '{id}' references invalid or misdirected ports."
                    )));
                }
                if !driven_inputs.insert((to_node.as_str(), to_port.as_str())) {
                    return Err(GraphError::Archive(format!(
                        "Multiple wires drive input port '{to_port}' on '{to_node}'."
                    )));
                }
            }
            Edge::Derivation {
                id,
                sources,
                targets,
                ..
            } => {
                if key != id {
                    return Err(GraphError::Archive(format!(
                        "Edge map key '{key}' does not match edge.id '{id}'."
                    )));
                }
                if sources.is_empty() || targets.is_empty() {
                    return Err(GraphError::Archive(format!(
                        "Derivation '{id}' must have non-empty sources and targets."
                    )));
                }
            }
        }
    }
    Ok(())
}
