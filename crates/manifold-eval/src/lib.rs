//! Reactive multi-physics evaluator for Manifold v2 (`Card + Link + Case`):
//! - Zero-ceremony symbol-to-symbol `Link`s with many-to-one bus aggregation (`Sum | Max | Min`)
//! - Correlated `Ensemble` evaluation for `±` uncertainty (zero dependency explosion!)
//! - `count` / `active_count` multiplicity scaling for N-1 contingencies
//! - Composable `Case` overlays & `Sequence` mission phase chains
//! - Tarjan SCC damped/accelerated solver for `iterative` coupled loops
//! - Quantized `PluginResultStore` (`CardStatus::PendingPlugin`)
//! - Pre-binned Canvas2D telemetry (`slack_ratio`, `fail_prob`, `sparkline`)

pub mod explore;
pub mod tables;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use manifold_graph::GraphEngine;
use manifold_math::{has_uncertainty, parse_statement, references, solve_lines, solve_lines_draw};
use manifold_protocol::{
    ArtifactRef, Card, CardEval, CardId, CardStatus, CardTelemetry, Case, CaseId, CaseKind,
    CommandBatch, CompareCell, CompareColumn, CompareMatrix, CompareRow, CompareRowKind, Document,
    EvaluatedSnapshot, GateDelta, GateEval, IssueSeverity, Link, LinkAnchor, LinkEval, LinkKind,
    LinkStatus, MultiplicityScale, PluginEvalResponse, Proposal, ProposalDiff, RollupKind,
    SemanticChange, StaleLink, SymbolEval, Tab, TabFidelity, ValidationIssue, Value,
};
use manifold_units::{
    display, parse_unit_expression, reading_unit, unit_label, Dimension, Quantity,
};
use sha2::{Digest, Sha256};

pub use explore::{pareto_explore, pareto_explore_with_plugins, sensitivity, solve_for, sweep};

const ENSEMBLE_DRAWS: usize = 16;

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

    // 1. Case overrides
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

    // 2. Incoming Flow Links (aggregated identically to eval_single_card, respecting Case links & muted cards)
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
}

