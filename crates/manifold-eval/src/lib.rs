//! Reactive multi-physics evaluator for Manifold v2 (`Card + Link + Case`):
//! - Zero-ceremony symbol-to-symbol `Link`s with many-to-one bus aggregation (`Sum | Max | Min`)
//! - Correlated `Ensemble` evaluation for `±` uncertainty (zero dependency explosion!)
//! - `count` / `active_count` multiplicity scaling for N-1 contingencies
//! - Composable `Case` overlays & `Sequence` mission phase chains
//! - Tarjan SCC damped/accelerated solver for `iterative` coupled loops
//! - Quantized `PluginResultStore` (`CardStatus::PendingPlugin`)
//! - Pre-binned Canvas2D telemetry (`slack_ratio`, `fail_prob`, `sparkline`)

pub mod audit;
pub mod bound;
pub mod explore;
pub(crate) mod sketch;
pub mod tables;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use manifold_graph::GraphEngine;
use manifold_math::{
    has_uncertainty, is_comment_or_blank, parse_statement, references, solve_lines,
    solve_lines_draw, BinaryOp, Expr, Relation,
};
use manifold_protocol::{
    compute_tab_gate_keys, gate_key_symbol, ArtifactRef, BottleneckGate, Card, CardEval, CardId,
    CardStatus, CardTelemetry, Case, CaseId, CaseKind, Command, CommandBatch, CompareCell,
    CompareColumn, CompareMatrix, CompareRow, CompareRowKind, Document, EvaluatedSnapshot,
    GateDelta, GateEval, GateTier, GateVisualGrade, GroundingStatus, IssueSeverity, Link,
    LinkAnchor, LinkEval, LinkKind, LinkStatus, LoadBearingItem, LoadBearingKind, ModelLayer,
    MultiplicityScale, PluginEvalResponse, Proposal, ProposalDiff, Provenance, RollupKind,
    SemanticChange, StaleLink, SymbolEval, SymbolLock, SymbolRole, Tab, TabFidelity,
    ValidationIssue, Value,
};
use manifold_units::{
    display, display_in_unit, parse_unit_expression, reading_unit, unit_label, Dimension, Quantity,
};
use sha2::{Digest, Sha256};

pub use audit::{audit_constraints, audit_constraints_with_plugins};
pub use bound::{emit_lean_certificate, verify_bounds};
pub use explore::{
    adversarial_stress, adversarial_stress_with_plugins, back_solve, back_solve_with_plugins,
    calibrate, calibrate_with_plugins, feasible_map_2d, feasible_map_2d_with_plugins,
    feasible_map_3d, feasible_map_3d_with_plugins,
    pareto_explore, pareto_explore_configured, pareto_explore_with_plugins, sensitivity,
    solve_for, sweep, sweep_with_scale, variance_tornado, variance_tornado_with_plugins,
};

const ENSEMBLE_DRAWS: usize = 64;

/// Format a quantity using an explicit display unit from `SymbolMeta.unit` if dimensionally
/// compatible, falling back to automatic engineering formatting (`display`).
pub(crate) fn format_symbol_quantity(q: Quantity, preferred_unit: Option<&str>) -> String {
    if let Some(u) = preferred_unit.map(str::trim).filter(|u| !u.is_empty()) {
        if let Ok(s) = display_in_unit(q, u, None) {
            return s;
        }
    }
    display(q, None)
}

/// Content-addressed cache of out-of-process compute plugin results.
#[derive(Debug, Clone, Default)]
pub struct PluginResultStore {
    results: BTreeMap<String, PluginEvalResponse>,
}

impl PluginResultStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn insert(&mut self, input_hash: String, response: PluginEvalResponse) {
        self.results.insert(input_hash, response);
    }

    pub fn get(&self, input_hash: &str) -> Option<&PluginEvalResponse> {
        self.results.get(input_hash)
    }

    pub fn entries(&self) -> &BTreeMap<String, PluginEvalResponse> {
        &self.results
    }
}

/// Live resolved inputs for a `Card` whose active tab uses `TabFidelity::Plugin`.
#[derive(Debug, Clone)]
pub struct ResolvedPluginCard {
    pub plugin_id: String,
    pub case_key: String,
    pub input_hash: String,
    pub inputs: BTreeMap<String, Quantity>,
}

/// Resolve the live evaluated inputs and content hash for a compute-plugin Card.
pub fn resolve_plugin_card_inputs(
    doc: &Document,
    card_id: &str,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> Result<ResolvedPluginCard, String> {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let overlay = merge_cases(doc, active);
    let case_key = active.join("+");
    let card = doc
        .cards
        .get(card_id)
        .or_else(|| overlay.added_cards.iter().find(|c| c.id == card_id))
        .ok_or_else(|| format!("Card '{card_id}' not found."))?;
    let (_, tab) = active_tab_for_card(card, &overlay)
        .ok_or_else(|| format!("Card '{card_id}' has no active model tab."))?;
    let plugin_id = match &tab.fidelity {
        TabFidelity::Plugin { plugin_id } => plugin_id.clone(),
        _ => {
            return Err(format!(
                "Card '{card_id}' active tab '{}' is not a compute plugin tab.",
                tab.name
            ))
        }
    };

    // Run core evaluation to get all upstream evaluated symbol values.
    let internal = evaluate_with_ensemble(doc, active, None, plugins);
    let mut inputs: BTreeMap<String, Quantity> = BTreeMap::new();

    // 1. Incoming Flow Links FIRST (Local Literal < Flow Link < Case Override)
    let mut bus_buckets: BTreeMap<String, Vec<Quantity>> = BTreeMap::new();
    let eff_links = doc.links.values().chain(overlay.added_links.iter());
    for link in eff_links {
        if link.muted || !matches!(link.kind, LinkKind::Flow { .. }) || link.to.card_id() != card_id {
            continue;
        }
        let from_cid = link.from.card_id();
        if overlay.muted_cards.contains(from_cid)
            || doc.cards.get(from_cid).map(|c| c.muted).unwrap_or(false)
        {
            continue;
        }
        let LinkAnchor::Symbol { symbol: src_sym, .. } = &link.from else {
            continue;
        };
        let dst_sym = match &link.to {
            LinkAnchor::Symbol { symbol, .. } => symbol.as_str(),
            _ => src_sym.as_str(),
        };
        if let Some(&q) = internal
            .raw_card_values
            .get(from_cid)
            .and_then(|m| m.get(src_sym))
        {
            if let Some(expected_u) = card
                .model
                .as_ref()
                .and_then(|m| m.symbols.get(dst_sym))
                .and_then(|s| s.unit.as_deref())
            {
                if let Some((dst_dim, dst_abs)) = parse_unit_dim(expected_u) {
                    if !q.dimension.same(dst_dim) || q.absolute != dst_abs {
                        continue;
                    }
                }
            }
            bus_buckets.entry(dst_sym.to_string()).or_default().push(q);
        }
    }
    let model = card.model.as_ref();
    for (dst_sym, vals) in bus_buckets {
        let op = model
            .and_then(|m| m.symbols.get(&dst_sym))
            .and_then(|s| s.bus_op)
            .unwrap_or(RollupKind::Sum);
        let mut acc = vals[0];
        let mut ok = true;
        for &v in &vals[1..] {
            if !acc.dimension.same(v.dimension) || acc.absolute != v.absolute {
                ok = false;
                break;
            }
            match op {
                RollupKind::Sum => match acc.checked_add(v) {
                    Ok(s) => acc = s,
                    Err(_) => {
                        ok = false;
                        break;
                    }
                },
                RollupKind::Max if v.value > acc.value => acc = v,
                RollupKind::Min if v.value < acc.value => acc = v,
                _ => {}
            }
        }
        if ok {
            inputs.insert(dst_sym, acc);
        }
    }

    // 2. Case overrides (global, then card-scoped) take precedence over incoming Flow links
    let tab_refs = collect_tab_symbols(tab);
    for (sym, &q) in &overlay.global_overrides {
        if tab_refs.contains(sym) {
            inputs.insert(sym.clone(), q);
        }
    }
    if let Some(scoped) = overlay.scoped_overrides.get(card_id) {
        for (sym, &q) in scoped {
            inputs.insert(sym.clone(), q);
        }
    }

    // 3. Pre-solvable local input equations on the plugin card itself
    let numbered: Vec<(String, String)> = tab
        .lines
        .iter()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty())
        .map(|(i, l)| (i.to_string(), l.clone()))
        .collect();
    let local_solved = solve_lines(&numbered, &inputs);
    for (sym, q) in local_solved.values {
        inputs.entry(sym).or_insert(q);
    }

    let input_hash = plugin_input_hash(&plugin_id, &case_key, &inputs);
    Ok(ResolvedPluginCard {
        plugin_id,
        case_key,
        input_hash,
        inputs,
    })
}

