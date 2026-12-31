//! Hardware I/O Bridges:
//! - KiCad / Generic BOM CSV Importer (`import_bom_csv`)
//! - CAD Mass/CG Drift Checker (`import_cad_summary`)
//! - Portable `$alias` Blueprint Export & Stamp (`export_blueprint_json`, `stamp_blueprint_json`)

use std::collections::{BTreeMap, BTreeSet};

use manifold_eval::evaluate_document;
use manifold_graph::GraphEngine;
use manifold_protocol::{
    default_planes, Card, Command, CommandBatch, CompareRowKind, DataColumn, DataLayer, Document,
    LinkAnchor, LinkKind, ModelLayer, Point2D, Rect, RollupKind, SymbolMeta, Tab, TabFidelity,
    Value,
};
use manifold_units::{display, parse_unit_expression, scale_unit_value, Dimension, Quantity};
use serde::{Deserialize, Serialize};

/// Inline CSV byte limit matching `manifold-graph`'s `SetCardData` guardrail (64 KiB).
const MAX_INLINE_CSV_BYTES: usize = 65_536;

/// Version tag for portable Manifold blueprint JSON files.
pub const BLUEPRINT_FORMAT_V1: &str = "manifold-blueprint-v1";

// ---------------------------------------------------------------------------
// 1. KiCad / Generic BOM CSV Importer
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BomImportReport {
    pub card_id: String,
    pub card_name: String,
    pub rows: usize,
    pub total_qty: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_cost: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_mass_kg: Option<f64>,
}