/// Fast hot-path evaluation for the active Case stack (skips `CompareMatrix`).
pub fn evaluate_active(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> EvaluatedSnapshot {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let mut internal = evaluate_with_ensemble(doc, active, None, plugins);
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
        for (line_idx, msg) in &c.errors {
            issues.push(ValidationIssue {
                severity: IssueSeverity::Warning,
                code: "math_error".to_string(),
                message: format!("Line {}: {msg}", line_idx + 1),
                card_id: Some(cid.clone()),
                link_id: None,
            });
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

    // Run correlated draws 1..ENSEMBLE_DRAWS
    let mut per_card_sym_draws: BTreeMap<(String, String), Vec<f64>> = BTreeMap::new();
    let mut per_card_gate_fails: BTreeMap<(String, u32), usize> = BTreeMap::new();

    for (cid, ce) in &nominal.snapshot.cards {
        for (sym, se) in &ce.symbols {
            if let Value::Scalar { value, .. } = se.value {
                per_card_sym_draws.insert((cid.clone(), sym.clone()), vec![value]);
            }
        }
        for g in &ce.gates {
            per_card_gate_fails.insert((cid.clone(), g.line_index), usize::from(!g.pass));
        }
    }

    for draw in 1..ENSEMBLE_DRAWS {
        let ev = evaluate_core(
            doc,
            active_cases,
            transient_overrides,
            plugins,
            draw,
            ENSEMBLE_DRAWS,
        );
        for (cid, ce) in &ev.snapshot.cards {
            for (sym, se) in &ce.symbols {
                if let Value::Scalar { value, .. } = se.value {
                    if let Some(vec) = per_card_sym_draws.get_mut(&(cid.clone(), sym.clone())) {
                        vec.push(value);
                    }
                }
            }
            for g in &ce.gates {
                if !g.pass {
                    *per_card_gate_fails
                        .entry((cid.clone(), g.line_index))
                        .or_insert(0) += 1;
                }
            }
        }
    }

    // Upgrade varying symbols to Value::Ensemble and populate gate fail_prob + card telemetry
    for (cid, ce) in &mut nominal.snapshot.cards {
        for (sym, se) in &mut ce.symbols {
            if let Some(draws) = per_card_sym_draws.get(&(cid.clone(), sym.clone())) {
                if draws.len() > 1 {
                    let min = draws.iter().copied().fold(f64::INFINITY, f64::min);
                    let max = draws.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                    if (max - min).abs() > 1e-12 * max.abs().max(1.0) {
                        if let Value::Scalar {
                            value: nom,
                            unit,
                            absolute,
                        } = &se.value
                        {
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
                            se.formatted = format!(
                                "{} [{}..{}]",
                                se.formatted,
                                display(min_q, None),
                                display(max_q, None)
                            );
                            se.value = Value::Ensemble {
                                nominal: *nom,
                                min,
                                max,
                                unit: unit.clone(),
                                absolute: *absolute,
                                draws: draws.clone(),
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
            g.fail_prob = fails as f64 / ENSEMBLE_DRAWS as f64;
            worst_fail = worst_fail.max(g.fail_prob);
        }
        ce.telemetry.fail_prob = worst_fail;
    }

    nominal
}

/// Evaluate an ordered Mission Phase Sequence (`[(Day, 336h), (Night, 336h)]`),
/// populating `AxisSeries` / `sparkline` telemetry and checking gates across all phases!
fn evaluate_sequence(
    doc: &Document,
    base_cases: &[CaseId],
    steps: &[manifold_protocol::SequenceStep],
    plugins: &PluginResultStore,
) -> InternalEval {
    let mut step_evals = Vec::with_capacity(steps.len());
    let mut x_hours = Vec::with_capacity(steps.len());
    let mut cum_s = 0.0;

    for step in steps {
        cum_s += step.duration_s;
        x_hours.push(cum_s / 3600.0);
        let mut stack: Vec<CaseId> = base_cases
            .iter()
            .filter(|id| {
                doc.cases
                    .iter()
                    .find(|c| c.id == **id)
                    .is_some_and(|c| !matches!(c.kind, CaseKind::Sequence { .. }))
            })
            .cloned()
            .collect();
        stack.push(step.case_id.clone());
        step_evals.push((step.duration_s, evaluate_core(doc, &stack, None, plugins, 0, 1)));
    }

    // Use final step as the base snapshot, attaching sparklines across phases and worst-case gates
    let mut last = step_evals.pop().unwrap().1;
    let mut all_steps: Vec<(f64, InternalEval)> = step_evals;
    // Compute per-card sparkline from first numeric symbol across phases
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
            let span = (max - min).max(1e-12);
            ce.telemetry.sparkline = trace.iter().map(|v| (v - min) / span).collect();
        }
        // Preserve worst-case gate failures across all phases in the Sequence
        for (_, ev) in &all_steps {
            if let Some(prev_ce) = ev.snapshot.cards.get(cid) {
                for (g_idx, pg) in prev_ce.gates.iter().enumerate() {
                    if let Some(lg) = ce.gates.get_mut(g_idx) {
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
        // Compute cumulative net energy (E_net) only when `P_net` is actually Power
        let mut energy_j = 0.0;
        let mut has_p_net = false;
        for (dur_s, ev) in &all_steps {
            if let Some(p) = ev.raw_card_values.get(cid).and_then(|m| m.get("P_net")) {
                if p.dimension.same(Dimension::POWER) {
                    energy_j += p.value * dur_s;
                    has_p_net = true;
                }
            }
        }
        if let Some(p) = last.raw_card_values.get(cid).and_then(|m| m.get("P_net")) {
            if p.dimension.same(Dimension::POWER) {
                let last_dur = steps.last().map(|s| s.duration_s).unwrap_or(0.0);
                energy_j += p.value * last_dur;
                has_p_net = true;
            }
        }
        if has_p_net {
            let q_e = Quantity::new(energy_j, Dimension::ENERGY);
            ce.symbols.insert(
                "E_net".to_string(),
                SymbolEval {
                    symbol: "E_net".to_string(),
                    value: quantity_to_value(q_e),
                    formatted: display(q_e, None),
                    error: None,
                },
            );
            last.raw_card_values
                .entry(cid.clone())
                .or_default()
                .insert("E_net".to_string(), q_e);
        }
    }
    all_steps.clear();
    last.snapshot.active_cases = base_cases.to_vec();
    last
}

struct MergedCaseOverlay {
    global_overrides: BTreeMap<String, Quantity>,
    scoped_overrides: BTreeMap<CardId, BTreeMap<String, Quantity>>,
    tab_selections: BTreeMap<CardId, String>,
    muted_cards: HashSet<CardId>,
    active_counts: BTreeMap<CardId, f64>,
    added_cards: Vec<Card>,
    added_links: Vec<Link>,
    errors: BTreeMap<String, String>,
}

fn merge_cases(doc: &Document, case_ids: &[CaseId]) -> MergedCaseOverlay {
    let mut global_exprs: BTreeMap<String, String> = BTreeMap::new();
    let mut scoped_exprs: BTreeMap<CardId, BTreeMap<String, String>> = BTreeMap::new();
    let mut tab_selections = BTreeMap::new();
    let mut muted_cards = HashSet::new();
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

    MergedCaseOverlay {
        global_overrides,
        scoped_overrides,
        tab_selections,
        muted_cards,
        active_counts,
        added_cards,
        added_links,
        errors,
    }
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
        if model_card_ids.contains(from_id) && model_card_ids.contains(to_id) {
            deps_of.entry(to_id).or_default().push(from_id);
            incoming_links.entry(to_id).or_default().push(idx);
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
                        &mut raw_series,
                        &mut card_evals,
                        None,
                        draw_idx,
                        draw_count,
                    );
                }
            } else {
                const MAX_ITERS: usize = 50;
                const DAMPING: f64 = 0.5;
                const TOL: f64 = 1e-6;
                let mut converged = false;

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
                        for &cid in &scc {
                            if let (Some(pm), Some(cm)) =
                                (prev_vals.get(cid), raw_card_values.get_mut(cid))
                            {
                                for (sym, cq) in cm.iter_mut() {
                                    if let Some(pq) = pm.get(sym) {
                                        if pq.dimension.same(cq.dimension)
                                            && pq.absolute == cq.absolute
                                        {
                                            let diff = (cq.value - pq.value).abs();
                                            let scale = cq.value.abs().max(1.0);
                                            max_rel = max_rel.max(diff / scale);
                                            any = true;
                                            if diff / scale >= TOL {
                                                cq.value = pq.value
                                                    + DAMPING * (cq.value - pq.value);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if any && max_rel < TOL {
                            converged = true;
                            break;
                        }
                    }
                }
                if !converged {
                    for &cid in &scc {
                        if let Some(ce) = card_evals.get_mut(cid) {
                            ce.status = CardStatus::Error {
                                message: "Coupled feedback loop did not converge within 50 iterations."
                                    .to_string(),
                            };
                        }
                    }
                }
            }
        }
    }

    let mut total_gates: u32 = 0;
    let mut passing_gates: u32 = 0;
    for ce in card_evals.values() {
        if ce.status == CardStatus::Muted {
            continue;
        }
        for g in &ce.gates {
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
            if l.muted {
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

    InternalEval {
        snapshot: EvaluatedSnapshot {
            revision: doc.revision,
            active_cases: active_cases.to_vec(),
            cards: card_evals,
            links: final_links,
            total_gates,
            passing_gates,
            case_errors: overlay.errors,
            compare_matrix: CompareMatrix::default(),
            stale_links: Vec::new(),
        },
        raw_card_values,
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
            },
        );
        return;
    }

    let mut overrides: BTreeMap<String, Quantity> = BTreeMap::new();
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

    // 2. Case overrides (global, then card-scoped)
    let tab_refs = collect_tab_symbols(tab);
    for (sym, &q) in &overlay.global_overrides {
        if tab_refs.contains(sym) {
            overrides.insert(sym.clone(), q);
            bound_symbols.insert(sym.clone());
        }
    }
    if let Some(scoped) = overlay.scoped_overrides.get(cid) {
        for (sym, &q) in scoped {
            overrides.insert(sym.clone(), q);
            bound_symbols.insert(sym.clone());
        }
    }

    // 3. Incoming Flow Links (with many-to-one bus aggregation!)
    let mut plugin_inputs: BTreeMap<String, Quantity> = BTreeMap::new();
    let mut bus_buckets: BTreeMap<String, Vec<Quantity>> = BTreeMap::new();

    if let Some(inc_indices) = incoming_links.get(cid) {
        for &l_idx in inc_indices {
            let link = eff_links[l_idx];
            let from_cid = link.from.card_id();
            if failed_cycle_cards.contains(from_cid) {
                link_evals[l_idx] = Some(LinkEval {
                    link_id: link.id.clone(),
                    status: LinkStatus::Cycle,
                    formatted: "—".to_string(),
                    message: Some("Circular flow dependency detected.".to_string()),
                });
                continue;
            }
            if let Some(ce) = card_evals.get(from_cid) {
                if ce.status == CardStatus::Muted {
                    link_evals[l_idx] = Some(LinkEval {
                        link_id: link.id.clone(),
                        status: LinkStatus::Muted,
                        formatted: "muted".to_string(),
                        message: None,
                    });
                    continue;
                }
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

            bus_buckets.entry(dst_sym.to_string()).or_default().push(qty);
            link_evals[l_idx] = Some(LinkEval {
                link_id: link.id.clone(),
                status: LinkStatus::Ok,
                formatted: display(qty, None),
                message: None,
            });
        }
    }

    // Aggregate many-to-one bus buckets (defaulting to Sum when multiple flow links land on one symbol)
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
        if ok {
            overrides.insert(dst_sym.clone(), acc);
            plugin_inputs.insert(dst_sym, acc);
        }
    }

    // 4. Transient preview / sweep overrides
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

    // Collect AxisSeries & TableRef flowing into this card from upstream Flow links + own Card.data
    let mut card_series: BTreeMap<String, Value> = BTreeMap::new();
    let mut card_tables: BTreeMap<String, tables::ParsedTable> = BTreeMap::new();
    if let Some(own_tbl) = parsed_tables.get(cid) {
        card_tables.insert("self".to_string(), own_tbl.clone());
        card_tables.insert(cid.to_string(), own_tbl.clone());
    }
    if let Some(inc_indices) = incoming_links.get(cid) {
        for &l_idx in inc_indices {
            let link = eff_links[l_idx];
            let from_cid = link.from.card_id();
            if let Some(tbl) = parsed_tables.get(from_cid) {
                card_tables.insert(from_cid.to_string(), tbl.clone());
                if let LinkAnchor::Symbol { symbol, .. } = &link.to {
                    card_tables.insert(symbol.clone(), tbl.clone());
                }
            }
            if let LinkAnchor::Symbol { symbol: src_sym, .. } = &link.from {
                let dst_sym = match &link.to {
                    LinkAnchor::Symbol { symbol, .. } => symbol.as_str(),
                    _ => src_sym.as_str(),
                };
                if let Some(sv) = raw_series.get(from_cid).and_then(|m| m.get(src_sym)) {
                    card_series.insert(dst_sym.to_string(), sv.clone());
                    link_evals[l_idx] = Some(LinkEval {
                        link_id: link.id.clone(),
                        status: LinkStatus::Ok,
                        formatted: tables::format_axis_series_summary(sv),
                        message: None,
                    });
                }
            }
        }
    }

    let mut card_artifacts: Vec<ArtifactRef> = Vec::new();
    if let TabFidelity::Plugin { plugin_id } = &tab.fidelity {
        // Include Case overrides and pre-solvable local input equations so both linked and
        // standalone compute plugin cards produce deterministic, reactive input hashes.
        for (sym, &q) in &overrides {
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
        .filter(|(_, l)| !l.trim().is_empty())
        .map(|(i, l)| (i.to_string(), l.clone()))
        .collect();
    let numbered_lines = tables::expand_series_and_table_calls(
        &raw_numbered_lines,
        &card_series,
        &card_tables,
        &mut overrides,
    );

    let mut card_seed = 0x517cc1b727220a95u64;
    for b in cid.as_bytes() {
        card_seed = card_seed.wrapping_mul(31).wrapping_add(*b as u64);
    }

    let solved = if matches!(card_status, CardStatus::PendingPlugin { .. }) {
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
    combined.retain(|k, _| !k.starts_with("__m_"));

    // Apply Card multiplicity (`count` vs `active_count`) for symbols that opt into scaling
    let installed_count = card.count;
    let active_count = overlay
        .active_counts
        .get(cid)
        .copied()
        .or(card.active_count)
        .unwrap_or(installed_count);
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
                }
            }
        }
    }

    let mut symbols = BTreeMap::new();
    for (sym, &q) in &combined {
        let err = model
            .symbols
            .get(sym)
            .and_then(|m| m.unit.as_deref())
            .and_then(|u| {
                let (edim, eabs) = parse_unit_dim(u)?;
                if !q.dimension.same(edim) || q.absolute != eabs {
                    Some(format!("Expected {u}, got {}.", unit_label(q)))
                } else {
                    None
                }
            });
        symbols.insert(
            sym.clone(),
            SymbolEval {
                symbol: sym.clone(),
                value: quantity_to_value(q),
                formatted: display(q, None),
                error: err,
            },
        );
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

    let mut gates = Vec::new();
    let mut min_slack: Option<f64> = None;
    for (line_id, c) in &solved.constraints {
        let line_index = line_id.parse::<u32>().unwrap_or(0);
        let margin_pct = compute_gate_margin_pct(c.relation, c.actual, c.bound);
        if let Some(m) = margin_pct {
            let ratio = m / 100.0;
            min_slack = Some(min_slack.map_or(ratio, |prev| prev.min(ratio)));
        }
        gates.push(GateEval {
            line_index,
            raw: c.raw.clone(),
            pass: c.pass,
            actual_formatted: display(c.actual, None),
            bound_formatted: display(c.bound, None),
            margin_pct,
            fail_prob: if c.pass { 0.0 } else { 1.0 },
            boundary_note: c.boundary.clone(),
        });
    }
    gates.sort_by_key(|g| g.line_index);

    let mut errors = BTreeMap::new();
    for (line_id, msg) in &solved.errors {
        let line_index = line_id.parse::<u32>().unwrap_or(0);
        errors.insert(line_index, msg.clone());
    }

    let fail_prob = if gates.iter().any(|g| !g.pass) {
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
        },
    );
}

fn compute_gate_margin_pct(
    rel: manifold_math::Relation,
    actual: Quantity,
    bound: Quantity,
) -> Option<f64> {
    let a = if actual.absolute {
        actual.value - 273.15
    } else {
        actual.value
    };
    let b = if bound.absolute {
        bound.value - 273.15
    } else {
        bound.value
    };
    let denom = b.abs();
    if denom < 1e-12 {
        return None;
    }
    let signed_margin = match rel {
        manifold_math::Relation::Le | manifold_math::Relation::Lt => b - a,
        manifold_math::Relation::Ge | manifold_math::Relation::Gt => a - b,
        manifold_math::Relation::Assign => return None,
    };
    Some((signed_margin / denom) * 100.0)
}

fn active_tab_for_card<'a>(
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
        let ev = evaluate_core(doc, &stack, None, plugins, 0, 1);
        columns.push(CompareColumn {
            case_id: case.id.clone(),
            name: case.name.clone(),
            total_gates: ev.snapshot.total_gates,
            passing_gates: ev.snapshot.passing_gates,
        });
        per_col_vals.push(ev.raw_card_values);
    }

    // Gather symbols with explicit rollup or marked outputs
    struct SymRef {
        card_id: String,
        card_name: String,
        symbol: String,
        rollup: Option<RollupKind>,
    }
    let mut sym_refs = Vec::new();
    for (cid, card) in &doc.cards {
        if let Some(model) = &card.model {
            for (sym, meta) in &model.symbols {
                sym_refs.push(SymRef {
                    card_id: cid.clone(),
                    card_name: card.name.clone(),
                    symbol: sym.clone(),
                    rollup: meta.rollup,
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
                        (RollupKind::Max, Some(prev)) => if q.value > prev.value { q } else { prev },
                        (RollupKind::Min, None) => q,
                        (RollupKind::Min, Some(prev)) => if q.value < prev.value { q } else { prev },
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
        assert_eq!(snap_night.cards["fsp"].symbols["mass"].formatted, "6 Mg");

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
}