/// Tolerance-quantized content hash (`1e-9` relative quantization prevents ULP jitter thrashing in SCCs).
pub fn plugin_input_hash(
    plugin_id: &str,
    case_key: &str,
    inputs: &BTreeMap<String, Quantity>,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(plugin_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(case_key.as_bytes());
    for (k, q) in inputs {
        hasher.update(b"\0");
        hasher.update(k.as_bytes());
        hasher.update(b"=");
        let quantized = format!("{:.9e}", q.value);
        hasher.update(quantized.as_bytes());
        for d in q.dimension.0 {
            hasher.update(d.to_bits().to_le_bytes());
        }
        hasher.update([u8::from(q.absolute)]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

pub(crate) struct InternalEval {
    pub(crate) snapshot: EvaluatedSnapshot,
    pub(crate) raw_card_values: BTreeMap<CardId, BTreeMap<String, Quantity>>,
    pub(crate) raw_display_units: BTreeMap<CardId, BTreeMap<String, String>>,
}

/// Fast hot-path evaluation for the active Case stack (skips `CompareMatrix`).
pub fn evaluate_active(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> EvaluatedSnapshot {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let mut internal = evaluate_with_ensemble(doc, active, None, plugins);
    sketch::evaluate_sketches(doc, active, &mut internal);
    internal.snapshot.stale_links = detect_stale_links(doc);
    internal.snapshot
}

/// Full evaluation (active Cases + Compare Matrix across all Cases + stale links).
pub fn evaluate_document(doc: &Document, case_ids: Option<&[CaseId]>) -> EvaluatedSnapshot {
    evaluate_document_with_plugins(doc, case_ids, &PluginResultStore::default())
}

pub fn evaluate_document_with_plugins(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> EvaluatedSnapshot {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let mut internal = evaluate_with_ensemble(doc, active, None, plugins);
    sketch::evaluate_sketches(doc, active, &mut internal);
    internal.snapshot.compare_matrix = evaluate_compare_matrix(doc, None, plugins);
    internal.snapshot.stale_links = detect_stale_links(doc);
    internal.snapshot
}

/// 60fps transient preview evaluation with temporary per-card overrides (zero Document/Undo mutation).
pub fn evaluate_with_overrides(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    transient_overrides: &BTreeMap<CardId, BTreeMap<String, Quantity>>,
    plugins: &PluginResultStore,
) -> EvaluatedSnapshot {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let mut internal = evaluate_core(doc, active, Some(transient_overrides), plugins, 0, 1);
    sketch::evaluate_sketches(doc, active, &mut internal);
    internal.snapshot.stale_links = detect_stale_links(doc);
    internal.snapshot
}

/// Stage a `CommandBatch` against `engine` without mutating it, returning a `Proposal`
/// with structural + semantic diffs, gate deltas, and validation issues.
pub fn prepare_edit(engine: &GraphEngine, batch: &CommandBatch) -> Proposal {
    prepare_edit_with_plugins(engine, batch, &PluginResultStore::default())
}

/// Stage a `CommandBatch` using cached compute plugin results.
pub fn prepare_edit_with_plugins(
    engine: &GraphEngine,
    batch: &CommandBatch,
    plugins: &PluginResultStore,
) -> Proposal {
    let base_revision = engine.revision();
    let proposal_id = compute_proposal_id(base_revision, batch);

    let (candidate_doc, mut apply_res) = match engine.simulate_batch(batch) {
        Ok(ok) => ok,
        Err(err) => {
            return Proposal {
                proposal_id,
                base_revision,
                batch: batch.clone(),
                aliases: BTreeMap::new(),
                diff: ProposalDiff::default(),
                gate_deltas: Vec::new(),
                issues: vec![ValidationIssue {
                    severity: IssueSeverity::Error,
                    code: "graph_error".to_string(),
                    message: err.to_string(),
                    card_id: None,
                    link_id: None,
                }],
                can_apply: false,
            };
        }
    };

    let before = evaluate_active(engine.document(), None, plugins);
    let after = evaluate_active(&candidate_doc, None, plugins);

    for (cid, c_after) in &after.cards {
        let c_before = before.cards.get(cid);
        for (sym, sv_after) in &c_after.symbols {
            let before_fmt = c_before
                .and_then(|c| c.symbols.get(sym))
                .map(|s| s.formatted.as_str());
            if before_fmt != Some(sv_after.formatted.as_str()) {
                apply_res
                    .diff
                    .semantic_changes
                    .push(SemanticChange::QuantityChanged {
                        card_id: cid.clone(),
                        symbol: sym.clone(),
                        before: before_fmt.map(ToString::to_string),
                        after: Some(sv_after.formatted.clone()),
                    });
            }
        }
    }

    let gate_deltas = compute_gate_deltas(&before, &after);
    let mut issues = Vec::new();
    let mut sacred_warned: BTreeSet<(String, String)> = BTreeSet::new();

    // 1. Enforce SymbolLock::Sacred on evaluated value changes
    for (cid, card) in &engine.document().cards {
        let Some(model) = &card.model else {
            continue;
        };
        for (sym, meta) in &model.symbols {
            if meta.lock != SymbolLock::Sacred {
                continue;
            }
            let before_sym = before.cards.get(cid).and_then(|c| c.symbols.get(sym));
            let after_sym = after.cards.get(cid).and_then(|c| c.symbols.get(sym));
            let changed = match (before_sym, after_sym) {
                (Some(bs), Some(as_)) => bs.formatted != as_.formatted,
                (Some(_), None) => true,
                _ => false,
            };
            if changed && sacred_warned.insert((cid.clone(), sym.clone())) {
                let b_txt = before_sym.map(|s| s.formatted.as_str()).unwrap_or("—");
                let a_txt = after_sym.map(|s| s.formatted.as_str()).unwrap_or("removed");
                issues.push(ValidationIssue {
                    severity: IssueSeverity::Warning,
                    code: "sacred_symbol_modified".to_string(),
                    message: format!(
                        "Sacred symbol '{sym}' on '{}' changed ({b_txt} -> {a_txt}).",
                        card.name
                    ),
                    card_id: Some(cid.clone()),
                    link_id: None,
                });
            }
        }
    }

    // 2. Enforce SymbolLock::Sacred on Case overrides staged in this batch (even for inactive Cases)
    for cmd in &batch.commands {
        if let Command::UpsertCase { case } = cmd {
            let existing_case = engine
                .document()
                .cases
                .iter()
                .find(|c| c.id == case.id);
            for (k, expr) in &case.overrides {
                let prev_expr = existing_case.and_then(|c| c.overrides.get(k));
                if prev_expr == Some(expr) {
                    continue;
                }
                if let Some((target_cid, sym)) = k.split_once('.') {
                    let is_sacred = engine
                        .document()
                        .cards
                        .get(target_cid)
                        .or_else(|| candidate_doc.cards.get(target_cid))
                        .and_then(|c| c.model.as_ref())
                        .and_then(|m| m.symbols.get(sym))
                        .is_some_and(|s| s.lock == SymbolLock::Sacred);
                    if is_sacred && sacred_warned.insert((target_cid.to_string(), sym.to_string()))
                    {
                        let card_name = engine
                            .document()
                            .cards
                            .get(target_cid)
                            .or_else(|| candidate_doc.cards.get(target_cid))
                            .map(|c| c.name.as_str())
                            .unwrap_or(target_cid);
                        issues.push(ValidationIssue {
                            severity: IssueSeverity::Warning,
                            code: "sacred_symbol_modified".to_string(),
                            message: format!(
                                "Case '{}' overrides sacred symbol '{sym}' on '{card_name}' to '{expr}'.",
                                case.name
                            ),
                            card_id: Some(target_cid.to_string()),
                            link_id: None,
                        });
                    }
                } else {
                    for (cid, card) in &engine.document().cards {
                        let is_sacred = card
                            .model
                            .as_ref()
                            .and_then(|m| m.symbols.get(k))
                            .is_some_and(|s| s.lock == SymbolLock::Sacred);
                        if is_sacred && sacred_warned.insert((cid.clone(), k.clone())) {
                            issues.push(ValidationIssue {
                                severity: IssueSeverity::Warning,
                                code: "sacred_symbol_modified".to_string(),
                                message: format!(
                                    "Case '{}' overrides sacred symbol '{k}' on '{}' to '{expr}'.",
                                    case.name, card.name
                                ),
                                card_id: Some(cid.clone()),
                                link_id: None,
                            });
                        }
                    }
                }
            }
        }
    }

    for link in &after.links {
        if !matches!(link.status, LinkStatus::Ok | LinkStatus::Muted) {
            issues.push(ValidationIssue {
                severity: IssueSeverity::Warning,
                code: format!("link_{:?}", link.status).to_lowercase(),
                message: link
                    .message
                    .clone()
                    .unwrap_or_else(|| format!("Link {} has status {:?}", link.link_id, link.status)),
                card_id: None,
                link_id: Some(link.link_id.clone()),
            });
        }
    }
    for (cid, c) in &after.cards {
        match &c.status {
            CardStatus::Error { message } => {
                issues.push(ValidationIssue {
                    severity: IssueSeverity::Warning,
                    code: "card_error".to_string(),
                    message: message.clone(),
                    card_id: Some(cid.clone()),
                    link_id: None,
                });
            }
            CardStatus::PendingPlugin {
                plugin_id,
                input_hash,
            } => {
                issues.push(ValidationIssue {
                    severity: IssueSeverity::Warning,
                    code: "pending_plugin".to_string(),
                    message: format!(
                        "Card awaits compute plugin '{plugin_id}' execution (hash {}).",
                        &input_hash[..input_hash.len().min(12)]
                    ),
                    card_id: Some(cid.clone()),
                    link_id: None,
                });
            }
            _ => {}
        }
        for (sym, sym_eval) in &c.symbols {
            if let Some(err) = &sym_eval.error {
                issues.push(ValidationIssue {
                    severity: IssueSeverity::Warning,
                    code: "symbol_unit_error".to_string(),
                    message: format!("Symbol {sym}: {err}"),
                    card_id: Some(cid.clone()),
                    link_id: None,
                });
            }
        }
        for (line_idx, msg) in &c.errors {
            issues.push(ValidationIssue {
                severity: IssueSeverity::Warning,
                code: "math_error".to_string(),
                message: format!("Line {}: {msg}", line_idx + 1),
                card_id: Some(cid.clone()),
                link_id: None,
            });
        }
        // Surface material tight-margin regression and epistemic guardrails on gates
        if let Some(c_before) = before.cards.get(cid) {
            for g_after in &c.gates {
                let prev_gate = c_before.gates.iter().find(|gb| {
                    (!g_after.gate_key.is_empty() && gb.gate_key == g_after.gate_key)
                        || gb.raw == g_after.raw
                });
                if let (true, Some(after_m)) = (g_after.pass, g_after.margin_pct) {
                    if let Some(before_m) = prev_gate.filter(|gb| gb.pass).and_then(|gb| gb.margin_pct)
                    {
                        if after_m < 5.0 && (before_m - after_m) > 1.0 {
                            issues.push(ValidationIssue {
                                severity: IssueSeverity::Warning,
                                code: "tight_gate_margin".to_string(),
                                message: format!(
                                    "Gate '{}' margin tightened from {:.1}% to {:.1}%.",
                                    g_after.raw, before_m, after_m
                                ),
                                card_id: Some(cid.clone()),
                                link_id: None,
                            });
                        }
                    }
                }
                // Guardrail 1: proposal introduces or tightens an ungrounded Hard gate
                if is_gate_enforced(g_after.tier, g_after.muted)
                    && g_after.grounding == GroundingStatus::Ungrounded
                {
                    let is_new_or_tightened = match prev_gate {
                        None => true,
                        Some(gb) => g_after
                            .margin_pct
                            .zip(gb.margin_pct)
                            .is_some_and(|(am, bm)| (bm - am) > 0.5),
                    };
                    if is_new_or_tightened {
                        issues.push(ValidationIssue {
                            severity: IssueSeverity::Warning,
                            code: "ungrounded_hard_gate".to_string(),
                            message: format!(
                                "Hard gate '{}' has no provenance or citation; verify before sizing around it.",
                                g_after.raw
                            ),
                            card_id: Some(cid.clone()),
                            link_id: None,
                        });
                    }
                }
                // Guardrail 2: proposal mutes or demotes a Verified Hard gate
                if let Some(gb) = prev_gate {
                    if gb.tier == GateTier::Hard
                        && !gb.muted
                        && gb.grounding == GroundingStatus::Verified
                        && (g_after.muted || g_after.tier != GateTier::Hard)
                    {
                        issues.push(ValidationIssue {
                            severity: IssueSeverity::Warning,
                            code: "verified_gate_muted".to_string(),
                            message: format!(
                                "Verified Hard gate '{}' was muted or demoted; confirm human authority before applying.",
                                g_after.raw
                            ),
                            card_id: Some(cid.clone()),
                            link_id: None,
                        });
                    }
                }
            }
        }
        // Guardrail 3: proposal modifies an environmental/operating Condition symbol
        if let (Some(card_before), Some(card_after)) =
            (engine.document().cards.get(cid), candidate_doc.cards.get(cid))
        {
            if let (Some(mb), Some(ma)) = (&card_before.model, &card_after.model) {
                for (sym, meta) in &mb.symbols {
                    if meta.role == SymbolRole::Condition {
                        let before_v = before
                            .cards
                            .get(cid)
                            .and_then(|ce| ce.symbols.get(sym))
                            .map(|s| s.formatted.as_str());
                        let after_v = c.symbols.get(sym).map(|s| s.formatted.as_str());
                        if before_v != after_v && ma.symbols.contains_key(sym) {
                            issues.push(ValidationIssue {
                                severity: IssueSeverity::Warning,
                                code: "condition_modified".to_string(),
                                message: format!(
                                    "Operating condition '{}' changed ({} -> {}); verify boundary condition rather than relaxing environment.",
                                    sym,
                                    before_v.unwrap_or("—"),
                                    after_v.unwrap_or("—")
                                ),
                                card_id: Some(cid.clone()),
                                link_id: None,
                            });
                        }
                    }
                }
            }
        }
    }
    for (sym, msg) in &after.case_errors {
        issues.push(ValidationIssue {
            severity: IssueSeverity::Warning,
            code: "case_override_error".to_string(),
            message: format!("Case override {sym}: {msg}"),
            card_id: None,
            link_id: None,
        });
    }

    Proposal {
        proposal_id,
        base_revision,
        batch: batch.clone(),
        aliases: apply_res.aliases,
        diff: apply_res.diff,
        gate_deltas,
        issues,
        can_apply: true,
    }
}

fn compute_gate_deltas(before: &EvaluatedSnapshot, after: &EvaluatedSnapshot) -> Vec<GateDelta> {
    let mut before_map: BTreeMap<(String, String), bool> = BTreeMap::new();
    for (cid, c) in &before.cards {
        for g in &c.gates {
            before_map.insert((cid.clone(), g.raw.clone()), g.pass);
        }
    }
    let mut after_map: BTreeMap<(String, String), bool> = BTreeMap::new();
    for (cid, c) in &after.cards {
        for g in &c.gates {
            after_map.insert((cid.clone(), g.raw.clone()), g.pass);
        }
    }

    let mut all_keys: BTreeSet<(String, String)> = BTreeSet::new();
    all_keys.extend(before_map.keys().cloned());
    all_keys.extend(after_map.keys().cloned());

    let mut deltas = Vec::new();
    for key in all_keys {
        let bp = before_map.get(&key).copied();
        let ap = after_map.get(&key).copied();
        if bp != ap {
            deltas.push(GateDelta {
                card_id: key.0,
                gate_raw: key.1,
                before_pass: bp,
                after_pass: ap,
            });
        }
    }
    deltas
}

fn compute_proposal_id(base_revision: u64, batch: &CommandBatch) -> String {
    let mut hasher = Sha256::new();
    hasher.update(base_revision.to_le_bytes());
    if let Ok(bytes) = serde_json::to_vec(batch) {
        hasher.update(bytes);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(12);
    for b in &digest[..6] {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    format!("prop-{base_revision}-{hex}")
}

/// Check if any active model tab in the document uses `±` uncertainty literals.
fn doc_has_uncertainty(doc: &Document, active_cases: &[CaseId]) -> bool {
    let overlay = merge_cases(doc, active_cases);
    for (cid, card) in &doc.cards {
        if let Some(model) = &card.model {
            let tab_id = overlay
                .tab_selections
                .get(cid)
                .unwrap_or(&model.active_tab);
            if let Some(tab) = model.tabs.iter().find(|t| t.id == *tab_id) {
                for line in &tab.lines {
                    if let Ok(stmt) = parse_statement(line) {
                        if has_uncertainty(&stmt.expression) {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

/// Evaluates nominal (draw 0), and if any active card contains `±` uncertainty, runs
/// correlated `ENSEMBLE_DRAWS` draws so every affected symbol carries `Value::Ensemble`
/// and every gate carries exact `fail_prob`!
fn evaluate_with_ensemble(
    doc: &Document,
    active_cases: &[CaseId],
    transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
    plugins: &PluginResultStore,
) -> InternalEval {
    // Check if the last active case is a Sequence (e.g. Lunar Day -> 336h Eclipse)
    if let Some(seq_case) = active_cases
        .iter()
        .rev()
        .find_map(|id| doc.cases.iter().find(|c| c.id == *id))
        .filter(|c| matches!(c.kind, CaseKind::Sequence { .. }))
    {
        if let CaseKind::Sequence { steps } = &seq_case.kind {
            if !steps.is_empty() {
                return evaluate_sequence(doc, active_cases, steps, plugins);
            }
        }
    }

    let mut nominal = evaluate_core(doc, active_cases, transient_overrides, plugins, 0, 1);
    if !doc_has_uncertainty(doc, active_cases) {
        return nominal;
    }

    // Run correlated draws 1..ENSEMBLE_DRAWS via pre-compiled FastEvalContext
    // (pre-parsed ParsedLines, pre-parsed CSV tables, pre-computed SCCs, zero per-draw display() formatting!)
    let mut per_card_sym_draws: BTreeMap<(String, String), Vec<f64>> = BTreeMap::new();
    let mut per_card_gate_fails: BTreeMap<(String, u32), usize> = BTreeMap::new();

    for (cid, ce) in &nominal.snapshot.cards {
        for (sym, se) in &ce.symbols {
            if let Value::Scalar { value, .. } = se.value {
                let mut v = Vec::with_capacity(ENSEMBLE_DRAWS);
                v.push(value);
                per_card_sym_draws.insert((cid.clone(), sym.clone()), v);
            }
        }
        for g in &ce.gates {
            // Exclude Draw 0 (nominal), Draw 1 (-3σ), and Draw 2 (+3σ) from fail_prob:
            // count failures strictly over genuine LHS draws (3..ENSEMBLE_DRAWS).
            per_card_gate_fails.insert((cid.clone(), g.line_index), 0);
        }
    }

    let fast = FastEvalContext::new_for_ensemble(doc, active_cases, plugins);
    let lhs_draws = ENSEMBLE_DRAWS.saturating_sub(3).max(1);
    for draw in 1..ENSEMBLE_DRAWS {
        let ev = fast.eval_fast_draw(transient_overrides, draw, ENSEMBLE_DRAWS);
        for (cid, val_map) in &ev.raw_card_values {
            for (sym, q) in val_map {
                if let Some(vec) = per_card_sym_draws.get_mut(&(cid.clone(), sym.clone())) {
                    vec.push(q.value);
                }
            }
        }
        if draw >= 3 {
            for g in &ev.gates {
                if !g.pass {
                    *per_card_gate_fails
                        .entry((g.card_id.clone(), g.line_index))
                        .or_insert(0) += 1;
                }
            }
        }
    }

    // Upgrade varying symbols to Value::Ensemble (with std_dev, p05, p95) and populate gate fail_prob + card telemetry
    let overlay = merge_cases(doc, active_cases);
    for (cid, ce) in &mut nominal.snapshot.cards {
        let card_opt = overlay
            .added_cards
            .iter()
            .rev()
            .find(|c| c.id == *cid)
            .or_else(|| doc.cards.get(cid));
        for (sym, se) in &mut ce.symbols {
            if let Some(draws) = per_card_sym_draws.get(&(cid.clone(), sym.clone())) {
                if draws.len() > 1 {
                    let min = draws.iter().copied().fold(f64::INFINITY, f64::min);
                    let max = draws.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                    if (max - min).abs() > 1e-12 * max.abs().max(min.abs()).max(1e-30) {
                        if let Value::Scalar {
                            value: nom,
                            unit,
                            absolute,
                        } = &se.value
                        {
                            let stat_slice = if draws.len() > 3 {
                                &draws[3..]
                            } else {
                                draws.as_slice()
                            };
                            let n_stat = stat_slice.len() as f64;
                            let mean = stat_slice.iter().sum::<f64>() / n_stat;
                            let var = stat_slice
                                .iter()
                                .map(|v| {
                                    let d = v - mean;
                                    d * d
                                })
                                .sum::<f64>()
                                / n_stat;
                            let std_dev = var.sqrt();
                            let mut sorted = stat_slice.to_vec();
                            sorted.sort_by(|a, b| a.total_cmp(b));
                            let p05 = percentile_sorted(&sorted, 0.05);
                            let p95 = percentile_sorted(&sorted, 0.95);

                            let min_q = Quantity {
                                value: min,
                                dimension: nominal
                                    .raw_card_values
                                    .get(cid)
                                    .and_then(|m| m.get(sym))
                                    .map(|q| q.dimension)
                                    .unwrap_or(Dimension::SCALAR),
                                absolute: *absolute,
                            };
                            let max_q = Quantity {
                                value: max,
                                dimension: min_q.dimension,
                                absolute: *absolute,
                            };
                            let pref_unit = nominal
                                .raw_display_units
                                .get(cid)
                                .and_then(|m| m.get(sym))
                                .map(String::as_str)
                                .or_else(|| {
                                    card_opt
                                        .and_then(|c| c.model.as_ref())
                                        .and_then(|m| m.symbols.get(sym))
                                        .and_then(|meta| meta.unit.as_deref())
                                });
                            se.formatted = format!(
                                "{} [{}..{}]",
                                se.formatted,
                                format_symbol_quantity(min_q, pref_unit),
                                format_symbol_quantity(max_q, pref_unit)
                            );
                            se.value = Value::Ensemble {
                                nominal: *nom,
                                min,
                                max,
                                unit: unit.clone(),
                                absolute: *absolute,
                                draws: draws.clone(),
                                std_dev: Some(std_dev),
                                p05: Some(p05),
                                p95: Some(p95),
                            };
                        }
                    }
                }
            }
        }
        let mut worst_fail = 0.0_f64;
        for g in &mut ce.gates {
            let fails = per_card_gate_fails
                .get(&(cid.clone(), g.line_index))
                .copied()
                .unwrap_or(0);
            g.fail_prob = fails as f64 / lhs_draws as f64;
            worst_fail = worst_fail.max(g.fail_prob);
        }
        ce.telemetry.fail_prob = worst_fail;
    }

    nominal
}

fn percentile_sorted(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    if sorted.len() == 1 {
        return sorted[0];
    }
    let idx = p.clamp(0.0, 1.0) * (sorted.len() - 1) as f64;
    let lo = idx.floor() as usize;
    let hi = idx.ceil() as usize;
    if lo == hi {
        sorted[lo]
    } else {
        let frac = idx - lo as f64;
        sorted[lo] * (1.0 - frac) + sorted[hi] * frac
    }
}

/// Derive the canonical integrated symbol name for a per-time rate symbol.
/// Domain-agnostic: uses dimensional analysis (`Dimension::POWER`) + generic prefixing,
/// with zero hardcoded domain symbol names.
fn integrated_symbol_name(sym: &str, dim: Dimension) -> String {
    if dim.same(Dimension::POWER) {
        if let Some(rest) = sym.strip_prefix("P_") {
            return format!("E_{rest}");
        }
    }
    format!("int_{sym}")
}

/// Collect symbol names on a card's active tab that are defined as balance/difference
/// expressions (`a - b`), plus all symbols referenced (but not locally assigned) on the tab.
fn card_balance_and_external_refs(
    card: &Card,
    overlay: &MergedCaseOverlay,
) -> (BTreeSet<String>, HashSet<String>) {
    let mut balances = BTreeSet::new();
    let mut assigned = HashSet::new();
    let mut referenced = HashSet::new();
    if let Some((_, tab)) = active_tab_for_card(card, overlay) {
        for line in &tab.lines {
            if let Ok(stmt) = parse_statement(line) {
                if stmt.relation == Relation::Assign && stmt.params.is_none() {
                    assigned.insert(stmt.name.clone());
                    if !manifold_math::is_quantity_literal(&stmt.expression)
                        && matches!(
                            stmt.expression,
                            Expr::Binary {
                                op: BinaryOp::Sub | BinaryOp::Add | BinaryOp::Mul,
                                ..
                            } | Expr::UnaryNeg(_)
                        )
                    {
                        balances.insert(stmt.name.clone());
                    }
                }
                for r in references(&stmt.expression) {
                    referenced.insert(r);
                }
            }
        }
    }
    let external_refs = referenced.difference(&assigned).cloned().collect();
    (balances, external_refs)
}

/// Evaluate a `CaseKind::Sequence` up to and including `step_index`, returning the TRUE
/// integrated (RK4 `state()`, `prev()`, and cumulative rate-integral) snapshot at that step.
pub fn evaluate_sequence_step(
    doc: &Document,
    case_id: &str,
    step_index: usize,
    plugins: &PluginResultStore,
) -> EvaluatedSnapshot {
    let base_cases = vec![case_id.to_string()];
    if let Some(seq_case) = doc.cases.iter().find(|c| c.id == case_id) {
        if let CaseKind::Sequence { steps } = &seq_case.kind {
            if !steps.is_empty() {
                let end = step_index.saturating_add(1).min(steps.len());
                let mut internal = evaluate_sequence_internal(
                    doc,
                    &base_cases,
                    &steps[..end],
                    plugins,
                    true,
                );
                internal.snapshot.stale_links = detect_stale_links(doc);
                return internal.snapshot;
            }
        }
    }
    evaluate_active(doc, Some(&base_cases), plugins)
}

/// Evaluate an ordered Mission Phase Sequence (`[(Phase A, dt1), (Phase B, dt2), ...]`),
/// generically integrating per-time rate balances across phases, carrying accumulated state
/// into downstream steps that reference it, populating `sparkline` telemetry, and checking
/// worst-case gates across all phases.
///
/// When any active tab uses `state(init, rate)` or `prev(sym, init)`, dispatches to the
/// stateful sub-stepped RK4 transient integrator (`evaluate_sequence_stateful`).
fn evaluate_sequence(
    doc: &Document,
    base_cases: &[CaseId],
    steps: &[manifold_protocol::SequenceStep],
    plugins: &PluginResultStore,
) -> InternalEval {
    evaluate_sequence_internal(doc, base_cases, steps, plugins, false)
}

fn evaluate_sequence_internal(
    doc: &Document,
    base_cases: &[CaseId],
    steps: &[manifold_protocol::SequenceStep],
    plugins: &PluginResultStore,
    target_step_only_gates: bool,
) -> InternalEval {
    if steps.is_empty() {
        return evaluate_core(doc, base_cases, None, plugins, 0, 1);
    }
    if sequence_has_state_or_prev(doc, base_cases, steps) {
        return evaluate_sequence_stateful_internal(
            doc,
            base_cases,
            steps,
            plugins,
            target_step_only_gates,
        );
    }

    let base_non_seq = non_sequence_base_cases(doc, base_cases);
    let mut step_evals = Vec::with_capacity(steps.len());
    let mut running_integrals: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();

    for (step_idx, step) in steps.iter().enumerate() {
        let mut stack = base_non_seq.clone();
        stack.push(step.case_id.clone());

        let step_overlay = merge_cases(doc, &stack);
        // Carry over accumulated integral state into cards that reference it without locally defining it.
        let mut carry_overrides: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
        if step_idx > 0 && !running_integrals.is_empty() {
            for (cid, card) in &doc.cards {
                let (_, ext_refs) = card_balance_and_external_refs(card, &step_overlay);
                if ext_refs.is_empty() {
                    continue;
                }
                // Check same-card accumulated integrals first, then any upstream card's integral
                if let Some(own_ints) = running_integrals.get(cid) {
                    for (int_sym, &q) in own_ints {
                        if ext_refs.contains(int_sym) {
                            carry_overrides
                                .entry(cid.clone())
                                .or_default()
                                .insert(int_sym.clone(), q);
                        }
                    }
                }
                for (src_cid, src_ints) in &running_integrals {
                    if src_cid == cid {
                        continue;
                    }
                    for (int_sym, &q) in src_ints {
                        if ext_refs.contains(int_sym) {
                            carry_overrides
                                .entry(cid.clone())
                                .or_default()
                                .entry(int_sym.clone())
                                .or_insert(q);
                        }
                    }
                }
            }
        }

        let ov_ref = if carry_overrides.is_empty() {
            None
        } else {
            Some(&carry_overrides)
        };
        let ev = evaluate_core(doc, &stack, ov_ref, plugins, 0, 1);

        // Integrate any per-time rate balance symbol (`time_exp < 0`, e.g. W -> J, kg/s -> kg, m^3/s -> m^3)
        // as well as electrical current (`Dimension::CURRENT`, A -> C).
        for (cid, val_map) in &ev.raw_card_values {
            let Some(card) = doc.cards.get(cid) else {
                continue;
            };
            let (balances, _) = card_balance_and_external_refs(card, &step_overlay);
            for sym in balances {
                if let Some(&q) = val_map.get(&sym) {
                    if !q.absolute
                        && q.value.is_finite()
                        && (q.dimension.0[2] < -1e-12 || q.dimension.same(Dimension::CURRENT))
                    {
                        let int_dim = q.dimension.mul_dim(Dimension::TIME);
                        let int_name = integrated_symbol_name(&sym, q.dimension);
                        if val_map.contains_key(&int_name) {
                            continue;
                        }
                        let delta_val = if step.duration_s.is_finite() {
                            q.value * step.duration_s
                        } else {
                            0.0
                        };
                        let entry = running_integrals
                            .entry(cid.clone())
                            .or_default()
                            .entry(int_name)
                            .or_insert_with(|| Quantity::new(0.0, int_dim));
                        if entry.dimension.same(int_dim) && delta_val.is_finite() {
                            entry.value += delta_val;
                        }
                    }
                }
            }
        }

        step_evals.push((step.duration_s, ev));
    }

    // Use final step as the base snapshot, attaching sparklines across phases, worst-case gates,
    // and cumulative integrated quantities.
    let Some((_, mut last)) = step_evals.pop() else {
        return evaluate_core(doc, base_cases, None, plugins, 0, 1);
    };
    let all_steps: Vec<(f64, InternalEval)> = step_evals;
    let mut total_gates: u32 = 0;
    let mut passing_gates: u32 = 0;
    for (cid, ce) in &mut last.snapshot.cards {
        let mut trace = Vec::new();
        for (_, ev) in &all_steps {
            if let Some(first_val) = ev
                .raw_card_values
                .get(cid)
                .and_then(|m| m.values().next())
                .map(|q| q.value)
            {
                trace.push(first_val);
            }
        }
        if let Some(last_val) = last
            .raw_card_values
            .get(cid)
            .and_then(|m| m.values().next())
            .map(|q| q.value)
        {
            trace.push(last_val);
        }
        if trace.len() >= 2 {
            let min = trace.iter().copied().fold(f64::INFINITY, f64::min);
            let max = trace.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let scale = min.abs().max(max.abs()).max(1e-30);
            let span = (max - min).max(1e-15 * scale);
            ce.telemetry.sparkline = trace.iter().map(|v| (v - min) / span).collect();
        }
        // Preserve worst-case gate failures across all phases when evaluating the full Sequence
        if !target_step_only_gates {
            for (_, ev) in &all_steps {
                if let Some(prev_ce) = ev.snapshot.cards.get(cid) {
                    for (g_idx, pg) in prev_ce.gates.iter().enumerate() {
                        let target_gate = if !pg.gate_key.is_empty() {
                            ce.gates.iter_mut().find(|lg| lg.gate_key == pg.gate_key)
                        } else {
                            ce.gates.get_mut(g_idx)
                        };
                        if let Some(lg) = target_gate {
                            if !pg.pass && lg.pass {
                                *lg = pg.clone();
                            } else if pg.pass == lg.pass {
                                if let (Some(pm), Some(lm)) = (pg.margin_pct, lg.margin_pct) {
                                    if pm < lm {
                                        *lg = pg.clone();
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        // Recompute card telemetry and snapshot gate totals from merged gates (enforced only)
        if ce.status != CardStatus::Muted {
            let mut min_slack: Option<f64> = None;
            for g in &ce.gates {
                if !is_gate_enforced(g.tier, g.muted) {
                    continue;
                }
                if let Some(m) = g.margin_pct {
                    let ratio = m / 100.0;
                    min_slack = Some(min_slack.map_or(ratio, |prev| prev.min(ratio)));
                }
                total_gates += 1;
                if g.pass {
                    passing_gates += 1;
                }
            }
            ce.telemetry.slack_ratio = min_slack;
            ce.telemetry.fail_prob = if ce
                .gates
                .iter()
                .any(|g| is_gate_enforced(g.tier, g.muted) && !g.pass)
            {
                1.0
            } else {
                0.0
            };
        }
        // Attach accumulated integrated quantities for this card
        let card_opt = doc.cards.get(cid);
        if let Some(card_ints) = running_integrals.get(cid) {
            for (int_name, &q_int) in card_ints {
                let pref_unit = card_opt
                    .and_then(|c| c.model.as_ref())
                    .and_then(|m| m.symbols.get(int_name))
                    .and_then(|meta| meta.unit.as_deref());
                ce.symbols.insert(
                    int_name.clone(),
                    SymbolEval {
                        symbol: int_name.clone(),
                        value: quantity_to_value(q_int),
                        formatted: format_symbol_quantity(q_int, pref_unit),
                        error: None,
                    },
                );
                last.raw_card_values
                    .entry(cid.clone())
                    .or_default()
                    .insert(int_name.clone(), q_int);
            }
        }
    }
    last.snapshot.total_gates = total_gates;
    last.snapshot.passing_gates = passing_gates;
    last.snapshot.active_cases = base_cases.to_vec();
    populate_snapshot_epistemics(doc, &mut last.snapshot);
    last
}

fn expr_has_state_or_prev(expr: &Expr) -> bool {
    match expr {
        Expr::Call { name, args } => {
            name == "state" || name == "prev" || args.iter().any(expr_has_state_or_prev)
        }
        Expr::UnaryNeg(inner) => expr_has_state_or_prev(inner),
        Expr::Uncertain {
            nominal, spread, ..
        } => expr_has_state_or_prev(nominal) || expr_has_state_or_prev(spread),
        Expr::Binary { left, right, .. } => {
            expr_has_state_or_prev(left) || expr_has_state_or_prev(right)
        }
        _ => false,
    }
}

fn expr_has_prev(expr: &Expr) -> bool {
    match expr {
        Expr::Call { name, args } => name == "prev" || args.iter().any(expr_has_prev),
        Expr::UnaryNeg(inner) => expr_has_prev(inner),
        Expr::Uncertain {
            nominal, spread, ..
        } => expr_has_prev(nominal) || expr_has_prev(spread),
        Expr::Binary { left, right, .. } => expr_has_prev(left) || expr_has_prev(right),
        _ => false,
    }
}

fn rewrite_prev_calls(expr: &Expr, available_prevs: &BTreeMap<String, Quantity>) -> Expr {
    match expr {
        Expr::Call { name, args } => {
            if name == "prev" && args.len() == 2 {
                if let Expr::Name { name: ref_sym, .. } = &args[0] {
                    if available_prevs.contains_key(ref_sym) {
                        return Expr::Name {
                            name: format!("__prev_{ref_sym}"),
                            param: false,
                        };
                    }
                }
            }
            Expr::Call {
                name: name.clone(),
                args: args
                    .iter()
                    .map(|a| rewrite_prev_calls(a, available_prevs))
                    .collect(),
            }
        }
        Expr::UnaryNeg(inner) => Expr::UnaryNeg(Box::new(rewrite_prev_calls(inner, available_prevs))),
        Expr::Uncertain {
            nominal,
            spread,
            is_percent,
        } => Expr::Uncertain {
            nominal: Box::new(rewrite_prev_calls(nominal, available_prevs)),
            spread: Box::new(rewrite_prev_calls(spread, available_prevs)),
            is_percent: *is_percent,
        },
        Expr::Binary { op, left, right } => Expr::Binary {
            op: *op,
            left: Box::new(rewrite_prev_calls(left, available_prevs)),
            right: Box::new(rewrite_prev_calls(right, available_prevs)),
        },
        other => other.clone(),
    }
}

fn non_sequence_base_cases(doc: &Document, base_cases: &[CaseId]) -> Vec<CaseId> {
    base_cases
        .iter()
        .filter(|id| {
            doc.cases
                .iter()
                .find(|c| c.id == **id)
                .is_some_and(|c| !matches!(c.kind, CaseKind::Sequence { .. }))
        })
        .cloned()
        .collect()
}

fn sequence_has_state_or_prev(
    doc: &Document,
    base_cases: &[CaseId],
    steps: &[manifold_protocol::SequenceStep],
) -> bool {
    let base_non_seq = non_sequence_base_cases(doc, base_cases);
    for step in steps {
        let mut stack = base_non_seq.clone();
        stack.push(step.case_id.clone());
        let overlay = merge_cases(doc, &stack);
        for card in doc.cards.values().chain(overlay.added_cards.iter()) {
            if card.muted || overlay.muted_cards.contains(&card.id) {
                continue;
            }
            if let Some((_, tab)) = active_tab_for_card(card, &overlay) {
                for line in &tab.lines {
                    if let Ok(stmt) = parse_statement(line) {
                        if expr_has_state_or_prev(&stmt.expression) {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

#[derive(Clone)]
struct StateDecl {
    card_id: CardId,
    sym: String,
    rate_expr: Expr,
    rate_raw: Option<String>,
}

fn extract_state_rate_raw(line: &str) -> Option<String> {
    let cleaned = manifold_math::strip_comment(line);
    let idx = cleaned.find("state(")?;
    let args_start = idx + "state(".len();
    let mut depth = 1usize;
    let mut comma_pos = None;
    let mut close_pos = None;
    let mut in_quote: Option<char> = None;
    for (offset, ch) in cleaned[args_start..].char_indices() {
        if let Some(q) = in_quote {
            if ch == q {
                in_quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' => in_quote = Some(ch),
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    close_pos = Some(args_start + offset);
                    break;
                }
            }
            ',' if depth == 1 && comma_pos.is_none() => {
                comma_pos = Some(args_start + offset);
            }
            _ => {}
        }
    }
    let c = comma_pos?;
    let e = close_pos?;
    Some(cleaned[c + 1..e].trim().to_string())
}

fn extract_step_stateful_decls(
    doc: &Document,
    overlay: &MergedCaseOverlay,
) -> (Vec<StateDecl>, BTreeMap<CardId, Vec<String>>) {
    let mut states = Vec::new();
    let mut prev_syms_by_card: BTreeMap<CardId, Vec<String>> = BTreeMap::new();

    let mut eff_cards: BTreeMap<&str, &Card> = doc
        .cards
        .iter()
        .map(|(k, v)| (k.as_str(), v))
        .collect();
    for c in &overlay.added_cards {
        eff_cards.insert(c.id.as_str(), c);
    }

    for (&cid, card) in &eff_cards {
        if card.muted || overlay.muted_cards.contains(cid) {
            continue;
        }
        let Some((_, tab)) = active_tab_for_card(card, overlay) else {
            continue;
        };
        for line in &tab.lines {
            let Ok(stmt) = parse_statement(line) else {
                continue;
            };
            if stmt.relation != Relation::Assign || stmt.params.is_some() {
                continue;
            }
            if let Expr::Call { name, args } = &stmt.expression {
                if name == "state" && args.len() == 2 {
                    states.push(StateDecl {
                        card_id: cid.to_string(),
                        sym: stmt.name.clone(),
                        rate_expr: args[1].clone(),
                        rate_raw: extract_state_rate_raw(line),
                    });
                    continue;
                }
            }
            if expr_has_prev(&stmt.expression) {
                prev_syms_by_card
                    .entry(cid.to_string())
                    .or_default()
                    .push(stmt.name.clone());
            }
        }
    }

    (states, prev_syms_by_card)
}

fn available_prevs_for_card(
    cid: &str,
    prev_vals: &BTreeMap<CardId, BTreeMap<String, Quantity>>,
) -> BTreeMap<String, Quantity> {
    let mut avail = BTreeMap::new();
    if let Some(own) = prev_vals.get(cid) {
        for (sym, &q) in own {
            avail.insert(sym.clone(), q);
        }
    }
    for (other_cid, other_map) in prev_vals {
        if other_cid == cid {
            continue;
        }
        for (sym, &q) in other_map {
            avail.entry(sym.clone()).or_insert(q);
        }
    }
    avail
}

fn record_worst_gates(worst_gates: &mut BTreeMap<(CardId, u32), FastGate>, gates: &[FastGate]) {
    for g in gates {
        match worst_gates.get_mut(&(g.card_id.clone(), g.line_index)) {
            None => {
                worst_gates.insert((g.card_id.clone(), g.line_index), g.clone());
            }
            Some(existing) => {
                if !g.pass && existing.pass {
                    *existing = g.clone();
                } else if g.pass == existing.pass {
                    if let (Some(gm), Some(em)) = (g.margin_pct, existing.margin_pct) {
                        if gm < em {
                            *existing = g.clone();
                        }
                    }
                }
            }
        }
    }
}

/// Stateful Sub-Stepped RK4 Transient Integrator for Sequences containing `state(init, rate)`
/// or `prev(sym, init)`.
fn evaluate_sequence_stateful_internal(
    doc: &Document,
    base_cases: &[CaseId],
    steps: &[manifold_protocol::SequenceStep],
    plugins: &PluginResultStore,
    target_step_only_gates: bool,
) -> InternalEval {
    const SUBSTEPS: usize = 16;
    const MAX_SUBDIV: usize = 4;

    if steps.is_empty() {
        return evaluate_core(doc, base_cases, None, plugins, 0, 1);
    }

    let base_non_seq = non_sequence_base_cases(doc, base_cases);

    // Initialize state_vals at t = 0 from step 0's init_expr (also validates rate * s == init dim).
    let mut step0_stack = base_non_seq.clone();
    step0_stack.push(steps[0].case_id.clone());
    let step0_overlay = merge_cases(doc, &step0_stack);
    let (step0_states, _) = extract_step_stateful_decls(doc, &step0_overlay);
    let init_eval = evaluate_core(doc, &step0_stack, None, plugins, 0, 1);

    struct StateTrajectory {
        t_values: Vec<f64>,
        y_values: Vec<f64>,
        dim: Dimension,
        absolute: bool,
    }

    let mut state_vals: BTreeMap<(CardId, String), Quantity> = BTreeMap::new();
    let mut trajectories: BTreeMap<(CardId, String), StateTrajectory> = BTreeMap::new();
    let mut diverged_cards: BTreeMap<CardId, String> = BTreeMap::new();

    for decl in &step0_states {
        if let Some(&q) = init_eval
            .raw_card_values
            .get(&decl.card_id)
            .and_then(|m| m.get(&decl.sym))
        {
            let key = (decl.card_id.clone(), decl.sym.clone());
            state_vals.insert(key.clone(), q);
            trajectories.insert(
                key,
                StateTrajectory {
                    t_values: vec![0.0],
                    y_values: vec![q.value],
                    dim: q.dimension,
                    absolute: q.absolute,
                },
            );
        }
    }

    let mut prev_vals: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
    let mut worst_gates: BTreeMap<(CardId, u32), FastGate> = BTreeMap::new();
    let mut last_step_end_vals: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
    let mut last_step_prev_syms: BTreeMap<CardId, Vec<String>> = BTreeMap::new();
    let mut last_stack = step0_stack;
    let mut t = 0.0_f64;

    for (step_idx, step) in steps.iter().enumerate() {
        let mut stack = base_non_seq.clone();
        stack.push(step.case_id.clone());
        let step_overlay = merge_cases(doc, &stack);
        let (step_state_decls, step_prev_syms) = extract_step_stateful_decls(doc, &step_overlay);
        let should_record_gates = !target_step_only_gates || step_idx + 1 == steps.len();

        // Initialize any newly-appearing state symbols in later steps
        let has_new_state = step_state_decls
            .iter()
            .any(|d| !state_vals.contains_key(&(d.card_id.clone(), d.sym.clone())));
        if has_new_state {
            let step_init = evaluate_core(doc, &stack, None, plugins, 0, 1);
            for decl in &step_state_decls {
                let key = (decl.card_id.clone(), decl.sym.clone());
                if !state_vals.contains_key(&key) {
                    if let Some(&q) = step_init
                        .raw_card_values
                        .get(&decl.card_id)
                        .and_then(|m| m.get(&decl.sym))
                    {
                        state_vals.insert(key.clone(), q);
                        trajectories.insert(
                            key,
                            StateTrajectory {
                                t_values: vec![t],
                                y_values: vec![q.value],
                                dim: q.dimension,
                                absolute: q.absolute,
                            },
                        );
                    }
                }
            }
        }

        // Build per-card __prev_<ref_sym> overrides for step k > 0
        let mut prev_overrides: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
        if !prev_vals.is_empty() {
            let mut eff_card_ids: BTreeSet<String> = doc.cards.keys().cloned().collect();
            for c in &step_overlay.added_cards {
                eff_card_ids.insert(c.id.clone());
            }
            for cid in eff_card_ids {
                let avail = available_prevs_for_card(&cid, &prev_vals);
                if !avail.is_empty() {
                    let entry = prev_overrides.entry(cid).or_default();
                    for (sym, q) in avail {
                        entry.insert(format!("__prev_{sym}"), q);
                    }
                }
            }
        }

        let fast = FastEvalContext::new_for_stateful_step(
            doc,
            &stack,
            plugins,
            &step_state_decls,
            &prev_vals,
        );

        let eval_at_state = |y_map: &BTreeMap<(CardId, String), Quantity>| -> (BTreeMap<(CardId, String), f64>, FastEvalOut) {
            let mut transient = prev_overrides.clone();
            for ((cid, sym), &q) in y_map {
                transient
                    .entry(cid.clone())
                    .or_default()
                    .insert(sym.clone(), q);
            }
            let ev = fast.eval_fast_fresh(Some(&transient));
            let mut rates = BTreeMap::new();
            for decl in &step_state_decls {
                let key = (decl.card_id.clone(), decl.sym.clone());
                let rate_name = format!("__rate_{}", decl.sym);
                let r = match ev
                    .raw_card_values
                    .get(&decl.card_id)
                    .and_then(|m| m.get(&rate_name))
                {
                    Some(q) => q.value,
                    None if y_map.contains_key(&key) => f64::NAN,
                    None => 0.0,
                };
                rates.insert(key, r);
            }
            (rates, ev)
        };

        let add_scaled = |base: &BTreeMap<(CardId, String), Quantity>,
                          k: &BTreeMap<(CardId, String), f64>,
                          scale: f64,
                          diverged: &mut BTreeMap<CardId, String>,
                          cur_t: f64|
         -> BTreeMap<(CardId, String), Quantity> {
            let mut out = base.clone();
            for decl in &step_state_decls {
                if diverged.contains_key(&decl.card_id) {
                    continue;
                }
                let key = (decl.card_id.clone(), decl.sym.clone());
                if let (Some(q), Some(&rk)) = (out.get_mut(&key), k.get(&key)) {
                    let v = q.value + scale * rk;
                    if v.is_finite() {
                        q.value = v;
                    } else {
                        diverged.entry(decl.card_id.clone()).or_insert_with(|| {
                            format!(
                                "Transient ODE diverged (stiff step) while integrating '{}' at t = {:.3} s.",
                                decl.sym, cur_t
                            )
                        });
                    }
                }
            }
            out
        };

        let valid_duration = step.duration_s.is_finite() && step.duration_s > 0.0;
        let final_step_ev = if step_state_decls.is_empty() || !valid_duration {
            let (_, ev) = eval_at_state(&state_vals);
            if should_record_gates {
                record_worst_gates(&mut worst_gates, &ev.gates);
            }
            if valid_duration {
                t += step.duration_s;
            }
            ev
        } else {
            let dt_base = step.duration_s / (SUBSTEPS as f64);
            for _sub in 0..SUBSTEPS {
                let (mut k1, ev_start) = eval_at_state(&state_vals);
                if should_record_gates {
                    record_worst_gates(&mut worst_gates, &ev_start.gates);
                }

                let mut max_ratio = 0.0_f64;
                for decl in &step_state_decls {
                    if diverged_cards.contains_key(&decl.card_id) {
                        continue;
                    }
                    let key = (decl.card_id.clone(), decl.sym.clone());
                    if let (Some(q), Some(&r1)) = (state_vals.get(&key), k1.get(&key)) {
                        if !r1.is_finite() {
                            diverged_cards.entry(decl.card_id.clone()).or_insert_with(|| {
                                format!(
                                    "Transient ODE diverged (stiff step) while integrating '{}' at t = {:.3} s.",
                                    decl.sym, t
                                )
                            });
                            continue;
                        }
                        let ratio = (r1 * dt_base).abs() / q.value.abs().max(1e-30);
                        if ratio.is_finite() {
                            max_ratio = max_ratio.max(ratio);
                        } else {
                            max_ratio = f64::INFINITY;
                        }
                    }
                }
                let n_sub = if !max_ratio.is_finite() {
                    MAX_SUBDIV
                } else if max_ratio > 0.5 {
                    ((max_ratio / 0.5).ceil() as usize).clamp(2, MAX_SUBDIV)
                } else {
                    1
                };
                let h = dt_base / (n_sub as f64);

                for micro in 0..n_sub {
                    let cur_t = t + (micro as f64) * h;
                    if micro > 0 {
                        let (k1_new, ev_m) = eval_at_state(&state_vals);
                        if should_record_gates {
                            record_worst_gates(&mut worst_gates, &ev_m.gates);
                        }
                        k1 = k1_new;
                    }
                    let y1 = add_scaled(&state_vals, &k1, 0.5 * h, &mut diverged_cards, cur_t);
                    let (k2, _) = eval_at_state(&y1);
                    let y2 = add_scaled(&state_vals, &k2, 0.5 * h, &mut diverged_cards, cur_t);
                    let (k3, _) = eval_at_state(&y2);
                    let y3 = add_scaled(&state_vals, &k3, h, &mut diverged_cards, cur_t);
                    let (k4, _) = eval_at_state(&y3);

                    for decl in &step_state_decls {
                        if diverged_cards.contains_key(&decl.card_id) {
                            continue;
                        }
                        let key = (decl.card_id.clone(), decl.sym.clone());
                        if let Some(q) = state_vals.get_mut(&key) {
                            let r1 = k1.get(&key).copied().unwrap_or(0.0);
                            let r2 = k2.get(&key).copied().unwrap_or(0.0);
                            let r3 = k3.get(&key).copied().unwrap_or(0.0);
                            let r4 = k4.get(&key).copied().unwrap_or(0.0);
                            let next_v = q.value + (h / 6.0) * (r1 + 2.0 * r2 + 2.0 * r3 + r4);
                            if next_v.is_finite() {
                                q.value = next_v;
                            } else {
                                diverged_cards.entry(decl.card_id.clone()).or_insert_with(|| {
                                    format!(
                                        "Transient ODE diverged (stiff step) while integrating '{}' at t = {:.3} s.",
                                        decl.sym, cur_t
                                    )
                                });
                            }
                        }
                    }
                }

                t += dt_base;
                for decl in &step_state_decls {
                    let key = (decl.card_id.clone(), decl.sym.clone());
                    if let Some(&q) = state_vals.get(&key) {
                        let entry = trajectories.entry(key).or_insert_with(|| StateTrajectory {
                            t_values: Vec::new(),
                            y_values: Vec::new(),
                            dim: q.dimension,
                            absolute: q.absolute,
                        });
                        entry.t_values.push(t);
                        entry.y_values.push(q.value);
                    }
                }
            }

            let (_, ev_end) = eval_at_state(&state_vals);
            if should_record_gates {
                record_worst_gates(&mut worst_gates, &ev_end.gates);
            }
            ev_end
        };

        // Update prev_vals for step k + 1 (strip internal synthetic symbols)
        let mut clean_end_vals: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
        for (cid, val_map) in final_step_ev.raw_card_values {
            let filtered: BTreeMap<String, Quantity> = val_map
                .into_iter()
                .filter(|(k, _)| !k.starts_with("__rate_") && !k.starts_with("__prev_"))
                .collect();
            clean_end_vals.insert(cid, filtered);
        }
        prev_vals = clean_end_vals.clone();

        if step_idx + 1 == steps.len() {
            last_step_end_vals = clean_end_vals;
            last_step_prev_syms = step_prev_syms;
            last_stack = stack;
        }
    }

    // Build final snapshot from last step with final state_vals + last step's prev-dependent symbols
    let mut final_transient: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
    for (cid, syms) in &last_step_prev_syms {
        if let Some(end_map) = last_step_end_vals.get(cid) {
            for sym in syms {
                if let Some(&q) = end_map.get(sym) {
                    final_transient
                        .entry(cid.clone())
                        .or_default()
                        .insert(sym.clone(), q);
                }
            }
        }
    }
    for ((cid, sym), &q) in &state_vals {
        final_transient
            .entry(cid.clone())
            .or_default()
            .insert(sym.clone(), q);
    }

    let mut last = evaluate_core(doc, &last_stack, Some(&final_transient), plugins, 0, 1);

    // Attach companion `<sym>_series` AxisSeries and populate `CardTelemetry.sparkline`
    for ((cid, sym), traj) in &trajectories {
        let StateTrajectory {
            t_values: t_vals,
            y_values: y_vals,
            dim,
            absolute,
        } = traj;
        if let Some(ce) = last.snapshot.cards.get_mut(cid) {
            let last_y = y_vals.last().copied().unwrap_or(0.0);
            let unit = reading_unit(Quantity {
                value: last_y,
                dimension: *dim,
                absolute: *absolute,
            });
            let series_values: Vec<f64> = if *absolute && unit == "°C" {
                y_vals.iter().map(|v| v - 273.15).collect()
            } else {
                y_vals.clone()
            };
            let series_val = Value::AxisSeries {
                axis: "t".to_string(),
                x_unit: Some("s".to_string()),
                x_values: t_vals.clone(),
                values: series_values,
                unit,
                label: Some(sym.clone()),
            };
            let series_name = format!("{sym}_series");
            ce.symbols.insert(
                series_name.clone(),
                SymbolEval {
                    symbol: series_name,
                    formatted: tables::format_axis_series_summary(&series_val),
                    value: series_val,
                    error: None,
                },
            );
            if ce.telemetry.sparkline.is_empty() && y_vals.len() >= 2 {
                let min = y_vals.iter().copied().fold(f64::INFINITY, f64::min);
                let max = y_vals.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                let scale = min.abs().max(max.abs()).max(1e-30);
                let span = (max - min).max(1e-15 * scale);
                ce.telemetry.sparkline = y_vals.iter().map(|v| (v - min) / span).collect();
            }
        }
    }

    // Surface RK4 ODE divergence explicitly on affected cards
    for (cid, message) in diverged_cards {
        if let Some(ce) = last.snapshot.cards.get_mut(&cid) {
            ce.status = CardStatus::Error { message };
        }
    }

    // Merge worst-case gate status & margin across all substeps
    let mut total_gates: u32 = 0;
    let mut passing_gates: u32 = 0;
    for (cid, ce) in &mut last.snapshot.cards {
        if ce.status == CardStatus::Muted {
            continue;
        }
        let mut min_slack: Option<f64> = None;
        for g in &mut ce.gates {
            if let Some(wg) = worst_gates.get(&(cid.clone(), g.line_index)) {
                let take_worst = (!wg.pass && g.pass)
                    || (wg.pass == g.pass
                        && wg
                            .margin_pct
                            .zip(g.margin_pct)
                            .is_some_and(|(wm, gm)| wm < gm));
                if take_worst {
                    g.pass = wg.pass;
                    g.margin_pct = wg.margin_pct;
                    g.fail_prob = if wg.pass { 0.0 } else { 1.0 };
                    g.actual_formatted = display(wg.actual, None);
                    g.bound_formatted = display(wg.bound, None);
                }
            }
            if !is_gate_enforced(g.tier, g.muted) {
                continue;
            }
            if let Some(m) = g.margin_pct {
                let ratio = m / 100.0;
                min_slack = Some(min_slack.map_or(ratio, |prev| prev.min(ratio)));
            }
            total_gates += 1;
            if g.pass {
                passing_gates += 1;
            }
        }
        ce.telemetry.slack_ratio = min_slack;
        ce.telemetry.fail_prob = if ce
            .gates
            .iter()
            .any(|g| is_gate_enforced(g.tier, g.muted) && !g.pass)
        {
            1.0
        } else {
            0.0
        };
    }

    last.snapshot.total_gates = total_gates;
    last.snapshot.passing_gates = passing_gates;
    last.snapshot.active_cases = base_cases.to_vec();
    populate_snapshot_epistemics(doc, &mut last.snapshot);
    last
}

pub(crate) struct MergedCaseOverlay {
    pub(crate) global_overrides: BTreeMap<String, Quantity>,
    pub(crate) scoped_overrides: BTreeMap<CardId, BTreeMap<String, Quantity>>,
    pub(crate) tab_selections: BTreeMap<CardId, String>,
    pub(crate) muted_cards: HashSet<CardId>,
    pub(crate) muted_gates: BTreeMap<CardId, HashSet<String>>,
    pub(crate) active_counts: BTreeMap<CardId, f64>,
    pub(crate) added_cards: Vec<Card>,
    pub(crate) added_links: Vec<Link>,
    pub(crate) errors: BTreeMap<String, String>,
}

pub(crate) fn merge_cases(doc: &Document, case_ids: &[CaseId]) -> MergedCaseOverlay {
    let mut global_exprs: BTreeMap<String, String> = BTreeMap::new();
    let mut scoped_exprs: BTreeMap<CardId, BTreeMap<String, String>> = BTreeMap::new();
    let mut tab_selections = BTreeMap::new();
    let mut muted_cards = HashSet::new();
    let mut muted_gates: BTreeMap<CardId, HashSet<String>> = BTreeMap::new();
    let mut active_counts = BTreeMap::new();
    let mut added_cards = Vec::new();
    let mut added_links = Vec::new();

    for cid in case_ids {
        let Some(case) = doc.cases.iter().find(|c| c.id == *cid) else {
            continue;
        };
        for (k, expr) in &case.overrides {
            if let Some((card_id, sym)) = k.split_once('.') {
                scoped_exprs
                    .entry(card_id.to_string())
                    .or_default()
                    .insert(sym.to_string(), expr.clone());
            } else {
                global_exprs.insert(k.clone(), expr.clone());
            }
        }
        for (card_id, tab_id) in &case.tab_selections {
            tab_selections.insert(card_id.clone(), tab_id.clone());
        }
        for m in &case.muted_cards {
            muted_cards.insert(m.clone());
        }
        for (card_id, keys) in &case.muted_gates {
            let entry = muted_gates.entry(card_id.clone()).or_default();
            for k in keys {
                entry.insert(k.clone());
            }
        }
        for (card_id, &ac) in &case.active_counts {
            active_counts.insert(card_id.clone(), ac);
        }
        added_cards.extend(case.added_cards.iter().cloned());
        added_links.extend(case.added_links.iter().cloned());
    }

    let mut errors = BTreeMap::new();
    let global_overrides = if global_exprs.is_empty() {
        BTreeMap::new()
    } else {
        let lines: Vec<(String, String)> = global_exprs
            .into_iter()
            .map(|(sym, expr)| (sym.clone(), format!("{sym} = {expr}")))
            .collect();
        let solved = solve_lines(&lines, &BTreeMap::new());
        errors.extend(solved.errors);
        solved.values
    };

    let mut scoped_overrides: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
    for (card_id, exprs) in scoped_exprs {
        let lines: Vec<(String, String)> = exprs
            .into_iter()
            .map(|(sym, expr)| (sym.clone(), format!("{sym} = {expr}")))
            .collect();
        let solved = solve_lines(&lines, &global_overrides);
        for (sym, err) in solved.errors {
            errors.insert(format!("{card_id}.{sym}"), err);
        }
        scoped_overrides.insert(card_id, solved.values);
    }

    // Transitively propagate parent muted status (from Card.muted or overlay.muted_cards)
    // down the parent_id hierarchy with cycle protection.
    let mut eff_parent: HashMap<&str, Option<&str>> = HashMap::new();
    let mut base_muted: HashSet<&str> = HashSet::new();
    for (id, c) in &doc.cards {
        eff_parent.insert(id.as_str(), c.parent_id.as_deref());
        if c.muted {
            base_muted.insert(id.as_str());
        }
    }
    for c in &added_cards {
        eff_parent.insert(c.id.as_str(), c.parent_id.as_deref());
        if c.muted {
            base_muted.insert(c.id.as_str());
        }
    }
    let mut propagated_muted: Vec<String> = Vec::new();
    for &cid in eff_parent.keys() {
        if muted_cards.contains(cid) || base_muted.contains(cid) {
            continue;
        }
        let mut cur = eff_parent.get(cid).copied().flatten();
        let mut seen: HashSet<&str> = HashSet::new();
        seen.insert(cid);
        while let Some(pid) = cur {
            if !seen.insert(pid) {
                break;
            }
            if muted_cards.contains(pid) || base_muted.contains(pid) {
                propagated_muted.push(cid.to_string());
                break;
            }
            cur = eff_parent.get(pid).copied().flatten();
        }
    }
    for cid in propagated_muted {
        muted_cards.insert(cid);
    }

    MergedCaseOverlay {
        global_overrides,
        scoped_overrides,
        tab_selections,
        muted_cards,
        muted_gates,
        active_counts,
        added_cards,
        added_links,
        errors,
    }
}

pub(crate) fn is_gate_enforced(tier: GateTier, muted: bool) -> bool {
    !muted && tier == GateTier::Hard
}

fn provenance_grounding(prov: &Provenance) -> (GroundingStatus, Option<String>) {
    match prov {
        Provenance::Measured { .. } => (GroundingStatus::Verified, Some("measured".to_string())),
        Provenance::Cited { reference } => (
            GroundingStatus::Verified,
            if reference.trim().is_empty() {
                Some("cited".to_string())
            } else {
                Some(reference.clone())
            },
        ),
        Provenance::Plugin { plugin_id, .. } => (
            GroundingStatus::Verified,
            Some(format!("plugin:{plugin_id}")),
        ),
        Provenance::Target { owner } => (
            GroundingStatus::Estimated,
            if owner.trim().is_empty() {
                Some("target".to_string())
            } else {
                Some(owner.clone())
            },
        ),
        Provenance::Estimate { author } => (
            GroundingStatus::Estimated,
            if author.trim().is_empty() {
                Some("estimate".to_string())
            } else {
                Some(format!("est:{author}"))
            },
        ),
    }
}

pub(crate) fn resolve_gate_epistemics(
    eff_cards: &BTreeMap<&str, &Card>,
    eff_links: &[&Link],
    cid: &str,
    model: &ModelLayer,
    overlay: &MergedCaseOverlay,
    gate_key: &str,
) -> (GateTier, bool, GroundingStatus, GateVisualGrade, Option<String>) {
    let meta = model.gates.get(gate_key);
    let tier = meta.map(|m| m.tier).unwrap_or(GateTier::Hard);
    let overlay_muted = overlay
        .muted_gates
        .get(cid)
        .is_some_and(|set| set.contains(gate_key));
    let muted = meta.is_some_and(|m| m.muted) || overlay_muted;
    let lhs_sym = gate_key_symbol(gate_key);

    // 1. Incoming Provenance links targeting this card or the gate's LHS symbol
    let mut linked_fresh: Option<String> = None;
    let mut linked_stale: Option<String> = None;
    for l in eff_links {
        if l.muted || l.to.card_id() != cid {
            continue;
        }
        let anchor_matches = match &l.to {
            LinkAnchor::Card { .. } => true,
            LinkAnchor::Symbol { symbol, .. } => symbol == lhs_sym,
            LinkAnchor::Region { .. } => false,
        };
        if !anchor_matches {
            continue;
        }
        if let LinkKind::Provenance {
            pinned_revision, ..
        } = &l.kind
        {
            let src_card = eff_cards.get(l.from.card_id());
            let src_name = src_card
                .map(|c| c.name.clone())
                .unwrap_or_else(|| l.from.card_id().to_string());
            let cur_rev = src_card.map(|c| c.revision).unwrap_or(0);
            if cur_rev > *pinned_revision {
                linked_stale = Some(format!("stale: {src_name}"));
            } else if linked_fresh.is_none() {
                linked_fresh = Some(src_name);
            }
        }
    }

    let (grounding, basis_source) = if let Some(s) = linked_stale {
        (GroundingStatus::Stale, Some(s))
    } else if let Some(f) = linked_fresh {
        (GroundingStatus::Verified, Some(f))
    } else if let Some(prov) = meta.and_then(|m| m.provenance.as_ref()) {
        provenance_grounding(prov)
    } else if let Some(prov) = model
        .symbols
        .get(lhs_sym)
        .and_then(|s| s.provenance.as_ref())
    {
        provenance_grounding(prov)
    } else {
        (GroundingStatus::Ungrounded, None)
    };

    let is_sacred = model
        .symbols
        .get(lhs_sym)
        .is_some_and(|s| s.lock == SymbolLock::Sacred);
    let has_target_prov = matches!(
        meta.and_then(|m| m.provenance.as_ref()),
        Some(Provenance::Target { .. })
    );

    let visual_grade = if tier == GateTier::Target || has_target_prov {
        GateVisualGrade::Target
    } else if tier == GateTier::Hypothesis {
        GateVisualGrade::Guess
    } else if grounding == GroundingStatus::Verified || is_sacred {
        GateVisualGrade::Wall
    } else {
        GateVisualGrade::Guess
    };

    (tier, muted, grounding, visual_grade, basis_source)
}

pub(crate) fn populate_snapshot_epistemics(doc: &Document, snapshot: &mut EvaluatedSnapshot) {
    let mut enforced_total = 0u32;
    let mut enforced_pass = 0u32;
    let mut advisory_total = 0u32;
    let mut advisory_pass = 0u32;
    let mut muted_count = 0u32;
    let mut ungrounded_hard = 0u32;

    let mut best_enforced: Option<BottleneckGate> = None;
    let mut best_advisory: Option<BottleneckGate> = None;
    let mut load_bearing: Vec<LoadBearingItem> = Vec::new();

    for (cid, ce) in &snapshot.cards {
        if ce.status == CardStatus::Muted {
            continue;
        }
        let card_name = doc
            .cards
            .get(cid)
            .map(|c| c.name.clone())
            .unwrap_or_else(|| cid.clone());
        for g in &ce.gates {
            if g.muted {
                muted_count += 1;
                continue;
            }
            let margin = g
                .margin_pct
                .unwrap_or(if g.pass { 100.0 } else { -100.0 });
            if g.tier == GateTier::Hard {
                enforced_total += 1;
                if g.pass {
                    enforced_pass += 1;
                }
                if matches!(
                    g.grounding,
                    GroundingStatus::Ungrounded | GroundingStatus::Estimated | GroundingStatus::Stale
                ) {
                    if g.grounding == GroundingStatus::Ungrounded {
                        ungrounded_hard += 1;
                    }
                    // Flag ungrounded/estimated/stale enforced gates that are failing or tight (< 15%)
                    if !g.pass || margin < 15.0 {
                        let urgency = if !g.pass {
                            100.0 + (-margin).min(100.0)
                        } else {
                            (15.0 - margin).max(1.0) * 4.0
                        };
                        let reason = if !g.pass {
                            format!("failing ({:.1}%) & {:?}", margin, g.grounding)
                        } else {
                            format!("tight ({:.1}% margin) & {:?}", margin, g.grounding)
                        };
                        load_bearing.push(LoadBearingItem {
                            card_id: cid.clone(),
                            card_name: card_name.clone(),
                            kind: LoadBearingKind::Gate,
                            symbol: Some(gate_key_symbol(&g.gate_key).to_string()),
                            gate_key: Some(g.gate_key.clone()),
                            line_index: Some(g.line_index),
                            raw: g.raw.clone(),
                            grounding: g.grounding,
                            visual_grade: g.visual_grade,
                            score: (urgency * 10.0).round() / 10.0,
                            reason,
                        });
                    }
                }
                let cand = BottleneckGate {
                    card_id: cid.clone(),
                    card_name: card_name.clone(),
                    line_index: g.line_index,
                    gate_key: g.gate_key.clone(),
                    raw: g.raw.clone(),
                    margin_pct: margin,
                    pass: g.pass,
                    tier: g.tier,
                    grounding: g.grounding,
                    visual_grade: g.visual_grade,
                };
                if best_enforced
                    .as_ref()
                    .is_none_or(|b| cand.margin_pct < b.margin_pct)
                {
                    best_enforced = Some(cand);
                }
            } else {
                advisory_total += 1;
                if g.pass {
                    advisory_pass += 1;
                }
                let cand = BottleneckGate {
                    card_id: cid.clone(),
                    card_name: card_name.clone(),
                    line_index: g.line_index,
                    gate_key: g.gate_key.clone(),
                    raw: g.raw.clone(),
                    margin_pct: margin,
                    pass: g.pass,
                    tier: g.tier,
                    grounding: g.grounding,
                    visual_grade: g.visual_grade,
                };
                if best_advisory
                    .as_ref()
                    .is_none_or(|b| cand.margin_pct < b.margin_pct)
                {
                    best_advisory = Some(cand);
                }
            }
        }
    }

    load_bearing.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.card_id.cmp(&b.card_id))
    });
    load_bearing.truncate(12);

    snapshot.total_gates = enforced_total;
    snapshot.passing_gates = enforced_pass;
    snapshot.advisory_total_gates = advisory_total;
    snapshot.advisory_passing_gates = advisory_pass;
    snapshot.muted_gates = muted_count;
    snapshot.ungrounded_hard_gates = ungrounded_hard;
    snapshot.bottleneck = best_enforced.or(best_advisory);
    snapshot.load_bearing = load_bearing;
}

pub(crate) fn parse_unit_dim(unit: &str) -> Option<(Dimension, bool)> {
    let trimmed = unit.trim();
    if trimmed == "°C" || trimmed == "degC" || trimmed == "°F" || trimmed == "degF" {
        return Some((Dimension::TEMPERATURE, true));
    }
    parse_unit_expression(trimmed)
        .ok()
        .map(|q| (q.dimension, false))
}

pub(crate) fn quantity_to_value(q: Quantity) -> Value {
    Value::Scalar {
        value: q.value,
        unit: reading_unit(q),
        absolute: q.absolute,
    }
}

fn tarjan_scc<'a>(
    nodes: &BTreeSet<&'a str>,
    deps_of: &HashMap<&'a str, Vec<&'a str>>,
) -> Vec<Vec<&'a str>> {
    struct State<'a> {
        index: usize,
        indices: HashMap<&'a str, usize>,
        lowlink: HashMap<&'a str, usize>,
        on_stack: HashSet<&'a str>,
        stack: Vec<&'a str>,
        sccs: Vec<Vec<&'a str>>,
    }

    fn strongconnect<'a>(
        v: &'a str,
        deps_of: &HashMap<&'a str, Vec<&'a str>>,
        st: &mut State<'a>,
    ) {
        st.indices.insert(v, st.index);
        st.lowlink.insert(v, st.index);
        st.index += 1;
        st.stack.push(v);
        st.on_stack.insert(v);

        if let Some(deps) = deps_of.get(v) {
            for &w in deps {
                if !st.indices.contains_key(w) {
                    strongconnect(w, deps_of, st);
                    let lw = st.lowlink[w];
                    let lv = st.lowlink[v].min(lw);
                    st.lowlink.insert(v, lv);
                } else if st.on_stack.contains(w) {
                    let iw = st.indices[w];
                    let lv = st.lowlink[v].min(iw);
                    st.lowlink.insert(v, lv);
                }
            }
        }

        if st.lowlink[v] == st.indices[v] {
            let mut scc = Vec::new();
            while let Some(w) = st.stack.pop() {
                st.on_stack.remove(w);
                scc.push(w);
                if w == v {
                    break;
                }
            }
            scc.sort_unstable();
            st.sccs.push(scc);
        }
    }

    let mut st = State {
        index: 0,
        indices: HashMap::new(),
        lowlink: HashMap::new(),
        on_stack: HashSet::new(),
        stack: Vec::new(),
        sccs: Vec::new(),
    };
    for &n in nodes {
        if !st.indices.contains_key(n) {
            strongconnect(n, deps_of, &mut st);
        }
    }
    st.sccs
}

/// Type-II Anderson Acceleration (`m = 4` history window) for cross-card coupled SCCs,
/// with per-coordinate scale normalization and safe fallback to damped Gauss-Seidel.
struct AndersonAccelerator {
    keys: Vec<(String, String)>,
    prev_x: Option<Vec<f64>>,
    prev_f: Option<Vec<f64>>,
    prev_norm: Option<f64>,
    dx_hist: Vec<Vec<f64>>,
    df_hist: Vec<Vec<f64>>,
    omega: f64,
}

impl AndersonAccelerator {
    const MAX_HISTORY: usize = 4;

    fn new() -> Self {
        Self {
            keys: Vec::new(),
            prev_x: None,
            prev_f: None,
            prev_norm: None,
            dx_hist: Vec::new(),
            df_hist: Vec::new(),
            omega: 0.5,
        }
    }

    fn reset(&mut self, keys: Vec<(String, String)>) {
        self.keys = keys;
        self.prev_x = None;
        self.prev_f = None;
        self.prev_norm = None;
        self.dx_hist.clear();
        self.df_hist.clear();
        self.omega = 0.5;
    }

    fn step(
        &mut self,
        scc: &[&str],
        prev_vals: &BTreeMap<String, BTreeMap<String, Quantity>>,
        raw_card_values: &mut BTreeMap<CardId, BTreeMap<String, Quantity>>,
    ) {
        let mut keys: Vec<(String, String)> = Vec::new();
        let mut x: Vec<f64> = Vec::new();
        let mut g: Vec<f64> = Vec::new();

        for &cid in scc {
            if let (Some(pm), Some(cm)) = (prev_vals.get(cid), raw_card_values.get(cid)) {
                for (sym, cq) in cm {
                    if let Some(pq) = pm.get(sym) {
                        if pq.dimension.same(cq.dimension) && pq.absolute == cq.absolute {
                            keys.push((cid.to_string(), sym.clone()));
                            x.push(pq.value);
                            g.push(cq.value);
                        }
                    }
                }
            }
        }

        let n = x.len();
        if n == 0 {
            return;
        }

        let f: Vec<f64> = (0..n).map(|i| g[i] - x[i]).collect();
        let scales: Vec<f64> = (0..n)
            .map(|i| g[i].abs().max(x[i].abs()).max(1e-30))
            .collect();
        let f_norm = (0..n)
            .map(|i| (f[i] / scales[i]).abs())
            .fold(0.0_f64, f64::max);

        if self.keys != keys {
            self.reset(keys.clone());
        } else if let Some(prev_norm) = self.prev_norm {
            if !f_norm.is_finite() || f_norm > 5.0 * prev_norm.max(1e-12) {
                // Residual spiked: restart history and tighten damping
                self.dx_hist.clear();
                self.df_hist.clear();
                self.omega = (self.omega * 0.5).max(0.15);
            } else {
                if let (Some(px), Some(pf)) = (&self.prev_x, &self.prev_f) {
                    let dx: Vec<f64> = (0..n).map(|i| x[i] - px[i]).collect();
                    let df: Vec<f64> = (0..n).map(|i| f[i] - pf[i]).collect();
                    self.dx_hist.push(dx);
                    self.df_hist.push(df);
                    if self.dx_hist.len() > Self::MAX_HISTORY {
                        self.dx_hist.remove(0);
                        self.df_hist.remove(0);
                    }
                }
                if f_norm < prev_norm {
                    self.omega = (self.omega * 1.08).min(0.85);
                } else {
                    self.omega = (self.omega * 0.7).max(0.2);
                }
            }
        }

        self.prev_x = Some(x.clone());
        self.prev_f = Some(f.clone());
        self.prev_norm = Some(f_norm);

        let mut next_x: Option<Vec<f64>> = None;
        let m = self.dx_hist.len();
        if m > 0 {
            let mut gram = vec![vec![0.0_f64; m]; m];
            let mut rhs = vec![0.0_f64; m];
            for p in 0..m {
                for q in p..m {
                    let mut dot = 0.0;
                    for i in 0..n {
                        let s = scales[i];
                        dot += (self.df_hist[p][i] / s) * (self.df_hist[q][i] / s);
                    }
                    gram[p][q] = dot;
                    gram[q][p] = dot;
                }
                let mut rdot = 0.0;
                for i in 0..n {
                    let s = scales[i];
                    rdot += (self.df_hist[p][i] / s) * (f[i] / s);
                }
                rhs[p] = rdot;
            }
            let trace: f64 = (0..m).map(|p| gram[p][p]).sum();
            let reg = 1e-12 * (trace / m as f64).max(0.0) + 1e-18;
            for (p, row) in gram.iter_mut().enumerate() {
                row[p] += reg;
            }

            if let Some(gamma) = explore::solve_linear_system(gram, rhs) {
                let gamma_l1: f64 = gamma.iter().map(|v| v.abs()).sum();
                if gamma.iter().all(|v| v.is_finite()) && gamma_l1 <= 50.0 {
                    let beta = 0.85_f64;
                    let mut cand = Vec::with_capacity(n);
                    let mut ok = true;
                    let mut step_norm = 0.0_f64;
                    for i in 0..n {
                        let mut val = x[i] + beta * f[i];
                        for j in 0..m {
                            val -= gamma[j] * (self.dx_hist[j][i] + beta * self.df_hist[j][i]);
                        }
                        if !val.is_finite() {
                            ok = false;
                            break;
                        }
                        step_norm = step_norm.max(((val - x[i]) / scales[i]).abs());
                        cand.push(val);
                    }
                    if ok && step_norm <= 10.0 * f_norm.max(1.0) {
                        next_x = Some(cand);
                    } else {
                        self.dx_hist.clear();
                        self.df_hist.clear();
                    }
                } else {
                    self.dx_hist.clear();
                    self.df_hist.clear();
                }
            } else {
                self.dx_hist.clear();
                self.df_hist.clear();
            }
        }

        let chosen = next_x.unwrap_or_else(|| {
            (0..n)
                .map(|i| {
                    let v = x[i] + self.omega * f[i];
                    if v.is_finite() {
                        v
                    } else {
                        x[i] + 0.25 * f[i]
                    }
                })
                .collect()
        });

        for ((cid, sym), val) in keys.into_iter().zip(chosen) {
            if let Some(cm) = raw_card_values.get_mut(&cid) {
                if let Some(cq) = cm.get_mut(&sym) {
                    cq.value = val;
                }
            }
        }
    }
}

/// Bottom-up post-pass over the `parent_id` forest populating `CardEval.subtree_rollups`
/// from non-muted descendants' `SymbolMeta.rollup` (`Sum | Max | Min`) quantities.
/// Runs strictly after `tarjan_scc` (never adds `parent -> child` cycle edges).
fn populate_subtree_rollups(
    eff_cards: &BTreeMap<&str, &Card>,
    overlay: &MergedCaseOverlay,
    raw_card_values: &BTreeMap<CardId, BTreeMap<String, Quantity>>,
    card_evals: &mut BTreeMap<CardId, CardEval>,
) {
    let mut children_of: HashMap<&str, Vec<&str>> = HashMap::new();
    for (&cid, card) in eff_cards {
        if let Some(pid) = card.parent_id.as_deref() {
            if pid != cid && eff_cards.contains_key(pid) {
                children_of.entry(pid).or_default().push(cid);
            }
        }
    }
    if children_of.is_empty() {
        return;
    }
    for kids in children_of.values_mut() {
        kids.sort_unstable();
    }

    fn merge_rollup(
        acc: &mut BTreeMap<String, (RollupKind, Quantity)>,
        sym: &str,
        kind: RollupKind,
        q: Quantity,
    ) {
        if !q.value.is_finite() {
            return;
        }
        match acc.get_mut(sym) {
            None => {
                acc.insert(sym.to_string(), (kind, q));
            }
            Some((existing_kind, prev)) => {
                if !prev.dimension.same(q.dimension) || prev.absolute != q.absolute {
                    return;
                }
                match *existing_kind {
                    RollupKind::Sum => {
                        if let Ok(sum) = prev.checked_add(q) {
                            *prev = sum;
                        }
                    }
                    RollupKind::Max => {
                        if q.value > prev.value {
                            *prev = q;
                        }
                    }
                    RollupKind::Min => {
                        if q.value < prev.value {
                            *prev = q;
                        }
                    }
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn dfs<'a>(
        cid: &'a str,
        eff_cards: &BTreeMap<&'a str, &'a Card>,
        overlay: &MergedCaseOverlay,
        children_of: &HashMap<&'a str, Vec<&'a str>>,
        raw_card_values: &BTreeMap<CardId, BTreeMap<String, Quantity>>,
        visiting: &mut HashSet<&'a str>,
        memo: &mut HashMap<&'a str, BTreeMap<String, (RollupKind, Quantity)>>,
    ) {
        if memo.contains_key(cid) || !visiting.insert(cid) {
            return;
        }
        let mut sub_acc: BTreeMap<String, (RollupKind, Quantity)> = BTreeMap::new();
        if let Some(kids) = children_of.get(cid) {
            for &kid in kids {
                let Some(kid_card) = eff_cards.get(kid) else {
                    continue;
                };
                if kid_card.muted || overlay.muted_cards.contains(kid) {
                    continue;
                }
                dfs(
                    kid,
                    eff_cards,
                    overlay,
                    children_of,
                    raw_card_values,
                    visiting,
                    memo,
                );
                if let Some(kid_sub) = memo.get(kid) {
                    for (sym, &(kind, q)) in kid_sub {
                        merge_rollup(&mut sub_acc, sym, kind, q);
                    }
                }
                if let (Some(model), Some(vals)) = (&kid_card.model, raw_card_values.get(kid)) {
                    for (sym, meta) in &model.symbols {
                        if let Some(kind) = meta.rollup {
                            if let Some(&q) = vals.get(sym) {
                                merge_rollup(&mut sub_acc, sym, kind, q);
                            }
                        }
                    }
                }
            }
        }
        visiting.remove(cid);
        memo.insert(cid, sub_acc);
    }

    let mut visiting: HashSet<&str> = HashSet::new();
    let mut memo: HashMap<&str, BTreeMap<String, (RollupKind, Quantity)>> = HashMap::new();
    for &pid in children_of.keys() {
        dfs(
            pid,
            eff_cards,
            overlay,
            &children_of,
            raw_card_values,
            &mut visiting,
            &mut memo,
        );
    }

    for (&pid, rollups) in &memo {
        if rollups.is_empty() {
            continue;
        }
        if eff_cards[pid].muted || overlay.muted_cards.contains(pid) {
            continue;
        }
        let mut sym_map = BTreeMap::new();
        for (sym, &(_kind, q)) in rollups {
            sym_map.insert(
                sym.clone(),
                SymbolEval {
                    symbol: sym.clone(),
                    value: quantity_to_value(q),
                    formatted: display(q, None),
                    error: None,
                },
            );
        }
        let entry = card_evals
            .entry(pid.to_string())
            .or_insert_with(|| CardEval {
                card_id: pid.to_string(),
                active_tab: None,
                status: CardStatus::Ready,
                symbols: BTreeMap::new(),
                gates: Vec::new(),
                errors: BTreeMap::new(),
                bound_symbols: Vec::new(),
                telemetry: CardTelemetry::default(),
                artifacts: Vec::new(),
                subtree_rollups: BTreeMap::new(),
                sketch: None,
            });
        entry.subtree_rollups = sym_map;
    }
}

pub(crate) fn evaluate_core(
    doc: &Document,
    active_cases: &[CaseId],
    transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
    plugins: &PluginResultStore,
    draw_idx: usize,
    draw_count: usize,
) -> InternalEval {
    let overlay = merge_cases(doc, active_cases);
    let case_key = active_cases.join("+");

    // Effective card & link tables (base + Case structural overlays)
    let mut eff_cards: BTreeMap<&str, &Card> = doc
        .cards
        .iter()
        .map(|(k, v)| (k.as_str(), v))
        .collect();
    for c in &overlay.added_cards {
        eff_cards.insert(c.id.as_str(), c);
    }

    let mut eff_links: Vec<&Link> = doc.links.values().collect();
    for l in &overlay.added_links {
        eff_links.push(l);
    }

    let model_card_ids: BTreeSet<&str> = eff_cards
        .iter()
        .filter_map(|(&id, c)| if c.model.is_some() { Some(id) } else { None })
        .collect();

    let mut deps_of: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut incoming_links: HashMap<&str, Vec<usize>> = HashMap::new();

    for (idx, link) in eff_links.iter().enumerate() {
        if link.muted || !matches!(link.kind, LinkKind::Flow { .. }) {
            continue;
        }
        let from_id = link.from.card_id();
        let to_id = link.to.card_id();
        if model_card_ids.contains(to_id) {
            if model_card_ids.contains(from_id) {
                deps_of.entry(to_id).or_default().push(from_id);
                incoming_links.entry(to_id).or_default().push(idx);
            } else if eff_cards.get(from_id).is_some_and(|c| c.data.is_some()) {
                // Allow pure DataLayer cards (`model: None, data: Some(...)`) to link to Model cards
                incoming_links.entry(to_id).or_default().push(idx);
            }
        }
    }

    for &cid in &model_card_ids {
        if let Some((_, tab)) = active_tab_for_card(eff_cards[cid], &overlay) {
            if let TabFidelity::Linked { card_id: linked_id } = &tab.fidelity {
                if model_card_ids.contains(linked_id.as_str()) {
                    deps_of.entry(cid).or_default().push(linked_id.as_str());
                }
            }
        }
    }

    let sccs = tarjan_scc(&model_card_ids, &deps_of);

    let mut link_evals: Vec<Option<LinkEval>> = vec![None; eff_links.len()];
    let mut raw_card_values: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
    let mut raw_display_units: BTreeMap<CardId, BTreeMap<String, String>> = BTreeMap::new();
    let mut raw_series: BTreeMap<CardId, BTreeMap<String, Value>> = BTreeMap::new();
    let mut card_evals: BTreeMap<CardId, CardEval> = BTreeMap::new();
    let mut failed_cycle_cards: HashSet<&str> = HashSet::new();

    // Parse all Card.data inline CSV tables once per evaluation
    let mut parsed_tables: BTreeMap<CardId, tables::ParsedTable> = BTreeMap::new();
    for (&cid, card) in &eff_cards {
        if let Some(data) = &card.data {
            if let Some(t) = tables::ParsedTable::from_data_layer(data) {
                parsed_tables.insert(cid.to_string(), t);
            }
        }
    }

    for scc in sccs {
        if scc.len() == 1 {
            let cid = scc[0];
            eval_single_card(
                &eff_cards,
                cid,
                &case_key,
                &overlay,
                transient_overrides,
                plugins,
                &parsed_tables,
                &eff_links,
                &incoming_links,
                &failed_cycle_cards,
                &mut link_evals,
                &mut raw_card_values,
                &mut raw_display_units,
                &mut raw_series,
                &mut card_evals,
                None,
                draw_idx,
                draw_count,
            );
        } else {
            let all_iterative = scc.iter().all(|&cid| {
                eff_cards[cid]
                    .model
                    .as_ref()
                    .is_some_and(|m| m.iterative)
            });
            if !all_iterative {
                for &cid in &scc {
                    failed_cycle_cards.insert(cid);
                }
                for &cid in &scc {
                    eval_single_card(
                        &eff_cards,
                        cid,
                        &case_key,
                        &overlay,
                        transient_overrides,
                        plugins,
                        &parsed_tables,
                        &eff_links,
                        &incoming_links,
                        &failed_cycle_cards,
                        &mut link_evals,
                        &mut raw_card_values,
                        &mut raw_display_units,
                        &mut raw_series,
                        &mut card_evals,
                        None,
                        draw_idx,
                        draw_count,
                    );
                }
            } else {
                const MAX_ITERS: usize = 120;
                const TOL: f64 = 1e-6;
                let mut converged = false;
                let mut anderson = AndersonAccelerator::new();

                for iter in 0..MAX_ITERS {
                    let prev_vals: BTreeMap<String, BTreeMap<String, Quantity>> = scc
                        .iter()
                        .filter_map(|&cid| {
                            raw_card_values
                                .get(cid)
                                .map(|m| (cid.to_string(), m.clone()))
                        })
                        .collect();

                    for &cid in &scc {
                        eval_single_card(
                            &eff_cards,
                            cid,
                            &case_key,
                            &overlay,
                            transient_overrides,
                            plugins,
                            &parsed_tables,
                            &eff_links,
                            &incoming_links,
                            &failed_cycle_cards,
                            &mut link_evals,
                            &mut raw_card_values,
                            &mut raw_display_units,
                            &mut raw_series,
                            &mut card_evals,
                            Some(&scc),
                            draw_idx,
                            draw_count,
                        );
                    }

                    if iter > 0 {
                        let mut max_rel = 0.0_f64;
                        let mut any = false;
                        // First pass: check convergence across all SCC symbols before mutating
                        for &cid in &scc {
                            if let (Some(pm), Some(cm)) =
                                (prev_vals.get(cid), raw_card_values.get(cid))
                            {
                                for (sym, cq) in cm {
                                    if let Some(pq) = pm.get(sym) {
                                        if pq.dimension.same(cq.dimension)
                                            && pq.absolute == cq.absolute
                                        {
                                            let diff = (cq.value - pq.value).abs();
                                            let scale = cq.value.abs().max(pq.value.abs()).max(1e-30);
                                            max_rel = max_rel.max(diff / scale);
                                            any = true;
                                        }
                                    }
                                }
                            }
                        }
                        if any && max_rel < TOL {
                            converged = true;
                            break;
                        }

                        // Second pass: Type-II Anderson Acceleration (m = 4) with damped Gauss-Seidel fallback
                        anderson.step(&scc, &prev_vals, &mut raw_card_values);
                    }
                }
                if !converged {
                    for &cid in &scc {
                        if let Some(ce) = card_evals.get_mut(cid) {
                            ce.status = CardStatus::Error {
                                message: "Coupled feedback loop did not converge within 120 iterations."
                                    .to_string(),
                            };
                        }
                    }
                }
            }
        }
    }

    // Bottom-up post-pass over parent_id hierarchy for subtree_rollups (zero cycle edges in tarjan_scc)
    populate_subtree_rollups(&eff_cards, &overlay, &raw_card_values, &mut card_evals);

    let mut total_gates: u32 = 0;
    let mut passing_gates: u32 = 0;
    for ce in card_evals.values() {
        if ce.status == CardStatus::Muted {
            continue;
        }
        for g in &ce.gates {
            if !is_gate_enforced(g.tier, g.muted) {
                continue;
            }
            total_gates += 1;
            if g.pass {
                passing_gates += 1;
            }
        }
    }

    let final_links: Vec<LinkEval> = eff_links
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let is_muted_card = |cid: &str| {
                eff_cards.get(cid).is_some_and(|c| c.muted)
                    || overlay.muted_cards.contains(cid)
                    || matches!(card_evals.get(cid).map(|ce| &ce.status), Some(CardStatus::Muted))
            };
            if l.muted || is_muted_card(l.from.card_id()) || is_muted_card(l.to.card_id()) {
                return LinkEval {
                    link_id: l.id.clone(),
                    status: LinkStatus::Muted,
                    formatted: "muted".to_string(),
                    message: None,
                };
            }
            if let LinkKind::Provenance {
                pinned_revision, ..
            } = &l.kind
            {
                let cur_rev = eff_cards
                    .get(l.from.card_id())
                    .map(|c| c.revision)
                    .unwrap_or(0);
                let stale = cur_rev > *pinned_revision;
                return LinkEval {
                    link_id: l.id.clone(),
                    status: if stale {
                        LinkStatus::Stale
                    } else {
                        LinkStatus::Ok
                    },
                    formatted: if stale {
                        "stale".to_string()
                    } else {
                        "cited".to_string()
                    },
                    message: None,
                };
            }
            link_evals[i].clone().unwrap_or(LinkEval {
                link_id: l.id.clone(),
                status: LinkStatus::Error,
                formatted: "—".to_string(),
                message: Some("Flow link endpoint has no model layer.".to_string()),
            })
        })
        .collect();

    let mut snapshot = EvaluatedSnapshot {
        revision: doc.revision,
        active_cases: active_cases.to_vec(),
        cards: card_evals,
        links: final_links,
        total_gates,
        passing_gates,
        advisory_total_gates: 0,
        advisory_passing_gates: 0,
        muted_gates: 0,
        ungrounded_hard_gates: 0,
        bottleneck: None,
        load_bearing: Vec::new(),
        case_errors: overlay.errors,
        compare_matrix: CompareMatrix::default(),
        stale_links: Vec::new(),
    };
    populate_snapshot_epistemics(doc, &mut snapshot);

    InternalEval {
        snapshot,
        raw_card_values,
        raw_display_units,
    }
}

#[allow(clippy::too_many_arguments)]
fn eval_single_card(
    eff_cards: &BTreeMap<&str, &Card>,
    cid: &str,
    case_key: &str,
    overlay: &MergedCaseOverlay,
    transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
    plugins: &PluginResultStore,
    parsed_tables: &BTreeMap<CardId, tables::ParsedTable>,
    eff_links: &[&Link],
    incoming_links: &HashMap<&str, Vec<usize>>,
    failed_cycle_cards: &HashSet<&str>,
    link_evals: &mut [Option<LinkEval>],
    raw_card_values: &mut BTreeMap<CardId, BTreeMap<String, Quantity>>,
    raw_display_units: &mut BTreeMap<CardId, BTreeMap<String, String>>,
    raw_series: &mut BTreeMap<CardId, BTreeMap<String, Value>>,
    card_evals: &mut BTreeMap<CardId, CardEval>,
    active_scc: Option<&[&str]>,
    draw_idx: usize,
    draw_count: usize,
) {
    let card = eff_cards[cid];
    let Some(model) = &card.model else {
        return;
    };
    let Some((active_tab_id, tab)) = active_tab_for_card(card, overlay) else {
        return;
    };

    let is_muted = card.muted || overlay.muted_cards.contains(cid);
    if is_muted {
        if let Some(inc_indices) = incoming_links.get(cid) {
            for &l_idx in inc_indices {
                link_evals[l_idx] = Some(LinkEval {
                    link_id: eff_links[l_idx].id.clone(),
                    status: LinkStatus::Muted,
                    formatted: "muted".to_string(),
                    message: None,
                });
            }
        }
        card_evals.insert(
            cid.to_string(),
            CardEval {
                card_id: cid.to_string(),
                active_tab: Some(active_tab_id.to_string()),
                status: CardStatus::Muted,
                symbols: BTreeMap::new(),
                gates: Vec::new(),
                errors: BTreeMap::new(),
                bound_symbols: Vec::new(),
                telemetry: CardTelemetry::default(),
                artifacts: Vec::new(),
                subtree_rollups: BTreeMap::new(),
                sketch: None,
            },
        );
        return;
    }

    let mut overrides: BTreeMap<String, Quantity> = BTreeMap::new();
    let mut link_bound_symbols: BTreeSet<String> = BTreeSet::new();
    let mut bound_symbols: BTreeSet<String> = BTreeSet::new();
    let mut upstream_pending = false;

    // 1. Linked tab values
    if let TabFidelity::Linked {
        card_id: linked_id,
    } = &tab.fidelity
    {
        if let Some(linked_vals) = raw_card_values.get(linked_id) {
            for (sym, &q) in linked_vals {
                overrides.insert(sym.clone(), q);
            }
        }
    }

    // 2. Incoming Flow Links FIRST (Local Literal < Flow Link < Case Override < Transient Scrub),
    //    with many-to-one bus aggregation and pure DataLayer table links!
    let mut plugin_inputs: BTreeMap<String, Quantity> = BTreeMap::new();
    let mut bus_buckets: BTreeMap<String, Vec<(usize, Quantity)>> = BTreeMap::new();
    let mut card_series: BTreeMap<String, Value> = BTreeMap::new();
    let mut card_tables: BTreeMap<String, tables::ParsedTable> = BTreeMap::new();
    if let Some(own_tbl) = parsed_tables.get(cid) {
        card_tables.insert("self".to_string(), own_tbl.clone());
        card_tables.insert(cid.to_string(), own_tbl.clone());
        card_tables.insert(card.name.clone(), own_tbl.clone());
    }

    if let Some(inc_indices) = incoming_links.get(cid) {
        for &l_idx in inc_indices {
            let link = eff_links[l_idx];
            let from_cid = link.from.card_id();
            let from_card_opt = eff_cards.get(from_cid).copied();
            let from_is_muted = from_card_opt.is_some_and(|c| c.muted)
                || overlay.muted_cards.contains(from_cid)
                || card_evals
                    .get(from_cid)
                    .is_some_and(|ce| ce.status == CardStatus::Muted);

            if failed_cycle_cards.contains(from_cid) {
                link_evals[l_idx] = Some(LinkEval {
                    link_id: link.id.clone(),
                    status: LinkStatus::Cycle,
                    formatted: "—".to_string(),
                    message: Some("Circular flow dependency detected.".to_string()),
                });
                continue;
            }
            if from_is_muted {
                link_evals[l_idx] = Some(LinkEval {
                    link_id: link.id.clone(),
                    status: LinkStatus::Muted,
                    formatted: "muted".to_string(),
                    message: None,
                });
                continue;
            }
            if let Some(ce) = card_evals.get(from_cid) {
                if matches!(ce.status, CardStatus::PendingPlugin { .. }) {
                    upstream_pending = true;
                    link_evals[l_idx] = Some(LinkEval {
                        link_id: link.id.clone(),
                        status: LinkStatus::Pending,
                        formatted: "…".to_string(),
                        message: Some("Waiting for upstream compute plugin.".to_string()),
                    });
                    continue;
                }
            }

            // Populate linked tables (including from pure DataLayer cards where `model: None`)
            let linked_tbl = parsed_tables.get(from_cid);
            if let Some(tbl) = linked_tbl {
                card_tables.insert(from_cid.to_string(), tbl.clone());
                if let Some(src_card) = from_card_opt {
                    card_tables.insert(src_card.name.clone(), tbl.clone());
                }
                if let LinkAnchor::Symbol { symbol, .. } = &link.to {
                    card_tables.insert(symbol.clone(), tbl.clone());
                }
            }

            let is_pure_data_source = from_card_opt.is_some_and(|c| c.model.is_none() && c.data.is_some());
            if is_pure_data_source || (linked_tbl.is_some() && !matches!(&link.from, LinkAnchor::Symbol { .. })) {
                if let Some(tbl) = linked_tbl {
                    link_evals[l_idx] = Some(LinkEval {
                        link_id: link.id.clone(),
                        status: LinkStatus::Ok,
                        formatted: format!("{} rows", tbl.row_count()),
                        message: None,
                    });
                } else {
                    link_evals[l_idx] = Some(LinkEval {
                        link_id: link.id.clone(),
                        status: LinkStatus::Error,
                        formatted: "—".to_string(),
                        message: Some(format!(
                            "Source data card '{from_cid}' has no parseable inline CSV table."
                        )),
                    });
                }
                continue;
            }

            let src_sym = match &link.from {
                LinkAnchor::Symbol { symbol, .. } => symbol.as_str(),
                _ => {
                    link_evals[l_idx] = Some(LinkEval {
                        link_id: link.id.clone(),
                        status: LinkStatus::Error,
                        formatted: "—".to_string(),
                        message: Some("Flow link source must anchor to a Symbol.".to_string()),
                    });
                    continue;
                }
            };
            let dst_sym = match &link.to {
                LinkAnchor::Symbol { symbol, .. } => symbol.as_str(),
                _ => src_sym,
            };

            if let Some(sv) = raw_series.get(from_cid).and_then(|m| m.get(src_sym)) {
                card_series.insert(dst_sym.to_string(), sv.clone());
                link_evals[l_idx] = Some(LinkEval {
                    link_id: link.id.clone(),
                    status: LinkStatus::Ok,
                    formatted: tables::format_axis_series_summary(sv),
                    message: None,
                });
                continue;
            }

            let src_qty = raw_card_values
                .get(from_cid)
                .and_then(|m| m.get(src_sym))
                .copied();

            let Some(qty) = src_qty else {
                if active_scc.is_some_and(|s| s.contains(&from_cid)) {
                    continue;
                }
                link_evals[l_idx] = Some(LinkEval {
                    link_id: link.id.clone(),
                    status: LinkStatus::MissingSource,
                    formatted: "—".to_string(),
                    message: Some(format!(
                        "Source symbol {src_sym} on {from_cid} has no evaluated value."
                    )),
                });
                continue;
            };

            // Optional declared unit guardrail on target symbol
            if let Some(meta) = model.symbols.get(dst_sym) {
                if let Some(expected_u) = &meta.unit {
                    if let Some((dst_dim, dst_abs)) = parse_unit_dim(expected_u) {
                        if !qty.dimension.same(dst_dim) || qty.absolute != dst_abs {
                            link_evals[l_idx] = Some(LinkEval {
                                link_id: link.id.clone(),
                                status: LinkStatus::UnitMismatch,
                                formatted: display(qty, None),
                                message: Some(format!(
                                    "Unit mismatch: link carries {} ({}), but {dst_sym} expects {expected_u}.",
                                    display(qty, None),
                                    unit_label(qty)
                                )),
                            });
                            continue;
                        }
                    }
                }
            }

            let link_pref_unit = raw_display_units
                .get(from_cid)
                .and_then(|m| m.get(src_sym))
                .map(String::as_str)
                .or_else(|| {
                    eff_cards
                        .get(from_cid)
                        .and_then(|c| c.model.as_ref())
                        .and_then(|m| m.symbols.get(src_sym))
                        .and_then(|meta| meta.unit.as_deref())
                })
                .or_else(|| {
                    model
                        .symbols
                        .get(dst_sym)
                        .and_then(|meta| meta.unit.as_deref())
                });

            bus_buckets
                .entry(dst_sym.to_string())
                .or_default()
                .push((l_idx, qty));
            link_evals[l_idx] = Some(LinkEval {
                link_id: link.id.clone(),
                status: LinkStatus::Ok,
                formatted: format_symbol_quantity(qty, link_pref_unit),
                message: None,
            });
        }
    }

    // Aggregate many-to-one bus buckets (defaulting to Sum when multiple flow links land on one symbol).
    // If incompatible units or affine temperature addition fails, mark all offending links Error!
    for (dst_sym, vals) in bus_buckets {
        let op = model
            .symbols
            .get(&dst_sym)
            .and_then(|m| m.bus_op)
            .unwrap_or(RollupKind::Sum);
        let mut acc = vals[0].1;
        let mut err_msg: Option<String> = None;
        for &(_, v) in &vals[1..] {
            if !acc.dimension.same(v.dimension) {
                err_msg = Some(format!(
                    "Bus '{dst_sym}' received incompatible units: {} and {}.",
                    unit_label(acc),
                    unit_label(v)
                ));
                break;
            }
            if acc.absolute != v.absolute {
                err_msg = Some(format!(
                    "Bus '{dst_sym}' mixes absolute temperature (°C) and temperature difference (K)."
                ));
                break;
            }
            match op {
                RollupKind::Sum => match acc.checked_add(v) {
                    Ok(s) => acc = s,
                    Err(e) => {
                        err_msg = Some(format!("Bus '{dst_sym}' aggregation failed: {e}"));
                        break;
                    }
                },
                RollupKind::Max => {
                    if v.value > acc.value {
                        acc = v;
                    }
                }
                RollupKind::Min => {
                    if v.value < acc.value {
                        acc = v;
                    }
                }
            }
        }
        if let Some(msg) = err_msg {
            for &(l_idx, q) in &vals {
                link_evals[l_idx] = Some(LinkEval {
                    link_id: eff_links[l_idx].id.clone(),
                    status: LinkStatus::Error,
                    formatted: display(q, None),
                    message: Some(msg.clone()),
                });
            }
        } else {
            link_bound_symbols.insert(dst_sym.clone());
            overrides.insert(dst_sym.clone(), acc);
            plugin_inputs.insert(dst_sym, acc);
        }
    }

    // 3. Case overrides (global, then card-scoped) take precedence over incoming Flow links!
    let tab_refs = collect_tab_symbols(tab);
    for (sym, &q) in &overlay.global_overrides {
        if tab_refs.contains(sym) || link_bound_symbols.contains(sym) {
            overrides.insert(sym.clone(), q);
            plugin_inputs.insert(sym.clone(), q);
            bound_symbols.insert(sym.clone());
        }
    }
    if let Some(scoped) = overlay.scoped_overrides.get(cid) {
        for (sym, &q) in scoped {
            overrides.insert(sym.clone(), q);
            plugin_inputs.insert(sym.clone(), q);
            bound_symbols.insert(sym.clone());
        }
    }

    // 4. Transient preview / sweep overrides (highest precedence)
    if let Some(t_map) = transient_overrides.and_then(|m| m.get(cid)) {
        for (sym, &q) in t_map {
            overrides.insert(sym.clone(), q);
            plugin_inputs.insert(sym.clone(), q);
        }
    }

    let mut card_status = if upstream_pending {
        CardStatus::Stale
    } else {
        CardStatus::Ready
    };

    // Card multiplicity counts (injected as built-in dimensionless quantities if not locally assigned)
    let installed_count = card.count;
    let active_count = overlay
        .active_counts
        .get(cid)
        .copied()
        .or(card.active_count)
        .unwrap_or(installed_count);

    let mut locally_assigned: HashSet<String> = HashSet::new();
    for line in &tab.lines {
        if let Ok(stmt) = parse_statement(line) {
            if stmt.relation == Relation::Assign && stmt.params.is_none() {
                locally_assigned.insert(stmt.name);
            }
        }
    }
    let mut injected_count = false;
    let mut injected_active_count = false;
    if !locally_assigned.contains("count") && !overrides.contains_key("count") {
        overrides.insert("count".to_string(), Quantity::scalar(installed_count));
        injected_count = true;
    }
    if !locally_assigned.contains("active_count") && !overrides.contains_key("active_count") {
        overrides.insert("active_count".to_string(), Quantity::scalar(active_count));
        injected_active_count = true;
    }

    let mut card_artifacts: Vec<ArtifactRef> = Vec::new();
    if let TabFidelity::Plugin { plugin_id } = &tab.fidelity {
        // Include Case overrides and pre-solvable local input equations so both linked and
        // standalone compute plugin cards produce deterministic, reactive input hashes.
        for (sym, &q) in &overrides {
            if (sym == "count" && injected_count && !tab_refs.contains("count"))
                || (sym == "active_count"
                    && injected_active_count
                    && !tab_refs.contains("active_count"))
            {
                continue;
            }
            plugin_inputs.entry(sym.clone()).or_insert(q);
        }
        let pre_lines: Vec<(String, String)> = tab
            .lines
            .iter()
            .enumerate()
            .filter(|(_, l)| !l.trim().is_empty())
            .map(|(i, l)| (i.to_string(), l.clone()))
            .collect();
        let local_solved = solve_lines(&pre_lines, &plugin_inputs);
        for (sym, q) in local_solved.values {
            plugin_inputs.entry(sym).or_insert(q);
        }

        let input_hash = plugin_input_hash(plugin_id, case_key, &plugin_inputs);
        if let Some(resp) = plugins.get(&input_hash) {
            for (sym, val) in &resp.outputs {
                match val {
                    Value::Scalar {
                        value,
                        unit,
                        absolute,
                    } => {
                        if let Ok(mut q) = Quantity::from_unit(*value, unit) {
                            if *absolute {
                                q.absolute = true;
                            }
                            overrides.insert(sym.clone(), q);
                        }
                    }
                    Value::AxisSeries { .. } => {
                        card_series.insert(sym.clone(), val.clone());
                    }
                    _ => {}
                }
            }
            for (idx, art) in resp.artifacts.iter().enumerate() {
                card_artifacts.push(ArtifactRef {
                    input_hash: input_hash.clone(),
                    index: idx as u32,
                    name: art.name.clone(),
                    mime: art.mime.clone(),
                    byte_length: art.data_base64.len() as u64,
                });
            }
        } else {
            card_status = CardStatus::PendingPlugin {
                plugin_id: plugin_id.clone(),
                input_hash,
            };
        }
    }

    // Solve equations (draw 0 = nominal, draw > 0 = correlated ensemble sample)
    let raw_numbered_lines: Vec<(String, String)> = tab
        .lines
        .iter()
        .enumerate()
        .filter(|(_, l)| !is_comment_or_blank(l))
        .map(|(i, l)| (i.to_string(), l.clone()))
        .collect();
    let (numbered_lines, table_errors) = tables::expand_series_and_table_calls_with_errors(
        &raw_numbered_lines,
        &card_series,
        &card_tables,
        &mut overrides,
    );

    let mut card_seed = 0x517cc1b727220a95u64;
    for b in cid.as_bytes() {
        card_seed = card_seed.wrapping_mul(31).wrapping_add(*b as u64);
    }

    let mut solved = if matches!(card_status, CardStatus::PendingPlugin { .. }) {
        manifold_math::Solved::default()
    } else if draw_idx == 0 {
        solve_lines(&numbered_lines, &overrides)
    } else {
        solve_lines_draw(&numbered_lines, &overrides, draw_idx, draw_count, card_seed)
    };

    let mut combined = overrides;
    for (k, v) in &solved.values {
        combined.insert(k.clone(), *v);
    }

    // Apply Card multiplicity (`count` vs `active_count`) for symbols that opt into scaling
    let mut any_scaled = false;
    for (sym, meta) in &model.symbols {
        let factor = match meta.scale_by {
            MultiplicityScale::None => 1.0,
            MultiplicityScale::InstalledCount => installed_count,
            MultiplicityScale::ActiveCount => active_count,
        };
        if (factor - 1.0).abs() > 1e-12 {
            if let Some(q) = combined.get_mut(sym) {
                if !q.absolute {
                    q.value *= factor;
                    any_scaled = true;
                }
            }
        }
    }

    // Re-evaluate inequality gates against scaled symbol values so e.g. a 4× card with
    // `P_out = 10 kW` (`scale_by: ActiveCount`) evaluates `P_out <= 35 kW` against 40 kW!
    if any_scaled && !solved.constraints.is_empty() {
        let gate_and_fn_lines: Vec<(String, String)> = numbered_lines
            .iter()
            .filter(|(id, _)| {
                solved.constraints.contains_key(id)
                    || solved
                        .statements
                        .get(id)
                        .is_some_and(|s| s.params.is_some())
            })
            .cloned()
            .collect();
        if !gate_and_fn_lines.is_empty() {
            let re_solved = if draw_idx == 0 {
                solve_lines(&gate_and_fn_lines, &combined)
            } else {
                solve_lines_draw(&gate_and_fn_lines, &combined, draw_idx, draw_count, card_seed)
            };
            for (line_id, c) in re_solved.constraints {
                solved.constraints.insert(line_id, c);
            }
        }
    }

    combined.retain(|k, _| !k.starts_with("__m_"));
    if injected_count && !model.symbols.contains_key("count") {
        combined.remove("count");
    }
    if injected_active_count && !model.symbols.contains_key("active_count") {
        combined.remove("active_count");
    }

    let mut symbols = BTreeMap::new();
    let mut card_display_units: BTreeMap<String, String> = BTreeMap::new();
    for (sym, &q) in &combined {
        let inline_unit = solved.display_units.get(sym).map(String::as_str);
        let meta_unit = model.symbols.get(sym).and_then(|m| m.unit.as_deref());
        let pref_unit = inline_unit.or(meta_unit);
        if let Some(u) = pref_unit.map(str::trim).filter(|u| !u.is_empty()) {
            if display_in_unit(q, u, None).is_ok() {
                card_display_units.insert(sym.clone(), u.to_string());
            }
        }
        // Check if an inline `in <unit>` on this symbol failed dimensional validation
        let inline_err = solved.statements.iter().find_map(|(line_id, stmt)| {
            if stmt.relation == Relation::Assign && stmt.name == *sym && stmt.display_unit.is_some()
            {
                solved.errors.get(line_id).cloned()
            } else {
                None
            }
        });
        let err = inline_err.or_else(|| {
            meta_unit.and_then(|u| {
                let (edim, eabs) = parse_unit_dim(u)?;
                if !q.dimension.same(edim) || q.absolute != eabs {
                    Some(format!("Expected {u}, got {}.", unit_label(q)))
                } else {
                    None
                }
            })
        });
        symbols.insert(
            sym.clone(),
            SymbolEval {
                symbol: sym.clone(),
                value: quantity_to_value(q),
                formatted: format_symbol_quantity(q, pref_unit),
                error: err,
            },
        );
    }
    if !card_display_units.is_empty() {
        raw_display_units.insert(cid.to_string(), card_display_units);
    }

    for (sym, sv) in &card_series {
        symbols.insert(
            sym.clone(),
            SymbolEval {
                symbol: sym.clone(),
                value: sv.clone(),
                formatted: tables::format_axis_series_summary(sv),
                error: None,
            },
        );
    }

    let tab_gate_keys = compute_tab_gate_keys(&tab.lines);
    let mut gates = Vec::new();
    let mut min_slack: Option<f64> = None;
    for (line_id, c) in &solved.constraints {
        let line_index = line_id.parse::<u32>().unwrap_or(0);
        let gate_key = tab_gate_keys
            .get(&line_index)
            .cloned()
            .unwrap_or_else(|| c.raw.clone());
        let (tier, muted, grounding, visual_grade, basis_source) = resolve_gate_epistemics(
            eff_cards,
            eff_links,
            cid,
            model,
            overlay,
            &gate_key,
        );
        let margin_pct = compute_gate_margin_pct(c.relation, c.actual, c.bound);
        if is_gate_enforced(tier, muted) {
            if let Some(m) = margin_pct {
                let ratio = m / 100.0;
                min_slack = Some(min_slack.map_or(ratio, |prev| prev.min(ratio)));
            }
        }
        gates.push(GateEval {
            line_index,
            gate_key,
            raw: c.raw.clone(),
            pass: c.pass,
            actual_formatted: display(c.actual, None),
            bound_formatted: display(c.bound, None),
            margin_pct,
            fail_prob: if c.pass { 0.0 } else { 1.0 },
            boundary_note: c.boundary.clone(),
            tier,
            muted,
            grounding,
            visual_grade,
            basis_source,
        });
    }
    gates.sort_by_key(|g| g.line_index);

    let mut errors = BTreeMap::new();
    for (line_id, msg) in &solved.errors {
        let line_index = line_id.parse::<u32>().unwrap_or(0);
        errors.insert(line_index, msg.clone());
    }
    for (line_id, msg) in table_errors {
        let line_index = line_id.parse::<u32>().unwrap_or(0);
        errors.insert(line_index, msg);
    }

    let fail_prob = if gates
        .iter()
        .any(|g| is_gate_enforced(g.tier, g.muted) && !g.pass)
    {
        1.0
    } else {
        0.0
    };

    raw_card_values.insert(cid.to_string(), combined);
    if !card_series.is_empty() {
        raw_series.insert(cid.to_string(), card_series);
    }
    card_evals.insert(
        cid.to_string(),
        CardEval {
            card_id: cid.to_string(),
            active_tab: Some(active_tab_id.to_string()),
            status: card_status,
            symbols,
            gates,
            errors,
            bound_symbols: bound_symbols.into_iter().collect(),
            telemetry: CardTelemetry {
                slack_ratio: min_slack,
                fail_prob,
                sparkline: Vec::new(),
            },
            artifacts: card_artifacts,
            subtree_rollups: BTreeMap::new(),
            sketch: None,
        },
    );
}

fn compute_gate_margin_pct(
    rel: manifold_math::Relation,
    actual: Quantity,
    bound: Quantity,
) -> Option<f64> {
    // Align mixed Kelvin / Celsius gates directly in Kelvin; only shift to °C when
    // both sides are affine temperatures so `300 K <= 100 degC` reports positive margin.
    let shift = if actual.absolute && bound.absolute {
        273.15
    } else {
        0.0
    };
    let a = actual.value - shift;
    let b = bound.value - shift;
    let signed_margin = match rel {
        manifold_math::Relation::Le | manifold_math::Relation::Lt => b - a,
        manifold_math::Relation::Ge | manifold_math::Relation::Gt => a - b,
        manifold_math::Relation::Assign => return None,
    };
    let denom = b.abs();
    if denom > 1e-30 {
        Some((signed_margin / denom) * 100.0)
    } else {
        // Bound is zero (e.g. `P_margin >= 0 W`): keep smooth monotonic scale across 0
        // without collapsing microscale non-zero bounds.
        Some((signed_margin / (a.abs() + 1.0)) * 100.0)
    }
}

#[derive(Clone)]
pub(crate) struct FastGateMeta {
    pub(crate) gate_key: String,
    pub(crate) tier: GateTier,
    pub(crate) muted: bool,
    pub(crate) grounding: GroundingStatus,
    pub(crate) visual_grade: GateVisualGrade,
    pub(crate) basis_source: Option<String>,
}

#[derive(Clone)]
pub(crate) struct FastGate {
    pub(crate) card_id: CardId,
    pub(crate) line_index: u32,
    pub(crate) gate_key: String,
    pub(crate) raw: String,
    pub(crate) pass: bool,
    pub(crate) margin_pct: Option<f64>,
    pub(crate) actual: Quantity,
    pub(crate) bound: Quantity,
    pub(crate) tier: GateTier,
    pub(crate) muted: bool,
    pub(crate) grounding: GroundingStatus,
    pub(crate) visual_grade: GateVisualGrade,
    pub(crate) basis_source: Option<String>,
}

pub(crate) struct FastEvalOut {
    pub(crate) raw_card_values: BTreeMap<CardId, BTreeMap<String, Quantity>>,
    pub(crate) gates: Vec<FastGate>,
    pub(crate) passing_gates: u32,
    pub(crate) total_gates: u32,
}

/// Pre-compiled scalar evaluation context that reuses case overlays, Tarjan SCC order,
/// parsed tables, and parsed statement ASTs across hundreds of grid/Jacobian evaluations.
pub(crate) struct FastEvalContext<'a> {
    doc: &'a Document,
    plugins: &'a PluginResultStore,
    overlay: MergedCaseOverlay,
    case_key: String,
    eff_links: Vec<Link>,
    incoming_links: HashMap<String, Vec<usize>>,
    sccs: Vec<Vec<String>>,
    card_to_scc: HashMap<String, usize>,
    scc_downstream: Vec<Vec<usize>>,
    scc_upstream: Vec<Vec<usize>>,
    parsed_tables: BTreeMap<String, tables::ParsedTable>,
    preparsed_lines: BTreeMap<String, manifold_math::ParsedLines>,
    raw_numbered_lines: BTreeMap<String, Vec<(String, String)>>,
    tab_refs: BTreeMap<String, HashSet<String>>,
    card_gate_meta: BTreeMap<String, BTreeMap<u32, FastGateMeta>>,
    base_raw_values: BTreeMap<CardId, BTreeMap<String, Quantity>>,
    base_raw_series: BTreeMap<CardId, BTreeMap<String, Value>>,
    base_card_gates: BTreeMap<CardId, Vec<FastGate>>,
    base_muted_set: HashSet<String>,
    base_pending_set: HashSet<String>,
    base_failed_cycle_cards: HashSet<String>,
}

impl<'a> FastEvalContext<'a> {
    pub(crate) fn new(
        doc: &'a Document,
        active_cases: &[CaseId],
        plugins: &'a PluginResultStore,
    ) -> Self {
        let mut ctx = Self::build_uninitialized(doc, active_cases, plugins);
        // Precompute baseline evaluation once so pruned evaluations only recompute dirty SCCs.
        let (
            base_raw_values,
            base_raw_series,
            base_card_gates,
            base_muted_set,
            base_pending_set,
            base_failed_cycle_cards,
        ) = ctx.eval_all_internal(None, None);
        ctx.base_raw_values = base_raw_values;
        ctx.base_raw_series = base_raw_series;
        ctx.base_card_gates = base_card_gates;
        ctx.base_muted_set = base_muted_set;
        ctx.base_pending_set = base_pending_set;
        ctx.base_failed_cycle_cards = base_failed_cycle_cards;
        ctx
    }

    /// Lightweight constructor for `evaluate_with_ensemble`: skips the redundant baseline pass
    /// since draw 0 was already evaluated by `evaluate_core`.
    pub(crate) fn new_for_ensemble(
        doc: &'a Document,
        active_cases: &[CaseId],
        plugins: &'a PluginResultStore,
    ) -> Self {
        Self::build_uninitialized(doc, active_cases, plugins)
    }

    /// Constructor for stateful RK4 transient integration steps: compiles synthetic
    /// `__rate_<sym> = <rate_expr>` statements into each stateful card's `ParsedLines` and
    /// rewrites `prev(ref_sym, init)` calls to `__prev_<ref_sym>` when prior-step values exist.
    fn new_for_stateful_step(
        doc: &'a Document,
        active_cases: &[CaseId],
        plugins: &'a PluginResultStore,
        state_decls: &[StateDecl],
        prev_vals: &BTreeMap<CardId, BTreeMap<String, Quantity>>,
    ) -> Self {
        let mut ctx = Self::build_uninitialized(doc, active_cases, plugins);

        if !prev_vals.is_empty() {
            for (cid, parsed) in &mut ctx.preparsed_lines {
                let avail = available_prevs_for_card(cid, prev_vals);
                if avail.is_empty() {
                    continue;
                }
                for stmt in parsed.statements.values_mut() {
                    if expr_has_prev(&stmt.expression) {
                        stmt.expression = rewrite_prev_calls(&stmt.expression, &avail);
                    }
                }
            }
        }

        for decl in state_decls {
            let rate_name = format!("__rate_{}", decl.sym);
            if let Some(parsed) = ctx.preparsed_lines.get_mut(&decl.card_id) {
                let rate_expr = if !prev_vals.is_empty() {
                    let avail = available_prevs_for_card(&decl.card_id, prev_vals);
                    rewrite_prev_calls(&decl.rate_expr, &avail)
                } else {
                    decl.rate_expr.clone()
                };
                parsed.by_name.insert(rate_name.clone(), rate_name.clone());
                parsed.statements.insert(
                    rate_name.clone(),
                    manifold_math::Statement {
                        name: rate_name,
                        relation: Relation::Assign,
                        expression: rate_expr,
                        raw: String::new(),
                        anonymous: false,
                        params: None,
                        display_unit: None,
                    },
                );
            } else if let (Some(raw_lines), Some(rate_raw)) =
                (ctx.raw_numbered_lines.get_mut(&decl.card_id), &decl.rate_raw)
            {
                raw_lines.push((rate_name.clone(), format!("{rate_name} = {rate_raw}")));
            }
        }

        ctx
    }

    fn build_uninitialized(
        doc: &'a Document,
        active_cases: &[CaseId],
        plugins: &'a PluginResultStore,
    ) -> Self {
        let overlay = merge_cases(doc, active_cases);
        let case_key = active_cases.join("+");

        let mut eff_card_ids: BTreeSet<String> = doc.cards.keys().cloned().collect();
        for c in &overlay.added_cards {
            eff_card_ids.insert(c.id.clone());
        }

        let mut eff_links: Vec<Link> = doc.links.values().cloned().collect();
        eff_links.extend(overlay.added_links.iter().cloned());

        let get_card = |cid: &str| -> Option<&Card> {
            overlay
                .added_cards
                .iter()
                .rev()
                .find(|c| c.id == cid)
                .or_else(|| doc.cards.get(cid))
        };

        let model_card_ids: BTreeSet<String> = eff_card_ids
            .iter()
            .filter(|cid| get_card(cid).is_some_and(|c| c.model.is_some()))
            .cloned()
            .collect();

        let mut deps_of: HashMap<String, Vec<String>> = HashMap::new();
        let mut incoming_links: HashMap<String, Vec<usize>> = HashMap::new();

        for (idx, link) in eff_links.iter().enumerate() {
            if link.muted || !matches!(link.kind, LinkKind::Flow { .. }) {
                continue;
            }
            let from_id = link.from.card_id();
            let to_id = link.to.card_id();
            if model_card_ids.contains(to_id) {
                if model_card_ids.contains(from_id) {
                    deps_of
                        .entry(to_id.to_string())
                        .or_default()
                        .push(from_id.to_string());
                    incoming_links
                        .entry(to_id.to_string())
                        .or_default()
                        .push(idx);
                } else if get_card(from_id).is_some_and(|c| c.data.is_some()) {
                    incoming_links
                        .entry(to_id.to_string())
                        .or_default()
                        .push(idx);
                }
            }
        }

        for cid in &model_card_ids {
            if let Some(card) = get_card(cid) {
                if let Some((_, tab)) = active_tab_for_card(card, &overlay) {
                    if let TabFidelity::Linked { card_id: linked_id } = &tab.fidelity {
                        if model_card_ids.contains(linked_id) {
                            deps_of
                                .entry(cid.clone())
                                .or_default()
                                .push(linked_id.clone());
                        }
                    }
                }
            }
        }

        let nodes_ref: BTreeSet<&str> = model_card_ids.iter().map(String::as_str).collect();
        let deps_ref: HashMap<&str, Vec<&str>> = deps_of
            .iter()
            .map(|(k, v)| (k.as_str(), v.iter().map(String::as_str).collect()))
            .collect();
        let sccs: Vec<Vec<String>> = tarjan_scc(&nodes_ref, &deps_ref)
            .into_iter()
            .map(|scc| scc.into_iter().map(str::to_string).collect())
            .collect();

        let mut parsed_tables = BTreeMap::new();
        for cid in &eff_card_ids {
            if let Some(card) = get_card(cid) {
                if let Some(data) = &card.data {
                    if let Some(t) = tables::ParsedTable::from_data_layer(data) {
                        parsed_tables.insert(cid.clone(), t);
                    }
                }
            }
        }

        let mut preparsed_lines = BTreeMap::new();
        let mut raw_numbered_lines = BTreeMap::new();
        let mut tab_refs = BTreeMap::new();

        for cid in &model_card_ids {
            let Some(card) = get_card(cid) else {
                continue;
            };
            let Some((_, tab)) = active_tab_for_card(card, &overlay) else {
                continue;
            };
            tab_refs.insert(cid.clone(), collect_tab_symbols(tab));
            let numbered: Vec<(String, String)> = tab
                .lines
                .iter()
                .enumerate()
                .filter(|(_, l)| !is_comment_or_blank(l))
                .map(|(i, l)| (i.to_string(), l.clone()))
                .collect();
            let has_table_or_series = numbered
                .iter()
                .any(|(_, l)| tables::line_mentions_table_or_series(l));
            if !has_table_or_series && !matches!(tab.fidelity, TabFidelity::Plugin { .. }) {
                preparsed_lines.insert(cid.clone(), manifold_math::parse_lines(&numbered));
            } else {
                raw_numbered_lines.insert(cid.clone(), numbered);
            }
        }

        let mut card_to_scc: HashMap<String, usize> = HashMap::new();
        for (scc_idx, scc) in sccs.iter().enumerate() {
            for cid in scc {
                card_to_scc.insert(cid.clone(), scc_idx);
            }
        }
        let mut scc_downstream_sets: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); sccs.len()];
        let mut scc_upstream_sets: Vec<BTreeSet<usize>> = vec![BTreeSet::new(); sccs.len()];
        for (to_cid, from_list) in &deps_of {
            let Some(&to_scc) = card_to_scc.get(to_cid) else {
                continue;
            };
            for from_cid in from_list {
                let Some(&from_scc) = card_to_scc.get(from_cid) else {
                    continue;
                };
                if from_scc != to_scc {
                    scc_downstream_sets[from_scc].insert(to_scc);
                    scc_upstream_sets[to_scc].insert(from_scc);
                }
            }
        }
        let scc_downstream: Vec<Vec<usize>> = scc_downstream_sets
            .into_iter()
            .map(|s| s.into_iter().collect())
            .collect();
        let scc_upstream: Vec<Vec<usize>> = scc_upstream_sets
            .into_iter()
            .map(|s| s.into_iter().collect())
            .collect();

        let mut card_gate_meta: BTreeMap<String, BTreeMap<u32, FastGateMeta>> = BTreeMap::new();
        {
            let mut eff_cards_map: BTreeMap<&str, &Card> = BTreeMap::new();
            for (cid, card) in &doc.cards {
                eff_cards_map.insert(cid.as_str(), card);
            }
            for card in &overlay.added_cards {
                eff_cards_map.insert(card.id.as_str(), card);
            }
            let eff_link_refs: Vec<&Link> = eff_links.iter().collect();
            for cid in &model_card_ids {
                if let Some(card) = get_card(cid) {
                    if let Some(model) = &card.model {
                        if let Some((_, tab)) = active_tab_for_card(card, &overlay) {
                            let keys = compute_tab_gate_keys(&tab.lines);
                            let mut per_line = BTreeMap::new();
                            for (line_idx, gate_key) in keys {
                                let (tier, muted, grounding, visual_grade, basis_source) =
                                    resolve_gate_epistemics(
                                        &eff_cards_map,
                                        &eff_link_refs,
                                        cid,
                                        model,
                                        &overlay,
                                        &gate_key,
                                    );
                                per_line.insert(
                                    line_idx,
                                    FastGateMeta {
                                        gate_key,
                                        tier,
                                        muted,
                                        grounding,
                                        visual_grade,
                                        basis_source,
                                    },
                                );
                            }
                            if !per_line.is_empty() {
                                card_gate_meta.insert(cid.clone(), per_line);
                            }
                        }
                    }
                }
            }
        }

        Self {
            doc,
            plugins,
            overlay,
            case_key,
            eff_links,
            incoming_links,
            sccs,
            card_to_scc,
            scc_downstream,
            scc_upstream,
            parsed_tables,
            preparsed_lines,
            raw_numbered_lines,
            tab_refs,
            card_gate_meta,
            base_raw_values: BTreeMap::new(),
            base_raw_series: BTreeMap::new(),
            base_card_gates: BTreeMap::new(),
            base_muted_set: HashSet::new(),
            base_pending_set: HashSet::new(),
            base_failed_cycle_cards: HashSet::new(),
        }
    }

    fn card(&self, cid: &str) -> Option<&Card> {
        self.overlay
            .added_cards
            .iter()
            .rev()
            .find(|c| c.id == cid)
            .or_else(|| self.doc.cards.get(cid))
    }

    pub(crate) fn overlay(&self) -> &MergedCaseOverlay {
        &self.overlay
    }

    /// Compute the boolean mask over `self.sccs` of all SCCs downstream of (and including)
    /// `card_ids`.
    pub(crate) fn dirty_scc_mask_for_cards<'b>(
        &self,
        card_ids: impl IntoIterator<Item = &'b str>,
    ) -> Vec<bool> {
        let mut mask = vec![false; self.sccs.len()];
        let mut stack = Vec::new();
        for cid in card_ids {
            if let Some(&idx) = self.card_to_scc.get(cid) {
                if !mask[idx] {
                    mask[idx] = true;
                    stack.push(idx);
                }
            }
        }
        while let Some(u) = stack.pop() {
            for &v in &self.scc_downstream[u] {
                if !mask[v] {
                    mask[v] = true;
                    stack.push(v);
                }
            }
        }
        mask
    }

    /// Compute the set of all card IDs in the upstream causal cone of `card_ids`
    /// (including `card_ids` themselves).
    pub(crate) fn upstream_cards_for_cards<'b>(
        &self,
        card_ids: impl IntoIterator<Item = &'b str>,
    ) -> HashSet<String> {
        let mut visited = vec![false; self.sccs.len()];
        let mut stack = Vec::new();
        for cid in card_ids {
            if let Some(&idx) = self.card_to_scc.get(cid) {
                if !visited[idx] {
                    visited[idx] = true;
                    stack.push(idx);
                }
            }
        }
        while let Some(v) = stack.pop() {
            for &u in &self.scc_upstream[v] {
                if !visited[u] {
                    visited[u] = true;
                    stack.push(u);
                }
            }
        }
        let mut out = HashSet::new();
        for (scc_idx, is_up) in visited.into_iter().enumerate() {
            if is_up {
                for cid in &self.sccs[scc_idx] {
                    out.insert(cid.clone());
                }
            }
        }
        out
    }

    /// Count how many cards lie in the downstream causal cone of `card_id` (excluding itself).
    pub(crate) fn downstream_card_count(&self, card_id: &str) -> usize {
        let mask = self.dirty_scc_mask_for_cards([card_id]);
        let total: usize = mask
            .iter()
            .enumerate()
            .filter(|(_, &dirty)| dirty)
            .map(|(idx, _)| self.sccs[idx].len())
            .sum();
        total.saturating_sub(1)
    }

    #[allow(clippy::too_many_arguments)]
    fn make_fast_gate(
        &self,
        cid: &str,
        line_index: u32,
        raw: String,
        pass: bool,
        margin_pct: Option<f64>,
        actual: Quantity,
        bound: Quantity,
    ) -> FastGate {
        if let Some(m) = self.card_gate_meta.get(cid).and_then(|map| map.get(&line_index)) {
            FastGate {
                card_id: cid.to_string(),
                line_index,
                gate_key: m.gate_key.clone(),
                raw,
                pass,
                margin_pct,
                actual,
                bound,
                tier: m.tier,
                muted: m.muted,
                grounding: m.grounding,
                visual_grade: m.visual_grade,
                basis_source: m.basis_source.clone(),
            }
        } else {
            FastGate {
                card_id: cid.to_string(),
                line_index,
                gate_key: raw.clone(),
                raw,
                pass,
                margin_pct,
                actual,
                bound,
                tier: GateTier::Hard,
                muted: false,
                grounding: GroundingStatus::Ungrounded,
                visual_grade: GateVisualGrade::Guess,
                basis_source: None,
            }
        }
    }

    pub(crate) fn eval_fast(
        &self,
        transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
    ) -> FastEvalOut {
        if transient_overrides.is_none_or(BTreeMap::is_empty) {
            let mut gates = Vec::new();
            let mut passing_gates = 0u32;
            let mut total_gates = 0u32;
            for (cid, gs) in &self.base_card_gates {
                if self.base_muted_set.contains(cid) {
                    continue;
                }
                for g in gs {
                    if !is_gate_enforced(g.tier, g.muted) {
                        continue;
                    }
                    total_gates += 1;
                    if g.pass {
                        passing_gates += 1;
                    }
                    gates.push(g.clone());
                }
            }
            return FastEvalOut {
                raw_card_values: self.base_raw_values.clone(),
                gates,
                passing_gates,
                total_gates,
            };
        }

        let (raw_card_values, _, card_gates, muted_set, _, _) =
            self.eval_all_internal(transient_overrides, None);
        let mut gates = Vec::new();
        let mut passing_gates = 0u32;
        let mut total_gates = 0u32;
        for (cid, gs) in card_gates {
            if muted_set.contains(&cid) {
                continue;
            }
            for g in gs {
                if !is_gate_enforced(g.tier, g.muted) {
                    continue;
                }
                total_gates += 1;
                if g.pass {
                    passing_gates += 1;
                }
                gates.push(g);
            }
        }
        FastEvalOut {
            raw_card_values,
            gates,
            passing_gates,
            total_gates,
        }
    }

    /// Evaluate from scratch without relying on `base_raw_values` (used by uninitialized contexts
    /// such as stateful RK4 transient steps when `transient_overrides` may be empty).
    fn eval_fast_fresh(
        &self,
        transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
    ) -> FastEvalOut {
        let (raw_card_values, _, card_gates, muted_set, _, _) =
            self.eval_all_internal(transient_overrides, None);
        let mut gates = Vec::new();
        let mut passing_gates = 0u32;
        let mut total_gates = 0u32;
        for (cid, gs) in card_gates {
            if muted_set.contains(&cid) {
                continue;
            }
            for g in gs {
                if !is_gate_enforced(g.tier, g.muted) {
                    continue;
                }
                total_gates += 1;
                if g.pass {
                    passing_gates += 1;
                }
                gates.push(g);
            }
        }
        FastEvalOut {
            raw_card_values,
            gates,
            passing_gates,
            total_gates,
        }
    }

    /// Evaluate a single correlated ensemble draw (`draw_idx in 1..draw_count`) over pre-parsed ASTs.
    pub(crate) fn eval_fast_draw(
        &self,
        transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
        draw_idx: usize,
        draw_count: usize,
    ) -> FastEvalOut {
        let (raw_card_values, _, card_gates, muted_set, _, _) =
            self.eval_all_internal(transient_overrides, Some((draw_idx, draw_count)));
        let mut gates = Vec::new();
        let mut passing_gates = 0u32;
        let mut total_gates = 0u32;
        for (cid, gs) in card_gates {
            if muted_set.contains(&cid) {
                continue;
            }
            for g in gs {
                if !is_gate_enforced(g.tier, g.muted) {
                    continue;
                }
                total_gates += 1;
                if g.pass {
                    passing_gates += 1;
                }
                gates.push(g);
            }
        }
        FastEvalOut {
            raw_card_values,
            gates,
            passing_gates,
            total_gates,
        }
    }

    /// Re-evaluate ONLY the SCCs marked `true` in `dirty_scc_mask`, reusing cached baseline
    /// symbol values and gates for all clean upstream/unrelated SCCs.
    pub(crate) fn eval_fast_pruned(
        &self,
        transient_overrides: &BTreeMap<CardId, BTreeMap<String, Quantity>>,
        dirty_scc_mask: &[bool],
    ) -> FastEvalOut {
        if transient_overrides.is_empty() {
            return self.eval_fast(None);
        }

        let mut dirty_cards: HashSet<&str> = HashSet::new();
        for (scc_idx, &is_dirty) in dirty_scc_mask.iter().enumerate() {
            if is_dirty {
                if let Some(scc) = self.sccs.get(scc_idx) {
                    for cid in scc {
                        dirty_cards.insert(cid.as_str());
                    }
                }
            }
        }

        let mut dirty_raw_values: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
        let mut dirty_raw_series: BTreeMap<CardId, BTreeMap<String, Value>> = BTreeMap::new();
        let mut dirty_card_gates: BTreeMap<CardId, Vec<FastGate>> = BTreeMap::new();
        let mut dirty_muted: HashSet<&str> = HashSet::new();
        let mut dirty_pending: HashSet<&str> = HashSet::new();
        let mut dirty_failed_cycles: HashSet<&str> = HashSet::new();

        for (scc_idx, scc) in self.sccs.iter().enumerate() {
            if !dirty_scc_mask.get(scc_idx).copied().unwrap_or(false) {
                continue;
            }
            self.eval_scc_fast(
                scc,
                Some(transient_overrides),
                Some(&dirty_cards),
                None,
                &mut dirty_muted,
                &mut dirty_pending,
                &mut dirty_failed_cycles,
                &mut dirty_raw_values,
                &mut dirty_raw_series,
                &mut dirty_card_gates,
            );
        }

        let mut gates = Vec::new();
        let mut passing_gates = 0u32;
        let mut total_gates = 0u32;

        for (cid, gs) in &self.base_card_gates {
            if dirty_cards.contains(cid.as_str()) || self.base_muted_set.contains(cid) {
                continue;
            }
            for g in gs {
                if !is_gate_enforced(g.tier, g.muted) {
                    continue;
                }
                total_gates += 1;
                if g.pass {
                    passing_gates += 1;
                }
                gates.push(g.clone());
            }
        }
        for (cid, gs) in dirty_card_gates {
            if dirty_muted.contains(cid.as_str()) {
                continue;
            }
            for g in gs {
                if !is_gate_enforced(g.tier, g.muted) {
                    continue;
                }
                total_gates += 1;
                if g.pass {
                    passing_gates += 1;
                }
                gates.push(g);
            }
        }

        FastEvalOut {
            raw_card_values: dirty_raw_values,
            gates,
            passing_gates,
            total_gates,
        }
    }

    #[allow(clippy::type_complexity)]
    fn eval_all_internal(
        &self,
        transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
        draw_opt: Option<(usize, usize)>,
    ) -> (
        BTreeMap<CardId, BTreeMap<String, Quantity>>,
        BTreeMap<CardId, BTreeMap<String, Value>>,
        BTreeMap<CardId, Vec<FastGate>>,
        HashSet<String>,
        HashSet<String>,
        HashSet<String>,
    ) {
        let mut raw_card_values: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
        let mut raw_series: BTreeMap<CardId, BTreeMap<String, Value>> = BTreeMap::new();
        let mut card_gates: BTreeMap<CardId, Vec<FastGate>> = BTreeMap::new();
        let mut muted_set: HashSet<&str> = HashSet::new();
        let mut pending_set: HashSet<&str> = HashSet::new();
        let mut failed_cycle_cards: HashSet<&str> = HashSet::new();

        for scc in &self.sccs {
            self.eval_scc_fast(
                scc,
                transient_overrides,
                None,
                draw_opt,
                &mut muted_set,
                &mut pending_set,
                &mut failed_cycle_cards,
                &mut raw_card_values,
                &mut raw_series,
                &mut card_gates,
            );
        }

        (
            raw_card_values,
            raw_series,
            card_gates,
            muted_set.into_iter().map(str::to_string).collect(),
            pending_set.into_iter().map(str::to_string).collect(),
            failed_cycle_cards.into_iter().map(str::to_string).collect(),
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn eval_scc_fast<'b>(
        &'b self,
        scc: &'b [String],
        transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
        dirty_cards: Option<&HashSet<&str>>,
        draw_opt: Option<(usize, usize)>,
        muted_set: &mut HashSet<&'b str>,
        pending_set: &mut HashSet<&'b str>,
        failed_cycle_cards: &mut HashSet<&'b str>,
        raw_card_values: &mut BTreeMap<CardId, BTreeMap<String, Quantity>>,
        raw_series: &mut BTreeMap<CardId, BTreeMap<String, Value>>,
        card_gates: &mut BTreeMap<CardId, Vec<FastGate>>,
    ) {
        if scc.len() == 1 {
            let cid = scc[0].as_str();
            self.eval_card_fast(
                cid,
                transient_overrides,
                dirty_cards,
                draw_opt,
                muted_set,
                pending_set,
                failed_cycle_cards,
                raw_card_values,
                raw_series,
                card_gates,
                None,
            );
        } else {
            let all_iterative = scc.iter().all(|cid| {
                self.card(cid)
                    .and_then(|c| c.model.as_ref())
                    .is_some_and(|m| m.iterative)
            });
            if !all_iterative {
                for cid in scc {
                    failed_cycle_cards.insert(cid.as_str());
                }
                for cid in scc {
                    self.eval_card_fast(
                        cid.as_str(),
                        transient_overrides,
                        dirty_cards,
                        draw_opt,
                        muted_set,
                        pending_set,
                        failed_cycle_cards,
                        raw_card_values,
                        raw_series,
                        card_gates,
                        None,
                    );
                }
            } else {
                const MAX_ITERS: usize = 120;
                const TOL: f64 = 1e-6;
                let scc_refs: Vec<&str> = scc.iter().map(String::as_str).collect();
                let mut anderson = AndersonAccelerator::new();
                for iter in 0..MAX_ITERS {
                    let prev_vals: BTreeMap<String, BTreeMap<String, Quantity>> = scc
                        .iter()
                        .filter_map(|cid| {
                            raw_card_values.get(cid).map(|m| (cid.clone(), m.clone()))
                        })
                        .collect();
                    for cid in scc {
                        self.eval_card_fast(
                            cid.as_str(),
                            transient_overrides,
                            dirty_cards,
                            draw_opt,
                            muted_set,
                            pending_set,
                            failed_cycle_cards,
                            raw_card_values,
                            raw_series,
                            card_gates,
                            Some(&scc_refs),
                        );
                    }
                    if iter > 0 {
                        let mut max_rel = 0.0_f64;
                        let mut any = false;
                        for cid in scc {
                            if let (Some(pm), Some(cm)) =
                                (prev_vals.get(cid), raw_card_values.get(cid))
                            {
                                for (sym, cq) in cm {
                                    if let Some(pq) = pm.get(sym) {
                                        if pq.dimension.same(cq.dimension)
                                            && pq.absolute == cq.absolute
                                        {
                                            let diff = (cq.value - pq.value).abs();
                                            let scale = cq.value.abs().max(pq.value.abs()).max(1e-30);
                                            max_rel = max_rel.max(diff / scale);
                                            any = true;
                                        }
                                    }
                                }
                            }
                        }
                        if any && max_rel < TOL {
                            break;
                        }
                        anderson.step(&scc_refs, &prev_vals, raw_card_values);
                    }
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn eval_card_fast<'b>(
        &'b self,
        cid: &'b str,
        transient_overrides: Option<&BTreeMap<CardId, BTreeMap<String, Quantity>>>,
        dirty_cards: Option<&HashSet<&str>>,
        draw_opt: Option<(usize, usize)>,
        muted_set: &mut HashSet<&'b str>,
        pending_set: &mut HashSet<&'b str>,
        failed_cycle_cards: &HashSet<&str>,
        raw_card_values: &mut BTreeMap<CardId, BTreeMap<String, Quantity>>,
        raw_series: &mut BTreeMap<CardId, BTreeMap<String, Value>>,
        card_gates: &mut BTreeMap<CardId, Vec<FastGate>>,
        active_scc: Option<&[&str]>,
    ) {
        let Some(card) = self.card(cid) else {
            return;
        };
        let Some(model) = &card.model else {
            return;
        };
        let Some((_, tab)) = active_tab_for_card(card, &self.overlay) else {
            return;
        };

        if card.muted || self.overlay.muted_cards.contains(cid) {
            muted_set.insert(cid);
            card_gates.remove(cid);
            return;
        }

        let lookup_vals = |from_cid: &str| -> Option<&BTreeMap<String, Quantity>> {
            if dirty_cards.is_none_or(|dc| dc.contains(from_cid)) {
                raw_card_values.get(from_cid)
            } else {
                self.base_raw_values.get(from_cid)
            }
        };
        let lookup_series = |from_cid: &str| -> Option<&BTreeMap<String, Value>> {
            if dirty_cards.is_none_or(|dc| dc.contains(from_cid)) {
                raw_series.get(from_cid)
            } else {
                self.base_raw_series.get(from_cid)
            }
        };
        let is_from_skipped = |from_cid: &str| -> bool {
            if dirty_cards.is_none_or(|dc| dc.contains(from_cid)) {
                failed_cycle_cards.contains(from_cid)
                    || muted_set.contains(from_cid)
                    || pending_set.contains(from_cid)
            } else {
                self.base_failed_cycle_cards.contains(from_cid)
                    || self.base_muted_set.contains(from_cid)
                    || self.base_pending_set.contains(from_cid)
            }
        };

        let mut overrides: BTreeMap<String, Quantity> = BTreeMap::new();
        let mut link_bound_symbols: BTreeSet<String> = BTreeSet::new();

        if let TabFidelity::Linked {
            card_id: linked_id,
        } = &tab.fidelity
        {
            if let Some(linked_vals) = lookup_vals(linked_id.as_str()) {
                for (sym, &q) in linked_vals {
                    overrides.insert(sym.clone(), q);
                }
            }
        }

        // Incoming Flow Links BEFORE Case overrides (Local Literal < Flow Link < Case Override < Transient Scrub)
        let mut plugin_inputs: BTreeMap<String, Quantity> = BTreeMap::new();
        let mut bus_buckets: BTreeMap<String, Vec<Quantity>> = BTreeMap::new();
        let mut card_series: BTreeMap<String, Value> = BTreeMap::new();

        if let Some(inc_indices) = self.incoming_links.get(cid) {
            for &l_idx in inc_indices {
                let link = &self.eff_links[l_idx];
                let from_cid = link.from.card_id();
                if is_from_skipped(from_cid)
                    || self.card(from_cid).is_some_and(|c| c.muted)
                    || self.overlay.muted_cards.contains(from_cid)
                {
                    continue;
                }
                let LinkAnchor::Symbol { symbol: src_sym, .. } = &link.from else {
                    continue;
                };
                let dst_sym = match &link.to {
                    LinkAnchor::Symbol { symbol, .. } => symbol.as_str(),
                    _ => src_sym.as_str(),
                };
                if let Some(sv) = lookup_series(from_cid).and_then(|m| m.get(src_sym)) {
                    card_series.insert(dst_sym.to_string(), sv.clone());
                    continue;
                }
                let Some(qty) = lookup_vals(from_cid)
                    .and_then(|m| m.get(src_sym))
                    .copied()
                else {
                    if active_scc.is_some_and(|s| s.contains(&from_cid)) {
                        continue;
                    }
                    continue;
                };
                if let Some(expected_u) = model
                    .symbols
                    .get(dst_sym)
                    .and_then(|m| m.unit.as_deref())
                {
                    if let Some((dst_dim, dst_abs)) = parse_unit_dim(expected_u) {
                        if !qty.dimension.same(dst_dim) || qty.absolute != dst_abs {
                            continue;
                        }
                    }
                }
                bus_buckets.entry(dst_sym.to_string()).or_default().push(qty);
            }
        }

        for (dst_sym, vals) in bus_buckets {
            let op = model
                .symbols
                .get(&dst_sym)
                .and_then(|m| m.bus_op)
                .unwrap_or(RollupKind::Sum);
            let mut acc = vals[0];
            let mut ok = true;
            for &v in &vals[1..] {
                if !acc.dimension.same(v.dimension) || acc.absolute != v.absolute {
                    ok = false;
                    break;
                }
                match op {
                    RollupKind::Sum => match acc.checked_add(v) {
                        Ok(s) => acc = s,
                        Err(_) => {
                            ok = false;
                            break;
                        }
                    },
                    RollupKind::Max if v.value > acc.value => acc = v,
                    RollupKind::Min if v.value < acc.value => acc = v,
                    _ => {}
                }
            }
            if ok {
                link_bound_symbols.insert(dst_sym.clone());
                overrides.insert(dst_sym.clone(), acc);
                plugin_inputs.insert(dst_sym, acc);
            }
        }

        // Case overrides take precedence over incoming Flow links
        if let Some(refs) = self.tab_refs.get(cid) {
            for (sym, &q) in &self.overlay.global_overrides {
                if refs.contains(sym) || link_bound_symbols.contains(sym) {
                    overrides.insert(sym.clone(), q);
                    plugin_inputs.insert(sym.clone(), q);
                }
            }
        }
        if let Some(scoped) = self.overlay.scoped_overrides.get(cid) {
            for (sym, &q) in scoped {
                overrides.insert(sym.clone(), q);
                plugin_inputs.insert(sym.clone(), q);
            }
        }

        if let Some(t_map) = transient_overrides.and_then(|m| m.get(cid)) {
            for (sym, &q) in t_map {
                overrides.insert(sym.clone(), q);
                plugin_inputs.insert(sym.clone(), q);
            }
        }

        let installed_count = card.count;
        let active_count = self
            .overlay
            .active_counts
            .get(cid)
            .copied()
            .or(card.active_count)
            .unwrap_or(installed_count);

        let (has_local_count, has_local_active_count) =
            if let Some(preparsed) = self.preparsed_lines.get(cid) {
                (
                    preparsed.by_name.contains_key("count"),
                    preparsed.by_name.contains_key("active_count"),
                )
            } else {
                let mut lc = false;
                let mut lac = false;
                for line in &tab.lines {
                    if let Ok(stmt) = parse_statement(line) {
                        if stmt.relation == Relation::Assign && stmt.params.is_none() {
                            if stmt.name == "count" {
                                lc = true;
                            } else if stmt.name == "active_count" {
                                lac = true;
                            }
                        }
                    }
                }
                (lc, lac)
            };
        let mut injected_count = false;
        let mut injected_active_count = false;
        if !has_local_count && !overrides.contains_key("count") {
            overrides.insert("count".to_string(), Quantity::scalar(installed_count));
            injected_count = true;
        }
        if !has_local_active_count && !overrides.contains_key("active_count") {
            overrides.insert("active_count".to_string(), Quantity::scalar(active_count));
            injected_active_count = true;
        }

        let mut is_pending_plugin = false;

        if let TabFidelity::Plugin { plugin_id } = &tab.fidelity {
            let refs = self.tab_refs.get(cid);
            for (sym, &q) in &overrides {
                if (sym == "count" && injected_count && refs.is_none_or(|r| !r.contains("count")))
                    || (sym == "active_count"
                        && injected_active_count
                        && refs.is_none_or(|r| !r.contains("active_count")))
                {
                    continue;
                }
                plugin_inputs.entry(sym.clone()).or_insert(q);
            }
            if let Some(lines) = self.raw_numbered_lines.get(cid) {
                let local_solved = solve_lines(lines, &plugin_inputs);
                for (sym, q) in local_solved.values {
                    plugin_inputs.entry(sym).or_insert(q);
                }
            }
            let input_hash = plugin_input_hash(plugin_id, &self.case_key, &plugin_inputs);
            if let Some(resp) = self.plugins.get(&input_hash) {
                for (sym, val) in &resp.outputs {
                    match val {
                        Value::Scalar {
                            value,
                            unit,
                            absolute,
                        } => {
                            if let Ok(mut q) = Quantity::from_unit(*value, unit) {
                                if *absolute {
                                    q.absolute = true;
                                }
                                overrides.insert(sym.clone(), q);
                            }
                        }
                        Value::AxisSeries { .. } => {
                            card_series.insert(sym.clone(), val.clone());
                        }
                        _ => {}
                    }
                }
            } else {
                is_pending_plugin = true;
                pending_set.insert(cid);
            }
        }

        let mut card_seed = 0x517cc1b727220a95u64;
        for b in cid.as_bytes() {
            card_seed = card_seed.wrapping_mul(31).wrapping_add(*b as u64);
        }

        let mut expanded_for_recheck: Option<Vec<(String, String)>> = None;
        let (solved_values, mut gates) = if is_pending_plugin {
            (BTreeMap::new(), Vec::new())
        } else if let Some(preparsed) = self.preparsed_lines.get(cid) {
            let fast = if let Some((draw_idx, draw_count)) = draw_opt.filter(|(d, _)| *d > 0) {
                manifold_math::solve_parsed_fast_draw(
                    preparsed,
                    &overrides,
                    draw_idx,
                    draw_count,
                    card_seed,
                )
            } else {
                manifold_math::solve_parsed_fast(preparsed, &overrides)
            };
            let mut gs: Vec<FastGate> = fast
                .constraints
                .into_iter()
                .map(|(line_id, rel, actual, bound, pass, raw)| {
                    self.make_fast_gate(
                        cid,
                        line_id.parse::<u32>().unwrap_or(0),
                        raw,
                        pass,
                        compute_gate_margin_pct(rel, actual, bound),
                        actual,
                        bound,
                    )
                })
                .collect();
            gs.sort_by_key(|g| g.line_index);
            (fast.values, gs)
        } else {
            let mut card_tables: BTreeMap<String, tables::ParsedTable> = BTreeMap::new();
            if let Some(own_tbl) = self.parsed_tables.get(cid) {
                card_tables.insert("self".to_string(), own_tbl.clone());
                card_tables.insert(cid.to_string(), own_tbl.clone());
                card_tables.insert(card.name.clone(), own_tbl.clone());
            }
            if let Some(inc_indices) = self.incoming_links.get(cid) {
                for &l_idx in inc_indices {
                    let link = &self.eff_links[l_idx];
                    let from_cid = link.from.card_id();
                    let from_muted = if dirty_cards.is_none_or(|dc| dc.contains(from_cid)) {
                        failed_cycle_cards.contains(from_cid) || muted_set.contains(from_cid)
                    } else {
                        self.base_failed_cycle_cards.contains(from_cid)
                            || self.base_muted_set.contains(from_cid)
                    };
                    if from_muted
                        || self.card(from_cid).is_some_and(|c| c.muted)
                        || self.overlay.muted_cards.contains(from_cid)
                    {
                        continue;
                    }
                    if let Some(tbl) = self.parsed_tables.get(from_cid) {
                        card_tables.insert(from_cid.to_string(), tbl.clone());
                        if let Some(src_card) = self.card(from_cid) {
                            card_tables.insert(src_card.name.clone(), tbl.clone());
                        }
                        if let LinkAnchor::Symbol { symbol, .. } = &link.to {
                            card_tables.insert(symbol.clone(), tbl.clone());
                        }
                    }
                }
            }
            let empty_lines = Vec::new();
            let raw_lines = self.raw_numbered_lines.get(cid).unwrap_or(&empty_lines);
            let expanded = tables::expand_series_and_table_calls(
                raw_lines,
                &card_series,
                &card_tables,
                &mut overrides,
            );
            let solved = if let Some((draw_idx, draw_count)) = draw_opt.filter(|(d, _)| *d > 0) {
                solve_lines_draw(&expanded, &overrides, draw_idx, draw_count, card_seed)
            } else {
                solve_lines(&expanded, &overrides)
            };
            let mut gs: Vec<FastGate> = solved
                .constraints
                .into_iter()
                .map(|(line_id, c)| {
                    self.make_fast_gate(
                        cid,
                        line_id.parse::<u32>().unwrap_or(0),
                        c.raw,
                        c.pass,
                        compute_gate_margin_pct(c.relation, c.actual, c.bound),
                        c.actual,
                        c.bound,
                    )
                })
                .collect();
            gs.sort_by_key(|g| g.line_index);
            expanded_for_recheck = Some(expanded);
            (solved.values, gs)
        };

        let mut combined = overrides;
        for (k, v) in solved_values {
            combined.insert(k, v);
        }

        let mut any_scaled = false;
        for (sym, meta) in &model.symbols {
            let factor = match meta.scale_by {
                MultiplicityScale::None => 1.0,
                MultiplicityScale::InstalledCount => installed_count,
                MultiplicityScale::ActiveCount => active_count,
            };
            if (factor - 1.0).abs() > 1e-12 {
                if let Some(q) = combined.get_mut(sym) {
                    if !q.absolute {
                        q.value *= factor;
                        any_scaled = true;
                    }
                }
            }
        }

        // Re-evaluate inequality gates against scaled symbol values
        if any_scaled && !gates.is_empty() {
            if let Some(preparsed) = self.preparsed_lines.get(cid) {
                let mut gate_parsed = manifold_math::ParsedLines::default();
                for (id, stmt) in &preparsed.statements {
                    if stmt.relation != Relation::Assign || stmt.params.is_some() {
                        if stmt.params.is_some() {
                            gate_parsed.by_name.insert(stmt.name.clone(), id.clone());
                        }
                        gate_parsed.statements.insert(id.clone(), stmt.clone());
                    }
                }
                let re_fast = if let Some((draw_idx, draw_count)) = draw_opt.filter(|(d, _)| *d > 0)
                {
                    manifold_math::solve_parsed_fast_draw(
                        &gate_parsed,
                        &combined,
                        draw_idx,
                        draw_count,
                        card_seed,
                    )
                } else {
                    manifold_math::solve_parsed_fast(&gate_parsed, &combined)
                };
                gates = re_fast
                    .constraints
                    .into_iter()
                    .map(|(line_id, rel, actual, bound, pass, raw)| {
                        self.make_fast_gate(
                            cid,
                            line_id.parse::<u32>().unwrap_or(0),
                            raw,
                            pass,
                            compute_gate_margin_pct(rel, actual, bound),
                            actual,
                            bound,
                        )
                    })
                    .collect();
                gates.sort_by_key(|g| g.line_index);
            } else if let Some(expanded) = expanded_for_recheck {
                let gate_ids: HashSet<u32> = gates.iter().map(|g| g.line_index).collect();
                let gate_and_fn_lines: Vec<(String, String)> = expanded
                    .into_iter()
                    .filter(|(id, l)| {
                        id.parse::<u32>().is_ok_and(|idx| gate_ids.contains(&idx))
                            || l.trim_start().starts_with("fn ")
                    })
                    .collect();
                if !gate_and_fn_lines.is_empty() {
                    let re_solved =
                        if let Some((draw_idx, draw_count)) = draw_opt.filter(|(d, _)| *d > 0) {
                            solve_lines_draw(
                                &gate_and_fn_lines,
                                &combined,
                                draw_idx,
                                draw_count,
                                card_seed,
                            )
                        } else {
                            solve_lines(&gate_and_fn_lines, &combined)
                        };
                    gates = re_solved
                        .constraints
                        .into_iter()
                        .map(|(line_id, c)| {
                            self.make_fast_gate(
                                cid,
                                line_id.parse::<u32>().unwrap_or(0),
                                c.raw,
                                c.pass,
                                compute_gate_margin_pct(c.relation, c.actual, c.bound),
                                c.actual,
                                c.bound,
                            )
                        })
                        .collect();
                    gates.sort_by_key(|g| g.line_index);
                }
            }
        }

        combined.retain(|k, _| !k.starts_with("__m_"));
        if injected_count && !model.symbols.contains_key("count") {
            combined.remove("count");
        }
        if injected_active_count && !model.symbols.contains_key("active_count") {
            combined.remove("active_count");
        }

        raw_card_values.insert(cid.to_string(), combined);
        if !card_series.is_empty() {
            raw_series.insert(cid.to_string(), card_series);
        }
        card_gates.insert(cid.to_string(), gates);
    }
}

pub(crate) fn active_tab_for_card<'a>(
    card: &'a Card,
    overlay: &MergedCaseOverlay,
) -> Option<(&'a str, &'a Tab)> {
    let model = card.model.as_ref()?;
    let chosen_id = overlay
        .tab_selections
        .get(&card.id)
        .map(String::as_str)
        .filter(|tid| model.tabs.iter().any(|t| t.id == *tid))
        .unwrap_or(model.active_tab.as_str());
    let tab = model.tabs.iter().find(|t| t.id == chosen_id)?;
    Some((tab.id.as_str(), tab))
}

fn collect_tab_symbols(tab: &Tab) -> HashSet<String> {
    let mut syms = HashSet::new();
    for line in &tab.lines {
        if let Ok(stmt) = parse_statement(line) {
            syms.insert(stmt.name);
            for r in references(&stmt.expression) {
                syms.insert(r);
            }
        }
    }
    syms
}

fn detect_stale_links(doc: &Document) -> Vec<StaleLink> {
    let mut stale = Vec::new();
    for link in doc.links.values() {
        if let LinkKind::Provenance {
            pinned_revision, ..
        } = &link.kind
        {
            if let Some(src) = doc.cards.get(link.from.card_id()) {
                if src.revision > *pinned_revision {
                    stale.push(StaleLink {
                        link_id: link.id.clone(),
                        source_card_id: src.id.clone(),
                        pinned_revision: *pinned_revision,
                        current_revision: src.revision,
                    });
                }
            }
        }
    }
    stale
}

/// Compare any list of `Case`s side-by-side (defaults to all `doc.cases`) with explicit
/// `SymbolMeta.rollup` (`Sum | Max | Min`) and `% vs Baseline` deltas.
pub fn evaluate_compare_matrix(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> CompareMatrix {
    let cases_to_compare: Vec<&Case> = match case_ids {
        Some(ids) => ids
            .iter()
            .filter_map(|id| doc.cases.iter().find(|c| c.id == *id))
            .collect(),
        None => doc.cases.iter().collect(),
    };
    if cases_to_compare.is_empty() {
        return CompareMatrix::default();
    }

    let mut columns = Vec::with_capacity(cases_to_compare.len());
    let mut per_col_vals: Vec<BTreeMap<CardId, BTreeMap<String, Quantity>>> =
        Vec::with_capacity(cases_to_compare.len());

    for case in &cases_to_compare {
        let stack = vec![case.id.clone()];
        let ev = match &case.kind {
            CaseKind::Sequence { steps } if !steps.is_empty() => {
                evaluate_sequence(doc, &stack, steps, plugins)
            }
            _ => evaluate_core(doc, &stack, None, plugins, 0, 1),
        };
        columns.push(CompareColumn {
            case_id: case.id.clone(),
            name: case.name.clone(),
            total_gates: ev.snapshot.total_gates,
            passing_gates: ev.snapshot.passing_gates,
            advisory_total_gates: ev.snapshot.advisory_total_gates,
            advisory_passing_gates: ev.snapshot.advisory_passing_gates,
            muted_gates: ev.snapshot.muted_gates,
        });
        per_col_vals.push(ev.raw_card_values);
    }

    // Gather symbols with explicit SymbolMeta, or fall back to derived/gated evaluated symbols
    // on cards where `model.symbols` is empty (blank-canvas workspaces!).
    struct SymRef {
        card_id: String,
        card_name: String,
        symbol: String,
        rollup: Option<RollupKind>,
    }
    let mut sym_refs = Vec::new();
    let empty_overlay = merge_cases(doc, &[]);
    for (cid, card) in &doc.cards {
        if card.muted {
            continue;
        }
        let Some(model) = &card.model else {
            continue;
        };
        if !model.symbols.is_empty() {
            for (sym, meta) in &model.symbols {
                sym_refs.push(SymRef {
                    card_id: cid.clone(),
                    card_name: card.name.clone(),
                    symbol: sym.clone(),
                    rollup: meta.rollup,
                });
            }
        } else {
            let mut literal_syms: HashSet<String> = HashSet::new();
            let mut derived_or_gated: BTreeSet<String> = BTreeSet::new();
            if let Some((_, tab)) = active_tab_for_card(card, &empty_overlay) {
                for line in &tab.lines {
                    if let Ok(stmt) = parse_statement(line) {
                        if stmt.params.is_some() {
                            continue;
                        }
                        if stmt.relation != Relation::Assign {
                            derived_or_gated.insert(stmt.name);
                        } else if manifold_math::is_quantity_literal(&stmt.expression) {
                            literal_syms.insert(stmt.name);
                        } else {
                            derived_or_gated.insert(stmt.name);
                        }
                    }
                }
            }
            // Include derived/gated symbols plus any sequence-synthesized integrated symbols
            let mut evaluated_syms: BTreeSet<String> = BTreeSet::new();
            for col in &per_col_vals {
                if let Some(m) = col.get(cid) {
                    for sym in m.keys() {
                        evaluated_syms.insert(sym.clone());
                    }
                }
            }
            for sym in &evaluated_syms {
                if derived_or_gated.contains(sym) || !literal_syms.contains(sym) {
                    sym_refs.push(SymRef {
                        card_id: cid.clone(),
                        card_name: card.name.clone(),
                        symbol: sym.clone(),
                        rollup: None,
                    });
                }
            }
        }
    }
    // If every card had only pure literal equations and no explicit SymbolMeta, still surface them
    if sym_refs.is_empty() {
        for (cid, card) in &doc.cards {
            if card.muted || card.model.is_none() {
                continue;
            }
            let mut syms: BTreeSet<String> = BTreeSet::new();
            for col in &per_col_vals {
                if let Some(m) = col.get(cid) {
                    for sym in m.keys() {
                        syms.insert(sym.clone());
                    }
                }
            }
            for sym in syms {
                sym_refs.push(SymRef {
                    card_id: cid.clone(),
                    card_name: card.name.clone(),
                    symbol: sym,
                    rollup: None,
                });
            }
        }
    }

    let mut rows = Vec::new();

    // 1. Explicit Rollup rows
    let mut groups: BTreeMap<(String, u8), (RollupKind, Vec<&SymRef>)> = BTreeMap::new();
    for sr in &sym_refs {
        if let Some(kind) = sr.rollup {
            let tag = match kind {
                RollupKind::Sum => 0,
                RollupKind::Max => 1,
                RollupKind::Min => 2,
            };
            groups
                .entry((sr.symbol.clone(), tag))
                .or_insert_with(|| (kind, Vec::new()))
                .1
                .push(sr);
        }
    }

    for ((sym, _), (kind, members)) in groups {
        let distinct: HashSet<&str> = members.iter().map(|m| m.card_id.as_str()).collect();
        if distinct.len() < 2 {
            continue;
        }
        let mut col_agg: Vec<Option<Quantity>> = Vec::with_capacity(per_col_vals.len());
        let mut unit_str = String::new();

        for col in &per_col_vals {
            let mut acc: Option<Quantity> = None;
            for m in &members {
                if let Some(&q) = col.get(&m.card_id).and_then(|pm| pm.get(&m.symbol)) {
                    if unit_str.is_empty() {
                        unit_str = reading_unit(q);
                    }
                    acc = Some(match (kind, acc) {
                        (RollupKind::Sum, None) => q,
                        (RollupKind::Sum, Some(prev)) => prev.checked_add(q).unwrap_or(prev),
                        (RollupKind::Max, None) => q,
                        (RollupKind::Max, Some(prev)) => {
                            if prev.dimension.same(q.dimension)
                                && prev.absolute == q.absolute
                                && q.value > prev.value
                            {
                                q
                            } else {
                                prev
                            }
                        }
                        (RollupKind::Min, None) => q,
                        (RollupKind::Min, Some(prev)) => {
                            if prev.dimension.same(q.dimension)
                                && prev.absolute == q.absolute
                                && q.value < prev.value
                            {
                                q
                            } else {
                                prev
                            }
                        }
                    });
                }
            }
            col_agg.push(acc);
        }

        let baseline = col_agg.first().and_then(|q| q.map(|x| x.value));
        let cells = col_agg
            .into_iter()
            .enumerate()
            .map(|(i, q)| make_cell(q, if i > 0 { baseline } else { None }))
            .collect();
        let prefix = match kind {
            RollupKind::Sum => "Total",
            RollupKind::Max => "Max",
            RollupKind::Min => "Min",
        };
        rows.push(CompareRow {
            kind: CompareRowKind::Rollup,
            label: format!("{prefix} {sym}"),
            unit: if unit_str.is_empty() { "1".into() } else { unit_str },
            cells,
        });
    }

    // 2. Individual tracked symbol rows
    for sr in &sym_refs {
        let vals: Vec<Option<Quantity>> = per_col_vals
            .iter()
            .map(|col| col.get(&sr.card_id).and_then(|pm| pm.get(&sr.symbol)).copied())
            .collect();
        let unit_str = vals
            .iter()
            .flatten()
            .next()
            .map(|q| reading_unit(*q))
            .unwrap_or_else(|| "1".to_string());
        let baseline = vals.first().and_then(|q| q.map(|x| x.value));
        let cells = vals
            .into_iter()
            .enumerate()
            .map(|(i, q)| make_cell(q, if i > 0 { baseline } else { None }))
            .collect();
        rows.push(CompareRow {
            kind: CompareRowKind::Output,
            label: format!("{} · {}", sr.card_name, sr.symbol),
            unit: if unit_str.is_empty() { "1".into() } else { unit_str },
            cells,
        });
    }

    CompareMatrix { columns, rows }
}

fn make_cell(q: Option<Quantity>, baseline: Option<f64>) -> CompareCell {
    match q {
        Some(qty) => {
            let delta_pct = if qty.absolute {
                None
            } else {
                baseline.and_then(|base| {
                    if base.abs() < 1e-15 {
                        None
                    } else {
                        Some(((qty.value - base) / base.abs()) * 100.0)
                    }
                })
            };
            CompareCell {
                formatted: display(qty, None),
                value: Some(qty.value),
                delta_pct,
            }
        }
        None => CompareCell {
            formatted: "—".to_string(),
            value: None,
            delta_pct: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{
        default_planes, CaseStatus, Command, ModelLayer, Rect, SequenceStep, SymbolLock, SymbolMeta,
    };

    fn card(id: &str, name: &str, lines: Vec<&str>, symbols: BTreeMap<String, SymbolMeta>) -> Card {
        Card {
            id: id.to_string(),
            parent_id: None,
            name: name.to_string(),
            revision: 0,
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: 260.0,
                height: 180.0,
            },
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
                    lines: lines.into_iter().map(String::from).collect(),
                    note: None,
                }],
                active_tab: "default".into(),
                symbols,
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        }
    }

    #[test]
    fn lunar_south_pole_base_4x_fsp_n_minus_1_bus_uncertainty_and_336h_sequence() {
        let mut engine = GraphEngine::new("lunar-base-alpha");

        // 4x Kilopower 10 kWe reactors: mass scales by installed count (4x), P_out scales by active_count (4x nominal, 3x Reactor-Out!)
        let mut fsp_syms = BTreeMap::new();
        fsp_syms.insert(
            "mass".into(),
            SymbolMeta {
                unit: Some("kg".into()),
                rollup: Some(RollupKind::Sum),
                scale_by: MultiplicityScale::InstalledCount,
                ..Default::default()
            },
        );
        fsp_syms.insert(
            "P_out".into(),
            SymbolMeta {
                unit: Some("kW".into()),
                scale_by: MultiplicityScale::ActiveCount,
                ..Default::default()
            },
        );
        let mut fsp = card(
            "fsp",
            "Kilopower FSP",
            vec!["P_out = 10 ± 0.5 kW", "mass = 1500 kg"],
            fsp_syms,
        );
        fsp.count = 4.0;
        fsp.tags = vec!["power".into(), "phase-1".into()];

        // Solar array (produces 15 kW in Lunar Day, 0 kW in 336h Eclipse)
        let mut solar_syms = BTreeMap::new();
        solar_syms.insert(
            "mass".into(),
            SymbolMeta {
                unit: Some("kg".into()),
                rollup: Some(RollupKind::Sum),
                ..Default::default()
            },
        );
        let mut solar = card(
            "solar",
            "Vertical Solar Array",
            vec!["sun_frac = 1", "P_out = 15 kW * sun_frac", "mass = 450 kg"],
            solar_syms,
        );
        solar.tags = vec!["power".into(), "phase-1".into()];

        // 120 VDC Power Bus (many-to-one automatic Sum of FSP + Solar -> P_bus!)
        let mut bus_syms = BTreeMap::new();
        bus_syms.insert(
            "P_bus".into(),
            SymbolMeta {
                unit: Some("kW".into()),
                bus_op: Some(RollupKind::Sum),
                lock: SymbolLock::Sacred,
                ..Default::default()
            },
        );
        let bus = card(
            "bus",
            "120 VDC Power Bus",
            vec![
                "P_load = 34 kW",
                "P_net = P_bus - P_load",
                "P_bus >= P_load",
            ],
            bus_syms,
        );

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Build Lunar Base Power Architecture".into()),
                commands: vec![
                    Command::AddCard { card: fsp, alias: None },
                    Command::AddCard { card: solar, alias: None },
                    Command::AddCard { card: bus, alias: None },
                    Command::AddLink {
                        link: Link {
                            id: "l-fsp".into(),
                            from: LinkAnchor::Symbol {
                                card_id: "fsp".into(),
                                symbol: "P_out".into(),
                            },
                            to: LinkAnchor::Symbol {
                                card_id: "bus".into(),
                                symbol: "P_bus".into(),
                            },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l-solar".into(),
                            from: LinkAnchor::Symbol {
                                card_id: "solar".into(),
                                symbol: "P_out".into(),
                            },
                            to: LinkAnchor::Symbol {
                                card_id: "bus".into(),
                                symbol: "P_bus".into(),
                            },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    // Case 2: 14-Day Lunar Night + N-1 Reactor-Out (active_count = 3, sun_frac = 0)
                    Command::UpsertCase {
                        case: Case {
                            id: "night-n1".into(),
                            name: "336h Night + Reactor-Out".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([("solar.sun_frac".into(), "0".into())]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::from([("fsp".into(), 3.0)]),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                    // Case 3: Mission Sequence (Lunar Day 336h -> Lunar Night N-1 336h)
                    Command::UpsertCase {
                        case: Case {
                            id: "lunar-cycle".into(),
                            name: "28-Day Lunar Cycle".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Sequence {
                                steps: vec![
                                    SequenceStep {
                                        case_id: "nominal".into(),
                                        duration_s: 336.0 * 3600.0,
                                        label: Some("Lunar Day".into()),
                                    },
                                    SequenceStep {
                                        case_id: "night-n1".into(),
                                        duration_s: 336.0 * 3600.0,
                                        label: Some("336h Eclipse (N-1)".into()),
                                    },
                                ],
                            },
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();

        // 1. Nominal Lunar Day: 4*10 kW + 15 kW = 55 kW >= 34 kW -> PASS!
        //    Correlated Ensemble propagates ±2 kW across the 4x FSP -> bus!
        let snap_day = evaluate_document(engine.document(), None);
        assert_eq!(snap_day.passing_gates, 1);
        assert!(matches!(
            snap_day.cards["bus"].symbols["P_bus"].value,
            Value::Ensemble { .. }
        ));
        assert!(snap_day.cards["bus"].gates[0].margin_pct.unwrap() > 50.0);

        // 2. 336h Night + N-1 Reactor-Out: 3*10 kW + 0 = 30 kW < 34 kW -> FAIL!
        //    Meanwhile installed mass stays 4*1500 + 450 = 6450 kg!
        let snap_night = evaluate_document(engine.document(), Some(&["night-n1".into()]));
        assert_eq!(snap_night.passing_gates, 0);
        // fsp.mass explicitly declares SymbolMeta.unit = Some("kg"), so display_in_unit renders "6000 kg"!
        assert_eq!(snap_night.cards["fsp"].symbols["mass"].formatted, "6000 kg");

        // Compare Matrix shows Total mass = 6.45 Mg in both cases!
        let mass_row = snap_day
            .compare_matrix
            .rows
            .iter()
            .find(|r| r.kind == CompareRowKind::Rollup && r.label == "Total mass")
            .expect("Total mass rollup");
        assert_eq!(mass_row.cells[0].formatted, "6.45 Mg");
        assert_eq!(mass_row.cells[1].formatted, "6.45 Mg");

        // 3. 28-Day Lunar Cycle Sequence integrates net energy across both phases & builds sparkline!
        let snap_seq = evaluate_active(
            engine.document(),
            Some(&["lunar-cycle".into()]),
            &PluginResultStore::new(),
        );
        assert!(snap_seq.cards["bus"].symbols.contains_key("E_net"));
        assert_eq!(snap_seq.cards["bus"].telemetry.sparkline.len(), 2);
    }

    #[test]
    fn stiff_nonlinear_scc_coupled_loop_converges() {
        // Stiff nonlinear negative-feedback thermal loop:
        // P_in = 1000 W / (1 + 0.05 / K * (T_j - 25 °C))
        // T_j  = 25 °C + 2.5 K/W * P_in
        // Exact analytical fixed point: dt = (-1 + sqrt(501)) / 0.1 = 213.8302928559939 K
        // T_j = 238.8302928559939 °C, P_in = 85.53211714239756 W.
        let mut engine = GraphEngine::new("stiff-scc");

        let mut reg = card(
            "reg",
            "Nonlinear Regulator",
            vec![
                "T_j = 25 °C",
                "P_in = 1000 W / (1 + 0.05 / K * (T_j - 25 °C))",
            ],
            BTreeMap::new(),
        );
        reg.model.as_mut().unwrap().iterative = true;

        let mut sink = card(
            "sink",
            "Thermal Sink",
            vec!["P_in = 0 W", "T_j = 25 °C + 2.5 K/W * P_in"],
            BTreeMap::new(),
        );
        sink.model.as_mut().unwrap().iterative = true;

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Build stiff nonlinear SCC".into()),
                commands: vec![
                    Command::AddCard { card: reg, alias: None },
                    Command::AddCard { card: sink, alias: None },
                    Command::AddLink {
                        link: Link {
                            id: "l-p".into(),
                            from: LinkAnchor::Symbol {
                                card_id: "reg".into(),
                                symbol: "P_in".into(),
                            },
                            to: LinkAnchor::Symbol {
                                card_id: "sink".into(),
                                symbol: "P_in".into(),
                            },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l-t".into(),
                            from: LinkAnchor::Symbol {
                                card_id: "sink".into(),
                                symbol: "T_j".into(),
                            },
                            to: LinkAnchor::Symbol {
                                card_id: "reg".into(),
                                symbol: "T_j".into(),
                            },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_active(engine.document(), None, &PluginResultStore::new());
        assert_eq!(snap.cards["reg"].status, CardStatus::Ready);
        assert_eq!(snap.cards["sink"].status, CardStatus::Ready);

        let expected_dt = (-1.0 + 501.0_f64.sqrt()) / 0.1;
        let expected_tj_k = 273.15 + 25.0 + expected_dt;
        let expected_p = expected_dt / 2.5;

        let Value::Scalar { value: tj_k, .. } = snap.cards["sink"].symbols["T_j"].value else {
            panic!("expected scalar T_j");
        };
        let Value::Scalar { value: p_w, .. } = snap.cards["reg"].symbols["P_in"].value else {
            panic!("expected scalar P_in");
        };
        assert!(
            (tj_k - expected_tj_k).abs() < 1e-3,
            "expected T_j={expected_tj_k} K, got {tj_k} K"
        );
        assert!(
            (p_w - expected_p).abs() < 1e-3,
            "expected P_in={expected_p} W, got {p_w} W"
        );
    }

    #[test]
    fn generic_sequence_integrates_arbitrary_rate_balance_and_carries_state() {
        // Pure fluid/hydraulic domain: zero "P_net" or power symbols anywhere!
        let mut engine = GraphEngine::new("tank-sequence");
        let tank = card(
            "tank",
            "Coolant Reservoir",
            vec![
                "q_in = 2 L/s",
                "q_out = 0.5 L/s",
                "q_net = q_in - q_out",
            ],
            BTreeMap::new(),
        );
        let monitor = card(
            "monitor",
            "Reservoir Monitor",
            vec![
                "V_init = 100 L",
                "V_now = V_init + int_q_net",
                "V_now >= 50 L",
            ],
            BTreeMap::new(),
        );

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Build fluid sequence".into()),
                commands: vec![
                    Command::AddCard { card: tank, alias: None },
                    Command::AddCard { card: monitor, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "drain".into(),
                            name: "Drain Phase".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([("tank.q_in".into(), "0 L/s".into())]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "cycle".into(),
                            name: "Fill then Drain".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Sequence {
                                steps: vec![
                                    SequenceStep {
                                        case_id: "nominal".into(),
                                        duration_s: 100.0, // +1.5 L/s * 100 s = +150 L
                                        label: Some("Fill".into()),
                                    },
                                    SequenceStep {
                                        case_id: "drain".into(),
                                        duration_s: 100.0, // -0.5 L/s * 100 s = -50 L
                                        label: Some("Drain".into()),
                                    },
                                ],
                            },
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_active(
            engine.document(),
            Some(&["cycle".into()]),
            &PluginResultStore::new(),
        );
        // Total integrated volume on tank: (+150 L - 50 L) = +100 L = 0.1 m^3
        let Value::Scalar { value: v_int, .. } = snap.cards["tank"].symbols["int_q_net"].value
        else {
            panic!("expected scalar int_q_net");
        };
        assert!((v_int - 0.1).abs() < 1e-12, "expected 0.1 m^3, got {v_int}");

        // Monitor received carried-over +150 L from step 0 -> V_now = 100 L + 150 L = 250 L = 0.25 m^3
        let Value::Scalar { value: v_now, .. } = snap.cards["monitor"].symbols["V_now"].value
        else {
            panic!("expected scalar V_now");
        };
        assert!((v_now - 0.25).abs() < 1e-12, "expected 0.25 m^3, got {v_now}");
        assert!(snap.cards["monitor"].gates[0].pass);
    }

    #[test]
    fn evaluate_sequence_integrates_electrical_current_into_charge() {
        // Pure electrical battery charge/discharge sequence: I_net (A) -> int_I_net (C)
        let mut engine = GraphEngine::new("battery-coulomb-count");
        let batt = card(
            "batt",
            "Battery Cell",
            vec![
                "I_chg = 2.5 A",
                "I_load = 0.5 A",
                "I_net = I_chg - I_load",
            ],
            BTreeMap::new(),
        );
        let soc = card(
            "soc",
            "Coulomb Counter",
            vec![
                "Q_init = 1 Ah",
                "Q_now = Q_init + int_I_net",
                "Q_now >= 0.5 Ah",
            ],
            BTreeMap::new(),
        );

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Build battery sequence".into()),
                commands: vec![
                    Command::AddCard { card: batt, alias: None },
                    Command::AddCard { card: soc, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "discharge".into(),
                            name: "Discharge".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([("batt.I_chg".into(), "0 A".into())]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "cycle".into(),
                            name: "Charge then Discharge".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Sequence {
                                steps: vec![
                                    SequenceStep {
                                        case_id: "nominal".into(),
                                        duration_s: 1000.0, // +2.0 A * 1000 s = +2000 C
                                        label: Some("Charge".into()),
                                    },
                                    SequenceStep {
                                        case_id: "discharge".into(),
                                        duration_s: 1000.0, // -0.5 A * 1000 s = -500 C
                                        label: Some("Discharge".into()),
                                    },
                                ],
                            },
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_active(
            engine.document(),
            Some(&["cycle".into()]),
            &PluginResultStore::new(),
        );
        // Net integrated charge: +2000 C - 500 C = +1500 C
        let sym = snap.cards["batt"]
            .symbols
            .get("int_I_net")
            .expect("expected int_I_net charge symbol");
        let Value::Scalar { value: q_c, .. } = sym.value else {
            panic!("expected scalar int_I_net");
        };
        assert!((q_c - 1500.0).abs() < 1e-9, "expected 1500 C, got {q_c}");
        // Carried-over charge into step 1: 3600 C + 2000 C = 5600 C
        let Value::Scalar { value: q_now, .. } = snap.cards["soc"].symbols["Q_now"].value else {
            panic!("expected scalar Q_now");
        };
        assert!((q_now - 5600.0).abs() < 1e-9, "expected 5600 C, got {q_now}");
        assert!(snap.cards["soc"].gates[0].pass);
    }

    #[test]
    fn parent_id_subtree_rollups_transitive_mute_and_zero_double_counting() {
        let mut engine = GraphEngine::new("hierarchy-rollup");

        let mut mass_max_syms = BTreeMap::new();
        mass_max_syms.insert(
            "mass".into(),
            SymbolMeta {
                unit: Some("kg".into()),
                rollup: Some(RollupKind::Sum),
                ..Default::default()
            },
        );
        mass_max_syms.insert(
            "T_peak".into(),
            SymbolMeta {
                unit: Some("°C".into()),
                rollup: Some(RollupKind::Max),
                ..Default::default()
            },
        );

        // Pure subsystem container card (no model equations of its own)
        let parent = Card {
            id: "sub".into(),
            parent_id: None,
            name: "Avionics Bay".into(),
            revision: 0,
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: 400.0,
                height: 300.0,
            },
            planes: default_planes(),
            tags: vec!["avionics".into()],
            muted: false,
            count: 1.0,
            active_count: None,
            visual: None,
            model: None,
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        };

        let mut c1 = card(
            "c1",
            "Flight Computer",
            vec!["mass = 2.5 kg", "T_peak = 62 °C", "T_peak <= 85 °C"],
            mass_max_syms.clone(),
        );
        c1.parent_id = Some("sub".into());

        let mut c2 = card(
            "c2",
            "Power Board",
            vec!["mass = 1.5 kg", "T_peak = 78 °C"],
            mass_max_syms.clone(),
        );
        c2.parent_id = Some("sub".into());

        // Grandchild under c2 to verify multi-level bottom-up aggregation
        let mut g1 = card(
            "g1",
            "DC-DC Brick",
            vec!["mass = 0.5 kg", "T_peak = 81 °C", "T_peak <= 90 °C"],
            mass_max_syms,
        );
        g1.parent_id = Some("c2".into());

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Build parent_id hierarchy".into()),
                commands: vec![
                    Command::AddCard { card: parent, alias: None },
                    Command::AddCard { card: c1, alias: None },
                    Command::AddCard { card: c2, alias: None },
                    Command::AddCard { card: g1, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "mute-sub".into(),
                            name: "Mute Avionics".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec!["sub".into()],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_document(engine.document(), None);
        assert_eq!(snap.total_gates, 2);
        assert_eq!(snap.passing_gates, 2);

        // Parent subtree_rollups aggregates c1 + c2 + g1 = 4.5 kg and max(62, 78, 81) = 81 °C
        let sub_eval = snap.cards.get("sub").expect("parent CardEval created for subtree_rollups");
        let Value::Scalar { value: sub_mass, .. } = sub_eval.subtree_rollups["mass"].value else {
            panic!("expected scalar subtree mass");
        };
        assert!((sub_mass - 4.5).abs() < 1e-12, "got {sub_mass}");
        let Value::Scalar { value: sub_t, .. } = sub_eval.subtree_rollups["T_peak"].value else {
            panic!("expected scalar subtree T_peak");
        };
        assert!((sub_t - (273.15 + 81.0)).abs() < 1e-9, "got {sub_t}");

        // Intermediate parent c2 rolls up only its descendant g1 (0.5 kg)
        let Value::Scalar { value: c2_sub_mass, .. } =
            snap.cards["c2"].subtree_rollups["mass"].value
        else {
            panic!("expected scalar c2 subtree mass");
        };
        assert!((c2_sub_mass - 0.5).abs() < 1e-12, "got {c2_sub_mass}");

        // Compare Matrix must NOT double-count subtree_rollups (Total mass == 4.5 kg, not 9.5 kg!)
        let mass_row = snap
            .compare_matrix
            .rows
            .iter()
            .find(|r| r.kind == CompareRowKind::Rollup && r.label == "Total mass")
            .expect("Total mass rollup row");
        assert!((mass_row.cells[0].value.unwrap() - 4.5).abs() < 1e-12);

        // Muting parent `sub` via Case overlay transitively mutes c1, c2, and grandchild g1!
        let snap_muted = evaluate_active(
            engine.document(),
            Some(&["mute-sub".into()]),
            &PluginResultStore::new(),
        );
        assert_eq!(snap_muted.cards["c1"].status, CardStatus::Muted);
        assert_eq!(snap_muted.cards["c2"].status, CardStatus::Muted);
        assert_eq!(snap_muted.cards["g1"].status, CardStatus::Muted);
        assert_eq!(snap_muted.total_gates, 0);
    }

    #[test]
    fn two_variable_coupled_nonlinear_scc_converges_with_anderson() {
        // Two coupled nonlinear equations across two iterative cards:
        // Card A: y = 1.0 (guess), x = 2.0 / (1.0 + 0.5 * y)
        // Card B: x = 1.0 (guess), y = 3.0 / (1.0 + 0.25 * x^2)
        // Analytical fixed point satisfies x*(1 + 0.5*y) = 2 and y*(1 + 0.25*x^2) = 3.
        let mut engine = GraphEngine::new("anderson-2var");
        let mut ca = card(
            "ca",
            "Card A",
            vec!["y = 1", "x = 2 / (1 + 0.5 * y)"],
            BTreeMap::new(),
        );
        ca.model.as_mut().unwrap().iterative = true;
        let mut cb = card(
            "cb",
            "Card B",
            vec!["x = 1", "y = 3 / (1 + 0.25 * x^2)"],
            BTreeMap::new(),
        );
        cb.model.as_mut().unwrap().iterative = true;

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("2-var nonlinear SCC".into()),
                commands: vec![
                    Command::AddCard { card: ca, alias: None },
                    Command::AddCard { card: cb, alias: None },
                    Command::AddLink {
                        link: Link {
                            id: "l-xy".into(),
                            from: LinkAnchor::Symbol { card_id: "ca".into(), symbol: "x".into() },
                            to: LinkAnchor::Symbol { card_id: "cb".into(), symbol: "x".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l-yx".into(),
                            from: LinkAnchor::Symbol { card_id: "cb".into(), symbol: "y".into() },
                            to: LinkAnchor::Symbol { card_id: "ca".into(), symbol: "y".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_active(engine.document(), None, &PluginResultStore::new());
        assert_eq!(snap.cards["ca"].status, CardStatus::Ready);
        assert_eq!(snap.cards["cb"].status, CardStatus::Ready);
        let Value::Scalar { value: x, .. } = snap.cards["ca"].symbols["x"].value else {
            panic!("expected scalar x");
        };
        let Value::Scalar { value: y, .. } = snap.cards["cb"].symbols["y"].value else {
            panic!("expected scalar y");
        };
        assert!((x - 2.0 / (1.0 + 0.5 * y)).abs() < 1e-5, "residual x: x={x}, y={y}");
        assert!((y - 3.0 / (1.0 + 0.25 * x * x)).abs() < 1e-5, "residual y: x={x}, y={y}");
    }

    #[test]
    fn ensemble_64_draw_lhs_normal_stats_and_exact_correlation() {
        let mut engine = GraphEngine::new("lhs-64-ensemble");
        let c = card(
            "c1",
            "Correlated Uncertainty",
            vec![
                "x = 10 ± 3 W",
                "zero_diff = x - x",
                "x <= 11 W",
            ],
            BTreeMap::new(),
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add uncertain card".into()),
                commands: vec![Command::AddCard { card: c, alias: None }],
            })
            .unwrap();

        let snap = evaluate_active(engine.document(), None, &PluginResultStore::new());
        let Value::Ensemble {
            nominal,
            min,
            max,
            draws,
            std_dev,
            p05,
            p95,
            ..
        } = &snap.cards["c1"].symbols["x"].value
        else {
            panic!("expected Value::Ensemble for x");
        };

        assert_eq!(draws.len(), 64);
        assert!((nominal - 10.0).abs() < 1e-12);
        assert!((min - 7.0).abs() < 1e-12, "exact -3σ bound expected 7.0, got {min}");
        assert!((max - 13.0).abs() < 1e-12, "exact +3σ bound expected 13.0, got {max}");

        let sd = std_dev.expect("std_dev populated");
        let q05 = p05.expect("p05 populated");
        let q95 = p95.expect("p95 populated");
        assert!((sd - 1.0).abs() < 0.12, "expected 3σ=3 -> σ≈1.0, got {sd}");
        assert!((q05 - (10.0 - 1.645)).abs() < 0.25, "expected P05≈8.355, got {q05}");
        assert!((q95 - (10.0 + 1.645)).abs() < 0.25, "expected P95≈11.645, got {q95}");
        assert!(*min <= q05 && q05 <= *nominal && *nominal <= q95 && q95 <= *max);

        // Exact correlation: x[k] - x[k] == 0 identically across all 64 draws -> stays Scalar 0!
        let Value::Scalar { value: zd, .. } = snap.cards["c1"].symbols["zero_diff"].value else {
            panic!("expected Scalar 0 for x - x");
        };
        assert!(zd.abs() < 1e-12, "expected x - x == 0, got {zd}");

        // Gate x <= 11 W (1σ above nominal): P(X > 1σ) ≈ 15.87% -> fail_prob between 0.08 and 0.28
        let fp = snap.cards["c1"].gates[0].fail_prob;
        assert!(fp > 0.08 && fp < 0.28, "expected ~16% fail_prob, got {fp}");
    }

    #[test]
    fn stateful_sequence_rk4_thermal_soak_matches_analytical_exponential() {
        // RC thermal soak: C_th * dT/dt = Q_in - (T - T_amb)/R_th
        // tau = R_th * C_th = 2 K/W * 100 J/K = 200 s
        // Phase 1 (Heating, 200 s): Q_in = 50 W -> T_inf1 = 300 + 50*2 = 400 K
        //   T(200) = 400 + (300 - 400)*exp(-1) = 400 - 100*e^-1 ≈ 363.21205588 K
        // Phase 2 (Cooling, 200 s): Q_in = 0 W -> T_inf2 = 300 K
        //   T(400) = 300 + (T(200) - 300)*exp(-1) ≈ 323.25441579 K
        // Gate: T <= 350 K -> passes at t=0 (300 K) AND passes at t=400 (323.25 K),
        //   but FAILS mid-phase near t=200 (363.21 K)!
        let mut engine = GraphEngine::new("rk4-thermal-soak");
        let thermal = card(
            "th",
            "Thermal Node",
            vec![
                "Q_in = 50 W",
                "T_amb = 300 K",
                "R_th = 2 K/W",
                "C_th = 100 J/K",
                "T = state(300 K, (Q_in - (T - T_amb)/R_th) / C_th)",
                "T <= 350 K",
            ],
            BTreeMap::new(),
        );

        let mut cool_overrides = BTreeMap::new();
        cool_overrides.insert("th.Q_in".into(), "0 W".into());

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Build 2-phase RC thermal soak sequence".into()),
                commands: vec![
                    Command::AddCard { card: thermal, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "heat".into(),
                            name: "Heating".into(),
                            status: CaseStatus::Adopted,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "cool".into(),
                            name: "Cooling".into(),
                            status: CaseStatus::Adopted,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: cool_overrides,
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "soak".into(),
                            name: "Heat+Cool Soak".into(),
                            status: CaseStatus::Adopted,
                            author: None,
                            kind: CaseKind::Sequence {
                                steps: vec![
                                    SequenceStep {
                                        case_id: "heat".into(),
                                        duration_s: 200.0,
                                        label: Some("Heat".into()),
                                    },
                                    SequenceStep {
                                        case_id: "cool".into(),
                                        duration_s: 200.0,
                                        label: Some("Cool".into()),
                                    },
                                ],
                            },
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_active(
            engine.document(),
            Some(&["soak".into()]),
            &PluginResultStore::new(),
        );

        let th_eval = &snap.cards["th"];
        let t_200_exact = 400.0 + (300.0 - 400.0) * (-1.0_f64).exp();
        let t_400_exact = 300.0 + (t_200_exact - 300.0) * (-1.0_f64).exp();

        let Value::Scalar { value: t_final, .. } = th_eval.symbols["T"].value else {
            panic!("expected scalar T");
        };
        let rel_err = (t_final - t_400_exact).abs() / t_400_exact;
        assert!(
            rel_err < 0.005,
            "expected T(400) ≈ {t_400_exact} K (<0.5% err), got {t_final} K (err={rel_err})"
        );

        // Verify T_series AxisSeries has 1 + 16*2 = 33 points and matches analytical curve
        let Value::AxisSeries {
            axis,
            x_unit,
            x_values,
            values,
            label,
            ..
        } = &th_eval.symbols["T_series"].value
        else {
            panic!("expected Value::AxisSeries for T_series");
        };
        assert_eq!(axis, "t");
        assert_eq!(x_unit.as_deref(), Some("s"));
        assert_eq!(label.as_deref(), Some("T"));
        assert_eq!(x_values.len(), 33);
        assert_eq!(values.len(), 33);
        assert!((x_values[0] - 0.0).abs() < 1e-12);
        assert!((x_values[16] - 200.0).abs() < 1e-9);
        assert!((x_values[32] - 400.0).abs() < 1e-9);
        assert!((values[0] - 300.0).abs() < 1e-9);
        assert!(
            (values[16] - t_200_exact).abs() / t_200_exact < 0.005,
            "expected T(200) ≈ {t_200_exact}, got {}",
            values[16]
        );
        assert_eq!(th_eval.telemetry.sparkline.len(), 33);

        // Mid-phase gate overshoot detection: T(400) = 323 K <= 350 K, but peak T(200) = 363 K > 350 K!
        assert!(
            !th_eval.gates[0].pass,
            "expected mid-phase gate failure when peak T=363 K > 350 K"
        );
        assert_eq!(snap.passing_gates, 0);
        assert_eq!(snap.total_gates, 1);
    }

    #[test]
    fn stateful_sequence_prev_carries_step_value_across_phases() {
        let mut engine = GraphEngine::new("prev-carry");
        let stage = card(
            "s1",
            "Stage",
            vec![
                "delta = 40 J",
                "E_prev = prev(E, 100 J)",
                "E = E_prev + delta",
            ],
            BTreeMap::new(),
        );

        let mut phase2_overrides = BTreeMap::new();
        phase2_overrides.insert("s1.delta".into(), "25 J".into());

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Build 2-phase prev() sequence".into()),
                commands: vec![
                    Command::AddCard { card: stage, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "p1".into(),
                            name: "Phase 1".into(),
                            status: CaseStatus::Adopted,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "p2".into(),
                            name: "Phase 2".into(),
                            status: CaseStatus::Adopted,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: phase2_overrides,
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "seq".into(),
                            name: "Two-Phase".into(),
                            status: CaseStatus::Adopted,
                            author: None,
                            kind: CaseKind::Sequence {
                                steps: vec![
                                    SequenceStep {
                                        case_id: "p1".into(),
                                        duration_s: 10.0,
                                        label: Some("P1".into()),
                                    },
                                    SequenceStep {
                                        case_id: "p2".into(),
                                        duration_s: 10.0,
                                        label: Some("P2".into()),
                                    },
                                ],
                            },
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_active(
            engine.document(),
            Some(&["seq".into()]),
            &PluginResultStore::new(),
        );
        // Step 0: E_prev = 100 J, delta = 40 J -> E = 140 J
        // Step 1: E_prev = prev(E, 100 J) = 140 J, delta = 25 J -> E = 165 J
        let Value::Scalar { value: e_prev, .. } = snap.cards["s1"].symbols["E_prev"].value else {
            panic!("expected scalar E_prev");
        };
        let Value::Scalar { value: e_final, .. } = snap.cards["s1"].symbols["E"].value else {
            panic!("expected scalar E");
        };
        assert!((e_prev - 140.0).abs() < 1e-9, "expected E_prev=140 J, got {e_prev}");
        assert!((e_final - 165.0).abs() < 1e-9, "expected E=165 J, got {e_final}");
    }

    #[test]
    fn scale_200_card_graph_evaluates_fast_and_prunes_cleanly() {
        use std::time::Instant;

        let mut engine = GraphEngine::new("scale-200");
        let mut cmds = Vec::new();

        // Build a deterministic 200-card, 20-subsystem DAG (10 cards per subsystem)
        // with links, rollups, and 1 gate per subsystem (20 gates total).
        for s in 0..20usize {
            let tag = format!("sub_{s:02}");
            for c in 0..10usize {
                let cid = format!("s{s:02}_c{c:02}");
                let mut symbols = BTreeMap::new();
                let lines = if c < 5 {
                    symbols.insert(
                        "u_mass".to_string(),
                        SymbolMeta {
                            rollup: Some(RollupKind::Sum),
                            ..SymbolMeta::default()
                        },
                    );
                    vec![
                        format!("u_load = {} W", 40 + s * 2 + c * 5),
                        format!("u_mass = {} kg", 1.5 + (c as f64) * 0.25),
                        "u_out = u_load * 1.05".to_string(),
                    ]
                } else if c < 9 {
                    symbols.insert(
                        "u_mass".to_string(),
                        SymbolMeta {
                            rollup: Some(RollupKind::Sum),
                            ..SymbolMeta::default()
                        },
                    );
                    vec![
                        "u_mass = 2.0 kg".to_string(),
                        "p_stage = p_in * 1.02 + 5 W".to_string(),
                    ]
                } else {
                    vec![
                        "p_total = p_bus * 1.05".to_string(),
                        "p_total <= 2000 W".to_string(),
                    ]
                };

                cmds.push(Command::AddCard {
                    card: Card {
                        id: cid.clone(),
                        name: format!("Sub {s:02} Unit {c:02}"),
                        parent_id: None,
                        revision: 1,
                        bounds: Rect {
                            x: (c as f64) * 280.0,
                            y: (s as f64) * 200.0,
                            width: 240.0,
                            height: 150.0,
                        },
                        planes: default_planes(),
                        tags: vec![tag.clone()],
                        muted: false,
                        count: 1.0,
                        active_count: None,
                        visual: None,
                        model: Some(ModelLayer {
                            active_tab: "t1".to_string(),
                            tabs: vec![Tab {
                                id: "t1".to_string(),
                                name: "Base".to_string(),
                                fidelity: TabFidelity::Equations,
                                lines,
                                note: None,
                            }],
                            symbols,
                            gates: BTreeMap::new(),
                            iterative: false,
                        }),
                        data: None,
                        markup: vec![],
                        metadata: BTreeMap::new(),
                    },
                    alias: None,
                });
            }

            // Links: c1..c4 -> c5..c8, and c5..c8 -> c9 (bus sum)
            for k in 0..4usize {
                let src = format!("s{s:02}_c{:02}", k + 1);
                let mid = format!("s{s:02}_c{:02}", k + 5);
                let agg = format!("s{s:02}_c09");
                cmds.push(Command::AddLink {
                    link: Link {
                        id: format!("l_{s:02}_a{k}"),
                        from: LinkAnchor::Symbol {
                            card_id: src,
                            symbol: "u_out".to_string(),
                        },
                        to: LinkAnchor::Symbol {
                            card_id: mid.clone(),
                            symbol: "p_in".to_string(),
                        },
                        kind: LinkKind::Flow { label: None },
                        muted: false,
                        waypoints: vec![],
                    },
                    alias: None,
                });
                cmds.push(Command::AddLink {
                    link: Link {
                        id: format!("l_{s:02}_b{k}"),
                        from: LinkAnchor::Symbol {
                            card_id: mid,
                            symbol: "p_stage".to_string(),
                        },
                        to: LinkAnchor::Symbol {
                            card_id: agg,
                            symbol: "p_bus".to_string(),
                        },
                        kind: LinkKind::Flow { label: None },
                        muted: false,
                        waypoints: vec![],
                    },
                    alias: None,
                });
            }
        }

        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Build 200-card 20-subsystem DAG".to_string()),
                commands: cmds,
            })
            .expect("apply 200-card batch");

        let doc = engine.document();
        assert_eq!(doc.cards.len(), 200);
        let plugins = PluginResultStore::new();

        // 1. Full evaluate_core completes cleanly with all 200 cards and 0 errors
        let full = evaluate_core(doc, &[], None, &plugins, 0, 1);
        assert_eq!(full.snapshot.cards.len(), 200);
        for (cid, ce) in &full.snapshot.cards {
            assert!(
                ce.errors.is_empty(),
                "card {cid} had unexpected errors: {:?}",
                ce.errors
            );
        }
        assert_eq!(full.snapshot.total_gates, 20);
        assert_eq!(full.snapshot.passing_gates, 20);

        // 2. Single-knob perturbation via FastEvalContext::eval_fast_pruned
        let fast = FastEvalContext::new(doc, &[], &plugins);
        let dirty_mask = fast.dirty_scc_mask_for_cards(["s00_c01"]);
        let dirty_count = dirty_mask.iter().filter(|&&d| d).count();
        assert_eq!(
            dirty_count, 3,
            "expected only 3 dirty SCCs (s00_c01 -> s00_c05 -> s00_c09), got {dirty_count}"
        );

        let mut ov = BTreeMap::new();
        let mut card_ov = BTreeMap::new();
        card_ov.insert("u_load".to_string(), Quantity::new(150.0, Dimension::POWER));
        ov.insert("s00_c01".to_string(), card_ov);

        let t0 = Instant::now();
        let pruned = fast.eval_fast_pruned(&ov, &dirty_mask);
        let elapsed = t0.elapsed();

        assert!(
            elapsed.as_millis() < 50,
            "eval_fast_pruned on 200-card graph took {} ms (limit 50 ms)",
            elapsed.as_millis()
        );
        assert_eq!(pruned.raw_card_values.len(), 3);
        assert_eq!(pruned.total_gates, 20);
        assert_eq!(pruned.passing_gates, 20);
        let base_p_total = full.raw_card_values["s00_c09"]["p_total"].value;
        let new_p_total = pruned.raw_card_values["s00_c09"]["p_total"].value;
        assert!(
            new_p_total > base_p_total + 100.0,
            "expected perturbed s00_c09.p_total ({new_p_total}) > baseline ({base_p_total}) + 100"
        );
    }

    #[test]
    fn display_unit_control_honors_symbol_meta_unit_and_falls_back_on_mismatch() {
        let mut engine = GraphEngine::new("display-units");
        let mut syms = BTreeMap::new();
        for (sym, unit) in [
            ("torque", "Nm"),
            ("speed", "rpm"),
            ("press", "psi"),
            ("energy", "kWh"),
            ("temp", "degC"),
            ("gap", "mm"),
            ("bad_unit", "kg"),
        ] {
            syms.insert(
                sym.to_string(),
                SymbolMeta {
                    unit: Some(unit.to_string()),
                    ..Default::default()
                },
            );
        }
        let c = card(
            "motor",
            "Drive Motor",
            vec![
                "torque = 45 N*m",
                "speed = 1500 rpm",
                "press = 101325 Pa",
                "energy = 7.2 MJ",
                "temp = 35 °C",
                "gap = 0.0025 m",
                "bad_unit = 12 W",
            ],
            syms,
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![Command::AddCard { card: c, alias: None }],
            })
            .unwrap();

        let snap = evaluate_active(engine.document(), None, &PluginResultStore::new());
        let ce = &snap.cards["motor"];
        assert_eq!(ce.symbols["torque"].formatted, "45 Nm");
        assert_eq!(ce.symbols["speed"].formatted, "1500 rpm");
        assert!(ce.symbols["press"].formatted.ends_with(" psi"), "got {}", ce.symbols["press"].formatted);
        assert_eq!(ce.symbols["energy"].formatted, "2 kWh");
        assert_eq!(ce.symbols["temp"].formatted, "35 °C");
        assert_eq!(ce.symbols["gap"].formatted, "2.5 mm");
        // Incompatible SymbolMeta.unit falls back to display() and records an error
        assert_eq!(ce.symbols["bad_unit"].formatted, "12 W");
        assert!(ce.symbols["bad_unit"].error.is_some());
    }

    #[test]
    fn ensemble_fail_prob_excludes_nominal_and_3sigma_corners() {
        let mut engine = GraphEngine::new("fail-prob-lhs");
        // x = 10 ± 3 W -> 1σ = 1 W, Draw 2 (+3σ) = 13 W > 12.9 W (fails corner!),
        // while all 61 genuine LHS normal draws lie well below 12.9 W (~2.9σ -> 0/61 fails).
        let c = card(
            "c1",
            "Tight Margin",
            vec!["x = 10 ± 3 W", "x <= 12.9 W"],
            BTreeMap::new(),
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![Command::AddCard { card: c, alias: None }],
            })
            .unwrap();
        let snap = evaluate_active(engine.document(), None, &PluginResultStore::new());
        let fp = snap.cards["c1"].gates[0].fail_prob;
        assert!(
            fp < 1e-12,
            "Draw 2 (+3σ corner) must NOT pollute fail_prob denominator/numerator; got {fp}"
        );
    }

    #[test]
    fn override_precedence_flow_link_overridden_by_case_and_transient() {
        let mut engine = GraphEngine::new("override-prec");
        let src = card("src", "Source", vec!["P_out = 100 W"], BTreeMap::new());
        let dst = card(
            "dst",
            "Load",
            vec!["P_in = 10 W", "P_double = P_in * 2"],
            BTreeMap::new(),
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard { card: src, alias: None },
                    Command::AddCard { card: dst, alias: None },
                    Command::AddLink {
                        link: Link {
                            id: "l1".into(),
                            from: LinkAnchor::Symbol {
                                card_id: "src".into(),
                                symbol: "P_out".into(),
                            },
                            to: LinkAnchor::Symbol {
                                card_id: "dst".into(),
                                symbol: "P_in".into(),
                            },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "override-link".into(),
                            name: "Override Linked Input".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([("dst.P_in".into(), "250 W".into())]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();

        let plugins = PluginResultStore::new();
        // 1. Baseline: Flow Link (100 W) beats Local Literal (10 W)
        let s0 = evaluate_active(engine.document(), None, &plugins);
        let Value::Scalar { value: v0, .. } = s0.cards["dst"].symbols["P_double"].value else {
            panic!("expected scalar");
        };
        assert!((v0 - 200.0).abs() < 1e-9);

        // 2. Active Case: Case Override (250 W) beats Flow Link (100 W)!
        let s1 = evaluate_active(engine.document(), Some(&["override-link".into()]), &plugins);
        let Value::Scalar { value: v1, .. } = s1.cards["dst"].symbols["P_double"].value else {
            panic!("expected scalar");
        };
        assert!((v1 - 500.0).abs() < 1e-9, "expected Case override 500 W, got {v1}");
        assert!(s1.cards["dst"].bound_symbols.contains(&"P_in".to_string()));

        // 3. Transient Scrub (400 W) beats Case Override (250 W)!
        let mut tr = BTreeMap::new();
        tr.insert(
            "dst".to_string(),
            BTreeMap::from([("P_in".to_string(), Quantity::new(400.0, Dimension::POWER))]),
        );
        let s2 = evaluate_with_overrides(
            engine.document(),
            Some(&["override-link".into()]),
            &tr,
            &plugins,
        );
        let Value::Scalar { value: v2, .. } = s2.cards["dst"].symbols["P_double"].value else {
            panic!("expected scalar");
        };
        assert!((v2 - 800.0).abs() < 1e-9, "expected Transient override 800 W, got {v2}");
    }

    #[test]
    fn bus_aggregation_errors_mark_offending_links_instead_of_silent_drop() {
        let mut engine = GraphEngine::new("bus-err");
        let a = card("a", "Sensor A", vec!["T = 25 °C", "X = 10 W"], BTreeMap::new());
        let b = card("b", "Sensor B", vec!["T = 40 °C", "X = 5 kg"], BTreeMap::new());
        let dst = card("dst", "Mixer", vec!["Y = T_bus", "Z = X_bus"], BTreeMap::new());
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard { card: a, alias: None },
                    Command::AddCard { card: b, alias: None },
                    Command::AddCard { card: dst, alias: None },
                    Command::AddLink {
                        link: Link {
                            id: "l-t1".into(),
                            from: LinkAnchor::Symbol { card_id: "a".into(), symbol: "T".into() },
                            to: LinkAnchor::Symbol { card_id: "dst".into(), symbol: "T_bus".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l-t2".into(),
                            from: LinkAnchor::Symbol { card_id: "b".into(), symbol: "T".into() },
                            to: LinkAnchor::Symbol { card_id: "dst".into(), symbol: "T_bus".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l-x1".into(),
                            from: LinkAnchor::Symbol { card_id: "a".into(), symbol: "X".into() },
                            to: LinkAnchor::Symbol { card_id: "dst".into(), symbol: "X_bus".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l-x2".into(),
                            from: LinkAnchor::Symbol { card_id: "b".into(), symbol: "X".into() },
                            to: LinkAnchor::Symbol { card_id: "dst".into(), symbol: "X_bus".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_active(engine.document(), None, &PluginResultStore::new());
        for lid in ["l-t1", "l-t2", "l-x1", "l-x2"] {
            let le = snap.links.iter().find(|l| l.link_id == lid).unwrap();
            assert_eq!(
                le.status,
                LinkStatus::Error,
                "expected LinkStatus::Error on bus conflict link {lid}, got {le:?}"
            );
            assert!(le.message.is_some());
        }
    }

    #[test]
    fn multiplicity_builtin_count_active_count_and_scaled_local_gate() {
        let mut engine = GraphEngine::new("mult-local-gate");
        let mut syms = BTreeMap::new();
        syms.insert(
            "P_out".into(),
            SymbolMeta {
                scale_by: MultiplicityScale::ActiveCount,
                ..Default::default()
            },
        );
        let mut c = card(
            "gen",
            "Reactor Bank",
            vec![
                "P_out = 10 kW",
                "m_unit = 5 kg",
                "m_tot = m_unit * count",
                "P_check = 10 kW * active_count",
                "P_out <= 35 kW",
            ],
            syms,
        );
        c.count = 4.0;
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard { card: c, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "n1".into(),
                            name: "N-1".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::from([("gen".into(), 3.0)]),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();

        let plugins = PluginResultStore::new();
        // Nominal 4x: P_out = 40 kW -> P_out <= 35 kW MUST FAIL (not false PASS against 10 kW!)
        let s4 = evaluate_active(engine.document(), None, &plugins);
        assert_eq!(s4.passing_gates, 0);
        assert!(!s4.cards["gen"].gates[0].pass);
        assert!(!s4.cards["gen"].symbols.contains_key("count"));
        assert!(!s4.cards["gen"].symbols.contains_key("active_count"));
        let Value::Scalar { value: m_tot, .. } = s4.cards["gen"].symbols["m_tot"].value else {
            panic!("expected scalar m_tot");
        };
        assert!((m_tot - 20.0).abs() < 1e-9);
        let Value::Scalar { value: p_chk, .. } = s4.cards["gen"].symbols["P_check"].value else {
            panic!("expected scalar P_check");
        };
        assert!((p_chk - 40_000.0).abs() < 1e-6);

        // FastEvalContext matches 100%!
        let fast4 = FastEvalContext::new(engine.document(), &[], &plugins);
        assert_eq!(fast4.eval_fast(None).passing_gates, 0);

        // N-1 (3x): P_out = 30 kW <= 35 kW -> PASS; m_tot stays 20 kg, P_check becomes 30 kW!
        let s3 = evaluate_active(engine.document(), Some(&["n1".into()]), &plugins);
        assert_eq!(s3.passing_gates, 1);
        assert!(s3.cards["gen"].gates[0].pass);
        let Value::Scalar { value: p_chk3, .. } = s3.cards["gen"].symbols["P_check"].value else {
            panic!("expected scalar P_check");
        };
        assert!((p_chk3 - 30_000.0).abs() < 1e-6);
        let fast3 = FastEvalContext::new(engine.document(), &["n1".into()], &plugins);
        assert_eq!(fast3.eval_fast(None).passing_gates, 1);
    }

    #[test]
    fn pure_data_layer_card_links_to_model_card_by_card_name_and_fast_eval_series_without_csv() {
        let mut engine = GraphEngine::new("pure-data-link");
        let data_card = Card {
            id: "c-data".into(),
            parent_id: None,
            name: "Power Stage Catalog".into(),
            revision: 0,
            bounds: Rect { x: 0.0, y: 0.0, width: 240.0, height: 140.0 },
            planes: default_planes(),
            tags: vec![],
            muted: false,
            count: 1.0,
            active_count: None,
            visual: None,
            model: None,
            data: Some(manifold_protocol::DataLayer {
                asset: String::new(),
                columns: vec![],
                inline_csv: Some(
                    "part,R_ds (mOhm),T (°C),I (A),loss (W)\nSiC-1,12,25,10,5\nSiC-2,24,75,20,25\n"
                        .to_string(),
                ),
                key_column: Some("part".to_string()),
            }),
            markup: vec![],
            metadata: BTreeMap::new(),
        };
        let stage = card(
            "stage",
            "Inverter",
            vec![
                "R = lookup(\"Power Stage Catalog\", \"SiC-1\", \"R_ds\")",
                "I = 50 A",
                "P = I^2 * R",
            ],
            BTreeMap::new(),
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard { card: data_card, alias: None },
                    Command::AddCard { card: stage, alias: None },
                    Command::AddLink {
                        link: Link {
                            id: "l-cat".into(),
                            from: LinkAnchor::Card { card_id: "c-data".into() },
                            to: LinkAnchor::Card { card_id: "stage".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let plugins = PluginResultStore::new();
        let snap = evaluate_active(engine.document(), None, &plugins);
        let le = snap.links.iter().find(|l| l.link_id == "l-cat").unwrap();
        assert_eq!(le.status, LinkStatus::Ok, "pure DataLayer link failed: {le:?}");
        assert!(snap.cards["stage"].errors.is_empty(), "{:?}", snap.cards["stage"].errors);
        let Value::Scalar { value: p, .. } = snap.cards["stage"].symbols["P"].value else {
            panic!("expected scalar P");
        };
        // 50^2 * 0.012 = 30 W
        assert!((p - 30.0).abs() < 1e-9, "expected 30 W, got {p}");

        // FastEvalContext also resolves the pure DataLayer table by card.name!
        let fast = FastEvalContext::new(engine.document(), &[], &plugins);
        let fev = fast.eval_fast(None);
        assert!((fev.raw_card_values["stage"]["P"].value - 30.0).abs() < 1e-9);

        // Now verify FastEvalContext expands AxisSeries reducers even when NO CSV tables exist!
        let mut eng2 = GraphEngine::new("series-no-csv");
        let plugin_card = Card {
            id: "plug".into(),
            parent_id: None,
            name: "Plugin".into(),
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
                    id: "t1".into(),
                    name: "Sim".into(),
                    fidelity: TabFidelity::Plugin { plugin_id: "sim".into() },
                    lines: vec!["x = 1".into()],
                    note: None,
                }],
                active_tab: "t1".into(),
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        };
        let consumer = card(
            "cons",
            "Consumer",
            vec!["T_peak = max(T_curve)", "T_peak <= 100 °C"],
            BTreeMap::new(),
        );
        eng2.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: None,
            commands: vec![
                Command::AddCard { card: plugin_card, alias: None },
                Command::AddCard { card: consumer, alias: None },
                Command::AddLink {
                    link: Link {
                        id: "l-s".into(),
                        from: LinkAnchor::Symbol { card_id: "plug".into(), symbol: "T_curve".into() },
                        to: LinkAnchor::Symbol { card_id: "cons".into(), symbol: "T_curve".into() },
                        kind: LinkKind::Flow { label: None },
                        muted: false,
                        waypoints: vec![],
                    },
                    alias: None,
                },
            ],
        })
        .unwrap();
        let mut pstore = PluginResultStore::new();
        let resolved = resolve_plugin_card_inputs(eng2.document(), "plug", None, &pstore).unwrap();
        pstore.insert(
            resolved.input_hash,
            PluginEvalResponse {
                outputs: BTreeMap::from([(
                    "T_curve".into(),
                    Value::AxisSeries {
                        axis: "t".into(),
                        x_unit: Some("s".into()),
                        x_values: vec![0.0, 10.0],
                        values: vec![40.0, 85.0],
                        unit: "°C".into(),
                        label: None,
                    },
                )]),
                artifacts: vec![],
                warnings: vec![],
            },
        );
        let fast2 = FastEvalContext::new(eng2.document(), &eng2.document().active_cases, &pstore);
        let fev2 = fast2.eval_fast(None);
        assert!(
            (fev2.raw_card_values["cons"]["T_peak"].value - (273.15 + 85.0)).abs() < 1e-9,
            "FastEvalContext must expand AxisSeries max() even with zero CSV tables!"
        );
        assert_eq!(fev2.passing_gates, 1);
    }

    #[test]
    fn microscale_scc_converges_accurately_and_tiny_gate_margin_no_collapse() {
        // Coupled iterative loop at 1e-9 scale:
        // a = 1e-9 + 0.5 * b, b = 1e-9 + 0.5 * a -> exact fixed point a = b = 2e-9!
        // Previously max(1.0) stopped at iter 1 with a ≈ 1.5e-9 (25% error)!
        let mut engine = GraphEngine::new("micro-scc");
        let mut ca = card("a", "Micro A", vec!["b = 0", "a = 1e-9 + 0.5 * b"], BTreeMap::new());
        ca.model.as_mut().unwrap().iterative = true;
        let mut cb = card(
            "b",
            "Micro B",
            vec![
                "a = 0",
                "b = 1e-9 + 0.5 * a",
                "I_leak = 0.8e-13 A",
                "I_leak <= 1e-13 A",
            ],
            BTreeMap::new(),
        );
        cb.model.as_mut().unwrap().iterative = true;
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard { card: ca, alias: None },
                    Command::AddCard { card: cb, alias: None },
                    Command::AddLink {
                        link: Link {
                            id: "l1".into(),
                            from: LinkAnchor::Symbol { card_id: "a".into(), symbol: "a".into() },
                            to: LinkAnchor::Symbol { card_id: "b".into(), symbol: "a".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l2".into(),
                            from: LinkAnchor::Symbol { card_id: "b".into(), symbol: "b".into() },
                            to: LinkAnchor::Symbol { card_id: "a".into(), symbol: "b".into() },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_active(engine.document(), None, &PluginResultStore::new());
        let Value::Scalar { value: va, .. } = snap.cards["a"].symbols["a"].value else {
            panic!("expected scalar a");
        };
        assert!(
            ((va - 2e-9) / 2e-9).abs() < 1e-5,
            "microscale SCC failed to converge accurately: expected 2e-9, got {va:e}"
        );
        let m = snap.cards["b"].gates[0].margin_pct.unwrap();
        assert!(
            (m - 20.0).abs() < 1e-6,
            "tiny 1e-13 gate margin collapsed: expected 20.0%, got {m}"
        );
    }

    #[test]
    fn rk4_divergent_ode_sets_card_status_error_and_sequence_step_and_compare_matrix() {
        // 1. Divergent stiff/explosive ODE must record CardStatus::Error instead of freezing!
        let mut div_eng = GraphEngine::new("rk4-diverge");
        let blowup = card(
            "ode",
            "Explosive ODE",
            vec!["x = state(1, 1e12 * x^2 / (1 s))"],
            BTreeMap::new(),
        );
        div_eng
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard { card: blowup, alias: None },
                    Command::UpsertCase {
                        case: Case {
                            id: "run".into(),
                            name: "Run".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Sequence {
                                steps: vec![SequenceStep {
                                    case_id: "nominal".into(),
                                    duration_s: 10.0,
                                    label: Some("Run".into()),
                                }],
                            },
                            overrides: BTreeMap::new(),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                ],
            })
            .unwrap();
        let div_snap = evaluate_active(
            div_eng.document(),
            Some(&["run".into()]),
            &PluginResultStore::new(),
        );
        assert!(
            matches!(
                &div_snap.cards["ode"].status,
                CardStatus::Error { message } if message.contains("Transient ODE diverged")
            ),
            "expected CardStatus::Error for diverged RK4 ODE, got {:?}",
            div_snap.cards["ode"].status
        );

        // 2. Non-stateful sequence: Step 0 FAILS, Step 1 PASSES -> full sequence recomputes
        //    passing_gates == 0 & slack_ratio < 0; evaluate_sequence_step inspects each step;
        //    evaluate_compare_matrix evaluates Sequence cases & blank-canvas cards!
        let mut eng = GraphEngine::new("seq-step-compare");
        let c = card(
            "pwr",
            "Power Node",
            vec![
                "P_in = 20 W",
                "P_load = 30 W",
                "P_net = P_in - P_load",
                "P_in >= P_load",
            ],
            BTreeMap::new(), // blank-canvas: empty model.symbols!
        );
        eng.apply_batch(&CommandBatch {
            expected_revision: 0,
            summary: None,
            commands: vec![
                Command::AddCard { card: c, alias: None },
                Command::UpsertCase {
                    case: Case {
                        id: "boost".into(),
                        name: "Boost".into(),
                        status: CaseStatus::Draft,
                        author: None,
                        kind: CaseKind::Overlay,
                        overrides: BTreeMap::from([("pwr.P_in".into(), "50 W".into())]),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                        muted_gates: BTreeMap::new(),
                        active_counts: BTreeMap::new(),
                        added_cards: vec![],
                        added_links: vec![],
                    },
                },
                Command::UpsertCase {
                    case: Case {
                        id: "mission".into(),
                        name: "Mission Seq".into(),
                        status: CaseStatus::Draft,
                        author: None,
                        kind: CaseKind::Sequence {
                            steps: vec![
                                SequenceStep {
                                    case_id: "nominal".into(),
                                    duration_s: 10.0, // -10 W * 10 s = -100 J, FAILS gate
                                    label: Some("Dip".into()),
                                },
                                SequenceStep {
                                    case_id: "boost".into(),
                                    duration_s: 10.0, // +20 W * 10 s = +200 J (net +100 J), PASSES gate
                                    label: Some("Recover".into()),
                                },
                            ],
                        },
                        overrides: BTreeMap::new(),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                        muted_gates: BTreeMap::new(),
                        active_counts: BTreeMap::new(),
                        added_cards: vec![],
                        added_links: vec![],
                    },
                },
            ],
        })
        .unwrap();

        let plugins = PluginResultStore::new();
        let full_seq = evaluate_active(eng.document(), Some(&["mission".into()]), &plugins);
        assert_eq!(full_seq.passing_gates, 0, "Step 0 gate failure must update passing_gates!");
        assert!(full_seq.cards["pwr"].telemetry.slack_ratio.unwrap() < 0.0);

        let step0 = evaluate_sequence_step(eng.document(), "mission", 0, &plugins);
        assert_eq!(step0.passing_gates, 0);
        let Value::Scalar { value: e0, .. } = step0.cards["pwr"].symbols["E_net"].value else {
            panic!("expected E_net");
        };
        assert!((e0 - (-100.0)).abs() < 1e-9);

        let step1 = evaluate_sequence_step(eng.document(), "mission", 1, &plugins);
        assert_eq!(step1.passing_gates, 1);
        let Value::Scalar { value: e1, .. } = step1.cards["pwr"].symbols["E_net"].value else {
            panic!("expected E_net");
        };
        assert!((e1 - 100.0).abs() < 1e-9);

        // Compare Matrix: blank-canvas fallback produces rows AND evaluates Sequence column via evaluate_sequence!
        let cmp = evaluate_compare_matrix(eng.document(), None, &plugins);
        assert!(!cmp.rows.is_empty(), "blank-canvas Compare Matrix must not be empty");
        assert!(cmp.rows.iter().any(|r| r.label.contains("P_net")));
        let seq_col_idx = cmp
            .columns
            .iter()
            .position(|col| col.case_id == "mission")
            .expect("mission column");
        assert_eq!(cmp.columns[seq_col_idx].passing_gates, 0);
        let e_net_row = cmp
            .rows
            .iter()
            .find(|r| r.label.contains("E_net"))
            .expect("E_net row from sequence column");
        assert!((e_net_row.cells[seq_col_idx].value.unwrap() - 100.0).abs() < 1e-9);
    }

    #[test]
    fn prepare_edit_warns_on_sacred_symbol_and_surfaces_symbol_card_pending_plugin_issues() {
        let mut engine = GraphEngine::new("prepare-edit-diag");
        let mut syms = BTreeMap::new();
        syms.insert(
            "V_bus".into(),
            SymbolMeta {
                unit: Some("V".into()),
                lock: SymbolLock::Sacred,
                ..Default::default()
            },
        );
        syms.insert(
            "I_max".into(),
            SymbolMeta {
                unit: Some("A".into()),
                ..Default::default()
            },
        );
        let c = card(
            "bus",
            "Bus Spec",
            vec!["V_bus = 28 V", "I_max = 10 A"],
            syms,
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![Command::AddCard { card: c, alias: None }],
            })
            .unwrap();

        // Propose modifying Sacred V_bus, introducing a unit mismatch on I_max, AND adding a PendingPlugin card
        let plug = Card {
            id: "sim".into(),
            parent_id: None,
            name: "FEA".into(),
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
                    id: "t1".into(),
                    name: "FEA".into(),
                    fidelity: TabFidelity::Plugin { plugin_id: "fea-solver".into() },
                    lines: vec!["F = 100 N".into()],
                    note: None,
                }],
                active_tab: "t1".into(),
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        };
        let prop = prepare_edit(
            &engine,
            &CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Edit sacred + unit mismatch + plugin".into()),
                commands: vec![
                    Command::PatchTabLines {
                        card_id: "bus".into(),
                        tab_id: "default".into(),
                        lines: vec!["V_bus = 48 V".into(), "I_max = 10 kg".into()],
                    },
                    Command::AddCard { card: plug, alias: None },
                ],
            },
        );
        assert!(prop.can_apply);
        assert!(
            prop.issues.iter().any(|i| i.code == "sacred_symbol_modified"),
            "missing sacred_symbol_modified issue: {:?}",
            prop.issues
        );
        assert!(
            prop.issues.iter().any(|i| i.code == "symbol_unit_error"),
            "missing symbol_unit_error issue: {:?}",
            prop.issues
        );
        assert!(
            prop.issues.iter().any(|i| i.code == "pending_plugin"),
            "missing pending_plugin issue: {:?}",
            prop.issues
        );

        // Staging an inactive Case that overrides Sacred V_bus ALSO emits sacred_symbol_modified!
        let prop_case = prepare_edit(
            &engine,
            &CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::UpsertCase {
                    case: Case {
                        id: "bad-case".into(),
                        name: "Bad Case".into(),
                        status: CaseStatus::Draft,
                        author: None,
                        kind: CaseKind::Overlay,
                        overrides: BTreeMap::from([("bus.V_bus".into(), "12 V".into())]),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                        muted_gates: BTreeMap::new(),
                        active_counts: BTreeMap::new(),
                        added_cards: vec![],
                        added_links: vec![],
                    },
                }],
            },
        );
        assert!(
            prop_case.issues.iter().any(|i| i.code == "sacred_symbol_modified"),
            "inactive Case override on Sacred symbol must warn: {:?}",
            prop_case.issues
        );
    }

    #[test]
    fn inline_display_units_and_flow_link_pill_formatting() {
        let mut engine = GraphEngine::new("fluid-units-eval");
        let motor = card(
            "motor",
            "Motor",
            vec![
                "T_motor = 2.53 Nm in Nm",
                "L_in = 10 in",
                "L_mm_to_in = 50 mm in in",
                "L_in_to_mm = 10 in in mm",
                "P_shaft = 10 Nm * 3000 rpm in hp",
                "T_amb = 25 degC in degF",
                "T_unc = 20 ± 2 Nm in lbf*ft",
                "P_bad = 10 W in kg",
            ],
            BTreeMap::new(),
        );
        // Set SymbolMeta.unit on T_out to "Nm" to verify inline `in lbf*ft` takes priority!
        let mut gb_syms = BTreeMap::new();
        gb_syms.insert(
            "T_out".to_string(),
            manifold_protocol::SymbolMeta {
                unit: Some("Nm".to_string()),
                ..manifold_protocol::SymbolMeta::default()
            },
        );
        let gearbox = card(
            "gearbox",
            "Gearbox",
            vec![
                "ratio = 5",
                "T_out = T_in * ratio in lbf*ft",
            ],
            gb_syms,
        );
        let link = Link {
            id: "l-torque".to_string(),
            from: LinkAnchor::Symbol {
                card_id: "motor".to_string(),
                symbol: "T_motor".to_string(),
            },
            to: LinkAnchor::Symbol {
                card_id: "gearbox".to_string(),
                symbol: "T_in".to_string(),
            },
            kind: LinkKind::Flow { label: None },
            muted: false,
            waypoints: vec![],
        };
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard { card: motor, alias: None },
                    Command::AddCard { card: gearbox, alias: None },
                    Command::AddLink { link, alias: None },
                ],
            })
            .unwrap();

        let snap = evaluate_document(engine.document(), None);
        let m = &snap.cards["motor"];
        assert_eq!(m.symbols["T_motor"].formatted, "2.53 Nm");
        assert_eq!(m.symbols["L_in"].formatted, "254 mm");
        assert_eq!(m.symbols["L_mm_to_in"].formatted, "1.969 in");
        assert_eq!(m.symbols["L_in_to_mm"].formatted, "254 mm");
        assert!(
            m.symbols["P_shaft"].formatted.ends_with(" hp"),
            "expected hp, got {}",
            m.symbols["P_shaft"].formatted
        );
        assert_eq!(m.symbols["T_amb"].formatted, "77 °F");
        // Ensemble bounds also formatted in `lbf*ft`!
        assert!(
            m.symbols["T_unc"].formatted.contains("lbf·ft")
                && m.symbols["T_unc"].formatted.contains('['),
            "expected ensemble in lbf·ft, got {}",
            m.symbols["T_unc"].formatted
        );
        // Incompatible `P_bad = 10 W in kg` surfaces clear error on both line and symbol
        assert_eq!(
            m.errors.get(&7).map(String::as_str),
            Some("Cannot display 'W' in 'kg' (incompatible dimensions).")
        );
        assert_eq!(
            m.symbols["P_bad"].error.as_deref(),
            Some("Cannot display 'W' in 'kg' (incompatible dimensions).")
        );

        // Inline `in lbf*ft` takes priority over SymbolMeta.unit = "Nm"
        let g = &snap.cards["gearbox"];
        assert!(
            g.symbols["T_out"].formatted.ends_with(" lbf·ft"),
            "expected lbf·ft, got {}",
            g.symbols["T_out"].formatted
        );

        // Flow link pill respects source display unit `Nm` instead of falling back to `J`!
        let link_eval = snap
            .links
            .iter()
            .find(|l| l.link_id == "l-torque")
            .expect("l-torque link eval");
        assert_eq!(link_eval.status, LinkStatus::Ok);
        assert_eq!(link_eval.formatted, "2.53 Nm");
    }

    #[test]
    fn evaluate_sequence_step_handles_empty_and_non_finite_durations() {
        let mut doc = GraphEngine::new("empty-seq").document().clone();
        let plugins = PluginResultStore::new();
        // Empty doc & missing case never panic
        let snap0 = evaluate_sequence_step(&doc, "missing", usize::MAX, &plugins);
        assert!(snap0.cards.is_empty());

        // Sequence with 0.0, -0.0, NaN, Inf durations never panics or leaks non-finite state
        doc.cases.push(Case {
            id: "s1".into(),
            name: "Seq".into(),
            status: CaseStatus::Draft,
            author: None,
            kind: CaseKind::Sequence {
                steps: vec![
                    manifold_protocol::SequenceStep {
                        case_id: "p0".into(),
                        duration_s: 0.0,
                        label: None,
                    },
                    manifold_protocol::SequenceStep {
                        case_id: "p0".into(),
                        duration_s: -0.0,
                        label: None,
                    },
                    manifold_protocol::SequenceStep {
                        case_id: "p0".into(),
                        duration_s: f64::NAN,
                        label: None,
                    },
                    manifold_protocol::SequenceStep {
                        case_id: "p0".into(),
                        duration_s: f64::INFINITY,
                        label: None,
                    },
                ],
            },
            overrides: BTreeMap::new(),
            tab_selections: BTreeMap::new(),
            muted_cards: Vec::new(),
            muted_gates: BTreeMap::new(),
            active_counts: BTreeMap::new(),
            added_cards: Vec::new(),
            added_links: Vec::new(),
        });
        let snap = evaluate_sequence_step(&doc, "s1", usize::MAX, &plugins);
        assert!(snap.cards.is_empty());
    }
}