/// Parse a KiCad or generic BOM CSV dynamically, compute summary totals, and apply an atomic
/// `CommandBatch` creating a `Card` with a `DataLayer`, summary equations, and `RollupKind::Sum`
/// metadata on cost/mass symbols.
pub fn import_bom_csv(
    engine: &mut GraphEngine,
    csv_text: &str,
    card_name: &str,
) -> Result<BomImportReport, String> {
    let trimmed = csv_text.trim_start_matches('\u{feff}');
    let records = parse_csv(trimmed);
    if records.is_empty() {
        return Err("BOM CSV is empty.".to_string());
    }

    let headers = &records[0];
    if headers.is_empty() || headers.iter().all(|h| h.trim().is_empty()) {
        return Err("BOM CSV header row is empty.".to_string());
    }

    let data_rows = &records[1..];
    let detected = detect_bom_columns(headers);

    let mut columns = Vec::with_capacity(headers.len());
    for (idx, h) in headers.iter().enumerate() {
        let name = h.trim().to_string();
        let unit = if detected.mass_col == Some(idx) {
            detected
                .mass_unit_hint
                .clone()
                .or_else(|| Some("kg".to_string()))
        } else {
            extract_header_unit(&name).and_then(|u| {
                parse_unit_expression(&u).ok().map(|_| u)
            })
        };
        columns.push(DataColumn { name, unit });
    }

    let mut total_qty = 0.0_f64;
    let mut total_cost = detected.cost_col.map(|_| 0.0_f64);
    let mut total_mass_kg = detected.mass_col.map(|_| 0.0_f64);
    let mut row_count = 0usize;

    for (row_idx, row) in data_rows.iter().enumerate() {
        if row.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        row_count += 1;

        let qty = match detected.qty_col {
            Some(col) => {
                let raw = row.get(col).map(String::as_str).unwrap_or("").trim();
                if raw.is_empty() {
                    1.0
                } else {
                    parse_number(raw).ok_or_else(|| {
                        format!("BOM row {}: invalid quantity '{}'", row_idx + 2, raw)
                    })?
                }
            }
            None => 1.0,
        };
        total_qty += qty;

        if let (Some(col), Some(acc)) = (detected.cost_col, total_cost.as_mut()) {
            let raw = row.get(col).map(String::as_str).unwrap_or("").trim();
            if !raw.is_empty() {
                let unit_cost = parse_currency_or_number(raw).ok_or_else(|| {
                    format!("BOM row {}: invalid cost '{}'", row_idx + 2, raw)
                })?;
                *acc += qty * unit_cost;
            }
        }

        if let (Some(col), Some(acc)) = (detected.mass_col, total_mass_kg.as_mut()) {
            let raw = row.get(col).map(String::as_str).unwrap_or("").trim();
            if !raw.is_empty() {
                let default_unit = detected.mass_unit_hint.as_deref().unwrap_or("kg");
                let q = parse_quantity_str(raw, Some(default_unit)).map_err(|e| {
                    format!("BOM row {}: invalid mass '{}': {e}", row_idx + 2, raw)
                })?;
                if !q.dimension.same(Dimension::MASS) {
                    return Err(format!(
                        "BOM row {}: mass '{}' does not have mass dimension",
                        row_idx + 2,
                        raw
                    ));
                }
                *acc += qty * q.value;
            }
        }
    }

    let mut lines = vec![format!("n_parts = {}", format_clean_f64(total_qty))];
    let mut symbols = BTreeMap::new();

    if let Some(cost) = total_cost {
        lines.push(format!("total_cost = {}", format_clean_f64(cost)));
        symbols.insert(
            "total_cost".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );
    }

    if let Some(mass_kg) = total_mass_kg {
        lines.push(format!("total_mass = {} kg", format_clean_f64(mass_kg)));
        symbols.insert(
            "total_mass".to_string(),
            SymbolMeta {
                unit: Some("kg".to_string()),
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );
    }

    let key_column = detected
        .key_col
        .and_then(|idx| headers.get(idx))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let effective_name = if card_name.trim().is_empty() {
        "BOM".to_string()
    } else {
        card_name.trim().to_string()
    };

    let (asset, inline_csv) = if trimmed.len() <= MAX_INLINE_CSV_BYTES {
        (String::new(), Some(trimmed.to_string()))
    } else {
        let hash = engine.put_asset(
            trimmed.as_bytes().to_vec(),
            "text/csv",
            Some(format!("{effective_name}.csv")),
        );
        (hash, None)
    };

    let bounds = next_card_bounds(engine.document(), 360.0, 240.0);
    let card = Card {
        id: String::new(),
        parent_id: None,
        name: effective_name.clone(),
        revision: 0,
        bounds,
        planes: default_planes(),
        tags: Vec::new(),
        muted: false,
        count: 1.0,
        active_count: None,
        visual: None,
        model: Some(ModelLayer {
            tabs: vec![Tab {
                id: "bom".to_string(),
                name: "BOM".to_string(),
                fidelity: TabFidelity::Equations,
                lines,
                note: Some(format!("Imported {row_count} BOM rows")),
            }],
            active_tab: "bom".to_string(),
            symbols,
            iterative: false,
        }),
        data: Some(DataLayer {
            asset,
            columns,
            inline_csv,
            key_column,
        }),
        markup: Vec::new(),
        metadata: BTreeMap::new(),
    };

    let batch = CommandBatch {
        expected_revision: engine.revision(),
        summary: Some(format!("Import BOM '{effective_name}' ({row_count} rows)")),
        commands: vec![Command::AddCard {
            card,
            alias: Some("bom_card".to_string()),
        }],
    };

    let applied = engine.apply_batch(&batch).map_err(|e| e.to_string())?;
    let card_id = applied
        .aliases
        .get("bom_card")
        .cloned()
        .or_else(|| applied.diff.added_cards.first().cloned())
        .ok_or_else(|| "BOM import did not return a created card ID.".to_string())?;

    Ok(BomImportReport {
        card_id,
        card_name: effective_name,
        rows: row_count,
        total_qty,
        total_cost,
        total_mass_kg,
    })
}

pub fn format_bom_import_report(report: &BomImportReport) -> String {
    let mut out = format!(
        "Imported BOM '{}' as card {} ({} rows, total_qty={})\n",
        report.card_name,
        report.card_id,
        report.rows,
        format_clean_f64(report.total_qty)
    );
    if let Some(cost) = report.total_cost {
        out.push_str(&format!("  total_cost: {}\n", format_clean_f64(cost)));
    }
    if let Some(mass_kg) = report.total_mass_kg {
        let formatted = display(Quantity::new(mass_kg, Dimension::MASS), None);
        out.push_str(&format!("  total_mass: {formatted}\n"));
    }
    out
}

#[derive(Debug, Default)]
struct DetectedBomColumns {
    key_col: Option<usize>,
    qty_col: Option<usize>,
    cost_col: Option<usize>,
    mass_col: Option<usize>,
    mass_unit_hint: Option<String>,
}

fn detect_bom_columns(headers: &[String]) -> DetectedBomColumns {
    let mut out = DetectedBomColumns::default();
    let mut key_priority = u8::MAX;
    let mut cost_priority = u8::MAX;

    for (idx, raw_header) in headers.iter().enumerate() {
        let (base, unit_hint) = split_header_and_unit(raw_header);
        let norm = normalize_key(&base);

        // Part / Reference / Designator / Value key column
        let kp = match norm.as_str() {
            "part" | "partnumber" | "partno" | "mpn" => 1,
            "ref" | "refs" | "reference" | "references" | "designator" | "designators" => 2,
            "component" | "item" | "name" => 3,
            "value" => 4,
            _ => u8::MAX,
        };
        if kp < key_priority {
            key_priority = kp;
            out.key_col = Some(idx);
        }

        // Quantity column
        if out.qty_col.is_none()
            && matches!(norm.as_str(), "qty" | "quantity" | "count" | "qnty" | "pcs")
        {
            out.qty_col = Some(idx);
        }

        // Unit cost column (prefer explicit unit price/cost over generic cost)
        let cp = match norm.as_str() {
            "unitprice" | "unitcost" | "unitpriceusd" | "unitcostusd" => 1,
            "price" | "cost" | "priceusd" | "costusd" | "usd" => 2,
            _ => u8::MAX,
        };
        if cp < cost_priority {
            cost_priority = cp;
            out.cost_col = Some(idx);
        }

        // Unit mass column (with optional unit suffix like mass_g, mass_kg, Mass (g))
        if out.mass_col.is_none() {
            let (is_mass, suffix_unit) = match norm.as_str() {
                "mass" | "weight" | "unitmass" | "unitweight" => (true, None),
                "massg" | "weightg" | "unitmassg" => (true, Some("g".to_string())),
                "masskg" | "weightkg" | "unitmasskg" => (true, Some("kg".to_string())),
                "massmg" | "weightmg" => (true, Some("mg".to_string())),
                "masslb" | "weightlb" | "masslbs" | "weightlbs" => (true, Some("lb".to_string())),
                "massoz" | "weightoz" => (true, Some("oz".to_string())),
                _ => (false, None),
            };
            if is_mass {
                out.mass_col = Some(idx);
                out.mass_unit_hint = unit_hint
                    .filter(|u| {
                        parse_unit_expression(u)
                            .map(|q| q.dimension.same(Dimension::MASS))
                            .unwrap_or(false)
                    })
                    .or(suffix_unit);
            }
        }
    }

    out
}

// ---------------------------------------------------------------------------
// 2. CAD Mass/CG Drift Checker
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CadFormat {
    Auto,
    Csv,
    Json,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadDriftEntry {
    pub name: String,
    pub matched: bool,
    pub model_formatted: String,
    pub cad_formatted: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta_pct: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CadDriftReport {
    pub entries: Vec<CadDriftEntry>,
    pub max_drift_pct: f64,
}

#[derive(Debug, Clone)]
struct CadInputItem {
    name: String,
    symbol_hint: Option<String>,
    quantity: Quantity,
}

/// Compare a CAD mass/CG summary (CSV or JSON) against the workspace's evaluated rollups
/// and card symbols using `manifold_units::parse_unit_expression`.
pub fn import_cad_summary(
    engine: &GraphEngine,
    text: &str,
    format: CadFormat,
) -> Result<CadDriftReport, String> {
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err("CAD summary input is empty.".to_string());
    }

    let effective_fmt = match format {
        CadFormat::Auto => {
            if trimmed.starts_with('{') || trimmed.starts_with('[') {
                CadFormat::Json
            } else {
                CadFormat::Csv
            }
        }
        other => other,
    };

    let items = match effective_fmt {
        CadFormat::Json => parse_cad_json(trimmed)?,
        CadFormat::Csv => parse_cad_csv(trimmed)?,
        CadFormat::Auto => unreachable!(),
    };

    let doc = engine.document();
    let snap = evaluate_document(doc, None);

    let mut entries = Vec::with_capacity(items.len());
    let mut max_drift_pct = 0.0_f64;

    for item in items {
        let cad_formatted = display(item.quantity, None);
        if let Some((model_q, model_formatted)) =
            match_cad_item_to_model(doc, &snap, &item)
        {
            let delta = compute_delta_pct(model_q.value, item.quantity.value);
            if delta.abs() > max_drift_pct {
                max_drift_pct = delta.abs();
            }
            entries.push(CadDriftEntry {
                name: item.name,
                matched: true,
                model_formatted,
                cad_formatted,
                delta_pct: Some(delta),
            });
        } else {
            entries.push(CadDriftEntry {
                name: item.name,
                matched: false,
                model_formatted: "unmatched".to_string(),
                cad_formatted,
                delta_pct: None,
            });
        }
    }

    Ok(CadDriftReport {
        entries,
        max_drift_pct,
    })
}

pub fn format_cad_drift_report(report: &CadDriftReport) -> String {
    let mut out = format!(
        "CAD drift report ({} entries, max_drift={:.2}%)\n",
        report.entries.len(),
        report.max_drift_pct
    );
    for e in &report.entries {
        match e.delta_pct {
            Some(delta) => out.push_str(&format!(
                "  {}: model={} vs cad={} ({:+.2}%)\n",
                e.name, e.model_formatted, e.cad_formatted, delta
            )),
            None => out.push_str(&format!(
                "  {}: model=<unmatched> vs cad={}\n",
                e.name, e.cad_formatted
            )),
        }
    }
    out
}

fn compute_delta_pct(model_val: f64, cad_val: f64) -> f64 {
    if model_val.abs() > 1e-15 {
        ((cad_val - model_val) / model_val.abs()) * 100.0
    } else if cad_val.abs() <= 1e-15 {
        0.0
    } else {
        100.0
    }
}

fn parse_cad_csv(text: &str) -> Result<Vec<CadInputItem>, String> {
    let records = parse_csv(text);
    if records.len() < 2 {
        return Err("CAD CSV must contain a header row and at least one data row.".to_string());
    }

    let headers = &records[0];
    let mut name_col: Option<usize> = None;
    let mut val_col: Option<usize> = None;
    let mut unit_col: Option<usize> = None;
    let mut symbol_col: Option<usize> = None;
    let mut val_unit_hint: Option<String> = None;

    for (idx, h) in headers.iter().enumerate() {
        let (base, unit_hint) = split_header_and_unit(h);
        let norm = normalize_key(&base);
        if name_col.is_none()
            && matches!(
                norm.as_str(),
                "part" | "card" | "name" | "component" | "subsystem" | "item" | "assembly"
            )
        {
            name_col = Some(idx);
        } else if symbol_col.is_none() && matches!(norm.as_str(), "symbol" | "metric" | "field") {
            symbol_col = Some(idx);
        } else if unit_col.is_none() && matches!(norm.as_str(), "unit" | "units") {
            unit_col = Some(idx);
        } else if val_col.is_none()
            && matches!(
                norm.as_str(),
                "mass"
                    | "weight"
                    | "value"
                    | "measured"
                    | "cadmass"
                    | "masskg"
                    | "massg"
                    | "cg"
                    | "cgx"
                    | "cgy"
                    | "cgz"
            )
        {
            val_col = Some(idx);
            val_unit_hint = unit_hint.or_else(|| match norm.as_str() {
                "massg" => Some("g".to_string()),
                "masskg" => Some("kg".to_string()),
                _ => None,
            });
        }
    }

    let name_idx = name_col.unwrap_or(0);
    let val_idx = val_col.unwrap_or(1);

    let mut items = Vec::new();
    for (row_idx, row) in records[1..].iter().enumerate() {
        if row.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        let name = row
            .get(name_idx)
            .map(String::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if name.is_empty() {
            continue;
        }
        let raw_val = row.get(val_idx).map(String::as_str).unwrap_or("").trim();
        let row_unit = unit_col
            .and_then(|u| row.get(u))
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .or(val_unit_hint.as_deref());
        let quantity = parse_quantity_str(raw_val, row_unit)
            .map_err(|e| format!("CAD CSV row {} ('{name}'): {e}", row_idx + 2))?;
        let symbol_hint = symbol_col
            .and_then(|s| row.get(s))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        items.push(CadInputItem {
            name,
            symbol_hint,
            quantity,
        });
    }

    if items.is_empty() {
        return Err("CAD CSV contained no valid entries.".to_string());
    }
    Ok(items)
}

fn parse_cad_json(text: &str) -> Result<Vec<CadInputItem>, String> {
    let val: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("Invalid CAD JSON: {e}"))?;
    let mut items = Vec::new();

    match val {
        serde_json::Value::Array(arr) => {
            for (idx, elem) in arr.iter().enumerate() {
                items.push(parse_cad_json_entry(elem, idx)?);
            }
        }
        serde_json::Value::Object(map) => {
            // Top-level scalar/string summary entries (e.g. `{ "total_mass": "6.8 kg", "parts": [...] }`)
            for (k, v) in &map {
                let norm = normalize_key(k);
                if matches!(norm.as_str(), "parts" | "cards" | "items" | "entries") {
                    if let Some(arr) = v.as_array() {
                        for (idx, elem) in arr.iter().enumerate() {
                            items.push(parse_cad_json_entry(elem, idx)?);
                        }
                    }
                    continue;
                }
                if let Some(s) = v.as_str() {
                    if let Ok(q) = parse_quantity_str(s, None) {
                        items.push(CadInputItem {
                            name: k.clone(),
                            symbol_hint: Some(k.clone()),
                            quantity: q,
                        });
                    }
                } else if let Some(n) = v.as_f64() {
                    let unit = map
                        .get("unit")
                        .and_then(serde_json::Value::as_str)
                        .unwrap_or("kg");
                    let q = quantity_from_unit_expr(n, unit)?;
                    items.push(CadInputItem {
                        name: k.clone(),
                        symbol_hint: Some(k.clone()),
                        quantity: q,
                    });
                }
            }
        }
        _ => {
            return Err("CAD JSON must be an array of part objects or a summary object.".to_string())
        }
    }

    if items.is_empty() {
        return Err("CAD JSON contained no valid entries.".to_string());
    }
    Ok(items)
}

fn parse_cad_json_entry(elem: &serde_json::Value, idx: usize) -> Result<CadInputItem, String> {
    let obj = elem
        .as_object()
        .ok_or_else(|| format!("CAD JSON entry {idx} must be an object."))?;
    let name = obj
        .get("card")
        .or_else(|| obj.get("part"))
        .or_else(|| obj.get("name"))
        .or_else(|| obj.get("component"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("CAD JSON entry {idx} missing 'card'/'part'/'name' string."))?
        .to_string();

    let symbol_hint = obj
        .get("symbol")
        .and_then(serde_json::Value::as_str)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let unit_field = obj
        .get("unit")
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let value_field = obj
        .get("mass")
        .or_else(|| obj.get("value"))
        .or_else(|| obj.get("weight"))
        .or_else(|| obj.get("measured"))
        .ok_or_else(|| format!("CAD JSON entry '{name}' missing 'mass'/'value' field."))?;

    let quantity = match value_field {
        serde_json::Value::String(s) => parse_quantity_str(s, unit_field)
            .map_err(|e| format!("CAD JSON entry '{name}': {e}"))?,
        serde_json::Value::Number(n) => {
            let v = n
                .as_f64()
                .ok_or_else(|| format!("CAD JSON entry '{name}': non-finite numeric value."))?;
            quantity_from_unit_expr(v, unit_field.unwrap_or("kg"))
                .map_err(|e| format!("CAD JSON entry '{name}': {e}"))?
        }
        _ => {
            return Err(format!(
                "CAD JSON entry '{name}': 'mass'/'value' must be a string or number."
            ))
        }
    };

    Ok(CadInputItem {
        name,
        symbol_hint,
        quantity,
    })
}

fn match_cad_item_to_model(
    doc: &Document,
    snap: &manifold_protocol::EvaluatedSnapshot,
    item: &CadInputItem,
) -> Option<(Quantity, String)> {
    let target_norm = normalize_key(&item.name);

    // 1. Try matching a CompareMatrix system Rollup row (e.g. "Total mass" vs "total_mass")
    for row in &snap.compare_matrix.rows {
        if row.kind != CompareRowKind::Rollup {
            continue;
        }
        let row_norm = normalize_key(&row.label);
        let matches_label = row_norm == target_norm
            || format!("total{row_norm}") == target_norm
            || row_norm
                .strip_prefix("total")
                .is_some_and(|stripped| stripped == target_norm);
        if !matches_label {
            continue;
        }
        if let Some(cell) = row.cells.first() {
            if let Some(si_val) = cell.value {
                let row_dim = unit_dimension(&row.unit);
                if row_dim.same(item.quantity.dimension) {
                    return Some((
                        Quantity::new(si_val, row_dim),
                        cell.formatted.clone(),
                    ));
                }
            }
        }
    }

    // 2. Try matching a Card by exact ID, exact name (case-insensitive), or normalized name
    let matched_card = doc.cards.get(&item.name).or_else(|| {
        doc.cards
            .values()
            .find(|c| c.name.eq_ignore_ascii_case(&item.name))
    }).or_else(|| {
        doc.cards
            .values()
            .find(|c| normalize_key(&c.name) == target_norm || normalize_key(&c.id) == target_norm)
    });

    if let Some(card) = matched_card {
        if let Some(card_eval) = snap.cards.get(&card.id) {
            if let Some(found) =
                pick_card_symbol_for_quantity(card, card_eval, item.quantity.dimension, item.symbol_hint.as_deref())
            {
                return Some(found);
            }
        }
    }

    // 3. Fallback: if target starts with "total" and there is a unique rollup with matching dimension
    if target_norm.starts_with("total") {
        let mut dim_matches = Vec::new();
        for row in &snap.compare_matrix.rows {
            if row.kind != CompareRowKind::Rollup {
                continue;
            }
            if let Some(cell) = row.cells.first() {
                if let Some(si_val) = cell.value {
                    let row_dim = unit_dimension(&row.unit);
                    if row_dim.same(item.quantity.dimension) {
                        dim_matches.push((Quantity::new(si_val, row_dim), cell.formatted.clone()));
                    }
                }
            }
        }
        if dim_matches.len() == 1 {
            return dim_matches.into_iter().next();
        }
        // Single-card fallback: sum all non-muted cards' Sum-rollup symbols of matching dimension
        let mut sum_acc: Option<Quantity> = None;
        for (cid, card) in &doc.cards {
            if card.muted {
                continue;
            }
            let Some(model) = &card.model else { continue };
            let Some(ce) = snap.cards.get(cid) else { continue };
            for (sym, meta) in &model.symbols {
                if meta.rollup != Some(RollupKind::Sum) {
                    continue;
                }
                if let Some(se) = ce.symbols.get(sym) {
                    if let Some(q) = value_to_quantity(&se.value) {
                        if q.dimension.same(item.quantity.dimension) {
                            sum_acc = Some(match sum_acc {
                                None => q,
                                Some(prev) => prev.checked_add(q).unwrap_or(prev),
                            });
                        }
                    }
                }
            }
        }
        if let Some(total_q) = sum_acc {
            return Some((total_q, display(total_q, None)));
        }
    }

    None
}

fn pick_card_symbol_for_quantity(
    card: &Card,
    card_eval: &manifold_protocol::CardEval,
    target_dim: Dimension,
    symbol_hint: Option<&str>,
) -> Option<(Quantity, String)> {
    // Direct symbol hint match first
    if let Some(hint) = symbol_hint {
        if let Some(se) = card_eval.symbols.get(hint) {
            if let Some(q) = value_to_quantity(&se.value) {
                if q.dimension.same(target_dim) {
                    return Some((q, se.formatted.clone()));
                }
            }
        }
    }

    // Prefer symbols on this card with matching dimension & explicit rollup metadata
    let mut fallback: Option<(Quantity, String)> = None;
    for (sym_name, se) in &card_eval.symbols {
        let Some(q) = value_to_quantity(&se.value) else {
            continue;
        };
        if !q.dimension.same(target_dim) {
            continue;
        }
        let has_rollup = card
            .model
            .as_ref()
            .and_then(|m| m.symbols.get(sym_name))
            .and_then(|meta| meta.rollup)
            .is_some();
        if has_rollup {
            return Some((q, se.formatted.clone()));
        }
        if fallback.is_none() {
            fallback = Some((q, se.formatted.clone()));
        }
    }

    fallback
}

fn value_to_quantity(val: &Value) -> Option<Quantity> {
    match val {
        Value::Scalar {
            value,
            unit,
            absolute,
        } => Some(Quantity {
            value: *value,
            dimension: unit_dimension(unit),
            absolute: *absolute,
        }),
        Value::Ensemble {
            nominal,
            unit,
            absolute,
            ..
        } => Some(Quantity {
            value: *nominal,
            dimension: unit_dimension(unit),
            absolute: *absolute,
        }),
        _ => None,
    }
}

fn unit_dimension(unit: &str) -> Dimension {
    let trimmed = unit.trim();
    if trimmed.is_empty() || trimmed == "1" {
        return Dimension::SCALAR;
    }
    if matches!(trimmed, "°C" | "degC" | "°F" | "degF") {
        return Dimension::TEMPERATURE;
    }
    parse_unit_expression(trimmed)
        .map(|q| q.dimension)
        .unwrap_or(Dimension::SCALAR)
}

// ---------------------------------------------------------------------------
// 3. Portable Blueprint Export & Stamp (`$alias` CommandBatch)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Blueprint {
    pub format: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub origin: Point2D,
    pub card_count: usize,
    pub link_count: usize,
    pub batch: CommandBatch,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlueprintStampReport {
    pub revision: u64,
    pub added_cards: Vec<String>,
    pub added_links: Vec<String>,
    pub aliases: BTreeMap<String, String>,
}

/// Export selected cards and their internal links as a portable `$alias`-parameterized
/// `CommandBatch` JSON blueprint (`format: "manifold-blueprint-v1"`).
pub fn export_blueprint_json(doc: &Document, card_ids: &[String]) -> Result<String, String> {
    let mut selected_set = BTreeSet::new();
    let mut unique_ids = Vec::new();
    for raw in card_ids {
        let id = raw.trim();
        if id.is_empty() {
            continue;
        }
        if !doc.cards.contains_key(id) {
            return Err(format!("Card '{id}' not found in workspace."));
        }
        if selected_set.insert(id.to_string()) {
            unique_ids.push(id.to_string());
        }
    }

    if unique_ids.is_empty() {
        return Err("At least one card ID must be provided to export a blueprint.".to_string());
    }

    // Order cards so any parent_id or Linked tab target inside `selected_set` is added first.
    let ordered_ids = topo_order_cards(doc, &unique_ids, &selected_set);

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    for id in &ordered_ids {
        let b = doc.cards[id].bounds;
        if b.x < min_x {
            min_x = b.x;
        }
        if b.y < min_y {
            min_y = b.y;
        }
    }
    if !min_x.is_finite() {
        min_x = 0.0;
    }
    if !min_y.is_finite() {
        min_y = 0.0;
    }

    let mut alias_map: BTreeMap<String, String> = BTreeMap::new();
    for (idx, id) in ordered_ids.iter().enumerate() {
        alias_map.insert(id.clone(), format!("bp_{}", idx + 1));
    }

    let mut commands = Vec::new();
    for id in &ordered_ids {
        let mut card = doc.cards[id].clone();
        let alias = alias_map[id].clone();
        card.id = String::new();
        card.revision = 0;
        card.bounds.x -= min_x;
        card.bounds.y -= min_y;
        card.parent_id = card
            .parent_id
            .as_ref()
            .and_then(|pid| alias_map.get(pid).map(|a| format!("${a}")));

        if let Some(model) = &mut card.model {
            for tab in &mut model.tabs {
                if let TabFidelity::Linked { card_id } = &mut tab.fidelity {
                    if let Some(a) = alias_map.get(card_id.as_str()) {
                        *card_id = format!("${a}");
                    }
                }
            }
        }

        commands.push(Command::AddCard {
            card,
            alias: Some(alias),
        });
    }

    let mut link_count = 0usize;
    for link in doc.links.values() {
        let from_id = link.from.card_id();
        let to_id = link.to.card_id();
        if !selected_set.contains(from_id) || !selected_set.contains(to_id) {
            continue;
        }
        let mut cloned = link.clone();
        cloned.id = String::new();
        rewrite_anchor_to_alias(&mut cloned.from, &alias_map);
        rewrite_anchor_to_alias(&mut cloned.to, &alias_map);
        for wp in &mut cloned.waypoints {
            wp.x -= min_x;
            wp.y -= min_y;
        }
        if let LinkKind::Provenance {
            ref mut pinned_revision,
            ..
        } = cloned.kind
        {
            *pinned_revision = 0;
        }
        commands.push(Command::AddLink {
            link: cloned,
            alias: None,
        });
        link_count += 1;
    }

    let card_count = ordered_ids.len();
    let blueprint = Blueprint {
        format: BLUEPRINT_FORMAT_V1.to_string(),
        name: Some(format!("{}-blueprint", doc.id)),
        origin: Point2D { x: min_x, y: min_y },
        card_count,
        link_count,
        batch: CommandBatch {
            expected_revision: 0,
            summary: Some(format!(
                "Stamp blueprint ({card_count} cards, {link_count} links)"
            )),
            commands,
        },
    };

    serde_json::to_string_pretty(&blueprint).map_err(|e| e.to_string())
}

/// Stamp a portable blueprint JSON into `engine` at world offset `(dx, dy)` in one atomic transaction.
pub fn stamp_blueprint_json(
    engine: &mut GraphEngine,
    json: &str,
    dx: f64,
    dy: f64,
) -> Result<BlueprintStampReport, String> {
    if !dx.is_finite() || !dy.is_finite() {
        return Err("Blueprint stamp offsets (dx, dy) must be finite numbers.".to_string());
    }

    let blueprint: Blueprint =
        serde_json::from_str(json).map_err(|e| format!("Invalid blueprint JSON: {e}"))?;
    if blueprint.format != BLUEPRINT_FORMAT_V1 {
        return Err(format!(
            "Unsupported blueprint format '{}' (expected '{BLUEPRINT_FORMAT_V1}').",
            blueprint.format
        ));
    }

    let mut batch = blueprint.batch;
    batch.expected_revision = engine.revision();
    for cmd in &mut batch.commands {
        match cmd {
            Command::AddCard { card, .. } => {
                card.bounds.x += dx;
                card.bounds.y += dy;
            }
            Command::AddLink { link, .. } => {
                for wp in &mut link.waypoints {
                    wp.x += dx;
                    wp.y += dy;
                }
            }
            _ => {}
        }
    }

    let applied = engine.apply_batch(&batch).map_err(|e| e.to_string())?;
    Ok(BlueprintStampReport {
        revision: applied.revision,
        added_cards: applied.diff.added_cards,
        added_links: applied.diff.added_links,
        aliases: applied.aliases,
    })
}

fn rewrite_anchor_to_alias(anchor: &mut LinkAnchor, alias_map: &BTreeMap<String, String>) {
    match anchor {
        LinkAnchor::Card { card_id }
        | LinkAnchor::Symbol { card_id, .. }
        | LinkAnchor::Region { card_id, .. } => {
            if let Some(a) = alias_map.get(card_id.as_str()) {
                *card_id = format!("${a}");
            }
        }
    }
}

fn topo_order_cards(
    doc: &Document,
    unique_ids: &[String],
    selected_set: &BTreeSet<String>,
) -> Vec<String> {
    let mut visited = BTreeSet::new();
    let mut visiting = BTreeSet::new();
    let mut out = Vec::with_capacity(unique_ids.len());

    fn visit(
        id: &str,
        doc: &Document,
        selected_set: &BTreeSet<String>,
        visited: &mut BTreeSet<String>,
        visiting: &mut BTreeSet<String>,
        out: &mut Vec<String>,
    ) {
        if visited.contains(id) || visiting.contains(id) {
            return;
        }
        visiting.insert(id.to_string());
        if let Some(card) = doc.cards.get(id) {
            if let Some(pid) = &card.parent_id {
                if selected_set.contains(pid) {
                    visit(pid, doc, selected_set, visited, visiting, out);
                }
            }
            if let Some(model) = &card.model {
                for tab in &model.tabs {
                    if let TabFidelity::Linked { card_id } = &tab.fidelity {
                        if selected_set.contains(card_id) {
                            visit(card_id, doc, selected_set, visited, visiting, out);
                        }
                    }
                }
            }
        }
        visiting.remove(id);
        visited.insert(id.to_string());
        out.push(id.to_string());
    }

    for id in unique_ids {
        visit(id, doc, selected_set, &mut visited, &mut visiting, &mut out);
    }
    out
}

// ---------------------------------------------------------------------------
// Shared parsing & layout helpers
// ---------------------------------------------------------------------------

fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = text.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
        } else {
            match ch {
                '"' if field.is_empty() => {
                    in_quotes = true;
                }
                ',' => {
                    row.push(std::mem::take(&mut field));
                }
                '\r' => {
                    if chars.peek() == Some(&'\n') {
                        chars.next();
                    }
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                }
                '\n' => {
                    row.push(std::mem::take(&mut field));
                    rows.push(std::mem::take(&mut row));
                }
                other => field.push(other),
            }
        }
    }

    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }

    rows
}

