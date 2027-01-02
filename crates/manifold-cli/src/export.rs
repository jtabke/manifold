//! Workspace export to Markdown design review reports (`--format md`),
//! spreadsheet-ready CSV tables (`--format csv`), Git-diffable canonical JSON (`--format json`),
//! and 100% offline self-contained interactive HTML reports (`--format html`).
//! Zero domain hardcoding: all budgets, rollups, gates, and symbols are derived
//! dynamically from `Document`, `SymbolMeta`, and `EvaluatedSnapshot`.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use clap::ValueEnum;
use manifold_eval::{audit_constraints_with_plugins, evaluate_document_with_plugins, PluginResultStore};
use manifold_graph::write_canonical_json;
use manifold_protocol::{
    AssetHash, CardStatus, CaseKind, CaseStatus, CompareRowKind, Document, EvaluatedSnapshot,
    ConstraintAuditResult, GateTier, GroundingStatus, LinkKind, MultiplicityScale, RollupKind,
    SymbolLock, TabFidelity, Value, VisualLayer,
};
use manifold_units::{display, parse_unit_expression, Dimension, Quantity};
use serde::Serialize;

use crate::plugin_host::{encode_base64, validate_plugin_artifact};

#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
pub enum ExportFormat {
    Md,
    Csv,
    Json,
    Html,
}

/// Evaluate `doc` (optionally for a single `--case`) and render in the requested format.
#[cfg(test)]
pub fn export_workspace(
    doc: &Document,
    format: ExportFormat,
    case_id: Option<&str>,
) -> Result<String, String> {
    export_workspace_with_assets(doc, &BTreeMap::new(), format, case_id)
}

/// Evaluate `doc` with its content-addressed `assets` and render in the requested format.
#[allow(dead_code)]
pub fn export_workspace_with_assets(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
    format: ExportFormat,
    case_id: Option<&str>,
) -> Result<String, String> {
    export_workspace_with_plugins(
        doc,
        assets,
        &PluginResultStore::default(),
        format,
        case_id,
    )
}

/// Evaluate `doc` with its content-addressed `assets` and pre-evaluated `plugins`, then render
/// in the requested format.
pub fn export_workspace_with_plugins(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
    plugins: &PluginResultStore,
    format: ExportFormat,
    case_id: Option<&str>,
) -> Result<String, String> {
    let case_slice: Option<Vec<String>> = match case_id {
        Some(cid) => {
            if !doc.cases.iter().any(|c| c.id == cid) {
                let available: Vec<&str> = doc.cases.iter().map(|c| c.id.as_str()).collect();
                return Err(format!(
                    "Case '{cid}' not found in workspace '{}'. Available cases: {available:?}",
                    doc.id
                ));
            }
            Some(vec![cid.to_string()])
        }
        None => None,
    };

    if format == ExportFormat::Json {
        return write_canonical_json(doc, assets).map_err(|e| e.to_string());
    }

    let snap = evaluate_document_with_plugins(doc, case_slice.as_deref(), plugins);
    Ok(match format {
        ExportFormat::Md => render_markdown(doc, &snap),
        ExportFormat::Csv => render_csv(doc, &snap),
        ExportFormat::Html => render_html(doc, assets, plugins, &snap, case_id),
        ExportFormat::Json => unreachable!(),
    })
}

fn render_markdown(doc: &Document, snap: &EvaluatedSnapshot) -> String {
    let mut out = String::new();

    let _ = writeln!(out, "# Manifold Design Review Report: {}", doc.id);
    let _ = writeln!(out);

    let total_cards = doc.cards.len();
    let muted_cards = doc.cards.values().filter(|c| c.muted).count();
    let active_cards = total_cards.saturating_sub(muted_cards);
    let active_cases_str = if snap.active_cases.is_empty() {
        "none".to_string()
    } else {
        snap.active_cases.join(", ")
    };
    let pass_pct = if snap.total_gates == 0 {
        100.0
    } else {
        (snap.passing_gates as f64 / snap.total_gates as f64) * 100.0
    };

    let _ = writeln!(out, "## Workspace Summary");
    let _ = writeln!(out);
    let _ = writeln!(out, "| Property | Value |");
    let _ = writeln!(out, "| --- | --- |");
    let _ = writeln!(out, "| Document ID | `{}` |", md_escape(&doc.id));
    let _ = writeln!(out, "| Revision | `{}` |", doc.revision);
    let _ = writeln!(out, "| Active Cases | `{}` |", md_escape(&active_cases_str));
    let _ = writeln!(
        out,
        "| Cards | {} total ({} active, {} muted) |",
        total_cards, active_cards, muted_cards
    );
    let _ = writeln!(out, "| Links | {} |", doc.links.len());
    let _ = writeln!(
        out,
        "| Gates | {}/{} passing ({:.1}%) |",
        snap.passing_gates, snap.total_gates, pass_pct
    );
    if !snap.stale_links.is_empty() {
        let _ = writeln!(out, "| Stale Provenance Links | {} |", snap.stale_links.len());
    }
    let _ = writeln!(out);

    if !snap.case_errors.is_empty() {
        let _ = writeln!(out, "### Case Errors");
        let _ = writeln!(out);
        for (cid, err) in &snap.case_errors {
            let _ = writeln!(out, "- `{}`: {}", md_escape(cid), md_escape(err));
        }
        let _ = writeln!(out);
    }

    if !snap.stale_links.is_empty() {
        let _ = writeln!(out, "### Stale Provenance Links");
        let _ = writeln!(out);
        for sl in &snap.stale_links {
            let src_name = doc
                .cards
                .get(&sl.source_card_id)
                .map(|c| c.name.as_str())
                .unwrap_or(sl.source_card_id.as_str());
            let _ = writeln!(
                out,
                "- Link `{}`: source **{}** (`{}`) pinned at rev `{}` (current rev `{}`)",
                md_escape(&sl.link_id),
                md_escape(src_name),
                md_escape(&sl.source_card_id),
                sl.pinned_revision,
                sl.current_revision
            );
        }
        let _ = writeln!(out);
    }

    // Cases section
    let _ = writeln!(out, "## Cases");
    let _ = writeln!(out);
    if doc.cases.is_empty() {
        let _ = writeln!(out, "_No cases defined._");
    } else {
        let _ = writeln!(
            out,
            "| ID | Name | Status | Kind | Active | Overrides | Muted Cards |"
        );
        let _ = writeln!(out, "| --- | --- | --- | --- | --- | ---: | ---: |");
        for c in &doc.cases {
            let is_active = snap.active_cases.iter().any(|id| id == &c.id);
            let kind_str = match &c.kind {
                CaseKind::Overlay => "overlay".to_string(),
                CaseKind::Sequence { steps } => format!("sequence ({} steps)", steps.len()),
            };
            let _ = writeln!(
                out,
                "| `{}` | {} | {} | {} | {} | {} | {} |",
                md_escape(&c.id),
                md_escape(&c.name),
                case_status_str(c.status),
                kind_str,
                if is_active { "yes" } else { "no" },
                c.overrides.len(),
                c.muted_cards.len()
            );
        }
    }
    let _ = writeln!(out);

    // Rolled-Up Budgets / Compare Matrix
    let _ = writeln!(out, "## Rolled-Up Budgets");
    let _ = writeln!(out);
    if snap.compare_matrix.columns.is_empty() || snap.compare_matrix.rows.is_empty() {
        let _ = writeln!(out, "_No rolled-up budgets or comparison outputs available._");
    } else {
        let _ = write!(out, "| Metric | Kind | Unit |");
        for col in &snap.compare_matrix.columns {
            let _ = write!(
                out,
                " {} ({}/{}) |",
                md_escape(&col.name),
                col.passing_gates,
                col.total_gates
            );
        }
        let _ = writeln!(out);
        let _ = write!(out, "| --- | --- | --- |");
        for _ in &snap.compare_matrix.columns {
            let _ = write!(out, " ---: |");
        }
        let _ = writeln!(out);

        for row in &snap.compare_matrix.rows {
            let kind_label = match row.kind {
                CompareRowKind::Rollup => "rollup",
                CompareRowKind::Output => "output",
            };
            let _ = write!(
                out,
                "| {} | {} | {} |",
                md_escape(&row.label),
                kind_label,
                if row.unit.is_empty() {
                    "—"
                } else {
                    row.unit.as_str()
                }
            );
            for cell in &row.cells {
                let delta = cell
                    .delta_pct
                    .filter(|d| d.abs() >= 0.05)
                    .map(|d| format!(" ({d:+.1}%)"))
                    .unwrap_or_default();
                let _ = write!(out, " {}{} |", md_escape(&cell.formatted), delta);
            }
            let _ = writeln!(out);
        }
    }
    let _ = writeln!(out);

    // Gates & Margins
    let _ = writeln!(out, "## Gates & Margins");
    let _ = writeln!(out);
    let mut has_gates = false;
    for card in doc.cards.values() {
        if let Some(ce) = snap.cards.get(&card.id) {
            if !ce.gates.is_empty() {
                has_gates = true;
                break;
            }
        }
    }
    if !has_gates {
        let _ = writeln!(out, "_No gates defined._");
    } else {
        let _ = writeln!(
            out,
            "| Card | ID | Gate | Status | Actual | Bound | Margin | Fail Prob |"
        );
        let _ = writeln!(out, "| --- | --- | --- | --- | ---: | ---: | ---: | ---: |");
        for (cid, card) in &doc.cards {
            let Some(ce) = snap.cards.get(cid) else {
                continue;
            };
            for g in &ce.gates {
                let status = if g.pass { "PASS" } else { "FAIL" };
                let margin = g
                    .margin_pct
                    .map(|m| format!("{m:+.1}%"))
                    .unwrap_or_else(|| "—".to_string());
                let fail_prob = if g.fail_prob > 0.0 {
                    format!("{:.1}%", g.fail_prob * 100.0)
                } else {
                    "0.0%".to_string()
                };
                let _ = writeln!(
                    out,
                    "| {} | `{}` | `{}` | **{}** | {} | {} | {} | {} |",
                    md_escape(&card.name),
                    md_escape(cid),
                    md_escape(&g.raw),
                    status,
                    md_escape(&g.actual_formatted),
                    md_escape(&g.bound_formatted),
                    margin,
                    fail_prob
                );
            }
        }
    }
    let _ = writeln!(out);

    // Per-Card Equations & Evaluated Results
    let _ = writeln!(out, "## Cards");
    let _ = writeln!(out);
    if doc.cards.is_empty() {
        let _ = writeln!(out, "_No cards in workspace._");
    } else {
        for (cid, card) in &doc.cards {
            let ce = snap.cards.get(cid);
            let _ = writeln!(out, "### {} (`{}`)", md_escape(&card.name), md_escape(cid));
            let _ = writeln!(out);

            let mut meta_parts = Vec::new();
            if let Some(ev) = ce {
                meta_parts.push(format!("Status: `{}`", card_status_str(&ev.status)));
            }
            if !card.tags.is_empty() {
                meta_parts.push(format!("Tags: `{}`", card.tags.join(", ")));
            }
            if card.muted {
                meta_parts.push("Muted: `true`".to_string());
            }
            if (card.count - 1.0).abs() > f64::EPSILON || card.active_count.is_some() {
                let ac = card.active_count.unwrap_or(card.count);
                meta_parts.push(format!("Count: `{}` (active: `{}`)", card.count, ac));
            }
            if let Some(model) = &card.model {
                let active_tab_id = ce
                    .and_then(|e| e.active_tab.as_deref())
                    .unwrap_or(model.active_tab.as_str());
                if let Some(tab) = model.tabs.iter().find(|t| t.id == active_tab_id) {
                    let fidelity = match &tab.fidelity {
                        TabFidelity::Equations => "equations".to_string(),
                        TabFidelity::Plugin { plugin_id } => format!("plugin:{plugin_id}"),
                        TabFidelity::Linked { card_id } => format!("linked:{card_id}"),
                    };
                    meta_parts.push(format!(
                        "Tab: `{}` ({})",
                        md_escape(&tab.name),
                        md_escape(&fidelity)
                    ));
                }
            }
            if !meta_parts.is_empty() {
                let _ = writeln!(out, "{}", meta_parts.join(" · "));
                let _ = writeln!(out);
            }

            if let Some(model) = &card.model {
                let active_tab_id = ce
                    .and_then(|e| e.active_tab.as_deref())
                    .unwrap_or(model.active_tab.as_str());
                if let Some(tab) = model.tabs.iter().find(|t| t.id == active_tab_id) {
                    if let Some(note) = tab.note.as_deref().filter(|n| !n.trim().is_empty()) {
                        let _ = writeln!(out, "> {}", note.trim().replace('\n', "\n> "));
                        let _ = writeln!(out);
                    }
                    if !tab.lines.is_empty() {
                        let _ = writeln!(out, "```text");
                        for line in &tab.lines {
                            let _ = writeln!(out, "{line}");
                        }
                        let _ = writeln!(out, "```");
                        let _ = writeln!(out);
                    }
                }
            }

            if let Some(ev) = ce {
                if !ev.symbols.is_empty() {
                    let _ = writeln!(
                        out,
                        "| Symbol | Value | Rollup | Bus Op | Scale By | Lock |"
                    );
                    let _ = writeln!(out, "| --- | ---: | --- | --- | --- | --- |");
                    for (sym, sym_ev) in &ev.symbols {
                        let sym_meta = card.model.as_ref().and_then(|m| m.symbols.get(sym));
                        let rollup = sym_meta
                            .and_then(|m| m.rollup)
                            .map(rollup_str)
                            .unwrap_or("—");
                        let bus_op = sym_meta
                            .and_then(|m| m.bus_op)
                            .map(rollup_str)
                            .unwrap_or("—");
                        let scale_by = sym_meta
                            .map(|m| scale_str(m.scale_by))
                            .unwrap_or("none");
                        let lock = sym_meta.map(|m| lock_str(m.lock)).unwrap_or("tunable");
                        let _ = writeln!(
                            out,
                            "| `{}` | {} | {} | {} | {} | {} |",
                            md_escape(sym),
                            md_escape(&sym_ev.formatted),
                            rollup,
                            bus_op,
                            scale_by,
                            lock
                        );
                    }
                    let _ = writeln!(out);
                }

                if !ev.errors.is_empty() {
                    let _ = writeln!(out, "**Errors:**");
                    for (line_idx, msg) in &ev.errors {
                        let _ = writeln!(out, "- Line {}: {}", line_idx + 1, md_escape(msg));
                    }
                    let _ = writeln!(out);
                }
            }
        }
    }

    out
}

