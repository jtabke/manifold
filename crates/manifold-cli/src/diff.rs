//! Semantic Engineering Git Diff (`manifold diff <base> <head> [--format md|text|html|json]`).
//!
//! Compares two Manifold workspaces (`base` vs `head`) across:
//! - Structural graph changes (added/removed/modified Cards, Links, and Cases)
//! - Enforced gate transitions (`regressed`, `fixed`, `shifted`, `added`, `removed`)
//! - Constraint coverage and load-bearing warnings for both snapshots
//! - Rolled-up budget deltas (derived dynamically from `CompareMatrix` rollups / `SymbolMeta`)
//! - Provenance staleness regressions (`stale_links_before` -> `stale_links_after`)
//!
//! Zero domain hardcoding: all budgets, gates, and symbols are derived dynamically from
//! `Document`, `SymbolMeta`, and `EvaluatedSnapshot`.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use clap::ValueEnum;
use manifold_eval::{evaluate_document_with_plugins, PluginResultStore};
use manifold_protocol::{
    Card, CardStatus, Case, CaseKind, CompareRowKind, Document, EvaluatedSnapshot,
    GateEval, GateTier, Link, LinkAnchor, LinkKind, LoadBearingItem, RollupKind, Value,
};
use manifold_units::{display, parse_unit_expression, Dimension, Quantity};
use serde::Serialize;

use crate::export::{case_status_str, html_escape, md_escape};

/// Margin change threshold (in percentage points) to report a `shifted` gate transition.
const MARGIN_SHIFT_EPS_PCT: f64 = 0.05;

/// Output format for `manifold diff`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, ValueEnum)]
pub enum DiffFormat {
    Md,
    Text,
    Html,
    Json,
}

/// Top-level semantic engineering diff report between two workspaces.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDiffReport {
    pub base_doc_id: String,
    pub head_doc_id: String,
    pub base_revision: u64,
    pub head_revision: u64,
    pub structural: StructuralDiff,
    pub gate_transitions: Vec<GateTransition>,
    pub budget_deltas: Vec<BudgetDelta>,
    pub coverage_before: GateCoverage,
    pub coverage_after: GateCoverage,
    pub stale_links_before: usize,
    pub stale_links_after: usize,
    pub has_regressions: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GateCoverage {
    ungrounded_hard_gates: u32,
    muted_gates: u32,
    muted_gate_details: Vec<String>,
    top_load_bearing: Vec<LoadBearingItem>,
}

impl GateCoverage {
    fn from_snapshot(snap: &EvaluatedSnapshot) -> Self {
        let mut muted_gate_details = Vec::new();
        for (id, card) in &snap.cards {
            for gate in card.gates.iter().filter(|g| g.muted) {
                muted_gate_details.push(format!("{id} · {} ({:?})", gate.raw, gate.visual_grade));
            }
        }
        Self {
            ungrounded_hard_gates: snap.ungrounded_hard_gates,
            muted_gates: snap.muted_gates,
            muted_gate_details,
            top_load_bearing: snap.load_bearing.iter().take(5).cloned().collect(),
        }
    }

    fn warnings(&self) -> impl Iterator<Item = String> + '_ {
        self.muted_gate_details
            .iter()
            .map(|s| format!("Muted · {s}"))
            .chain(self.top_load_bearing.iter().map(|item| {
                format!(
                    "Load-bearing · {} ({}) · {} — {}",
                    item.card_name, item.card_id, item.raw, item.reason
                )
            }))
    }
}

/// Structural changes across Cards, Links, and Cases.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StructuralDiff {
    pub added_cards: Vec<CardDiffSummary>,
    pub removed_cards: Vec<CardDiffSummary>,
    pub modified_cards: Vec<ModifiedCard>,
    pub added_links: Vec<LinkDiffSummary>,
    pub removed_links: Vec<LinkDiffSummary>,
    pub added_cases: Vec<CaseDiffSummary>,
    pub removed_cases: Vec<CaseDiffSummary>,
    pub modified_cases: Vec<ModifiedCase>,
}

impl StructuralDiff {
    pub fn is_empty(&self) -> bool {
        self.added_cards.is_empty()
            && self.removed_cards.is_empty()
            && self.modified_cards.is_empty()
            && self.added_links.is_empty()
            && self.removed_links.is_empty()
            && self.added_cases.is_empty()
            && self.removed_cases.is_empty()
            && self.modified_cases.is_empty()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardDiffSummary {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModifiedCard {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub changes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkDiffSummary {
    pub id: String,
    pub from: String,
    pub to: String,
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaseDiffSummary {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModifiedCase {
    pub id: String,
    pub name: String,
    pub summary: String,
    pub changes: Vec<String>,
}

/// Classification of a gate's transition from `base` to `head`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GateTransitionStatus {
    Regressed,
    Fixed,
    Shifted,
    Added,
    Removed,
}

impl GateTransitionStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Regressed => "regressed",
            Self::Fixed => "fixed",
            Self::Shifted => "shifted",
            Self::Added => "added",
            Self::Removed => "removed",
        }
    }
}

/// One gate whose pass/fail status, presence, or margin changed between `base` and `head`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GateTransition {
    pub card_id: String,
    pub card_name: String,
    pub raw: String,
    pub before_pass: Option<bool>,
    pub after_pass: Option<bool>,
    pub before_margin_pct: Option<f64>,
    pub after_margin_pct: Option<f64>,
    pub status: GateTransitionStatus,
}

/// Delta for one dynamically rolled-up system budget between `base` and `head`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BudgetDelta {
    pub symbol: String,
    pub before_formatted: String,
    pub after_formatted: String,
    pub delta_pct: Option<f64>,
}

/// Evaluate `base` and `head` documents (optionally under specific `case_ids`) and compute
/// a deterministic semantic engineering diff report.
#[allow(dead_code)]
pub fn compute_workspace_diff(
    base: &Document,
    head: &Document,
    case_ids: Option<&[String]>,
) -> WorkspaceDiffReport {
    compute_workspace_diff_with_plugins(base, head, case_ids, &PluginResultStore::default())
}

/// Evaluate `base` and `head` documents with pre-evaluated `plugins` and compute
/// a deterministic semantic engineering diff report.
pub fn compute_workspace_diff_with_plugins(
    base: &Document,
    head: &Document,
    case_ids: Option<&[String]>,
    plugins: &PluginResultStore,
) -> WorkspaceDiffReport {
    let base_snap = evaluate_document_with_plugins(base, case_ids, plugins);
    let head_snap = evaluate_document_with_plugins(head, case_ids, plugins);

    let structural = compute_structural_diff(base, head);
    let gate_transitions = compute_gate_transitions(base, &base_snap, head, &head_snap);
    let budget_deltas = compute_budget_deltas(base, &base_snap, head, &head_snap, case_ids);

    let stale_links_before = base_snap.stale_links.len();
    let stale_links_after = head_snap.stale_links.len();

    let has_gate_regression = gate_transitions.iter().any(|t| {
        t.status == GateTransitionStatus::Regressed
            || (t.status == GateTransitionStatus::Added && t.after_pass == Some(false))
    });
    let has_stale_regression = stale_links_after > stale_links_before;
    let has_regressions = has_gate_regression || has_stale_regression;

    WorkspaceDiffReport {
        base_doc_id: base.id.clone(),
        head_doc_id: head.id.clone(),
        base_revision: base.revision,
        head_revision: head.revision,
        structural,
        gate_transitions,
        budget_deltas,
        coverage_before: GateCoverage::from_snapshot(&base_snap),
        coverage_after: GateCoverage::from_snapshot(&head_snap),
        stale_links_before,
        stale_links_after,
        has_regressions,
    }
}

/// Render a `WorkspaceDiffReport` to Markdown, plain text, self-contained HTML, or JSON.
pub fn render_diff(report: &WorkspaceDiffReport, format: DiffFormat) -> Result<String, String> {
    match format {
        DiffFormat::Md => Ok(render_markdown(report)),
        DiffFormat::Text => Ok(render_text(report)),
        DiffFormat::Html => Ok(render_html(report)),
        DiffFormat::Json => serde_json::to_string_pretty(report).map_err(|e| e.to_string()),
    }
}