fn split_header_and_unit(header: &str) -> (String, Option<String>) {
    let trimmed = header.trim();
    for (open, close) in [('(', ')'), ('[', ']')] {
        if let (Some(start), Some(end)) = (trimmed.rfind(open), trimmed.rfind(close)) {
            if end > start && end == trimmed.len() - 1 {
                let unit = trimmed[start + 1..end].trim();
                let base = trimmed[..start].trim();
                if !unit.is_empty() && !base.is_empty() {
                    return (base.to_string(), Some(unit.to_string()));
                }
            }
        }
    }
    (trimmed.to_string(), None)
}

fn extract_header_unit(header: &str) -> Option<String> {
    split_header_and_unit(header).1
}

fn normalize_key(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn parse_number(raw: &str) -> Option<f64> {
    let cleaned = raw.trim().replace(',', "");
    cleaned.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn parse_currency_or_number(raw: &str) -> Option<f64> {
    let stripped = raw
        .trim()
        .trim_start_matches(['$', '€', '£', '¥'])
        .trim()
        .trim_end_matches("USD")
        .trim_end_matches("usd")
        .trim();
    parse_number(stripped)
}

fn parse_quantity_str(raw: &str, default_unit: Option<&str>) -> Result<Quantity, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty quantity".to_string());
    }

    // Split leading numeric literal (optional sign, digits, decimal, exponent) from trailing unit
    let bytes = trimmed.as_bytes();
    let mut i = 0;
    if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
        i += 1;
    }
    let mut saw_digit = false;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        saw_digit = true;
        i += 1;
    }
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            saw_digit = true;
            i += 1;
        }
    }
    if saw_digit && i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
        let save = i;
        i += 1;
        if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
            i += 1;
        }
        let exp_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == exp_start {
            i = save;
        }
    }

    if !saw_digit {
        return Err(format!("could not parse numeric value in '{trimmed}'"));
    }

    let num: f64 = trimmed[..i]
        .parse()
        .map_err(|_| format!("invalid number '{}'", &trimmed[..i]))?;
    let unit_part = trimmed[i..].trim();
    let unit_str = if !unit_part.is_empty() {
        unit_part
    } else {
        default_unit.unwrap_or("1")
    };

    quantity_from_unit_expr(num, unit_str)
}

