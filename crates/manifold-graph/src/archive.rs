//! Non-executable `.manifold` v2 ZIP archive reader and writer.
//! Hardened against ZIP bombs, path traversal, duplicate/smuggled entries, and asset leaks.

use std::collections::{BTreeMap, HashSet};
use std::io::{Cursor, Read, Write};

use manifold_protocol::{
    AssetHash, Card, Document, Link, LinkAnchor, MarkupPoint, Provenance, SketchMark, VisualLayer,
};
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipArchive, ZipWriter};

use crate::commands::validate_card_fields;
use crate::{sha256_hex, GraphError};

const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_DOCUMENT_BYTES: u64 = 64 * 1024 * 1024;
const MAX_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 256 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES: usize = 4096;
const ARCHIVE_FORMAT_VERSION: u32 = 2;
const CANONICAL_JSON_FORMAT: &str = "manifold-json-v2";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveManifest {
    format: String,
    version: u32,
    #[serde(default = "default_min_reader")]
    min_reader_version: u32,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CanonicalJsonEnvelope {
    format: String,
    version: u32,
    #[serde(
        default = "default_min_reader",
        skip_serializing_if = "is_default_min_reader"
    )]
    min_reader_version: u32,
    document: Document,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    assets: BTreeMap<AssetHash, String>,
}

fn default_min_reader() -> u32 {
    2
}

fn is_default_min_reader(v: &u32) -> bool {
    *v == ARCHIVE_FORMAT_VERSION
}