fn csv_numeric_value(raw: f64, absolute: bool) -> f64 {
    if absolute {
        let c = raw - 273.15;
        if c.abs() <= 1e-12 {
            0.0
        } else if (c - c.round()).abs() <= 1e-11 {
            c.round()
        } else {
            c
        }
    } else {
        raw
    }
}

fn render_csv(doc: &Document, snap: &EvaluatedSnapshot) -> String {
    let mut out = String::new();
    let _ = writeln!(
        out,
        "card_id,card_name,tags,muted,entry_type,symbol,value,unit,formatted,pass,margin_pct,rollup,lock"
    );

    for (cid, card) in &doc.cards {
        let tags = card.tags.join(";");
        let muted = if card.muted { "true" } else { "false" };
        let Some(ce) = snap.cards.get(cid) else {
            continue;
        };

        for (sym, sym_ev) in &ce.symbols {
            let (raw_val, unit) = match &sym_ev.value {
                Value::Scalar {
                    value,
                    unit,
                    absolute,
                } => (format!("{}", csv_numeric_value(*value, *absolute)), unit.as_str()),
                Value::Ensemble {
                    nominal,
                    unit,
                    absolute,
                    ..
                } => (
                    format!("{}", csv_numeric_value(*nominal, *absolute)),
                    unit.as_str(),
                ),
                Value::AxisSeries { values, unit, .. } => {
                    (format!("{} pts", values.len()), unit.as_str())
                }
                Value::TableRef { .. } => (String::new(), ""),
            };
            let sym_meta = card.model.as_ref().and_then(|m| m.symbols.get(sym));
            let rollup = sym_meta
                .and_then(|m| m.rollup)
                .map(rollup_str)
                .unwrap_or("");
            let lock = sym_meta.map(|m| lock_str(m.lock)).unwrap_or("tunable");

            let _ = writeln!(
                out,
                "{},{},{},{},symbol,{},{},{},{},,,{},{}",
                csv_escape(cid),
                csv_escape(&card.name),
                csv_escape(&tags),
                muted,
                csv_escape(sym),
                csv_escape(&raw_val),
                csv_escape(unit),
                csv_escape(&sym_ev.formatted),
                rollup,
                lock
            );
        }

        for g in &ce.gates {
            let pass_str = if g.pass { "true" } else { "false" };
            let margin_str = g
                .margin_pct
                .map(|m| format!("{m:.2}"))
                .unwrap_or_default();
            let formatted = format!("{} (bound {})", g.actual_formatted, g.bound_formatted);
            let _ = writeln!(
                out,
                "{},{},{},{},gate,{},,,{},{},{},,",
                csv_escape(cid),
                csv_escape(&card.name),
                csv_escape(&tags),
                muted,
                csv_escape(&g.raw),
                csv_escape(&formatted),
                pass_str,
                margin_str
            );
        }
    }

    out
}

pub(crate) fn md_escape(s: &str) -> String {
    s.replace('|', "\\|").replace('\n', " ")
}

fn csv_escape(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

pub(crate) fn case_status_str(status: CaseStatus) -> &'static str {
    match status {
        CaseStatus::Draft => "draft",
        CaseStatus::Proposed => "proposed",
        CaseStatus::Adopted => "adopted",
        CaseStatus::Archived => "archived",
    }
}

fn card_status_str(status: &CardStatus) -> String {
    match status {
        CardStatus::Ready => "ready".to_string(),
        CardStatus::Muted => "muted".to_string(),
        CardStatus::PendingPlugin { plugin_id, .. } => format!("pendingPlugin({plugin_id})"),
        CardStatus::Stale => "stale".to_string(),
        CardStatus::Error { message } => format!("error: {message}"),
    }
}

fn rollup_str(r: RollupKind) -> &'static str {
    match r {
        RollupKind::Sum => "sum",
        RollupKind::Max => "max",
        RollupKind::Min => "min",
    }
}

fn lock_str(l: SymbolLock) -> &'static str {
    match l {
        SymbolLock::Tunable => "tunable",
        SymbolLock::Sacred => "sacred",
    }
}

fn scale_str(s: MultiplicityScale) -> &'static str {
    match s {
        MultiplicityScale::None => "none",
        MultiplicityScale::InstalledCount => "installedCount",
        MultiplicityScale::ActiveCount => "activeCount",
    }
}