fn compute_structural_diff(base: &Document, head: &Document) -> StructuralDiff {
    let mut diff = StructuralDiff::default();

    // Cards
    for (cid, head_card) in &head.cards {
        match base.cards.get(cid) {
            None => diff.added_cards.push(CardDiffSummary {
                id: cid.clone(),
                name: head_card.name.clone(),
            }),
            Some(base_card) => {
                let changes = summarize_card_changes(base_card, head_card);
                if !changes.is_empty() {
                    let summary = changes.join("; ");
                    diff.modified_cards.push(ModifiedCard {
                        id: cid.clone(),
                        name: head_card.name.clone(),
                        summary,
                        changes,
                    });
                }
            }
        }
    }
    for (cid, base_card) in &base.cards {
        if !head.cards.contains_key(cid) {
            diff.removed_cards.push(CardDiffSummary {
                id: cid.clone(),
                name: base_card.name.clone(),
            });
        }
    }

    // Links
    for (lid, head_link) in &head.links {
        if !base.links.contains_key(lid) {
            diff.added_links.push(link_summary(head_link));
        }
    }
    for (lid, base_link) in &base.links {
        if !head.links.contains_key(lid) {
            diff.removed_links.push(link_summary(base_link));
        }
    }

    // Cases (indexed deterministically by CaseId)
    let base_cases: BTreeMap<&str, &Case> =
        base.cases.iter().map(|c| (c.id.as_str(), c)).collect();
    let head_cases: BTreeMap<&str, &Case> =
        head.cases.iter().map(|c| (c.id.as_str(), c)).collect();

    for (cid, head_case) in &head_cases {
        match base_cases.get(cid) {
            None => diff.added_cases.push(CaseDiffSummary {
                id: (*cid).to_string(),
                name: head_case.name.clone(),
            }),
            Some(base_case) => {
                let changes = summarize_case_changes(base_case, head_case);
                if !changes.is_empty() {
                    let summary = changes.join("; ");
                    diff.modified_cases.push(ModifiedCase {
                        id: (*cid).to_string(),
                        name: head_case.name.clone(),
                        summary,
                        changes,
                    });
                }
            }
        }
    }
    for (cid, base_case) in &base_cases {
        if !head_cases.contains_key(cid) {
            diff.removed_cases.push(CaseDiffSummary {
                id: (*cid).to_string(),
                name: base_case.name.clone(),
            });
        }
    }

    diff
}

fn summarize_card_changes(base: &Card, head: &Card) -> Vec<String> {
    let mut changes = Vec::new();

    if base.name != head.name {
        changes.push(format!("renamed '{}' -> '{}'", base.name, head.name));
    }
    if base.muted != head.muted {
        changes.push(format!("muted: {} -> {}", base.muted, head.muted));
    }
    if (base.count - head.count).abs() > f64::EPSILON {
        changes.push(format!("count: {} -> {}", base.count, head.count));
    }
    if base.active_count != head.active_count {
        changes.push(format!(
            "activeCount: {} -> {}",
            fmt_opt_f64(base.active_count),
            fmt_opt_f64(head.active_count)
        ));
    }
    if base.parent_id != head.parent_id {
        changes.push(format!(
            "parent: {} -> {}",
            base.parent_id.as_deref().unwrap_or("none"),
            head.parent_id.as_deref().unwrap_or("none")
        ));
    }
    if base.tags != head.tags {
        changes.push(format!(
            "tags: [{}] -> [{}]",
            base.tags.join(", "),
            head.tags.join(", ")
        ));
    }

    // Model layer (tabs, lines, active_tab, symbols, iterative)
    match (&base.model, &head.model) {
        (None, Some(_)) => changes.push("model layer added".to_string()),
        (Some(_), None) => changes.push("model layer removed".to_string()),
        (Some(bm), Some(hm)) => {
            if bm.active_tab != hm.active_tab {
                changes.push(format!("activeTab: {} -> {}", bm.active_tab, hm.active_tab));
            }
            if bm.iterative != hm.iterative {
                changes.push(format!("iterative: {} -> {}", bm.iterative, hm.iterative));
            }

            let base_tabs: BTreeMap<&str, &manifold_protocol::Tab> =
                bm.tabs.iter().map(|t| (t.id.as_str(), t)).collect();
            let head_tabs: BTreeMap<&str, &manifold_protocol::Tab> =
                hm.tabs.iter().map(|t| (t.id.as_str(), t)).collect();

            for (tid, ht) in &head_tabs {
                match base_tabs.get(tid) {
                    None => changes.push(format!("tab '{}' added", ht.name)),
                    Some(bt) => {
                        if bt.name != ht.name {
                            changes.push(format!("tab renamed '{}' -> '{}'", bt.name, ht.name));
                        }
                        if bt.fidelity != ht.fidelity {
                            changes.push(format!("tab '{}' fidelity changed", ht.name));
                        }
                        if bt.lines != ht.lines {
                            let (added, removed) = count_line_diff(&bt.lines, &ht.lines);
                            changes.push(format!(
                                "tab '{}' lines changed (+{added}/-{removed})",
                                ht.name
                            ));
                        }
                        if bt.note != ht.note {
                            changes.push(format!("tab '{}' note changed", ht.name));
                        }
                    }
                }
            }
            for (tid, bt) in &base_tabs {
                if !head_tabs.contains_key(tid) {
                    changes.push(format!("tab '{}' removed", bt.name));
                }
            }

            if bm.gates != hm.gates {
                let keys: BTreeSet<_> = bm
                    .gates
                    .keys()
                    .chain(hm.gates.keys())
                    .filter(|key| bm.gates.get(*key) != hm.gates.get(*key))
                    .map(String::as_str)
                    .collect();
                changes.push(format!(
                    "gate metadata: {}",
                    keys.into_iter().collect::<Vec<_>>().join(", ")
                ));
            }
            if bm.symbols != hm.symbols {
                let mut sym_keys: BTreeSet<&str> = BTreeSet::new();
                sym_keys.extend(bm.symbols.keys().map(String::as_str));
                sym_keys.extend(hm.symbols.keys().map(String::as_str));
                let changed_syms: Vec<&str> = sym_keys
                    .into_iter()
                    .filter(|k| bm.symbols.get(*k) != hm.symbols.get(*k))
                    .collect();
                if !changed_syms.is_empty() {
                    changes.push(format!("symbol metadata: {}", changed_syms.join(", ")));
                }
            }
        }
        (None, None) => {}
    }

    if base.data != head.data {
        changes.push("data layer changed".to_string());
    }
    if base.visual != head.visual {
        changes.push("visual layer changed".to_string());
    }

    changes
}

fn count_line_diff(before: &[String], after: &[String]) -> (usize, usize) {
    let mut before_counts: BTreeMap<&str, usize> = BTreeMap::new();
    for line in before {
        *before_counts.entry(line.as_str()).or_insert(0) += 1;
    }
    let mut after_counts: BTreeMap<&str, usize> = BTreeMap::new();
    for line in after {
        *after_counts.entry(line.as_str()).or_insert(0) += 1;
    }

    let mut all_lines: BTreeSet<&str> = BTreeSet::new();
    all_lines.extend(before_counts.keys().copied());
    all_lines.extend(after_counts.keys().copied());

    let mut added = 0usize;
    let mut removed = 0usize;
    for line in all_lines {
        let b = before_counts.get(line).copied().unwrap_or(0);
        let a = after_counts.get(line).copied().unwrap_or(0);
        if a > b {
            added += a - b;
        } else if b > a {
            removed += b - a;
        }
    }
    (added, removed)
}