/// Returns true when the first non-ASCII-whitespace byte is `{`, indicating JSON rather than ZIP.
pub fn is_canonical_json_bytes(bytes: &[u8]) -> bool {
    bytes
        .iter()
        .copied()
        .find(|b| !b.is_ascii_whitespace())
        == Some(b'{')
}

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn encode_base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_TABLE[((n >> 18) & 0x3f) as usize] as char);
        out.push(B64_TABLE[((n >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(B64_TABLE[((n >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(B64_TABLE[(n & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn decode_base64_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn decode_base64(input: &str) -> Result<Vec<u8>, GraphError> {
    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.len() % 4 != 0 {
        return Err(GraphError::Archive(
            "Invalid base64 asset payload length.".to_string(),
        ));
    }
    let bad_char = || GraphError::Archive("Invalid base64 character in asset.".to_string());
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    let (chunks, _) = cleaned.as_chunks::<4>();
    for (idx, chunk) in chunks.iter().enumerate() {
        let is_last = (idx + 1) * 4 == cleaned.len();
        let c0 = decode_base64_val(chunk[0]).ok_or_else(bad_char)?;
        let c1 = decode_base64_val(chunk[1]).ok_or_else(bad_char)?;
        let pad2 = chunk[2] == b'=';
        let pad3 = chunk[3] == b'=';
        if (pad2 || pad3) && !is_last {
            return Err(GraphError::Archive(
                "Invalid base64 padding before end of asset.".to_string(),
            ));
        }
        if pad2 && !pad3 {
            return Err(GraphError::Archive(
                "Malformed base64 padding in asset.".to_string(),
            ));
        }
        let c2 = if pad2 { 0 } else { decode_base64_val(chunk[2]).ok_or_else(bad_char)? };
        let c3 = if pad3 { 0 } else { decode_base64_val(chunk[3]).ok_or_else(bad_char)? };
        out.push((c0 << 2) | (c1 >> 4));
        if !pad2 {
            out.push((c1 << 4) | (c2 >> 2));
        }
        if !pad3 {
            out.push((c2 << 6) | c3);
        }
    }
    Ok(out)
}

fn collect_card_assets<'a>(card: &'a Card, out: &mut HashSet<&'a str>) {
    if let Some(VisualLayer::Media { asset, .. }) = &card.visual {
        if !asset.is_empty() {
            out.insert(asset.as_str());
        }
    }
    if let Some(data) = &card.data {
        if !data.asset.is_empty() {
            out.insert(data.asset.as_str());
        }
    }
    if let Some(model) = &card.model {
        for meta in model.symbols.values() {
            if let Some(Provenance::Measured { asset }) = &meta.provenance {
                if !asset.is_empty() {
                    out.insert(asset.as_str());
                }
            }
        }
        for meta in model.gates.values() {
            if let Some(Provenance::Measured { asset }) = &meta.provenance {
                if !asset.is_empty() {
                    out.insert(asset.as_str());
                }
            }
        }
    }
}

fn round_scale(v: f64, scale: f64) -> f64 {
    if !v.is_finite() {
        return v;
    }
    let r = (v * scale).round() / scale;
    if r == 0.0 { 0.0 } else { r }
}

fn round_coord(v: f64) -> f64 {
    round_scale(v, 100.0)
}

fn round_norm(v: f64) -> f64 {
    round_scale(v, 1_000_000.0)
}

fn round_pos_norm(v: f64) -> f64 {
    let r = round_norm(v);
    if v > 0.0 && r == 0.0 { v } else { r }
}

fn round_norm_rect(rect: &mut [f64; 4]) {
    rect[0] = round_norm(rect[0]);
    rect[1] = round_norm(rect[1]);
    rect[2] = round_pos_norm(rect[2]);
    rect[3] = round_pos_norm(rect[3]);
}

fn round_points(points: &mut [MarkupPoint]) {
    for pt in points {
        pt.u = round_norm(pt.u);
        pt.v = round_norm(pt.v);
    }
}

fn canonicalize_card_coords(card: &mut Card) {
    card.bounds.x = round_coord(card.bounds.x);
    card.bounds.y = round_coord(card.bounds.y);
    card.bounds.width = round_coord(card.bounds.width);
    card.bounds.height = round_coord(card.bounds.height);
    for stroke in &mut card.markup {
        stroke.width = round_coord(stroke.width);
        round_points(&mut stroke.points);
    }
    match &mut card.visual {
        Some(VisualLayer::Crop { rect, .. }) => round_norm_rect(rect),
        Some(VisualLayer::Sketch { marks, frame, .. }) => {
            if let Some(f) = frame {
                f.pad = round_norm(f.pad);
            }
            canonicalize_sketch_marks(marks);
        }
        _ => {}
    }
}

fn round_soe(v: &mut manifold_protocol::ScalarOrExpr) {
    if let manifold_protocol::ScalarOrExpr::Literal(n) = v {
        *n = round_norm(*n);
    }
}

fn canonicalize_sketch_marks(marks: &mut [SketchMark]) {
    for mark in marks {
        match mark {
            SketchMark::Pen { width, points, .. } => {
                *width = round_coord(*width);
                round_points(points);
            }
            SketchMark::Rect {
                width, u, v, w, h, ..
            } => {
                *width = round_coord(*width);
                for val in [u, v, w, h] {
                    round_soe(val);
                }
            }
            SketchMark::Circle {
                width, cu, cv, r, ..
            } => {
                *width = round_coord(*width);
                for val in [cu, cv, r] {
                    round_soe(val);
                }
            }
            SketchMark::Arc {
                width,
                cu,
                cv,
                r,
                start_deg,
                end_deg,
                ..
            } => {
                *width = round_coord(*width);
                for val in [cu, cv, r, start_deg, end_deg] {
                    round_soe(val);
                }
            }
            SketchMark::Line {
                width,
                u1,
                v1,
                u2,
                v2,
                ..
            } => {
                *width = round_coord(*width);
                for val in [u1, v1, u2, v2] {
                    round_soe(val);
                }
            }
            SketchMark::Path { width, points, .. } => {
                *width = round_coord(*width);
                for [px, py] in points {
                    round_soe(px);
                    round_soe(py);
                }
            }
            SketchMark::Dimension {
                u1, v1, u2, v2, ..
            } => {
                for opt in [u1, v1, u2, v2].into_iter().flatten() {
                    round_soe(opt);
                }
            }
            SketchMark::Text { u, v, .. } => {
                round_soe(u);
                round_soe(v);
            }
            SketchMark::SampledCurve {
                width,
                from,
                to,
                x_expr,
                y_expr,
                ..
            } => {
                *width = round_coord(*width);
                for val in [from, to, x_expr, y_expr] {
                    round_soe(val);
                }
            }
            SketchMark::Group { marks: inner, .. } => canonicalize_sketch_marks(inner),
        }
    }
}

fn canonicalize_link_coords(link: &mut Link) {
    for wp in &mut link.waypoints {
        wp.x = round_coord(wp.x);
        wp.y = round_coord(wp.y);
    }
    for anchor in [&mut link.from, &mut link.to] {
        if let LinkAnchor::Region { rect, .. } = anchor {
            round_norm_rect(rect);
        }
    }
}

fn canonicalize_doc_coords(doc: &mut Document) {
    for card in doc.cards.values_mut() {
        canonicalize_card_coords(card);
    }
    for link in doc.links.values_mut() {
        canonicalize_link_coords(link);
    }
    for case in &mut doc.cases {
        for card in &mut case.added_cards {
            canonicalize_card_coords(card);
        }
        for link in &mut case.added_links {
            canonicalize_link_coords(link);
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
            validate_format_header(&m.format, "manifold-v2", m.version, m.min_reader_version)?;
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

/// Serialize a workspace into a deterministic, pretty-printed, trailing-newline canonical JSON
/// file (`manifold-json-v2`) suitable for Git diffs and code review.
pub fn write_canonical_json(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
) -> Result<String, GraphError> {
    let referenced_assets = collect_referenced_assets(doc);
    let mut serialized_doc = doc.clone();
    serialized_doc
        .assets
        .retain(|hash, _| referenced_assets.contains(hash.as_str()));
    canonicalize_doc_coords(&mut serialized_doc);

    let mut encoded_assets = BTreeMap::new();
    for (hash, bytes) in assets {
        if referenced_assets.contains(hash.as_str()) {
            encoded_assets.insert(hash.clone(), encode_base64(bytes));
        }
    }

    let envelope = CanonicalJsonEnvelope {
        format: CANONICAL_JSON_FORMAT.to_string(),
        version: ARCHIVE_FORMAT_VERSION,
        min_reader_version: ARCHIVE_FORMAT_VERSION,
        document: serialized_doc,
        assets: encoded_assets,
    };
    let mut json = serde_json::to_string_pretty(&envelope)
        .map_err(|e| GraphError::Archive(e.to_string()))?;
    json.push('\n');
    Ok(json)
}

/// Read and strictly validate a canonical JSON workspace (`manifold-json-v2`),
/// enforcing the same `MAX_DOCUMENT_BYTES`, asset SHA-256 integrity, and
/// `validate_loaded_document` hardening as `read_archive`.
pub fn read_canonical_json(
    bytes: &[u8],
) -> Result<(Document, BTreeMap<AssetHash, Vec<u8>>), GraphError> {
    if bytes.is_empty() {
        return Err(GraphError::Archive(
            "Canonical JSON file is empty (0 bytes).".to_string(),
        ));
    }
    if bytes.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err(GraphError::Archive(format!(
            "Canonical JSON file exceeds maximum allowed size ({MAX_DOCUMENT_BYTES} bytes)."
        )));
    }

    let envelope: CanonicalJsonEnvelope = serde_json::from_slice(bytes)
        .map_err(|e| GraphError::Archive(format!("Invalid canonical JSON workspace: {e}")))?;
    validate_format_header(
        &envelope.format,
        CANONICAL_JSON_FORMAT,
        envelope.version,
        envelope.min_reader_version,
    )?;
    if envelope.assets.len() > MAX_ARCHIVE_ENTRIES {
        return Err(GraphError::Archive(format!(
            "Canonical JSON has {} assets, exceeding limit of {MAX_ARCHIVE_ENTRIES}.",
            envelope.assets.len()
        )));
    }

    let mut decoded_assets: BTreeMap<AssetHash, Vec<u8>> = BTreeMap::new();
    let mut total_bytes: u64 = 0;
    for (hash, b64) in &envelope.assets {
        let buf = decode_base64(b64)?;
        if buf.len() as u64 > MAX_ENTRY_BYTES {
            return Err(GraphError::Archive(format!(
                "Canonical JSON asset '{hash}' exceeds size limit ({MAX_ENTRY_BYTES} bytes)."
            )));
        }
        total_bytes = total_bytes.saturating_add(buf.len() as u64);
        if total_bytes > MAX_TOTAL_BYTES {
            return Err(GraphError::Archive(
                "Canonical JSON assets exceeded total size limit.".to_string(),
            ));
        }
        let actual_hash = sha256_hex(&buf);
        if actual_hash != *hash {
            return Err(GraphError::Archive(format!(
                "Asset hash mismatch for '{hash}': expected {hash}, got {actual_hash}."
            )));
        }
        decoded_assets.insert(hash.clone(), buf);
    }

    validate_loaded_document(&envelope.document, &decoded_assets)?;
    Ok((envelope.document, decoded_assets))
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
        if !data.asset.is_empty() && !assets.contains_key(&data.asset) {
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
        for (gate_key, meta) in &model.gates {
            if let Some(Provenance::Measured { asset }) = &meta.provenance {
                if !assets.contains_key(asset) {
                    return Err(GraphError::Archive(format!(
                        "Card '{}' gate '{gate_key}' references missing measured asset '{asset}'.",
                        card.id
                    )));
                }
            }
        }
    }
    Ok(())
}

fn validate_format_header(
    format: &str,
    expected_format: &str,
    version: u32,
    min_reader_version: u32,
) -> Result<(), GraphError> {
    if format != expected_format
        || version == 0
        || version < min_reader_version
        || min_reader_version > ARCHIVE_FORMAT_VERSION
    {
        return Err(GraphError::Archive(format!(
            "Unsupported format {format} v{version} (requires reader >= v{min_reader_version})."
        )));
    }
    Ok(())
}

fn validate_card_structure(
    card: &Card,
    card_exists: impl Fn(&str) -> bool,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
) -> Result<(), GraphError> {
    validate_card_fields(card, card_exists).map_err(|e| GraphError::Archive(e.to_string()))?;
    validate_card_assets(card, assets)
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
        let added_ids: HashSet<&str> = case
            .added_cards
            .iter()
            .filter(|c| !c.id.is_empty())
            .map(|c| c.id.as_str())
            .collect();
        let case_card_exists = |cid: &str| doc.cards.contains_key(cid) || added_ids.contains(cid);
        for card in &case.added_cards {
            validate_card_structure(card, case_card_exists, assets)?;
        }
        for link in &case.added_links {
            if !case_card_exists(link.from.card_id()) || !case_card_exists(link.to.card_id()) {
                return Err(GraphError::Archive(format!(
                    "Case '{}' added_link '{}' references a missing card.",
                    case.id, link.id
                )));
            }
        }
    }
    for active in &doc.active_cases {
        if !case_ids.contains(active.as_str()) {
            return Err(GraphError::Archive(format!(
                "active_cases references missing Case '{active}'."
            )));
        }
    }

    let doc_card_exists = |cid: &str| doc.cards.contains_key(cid);
    for (key, card) in &doc.cards {
        if key != &card.id {
            return Err(GraphError::Archive(format!(
                "Card map key '{key}' does not match card.id '{}'.",
                card.id
            )));
        }
        validate_card_structure(card, doc_card_exists, assets)?;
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
