//! Non-executable `.manifold` v2 ZIP archive reader and writer.
//! Hardened against ZIP bombs, path traversal, duplicate/smuggled entries, and asset leaks.

use std::collections::{BTreeMap, HashSet};
use std::io::{Cursor, Read, Write};

use manifold_protocol::{AssetHash, Card, Document, Provenance, VisualLayer};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipArchive, ZipWriter};

use crate::commands::{validate_model, validate_rect};
use crate::{sha256_hex, GraphError};

const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_DOCUMENT_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 256 * 1024 * 1024;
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

fn collect_card_assets<'a>(card: &'a Card, out: &mut HashSet<&'a str>) {
    if let Some(VisualLayer::Media { asset, .. }) = &card.visual {
        out.insert(asset.as_str());
    }
    if let Some(data) = &card.data {
        out.insert(data.asset.as_str());
    }
    if let Some(model) = &card.model {
        for meta in model.symbols.values() {
            if let Some(Provenance::Measured { asset }) = &meta.provenance {
                out.insert(asset.as_str());
            }
        }
    }
}

fn collect_referenced_assets(doc: &Document) -> HashSet<&str> {
    let mut referenced = HashSet::new();
    for card in doc.cards.values() {
        collect_card_assets(card, &mut referenced);
    }
    for case in &doc.cases {
        for card in &case.added_cards {
            collect_card_assets(card, &mut referenced);
        }
    }
    referenced
}

fn is_compressible_mime(mime: &str) -> bool {
    mime.starts_with("text/")
        || mime == "application/json"
        || mime == "image/svg+xml"
        || mime == "application/xml"
}