fn summarize_case_changes(base: &Case, head: &Case) -> Vec<String> {
    let mut changes = Vec::new();
    if base.name != head.name {
        changes.push(format!("renamed '{}' -> '{}'", base.name, head.name));
    }
    if base.status != head.status {
        changes.push(format!(
            "status: {} -> {}",
            case_status_str(base.status),
            case_status_str(head.status)
        ));
    }
    if base.kind != head.kind {
        changes.push(format!(
            "kind: {} -> {}",
            case_kind_str(&base.kind),
            case_kind_str(&head.kind)
        ));
    }
    if base.overrides != head.overrides {
        let mut keys: BTreeSet<&str> = BTreeSet::new();
        keys.extend(base.overrides.keys().map(String::as_str));
        keys.extend(head.overrides.keys().map(String::as_str));
        let changed: Vec<&str> = keys
            .into_iter()
            .filter(|k| base.overrides.get(*k) != head.overrides.get(*k))
            .collect();
        changes.push(format!("overrides: {}", changed.join(", ")));
    }
    if base.tab_selections != head.tab_selections {
        changes.push("tab selections changed".to_string());
    }
    if base.muted_cards != head.muted_cards {
        changes.push("muted cards changed".to_string());
    }
    if base.muted_gates != head.muted_gates {
        changes.push("muted gates changed".to_string());
    }
    if base.active_counts != head.active_counts {
        changes.push("active counts changed".to_string());
    }
    if base.added_cards != head.added_cards {
        changes.push("overlay cards changed".to_string());
    }
    if base.added_links != head.added_links {
        changes.push("overlay links changed".to_string());
    }
    changes
}

fn link_summary(link: &Link) -> LinkDiffSummary {
    let kind = match &link.kind {
        LinkKind::Flow { label } => match label {
            Some(lbl) if !lbl.is_empty() => format!("flow ({lbl})"),
            _ => "flow".to_string(),
        },
        LinkKind::Provenance { intent, .. } => {
            if intent.is_empty() {
                "provenance".to_string()
            } else {
                format!("provenance ({intent})")
            }
        }
    };
    LinkDiffSummary {
        id: link.id.clone(),
        from: format_anchor(&link.from),
        to: format_anchor(&link.to),
        kind,
    }
}

fn format_anchor(anchor: &LinkAnchor) -> String {
    match anchor {
        LinkAnchor::Card { card_id } => card_id.clone(),
        LinkAnchor::Symbol { card_id, symbol } => format!("{card_id}.{symbol}"),
        LinkAnchor::Region { card_id, page, .. } => format!("{card_id}@p{page}"),
    }
}

fn compute_gate_transitions(
    base_doc: &Document,
    base_snap: &EvaluatedSnapshot,
    head_doc: &Document,
    head_snap: &EvaluatedSnapshot,
) -> Vec<GateTransition> {
    let base_gates = collect_gate_map(base_snap);
    let head_gates = collect_gate_map(head_snap);

    let mut all_keys: BTreeSet<(String, String, usize)> = BTreeSet::new();
    all_keys.extend(base_gates.keys().cloned());
    all_keys.extend(head_gates.keys().cloned());

    let mut transitions = Vec::new();
    for key in all_keys {
        let before = base_gates.get(&key).copied();
        let after = head_gates.get(&key).copied();

        let status = match (before, after) {
            (Some(b), Some(a)) => {
                if b.pass && !a.pass {
                    GateTransitionStatus::Regressed
                } else if !b.pass && a.pass {
                    GateTransitionStatus::Fixed
                } else if margins_differ(b.margin_pct, a.margin_pct) {
                    GateTransitionStatus::Shifted
                } else {
                    continue;
                }
            }
            (None, Some(_)) => GateTransitionStatus::Added,
            (Some(_), None) => GateTransitionStatus::Removed,
            (None, None) => continue,
        };

        let (card_id, raw, _) = key;
        let card_name = head_doc
            .cards
            .get(&card_id)
            .or_else(|| base_doc.cards.get(&card_id))
            .map(|c| c.name.clone())
            .unwrap_or_else(|| card_id.clone());

        transitions.push(GateTransition {
            card_id,
            card_name,
            raw,
            before_pass: before.map(|g| g.pass),
            after_pass: after.map(|g| g.pass),
            before_margin_pct: before.and_then(|g| g.margin_pct),
            after_margin_pct: after.and_then(|g| g.margin_pct),
            status,
        });
    }

    // Order regressions and new failing gates first for immediate PR visibility.
    transitions.sort_by(|a, b| {
        gate_sort_rank(a)
            .cmp(&gate_sort_rank(b))
            .then_with(|| a.card_id.cmp(&b.card_id))
            .then_with(|| a.raw.cmp(&b.raw))
    });

    transitions
}

fn gate_sort_rank(t: &GateTransition) -> u8 {
    match t.status {
        GateTransitionStatus::Regressed => 0,
        GateTransitionStatus::Added if t.after_pass == Some(false) => 1,
        GateTransitionStatus::Fixed => 2,
        GateTransitionStatus::Shifted => 3,
        GateTransitionStatus::Added => 4,
        GateTransitionStatus::Removed => 5,
    }
}

fn collect_gate_map(snap: &EvaluatedSnapshot) -> BTreeMap<(String, String, usize), &GateEval> {
    let mut map = BTreeMap::new();
    for (cid, ce) in &snap.cards {
        let mut seen_counts: BTreeMap<&str, usize> = BTreeMap::new();
        for g in &ce.gates {
            let occ = seen_counts.entry(g.raw.as_str()).or_insert(0);
            *occ += 1;
            // Keep occurrence identity even when a duplicate is muted or advisory.
            if g.muted || g.tier != GateTier::Hard {
                continue;
            }
            map.insert((cid.clone(), g.raw.clone(), *occ), g);
        }
    }
    map
}

fn margins_differ(before: Option<f64>, after: Option<f64>) -> bool {
    match (before, after) {
        (Some(b), Some(a)) => (a - b).abs() >= MARGIN_SHIFT_EPS_PCT,
        (None, None) => false,
        _ => true,
    }
}

fn compute_budget_deltas(
    base_doc: &Document,
    base_snap: &EvaluatedSnapshot,
    head_doc: &Document,
    head_snap: &EvaluatedSnapshot,
    case_ids: Option<&[String]>,
) -> Vec<BudgetDelta> {
    let base_rollups = extract_rollups(base_doc, base_snap, case_ids);
    let head_rollups = extract_rollups(head_doc, head_snap, case_ids);

    let mut all_symbols: BTreeSet<String> = BTreeSet::new();
    all_symbols.extend(base_rollups.keys().cloned());
    all_symbols.extend(head_rollups.keys().cloned());

    let mut deltas = Vec::with_capacity(all_symbols.len());
    for symbol in all_symbols {
        let before = base_rollups.get(&symbol);
        let after = head_rollups.get(&symbol);

        let before_formatted = before
            .map(|(fmt, _)| fmt.clone())
            .unwrap_or_else(|| "—".to_string());
        let after_formatted = after
            .map(|(fmt, _)| fmt.clone())
            .unwrap_or_else(|| "—".to_string());

        let delta_pct = match (before.and_then(|(_, v)| *v), after.and_then(|(_, v)| *v)) {
            (Some(b), Some(a)) if b.abs() >= 1e-15 => Some(((a - b) / b.abs()) * 100.0),
            _ => None,
        };

        deltas.push(BudgetDelta {
            symbol,
            before_formatted,
            after_formatted,
            delta_pct,
        });
    }

    deltas
}