pub(crate) fn html_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Escape JSON for safe embedding inside `<script type="application/json">...</script>`.
fn json_for_script_tag<T: Serialize>(value: &T) -> String {
    let raw = serde_json::to_string(value).unwrap_or_else(|_| "{}".to_string());
    raw.replace('&', "\\u0026")
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HtmlReportData {
    initial_case_id: String,
    cases: Vec<HtmlCasePayload>,
    cards_meta: Vec<HtmlCardMeta>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HtmlCardMeta {
    id: String,
    dom_id: String,
    name: String,
    tags: Vec<String>,
    muted: bool,
    count: f64,
    active_count: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HtmlStaleLink {
    link_id: String,
    source_card_id: String,
    source_card_name: String,
    pinned_revision: u64,
    current_revision: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HtmlMediaItem {
    name: String,
    data_uri: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HtmlCasePayload {
    id: String,
    name: String,
    status: String,
    kind: String,
    active_cases: Vec<String>,
    passing_gates: u32,
    total_gates: u32,
    gate_label: String,
    gate_state: &'static str,
    audit_html: String,
    stale_links: Vec<HtmlStaleLink>,
    case_errors: Vec<(String, String)>,
    cards: BTreeMap<String, HtmlCardState>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HtmlCardState {
    status: String,
    tab_name: String,
    fidelity: String,
    note: Option<String>,
    lines: Vec<String>,
    symbols: Vec<HtmlSymbolRow>,
    gates: Vec<HtmlGateRow>,
    errors: Vec<(usize, String)>,
    media: Vec<HtmlMediaItem>,
    gate_state: &'static str,
    gate_style: &'static str,
    gate_label: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HtmlSymbolRow {
    symbol: String,
    formatted: String,
    ensemble_bounds: Option<String>,
    rollup: String,
    bus_op: String,
    scale_by: String,
    lock: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HtmlGateRow {
    raw: String,
    label: String,
    state: &'static str,
    actual: String,
    bound: String,
    margin: String,
    fail_prob: String,
}

fn format_ensemble_bounds(val: &Value) -> Option<String> {
    let Value::Ensemble {
        unit,
        absolute,
        std_dev,
        p05,
        p95,
        ..
    } = val
    else {
        return None;
    };
    if std_dev.is_none() && p05.is_none() && p95.is_none() {
        return None;
    }
    let dim = {
        let trimmed = unit.trim();
        if *absolute || matches!(trimmed, "°C" | "degC" | "°F" | "degF") {
            Dimension::TEMPERATURE
        } else if trimmed.is_empty() || trimmed == "1" {
            Dimension::SCALAR
        } else {
            parse_unit_expression(trimmed)
                .map(|q| q.dimension)
                .unwrap_or(Dimension::SCALAR)
        }
    };

    let mut parts = Vec::new();
    if let Some(sd) = std_dev.filter(|v| v.is_finite()) {
        let sigma3 = Quantity {
            value: 3.0 * sd,
            dimension: dim,
            absolute: false,
        };
        parts.push(format!("3σ ±{}", display(sigma3, None)));
    }
    if let (Some(lo), Some(hi)) = (
        p05.filter(|v| v.is_finite()),
        p95.filter(|v| v.is_finite()),
    ) {
        let q_lo = Quantity {
            value: lo,
            dimension: dim,
            absolute: *absolute,
        };
        let q_hi = Quantity {
            value: hi,
            dimension: dim,
            absolute: *absolute,
        };
        parts.push(format!("P05 {} / P95 {}", display(q_lo, None), display(q_hi, None)));
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" · "))
    }
}

fn collect_card_media_items(
    doc: &Document,
    card: &manifold_protocol::Card,
    ce: Option<&manifold_protocol::CardEval>,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
    plugins: &PluginResultStore,
) -> Vec<HtmlMediaItem> {
    let mut items = Vec::new();

    if let Some(VisualLayer::Media { asset, mime, .. }) = &card.visual {
        let is_safe_raster = matches!(
            mime.as_str(),
            "image/png" | "image/jpeg" | "image/webp" | "image/gif"
        );
        let is_svg = mime == "image/svg+xml";
        if (is_safe_raster || is_svg) && assets.contains_key(asset) {
            if let Some(raw_bytes) = assets.get(asset) {
                let b64 = encode_base64(raw_bytes);
                let safe = if is_svg {
                    validate_plugin_artifact(asset, mime, &b64).is_ok()
                } else {
                    true
                };
                if safe {
                    let label = doc
                        .assets
                        .get(asset)
                        .and_then(|m| m.filename.clone())
                        .unwrap_or_else(|| format!("{} media", card.name));
                    items.push(HtmlMediaItem {
                        name: label,
                        data_uri: format!("data:{mime};base64,{b64}"),
                    });
                }
            }
        }
    }

    if let Some(ev) = ce {
        for art_ref in &ev.artifacts {
            let Some(resp) = plugins.get(&art_ref.input_hash) else {
                continue;
            };
            let Some(art) = resp.artifacts.get(art_ref.index as usize) else {
                continue;
            };
            if art.data_base64.is_empty()
                || !matches!(art.mime.as_str(), "image/png" | "image/svg+xml")
            {
                continue;
            }
            if validate_plugin_artifact(&art.name, &art.mime, &art.data_base64).is_ok() {
                let clean_b64: String = art
                    .data_base64
                    .chars()
                    .filter(|c| !c.is_ascii_whitespace())
                    .collect();
                items.push(HtmlMediaItem {
                    name: art.name.clone(),
                    data_uri: format!("data:{};base64,{clean_b64}", art.mime),
                });
            }
        }
    }

    items
}

fn gate_verdict(passing: u32, total: u32, guesses: u32, muted: u32) -> (&'static str, String) {
    let (state, label) = if passing < total {
        ("fail", "FAIL")
    } else if total == 0 {
        (
            if muted > 0 { "warn" } else { "neutral" },
            "No enforced gates",
        )
    } else if guesses > 0 || muted > 0 {
        ("warn", "PASS")
    } else {
        ("pass", "PASS (verified)")
    };
    let mut verdict = label.to_string();
    if guesses > 0 {
        let noun = if guesses == 1 { "guess" } else { "guesses" };
        let _ = write!(verdict, " · {guesses} {noun}");
    }
    if muted > 0 {
        let _ = write!(verdict, " · {muted} muted");
    }
    if total > 0 {
        let _ = write!(verdict, " · {passing}/{total}");
    }
    (state, verdict)
}

fn render_audit(audit: &ConstraintAuditResult) -> String {
    let c = &audit.coverage;
    let mut out = format!(
        "{} of {} cases active · {}/{} enforced gates passing · {} advisory · {} ungrounded hard gates · {} muted · {} stale provenance links · {} pending plugins",
        c.active_cases, c.total_cases, c.passing_enforced_gates, c.enforced_gates,
        c.advisory_gates, c.ungrounded_hard_gates, c.muted_gates, c.stale_provenance_links,
        c.pending_plugins
    );
    if !audit.recommended_questions.is_empty() {
        out.push_str("<h3>Recommended questions</h3><ul>");
        for question in audit.recommended_questions.iter().take(3) {
            let _ = write!(out, "<li>{}</li>", html_escape(question));
        }
        out.push_str("</ul>");
    }
    if !audit.decision_reversals.is_empty() {
        out.push_str("<h3>Decision reversals</h3><ul>");
        for reversal in audit.decision_reversals.iter().take(3) {
            let _ = write!(out, "<li>{}</li>", html_escape(&reversal.summary));
        }
        out.push_str("</ul>");
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn build_html_case_payload(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
    plugins: &PluginResultStore,
    id: String,
    name: String,
    status: String,
    kind: String,
    snap: &EvaluatedSnapshot,
) -> HtmlCasePayload {
    let mut cards = BTreeMap::new();
    for (cid, card) in &doc.cards {
        let ce = snap.cards.get(cid);
        let status_s = ce
            .map(|e| card_status_str(&e.status))
            .unwrap_or_else(|| if card.muted { "muted".to_string() } else { "ready".to_string() });

        let mut tab_name = String::new();
        let mut fidelity = String::new();
        let mut note = None;
        let mut lines = Vec::new();
        if let Some(model) = &card.model {
            let active_tab_id = ce
                .and_then(|e| e.active_tab.as_deref())
                .unwrap_or(model.active_tab.as_str());
            if let Some(tab) = model.tabs.iter().find(|t| t.id == active_tab_id) {
                tab_name = tab.name.clone();
                fidelity = match &tab.fidelity {
                    TabFidelity::Equations => "equations".to_string(),
                    TabFidelity::Plugin { plugin_id } => format!("plugin:{plugin_id}"),
                    TabFidelity::Linked { card_id } => format!("linked:{card_id}"),
                };
                note = tab
                    .note
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                lines = tab.lines.clone();
            }
        }

        let mut symbols = Vec::new();
        let mut gates = Vec::new();
        let mut errors = Vec::new();
        let mut passing_gates = 0;
        let mut total_gates = 0;
        let mut guesses = 0;
        let mut muted = 0;

        if let Some(ev) = ce {
            for (sym, sym_ev) in &ev.symbols {
                let sym_meta = card.model.as_ref().and_then(|m| m.symbols.get(sym));
                symbols.push(HtmlSymbolRow {
                    symbol: sym.clone(),
                    formatted: sym_ev.formatted.clone(),
                    ensemble_bounds: format_ensemble_bounds(&sym_ev.value),
                    rollup: sym_meta
                        .and_then(|m| m.rollup)
                        .map(rollup_str)
                        .unwrap_or("—")
                        .to_string(),
                    bus_op: sym_meta
                        .and_then(|m| m.bus_op)
                        .map(rollup_str)
                        .unwrap_or("—")
                        .to_string(),
                    scale_by: sym_meta
                        .map(|m| scale_str(m.scale_by))
                        .unwrap_or("none")
                        .to_string(),
                    lock: sym_meta
                        .map(|m| lock_str(m.lock))
                        .unwrap_or("tunable")
                        .to_string(),
                });
            }
            for g in &ev.gates {
                let outcome = if g.pass { "PASS" } else { "FAIL" };
                let (state, label) = if g.muted {
                    muted += 1;
                    ("warn", format!("Muted · {:?}", g.visual_grade))
                } else if g.tier != GateTier::Hard {
                    ("neutral", format!("{:?} · {outcome}", g.tier))
                } else {
                    total_gates += 1;
                    passing_gates += u32::from(g.pass);
                    guesses += u32::from(g.grounding != GroundingStatus::Verified);
                    let state = match (g.pass, g.grounding) {
                        (false, _) => "fail",
                        (true, GroundingStatus::Verified) => "pass",
                        _ => "warn",
                    };
                    (state, format!("{outcome} · {:?}", g.grounding))
                };
                gates.push(HtmlGateRow {
                    raw: g.raw.clone(),
                    label,
                    state,
                    actual: g.actual_formatted.clone(),
                    bound: g.bound_formatted.clone(),
                    margin: g
                        .margin_pct
                        .map(|m| format!("{m:+.1}%"))
                        .unwrap_or_else(|| "—".to_string()),
                    fail_prob: if g.fail_prob > 0.0 {
                        format!("{:.1}%", g.fail_prob * 100.0)
                    } else {
                        "0.0%".to_string()
                    },
                });
            }
            errors = ev
                .errors
                .iter()
                .map(|(&idx, msg)| (idx as usize, msg.clone()))
                .collect();
        }

        let media = collect_card_media_items(doc, card, ce, assets, plugins);

        let (gate_style, gate_label) = gate_verdict(passing_gates, total_gates, guesses, muted);
        // The topology represents compliance. Badge color also reflects evidence quality.
        let gate_state = match (passing_gates, total_gates) {
            (_, 0) => "none",
            (p, t) if p == t => "pass",
            _ => "fail",
        };

        cards.insert(
            cid.clone(),
            HtmlCardState {
                status: status_s,
                tab_name,
                fidelity,
                note,
                lines,
                symbols,
                gates,
                errors,
                media,
                gate_state,
                gate_style,
                gate_label,
            },
        );
    }

    let stale_links = snap
        .stale_links
        .iter()
        .map(|sl| HtmlStaleLink {
            link_id: sl.link_id.clone(),
            source_card_id: sl.source_card_id.clone(),
            source_card_name: doc
                .cards
                .get(&sl.source_card_id)
                .map(|c| c.name.clone())
                .unwrap_or_else(|| sl.source_card_id.clone()),
            pinned_revision: sl.pinned_revision,
            current_revision: sl.current_revision,
        })
        .collect();

    let audit = audit_constraints_with_plugins(doc, Some(&snap.active_cases), None, plugins);
    let estimated_or_stale = snap
        .cards
        .values()
        .flat_map(|c| &c.gates)
        .filter(|g| {
            !g.muted
                && g.tier == GateTier::Hard
                && matches!(
                    g.grounding,
                    GroundingStatus::Estimated | GroundingStatus::Stale
                )
        })
        .count() as u32;
    let (gate_state, mut gate_label) = gate_verdict(
        snap.passing_gates,
        snap.total_gates,
        snap.ungrounded_hard_gates + estimated_or_stale,
        snap.muted_gates,
    );
    if snap.total_gates > 0 {
        let pct = 100.0 * f64::from(snap.passing_gates) / f64::from(snap.total_gates);
        let _ = write!(gate_label, " gates ({pct:.1}%)");
    }
    HtmlCasePayload {
        id,
        name,
        status,
        kind,
        active_cases: snap.active_cases.clone(),
        passing_gates: snap.passing_gates,
        total_gates: snap.total_gates,
        gate_state,
        gate_label,
        audit_html: render_audit(&audit),
        stale_links,
        case_errors: snap
            .case_errors
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect(),
        cards,
    }
}

fn render_topology_svg(
    doc: &Document,
    card_dom_ids: &BTreeMap<String, String>,
    initial_case: &HtmlCasePayload,
) -> String {
    if doc.cards.is_empty() {
        return "<div class=\"empty-state\">No cards in workspace.</div>".to_string();
    }

    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;

    for card in doc.cards.values() {
        let w = card.bounds.width.max(120.0);
        let h = card.bounds.height.max(64.0);
        min_x = min_x.min(card.bounds.x);
        min_y = min_y.min(card.bounds.y);
        max_x = max_x.max(card.bounds.x + w);
        max_y = max_y.max(card.bounds.y + h);
    }

    let pad = 48.0;
    let vb_x = min_x - pad;
    let vb_y = min_y - pad;
    let vb_w = (max_x - min_x + pad * 2.0).max(320.0);
    let vb_h = (max_y - min_y + pad * 2.0).max(180.0);

    let mut svg = String::new();
    let _ = writeln!(
        svg,
        "<svg id=\"topology-svg\" class=\"topology-svg\" viewBox=\"{vb_x:.1} {vb_y:.1} {vb_w:.1} {vb_h:.1}\" role=\"img\" aria-label=\"Workspace topology diagram\">"
    );
    let _ = writeln!(
        svg,
        "<defs>\
         <marker id=\"arrow-flow\" viewBox=\"0 0 10 10\" refX=\"9\" refY=\"5\" markerWidth=\"7\" markerHeight=\"7\" orient=\"auto-start-reverse\">\
           <path d=\"M 0 1 L 10 5 L 0 9 z\" fill=\"var(--accent)\"/>\
         </marker>\
         <marker id=\"arrow-prov\" viewBox=\"0 0 10 10\" refX=\"9\" refY=\"5\" markerWidth=\"6\" markerHeight=\"6\" orient=\"auto-start-reverse\">\
           <path d=\"M 0 1 L 10 5 L 0 9 z\" fill=\"var(--muted)\"/>\
         </marker>\
         </defs>"
    );

    // Links layer
    let _ = writeln!(svg, "<g class=\"topo-links\">");
    for link in doc.links.values() {
        let Some(from_card) = doc.cards.get(link.from.card_id()) else {
            continue;
        };
        let Some(to_card) = doc.cards.get(link.to.card_id()) else {
            continue;
        };
        let fw = from_card.bounds.width.max(120.0);
        let fh = from_card.bounds.height.max(64.0);
        let tw = to_card.bounds.width.max(120.0);
        let th = to_card.bounds.height.max(64.0);
        let x1 = from_card.bounds.x + fw * 0.5;
        let y1 = from_card.bounds.y + fh * 0.5;
        let x2 = to_card.bounds.x + tw * 0.5;
        let y2 = to_card.bounds.y + th * 0.5;

        let is_flow = matches!(link.kind, LinkKind::Flow { .. });
        let cls = if link.muted {
            "topo-link muted"
        } else if is_flow {
            "topo-link flow"
        } else {
            "topo-link prov"
        };
        let marker = if is_flow {
            "url(#arrow-flow)"
        } else {
            "url(#arrow-prov)"
        };

        // Shorten target endpoint slightly toward border so arrowhead sits visibly outside center
        let dx = x2 - x1;
        let dy = y2 - y1;
        let dist = (dx * dx + dy * dy).sqrt().max(1.0);
        let inset = (tw.min(th) * 0.42).min(dist * 0.45);
        let ex = x2 - (dx / dist) * inset;
        let ey = y2 - (dy / dist) * inset;

        let label = match &link.kind {
            LinkKind::Flow { label } => label.as_deref().unwrap_or(""),
            LinkKind::Provenance { intent, .. } => intent.as_str(),
        };

        let _ = writeln!(
            svg,
            "<line class=\"{cls}\" x1=\"{x1:.1}\" y1=\"{y1:.1}\" x2=\"{ex:.1}\" y2=\"{ey:.1}\" marker-end=\"{marker}\"><title>{}</title></line>",
            html_escape(&format!(
                "{} -> {}{}",
                from_card.name,
                to_card.name,
                if label.is_empty() {
                    String::new()
                } else {
                    format!(" ({label})")
                }
            ))
        );
    }
    let _ = writeln!(svg, "</g>");

    // Cards layer
    let _ = writeln!(svg, "<g class=\"topo-cards\">");
    for (cid, card) in &doc.cards {
        let x = card.bounds.x;
        let y = card.bounds.y;
        let w = card.bounds.width.max(120.0);
        let h = card.bounds.height.max(64.0);
        let dom_id = card_dom_ids.get(cid).map(String::as_str).unwrap_or("");
        let state = initial_case.cards.get(cid);
        let gate_state = state.map(|s| s.gate_state).unwrap_or("none");
        let gate_style = state.map(|s| s.gate_style).unwrap_or("neutral");
        let badge = state
            .map(|s| s.gate_label.as_str())
            .unwrap_or("No enforced gates");
        let muted_cls = if card.muted { " muted" } else { "" };
        let title_trunc: String = if card.name.chars().count() > 26 {
            let mut s: String = card.name.chars().take(25).collect();
            s.push('…');
            s
        } else {
            card.name.clone()
        };
        let tags_line = if card.tags.is_empty() {
            cid.clone()
        } else {
            card.tags.join(", ")
        };

        let _ = writeln!(
            svg,
            "<g class=\"topo-node state-{gate_state}{muted_cls}\" data-card-id=\"{}\" data-target=\"{}\" tabindex=\"0\" role=\"button\">\
               <rect class=\"topo-rect\" x=\"{x:.1}\" y=\"{y:.1}\" width=\"{w:.1}\" height=\"{h:.1}\" rx=\"8\" ry=\"8\"/>\
               <text class=\"topo-title\" x=\"{:.1}\" y=\"{:.1}\">{}</text>\
               <text class=\"topo-sub\" x=\"{:.1}\" y=\"{:.1}\">{}</text>\
               <text class=\"topo-badge\" data-style=\"{gate_style}\" x=\"{:.1}\" y=\"{:.1}\">{}</text>\
             </g>",
            html_escape(cid),
            html_escape(dom_id),
            x + 12.0,
            y + 24.0,
            html_escape(&title_trunc),
            x + 12.0,
            y + 42.0,
            html_escape(&tags_line),
            x + 12.0,
            y + h - 14.0,
            html_escape(badge),
        );
    }
    let _ = writeln!(svg, "</g></svg>");
    svg
}

fn render_html(
    doc: &Document,
    assets: &BTreeMap<AssetHash, Vec<u8>>,
    plugins: &PluginResultStore,
    initial_snap: &EvaluatedSnapshot,
    requested_case: Option<&str>,
) -> String {
    let mut case_payloads = Vec::new();
    let composite = requested_case.is_none() && initial_snap.active_cases.len() != 1;
    let initial_case_id = match (requested_case, initial_snap.active_cases.as_slice()) {
        (Some(cid), _) => cid.to_string(),
        (None, [cid]) => cid.clone(),
        _ => "__active__".to_string(),
    };

    if composite {
        let active_label = if initial_snap.active_cases.is_empty() {
            "Active".to_string()
        } else {
            format!("Active ({})", initial_snap.active_cases.join(" + "))
        };
        case_payloads.push(build_html_case_payload(
            doc,
            assets,
            plugins,
            "__active__".to_string(),
            active_label,
            "active".to_string(),
            "composite".to_string(),
            initial_snap,
        ));
    }

    for case in &doc.cases {
        let snap_for_case = if !composite && initial_case_id == case.id {
            initial_snap.clone()
        } else {
            evaluate_document_with_plugins(doc, Some(std::slice::from_ref(&case.id)), plugins)
        };
        let kind_str = match &case.kind {
            CaseKind::Overlay => "overlay".to_string(),
            CaseKind::Sequence { steps } => format!("sequence ({} steps)", steps.len()),
        };
        case_payloads.push(build_html_case_payload(
            doc,
            assets,
            plugins,
            case.id.clone(),
            case.name.clone(),
            case_status_str(case.status).to_string(),
            kind_str,
            &snap_for_case,
        ));
    }

    let initial_case = case_payloads
        .iter()
        .find(|c| c.id == initial_case_id)
        .or_else(|| case_payloads.first())
        .expect("at least one case payload");

    let mut card_dom_ids = BTreeMap::new();
    let mut cards_meta = Vec::new();
    let mut all_tags = BTreeSet::new();
    for (idx, (cid, card)) in doc.cards.iter().enumerate() {
        let dom_id = format!("card-detail-{idx}");
        card_dom_ids.insert(cid.clone(), dom_id.clone());
        for t in &card.tags {
            all_tags.insert(t.clone());
        }
        cards_meta.push(HtmlCardMeta {
            id: cid.clone(),
            dom_id,
            name: card.name.clone(),
            tags: card.tags.clone(),
            muted: card.muted,
            count: card.count,
            active_count: card.active_count,
        });
    }

    let total_cards = doc.cards.len();
    let muted_cards = doc.cards.values().filter(|c| c.muted).count();
    let active_cards = total_cards.saturating_sub(muted_cards);
    let topology_svg = render_topology_svg(doc, &card_dom_ids, initial_case);

    // Budget comparison table HTML (+ Parallel Coordinates SVG when >=2 Cases & >=2 metrics)
    let mut budget_html = String::new();
    if initial_snap.compare_matrix.columns.is_empty() || initial_snap.compare_matrix.rows.is_empty()
    {
        budget_html
            .push_str("<div class=\"empty-state\">No rolled-up budgets or comparison outputs available.</div>");
    } else {
        let cm = &initial_snap.compare_matrix;
        let axes: Vec<_> = cm
            .rows
            .iter()
            .filter(|r| r.cells.iter().any(|c| c.value.is_some_and(f64::is_finite)))
            .take(6)
            .collect();
        if cm.columns.len() >= 2 && axes.len() >= 2 {
            const PAL: [&str; 6] = [
                "#2563eb", "#059669", "#d97706", "#7c3aed", "#db2777", "#0891b2",
            ];
            let (w, h, pl, pr, pt, pb) = (680.0_f64, 176.0_f64, 54.0_f64, 54.0_f64, 28.0_f64, 20.0_f64);
            let ih = h - pt - pb;
            let _ = write!(
                budget_html,
                "<div style=\"margin-bottom:12px\"><svg viewBox=\"0 0 {w} {h}\" style=\"width:100%;max-height:200px;background:var(--surface,#fff);border:1px solid var(--border,#e2e8f0);border-radius:8px;display:block\">"
            );
            let bounds: Vec<(f64, f64)> = axes
                .iter()
                .map(|r| {
                    let mut lo = f64::INFINITY;
                    let mut hi = f64::NEG_INFINITY;
                    for c in &r.cells {
                        if let Some(v) = c.value.filter(|v| v.is_finite()) {
                            lo = lo.min(v);
                            hi = hi.max(v);
                        }
                    }
                    let pad = ((hi - lo) * 0.16).max(hi.abs() * 0.06).max(1e-6);
                    (lo - pad, hi + pad)
                })
                .collect();
            for (ai, r) in axes.iter().enumerate() {
                let x = pl + (ai as f64 / (axes.len() - 1) as f64) * (w - pl - pr);
                let _ = write!(
                    budget_html,
                    "<line x1=\"{x:.1}\" y1=\"{pt}\" x2=\"{x:.1}\" y2=\"{:.1}\" stroke=\"#cbd5e1\" stroke-width=\"1\"/>\
                     <text x=\"{x:.1}\" y=\"15\" text-anchor=\"middle\" font-size=\"9.5\" font-family=\"monospace\" fill=\"currentColor\">{}</text>",
                    pt + ih,
                    html_escape(&r.label)
                );
            }
            for (ci, col) in cm.columns.iter().enumerate() {
                let color = PAL[ci % PAL.len()];
                let mut d = String::new();
                let mut dots = String::new();
                for (ai, r) in axes.iter().enumerate() {
                    if let Some(v) = r.cells.get(ci).and_then(|c| c.value).filter(|v| v.is_finite()) {
                        let (lo, hi) = bounds[ai];
                        let t = ((v - lo) / (hi - lo).max(1e-12)).clamp(0.0, 1.0);
                        let x = pl + (ai as f64 / (axes.len() - 1) as f64) * (w - pl - pr);
                        let y = pt + (1.0 - t) * ih;
                        let _ = write!(d, "{}{x:.1},{y:.1} ", if d.is_empty() { "M" } else { "L" });
                        let fmt = r.cells.get(ci).map(|c| c.formatted.as_str()).unwrap_or("");
                        let _ = write!(
                            dots,
                            "<circle cx=\"{x:.1}\" cy=\"{y:.1}\" r=\"3.2\" fill=\"{color}\"><title>{} · {}: {}</title></circle>",
                            html_escape(&col.name),
                            html_escape(&r.label),
                            html_escape(fmt)
                        );
                    }
                }
                if !d.is_empty() {
                    let _ = write!(
                        budget_html,
                        "<path d=\"{d}\" fill=\"none\" stroke=\"{color}\" stroke-width=\"2\" stroke-linejoin=\"round\"/>{dots}"
                    );
                }
            }
            budget_html.push_str("</svg></div>");
        }
        budget_html.push_str("<div class=\"table-wrap\"><table><thead><tr><th>Metric</th><th>Kind</th><th>Unit</th>");
        for col in &initial_snap.compare_matrix.columns {
            let _ = write!(
                budget_html,
                "<th class=\"num\">{} <span class=\"sub-pill\">{}/{}</span></th>",
                html_escape(&col.name),
                col.passing_gates,
                col.total_gates
            );
        }
        budget_html.push_str("</tr></thead><tbody>");
        for row in &initial_snap.compare_matrix.rows {
            let kind_label = match row.kind {
                CompareRowKind::Rollup => "rollup",
                CompareRowKind::Output => "output",
            };
            let unit = if row.unit.is_empty() {
                "—"
            } else {
                row.unit.as_str()
            };
            let _ = write!(
                budget_html,
                "<tr><td><strong>{}</strong></td><td><span class=\"tag-chip\">{}</span></td><td class=\"mono\">{}</td>",
                html_escape(&row.label),
                kind_label,
                html_escape(unit)
            );
            for cell in &row.cells {
                let delta_html = cell
                    .delta_pct
                    .filter(|d| d.abs() >= 0.05)
                    .map(|d| format!(" <span class=\"delta\">({d:+.1}%)</span>"))
                    .unwrap_or_default();
                let _ = write!(
                    budget_html,
                    "<td class=\"num mono\">{}{}</td>",
                    html_escape(&cell.formatted),
                    delta_html
                );
            }
            budget_html.push_str("</tr>");
        }
        budget_html.push_str("</tbody></table></div>");
    }

    // Initial SSR per-card details (readable even without JS; kept in sync by JS on Case switch)
    let mut cards_html = String::new();
    if doc.cards.is_empty() {
        cards_html.push_str("<div class=\"empty-state\">No cards in workspace.</div>");
    } else {
        for meta in &cards_meta {
            let Some(st) = initial_case.cards.get(&meta.id) else {
                continue;
            };
            let gate_badge = format!(
                r#"<span class="pill {}">{}</span>"#,
                st.gate_style,
                html_escape(&st.gate_label)
            );
            let tags_html: String = meta
                .tags
                .iter()
                .map(|t| format!("<span class=\"tag-chip\">{}</span>", html_escape(t)))
                .collect::<Vec<_>>()
                .join("");

            let _ = write!(
                cards_html,
                "<details class=\"card-panel state-{}\" id=\"{}\" data-card-id=\"{}\" open>",
                st.gate_state,
                html_escape(&meta.dom_id),
                html_escape(&meta.id)
            );
            let _ = write!(
                cards_html,
                "<summary class=\"card-summary\">\
                   <div class=\"card-title-group\">\
                     <span class=\"card-name\">{}</span>\
                     <code class=\"card-id\">{}</code>\
                     {tags_html}\
                   </div>\
                   <div class=\"card-badges\">\
                     <span class=\"pill neutral\">{}</span>\
                     {gate_badge}\
                   </div>\
                 </summary>",
                html_escape(&meta.name),
                html_escape(&meta.id),
                html_escape(&st.status)
            );
            cards_html.push_str("<div class=\"card-body\">");

            if !st.tab_name.is_empty()
                || (meta.count - 1.0).abs() > f64::EPSILON
                || meta.active_count.is_some()
            {
                cards_html.push_str("<div class=\"card-meta-row\">");
                if !st.tab_name.is_empty() {
                    let _ = write!(
                        cards_html,
                        "<span>Tab: <code>{}</code> ({})</span>",
                        html_escape(&st.tab_name),
                        html_escape(&st.fidelity)
                    );
                }
                if (meta.count - 1.0).abs() > f64::EPSILON || meta.active_count.is_some() {
                    let ac = meta.active_count.unwrap_or(meta.count);
                    let _ = write!(
                        cards_html,
                        "<span>Count: <code>{}</code> (active: <code>{}</code>)</span>",
                        meta.count, ac
                    );
                }
                cards_html.push_str("</div>");
            }

            if let Some(note) = &st.note {
                let _ = write!(cards_html, "<p class=\"card-note\">{}</p>", html_escape(note));
            }

            if !st.lines.is_empty() {
                cards_html.push_str("<pre class=\"eq-block\"><code>");
                for line in &st.lines {
                    let _ = writeln!(cards_html, "{}", html_escape(line));
                }
                cards_html.push_str("</code></pre>");
            }

            if !st.media.is_empty() {
                cards_html.push_str("<div class=\"artifact-gallery\">");
                for m in &st.media {
                    let _ = write!(
                        cards_html,
                        "<figure class=\"artifact-fig\"><img src=\"{}\" alt=\"{}\"><figcaption>{}</figcaption></figure>",
                        html_escape(&m.data_uri),
                        html_escape(&m.name),
                        html_escape(&m.name),
                    );
                }
                cards_html.push_str("</div>");
            }

            if !st.symbols.is_empty() {
                let has_bounds = st.symbols.iter().any(|s| s.ensemble_bounds.is_some());
                cards_html.push_str("<div class=\"table-wrap\"><table><thead><tr><th>Symbol</th><th class=\"num\">Value</th>");
                if has_bounds {
                    cards_html.push_str("<th>Bounds (3σ / P05–P95)</th>");
                }
                cards_html.push_str("<th>Rollup</th><th>Bus Op</th><th>Scale By</th><th>Lock</th></tr></thead><tbody>");
                for sym in &st.symbols {
                    let _ = write!(
                        cards_html,
                        "<tr><td class=\"mono\">{}</td><td class=\"num mono\">{}</td>",
                        html_escape(&sym.symbol),
                        html_escape(&sym.formatted),
                    );
                    if has_bounds {
                        let _ = write!(
                            cards_html,
                            "<td class=\"mono bounds-cell\">{}</td>",
                            html_escape(sym.ensemble_bounds.as_deref().unwrap_or("—")),
                        );
                    }
                    let _ = write!(
                        cards_html,
                        "<td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>",
                        html_escape(&sym.rollup),
                        html_escape(&sym.bus_op),
                        html_escape(&sym.scale_by),
                        html_escape(&sym.lock),
                    );
                }
                cards_html.push_str("</tbody></table></div>");
            }

            if !st.gates.is_empty() {
                cards_html.push_str(
                    "<div class=\"table-wrap\"><table><thead><tr>\
                     <th>Gate</th><th>Status</th><th class=\"num\">Actual</th><th class=\"num\">Bound</th><th class=\"num\">Margin</th><th class=\"num\">Fail Prob</th>\
                     </tr></thead><tbody>",
                );
                for g in &st.gates {
                    let pill = format!(
                        r#"<span class="pill {}">{}</span>"#,
                        g.state,
                        html_escape(&g.label)
                    );
                    let _ = write!(
                        cards_html,
                        "<tr><td class=\"mono\">{}</td><td>{pill}</td><td class=\"num mono\">{}</td><td class=\"num mono\">{}</td><td class=\"num mono\">{}</td><td class=\"num mono\">{}</td></tr>",
                        html_escape(&g.raw),
                        html_escape(&g.actual),
                        html_escape(&g.bound),
                        html_escape(&g.margin),
                        html_escape(&g.fail_prob),
                    );
                }
                cards_html.push_str("</tbody></table></div>");
            }

            if !st.errors.is_empty() {
                cards_html.push_str("<div class=\"error-box\"><strong>Evaluation Errors</strong><ul>");
                for (line_idx, msg) in &st.errors {
                    let _ = write!(
                        cards_html,
                        "<li>Line {}: {}</li>",
                        line_idx + 1,
                        html_escape(msg)
                    );
                }
                cards_html.push_str("</ul></div>");
            }

            cards_html.push_str("</div></details>");
        }
    }

    // Case switcher buttons
    let mut case_buttons_html = String::new();
    for cp in &case_payloads {
        let active_cls = if cp.id == initial_case.id {
            " active"
        } else {
            ""
        };
        let _ = write!(
            case_buttons_html,
            "<button type=\"button\" class=\"seg-btn{active_cls}\" data-case-id=\"{}\">{} <span class=\"btn-sub\">{}/{}</span></button>",
            html_escape(&cp.id),
            html_escape(&cp.name),
            cp.passing_gates,
            cp.total_gates
        );
    }

    // Tag filter buttons
    let mut tag_buttons_html = String::new();
    for tag in &all_tags {
        let _ = write!(
            tag_buttons_html,
            "<button type=\"button\" class=\"filter-btn\" data-tag=\"{}\">{}</button>",
            html_escape(tag),
            html_escape(tag)
        );
    }

    let active_case_label = html_escape(&initial_case.name);
    let doc_id_esc = html_escape(&doc.id);
    let gate_pill_cls = initial_case.gate_state;
    let gate_label = html_escape(&initial_case.gate_label);
    let audit_html = initial_case.audit_html.clone();
    let stale_pill = if !initial_case.stale_links.is_empty() {
        format!(
            "<span class=\"kpi-pill warn\" id=\"kpi-stale\">{} Stale Links</span>",
            initial_case.stale_links.len()
        )
    } else {
        "<span class=\"kpi-pill warn\" id=\"kpi-stale\" style=\"display:none\"></span>".to_string()
    };

    let case_errors_html = if initial_case.case_errors.is_empty() {
        "<div id=\"case-errors-box\" class=\"error-box alert-box\" style=\"display:none\"></div>"
            .to_string()
    } else {
        let mut s = String::from(
            "<div id=\"case-errors-box\" class=\"error-box alert-box\"><strong>Case Errors</strong><ul>",
        );
        for (cid, msg) in &initial_case.case_errors {
            let _ = write!(
                s,
                "<li><code>{}</code>: {}</li>",
                html_escape(cid),
                html_escape(msg)
            );
        }
        s.push_str("</ul></div>");
        s
    };

    let stale_links_html = if initial_case.stale_links.is_empty() {
        "<div id=\"stale-links-box\" class=\"warn-box alert-box\" style=\"display:none\"></div>"
            .to_string()
    } else {
        let mut s = String::from(
            "<div id=\"stale-links-box\" class=\"warn-box alert-box\"><strong>Stale Provenance Links</strong><ul>",
        );
        for sl in &initial_case.stale_links {
            let _ = write!(
                s,
                "<li>Link <code>{}</code>: source <strong>{}</strong> (<code>{}</code>) pinned at rev <code>{}</code> &rarr; current rev <code>{}</code></li>",
                html_escape(&sl.link_id),
                html_escape(&sl.source_card_name),
                html_escape(&sl.source_card_id),
                sl.pinned_revision,
                sl.current_revision
            );
        }
        s.push_str("</ul></div>");
        s
    };

    let report_data = HtmlReportData {
        initial_case_id: initial_case.id.clone(),
        cases: case_payloads,
        cards_meta,
    };
    let embedded_json = json_for_script_tag(&report_data);

    format!(
        r##"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Manifold Design Review Report — {doc_id_esc}</title>
<style>
:root {{
  --bg: #0f172a;
  --surface: #1e293b;
  --surface-alt: #162032;
  --border: #334155;
  --text: #f1f5f9;
  --muted: #94a3b8;
  --accent: #38bdf8;
  --pass: #10b981;
  --pass-bg: rgba(16, 185, 129, 0.14);
  --fail: #ef4444;
  --fail-bg: rgba(239, 68, 68, 0.16);
  --warn: #f59e0b;
  --warn-bg: rgba(245, 158, 11, 0.16);
  --code-bg: #0b1220;
}}
@media (prefers-color-scheme: light) {{
  :root {{
    --bg: #f8fafc;
    --surface: #ffffff;
    --surface-alt: #f1f5f9;
    --border: #cbd5e1;
    --text: #0f172a;
    --muted: #475569;
    --accent: #0284c7;
    --pass: #059669;
    --pass-bg: rgba(5, 150, 105, 0.12);
    --fail: #dc2626;
    --fail-bg: rgba(220, 38, 38, 0.12);
    --warn: #d97706;
    --warn-bg: rgba(217, 119, 6, 0.12);
    --code-bg: #f1f5f9;
  }}
}}
* {{ box-sizing: border-box; }}
body {{
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
  font-size: 14px;
}}
.page {{
  max-width: 1200px;
  margin: 0 auto;
  padding: 24px 20px 64px;
}}
.header {{
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 20px;
}}
.header h1 {{
  margin: 0 0 4px;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.01em;
}}
.header-sub {{
  color: var(--muted);
  font-size: 13px;
}}
.kpi-row {{
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}}
.kpi-pill, .pill {{
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-variant-numeric: tabular-nums;
}}
.kpi-pill.pass, .pill.pass {{ color: var(--pass); border-color: var(--pass); background: var(--pass-bg); }}
.kpi-pill.fail, .pill.fail {{ color: var(--fail); border-color: var(--fail); background: var(--fail-bg); }}
.kpi-pill.warn, .pill.warn {{ color: var(--warn); border-color: var(--warn); background: var(--warn-bg); }}
.kpi-pill.neutral, .pill.neutral {{ color: var(--muted); }}
.toolbar {{
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
  padding: 12px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
}}
.toolbar-group {{
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}}
.toolbar-label {{
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  margin-right: 4px;
}}
.seg-btn, .filter-btn {{
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface-alt);
  color: var(--text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}}
.seg-btn.active, .filter-btn.active {{
  border-color: var(--accent);
  color: var(--accent);
  background: rgba(56, 189, 248, 0.12);
}}
.btn-sub {{ color: var(--muted); font-size: 11px; font-variant-numeric: tabular-nums; }}
section {{
  margin-bottom: 26px;
}}
section h2 {{
  font-size: 15px;
  font-weight: 600;
  margin: 0 0 10px;
  letter-spacing: -0.01em;
}}
.panel {{
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px;
}}
#constraint-audit h3 {{ margin: 12px 0 4px; font-size: 13px; }}
#constraint-audit ul {{ margin: 0; padding-left: 18px; }}
.topology-svg {{
  width: 100%;
  height: auto;
  max-height: 460px;
  display: block;
  background: var(--surface-alt);
  border-radius: 8px;
  border: 1px solid var(--border);
}}
.topo-link.flow {{ stroke: var(--accent); stroke-width: 2; }}
.topo-link.prov {{ stroke: var(--muted); stroke-width: 1.5; stroke-dasharray: 5 4; }}
.topo-link.muted {{ stroke: var(--border); stroke-width: 1; opacity: 0.45; }}
.topo-node {{ cursor: pointer; }}
.topo-node.muted {{ opacity: 0.5; }}
.topo-rect {{ fill: var(--surface); stroke: var(--border); stroke-width: 2; }}
.topo-node.state-pass .topo-rect {{ stroke: var(--pass); }}
.topo-node.state-fail .topo-rect {{ stroke: var(--fail); }}
.topo-title {{ fill: var(--text); font-size: 13px; font-weight: 600; }}
.topo-sub {{ fill: var(--muted); font-size: 11px; }}
.topo-badge {{ fill: var(--muted); font-size: 11px; font-weight: 600; }}
.topo-node.state-pass .topo-badge {{ fill: var(--pass); }}
.topo-node.state-fail .topo-badge {{ fill: var(--fail); }}
.topo-node .topo-badge[data-style="warn"] {{ fill: var(--warn); }}
.table-wrap {{
  overflow-x: auto;
  margin-bottom: 12px;
}}
table {{
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}}
th, td {{
  padding: 7px 10px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  white-space: nowrap;
}}
th {{
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--muted);
  background: var(--surface-alt);
}}
th.num, td.num {{ text-align: right; font-variant-numeric: tabular-nums; }}
.mono, code {{
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 12px;
}}
.tag-chip {{
  display: inline-block;
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
  color: var(--muted);
}}
.sub-pill {{ font-weight: 500; color: var(--muted); }}
.delta {{ color: var(--muted); font-size: 11px; }}
.card-panel {{
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  margin-bottom: 12px;
  overflow: hidden;
}}
.card-panel.state-fail {{ border-color: var(--fail); }}
.card-summary {{
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 11px 14px;
  cursor: pointer;
  list-style: none;
  background: var(--surface-alt);
}}
.card-summary::-webkit-details-marker {{ display: none; }}
.card-title-group, .card-badges {{
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}}
.card-name {{ font-weight: 600; font-size: 14px; }}
.card-id {{ color: var(--muted); }}
.card-body {{ padding: 14px; }}
.card-meta-row {{
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  color: var(--muted);
  font-size: 12px;
  margin-bottom: 10px;
}}
.eq-block {{
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--code-bg);
  border: 1px solid var(--border);
  overflow-x: auto;
}}
.error-box {{
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--fail);
  background: var(--fail-bg);
  color: var(--text);
  font-size: 12px;
}}
.error-box ul, .warn-box ul {{ margin: 6px 0 0 18px; padding: 0; }}
.warn-box {{
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--warn);
  background: var(--warn-bg);
  color: var(--text);
  font-size: 12px;
}}
.alert-box {{ margin-bottom: 16px; }}
.card-note {{
  margin: 0 0 12px;
  padding: 8px 12px;
  border-radius: 6px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
  color: var(--text);
  font-size: 13px;
  white-space: pre-wrap;
}}
.bounds-cell {{ color: var(--muted); font-size: 11.5px; }}
.artifact-gallery {{
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin: 0 0 12px;
}}
.artifact-fig {{
  margin: 0;
  padding: 8px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 8px;
  max-width: 100%;
}}
.artifact-fig img {{
  display: block;
  max-width: 100%;
  max-height: 360px;
  height: auto;
  border-radius: 4px;
}}
.artifact-fig figcaption {{
  margin-top: 6px;
  color: var(--muted);
  font-size: 11px;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
}}
.empty-state {{
  padding: 18px;
  text-align: center;
  color: var(--muted);
  font-style: italic;
}}
@media print {{
  :root {{
    --bg: #ffffff;
    --surface: #ffffff;
    --surface-alt: #f8fafc;
    --border: #94a3b8;
    --text: #0f172a;
    --muted: #334155;
    --code-bg: #f8fafc;
  }}
  body {{
    background: #ffffff !important;
    color: #0f172a !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  .page {{ max-width: none; padding: 0; }}
  .toolbar {{ display: none !important; }}
  .card-panel, .panel, .alert-box, .artifact-fig {{
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .card-panel {{
    border: 1px solid #94a3b8;
    box-shadow: none;
  }}
  table {{ page-break-inside: auto; }}
  tr {{ break-inside: avoid; page-break-inside: avoid; }}
}}
</style>
</head>
<body>
<div class="page">
  <header class="header">
    <div>
      <h1>Manifold Design Review: {doc_id_esc}</h1>
      <div class="header-sub">Revision <code>{rev}</code> · Case: <strong id="active-case-name">{active_case_label}</strong></div>
    </div>
    <div class="kpi-row">
      <span class="kpi-pill {gate_pill_cls}" id="kpi-gates">{gate_label}</span>
      <span class="kpi-pill neutral">{active_cards}/{total_cards} Active Cards</span>
      <span class="kpi-pill neutral">{link_count} Links</span>
      {stale_pill}
    </div>
  </header>

  <div class="toolbar">
    <div class="toolbar-group" id="case-switcher">
      <span class="toolbar-label">Case</span>
      {case_buttons_html}
    </div>
    <div class="toolbar-group" id="filter-bar">
      <span class="toolbar-label">Filter</span>
      <button type="button" class="filter-btn active" data-filter="all">All</button>
      <button type="button" class="filter-btn" data-filter="failing">Failing Gates</button>
      {tag_buttons_html}
    </div>
  </div>

  {case_errors_html}
  {stale_links_html}

  <section>
    <h2>Constraint &amp; Assumption Audit</h2>
    <div class="panel" id="constraint-audit">{audit_html}</div>
  </section>

  <section>
    <h2>System Topology</h2>
    <div class="panel">{topology_svg}</div>
  </section>

  <section>
    <h2>Rolled-Up Budget Comparison</h2>
    <div class="panel">{budget_html}</div>
  </section>

  <section>
    <h2>Cards, Equations &amp; Gates</h2>
    <div id="cards-container">{cards_html}</div>
  </section>
</div>

<script id="manifold-report-data" type="application/json">{embedded_json}</script>
<script>
(function() {{
  const dataEl = document.getElementById("manifold-report-data");
  if (!dataEl) return;
  const DATA = JSON.parse(dataEl.textContent || "{{}}");
  let currentCaseId = DATA.initialCaseId;
  let filterMode = "all";
  let activeTag = null;

  function esc(s) {{
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }}

  function getCase(id) {{
    return (DATA.cases || []).find(function(c) {{ return c.id === id; }}) || (DATA.cases || [])[0];
  }}

  function renderActiveCase() {{
    const cp = getCase(currentCaseId);
    if (!cp) return;

    const nameEl = document.getElementById("active-case-name");
    if (nameEl) nameEl.textContent = cp.name;

    const gatesEl = document.getElementById("kpi-gates");
    if (gatesEl) {{
      gatesEl.textContent = cp.gateLabel;
      gatesEl.className = "kpi-pill " + cp.gateState;
    }}
    document.getElementById("constraint-audit").innerHTML = cp.auditHtml;

    const staleEl = document.getElementById("kpi-stale");
    const staleList = Array.isArray(cp.staleLinks) ? cp.staleLinks : [];
    if (staleEl) {{
      if (staleList.length > 0) {{
        staleEl.style.display = "";
        staleEl.textContent = staleList.length + " Stale Links";
      }} else {{
        staleEl.style.display = "none";
      }}
    }}

    const caseErrBox = document.getElementById("case-errors-box");
    const caseErrs = Array.isArray(cp.caseErrors) ? cp.caseErrors : [];
    if (caseErrBox) {{
      if (caseErrs.length > 0) {{
        caseErrBox.style.display = "";
        caseErrBox.innerHTML = "<strong>Case Errors</strong><ul>" + caseErrs.map(function(e) {{
          return "<li><code>" + esc(e[0]) + "</code>: " + esc(e[1]) + "</li>";
        }}).join("") + "</ul>";
      }} else {{
        caseErrBox.style.display = "none";
        caseErrBox.innerHTML = "";
      }}
    }}

    const staleBox = document.getElementById("stale-links-box");
    if (staleBox) {{
      if (staleList.length > 0) {{
        staleBox.style.display = "";
        staleBox.innerHTML = "<strong>Stale Provenance Links</strong><ul>" + staleList.map(function(sl) {{
          return "<li>Link <code>" + esc(sl.linkId) + "</code>: source <strong>" + esc(sl.sourceCardName)
            + "</strong> (<code>" + esc(sl.sourceCardId) + "</code>) pinned at rev <code>"
            + esc(sl.pinnedRevision) + "</code> &rarr; current rev <code>" + esc(sl.currentRevision) + "</code></li>";
        }}).join("") + "</ul>";
      }} else {{
        staleBox.style.display = "none";
        staleBox.innerHTML = "";
      }}
    }}

    document.querySelectorAll("#case-switcher .seg-btn").forEach(function(btn) {{
      btn.classList.toggle("active", btn.getAttribute("data-case-id") === cp.id);
    }});

    document.querySelectorAll(".topo-node").forEach(function(node) {{
      const cid = node.getAttribute("data-card-id");
      const st = cp.cards[cid];
      node.classList.remove("state-pass", "state-fail", "state-none");
      const gs = st ? st.gateState : "none";
      node.classList.add("state-" + gs);
      const badge = node.querySelector(".topo-badge");
      if (badge && st) {{
        badge.textContent = st.gateLabel;
        badge.dataset.style = st.gateStyle;
      }}
    }});

    const container = document.getElementById("cards-container");
    if (!container) return;
    let html = "";
    let visibleCount = 0;

    (DATA.cardsMeta || []).forEach(function(meta) {{
      const st = cp.cards[meta.id];
      if (!st) return;
      if (filterMode === "failing" && st.gateState !== "fail") return;
      if (activeTag && (meta.tags || []).indexOf(activeTag) === -1) return;
      visibleCount++;

      const gateBadge = '<span class="pill ' + esc(st.gateStyle) + '">' + esc(st.gateLabel) + '</span>';

      const tagsHtml = (meta.tags || []).map(function(t) {{
        return '<span class="tag-chip">' + esc(t) + "</span>";
      }}).join("");

      html += '<details class="card-panel state-' + esc(st.gateState) + '" id="' + esc(meta.domId) + '" data-card-id="' + esc(meta.id) + '" open>';
      html += '<summary class="card-summary"><div class="card-title-group">'
            + '<span class="card-name">' + esc(meta.name) + '</span>'
            + '<code class="card-id">' + esc(meta.id) + '</code>' + tagsHtml
            + '</div><div class="card-badges"><span class="pill neutral">' + esc(st.status) + '</span>' + gateBadge + '</div></summary>';
      html += '<div class="card-body">';

      if (st.tabName || Math.abs(meta.count - 1) > 1e-9 || meta.activeCount != null) {{
        html += '<div class="card-meta-row">';
        if (st.tabName) {{
          html += '<span>Tab: <code>' + esc(st.tabName) + '</code> (' + esc(st.fidelity) + ')</span>';
        }}
        if (Math.abs(meta.count - 1) > 1e-9 || meta.activeCount != null) {{
          const ac = meta.activeCount != null ? meta.activeCount : meta.count;
          html += '<span>Count: <code>' + esc(meta.count) + '</code> (active: <code>' + esc(ac) + '</code>)</span>';
        }}
        html += '</div>';
      }}

      if (st.note) {{
        html += '<p class="card-note">' + esc(st.note) + '</p>';
      }}

      if (st.lines && st.lines.length) {{
        html += '<pre class="eq-block"><code>' + st.lines.map(esc).join("\n") + '</code></pre>';
      }}

      if (st.media && st.media.length) {{
        html += '<div class="artifact-gallery">';
        st.media.forEach(function(m) {{
          if (m.dataUri && String(m.dataUri).indexOf("data:image/") === 0) {{
            html += '<figure class="artifact-fig"><img src="' + esc(m.dataUri) + '" alt="' + esc(m.name) + '"><figcaption>' + esc(m.name) + '</figcaption></figure>';
          }}
        }});
        html += '</div>';
      }}

      if (st.symbols && st.symbols.length) {{
        const hasBounds = st.symbols.some(function(s) {{ return Boolean(s.ensembleBounds); }});
        html += '<div class="table-wrap"><table><thead><tr><th>Symbol</th><th class="num">Value</th>'
              + (hasBounds ? '<th>Bounds (3\u03c3 / P05\u2013P95)</th>' : '')
              + '<th>Rollup</th><th>Bus Op</th><th>Scale By</th><th>Lock</th></tr></thead><tbody>';
        st.symbols.forEach(function(sym) {{
          html += '<tr><td class="mono">' + esc(sym.symbol) + '</td><td class="num mono">' + esc(sym.formatted) + '</td>'
                + (hasBounds ? '<td class="mono bounds-cell">' + esc(sym.ensembleBounds || "\u2014") + '</td>' : '')
                + '<td>' + esc(sym.rollup) + '</td><td>' + esc(sym.busOp)
                + '</td><td>' + esc(sym.scaleBy) + '</td><td>' + esc(sym.lock) + '</td></tr>';
        }});
        html += '</tbody></table></div>';
      }}

      if (st.gates && st.gates.length) {{
        html += '<div class="table-wrap"><table><thead><tr><th>Gate</th><th>Status</th><th class="num">Actual</th><th class="num">Bound</th><th class="num">Margin</th><th class="num">Fail Prob</th></tr></thead><tbody>';
        st.gates.forEach(function(g) {{
          const p = '<span class="pill ' + esc(g.state) + '">' + esc(g.label) + '</span>';
          html += '<tr><td class="mono">' + esc(g.raw) + '</td><td>' + p
                + '</td><td class="num mono">' + esc(g.actual) + '</td><td class="num mono">' + esc(g.bound)
                + '</td><td class="num mono">' + esc(g.margin) + '</td><td class="num mono">' + esc(g.failProb) + '</td></tr>';
        }});
        html += '</tbody></table></div>';
      }}

      if (st.errors && st.errors.length) {{
        html += '<div class="error-box"><strong>Evaluation Errors</strong><ul>';
        st.errors.forEach(function(err) {{
          html += '<li>Line ' + (err[0] + 1) + ': ' + esc(err[1]) + '</li>';
        }});
        html += '</ul></div>';
      }}

      html += '</div></details>';
    }});

    container.innerHTML = visibleCount > 0 ? html : '<div class="empty-state">No cards match the active filter.</div>';
  }}

  document.querySelectorAll("#case-switcher .seg-btn").forEach(function(btn) {{
    btn.addEventListener("click", function() {{
      currentCaseId = btn.getAttribute("data-case-id");
      renderActiveCase();
    }});
  }});

  document.querySelectorAll("#filter-bar .filter-btn").forEach(function(btn) {{
    btn.addEventListener("click", function() {{
      const f = btn.getAttribute("data-filter");
      const t = btn.getAttribute("data-tag");
      if (f) {{
        filterMode = f;
        activeTag = null;
      }} else if (t) {{
        activeTag = (activeTag === t) ? null : t;
        filterMode = "all";
      }}
      document.querySelectorAll("#filter-bar .filter-btn").forEach(function(b) {{
        const bf = b.getAttribute("data-filter");
        const bt = b.getAttribute("data-tag");
        const isActive = (bf && !activeTag && bf === filterMode) || (bt && bt === activeTag);
        b.classList.toggle("active", Boolean(isActive));
      }});
      renderActiveCase();
    }});
  }});

  document.querySelectorAll(".topo-node").forEach(function(node) {{
    node.addEventListener("click", function() {{
      const targetId = node.getAttribute("data-target");
      const el = targetId && document.getElementById(targetId);
      if (el) {{
        el.open = true;
        el.scrollIntoView({{ behavior: "smooth", block: "start" }});
      }}
    }});
  }});
}})();
</script>
</body>
</html>
"##,
        rev = doc.revision,
        link_count = doc.links.len(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_graph::GraphEngine;
    use manifold_protocol::{
        default_planes, Card, Case, CaseKind, CaseStatus, Command, CommandBatch, Link, LinkAnchor,
        LinkKind, ModelLayer, PluginArtifact, PluginEvalResponse, Rect, Tab, TabFidelity,
        VisualLayer,
    };

    #[test]
    fn csv_export_subtracts_273_15_for_absolute_celsius_temperatures() {
        let mut eng = GraphEngine::new("csv-celsius");
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: None,
            commands: vec![Command::AddCard {
                alias: None,
                card: Card {
                    id: "th".into(),
                    parent_id: None,
                    name: "Thermal".into(),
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
                            lines: vec!["T_amb = 25 °C".into(), "T_unc = 30 ± 2 °C".into()],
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
        .unwrap();

        let csv = export_workspace(eng.document(), ExportFormat::Csv, None).unwrap();
        assert!(
            csv.contains("th,Thermal,,false,symbol,T_amb,25,°C,"),
            "25 °C must export as 25, not 298.15:\n{csv}"
        );
        assert!(
            !csv.contains("298.15"),
            "CSV must not contain raw Kelvin 298.15 for °C:\n{csv}"
        );
        assert!(
            csv.contains("th,Thermal,,false,symbol,T_unc,30,°C,"),
            "30 ± 2 °C ensemble nominal must export as 30, not 303.15:\n{csv}"
        );
    }

    #[test]
    fn html_audit_and_verdict_follow_case_selection_and_escape_workspace_text() {
        let mut doc: Document = serde_json::from_value(serde_json::json!({
            "id": "review", "revision": 1, "assets": {}, "links": {},
            "cards": { "c": {
                "id": "c", "name": "</script><img src=x>",
                "bounds": { "x": 0, "y": 0, "width": 240, "height": 160 },
                "model": {
                    "activeTab": "t",
                    "tabs": [{ "id": "t", "name": "Test", "fidelity": { "kind": "equations" },
                        "lines": ["x = 9", "x <= 10", "x >= 5"] }],
                    "gates": { "x>=": { "provenance": { "kind": "cited", "reference": "Spec" } } }
                }
            } },
            "cases": [
                { "id": "base", "name": "Base" },
                { "id": "lift", "name": "Lift", "mutedGates": { "c": ["x>="] } },
                { "id": "fail", "name": "Fail", "overrides": { "c.x": "11" } }
            ],
            "activeCases": ["base"]
        }))
        .unwrap();
        let html = export_workspace(&doc, ExportFormat::Html, None).unwrap();
        assert!(html.contains("Constraint &amp; Assumption Audit"));
        assert!(html.contains("id=\"kpi-gates\">PASS · 1 guess · 2/2"));
        assert!(html.contains("Decision reversals"));
        assert!(!html.contains("</script><img"));
        let data = html.split_once("type=\"application/json\">").unwrap().1;
        let embedded: serde_json::Value =
            serde_json::from_str(data.split_once("</script>").unwrap().0).unwrap();
        let cases = &embedded["cases"];
        assert_eq!(cases[1]["gateState"], "warn");
        assert!(cases[1]["auditHtml"].as_str().unwrap().contains("1 muted"));
        assert_eq!(cases[2]["gateState"], "fail");
        let audit = cases[2]["auditHtml"].as_str().unwrap();
        assert!(audit.contains("Recommended questions") && audit.contains("&lt;img src=x&gt;"));

        let gates = &mut doc
            .cards
            .get_mut("c")
            .unwrap()
            .model
            .as_mut()
            .unwrap()
            .gates;
        gates.insert("x<=".into(), gates["x>="].clone());
        let verified = export_workspace(&doc, ExportFormat::Html, Some("base")).unwrap();
        assert!(verified.contains("id=\"kpi-gates\">PASS (verified) · 2/2"));
        let muted = export_workspace(&doc, ExportFormat::Html, Some("lift")).unwrap();
        assert!(muted.contains("id=\"kpi-gates\">PASS · 1 muted · 1/1"));
        assert!(muted.contains("Muted · Wall"));
    }

    #[test]
    fn html_export_includes_print_css_notes_case_errors_stale_links_ensemble_bounds_and_media() {
        let mut eng = GraphEngine::new("stakeholder-html");
        // Minimal valid 1x1 PNG bytes
        let png_bytes: Vec<u8> = vec![
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, b'I', b'H',
            b'D', b'R', 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x00, b'I', b'E', b'N', b'D', 0xae,
            0x42, 0x60, 0x82,
        ];
        let png_hash = eng.put_asset(png_bytes, "image/png", Some("board.png".into()));

        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: None,
            commands: vec![
                Command::AddCard {
                    alias: None,
                    card: Card {
                        id: "src".into(),
                        parent_id: None,
                        name: "Spec Card".into(),
                        revision: 0,
                        bounds: Rect { x: 0.0, y: 0.0, width: 220.0, height: 120.0 },
                        planes: default_planes(),
                        tags: vec!["thermal".into()],
                        muted: false,
                        count: 1.0,
                        active_count: None,
                        visual: Some(VisualLayer::Media {
                            asset: png_hash,
                            mime: "image/png".into(),
                            natural_w: 1,
                            natural_h: 1,
                        }),
                        model: Some(ModelLayer {
                            tabs: vec![Tab {
                                id: "default".into(),
                                name: "Default".into(),
                                fidelity: TabFidelity::Equations,
                                lines: vec!["Q = 100 ± 10 W".into()],
                                note: Some("Reviewed at PDR milestone".into()),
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
                },
                Command::AddCard {
                    alias: None,
                    card: Card {
                        id: "plug".into(),
                        parent_id: None,
                        name: "FEA Solver".into(),
                        revision: 0,
                        bounds: Rect { x: 300.0, y: 0.0, width: 220.0, height: 120.0 },
                        planes: default_planes(),
                        tags: vec![],
                        muted: false,
                        count: 1.0,
                        active_count: None,
                        visual: None,
                        model: Some(ModelLayer {
                            tabs: vec![Tab {
                                id: "fea".into(),
                                name: "FEA".into(),
                                fidelity: TabFidelity::Plugin {
                                    plugin_id: "demo.fea".into(),
                                },
                                lines: vec!["F = 100 N".into()],
                                note: None,
                            }],
                            active_tab: "fea".into(),
                            symbols: BTreeMap::new(),
                            gates: BTreeMap::new(),
                            iterative: false,
                        }),
                        data: None,
                        markup: vec![],
                        metadata: BTreeMap::new(),
                    },
                },
                Command::AddLink {
                    alias: None,
                    link: Link {
                        id: "prov-stale".into(),
                        from: LinkAnchor::Card { card_id: "src".into() },
                        to: LinkAnchor::Card { card_id: "plug".into() },
                        kind: LinkKind::Provenance {
                            pinned_revision: 1,
                            intent: "thermal basis".into(),
                        },
                        muted: false,
                        waypoints: vec![],
                    },
                },
                Command::UpsertCase {
                    case: Case {
                        id: "bad-ov".into(),
                        name: "Broken Override".into(),
                        status: CaseStatus::Draft,
                        author: None,
                        kind: CaseKind::Overlay,
                        overrides: BTreeMap::from([("src.Q".into(), "not-a-valid-expr @@".into())]),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                        muted_gates: BTreeMap::new(),
                        active_counts: BTreeMap::new(),
                        added_cards: vec![],
                        added_links: vec![],
                    },
                },
                Command::SetActiveCases {
                    case_ids: vec!["bad-ov".into()],
                },
            ],
        })
        .unwrap();

        // Advance src revision so prov-stale becomes stale
        eng.apply_batch(&CommandBatch {
            expected_revision: eng.revision(),
            summary: None,
            commands: vec![Command::PatchTabLines {
                card_id: "src".into(),
                tab_id: "default".into(),
                lines: vec!["Q = 110 ± 10 W".into()],
            }],
        })
        .unwrap();

        // Seed plugin cache with an SVG artifact for card `plug`
        let mut plugins = PluginResultStore::new();
        let resolved =
            manifold_eval::resolve_plugin_card_inputs(eng.document(), "plug", None, &plugins)
                .unwrap();
        let svg_b64 = encode_base64(
            br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>"#,
        );
        plugins.insert(
            resolved.input_hash,
            PluginEvalResponse {
                outputs: BTreeMap::from([(
                    "stress".into(),
                    Value::Scalar {
                        value: 50e6,
                        unit: "Pa".into(),
                        absolute: false,
                    },
                )]),
                artifacts: vec![PluginArtifact {
                    name: "stress_map.svg".into(),
                    mime: "image/svg+xml".into(),
                    data_base64: svg_b64,
                }],
                warnings: vec![],
            },
        );

        let html = export_workspace_with_plugins(
            eng.document(),
            eng.assets(),
            &plugins,
            ExportFormat::Html,
            None,
        )
        .unwrap();

        assert!(html.contains("@media print"));
        assert!(html.contains("break-inside: avoid"));
        assert!(html.contains(".toolbar { display: none !important; }"));
        assert!(html.contains("Reviewed at PDR milestone"));
        assert!(html.contains("Case Errors"));
        assert!(html.contains("Stale Provenance Links"));
        assert!(html.contains("prov-stale"));
        assert!(html.contains("Spec Card"));
        assert!(html.contains("3σ"));
        assert!(html.contains("P05"));
        assert!(html.contains("P95"));
        assert!(html.contains("data:image/png;base64,"));
        assert!(html.contains("data:image/svg+xml;base64,"));
        assert!(html.contains("stress_map.svg"));
        assert!(!html.contains("http://"));
        assert!(!html.contains("https://"));
    }
}