fn quantity_from_unit_expr(value: f64, unit_str: &str) -> Result<Quantity, String> {
    if !value.is_finite() {
        return Err("non-finite numeric value".to_string());
    }
    let u = unit_str.trim();
    if u.is_empty() || u == "1" {
        return Ok(Quantity::scalar(value));
    }
    if u == "°C" || u == "degC" {
        return Ok(Quantity::from_celsius(value));
    }
    if u == "°F" || u == "degF" {
        return Ok(Quantity::from_fahrenheit(value));
    }
    let parsed = parse_unit_expression(u).map_err(|e| format!("invalid unit '{u}': {e}"))?;
    let scaled = scale_unit_value(value, parsed.value);
    if !scaled.is_finite() {
        return Err(format!("overflow scaling '{value} {u}'"));
    }
    Ok(Quantity::new(scaled, parsed.dimension))
}

fn format_clean_f64(v: f64) -> String {
    if (v - v.round()).abs() < 1e-12 && v.abs() < 1e12 {
        format!("{}", v.round() as i64)
    } else {
        let s = format!("{v:.6}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

fn next_card_bounds(doc: &Document, width: f64, height: f64) -> Rect {
    if doc.cards.is_empty() {
        return Rect {
            x: 80.0,
            y: 80.0,
            width,
            height,
        };
    }
    let max_right = doc
        .cards
        .values()
        .map(|c| c.bounds.x + c.bounds.width)
        .fold(f64::NEG_INFINITY, f64::max);
    let min_y = doc
        .cards
        .values()
        .map(|c| c.bounds.y)
        .fold(f64::INFINITY, f64::min);
    Rect {
        x: max_right + 80.0,
        y: if min_y.is_finite() { min_y } else { 80.0 },
        width,
        height,
    }
}

// ---------------------------------------------------------------------------
// Unit Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{Link, LinkAnchor, LinkKind, PlaneState};

    fn make_equation_card(
        id: &str,
        name: &str,
        x: f64,
        y: f64,
        lines: Vec<&str>,
        symbols: BTreeMap<String, SymbolMeta>,
    ) -> Card {
        Card {
            id: id.to_string(),
            parent_id: None,
            name: name.to_string(),
            revision: 0,
            bounds: Rect {
                x,
                y,
                width: 300.0,
                height: 200.0,
            },
            planes: [PlaneState::default(); 3],
            tags: Vec::new(),
            muted: false,
            count: 1.0,
            active_count: None,
            visual: None,
            model: Some(ModelLayer {
                tabs: vec![Tab {
                    id: "main".to_string(),
                    name: "Main".to_string(),
                    fidelity: TabFidelity::Equations,
                    lines: lines.into_iter().map(String::from).collect(),
                    note: None,
                }],
                active_tab: "main".to_string(),
                symbols,
                iterative: false,
            }),
            data: None,
            markup: Vec::new(),
            metadata: BTreeMap::new(),
        }
    }

    #[test]
    fn kicad_bom_csv_import_creates_data_layer_and_evaluates_rollups() {
        let mut eng = GraphEngine::new("bom-test");
        let csv = concat!(
            "\"Reference\",\"Value\",\"Qty\",\"Unit Price\",\"Mass (g)\"\n",
            "\"R1, R2, R3\",\"10k\",3,\"$0.15\",0.5\n",
            "\"U1\",\"STM32H7\",1,\"$8.50\",4.5\n",
            "\"C1, C2\",\"100nF\",2,\"$0.05\",0.25\n"
        );

        let report = import_bom_csv(&mut eng, csv, "Flight Controller BOM").unwrap();
        assert_eq!(report.rows, 3);
        assert!((report.total_qty - 6.0).abs() < 1e-9);
        // 3*0.15 + 1*8.50 + 2*0.05 = 0.45 + 8.50 + 0.10 = 9.05
        assert!((report.total_cost.unwrap() - 9.05).abs() < 1e-9);
        // (3*0.5 + 1*4.5 + 2*0.25) g = 6.5 g = 0.0065 kg
        assert!((report.total_mass_kg.unwrap() - 0.0065).abs() < 1e-9);

        let card = &eng.document().cards[&report.card_id];
        assert_eq!(card.name, "Flight Controller BOM");
        let data = card.data.as_ref().expect("DataLayer present");
        assert_eq!(data.key_column.as_deref(), Some("Reference"));
        assert_eq!(data.columns.len(), 5);
        assert!(data.inline_csv.as_deref().unwrap().contains("STM32H7"));

        let model = card.model.as_ref().expect("ModelLayer present");
        assert_eq!(model.symbols["total_cost"].rollup, Some(RollupKind::Sum));
        assert_eq!(model.symbols["total_mass"].rollup, Some(RollupKind::Sum));

        let snap = evaluate_document(eng.document(), None);
        let ce = &snap.cards[&report.card_id];
        assert!(ce.errors.is_empty(), "unexpected errors: {:?}", ce.errors);
        let Value::Scalar { value: n_parts, .. } = ce.symbols["n_parts"].value else {
            panic!("expected scalar n_parts");
        };
        assert!((n_parts - 6.0).abs() < 1e-9);
        let Value::Scalar { value: mass_kg, .. } = ce.symbols["total_mass"].value else {
            panic!("expected scalar total_mass");
        };
        assert!((mass_kg - 0.0065).abs() < 1e-9);

        // Import a second BOM card and verify both roll up in CompareMatrix
        let csv2 = "Part,Quantity,Unit Cost,Mass\nREG1,2,1.25,2.5 g\nL1,1,0.50,500 mg\n";
        let report2 = import_bom_csv(&mut eng, csv2, "Power Board BOM").unwrap();
        assert_eq!(report2.rows, 2);
        assert!((report2.total_qty - 3.0).abs() < 1e-9);
        assert!((report2.total_cost.unwrap() - 3.0).abs() < 1e-9);
        // 2*2.5g + 1*0.5g = 5.5 g = 0.0055 kg
        assert!((report2.total_mass_kg.unwrap() - 0.0055).abs() < 1e-9);

        let snap2 = evaluate_document(eng.document(), None);
        let mass_rollup = snap2
            .compare_matrix
            .rows
            .iter()
            .find(|r| r.kind == CompareRowKind::Rollup && r.label == "Total total_mass")
            .expect("Combined BOM mass rollup should appear in CompareMatrix");
        assert!((mass_rollup.cells[0].value.unwrap() - 0.012).abs() < 1e-9);
        assert!(
            snap2
                .compare_matrix
                .rows
                .iter()
                .any(|r| r.kind == CompareRowKind::Rollup && r.label == "Total total_cost"),
            "Combined BOM cost rollup should appear in CompareMatrix"
        );
    }

    #[test]
    fn bom_import_handles_missing_cost_column_and_inline_units() {
        let mut eng = GraphEngine::new("bom-mass-only");
        let csv = "Part,Qty,Weight\nBracket,2,150 g\nBolt,4,25000 mg\n";
        let report = import_bom_csv(&mut eng, csv, "Fasteners").unwrap();
        assert_eq!(report.rows, 2);
        assert!((report.total_qty - 6.0).abs() < 1e-9);
        assert!(report.total_cost.is_none());
        // 2*0.15 + 4*0.025 = 0.30 + 0.10 = 0.40 kg
        assert!((report.total_mass_kg.unwrap() - 0.40).abs() < 1e-9);
        let summary = format_bom_import_report(&report);
        assert!(summary.contains("Fasteners"));
        assert!(summary.contains("total_mass"));
    }

    #[test]
    fn cad_drift_handles_json_array_and_unmatched_entries() {
        let mut eng = GraphEngine::new("cad-array-test");
        let mut mass_meta = BTreeMap::new();
        mass_meta.insert(
            "mass".to_string(),
            SymbolMeta {
                unit: Some("kg".to_string()),
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: None,
            commands: vec![Command::AddCard {
                card: make_equation_card(
                    "c-wing",
                    "Wing",
                    0.0,
                    0.0,
                    vec!["mass = 1.25 kg"],
                    mass_meta,
                ),
                alias: None,
            }],
        })
        .unwrap();

        let json_arr = r#"[
            { "card": "Wing", "mass": "1.50 kg" },
            { "card": "Ghost Part", "mass": "0.5 kg" }
        ]"#;
        let report = import_cad_summary(&eng, json_arr, CadFormat::Json).unwrap();
        assert_eq!(report.entries.len(), 2);
        assert!(report.entries[0].matched);
        // (1.50 - 1.25) / 1.25 = +20.0%
        assert!((report.entries[0].delta_pct.unwrap() - 20.0).abs() < 1e-6);
        assert!(!report.entries[1].matched);
        assert!(report.entries[1].delta_pct.is_none());
        assert!((report.max_drift_pct - 20.0).abs() < 1e-6);

        let text = format_cad_drift_report(&report);
        assert!(text.contains("Wing"));
        assert!(text.contains("+20.00%"));
        assert!(text.contains("<unmatched>"));
    }

    #[test]
    fn blueprint_preserves_parent_child_hierarchy_regardless_of_input_order() {
        let mut src = GraphEngine::new("bp-parent-test");
        let mut child = make_equation_card(
            "c-child",
            "Child",
            120.0,
            140.0,
            vec!["a = 5 kg"],
            BTreeMap::new(),
        );
        child.parent_id = Some("c-parent".to_string());
        let parent = make_equation_card(
            "c-parent",
            "Parent",
            100.0,
            100.0,
            vec!["b = 1 kg"],
            BTreeMap::new(),
        );
        src.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: None,
            commands: vec![
                Command::AddCard {
                    card: parent,
                    alias: None,
                },
                Command::AddCard {
                    card: child,
                    alias: None,
                },
            ],
        })
        .unwrap();

        // Pass child BEFORE parent in card_ids; exporter must topologically order parent first
        let bp_json = export_blueprint_json(
            src.document(),
            &["c-child".to_string(), "c-parent".to_string()],
        )
        .unwrap();
        let mut dst = GraphEngine::new("bp-parent-dst");
        let stamped = stamp_blueprint_json(&mut dst, &bp_json, 200.0, 300.0).unwrap();
        assert_eq!(stamped.added_cards.len(), 2);

        let new_parent = &stamped.aliases["bp_1"];
        let new_child = &stamped.aliases["bp_2"];
        assert_eq!(dst.document().cards[new_parent].name, "Parent");
        assert_eq!(dst.document().cards[new_child].name, "Child");
        assert_eq!(
            dst.document().cards[new_child].parent_id.as_deref(),
            Some(new_parent.as_str())
        );
    }

    #[test]
    fn cad_drift_detection_handles_json_and_csv_with_unit_conversion() {
        let mut eng = GraphEngine::new("cad-drift-test");
        let mut mass_meta = BTreeMap::new();
        mass_meta.insert(
            "mass".to_string(),
            SymbolMeta {
                unit: Some("kg".to_string()),
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );

        let batch = CommandBatch {
            expected_revision: 0,
            summary: Some("Seed subsystems".to_string()),
            commands: vec![
                Command::AddCard {
                    card: make_equation_card(
                        "c-batt",
                        "Battery Pack",
                        0.0,
                        0.0,
                        vec!["mass = 2.0 kg"],
                        mass_meta.clone(),
                    ),
                    alias: None,
                },
                Command::AddCard {
                    card: make_equation_card(
                        "c-frame",
                        "Chassis Frame",
                        400.0,
                        0.0,
                        vec!["mass = 4.0 kg"],
                        mass_meta,
                    ),
                    alias: None,
                },
            ],
        };
        eng.apply_batch(&batch).unwrap();

        // JSON object form with total_mass rollup + per-part entries in mixed units (g & kg)
        let cad_json = r#"{
            "total_mass": "6.6 kg",
            "parts": [
                { "card": "Battery Pack", "mass": "2100 g" },
                { "card": "Chassis Frame", "mass": "4.5 kg" }
            ]
        }"#;
        let report_json = import_cad_summary(&eng, cad_json, CadFormat::Auto).unwrap();
        assert_eq!(report_json.entries.len(), 3);
        let total = report_json
            .entries
            .iter()
            .find(|e| e.name == "total_mass")
            .unwrap();
        assert!(total.matched);
        // (6.6 - 6.0) / 6.0 = +10.0%
        assert!((total.delta_pct.unwrap() - 10.0).abs() < 1e-6);

        let batt = report_json
            .entries
            .iter()
            .find(|e| e.name == "Battery Pack")
            .unwrap();
        assert!(batt.matched);
        // (2.1 - 2.0) / 2.0 = +5.0%
        assert!((batt.delta_pct.unwrap() - 5.0).abs() < 1e-6);

        let frame = report_json
            .entries
            .iter()
            .find(|e| e.name == "Chassis Frame")
            .unwrap();
        assert!(frame.matched);
        // (4.5 - 4.0) / 4.0 = +12.5%
        assert!((frame.delta_pct.unwrap() - 12.5).abs() < 1e-6);
        assert!((report_json.max_drift_pct - 12.5).abs() < 1e-6);

        // CSV form with separate unit column
        let cad_csv = "part,mass,unit\nBattery Pack,1900,g\nChassis Frame,4.0,kg\n";
        let report_csv = import_cad_summary(&eng, cad_csv, CadFormat::Csv).unwrap();
        assert_eq!(report_csv.entries.len(), 2);
        // (1.9 - 2.0) / 2.0 = -5.0%
        assert!((report_csv.entries[0].delta_pct.unwrap() - (-5.0)).abs() < 1e-6);
        assert!((report_csv.entries[1].delta_pct.unwrap()).abs() < 1e-6);
        assert!((report_csv.max_drift_pct - 5.0).abs() < 1e-6);
    }

    #[test]
    fn blueprint_export_and_stamp_roundtrip_preserves_links_and_translates_cleanly() {
        let mut src = GraphEngine::new("src-workspace");
        let batch = CommandBatch {
            expected_revision: 0,
            summary: Some("Build 2-card subsystem + external card".to_string()),
            commands: vec![
                Command::AddCard {
                    card: make_equation_card(
                        "c-in",
                        "Source",
                        100.0,
                        200.0,
                        vec!["x = 10 W"],
                        BTreeMap::new(),
                    ),
                    alias: None,
                },
                Command::AddCard {
                    card: make_equation_card(
                        "c-out",
                        "Load",
                        450.0,
                        250.0,
                        vec!["y = 2 * x"],
                        BTreeMap::new(),
                    ),
                    alias: None,
                },
                Command::AddCard {
                    card: make_equation_card(
                        "c-ext",
                        "External",
                        900.0,
                        200.0,
                        vec!["z = y"],
                        BTreeMap::new(),
                    ),
                    alias: None,
                },
                Command::AddLink {
                    link: Link {
                        id: "l-internal".to_string(),
                        from: LinkAnchor::Symbol {
                            card_id: "c-in".to_string(),
                            symbol: "x".to_string(),
                        },
                        to: LinkAnchor::Symbol {
                            card_id: "c-out".to_string(),
                            symbol: "x".to_string(),
                        },
                        kind: LinkKind::Flow { label: None },
                        muted: false,
                        waypoints: vec![Point2D { x: 275.0, y: 225.0 }],
                    },
                    alias: None,
                },
                Command::AddLink {
                    link: Link {
                        id: "l-external".to_string(),
                        from: LinkAnchor::Symbol {
                            card_id: "c-out".to_string(),
                            symbol: "y".to_string(),
                        },
                        to: LinkAnchor::Symbol {
                            card_id: "c-ext".to_string(),
                            symbol: "y".to_string(),
                        },
                        kind: LinkKind::Flow { label: None },
                        muted: false,
                        waypoints: Vec::new(),
                    },
                    alias: None,
                },
            ],
        };
        src.apply_batch(&batch).unwrap();

        let bp_json = export_blueprint_json(
            src.document(),
            &["c-in".to_string(), "c-out".to_string()],
        )
        .unwrap();
        let parsed: Blueprint = serde_json::from_str(&bp_json).unwrap();
        assert_eq!(parsed.format, BLUEPRINT_FORMAT_V1);
        assert_eq!(parsed.card_count, 2);
        assert_eq!(parsed.link_count, 1);
        assert!(bp_json.contains("\"$bp_1\""));
        assert!(bp_json.contains("\"$bp_2\""));

        // Stamp into a brand new workspace twice at different offsets
        let mut dst = GraphEngine::new("dst-workspace");
        let stamp1 = stamp_blueprint_json(&mut dst, &bp_json, 500.0, 300.0).unwrap();
        assert_eq!(stamp1.added_cards.len(), 2);
        assert_eq!(stamp1.added_links.len(), 1);

        let stamp2 = stamp_blueprint_json(&mut dst, &bp_json, 500.0, 700.0).unwrap();
        assert_eq!(stamp2.added_cards.len(), 2);
        assert_eq!(stamp2.added_links.len(), 1);
        assert_eq!(dst.document().cards.len(), 4);
        assert_eq!(dst.document().links.len(), 2);

        // Verify coordinates translated accurately
        let c1_in = &dst.document().cards[&stamp1.aliases["bp_1"]];
        let c1_out = &dst.document().cards[&stamp1.aliases["bp_2"]];
        assert!((c1_in.bounds.x - 500.0).abs() < 1e-9);
        assert!((c1_in.bounds.y - 300.0).abs() < 1e-9);
        assert!((c1_out.bounds.x - 850.0).abs() < 1e-9);
        assert!((c1_out.bounds.y - 350.0).abs() < 1e-9);

        // Verify stamped internal link evaluates cleanly (y = 2 * 10 W = 20 W)
        let snap = evaluate_document(dst.document(), None);
        let Value::Scalar { value: y_w, .. } = snap.cards[&c1_out.id].symbols["y"].value else {
            panic!("expected scalar y on stamped Load card");
        };
        assert!((y_w - 20.0).abs() < 1e-9);
    }
}