pub fn write_archive(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
) -> Result<Vec<u8>, GraphError> {
    let cursor = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(cursor);
    let fixed_time = DateTime::default();
    let deflate_opts = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .last_modified_time(fixed_time);
    let store_opts = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Stored)
        .last_modified_time(fixed_time);

    let manifest = ArchiveManifest {
        format: "manifold-v2".to_string(),
        version: ARCHIVE_FORMAT_VERSION,
        min_reader_version: 2,
    };
    let manifest_json =
        serde_json::to_vec_pretty(&manifest).map_err(|e| GraphError::Archive(e.to_string()))?;
    zip.start_file("manifest.json", deflate_opts)
        .map_err(|e| GraphError::Archive(e.to_string()))?;
    zip.write_all(&manifest_json)
        .map_err(|e| GraphError::Archive(e.to_string()))?;

    // Real asset garbage collection: only serialize referenced assets into the archive,
    // leaving the in-memory `GraphEngine` asset map intact so Undo still has deleted blobs.
    let referenced_assets = collect_referenced_assets(doc);
    let mut serialized_doc = doc.clone();
    serialized_doc
        .assets
        .retain(|hash, _| referenced_assets.contains(hash.as_str()));

    let doc_json = serde_json::to_vec_pretty(&serialized_doc)
        .map_err(|e| GraphError::Archive(e.to_string()))?;
    zip.start_file("document.json", deflate_opts)
        .map_err(|e| GraphError::Archive(e.to_string()))?;
    zip.write_all(&doc_json)
        .map_err(|e| GraphError::Archive(e.to_string()))?;

    for (hash, bytes) in assets {
        if !referenced_assets.contains(hash.as_str()) {
            continue;
        }
        let mime = serialized_doc
            .assets
            .get(hash)
            .map(|m| m.mime.as_str())
            .unwrap_or("");
        let entry_opts = if is_compressible_mime(mime) {
            deflate_opts
        } else {
            store_opts
        };
        let path = format!("assets/{hash}");
        zip.start_file(path, entry_opts)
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
    if bytes.is_empty() {
        return Err(GraphError::Archive("Archive file is empty (0 bytes).".to_string()));
    }
    if bytes.len() as u64 > MAX_TOTAL_BYTES {
        return Err(GraphError::Archive(
            "Archive file exceeds maximum allowed size.".to_string(),
        ));
    }

    let cursor = Cursor::new(bytes);
    let mut zip = ZipArchive::new(cursor).map_err(|e| GraphError::Archive(e.to_string()))?;
    if zip.len() > MAX_ARCHIVE_ENTRIES {
        return Err(GraphError::Archive(format!(
            "Archive has {} entries, exceeding limit of {MAX_ARCHIVE_ENTRIES}.",
            zip.len()
        )));
    }

    let mut seen_names: HashSet<String> = HashSet::new();
    let mut manifest: Option<ArchiveManifest> = None;
    let mut document: Option<Document> = None;
    let mut assets: BTreeMap<AssetHash, Vec<u8>> = BTreeMap::new();
    let mut total_bytes: u64 = 0;

    for i in 0..zip.len() {
        let mut entry = zip
            .by_index(i)
            .map_err(|e| GraphError::Archive(e.to_string()))?;
        let name = entry.name().to_string();
        if name.starts_with('/')
            || name.contains("..")
            || name.contains('\\')
            || name.contains('\0')
            || name.contains(':')
        {
            return Err(GraphError::Archive(format!(
                "Unsafe archive entry path: {name}"
            )));
        }
        if !seen_names.insert(name.clone()) {
            return Err(GraphError::Archive(format!(
                "Duplicate archive entry: {name}"
            )));
        }
        if entry.is_dir() {
            if name == "assets/" {
                continue;
            }
            return Err(GraphError::Archive(format!(
                "Unexpected directory entry in archive: {name}"
            )));
        }

        let entry_limit = if name == "manifest.json" {
            MAX_MANIFEST_BYTES
        } else if name == "document.json" {
            MAX_DOCUMENT_BYTES
        } else if let Some(hash) = name.strip_prefix("assets/") {
            if hash.is_empty() || hash.contains('/') {
                return Err(GraphError::Archive(format!(
                    "Invalid asset path in archive: {name}"
                )));
            }
            MAX_ENTRY_BYTES
        } else {
            // Reject unrecognized entries BEFORE decompressing to prevent smuggled payloads.
            return Err(GraphError::Archive(format!(
                "Unrecognized archive entry: {name}"
            )));
        };

        if entry.size() > entry_limit {
            return Err(GraphError::Archive(format!(
                "Archive entry {name} exceeds size limit ({entry_limit} bytes)."
            )));
        }

        let mut buf = Vec::with_capacity(entry.size().min(1024 * 1024) as usize);
        entry
            .by_ref()
            .take(entry_limit + 1)
            .read_to_end(&mut buf)
            .map_err(|e| GraphError::Archive(e.to_string()))?;
        if buf.len() as u64 > entry_limit {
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
            if m.format != "manifold-v2"
                || m.version == 0
                || m.version < m.min_reader_version
                || m.min_reader_version > ARCHIVE_FORMAT_VERSION
            {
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
        return Err(GraphError::Archive(
            "Missing manifest.json in archive.".to_string(),
        ));
    }
    let doc = document
        .ok_or_else(|| GraphError::Archive("Missing document.json in archive.".to_string()))?;
    validate_loaded_document(&doc, &assets)?;
    Ok((doc, assets))
}

fn validate_card_assets(
    card: &Card,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
) -> Result<(), GraphError> {
    if let Some(VisualLayer::Media { asset, .. }) = &card.visual {
        if !assets.contains_key(asset) {
            return Err(GraphError::Archive(format!(
                "Card '{}' references missing media asset '{asset}'.",
                card.id
            )));
        }
    }
    if let Some(data) = &card.data {
        if !assets.contains_key(&data.asset) {
            return Err(GraphError::Archive(format!(
                "Card '{}' references missing data asset '{}'.",
                card.id, data.asset
            )));
        }
    }
    if let Some(model) = &card.model {
        for (sym, meta) in &model.symbols {
            if let Some(Provenance::Measured { asset }) = &meta.provenance {
                if !assets.contains_key(asset) {
                    return Err(GraphError::Archive(format!(
                        "Card '{}' symbol '{sym}' references missing measured asset '{asset}'.",
                        card.id
                    )));
                }
            }
        }
    }
    Ok(())
}

fn validate_card_structure(
    card: &Card,
    all_cards: &BTreeMap<String, Card>,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
) -> Result<(), GraphError> {
    validate_rect(&card.id, card.bounds)?;
    if !card.count.is_finite() || card.count < 0.0 {
        return Err(GraphError::Archive(format!(
            "Card '{}' has invalid count {}.",
            card.id, card.count
        )));
    }
    if let Some(ac) = card.active_count {
        if !ac.is_finite() || ac < 0.0 {
            return Err(GraphError::Archive(format!(
                "Card '{}' has invalid active_count {ac}.",
                card.id
            )));
        }
    }
    for (idx, plane) in card.planes.iter().enumerate() {
        if !plane.opacity.is_finite() || !(0.0..=1.0).contains(&plane.opacity) {
            return Err(GraphError::Archive(format!(
                "Card '{}' plane #{idx} has invalid opacity {}.",
                card.id, plane.opacity
            )));
        }
    }
    if let Some(VisualLayer::Crop {
        source_card, rect, ..
    }) = &card.visual
    {
        if !all_cards.contains_key(source_card) {
            return Err(GraphError::Archive(format!(
                "Card '{}' crop references missing source card '{source_card}'.",
                card.id
            )));
        }
        if rect.iter().any(|v| !v.is_finite()) || rect[2] <= 0.0 || rect[3] <= 0.0 {
            return Err(GraphError::Archive(format!(
                "Card '{}' has invalid crop rect {:?}.",
                card.id, rect
            )));
        }
    }
    if let Some(model) = &card.model {
        validate_model(&card.id, model)?;
    }
    validate_card_assets(card, assets)?;
    Ok(())
}

fn validate_loaded_document(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
) -> Result<(), GraphError> {
    if doc.cases.is_empty() {
        return Err(GraphError::Archive(
            "Document must define at least one Case.".to_string(),
        ));
    }

    let mut case_ids = HashSet::new();
    for case in &doc.cases {
        if !case_ids.insert(case.id.as_str()) {
            return Err(GraphError::Archive(format!(
                "Duplicate Case id '{}'.",
                case.id
            )));
        }
        for (cid, ac) in &case.active_counts {
            if !ac.is_finite() || *ac < 0.0 {
                return Err(GraphError::Archive(format!(
                    "Case '{}' has invalid active_count {ac} for card '{cid}'.",
                    case.id
                )));
            }
        }
        for card in &case.added_cards {
            validate_card_structure(card, &doc.cards, assets)?;
        }
    }
    for active in &doc.active_cases {
        if !case_ids.contains(active.as_str()) {
            return Err(GraphError::Archive(format!(
                "active_cases references missing Case '{active}'."
            )));
        }
    }

    for (key, card) in &doc.cards {
        if key != &card.id {
            return Err(GraphError::Archive(format!(
                "Card map key '{key}' does not match card.id '{}'.",
                card.id
            )));
        }
        validate_card_structure(card, &doc.cards, assets)?;
        // Check parent_id existence and acyclicity
        if let Some(mut parent) = card.parent_id.as_deref() {
            let mut visited = HashSet::from([card.id.as_str()]);
            loop {
                if !visited.insert(parent) {
                    return Err(GraphError::Archive(format!(
                        "Card '{}' has a cyclic parent_id chain.",
                        card.id
                    )));
                }
                let Some(p_card) = doc.cards.get(parent) else {
                    return Err(GraphError::Archive(format!(
                        "Card '{}' references missing parent_id '{parent}'.",
                        card.id
                    )));
                };
                match p_card.parent_id.as_deref() {
                    Some(next) => parent = next,
                    None => break,
                }
            }
        }
    }

    for (key, link) in &doc.links {
        if key != &link.id {
            return Err(GraphError::Archive(format!(
                "Link map key '{key}' does not match link.id '{}'.",
                link.id
            )));
        }
        if !doc.cards.contains_key(link.from.card_id())
            || !doc.cards.contains_key(link.to.card_id())
        {
            return Err(GraphError::Archive(format!(
                "Link '{}' references a missing card.",
                link.id
            )));
        }
    }

    for (hash, meta) in &doc.assets {
        if hash != &meta.hash {
            return Err(GraphError::Archive(format!(
                "Asset metadata key '{hash}' does not match meta.hash '{}'.",
                meta.hash
            )));
        }
        let Some(blob) = assets.get(hash) else {
            return Err(GraphError::Archive(format!(
                "Asset metadata '{hash}' has no matching blob in assets/."
            )));
        };
        if blob.len() as u64 != meta.byte_len {
            return Err(GraphError::Archive(format!(
                "Asset '{hash}' byte_len mismatch: metadata={}, actual={}.",
                meta.byte_len,
                blob.len()
            )));
        }
    }
    Ok(())
}