/// Extract dynamically rolled-up budgets from `CompareMatrix` (`CompareRowKind::Rollup`),
/// falling back to direct `SymbolMeta.rollup` aggregation when a workspace has no Cases
/// (and thus an empty `CompareMatrix`).
fn extract_rollups(
    doc: &Document,
    snap: &EvaluatedSnapshot,
    case_ids: Option<&[String]>,
) -> BTreeMap<String, (String, Option<f64>)> {
    let mut out = BTreeMap::new();

    if !snap.compare_matrix.columns.is_empty() {
        let col_idx = select_compare_column_index(snap, case_ids);
        for row in &snap.compare_matrix.rows {
            if row.kind != CompareRowKind::Rollup {
                continue;
            }
            if let Some(cell) = row.cells.get(col_idx) {
                out.insert(row.label.clone(), (cell.formatted.clone(), cell.value));
            }
        }
    }

    if !out.is_empty() {
        return out;
    }

    // Fallback for caseless workspaces: aggregate directly from `SymbolMeta.rollup`,
    // partitioning by dimensional compatibility so mismatched units are never summed.
    type RollupMember = (String, Quantity, String);
    type RollupGroupKey = (String, u8, [u64; 8], bool);
    type RollupGroupVal = (RollupKind, Vec<RollupMember>);
    let mut groups: BTreeMap<RollupGroupKey, RollupGroupVal> = BTreeMap::new();
    for (cid, card) in &doc.cards {
        if card.muted {
            continue;
        }
        let Some(ce) = snap.cards.get(cid) else {
            continue;
        };
        if matches!(ce.status, CardStatus::Muted) {
            continue;
        }
        let Some(model) = &card.model else {
            continue;
        };
        for (sym, meta) in &model.symbols {
            let Some(kind) = meta.rollup else {
                continue;
            };
            let Some(se) = ce.symbols.get(sym) else {
                continue;
            };
            let (val, unit, absolute) = match &se.value {
                Value::Scalar {
                    value,
                    unit,
                    absolute,
                } => (*value, unit.clone(), *absolute),
                Value::Ensemble {
                    nominal,
                    unit,
                    absolute,
                    ..
                } => (*nominal, unit.clone(), *absolute),
                _ => continue,
            };
            let dim = dimension_for_unit(&unit, absolute);
            let qty = Quantity {
                value: val,
                dimension: dim,
                absolute,
            };
            let tag = match kind {
                RollupKind::Sum => 0,
                RollupKind::Max => 1,
                RollupKind::Min => 2,
            };
            let dim_key = dim.normalized().0.map(|e| {
                let clean = if e.abs() <= 1e-12 { 0.0 } else { e };
                clean.to_bits()
            });
            groups
                .entry((sym.clone(), tag, dim_key, absolute))
                .or_insert_with(|| (kind, Vec::new()))
                .1
                .push((cid.clone(), qty, unit));
        }
    }

    // Track whether a (sym, kind) pair appears with more than one compatible dimension group
    let mut multi_dim_counts: BTreeMap<(String, u8), usize> = BTreeMap::new();
    for ((sym, tag, _, _), (_, members)) in &groups {
        let distinct_cards: BTreeSet<&str> = members.iter().map(|m| m.0.as_str()).collect();
        if distinct_cards.len() >= 2 {
            *multi_dim_counts.entry((sym.clone(), *tag)).or_insert(0) += 1;
        }
    }

    for ((sym, tag, _, absolute), (kind, members)) in groups {
        let distinct_cards: BTreeSet<&str> = members.iter().map(|m| m.0.as_str()).collect();
        if distinct_cards.len() < 2 {
            continue;
        }
        let mut acc: Option<Quantity> = None;
        let mut unit_str = String::new();
        let mut compatible = true;
        for (_, qty, unit) in &members {
            if unit_str.is_empty() {
                unit_str = unit.clone();
            }
            acc = match (kind, acc) {
                (_, None) => Some(*qty),
                (RollupKind::Sum, Some(prev)) => match prev.checked_add(*qty) {
                    Ok(sum) => Some(sum),
                    Err(_) => {
                        compatible = false;
                        break;
                    }
                },
                (RollupKind::Max, Some(prev)) => {
                    if !prev.dimension.same(qty.dimension) || prev.absolute != qty.absolute {
                        compatible = false;
                        break;
                    }
                    Some(if qty.value > prev.value { *qty } else { prev })
                }
                (RollupKind::Min, Some(prev)) => {
                    if !prev.dimension.same(qty.dimension) || prev.absolute != qty.absolute {
                        compatible = false;
                        break;
                    }
                    Some(if qty.value < prev.value { *qty } else { prev })
                }
            };
        }
        if !compatible {
            continue;
        }
        if let Some(total) = acc {
            let formatted = format_rollup_quantity(total.value, &unit_str, absolute);
            let prefix = match kind {
                RollupKind::Sum => "Total",
                RollupKind::Max => "Max",
                RollupKind::Min => "Min",
            };
            let label = if multi_dim_counts.get(&(sym.clone(), tag)).copied().unwrap_or(0) > 1
                && !unit_str.is_empty()
            {
                format!("{prefix} {sym} ({unit_str})")
            } else {
                format!("{prefix} {sym}")
            };
            let numeric = if absolute { None } else { Some(total.value) };
            out.insert(label, (formatted, numeric));
        }
    }

    out
}

fn dimension_for_unit(unit: &str, absolute: bool) -> Dimension {
    let trimmed = unit.trim();
    if absolute || matches!(trimmed, "°C" | "degC" | "°F" | "degF") {
        return Dimension::TEMPERATURE;
    }
    if trimmed.is_empty() || trimmed == "1" {
        return Dimension::SCALAR;
    }
    parse_unit_expression(trimmed)
        .map(|q| q.dimension)
        .unwrap_or(Dimension::SCALAR)
}

fn select_compare_column_index(snap: &EvaluatedSnapshot, case_ids: Option<&[String]>) -> usize {
    if let Some(req) = case_ids.and_then(|ids| ids.first()) {
        if let Some(idx) = snap
            .compare_matrix
            .columns
            .iter()
            .position(|c| c.case_id == *req)
        {
            return idx;
        }
    }
    if let Some(active) = snap.active_cases.first() {
        if let Some(idx) = snap
            .compare_matrix
            .columns
            .iter()
            .position(|c| c.case_id == *active)
        {
            return idx;
        }
    }
    0
}

fn format_rollup_quantity(value: f64, unit: &str, absolute: bool) -> String {
    let trimmed = unit.trim();
    if absolute || matches!(trimmed, "°C" | "degC" | "°F" | "degF") {
        let q = Quantity {
            value,
            dimension: Dimension::TEMPERATURE,
            absolute: true,
        };
        return display(q, None);
    }
    if let Ok(parsed) = parse_unit_expression(trimmed) {
        let q = Quantity {
            value,
            dimension: parsed.dimension,
            absolute: false,
        };
        return display(q, None);
    }
    if trimmed.is_empty() || trimmed == "1" {
        format!("{value:.4}")
    } else {
        format!("{value:.4} {trimmed}")
    }
}

fn coverage_lines(report: &WorkspaceDiffReport) -> Vec<String> {
    let (base, head) = (&report.coverage_before, &report.coverage_after);
    let mut lines = vec![
        format!(
            "Ungrounded hard gates: {} -> {}",
            base.ungrounded_hard_gates, head.ungrounded_hard_gates
        ),
        format!("Muted gates: {} -> {}", base.muted_gates, head.muted_gates),
    ];
    for (label, coverage) in [("Base", base), ("Head", head)] {
        lines.extend(
            coverage
                .warnings()
                .map(|warning| format!("{label} · {warning}")),
        );
    }
    lines
}

