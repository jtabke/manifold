//! Self-contained browser Markdown & CSV workspace exporters (zero `manifold-cli` dependency,
//! zero domain hardcoding). All budgets, rollups, gates, and symbols are derived dynamically
//! from `Document`, `SymbolMeta`, and `EvaluatedSnapshot`.

use std::fmt::Write as _;

use manifold_protocol::{
    Card, CardStatus, CaseKind, CaseStatus, CompareRowKind, Document, EvaluatedSnapshot,
    MultiplicityScale, RollupKind, SymbolLock, TabFidelity, Value,
};
use manifold_units::{format_parseable, Quantity};

/// Render a domain-agnostic Markdown design-review report from `doc` and its evaluated snapshot.
pub(crate) fn render_markdown(doc: &Document, snap: &EvaluatedSnapshot) -> String {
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

    // Collect cards in deterministic order (base document cards + any overlay-added cards).
    let cards_in_order = collect_cards_for_export(doc, snap);

    // Gates & Margins
    let _ = writeln!(out, "## Gates & Margins");
    let _ = writeln!(out);
    let has_gates = cards_in_order
        .iter()
        .any(|(cid, _)| snap.cards.get(*cid).is_some_and(|ce| !ce.gates.is_empty()));
    if !has_gates {
        let _ = writeln!(out, "_No gates defined._");
    } else {
        let _ = writeln!(
            out,
            "| Card | ID | Gate | Status | Actual | Bound | Margin | Fail Prob |"
        );
        let _ = writeln!(out, "| --- | --- | --- | --- | ---: | ---: | ---: | ---: |");
        for (cid, card) in &cards_in_order {
            let Some(ce) = snap.cards.get(*cid) else {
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
    if cards_in_order.is_empty() {
        let _ = writeln!(out, "_No cards in workspace._");
    } else {
        for (cid, card) in &cards_in_order {
            let ce = snap.cards.get(*cid);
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
                        let scale_by = sym_meta.map(|m| scale_str(m.scale_by)).unwrap_or("none");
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

/// Render a spreadsheet-ready RFC-4180 CSV table with proper affine temperature (`°C`/`°F`)
/// conversion so the numeric `value` column always matches the reported `unit` column.
pub(crate) fn render_csv(doc: &Document, snap: &EvaluatedSnapshot) -> String {
    let mut out = String::new();
    let _ = writeln!(
        out,
        "card_id,card_name,tags,muted,entry_type,symbol,value,unit,formatted,pass,margin_pct,rollup,lock"
    );

    let cards_in_order = collect_cards_for_export(doc, snap);
    for (cid, card) in cards_in_order {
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
                } => {
                    let (reading, unit_label) = absolute_safe_reading(*value, unit, *absolute);
                    (format_csv_number(reading), unit_label)
                }
                Value::Ensemble {
                    nominal,
                    unit,
                    absolute,
                    ..
                } => {
                    let (reading, unit_label) = absolute_safe_reading(*nominal, unit, *absolute);
                    (format_csv_number(reading), unit_label)
                }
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

/// Convert an SI value stored in `Value::Scalar` / `Value::Ensemble` to the numeric reading
/// corresponding to `unit`. For affine absolute temperatures (`absolute == true`), `si_value`
/// is stored in Kelvin while `unit` is typically `"°C"`, so subtracting `273.15` ensures
/// `(value, unit)` is physically consistent (e.g. `25,°C` instead of `298.15,°C`).
fn absolute_safe_reading(si_value: f64, unit: &str, absolute: bool) -> (f64, &str) {
    if absolute {
        let trimmed = unit.trim();
        let (converted, label) = match trimmed {
            "°F" | "degF" => ((si_value - 273.15) * 9.0 / 5.0 + 32.0, "°F"),
            "K" => (si_value, "K"),
            "" | "°C" | "degC" => (si_value - 273.15, "°C"),
            other => (si_value - 273.15, other),
        };
        let clean = if converted.abs() <= 1e-12 {
            0.0
        } else {
            converted
        };
        (clean, label)
    } else {
        let clean = if si_value == 0.0 { 0.0 } else { si_value };
        (clean, unit)
    }
}

/// Format a finite float cleanly (12 significant digits ASCII, stripping trailing zeros and
/// IEEE-754 Kelvin roundtrip dust like `-40.00000000000003` -> `-40`).
fn format_csv_number(v: f64) -> String {
    if !v.is_finite() {
        return String::new();
    }
    let clean = if v == 0.0 { 0.0 } else { v };
    format_parseable(Quantity::scalar(clean))
}

fn collect_cards_for_export<'a>(
    doc: &'a Document,
    snap: &EvaluatedSnapshot,
) -> Vec<(&'a str, &'a Card)> {
    let mut cards: Vec<(&'a str, &'a Card)> = doc
        .cards
        .iter()
        .map(|(cid, c)| (cid.as_str(), c))
        .collect();

    // Include any overlay-added cards active in this snapshot that aren't in the base document.
    for active_id in &snap.active_cases {
        if let Some(kase) = doc.cases.iter().find(|c| &c.id == active_id) {
            for added in &kase.added_cards {
                if !cards.iter().any(|(cid, _)| *cid == added.id.as_str()) {
                    cards.push((added.id.as_str(), added));
                }
            }
        }
    }
    cards
}

fn md_escape(s: &str) -> String {
    s.replace('|', "\\|").replace('\n', " ")
}

fn csv_escape(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

fn case_status_str(status: CaseStatus) -> &'static str {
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
