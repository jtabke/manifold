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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_power_w: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_current_a: Option<f64>,
}

/// Parse a KiCad or generic BOM CSV/TSV (`,`, `;`, or `\t`) dynamically, compute summary totals,
/// and apply an atomic `CommandBatch` creating a `Card` with a `DataLayer`, summary equations,
/// and `RollupKind::Sum` metadata on cost/mass/power/current symbols.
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
        } else if detected.power_col == Some(idx) {
            detected
                .power_unit_hint
                .clone()
                .or_else(|| Some("W".to_string()))
        } else if detected.current_col == Some(idx) {
            detected
                .current_unit_hint
                .clone()
                .or_else(|| Some("A".to_string()))
        } else {
            extract_header_unit(&name).and_then(|u| parse_unit_expression(&u).ok().map(|_| u))
        };
        columns.push(DataColumn { name, unit });
    }

    let mut total_qty = 0.0_f64;
    let mut total_cost = detected.cost_col.map(|_| 0.0_f64);
    let mut total_mass_kg = detected.mass_col.map(|_| 0.0_f64);
    let mut total_power_w = detected.power_col.map(|_| 0.0_f64);
    let mut total_current_a = detected.current_col.map(|_| 0.0_f64);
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
                let val = parse_currency_or_number(raw).ok_or_else(|| {
                    format!("BOM row {}: invalid cost '{}'", row_idx + 2, raw)
                })?;
                *acc += if detected.cost_is_extended { val } else { qty * val };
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
                *acc += if detected.mass_is_extended {
                    q.value
                } else {
                    qty * q.value
                };
            }
        }

        if let (Some(col), Some(acc)) = (detected.power_col, total_power_w.as_mut()) {
            let raw = row.get(col).map(String::as_str).unwrap_or("").trim();
            if !raw.is_empty() {
                let default_unit = detected.power_unit_hint.as_deref().unwrap_or("W");
                let q = parse_quantity_str(raw, Some(default_unit)).map_err(|e| {
                    format!("BOM row {}: invalid power '{}': {e}", row_idx + 2, raw)
                })?;
                if !q.dimension.same(Dimension::POWER) {
                    return Err(format!(
                        "BOM row {}: power '{}' does not have power dimension",
                        row_idx + 2,
                        raw
                    ));
                }
                *acc += if detected.power_is_extended {
                    q.value
                } else {
                    qty * q.value
                };
            }
        }

        if let (Some(col), Some(acc)) = (detected.current_col, total_current_a.as_mut()) {
            let raw = row.get(col).map(String::as_str).unwrap_or("").trim();
            if !raw.is_empty() {
                let default_unit = detected.current_unit_hint.as_deref().unwrap_or("A");
                let q = parse_quantity_str(raw, Some(default_unit)).map_err(|e| {
                    format!("BOM row {}: invalid current '{}': {e}", row_idx + 2, raw)
                })?;
                if !q.dimension.same(Dimension::CURRENT) {
                    return Err(format!(
                        "BOM row {}: current '{}' does not have current dimension",
                        row_idx + 2,
                        raw
                    ));
                }
                *acc += if detected.current_is_extended {
                    q.value
                } else {
                    qty * q.value
                };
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

    if let Some(power_w) = total_power_w {
        lines.push(format!("total_power = {} W", format_clean_f64(power_w)));
        symbols.insert(
            "total_power".to_string(),
            SymbolMeta {
                unit: Some("W".to_string()),
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );
    }

    if let Some(current_a) = total_current_a {
        lines.push(format!("total_current = {} A", format_clean_f64(current_a)));
        symbols.insert(
            "total_current".to_string(),
            SymbolMeta {
                unit: Some("A".to_string()),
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
        total_power_w,
        total_current_a,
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
    if let Some(power_w) = report.total_power_w {
        let formatted = display(Quantity::new(power_w, Dimension::POWER), None);
        out.push_str(&format!("  total_power: {formatted}\n"));
    }
    if let Some(current_a) = report.total_current_a {
        let formatted = display(Quantity::new(current_a, Dimension::CURRENT), None);
        out.push_str(&format!("  total_current: {formatted}\n"));
    }
    out
}

#[derive(Debug, Default)]
struct DetectedBomColumns {
    key_col: Option<usize>,
    qty_col: Option<usize>,
    cost_col: Option<usize>,
    cost_is_extended: bool,
    mass_col: Option<usize>,
    mass_unit_hint: Option<String>,
    mass_is_extended: bool,
    power_col: Option<usize>,
    power_unit_hint: Option<String>,
    power_is_extended: bool,
    current_col: Option<usize>,
    current_unit_hint: Option<String>,
    current_is_extended: bool,
}

fn detect_bom_columns(headers: &[String]) -> DetectedBomColumns {
    let mut out = DetectedBomColumns::default();
    let mut key_priority = u8::MAX;
    let mut cost_priority = u8::MAX;
    let mut mass_priority = u8::MAX;
    let mut power_priority = u8::MAX;
    let mut current_priority = u8::MAX;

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

        // Cost column: distinguish unit cost (multiply by qty) vs extended/total cost (do NOT multiply by qty)
        let (cp, is_ext_cost) = match norm.as_str() {
            "unitprice" | "unitcost" | "unitpriceusd" | "unitcostusd" | "priceeach" | "costeach"
            | "priceperunit" | "costperunit" => (1, false),
            "price" | "cost" | "priceusd" | "costusd" | "usd" | "eur" | "priceeur" | "costeur" => {
                (2, false)
            }
            "extended" | "extendedcost" | "extendedprice" | "extcost" | "extprice" | "ext"
            | "subtotal" | "total" | "totalcost" | "totalprice" | "linecost" | "lineprice"
            | "linetotal" | "amount" | "extendedusd" | "extcostusd" | "extpriceusd"
            | "subtotalusd" | "totalusd" => (3, true),
            _ => (u8::MAX, false),
        };
        if cp < cost_priority {
            cost_priority = cp;
            out.cost_col = Some(idx);
            out.cost_is_extended = is_ext_cost;
        }

        // Mass column (unit vs extended/total, with optional unit suffix)
        let (mp, mass_suffix, mass_ext) = match norm.as_str() {
            "unitmass" | "unitweight" => (1, None, false),
            "unitmassg" | "unitweightg" => (1, Some("g".to_string()), false),
            "unitmasskg" | "unitweightkg" => (1, Some("kg".to_string()), false),
            "mass" | "weight" => (2, None, false),
            "massg" | "weightg" => (2, Some("g".to_string()), false),
            "masskg" | "weightkg" => (2, Some("kg".to_string()), false),
            "massmg" | "weightmg" => (2, Some("mg".to_string()), false),
            "masslb" | "weightlb" | "masslbs" | "weightlbs" => (2, Some("lb".to_string()), false),
            "massoz" | "weightoz" => (2, Some("oz".to_string()), false),
            "totalmass" | "extmass" | "extendedmass" | "totalweight" => (3, None, true),
            "totalmassg" | "extmassg" => (3, Some("g".to_string()), true),
            "totalmasskg" | "extmasskg" => (3, Some("kg".to_string()), true),
            _ => (u8::MAX, None, false),
        };
        if mp < mass_priority {
            mass_priority = mp;
            out.mass_col = Some(idx);
            out.mass_is_extended = mass_ext;
            out.mass_unit_hint = unit_hint
                .as_ref()
                .filter(|u| {
                    parse_unit_expression(u)
                        .map(|q| q.dimension.same(Dimension::MASS))
                        .unwrap_or(false)
                })
                .cloned()
                .or(mass_suffix);
        }

        // Power column (unit vs extended/total)
        let (pp, power_suffix, power_ext) = match norm.as_str() {
            "unitpower" | "powerperunit" => (1, None, false),
            "power" | "pdiss" | "powerdissipation" | "powerconsumption" | "wattage" | "watts"
            | "tdp" | "p" => (2, None, false),
            "powerw" | "pdissw" => (2, Some("W".to_string()), false),
            "powermw" | "pdissmw" => (2, Some("mW".to_string()), false),
            "powerkw" => (2, Some("kW".to_string()), false),
            "totalpower" | "extpower" | "extendedpower" => (3, None, true),
            "totalpowerw" | "extpowerw" => (3, Some("W".to_string()), true),
            "totalpowermw" | "extpowermw" => (3, Some("mW".to_string()), true),
            _ => (u8::MAX, None, false),
        };
        if pp < power_priority {
            power_priority = pp;
            out.power_col = Some(idx);
            out.power_is_extended = power_ext;
            out.power_unit_hint = unit_hint
                .as_ref()
                .filter(|u| {
                    parse_unit_expression(u)
                        .map(|q| q.dimension.same(Dimension::POWER))
                        .unwrap_or(false)
                })
                .cloned()
                .or(power_suffix);
        }

        // Current column (unit vs extended/total)
        let (ip, curr_suffix, curr_ext) = match norm.as_str() {
            "unitcurrent" | "currentperunit" => (1, None, false),
            "current" | "imax" | "idraw" | "supplycurrent" | "amps" | "amperage" | "i" => {
                (2, None, false)
            }
            "currenta" | "imaxa" | "idrawa" => (2, Some("A".to_string()), false),
            "currentma" | "imaxma" | "idrawma" => (2, Some("mA".to_string()), false),
            "currentua" | "idrawua" => (2, Some("uA".to_string()), false),
            "totalcurrent" | "extcurrent" | "extendedcurrent" => (3, None, true),
            "totalcurrenta" | "extcurrenta" => (3, Some("A".to_string()), true),
            "totalcurrentma" | "extcurrentma" => (3, Some("mA".to_string()), true),
            _ => (u8::MAX, None, false),
        };
        if ip < current_priority {
            current_priority = ip;
            out.current_col = Some(idx);
            out.current_is_extended = curr_ext;
            out.current_unit_hint = unit_hint
                .as_ref()
                .filter(|u| {
                    parse_unit_expression(u)
                        .map(|q| q.dimension.same(Dimension::CURRENT))
                        .unwrap_or(false)
                })
                .cloned()
                .or(curr_suffix);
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
    card_hint: Option<String>,
    symbol_hint: Option<String>,
    quantity: Quantity,
    /// Present when the CAD input was a bare numeric field with no explicit unit and not a mass field,
    /// allowing `match_cad_item_to_model` to adopt the target card symbol's unit (or dimensionless).
    raw_unitless_value: Option<f64>,
}

/// Returns true if any matched entry in `report` exceeds `max_drift_pct`.
pub fn cad_drift_exceeds_threshold(report: &CadDriftReport, max_drift_pct: f64) -> bool {
    report.max_drift_pct > max_drift_pct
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
        if let Some((model_q, model_formatted, resolved_cad_q)) =
            match_cad_item_to_model(doc, &snap, &item)
        {
            let cad_formatted = display(resolved_cad_q, None);
            let delta = compute_delta_pct(model_q.value, resolved_cad_q.value);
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
            let cad_formatted = display(item.quantity, None);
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

fn field_indicates_mass(name: &str) -> bool {
    let norm = normalize_key(name);
    matches!(
        norm.as_str(),
        "mass" | "weight" | "cadmass" | "totalmass" | "unitmass" | "masskg" | "massg" | "masslb"
    ) || norm.contains("mass")
        || norm.contains("weight")
}

fn infer_unit_from_field_suffix(base: &str) -> Option<String> {
    let norm = normalize_key(base);
    match norm.as_str() {
        "massg" | "weightg" | "totalmassg" => Some("g".to_string()),
        "masskg" | "weightkg" | "totalmasskg" => Some("kg".to_string()),
        "massmg" => Some("mg".to_string()),
        "masslb" | "masslbs" => Some("lb".to_string()),
        _ => {
            let lower = base.trim().to_ascii_lowercase();
            for (suffix, unit) in [
                ("_mm", "mm"),
                ("_cm", "cm"),
                ("_m", "m"),
                ("_in", "in"),
                ("_kg", "kg"),
                ("_g", "g"),
                ("_mg", "mg"),
                ("_lb", "lb"),
                ("_w", "W"),
                ("_kw", "kW"),
                ("_mw", "mW"),
            ] {
                if lower.ends_with(suffix) && lower.len() > suffix.len() {
                    return Some(unit.to_string());
                }
            }
            None
        }
    }
}

fn is_cad_metric_header(base: &str, unit_hint: &Option<String>) -> bool {
    if unit_hint
        .as_deref()
        .is_some_and(|u| parse_unit_expression(u).is_ok())
    {
        return true;
    }
    if infer_unit_from_field_suffix(base).is_some() {
        return true;
    }
    let norm = normalize_key(base);
    matches!(
        norm.as_str(),
        "mass"
            | "weight"
            | "value"
            | "measured"
            | "cadmass"
            | "cg"
            | "cgx"
            | "cgy"
            | "cgz"
            | "comx"
            | "comy"
            | "comz"
            | "x"
            | "y"
            | "z"
            | "ixx"
            | "iyy"
            | "izz"
            | "volume"
            | "area"
            | "length"
            | "width"
            | "height"
            | "power"
            | "current"
    ) || norm.starts_with("cg")
        || norm.starts_with("com")
        || norm.contains("mass")
        || norm.contains("weight")
}

struct CadCsvMetricCol {
    idx: usize,
    base: String,
    norm: String,
    unit_hint: Option<String>,
}

fn parse_cad_csv(text: &str) -> Result<Vec<CadInputItem>, String> {
    let records = parse_csv(text);
    if records.len() < 2 {
        return Err("CAD CSV must contain a header row and at least one data row.".to_string());
    }

    let headers = &records[0];
    let mut name_col: Option<usize> = None;
    let mut unit_col: Option<usize> = None;
    let mut symbol_col: Option<usize> = None;
    let mut metric_cols: Vec<CadCsvMetricCol> = Vec::new();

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
        } else if is_cad_metric_header(&base, &unit_hint) {
            let inferred = unit_hint.or_else(|| infer_unit_from_field_suffix(&base));
            metric_cols.push(CadCsvMetricCol {
                idx,
                base,
                norm,
                unit_hint: inferred,
            });
        }
    }

    let name_idx = name_col.unwrap_or(0);
    if metric_cols.is_empty() {
        let fallback_idx = (0..headers.len())
            .find(|&i| i != name_idx && Some(i) != symbol_col && Some(i) != unit_col)
            .unwrap_or(1);
        let (base, unit_hint) = headers
            .get(fallback_idx)
            .map(|h| split_header_and_unit(h))
            .unwrap_or_else(|| ("value".to_string(), None));
        let norm = normalize_key(&base);
        let inferred = unit_hint.or_else(|| infer_unit_from_field_suffix(&base));
        metric_cols.push(CadCsvMetricCol {
            idx: fallback_idx,
            base,
            norm,
            unit_hint: inferred,
        });
    }

    let multi_col = metric_cols.len() > 1;
    let mut items = Vec::new();
    for (row_idx, row) in records[1..].iter().enumerate() {
        if row.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        let part_name = row
            .get(name_idx)
            .map(String::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if part_name.is_empty() {
            continue;
        }
        let explicit_symbol_col = symbol_col
            .and_then(|s| row.get(s))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let row_unit_col = unit_col
            .and_then(|u| row.get(u))
            .map(|s| s.trim())
            .filter(|s| !s.is_empty());

        for mc in &metric_cols {
            let raw_val = row.get(mc.idx).map(String::as_str).unwrap_or("").trim();
            if raw_val.is_empty() {
                continue;
            }
            let default_unit = row_unit_col.or(mc.unit_hint.as_deref());
            let (quantity, raw_unitless_value) =
                parse_cad_string_or_unitless(raw_val, default_unit, &mc.base)
                    .map_err(|e| format!("CAD CSV row {} ('{part_name}'): {e}", row_idx + 2))?;

            let (item_name, card_hint, symbol_hint) = if multi_col {
                (
                    format!("{part_name}.{}", mc.base),
                    Some(part_name.clone()),
                    Some(mc.base.clone()),
                )
            } else {
                let sym_hint = explicit_symbol_col.clone().or_else(|| {
                    if matches!(
                        mc.norm.as_str(),
                        "mass" | "weight" | "value" | "measured" | "cadmass" | "masskg" | "massg"
                    ) {
                        None
                    } else {
                        Some(mc.base.clone())
                    }
                });
                (part_name.clone(), None, sym_hint)
            };

            items.push(CadInputItem {
                name: item_name,
                card_hint,
                symbol_hint,
                quantity,
                raw_unitless_value,
            });
        }
    }

    if items.is_empty() {
        return Err("CAD CSV contained no valid entries.".to_string());
    }
    Ok(items)
}

fn parse_cad_string_or_unitless(
    raw: &str,
    default_unit: Option<&str>,
    field_name: &str,
) -> Result<(Quantity, Option<f64>), String> {
    let trimmed = raw.trim();
    if let Some(u) = default_unit {
        let q = parse_quantity_str(trimmed, Some(u))?;
        return Ok((q, None));
    }
    // Check if the string carries an inline unit vs being a bare number
    if let Some(bare) = parse_number(trimmed) {
        if field_indicates_mass(field_name) {
            return Ok((quantity_from_unit_expr(bare, "kg")?, None));
        }
        return Ok((Quantity::scalar(bare), Some(bare)));
    }
    let q = parse_quantity_str(trimmed, None)?;
    Ok((q, None))
}

fn parse_cad_number_with_unit_policy(
    n: f64,
    explicit_unit: Option<&str>,
    field_name: &str,
    symbol_hint: Option<&str>,
) -> Result<(Quantity, Option<f64>), String> {
    if !n.is_finite() {
        return Err("non-finite numeric value".to_string());
    }
    if let Some(u) = explicit_unit.filter(|s| !s.trim().is_empty()) {
        return Ok((quantity_from_unit_expr(n, u)?, None));
    }
    if let Some(u) = infer_unit_from_field_suffix(field_name) {
        return Ok((quantity_from_unit_expr(n, &u)?, None));
    }
    if field_indicates_mass(field_name)
        || symbol_hint.is_some_and(field_indicates_mass)
    {
        return Ok((quantity_from_unit_expr(n, "kg")?, None));
    }
    // Never blindly default non-mass numeric fields to "kg"!
    Ok((Quantity::scalar(n), Some(n)))
}

fn parse_cad_json(text: &str) -> Result<Vec<CadInputItem>, String> {
    let val: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("Invalid CAD JSON: {e}"))?;
    let mut items = Vec::new();

    match val {
        serde_json::Value::Array(arr) => {
            for (idx, elem) in arr.iter().enumerate() {
                items.extend(parse_cad_json_entry(elem, idx)?);
            }
        }
        serde_json::Value::Object(map) => {
            let explicit_unit = map
                .get("unit")
                .and_then(serde_json::Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            // Top-level scalar/string summary entries (e.g. `{ "total_mass": "6.8 kg", "parts": [...] }`)
            for (k, v) in &map {
                let norm = normalize_key(k);
                if matches!(norm.as_str(), "unit" | "units") {
                    continue;
                }
                if matches!(norm.as_str(), "parts" | "cards" | "items" | "entries") {
                    if let Some(arr) = v.as_array() {
                        for (idx, elem) in arr.iter().enumerate() {
                            items.extend(parse_cad_json_entry(elem, idx)?);
                        }
                    }
                    continue;
                }
                if let Some(s) = v.as_str() {
                    if let Ok((q, unitless)) = parse_cad_string_or_unitless(s, explicit_unit, k) {
                        items.push(CadInputItem {
                            name: k.clone(),
                            card_hint: None,
                            symbol_hint: Some(k.clone()),
                            quantity: q,
                            raw_unitless_value: unitless,
                        });
                    }
                } else if let Some(n) = v.as_f64() {
                    let (q, unitless) =
                        parse_cad_number_with_unit_policy(n, explicit_unit, k, Some(k))?;
                    items.push(CadInputItem {
                        name: k.clone(),
                        card_hint: None,
                        symbol_hint: Some(k.clone()),
                        quantity: q,
                        raw_unitless_value: unitless,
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

fn parse_cad_json_entry(elem: &serde_json::Value, idx: usize) -> Result<Vec<CadInputItem>, String> {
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

    // Collect metric fields (everything other than metadata keys)
    let metric_fields: Vec<(&String, &serde_json::Value)> = obj
        .iter()
        .filter(|(k, _)| {
            !matches!(
                k.as_str(),
                "card" | "part" | "name" | "component" | "symbol" | "unit"
            )
        })
        .collect();

    if metric_fields.is_empty() {
        return Err(format!(
            "CAD JSON entry '{name}' missing 'mass'/'value' or metric field."
        ));
    }

    let parse_field = |field_key: &str,
                       val: &serde_json::Value,
                       sym_h: Option<&str>|
     -> Result<(Quantity, Option<f64>), String> {
        match val {
            serde_json::Value::String(s) => {
                parse_cad_string_or_unitless(s, unit_field, field_key)
                    .map_err(|e| format!("CAD JSON entry '{name}.{field_key}': {e}"))
            }
            serde_json::Value::Number(n) => {
                let v = n.as_f64().ok_or_else(|| {
                    format!("CAD JSON entry '{name}.{field_key}': non-finite numeric value.")
                })?;
                parse_cad_number_with_unit_policy(v, unit_field, field_key, sym_h)
                    .map_err(|e| format!("CAD JSON entry '{name}.{field_key}': {e}"))
            }
            _ => Err(format!(
                "CAD JSON entry '{name}.{field_key}': value must be a string or number."
            )),
        }
    };

    if metric_fields.len() == 1 {
        let (field_key, value_field) = metric_fields[0];
        let eff_sym = symbol_hint.clone().or_else(|| {
            let norm = normalize_key(field_key);
            if matches!(norm.as_str(), "mass" | "weight" | "value" | "measured") {
                None
            } else {
                Some(field_key.clone())
            }
        });
        let (quantity, raw_unitless_value) =
            parse_field(field_key, value_field, eff_sym.as_deref())?;
        return Ok(vec![CadInputItem {
            name,
            card_hint: None,
            symbol_hint: eff_sym,
            quantity,
            raw_unitless_value,
        }]);
    }

    let mut out = Vec::with_capacity(metric_fields.len());
    for (field_key, value_field) in metric_fields {
        if !matches!(
            value_field,
            serde_json::Value::Number(_) | serde_json::Value::String(_)
        ) {
            continue;
        }
        let (quantity, raw_unitless_value) =
            parse_field(field_key, value_field, Some(field_key.as_str()))?;
        out.push(CadInputItem {
            name: format!("{name}.{field_key}"),
            card_hint: Some(name.clone()),
            symbol_hint: Some(field_key.clone()),
            quantity,
            raw_unitless_value,
        });
    }
    if out.is_empty() {
        return Err(format!(
            "CAD JSON entry '{name}' contained no valid numeric or quantity fields."
        ));
    }
    Ok(out)
}

fn resolve_cad_qty_against_target(
    item: &CadInputItem,
    target_unit: Option<&str>,
    target_dim: Dimension,
    target_abs: bool,
) -> Option<Quantity> {
    if let Some(raw_val) = item.raw_unitless_value {
        if let Some(u) = target_unit.filter(|s| !s.trim().is_empty() && s.trim() != "1") {
            if let Ok(q) = quantity_from_unit_expr(raw_val, u) {
                if q.dimension.same(target_dim) {
                    return Some(q);
                }
            }
        }
        if target_abs {
            return Some(Quantity::from_celsius(raw_val));
        }
        return Some(Quantity::new(raw_val, target_dim));
    }
    if item.quantity.dimension.same(target_dim) {
        Some(item.quantity)
    } else {
        None
    }
}

fn match_cad_item_to_model(
    doc: &Document,
    snap: &manifold_protocol::EvaluatedSnapshot,
    item: &CadInputItem,
) -> Option<(Quantity, String, Quantity)> {
    let lookup_name = item.card_hint.as_deref().unwrap_or(&item.name);
    let target_norm = normalize_key(lookup_name);

    // 1. Try matching a CompareMatrix system Rollup row (e.g. "Total mass" vs "total_mass")
    if item.card_hint.is_none() {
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
                    let row_abs = matches!(row.unit.trim(), "°C" | "degC" | "°F" | "degF");
                    if let Some(cad_q) = resolve_cad_qty_against_target(
                        item,
                        Some(row.unit.as_str()),
                        row_dim,
                        row_abs,
                    ) {
                        return Some((
                            Quantity::new(si_val, row_dim),
                            cell.formatted.clone(),
                            cad_q,
                        ));
                    }
                }
            }
        }
    }

    // 2. Try matching a Card by exact ID, exact name (case-insensitive), or normalized name
    let matched_card = doc
        .cards
        .get(lookup_name)
        .or_else(|| {
            doc.cards
                .values()
                .find(|c| c.name.eq_ignore_ascii_case(lookup_name))
        })
        .or_else(|| {
            doc.cards
                .values()
                .find(|c| normalize_key(&c.name) == target_norm || normalize_key(&c.id) == target_norm)
        });

    if let Some(card) = matched_card {
        if let Some(card_eval) = snap.cards.get(&card.id) {
            if let Some(found) = pick_card_symbol_for_cad_item(card, card_eval, item) {
                return Some(found);
            }
        }
    }

    // 2b. If no card matched and item has no card_hint, search all cards for a unique matching symbol name
    if item.card_hint.is_none() {
        let sym_target = item.symbol_hint.as_deref().unwrap_or(&item.name);
        let sym_norm = normalize_key(sym_target);
        let mut sym_matches = Vec::new();
        for (cid, card) in &doc.cards {
            if card.muted {
                continue;
            }
            let Some(ce) = snap.cards.get(cid) else { continue };
            for (sym_name, se) in &ce.symbols {
                if sym_name.eq_ignore_ascii_case(sym_target) || normalize_key(sym_name) == sym_norm {
                    if let Some((q, eval_unit)) = value_to_quantity_and_unit(&se.value) {
                        let pref_u = card
                            .model
                            .as_ref()
                            .and_then(|m| m.symbols.get(sym_name))
                            .and_then(|meta| meta.unit.as_deref())
                            .or(eval_unit);
                        if let Some(cad_q) =
                            resolve_cad_qty_against_target(item, pref_u, q.dimension, q.absolute)
                        {
                            sym_matches.push((q, se.formatted.clone(), cad_q));
                        }
                    }
                }
            }
        }
        if sym_matches.len() == 1 {
            return sym_matches.into_iter().next();
        }
    }

    // 3. Fallback: if target starts with "total" and there is a unique rollup with matching dimension
    if item.card_hint.is_none() && target_norm.starts_with("total") {
        let mut dim_matches = Vec::new();
        for row in &snap.compare_matrix.rows {
            if row.kind != CompareRowKind::Rollup {
                continue;
            }
            if let Some(cell) = row.cells.first() {
                if let Some(si_val) = cell.value {
                    let row_dim = unit_dimension(&row.unit);
                    let row_abs = matches!(row.unit.trim(), "°C" | "degC" | "°F" | "degF");
                    if let Some(cad_q) = resolve_cad_qty_against_target(
                        item,
                        Some(row.unit.as_str()),
                        row_dim,
                        row_abs,
                    ) {
                        dim_matches.push((
                            Quantity::new(si_val, row_dim),
                            cell.formatted.clone(),
                            cad_q,
                        ));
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
            return Some((total_q, display(total_q, None), item.quantity));
        }
    }

    None
}

fn pick_card_symbol_for_cad_item(
    card: &Card,
    card_eval: &manifold_protocol::CardEval,
    item: &CadInputItem,
) -> Option<(Quantity, String, Quantity)> {
    // Direct symbol hint match first (exact, case-insensitive, or normalized e.g. CG_X == cg_x)
    if let Some(hint) = item.symbol_hint.as_deref() {
        let hint_norm = normalize_key(hint);
        let matched = card_eval.symbols.get_key_value(hint).or_else(|| {
            card_eval
                .symbols
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(hint) || normalize_key(k) == hint_norm)
        });
        if let Some((sym_name, se)) = matched {
            if let Some((q, eval_unit)) = value_to_quantity_and_unit(&se.value) {
                let pref_u = card
                    .model
                    .as_ref()
                    .and_then(|m| m.symbols.get(sym_name))
                    .and_then(|meta| meta.unit.as_deref())
                    .or(eval_unit);
                if let Some(cad_q) =
                    resolve_cad_qty_against_target(item, pref_u, q.dimension, q.absolute)
                {
                    return Some((q, se.formatted.clone(), cad_q));
                }
            }
        }
        // If an explicit symbol hint was provided (e.g. CG_Z) and didn't match on this card,
        // don't fall back to an unrelated symbol on the card!
        if item.card_hint.is_some() {
            return None;
        }
    }

    // Prefer symbols on this card with matching dimension & explicit rollup metadata
    let mut fallback: Option<(Quantity, String, Quantity)> = None;
    for (sym_name, se) in &card_eval.symbols {
        let Some((q, eval_unit)) = value_to_quantity_and_unit(&se.value) else {
            continue;
        };
        let pref_u = card
            .model
            .as_ref()
            .and_then(|m| m.symbols.get(sym_name))
            .and_then(|meta| meta.unit.as_deref())
            .or(eval_unit);
        let Some(cad_q) =
            resolve_cad_qty_against_target(item, pref_u, q.dimension, q.absolute)
        else {
            continue;
        };
        let has_rollup = card
            .model
            .as_ref()
            .and_then(|m| m.symbols.get(sym_name))
            .and_then(|meta| meta.rollup)
            .is_some();
        if has_rollup {
            return Some((q, se.formatted.clone(), cad_q));
        }
        if fallback.is_none() {
            fallback = Some((q, se.formatted.clone(), cad_q));
        }
    }

    fallback
}

fn value_to_quantity_and_unit(val: &Value) -> Option<(Quantity, Option<&str>)> {
    match val {
        Value::Scalar {
            value,
            unit,
            absolute,
        } => Some((
            Quantity {
                value: *value,
                dimension: unit_dimension(unit),
                absolute: *absolute,
            },
            Some(unit.as_str()),
        )),
        Value::Ensemble {
            nominal,
            unit,
            absolute,
            ..
        } => Some((
            Quantity {
                value: *nominal,
                dimension: unit_dimension(unit),
                absolute: *absolute,
            },
            Some(unit.as_str()),
        )),
        _ => None,
    }
}

fn value_to_quantity(val: &Value) -> Option<Quantity> {
    value_to_quantity_and_unit(val).map(|(q, _)| q)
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

fn detect_csv_delimiter(text: &str) -> char {
    let first_line = text
        .lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or("");
    let mut in_quotes = false;
    let mut commas = 0usize;
    let mut semis = 0usize;
    let mut tabs = 0usize;
    for ch in first_line.chars() {
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if !in_quotes {
            match ch {
                ',' => commas += 1,
                ';' => semis += 1,
                '\t' => tabs += 1,
                _ => {}
            }
        }
    }
    if tabs > 0 && tabs >= commas && tabs >= semis {
        '\t'
    } else if semis > 0 && semis >= commas {
        ';'
    } else {
        ','
    }
}

fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let delim = detect_csv_delimiter(text);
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
        } else if ch == '"' && field.is_empty() {
            in_quotes = true;
        } else if ch == delim {
            row.push(std::mem::take(&mut field));
        } else if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else if ch == '\n' {
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            field.push(ch);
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

/// Normalize US (`1,234.56`) and unambiguous European (`1.234,56`, `1,25`, `0,125`) decimal strings.
fn normalize_number_str(raw: &str) -> String {
    let trimmed = raw.trim();
    // Split optional scientific notation exponent so we only normalize mantissa
    let (mantissa, exponent) = match trimmed.find(['e', 'E']) {
        Some(pos) => (&trimmed[..pos], &trimmed[pos..]),
        None => (trimmed, ""),
    };

    let has_comma = mantissa.contains(',');
    let has_dot = mantissa.contains('.');

    let norm_mantissa = match (has_comma, has_dot) {
        (false, _) => mantissa.to_string(),
        (true, true) => {
            let last_comma = mantissa.rfind(',').unwrap();
            let last_dot = mantissa.rfind('.').unwrap();
            if last_comma > last_dot {
                // European: 1.234,56
                mantissa.replace('.', "").replace(',', ".")
            } else {
                // US: 1,234.56
                mantissa.replace(',', "")
            }
        }
        (true, false) => {
            if mantissa.matches(',').count() > 1 {
                // Multiple commas -> thousands separators (e.g. 1,234,567)
                mantissa.replace(',', "")
            } else {
                let (int_raw, frac_part) = mantissa.split_once(',').unwrap();
                let int_digits = int_raw.trim_start_matches(['+', '-']);
                // Unambiguous European decimal comma when:
                // - fractional part length != 3 (e.g. 1,25 or 0,5 or 3,1415), OR
                // - integer part is "0" / empty (e.g. 0,125), OR
                // - integer part has > 3 digits (e.g. 1234,500)
                let is_euro_decimal = !frac_part.is_empty()
                    && frac_part.chars().all(|c| c.is_ascii_digit())
                    && (frac_part.len() != 3 || int_digits.is_empty() || int_digits == "0" || int_digits.len() > 3);
                if is_euro_decimal {
                    mantissa.replace(',', ".")
                } else {
                    mantissa.replace(',', "")
                }
            }
        }
    };

    format!("{norm_mantissa}{exponent}")
}

fn parse_number(raw: &str) -> Option<f64> {
    let cleaned = normalize_number_str(raw);
    cleaned.parse::<f64>().ok().filter(|v| v.is_finite())
}

fn parse_currency_or_number(raw: &str) -> Option<f64> {
    let mut s = raw.trim();
    s = s.trim_start_matches(['$', '€', '£', '¥']).trim();
    for suffix in ["USD", "usd", "EUR", "eur", "GBP", "gbp", "€", "$", "£"] {
        if let Some(stripped) = s.strip_suffix(suffix) {
            s = stripped.trim();
        }
    }
    parse_number(s)
}

fn parse_quantity_str(raw: &str, default_unit: Option<&str>) -> Result<Quantity, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("empty quantity".to_string());
    }

    // Split leading numeric literal (optional sign, digits, decimal/thousands separators, exponent) from trailing unit
    let bytes = trimmed.as_bytes();
    let mut i = 0;
    if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
        i += 1;
    }
    let mut saw_digit = false;
    while i < bytes.len() {
        if bytes[i].is_ascii_digit() {
            saw_digit = true;
            i += 1;
        } else if (bytes[i] == b'.' || bytes[i] == b',')
            && i + 1 < bytes.len()
            && bytes[i + 1].is_ascii_digit()
        {
            i += 1;
        } else {
            break;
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

    let num_str = normalize_number_str(&trimmed[..i]);
    let num: f64 = num_str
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

    #[test]
    fn bom_import_handles_semicolon_tsv_euro_decimals_extended_cost_power_and_current() {
        // Semicolon-delimited European BOM with Ext_Cost (must NOT be multiplied by qty again!),
        // Power (mW), Current (mA), and European decimal commas
        let mut eng = GraphEngine::new("bom-euro-test");
        let semi_csv = concat!(
            "Reference;Qty;Ext_Cost;Mass (g);Power (mW);Current (mA)\n",
            "\"R1, R2\";4;\"€2,40\";\"0,5\";250;10\n",
            "U1;1;\"€12,50\";\"4,25\";\"1,5 W\";500\n"
        );
        let report = import_bom_csv(&mut eng, semi_csv, "Euro Board").unwrap();
        assert_eq!(report.rows, 2);
        assert!((report.total_qty - 5.0).abs() < 1e-9);
        // Ext_Cost already includes qty: 2.40 + 12.50 = 14.90 (NOT 4*2.40 + 12.50 = 22.10!)
        assert!((report.total_cost.unwrap() - 14.90).abs() < 1e-9, "got {:?}", report.total_cost);
        // Mass: 4 * 0.5 g + 1 * 4.25 g = 6.25 g = 0.00625 kg
        assert!((report.total_mass_kg.unwrap() - 0.00625).abs() < 1e-9);
        // Power: 4 * 250 mW + 1 * 1.5 W = 1.0 + 1.5 = 2.5 W
        assert!((report.total_power_w.unwrap() - 2.5).abs() < 1e-9);
        // Current: 4 * 10 mA + 1 * 500 mA = 540 mA = 0.54 A
        assert!((report.total_current_a.unwrap() - 0.54).abs() < 1e-9);

        // TSV BOM with Subtotal column (also extended cost)
        let tsv = "Part\tQuantity\tSubtotal\tPower_W\nLED1\t3\t6.00\t0.5\nMCU\t1\t9.50\t1.2\n";
        let report_tsv = import_bom_csv(&mut eng, tsv, "TSV Board").unwrap();
        assert!((report_tsv.total_cost.unwrap() - 15.50).abs() < 1e-9);
        assert!((report_tsv.total_power_w.unwrap() - 2.7).abs() < 1e-9);
    }

    #[test]
    fn cad_import_respects_non_mass_units_multi_col_csv_and_drift_threshold() {
        let mut eng = GraphEngine::new("cad-multi-test");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: None,
            commands: vec![Command::AddCard {
                alias: None,
                card: make_equation_card(
                    "c-batt",
                    "Battery Pack",
                    0.0,
                    0.0,
                    vec![
                        "mass = 4.0 kg",
                        "cg_x = 0.10 m",
                        "cg_y = 0.05 m",
                        "cg_z = 0.20 m",
                    ],
                    BTreeMap::new(),
                ),
            }],
        })
        .unwrap();

        // 1. CAD JSON numeric field without explicit unit on non-mass symbol must NOT default to "kg"!
        let json_unitless = r#"[
            { "card": "Battery Pack", "symbol": "cg_x", "value": 0.11 },
            { "card": "Ghost", "symbol": "ratio", "value": 2.5 }
        ]"#;
        let rep_json = import_cad_summary(&eng, json_unitless, CadFormat::Json).unwrap();
        assert_eq!(rep_json.entries.len(), 2);
        assert!(rep_json.entries[0].matched, "cg_x should match meters, not kg: {rep_json:?}");
        assert!((rep_json.entries[0].delta_pct.unwrap() - 10.0).abs() < 1e-6);
        assert!(!rep_json.entries[0].cad_formatted.contains("kg"));
        assert!(!rep_json.entries[1].matched);
        assert!(!rep_json.entries[1].cad_formatted.contains("kg"));

        // 2. Multi-column CAD CSV (Mass + CG_X + CG_Y + CG_Z on same row)
        let multi_csv = concat!(
            "Part,Material,Mass (kg),CG_X (mm),CG_Y (mm),CG_Z (mm)\n",
            "Battery Pack,Al 6061,4.2,100,55,200\n"
        );
        let rep_csv = import_cad_summary(&eng, multi_csv, CadFormat::Csv).unwrap();
        assert_eq!(rep_csv.entries.len(), 4, "expected 4 metric entries: {rep_csv:?}");
        assert!(rep_csv.entries.iter().all(|e| e.matched));
        // Mass: 4.2 vs 4.0 = +5%, CG_X: 100mm vs 0.10m = 0%, CG_Y: 55mm vs 0.05m = +10%, CG_Z: 200mm vs 0.20m = 0%
        assert!((rep_csv.max_drift_pct - 10.0).abs() < 1e-6);
        assert!(cad_drift_exceeds_threshold(&rep_csv, 5.0));
        assert!(!cad_drift_exceeds_threshold(&rep_csv, 10.5));
    }
}