fn render_text(report: &WorkspaceDiffReport) -> String {
    let status = if report.has_regressions {
        "REGRESSION"
    } else {
        "PASS"
    };
    let mut out = format!(
        "Manifold Engineering Diff: {status}\n{} (rev {}) -> {} (rev {})\nStale provenance links: {} -> {}\n",
        report.base_doc_id, report.base_revision, report.head_doc_id, report.head_revision,
        report.stale_links_before, report.stale_links_after
    );
    for line in coverage_lines(report) {
        let _ = writeln!(out, "{line}");
    }
    for g in &report.gate_transitions {
        let _ = writeln!(
            out,
            "{} · {} ({}) · {} · {} -> {} · {}",
            g.status.as_str(),
            g.card_name,
            g.card_id,
            g.raw,
            fmt_pass_opt(g.before_pass),
            fmt_pass_opt(g.after_pass),
            fmt_margin_transition(g.before_margin_pct, g.after_margin_pct)
        );
    }
    for b in &report.budget_deltas {
        let _ = write!(
            out,
            "{}: {} -> {}",
            b.symbol, b.before_formatted, b.after_formatted
        );
        if let Some(delta) = b.delta_pct {
            let _ = write!(out, " ({delta:+.1}%)");
        }
        out.push('\n');
    }
    let s = &report.structural;
    for (label, cards) in [("Added", &s.added_cards), ("Removed", &s.removed_cards)] {
        for c in cards {
            let _ = writeln!(out, "{label} card {} ({})", c.name, c.id);
        }
    }
    for c in &s.modified_cards {
        let _ = writeln!(out, "Modified card {} ({}): {}", c.name, c.id, c.summary);
    }
    for (label, links) in [("Added", &s.added_links), ("Removed", &s.removed_links)] {
        for l in links {
            let _ = writeln!(
                out,
                "{label} link {}: {} -> {} ({})",
                l.id, l.from, l.to, l.kind
            );
        }
    }
    for (label, cases) in [("Added", &s.added_cases), ("Removed", &s.removed_cases)] {
        for c in cases {
            let _ = writeln!(out, "{label} case {} ({})", c.name, c.id);
        }
    }
    for c in &s.modified_cases {
        let _ = writeln!(out, "Modified case {} ({}): {}", c.name, c.id, c.summary);
    }
    out
}

fn render_markdown(report: &WorkspaceDiffReport) -> String {
    let mut out = String::new();
    let status_label = if report.has_regressions {
        "REGRESSION"
    } else {
        "PASS"
    };

    let _ = writeln!(out, "# Manifold Engineering Diff: {status_label}");
    let _ = writeln!(out);
    let _ = writeln!(out, "| Property | Base | Head |");
    let _ = writeln!(out, "| --- | --- | --- |");
    let _ = writeln!(
        out,
        "| Document | `{}` (rev `{}`) | `{}` (rev `{}`) |",
        md_escape(&report.base_doc_id),
        report.base_revision,
        md_escape(&report.head_doc_id),
        report.head_revision
    );
    let _ = writeln!(
        out,
        "| Stale Provenance Links | {} | {} |",
        report.stale_links_before, report.stale_links_after
    );
    let _ = writeln!(
        out,
        "| Gate Transitions | {} total | Status: **{status_label}** |",
        report.gate_transitions.len()
    );
    let _ = writeln!(out);

    let _ = writeln!(out, "## Constraint Coverage\n");
    for line in coverage_lines(report) {
        let _ = writeln!(out, "- {}", md_escape(&line).replace('<', "&lt;"));
    }
    let _ = writeln!(out);

    // Gate Transitions
    let _ = writeln!(out, "## Enforced Gate Transitions");
    let _ = writeln!(out);
    if report.gate_transitions.is_empty() {
        let _ = writeln!(out, "_No gate transitions._");
    } else {
        let _ = writeln!(
            out,
            "| Status | Card | Gate | Before | After | Margin |"
        );
        let _ = writeln!(out, "| --- | --- | --- | --- | --- | ---: |");
        for gt in &report.gate_transitions {
            let _ = writeln!(
                out,
                "| **{}** | {} (`{}`) | `{}` | {} | {} | {} |",
                gt.status.as_str().to_uppercase(),
                md_escape(&gt.card_name),
                md_escape(&gt.card_id),
                md_escape(&gt.raw),
                fmt_pass_opt(gt.before_pass),
                fmt_pass_opt(gt.after_pass),
                fmt_margin_transition(gt.before_margin_pct, gt.after_margin_pct)
            );
        }
    }
    let _ = writeln!(out);

    // Budget Deltas
    let _ = writeln!(out, "## Budget Deltas");
    let _ = writeln!(out);
    if report.budget_deltas.is_empty() {
        let _ = writeln!(out, "_No rolled-up budget deltas._");
    } else {
        let _ = writeln!(out, "| Budget | Before | After | Delta |");
        let _ = writeln!(out, "| --- | ---: | ---: | ---: |");
        for bd in &report.budget_deltas {
            let delta = bd
                .delta_pct
                .map(|d| format!("{d:+.1}%"))
                .unwrap_or_else(|| "—".to_string());
            let _ = writeln!(
                out,
                "| {} | {} | {} | {} |",
                md_escape(&bd.symbol),
                md_escape(&bd.before_formatted),
                md_escape(&bd.after_formatted),
                delta
            );
        }
    }
    let _ = writeln!(out);

    // Structural Changes
    let _ = writeln!(out, "## Structural Changes");
    let _ = writeln!(out);
    if report.structural.is_empty() {
        let _ = writeln!(out, "_No structural changes._");
    } else {
        for c in &report.structural.added_cards {
            let _ = writeln!(
                out,
                "- **Added card** {} (`{}`)",
                md_escape(&c.name),
                md_escape(&c.id)
            );
        }
        for c in &report.structural.removed_cards {
            let _ = writeln!(
                out,
                "- **Removed card** {} (`{}`)",
                md_escape(&c.name),
                md_escape(&c.id)
            );
        }
        for c in &report.structural.modified_cards {
            let _ = writeln!(
                out,
                "- **Modified card** {} (`{}`): {}",
                md_escape(&c.name),
                md_escape(&c.id),
                md_escape(&c.summary)
            );
        }
        for l in &report.structural.added_links {
            let _ = writeln!(
                out,
                "- **Added link** `{}` ({} -> {}, {})",
                md_escape(&l.id),
                md_escape(&l.from),
                md_escape(&l.to),
                md_escape(&l.kind)
            );
        }
        for l in &report.structural.removed_links {
            let _ = writeln!(
                out,
                "- **Removed link** `{}` ({} -> {}, {})",
                md_escape(&l.id),
                md_escape(&l.from),
                md_escape(&l.to),
                md_escape(&l.kind)
            );
        }
        for c in &report.structural.added_cases {
            let _ = writeln!(
                out,
                "- **Added case** {} (`{}`)",
                md_escape(&c.name),
                md_escape(&c.id)
            );
        }
        for c in &report.structural.removed_cases {
            let _ = writeln!(
                out,
                "- **Removed case** {} (`{}`)",
                md_escape(&c.name),
                md_escape(&c.id)
            );
        }
        for c in &report.structural.modified_cases {
            let _ = writeln!(
                out,
                "- **Modified case** {} (`{}`): {}",
                md_escape(&c.name),
                md_escape(&c.id),
                md_escape(&c.summary)
            );
        }
    }

    out
}

fn render_html(report: &WorkspaceDiffReport) -> String {
    let status_label = if report.has_regressions {
        "REGRESSION"
    } else {
        "PASS"
    };
    let status_cls = if report.has_regressions {
        "fail"
    } else {
        "pass"
    };

    let base_id = html_escape(&report.base_doc_id);
    let head_id = html_escape(&report.head_doc_id);

    let mut coverage_html = String::new();
    for line in coverage_lines(report) {
        let _ = write!(coverage_html, "<li>{}</li>", html_escape(&line));
    }

    // Gate transitions HTML
    let mut gates_html = String::new();
    if report.gate_transitions.is_empty() {
        gates_html.push_str("<div class=\"empty-state\">No gate transitions.</div>");
    } else {
        gates_html.push_str(
            "<div class=\"table-wrap\"><table><thead><tr>\
             <th>Status</th><th>Card</th><th>Gate</th><th>Before</th><th>After</th><th class=\"num\">Margin</th>\
             </tr></thead><tbody>",
        );
        for gt in &report.gate_transitions {
            let pill_cls = match gt.status {
                GateTransitionStatus::Regressed => "fail",
                GateTransitionStatus::Added if gt.after_pass == Some(false) => "fail",
                GateTransitionStatus::Fixed => "pass",
                GateTransitionStatus::Shifted => "warn",
                GateTransitionStatus::Added | GateTransitionStatus::Removed => "neutral",
            };
            let _ = write!(
                gates_html,
                "<tr>\
                   <td><span class=\"pill {pill_cls}\">{}</span></td>\
                   <td>{} <code class=\"muted\">{}</code></td>\
                   <td class=\"mono\">{}</td>\
                   <td>{}</td>\
                   <td>{}</td>\
                   <td class=\"num mono\">{}</td>\
                 </tr>",
                html_escape(&gt.status.as_str().to_uppercase()),
                html_escape(&gt.card_name),
                html_escape(&gt.card_id),
                html_escape(&gt.raw),
                html_escape(fmt_pass_opt(gt.before_pass)),
                html_escape(fmt_pass_opt(gt.after_pass)),
                html_escape(&fmt_margin_transition(
                    gt.before_margin_pct,
                    gt.after_margin_pct
                )),
            );
        }
        gates_html.push_str("</tbody></table></div>");
    }

    // Budget deltas HTML
    let mut budgets_html = String::new();
    if report.budget_deltas.is_empty() {
        budgets_html.push_str("<div class=\"empty-state\">No rolled-up budget deltas.</div>");
    } else {
        budgets_html.push_str(
            "<div class=\"table-wrap\"><table><thead><tr>\
             <th>Budget</th><th class=\"num\">Before</th><th class=\"num\">After</th><th class=\"num\">Delta</th>\
             </tr></thead><tbody>",
        );
        for bd in &report.budget_deltas {
            let delta = bd
                .delta_pct
                .map(|d| format!("{d:+.1}%"))
                .unwrap_or_else(|| "—".to_string());
            let _ = write!(
                budgets_html,
                "<tr><td><strong>{}</strong></td><td class=\"num mono\">{}</td><td class=\"num mono\">{}</td><td class=\"num mono\">{}</td></tr>",
                html_escape(&bd.symbol),
                html_escape(&bd.before_formatted),
                html_escape(&bd.after_formatted),
                html_escape(&delta),
            );
        }
        budgets_html.push_str("</tbody></table></div>");
    }

    // Structural changes HTML
    let mut struct_html = String::new();
    if report.structural.is_empty() {
        struct_html.push_str("<div class=\"empty-state\">No structural changes.</div>");
    } else {
        struct_html.push_str("<ul class=\"change-list\">");
        for c in &report.structural.added_cards {
            let _ = write!(
                struct_html,
                "<li><span class=\"pill pass\">ADDED CARD</span> {} <code>{}</code></li>",
                html_escape(&c.name),
                html_escape(&c.id)
            );
        }
        for c in &report.structural.removed_cards {
            let _ = write!(
                struct_html,
                "<li><span class=\"pill fail\">REMOVED CARD</span> {} <code>{}</code></li>",
                html_escape(&c.name),
                html_escape(&c.id)
            );
        }
        for c in &report.structural.modified_cards {
            let _ = write!(
                struct_html,
                "<li><span class=\"pill warn\">MODIFIED CARD</span> {} <code>{}</code> — {}</li>",
                html_escape(&c.name),
                html_escape(&c.id),
                html_escape(&c.summary)
            );
        }
        for l in &report.structural.added_links {
            let _ = write!(
                struct_html,
                "<li><span class=\"pill pass\">ADDED LINK</span> <code>{}</code> ({} &rarr; {}, {})</li>",
                html_escape(&l.id),
                html_escape(&l.from),
                html_escape(&l.to),
                html_escape(&l.kind)
            );
        }
        for l in &report.structural.removed_links {
            let _ = write!(
                struct_html,
                "<li><span class=\"pill fail\">REMOVED LINK</span> <code>{}</code> ({} &rarr; {}, {})</li>",
                html_escape(&l.id),
                html_escape(&l.from),
                html_escape(&l.to),
                html_escape(&l.kind)
            );
        }
        for c in &report.structural.added_cases {
            let _ = write!(
                struct_html,
                "<li><span class=\"pill pass\">ADDED CASE</span> {} <code>{}</code></li>",
                html_escape(&c.name),
                html_escape(&c.id)
            );
        }
        for c in &report.structural.removed_cases {
            let _ = write!(
                struct_html,
                "<li><span class=\"pill fail\">REMOVED CASE</span> {} <code>{}</code></li>",
                html_escape(&c.name),
                html_escape(&c.id)
            );
        }
        for c in &report.structural.modified_cases {
            let _ = write!(
                struct_html,
                "<li><span class=\"pill warn\">MODIFIED CASE</span> {} <code>{}</code> — {}</li>",
                html_escape(&c.name),
                html_escape(&c.id),
                html_escape(&c.summary)
            );
        }
        struct_html.push_str("</ul>");
    }

    let stale_cls = if report.stale_links_after > report.stale_links_before {
        "fail"
    } else if report.stale_links_after > 0 {
        "warn"
    } else {
        "neutral"
    };

    format!(
        r##"<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Manifold Engineering Diff — {status_label}</title>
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
.page {{ max-width: 1120px; margin: 0 auto; padding: 24px 20px 56px; }}
.header {{
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 22px;
}}
.header h1 {{ margin: 0 0 4px; font-size: 21px; font-weight: 600; letter-spacing: -0.01em; }}
.header-sub {{ color: var(--muted); font-size: 13px; }}
.kpi-row {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }}
.pill {{
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-variant-numeric: tabular-nums;
}}
.pill.pass {{ color: var(--pass); border-color: var(--pass); background: var(--pass-bg); }}
.pill.fail {{ color: var(--fail); border-color: var(--fail); background: var(--fail-bg); }}
.pill.warn {{ color: var(--warn); border-color: var(--warn); background: var(--warn-bg); }}
.pill.neutral {{ color: var(--muted); }}
section {{ margin-bottom: 24px; }}
section h2 {{ font-size: 15px; font-weight: 600; margin: 0 0 10px; }}
.table-wrap {{
  overflow-x: auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
}}
table {{ width: 100%; border-collapse: collapse; }}
th, td {{
  padding: 9px 12px;
  text-align: left;
  border-bottom: 1px solid var(--border);
}}
thead th {{
  background: var(--surface-alt);
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}}
tbody tr:last-child td {{ border-bottom: none; }}
.num {{ text-align: right; font-variant-numeric: tabular-nums; }}
.mono, code {{
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
}}
.muted {{ color: var(--muted); }}
.empty-state {{
  padding: 14px 16px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  color: var(--muted);
}}
.change-list {{
  list-style: none;
  margin: 0;
  padding: 10px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
}}
.change-list li {{
  padding: 6px 0;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}}
.change-list li:last-child {{ border-bottom: none; }}
</style>
</head>
<body>
<main class="page">
  <header class="header">
    <div>
      <h1>Manifold Engineering Diff</h1>
      <div class="header-sub">
        Base: <code>{base_id}</code> (rev {base_rev}) &rarr; Head: <code>{head_id}</code> (rev {head_rev})
      </div>
    </div>
    <div class="kpi-row">
      <span class="pill {status_cls}">{status_label}</span>
      <span class="pill neutral">{gate_count} Gate Transitions</span>
      <span class="pill {stale_cls}">Stale Links: {stale_before} &rarr; {stale_after}</span>
    </div>
  </header>
  <section>
    <h2>Constraint Coverage</h2>
    <ul class="change-list">{coverage_html}</ul>
  </section>
  <section>
    <h2>Enforced Gate Transitions</h2>
    {gates_html}
  </section>
  <section>
    <h2>Budget Deltas</h2>
    {budgets_html}
  </section>
  <section>
    <h2>Structural Changes</h2>
    {struct_html}
  </section>
</main>
</body>
</html>
"##,
        base_rev = report.base_revision,
        head_rev = report.head_revision,
        gate_count = report.gate_transitions.len(),
        stale_before = report.stale_links_before,
        stale_after = report.stale_links_after,
    )
}

fn fmt_opt_f64(v: Option<f64>) -> String {
    v.map(|x| format!("{x}"))
        .unwrap_or_else(|| "none".to_string())
}

fn fmt_pass_opt(pass: Option<bool>) -> &'static str {
    match pass {
        Some(true) => "PASS",
        Some(false) => "FAIL",
        None => "—",
    }
}

fn fmt_margin_transition(before: Option<f64>, after: Option<f64>) -> String {
    match (before, after) {
        (Some(b), Some(a)) => format!("{b:+.1}% -> {a:+.1}%"),
        (Some(b), None) => format!("{b:+.1}% -> —"),
        (None, Some(a)) => format!("— -> {a:+.1}%"),
        (None, None) => "—".to_string(),
    }
}

fn case_kind_str(kind: &CaseKind) -> String {
    match kind {
        CaseKind::Overlay => "overlay".to_string(),
        CaseKind::Sequence { steps } => format!("sequence ({} steps)", steps.len()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{
        default_planes, CaseStatus, ModelLayer, Rect, SymbolMeta, Tab, TabFidelity,
    };

    fn make_card(
        id: &str,
        name: &str,
        lines: Vec<&str>,
        symbols: BTreeMap<String, SymbolMeta>,
    ) -> Card {
        Card {
            id: id.to_string(),
            parent_id: None,
            name: name.to_string(),
            revision: 1,
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: 240.0,
                height: 160.0,
            },
            planes: default_planes(),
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
                    lines: lines.into_iter().map(str::to_string).collect(),
                    note: None,
                }],
                active_tab: "main".to_string(),
                symbols,
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: Vec::new(),
            metadata: BTreeMap::new(),
        }
    }

    fn make_doc(id: &str, revision: u64, cards: Vec<Card>, cases: Vec<Case>) -> Document {
        let mut card_map = BTreeMap::new();
        for c in cards {
            card_map.insert(c.id.clone(), c);
        }
        let active_cases = cases.first().map(|c| vec![c.id.clone()]).unwrap_or_default();
        Document {
            id: id.to_string(),
            revision,
            cards: card_map,
            links: BTreeMap::new(),
            cases,
            active_cases,
            assets: BTreeMap::new(),
            metadata: BTreeMap::new(),
        }
    }

    fn nominal_case() -> Case {
        Case {
            id: "nom".to_string(),
            name: "Nominal".to_string(),
            status: CaseStatus::Adopted,
            author: None,
            kind: CaseKind::Overlay,
            overrides: BTreeMap::new(),
            tab_selections: BTreeMap::new(),
            muted_cards: Vec::new(),
            muted_gates: BTreeMap::new(),
            active_counts: BTreeMap::new(),
            added_cards: Vec::new(),
            added_links: Vec::new(),
        }
    }

    #[test]
    fn coverage_shows_lost_citation_and_muted_wall_without_changing_equations() {
        let mut card = make_card(
            "c",
            "Limit",
            vec!["x = 9", "x <= 10", "x >= 5"],
            BTreeMap::new(),
        );
        let wall = manifold_protocol::GateMeta {
            provenance: Some(manifold_protocol::Provenance::Cited {
                reference: "Fixture range".into(),
            }),
            ..Default::default()
        };
        card.model.as_mut().unwrap().gates =
            BTreeMap::from([("x<=".into(), wall.clone()), ("x>=".into(), wall)]);
        let base = make_doc("review", 1, vec![card], vec![nominal_case()]);
        let mut head = base.clone();
        head.cards
            .get_mut("c")
            .unwrap()
            .model
            .as_mut()
            .unwrap()
            .gates
            .remove("x<=");
        head.cases[0]
            .muted_gates
            .insert("c".into(), vec!["x>=".into()]);
        let report = compute_workspace_diff(&base, &head, None);
        let json = serde_json::to_value(&report).unwrap();
        assert_eq!(json["coverageBefore"]["ungroundedHardGates"], 0);
        assert_eq!(json["coverageAfter"]["ungroundedHardGates"], 1);
        assert_eq!(json["coverageBefore"]["mutedGates"], 0);
        assert_eq!(json["coverageAfter"]["mutedGates"], 1);
        assert_eq!(json["coverageAfter"]["topLoadBearing"][0]["gateKey"], "x<=");
        assert!(report.structural.modified_cards[0].summary.contains("x<="));
        assert!(report.structural.modified_cases[0]
            .summary
            .contains("muted gates"));
        for format in [DiffFormat::Md, DiffFormat::Text, DiffFormat::Html] {
            let rendered = render_diff(&report, format).unwrap();
            assert!(rendered.contains("Ungrounded hard gates: 0 -"));
            assert!(rendered.contains("Muted gates: 0 -"));
            assert!(rendered.contains("Head · Muted · c") && rendered.contains("(Wall)"));
            assert!(rendered.contains("Head · Load-bearing · Limit (c)"));
        }
        let reverse = compute_workspace_diff(&head, &base, None);
        assert!(render_text(&reverse).contains("Base · Load-bearing · Limit (c)"));
        assert!(reverse.coverage_after.top_load_bearing.is_empty());

        let model = head.cards.get_mut("c").unwrap().model.as_mut().unwrap();
        model.tabs[0].lines.push("x >= 12".into());
        model.gates.entry("x>=#2".into()).or_default().tier = GateTier::Target;
        let advisory = compute_workspace_diff(&base, &head, None);
        assert!(!advisory.has_regressions);
        assert_eq!(advisory.gate_transitions, report.gate_transitions);
    }

    #[test]
    fn detects_pass_to_fail_regression_and_renders_all_formats() {
        let base = make_doc(
            "ws-base",
            1,
            vec![make_card(
                "c1",
                "Stage A",
                vec!["x = 80 N", "x <= 100 N"],
                BTreeMap::new(),
            )],
            vec![nominal_case()],
        );
        let head = make_doc(
            "ws-head",
            2,
            vec![make_card(
                "c1",
                "Stage A",
                vec!["x = 120 N", "x <= 100 N"],
                BTreeMap::new(),
            )],
            vec![nominal_case()],
        );

        let report = compute_workspace_diff(&base, &head, None);
        assert!(report.has_regressions);
        assert_eq!(report.gate_transitions.len(), 1);
        let gt = &report.gate_transitions[0];
        assert_eq!(gt.status, GateTransitionStatus::Regressed);
        assert_eq!(gt.before_pass, Some(true));
        assert_eq!(gt.after_pass, Some(false));
        assert!(gt.before_margin_pct.unwrap() > 0.0);
        assert!(gt.after_margin_pct.unwrap() < 0.0);

        assert_eq!(report.structural.modified_cards.len(), 1);
        assert!(report.structural.modified_cards[0]
            .summary
            .contains("lines changed"));

        let md = render_diff(&report, DiffFormat::Md).unwrap();
        assert!(md.contains("# Manifold Engineering Diff: REGRESSION"));
        assert!(md.contains("**REGRESSED**"));
        assert!(md.contains("x <= 100 N"));

        let html = render_diff(&report, DiffFormat::Html).unwrap();
        assert!(html.contains("<!DOCTYPE html>"));
        assert!(html.contains("REGRESSION"));
        assert!(html.contains("x &lt;= 100 N"));

        let json_str = render_diff(&report, DiffFormat::Json).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&json_str).unwrap();
        assert_eq!(parsed["hasRegressions"], true);
        assert_eq!(parsed["gateTransitions"][0]["status"], "regressed");
        assert_eq!(parsed["baseRevision"], 1);
        assert_eq!(parsed["headRevision"], 2);
    }

    #[test]
    fn detects_fail_to_pass_fix_without_regression() {
        let base = make_doc(
            "ws",
            1,
            vec![make_card(
                "c1",
                "Node 1",
                vec!["v = 120 m/s", "v <= 100 m/s"],
                BTreeMap::new(),
            )],
            vec![nominal_case()],
        );
        let head = make_doc(
            "ws",
            2,
            vec![make_card(
                "c1",
                "Node 1",
                vec!["v = 90 m/s", "v <= 100 m/s"],
                BTreeMap::new(),
            )],
            vec![nominal_case()],
        );

        let report = compute_workspace_diff(&base, &head, None);
        assert!(!report.has_regressions);
        assert_eq!(report.gate_transitions.len(), 1);
        assert_eq!(
            report.gate_transitions[0].status,
            GateTransitionStatus::Fixed
        );
        assert_eq!(report.gate_transitions[0].before_pass, Some(false));
        assert_eq!(report.gate_transitions[0].after_pass, Some(true));

        let md = render_diff(&report, DiffFormat::Md).unwrap();
        assert!(md.contains("# Manifold Engineering Diff: PASS"));
        assert!(md.contains("**FIXED**"));
    }

    #[test]
    fn computes_budget_deltas_from_compare_matrix_rollups() {
        let mut syms = BTreeMap::new();
        syms.insert(
            "val".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Sum),
                ..Default::default()
            },
        );

        let base = make_doc(
            "budget-ws",
            1,
            vec![
                make_card("a", "Unit A", vec!["val = 100 N"], syms.clone()),
                make_card("b", "Unit B", vec!["val = 100 N"], syms.clone()),
            ],
            vec![nominal_case()],
        );
        let head = make_doc(
            "budget-ws",
            2,
            vec![
                make_card("a", "Unit A", vec!["val = 150 N"], syms.clone()),
                make_card("b", "Unit B", vec!["val = 100 N"], syms),
            ],
            vec![nominal_case()],
        );

        let report = compute_workspace_diff(&base, &head, None);
        assert!(!report.has_regressions);
        assert_eq!(report.budget_deltas.len(), 1);
        let bd = &report.budget_deltas[0];
        assert_eq!(bd.symbol, "Total val");
        let pct = bd.delta_pct.expect("delta_pct should be computed");
        assert!((pct - 25.0).abs() < 1e-6, "expected +25.0%, got {pct}");

        let md = render_diff(&report, DiffFormat::Md).unwrap();
        assert!(md.contains("Total val"));
        assert!(md.contains("+25.0%"));
    }

    #[test]
    fn flags_new_failing_gate_and_new_stale_link_as_regressions() {
        let mut base = make_doc(
            "stale-ws",
            1,
            vec![
                make_card("src", "Source", vec!["a = 10 m"], BTreeMap::new()),
                make_card("dst", "Target", vec!["b = 5 m"], BTreeMap::new()),
            ],
            vec![nominal_case()],
        );
        base.links.insert(
            "l1".to_string(),
            Link {
                id: "l1".to_string(),
                from: LinkAnchor::Card {
                    card_id: "src".to_string(),
                },
                to: LinkAnchor::Card {
                    card_id: "dst".to_string(),
                },
                kind: LinkKind::Provenance {
                    pinned_revision: 1,
                    intent: "spec".to_string(),
                },
                muted: false,
                waypoints: Vec::new(),
            },
        );

        let mut head = base.clone();
        head.revision = 2;
        head.cards.get_mut("src").unwrap().revision = 2;

        let stale_report = compute_workspace_diff(&base, &head, None);
        assert_eq!(stale_report.stale_links_before, 0);
        assert_eq!(stale_report.stale_links_after, 1);
        assert!(stale_report.has_regressions);

        // Also verify a newly added failing gate triggers has_regressions
        let mut head_new_fail = base.clone();
        head_new_fail.revision = 3;
        head_new_fail
            .cards
            .get_mut("dst")
            .unwrap()
            .model
            .as_mut()
            .unwrap()
            .tabs[0]
            .lines
            .push("b >= 20 m".to_string());

        let new_gate_report = compute_workspace_diff(&base, &head_new_fail, None);
        assert!(new_gate_report.has_regressions);
        assert_eq!(new_gate_report.gate_transitions.len(), 1);
        assert_eq!(
            new_gate_report.gate_transitions[0].status,
            GateTransitionStatus::Added
        );
        assert_eq!(new_gate_report.gate_transitions[0].after_pass, Some(false));
    }

    #[test]
    fn html_escapes_untrusted_card_names_and_handles_structural_changes() {
        let base = make_doc(
            "sec",
            1,
            vec![make_card("c1", "Old Card", vec!["k = 1"], BTreeMap::new())],
            vec![],
        );
        let head = make_doc(
            "sec",
            2,
            vec![make_card(
                "c2",
                "<script>alert(\"xss\")</script>",
                vec!["k = 2"],
                BTreeMap::new(),
            )],
            vec![nominal_case()],
        );

        let report = compute_workspace_diff(&base, &head, None);
        assert_eq!(report.structural.added_cards.len(), 1);
        assert_eq!(report.structural.removed_cards.len(), 1);
        assert_eq!(report.structural.added_cases.len(), 1);

        let html = render_diff(&report, DiffFormat::Html).unwrap();
        assert!(!html.contains("<script>alert"));
        assert!(html.contains("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
    }

    #[test]
    fn caseless_temperature_rollup_formats_celsius_and_guards_dimension_mismatch() {
        let mut max_temp_meta = BTreeMap::new();
        max_temp_meta.insert(
            "T_j".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Max),
                ..Default::default()
            },
        );
        let mut sum_meta = BTreeMap::new();
        sum_meta.insert(
            "val".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Sum),
                ..Default::default()
            },
        );
        let mut sum_temp_meta = BTreeMap::new();
        sum_temp_meta.insert(
            "T_sum".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Sum),
                ..Default::default()
            },
        );

        let base = make_doc(
            "caseless-base",
            1,
            vec![
                make_card("t1", "Hot A", vec!["T_j = 50 °C", "T_sum = 25 °C", "val = 10 kg"], {
                    let mut m = max_temp_meta.clone();
                    m.extend(sum_meta.clone());
                    m.extend(sum_temp_meta.clone());
                    m
                }),
                make_card("t2", "Hot B", vec!["T_j = 75 °C", "T_sum = 30 °C", "val = 5 m"], {
                    let mut m = max_temp_meta.clone();
                    m.extend(sum_meta.clone());
                    m.extend(sum_temp_meta.clone());
                    m
                }),
            ],
            vec![],
        );
        let head = make_doc(
            "caseless-head",
            2,
            vec![
                make_card("t1", "Hot A", vec!["T_j = 50 °C", "T_sum = 25 °C", "val = 10 kg"], {
                    let mut m = max_temp_meta.clone();
                    m.extend(sum_meta.clone());
                    m.extend(sum_temp_meta.clone());
                    m
                }),
                make_card("t2", "Hot B", vec!["T_j = 85 °C", "T_sum = 30 °C", "val = 5 m"], {
                    let mut m = max_temp_meta;
                    m.extend(sum_meta);
                    m.extend(sum_temp_meta);
                    m
                }),
            ],
            vec![],
        );

        let report = compute_workspace_diff(&base, &head, None);
        // Max T_j must format in °C (75 °C -> 85 °C), NOT 348.15 °C -> 358.15 °C!
        let temp_delta = report
            .budget_deltas
            .iter()
            .find(|b| b.symbol == "Max T_j")
            .expect("Max T_j rollup present");
        assert!(
            temp_delta.before_formatted.contains("75") && !temp_delta.before_formatted.contains("348"),
            "unexpected before_formatted: {}",
            temp_delta.before_formatted
        );
        assert!(
            temp_delta.after_formatted.contains("85") && !temp_delta.after_formatted.contains("358"),
            "unexpected after_formatted: {}",
            temp_delta.after_formatted
        );

        // Mismatched dimensions (`10 kg` + `5 m`) and summed absolute °C (`25 °C + 30 °C`) MUST NOT produce bogus rollups!
        assert!(
            !report.budget_deltas.iter().any(|b| b.symbol.contains("val")),
            "dimension-mismatched rollups must never be summed: {:?}",
            report.budget_deltas
        );
        assert!(
            !report.budget_deltas.iter().any(|b| b.symbol.contains("T_sum")),
            "absolute temperatures must never be summed: {:?}",
            report.budget_deltas
        );
    }
}
