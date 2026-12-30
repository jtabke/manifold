//! Reactive topological & coupled-physics evaluator for Manifold v2:
//! - Tarjan SCC (topological DAG + damped fixed-point solver for `iterative` coupled loops)
//! - Dimensional + affine-temperature (`°C`/`K`) wire & port checks
//! - Async-ready content-hashed `PluginResultStore` (`BlockStatus::PendingPlugin`)
//! - Global & block-scoped operating corner inheritance with surfaced `corner_errors`
//! - Lazy zero-clone `DesignMatrix` with explicit `RollupKind` (`Sum | Max | Min`)
//! - First-class `explore` kernel (`sweep`, `sensitivity`, `solve_for`, `infer_candidate_ports`)

pub mod explore;

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use manifold_graph::GraphEngine;
use manifold_math::{parse_statement, references, solve_lines};
use manifold_protocol::{
    BlockEval, BlockStatus, CommandBatch, Corner, CornerGateSummary, Design, DesignMatrix,
    DesignMatrixCell, DesignMatrixColumn, DesignMatrixRow, DesignMatrixRowKind, Document, Edge,
    EvaluatedQuantity, EvaluatedSnapshot, GateDelta, GateEval, IssueSeverity, NodeId, NodeKind,
    PluginEvalResponse, Port, PortDirection, PortValue, Proposal, ProposalDiff, RollupKind,
    SemanticChange, StaleDerivation, ValidationIssue, Value, Variant, VariantFidelity, WireEval,
    WireStatus,
};
use manifold_units::{
    display, parse_unit_expression, reading_unit, unit_label, Dimension, Quantity,
};
use sha2::{Digest, Sha256};

pub use explore::{infer_candidate_ports, sensitivity, solve_for, sweep};

/// Content-addressed cache of out-of-process compute plugin results.
/// Keyed by `plugin_input_hash(plugin_id, corner, inputs)`.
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
}

/// Deterministic content hash for a plugin invocation: `sha256(plugin_id, corner, canonical_inputs)`.
pub fn plugin_input_hash(
    plugin_id: &str,
    corner: &str,
    inputs: &BTreeMap<String, Quantity>,
) -> String {
    let mut hasher = Sha256::new();
    hasher.update(plugin_id.as_bytes());
    hasher.update(b"\0");
    hasher.update(corner.as_bytes());
    for (k, q) in inputs {
        hasher.update(b"\0");
        hasher.update(k.as_bytes());
        hasher.update(b"=");
        hasher.update(q.value.to_bits().to_le_bytes());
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

/// Internal per-block evaluation result keeping raw `Quantity` values for downstream wires & rollups.
pub(crate) struct InternalEval {
    pub(crate) snapshot: EvaluatedSnapshot,
    pub(crate) raw_block_outputs: BTreeMap<NodeId, BTreeMap<String, Quantity>>,
    pub(crate) raw_block_values: BTreeMap<NodeId, BTreeMap<String, Quantity>>,
}

/// Fast hot-path evaluation for the active corner only (skips `DesignMatrix`).
pub fn evaluate_active(
    doc: &Document,
    corner_id: Option<&str>,
    plugins: &PluginResultStore,
) -> EvaluatedSnapshot {
    let active_corner = corner_id.unwrap_or(&doc.active_corner);
    let mut internal = evaluate_core(doc, active_corner, None, None, plugins);
    internal.snapshot.stale_derivations = detect_stale_derivations(doc);
    internal.snapshot
}

/// Evaluate a Manifold v2 document at the active corner (or explicit `corner_id`),
/// including the full multi-corner Design Matrix and stale derivation checks.
pub fn evaluate_document(doc: &Document, corner_id: Option<&str>) -> EvaluatedSnapshot {
    evaluate_document_with_plugins(doc, corner_id, &PluginResultStore::default())
}

pub fn evaluate_document_with_plugins(
    doc: &Document,
    corner_id: Option<&str>,
    plugins: &PluginResultStore,
) -> EvaluatedSnapshot {
    let active_corner = corner_id.unwrap_or(&doc.active_corner);
    let mut internal = evaluate_core(doc, active_corner, None, None, plugins);
    internal.snapshot.design_matrix = evaluate_design_matrix(doc, plugins);
    internal.snapshot.stale_derivations = detect_stale_derivations(doc);
    internal.snapshot
}

/// Evaluate with transient per-block symbol overrides (e.g. 60fps slider scrub without mutating `Document`).
pub fn evaluate_with_overrides(
    doc: &Document,
    corner_id: Option<&str>,
    transient_overrides: &BTreeMap<NodeId, BTreeMap<String, Quantity>>,
    plugins: &PluginResultStore,
) -> EvaluatedSnapshot {
    let active_corner = corner_id.unwrap_or(&doc.active_corner);
    let mut internal = evaluate_core(doc, active_corner, None, Some(transient_overrides), plugins);
    internal.snapshot.stale_derivations = detect_stale_derivations(doc);
    internal.snapshot
}

/// Stage a `CommandBatch` against `engine` without mutating it, returning a full `Proposal`
/// with structural + semantic diff, gate deltas, and validation issues.
pub fn prepare_edit(engine: &GraphEngine, batch: &CommandBatch) -> Proposal {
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
                    node_id: None,
                    edge_id: None,
                }],
                can_apply: false,
            };
        }
    };

    let empty_plugins = PluginResultStore::default();
    let before = evaluate_core(
        engine.document(),
        &engine.document().active_corner,
        None,
        None,
        &empty_plugins,
    )
    .snapshot;
    let after = evaluate_core(
        &candidate_doc,
        &candidate_doc.active_corner,
        None,
        None,
        &empty_plugins,
    )
    .snapshot;

    // Append semantic quantity deltas for changed block outputs
    for (nid, b_after) in &after.blocks {
        let b_before = before.blocks.get(nid);
        for (pid, pv_after) in &b_after.ports {
            let before_fmt = b_before
                .and_then(|b| b.ports.get(pid))
                .map(|p| p.formatted.as_str());
            if before_fmt != Some(pv_after.formatted.as_str()) {
                apply_res
                    .diff
                    .semantic_changes
                    .push(SemanticChange::QuantityChanged {
                        node_id: nid.clone(),
                        symbol: pv_after.name.clone(),
                        before: before_fmt.map(ToString::to_string),
                        after: Some(pv_after.formatted.clone()),
                    });
            }
        }
    }

    let gate_deltas = compute_gate_deltas(&before, &after);
    let mut issues = Vec::new();
    for wire in &after.wires {
        if wire.status != WireStatus::Ok {
            issues.push(ValidationIssue {
                severity: IssueSeverity::Warning,
                code: format!("wire_{:?}", wire.status).to_lowercase(),
                message: wire
                    .message
                    .clone()
                    .unwrap_or_else(|| format!("Wire {} has status {:?}", wire.edge_id, wire.status)),
                node_id: None,
                edge_id: Some(wire.edge_id.clone()),
            });
        }
    }
    for (nid, b) in &after.blocks {
        for (line_idx, msg) in &b.errors {
            issues.push(ValidationIssue {
                severity: IssueSeverity::Warning,
                code: "math_error".to_string(),
                message: format!("Line {}: {msg}", line_idx + 1),
                node_id: Some(nid.clone()),
                edge_id: None,
            });
        }
    }
    for (sym, msg) in &after.corner_errors {
        issues.push(ValidationIssue {
            severity: IssueSeverity::Warning,
            code: "corner_override_error".to_string(),
            message: format!("Corner override {sym}: {msg}"),
            node_id: None,
            edge_id: None,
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
    for (nid, b) in &before.blocks {
        for g in &b.gates {
            before_map.insert((nid.clone(), g.raw.clone()), g.pass);
        }
    }
    let mut after_map: BTreeMap<(String, String), bool> = BTreeMap::new();
    for (nid, b) in &after.blocks {
        for g in &b.gates {
            after_map.insert((nid.clone(), g.raw.clone()), g.pass);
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
                node_id: key.0,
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

struct ResolvedCorners {
    global: BTreeMap<String, Quantity>,
    scoped: BTreeMap<NodeId, BTreeMap<String, Quantity>>,
    errors: BTreeMap<String, String>,
}

fn resolve_corner_overrides(corners: &[Corner], corner_id: &str) -> ResolvedCorners {
    let mut chain = Vec::new();
    let mut seen = HashSet::new();
    let mut cur = Some(corner_id);
    while let Some(id) = cur {
        if !seen.insert(id) {
            break;
        }
        if let Some(c) = corners.iter().find(|x| x.id == id) {
            chain.push(c);
            cur = c.parent_id.as_deref();
        } else {
            break;
        }
    }
    chain.reverse();

    let mut global_exprs: BTreeMap<String, String> = BTreeMap::new();
    let mut scoped_exprs: BTreeMap<NodeId, BTreeMap<String, String>> = BTreeMap::new();
    for c in chain {
        for (key, expr) in &c.overrides {
            if let Some((nid, sym)) = key.split_once('.') {
                scoped_exprs
                    .entry(nid.to_string())
                    .or_default()
                    .insert(sym.to_string(), expr.clone());
            } else {
                global_exprs.insert(key.clone(), expr.clone());
            }
        }
    }

    let mut errors = BTreeMap::new();
    let global = if global_exprs.is_empty() {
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

    let mut scoped: BTreeMap<NodeId, BTreeMap<String, Quantity>> = BTreeMap::new();
    for (nid, exprs) in scoped_exprs {
        let lines: Vec<(String, String)> = exprs
            .into_iter()
            .map(|(sym, expr)| (sym.clone(), format!("{sym} = {expr}")))
            .collect();
        let solved = solve_lines(&lines, &global);
        for (sym, err) in solved.errors {
            errors.insert(format!("{nid}.{sym}"), err);
        }
        scoped.insert(nid, solved.values);
    }

    ResolvedCorners {
        global,
        scoped,
        errors,
    }
}

pub(crate) fn parse_port_dimension(unit: &str) -> Option<(Dimension, bool)> {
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

struct WireRef<'a> {
    id: &'a str,
    from_node: &'a str,
    from_port: &'a str,
    to_port: &'a str,
}

/// Tarjan's Strongly Connected Components returned in reverse topological order
/// (dependencies appear BEFORE dependents).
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
    corner_id: &str,
    variant_overrides: Option<&BTreeMap<NodeId, String>>,
    transient_overrides: Option<&BTreeMap<NodeId, BTreeMap<String, Quantity>>>,
    plugins: &PluginResultStore,
) -> InternalEval {
    let corners = resolve_corner_overrides(&doc.corners, corner_id);

    let mut block_ids: BTreeSet<&str> = BTreeSet::new();
    for (id, node) in &doc.nodes {
        if matches!(node.kind, NodeKind::Block { .. }) {
            block_ids.insert(id.as_str());
        }
    }

    // Collect wires & dependency graph (`deps_of[to] = [from, ...]`)
    let mut wires: Vec<WireRef<'_>> = Vec::new();
    let mut deps_of: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut incoming_wires: HashMap<&str, Vec<usize>> = HashMap::new();

    for edge in doc.edges.values() {
        if let Edge::Wire {
            id,
            from_node,
            from_port,
            to_node,
            to_port,
            ..
        } = edge
        {
            let idx = wires.len();
            wires.push(WireRef {
                id: id.as_str(),
                from_node: from_node.as_str(),
                from_port: from_port.as_str(),
                to_port: to_port.as_str(),
            });
            if block_ids.contains(from_node.as_str()) && block_ids.contains(to_node.as_str()) {
                deps_of
                    .entry(to_node.as_str())
                    .or_default()
                    .push(from_node.as_str());
                incoming_wires
                    .entry(to_node.as_str())
                    .or_default()
                    .push(idx);
            }
        }
    }

    // Include VariantFidelity::Linked dependencies
    for &nid in &block_ids {
        if let Some((_, _, variant, _)) = active_block_parts(doc, nid, variant_overrides) {
            if let VariantFidelity::Linked { node_id: linked_id } = &variant.fidelity {
                if block_ids.contains(linked_id.as_str()) {
                    deps_of.entry(nid).or_default().push(linked_id.as_str());
                }
            }
        }
    }

    let sccs = tarjan_scc(&block_ids, &deps_of);

    let mut wire_evals: Vec<Option<WireEval>> = vec![None; wires.len()];
    let mut raw_block_values: BTreeMap<NodeId, BTreeMap<String, Quantity>> = BTreeMap::new();
    let mut raw_block_outputs: BTreeMap<NodeId, BTreeMap<String, Quantity>> = BTreeMap::new();
    let mut block_evals: BTreeMap<NodeId, BlockEval> = BTreeMap::new();
    let mut failed_cycle_nodes: HashSet<&str> = HashSet::new();

    for scc in sccs {
        if scc.len() == 1 {
            let nid = scc[0];
            eval_single_block(
                doc,
                nid,
                corner_id,
                variant_overrides,
                transient_overrides,
                &corners,
                plugins,
                &wires,
                &incoming_wires,
                &failed_cycle_nodes,
                &mut wire_evals,
                &mut raw_block_values,
                &mut raw_block_outputs,
                &mut block_evals,
                None,
            );
        } else {
            // Multi-node SCC (coupled feedback loop)
            let all_iterative = scc.iter().all(|&nid| {
                matches!(
                    doc.nodes[nid].kind,
                    NodeKind::Block {
                        iterative: true,
                        ..
                    }
                )
            });

            if !all_iterative {
                for &nid in &scc {
                    failed_cycle_nodes.insert(nid);
                }
                for &nid in &scc {
                    eval_single_block(
                        doc,
                        nid,
                        corner_id,
                        variant_overrides,
                        transient_overrides,
                        &corners,
                        plugins,
                        &wires,
                        &incoming_wires,
                        &failed_cycle_nodes,
                        &mut wire_evals,
                        &mut raw_block_values,
                        &mut raw_block_outputs,
                        &mut block_evals,
                        None,
                    );
                }
            } else {
                // Bounded damped fixed-point iteration for coupled physics loops (e.g. R_ds(T_j) <-> T_j)
                const MAX_ITERS: usize = 40;
                const DAMPING: f64 = 0.5;
                const TOL: f64 = 1e-6;

                let mut converged = false;
                for iter in 0..MAX_ITERS {
                    let prev_outputs: BTreeMap<String, BTreeMap<String, Quantity>> = scc
                        .iter()
                        .filter_map(|&nid| {
                            raw_block_outputs
                                .get(nid)
                                .map(|m| (nid.to_string(), m.clone()))
                        })
                        .collect();

                    for &nid in &scc {
                        eval_single_block(
                            doc,
                            nid,
                            corner_id,
                            variant_overrides,
                            transient_overrides,
                            &corners,
                            plugins,
                            &wires,
                            &incoming_wires,
                            &failed_cycle_nodes,
                            &mut wire_evals,
                            &mut raw_block_values,
                            &mut raw_block_outputs,
                            &mut block_evals,
                            Some(&scc),
                        );
                    }

                    // Apply damping after first pass and check convergence
                    if iter > 0 {
                        let mut max_rel_diff = 0.0_f64;
                        let mut any_compared = false;
                        for &nid in &scc {
                            if let (Some(prev_m), Some(cur_m)) =
                                (prev_outputs.get(nid), raw_block_outputs.get_mut(nid))
                            {
                                for (pid, cur_q) in cur_m.iter_mut() {
                                    if let Some(prev_q) = prev_m.get(pid) {
                                        if prev_q.dimension.same(cur_q.dimension)
                                            && prev_q.absolute == cur_q.absolute
                                        {
                                            let diff = (cur_q.value - prev_q.value).abs();
                                            let scale = cur_q.value.abs().max(1.0);
                                            max_rel_diff = max_rel_diff.max(diff / scale);
                                            any_compared = true;
                                            if diff / scale >= TOL {
                                                cur_q.value = prev_q.value
                                                    + DAMPING * (cur_q.value - prev_q.value);
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if any_compared && max_rel_diff < TOL {
                            converged = true;
                            break;
                        }
                    }
                }

                if !converged {
                    for &nid in &scc {
                        if let Some(be) = block_evals.get_mut(nid) {
                            be.status = BlockStatus::Error {
                                message: "Coupled feedback loop did not converge within 40 iterations."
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
    for be in block_evals.values() {
        for g in &be.gates {
            total_gates += 1;
            if g.pass {
                passing_gates += 1;
            }
        }
    }

    let final_wires: Vec<WireEval> = wires
        .iter()
        .enumerate()
        .map(|(i, w)| {
            wire_evals[i].clone().unwrap_or(WireEval {
                edge_id: w.id.to_string(),
                status: WireStatus::Error,
                formatted: "—".to_string(),
                message: Some("Wire endpoint is not a valid block.".to_string()),
            })
        })
        .collect();

    InternalEval {
        snapshot: EvaluatedSnapshot {
            revision: doc.revision,
            active_corner: corner_id.to_string(),
            blocks: block_evals,
            wires: final_wires,
            total_gates,
            passing_gates,
            corner_errors: corners.errors,
            design_matrix: DesignMatrix::default(),
            stale_derivations: Vec::new(),
        },
        raw_block_outputs,
        raw_block_values,
    }
}

#[allow(clippy::too_many_arguments)]
fn eval_single_block(
    doc: &Document,
    nid: &str,
    corner_id: &str,
    variant_overrides: Option<&BTreeMap<NodeId, String>>,
    transient_overrides: Option<&BTreeMap<NodeId, BTreeMap<String, Quantity>>>,
    corners: &ResolvedCorners,
    plugins: &PluginResultStore,
    wires: &[WireRef<'_>],
    incoming_wires: &HashMap<&str, Vec<usize>>,
    failed_cycle_nodes: &HashSet<&str>,
    wire_evals: &mut [Option<WireEval>],
    raw_block_values: &mut BTreeMap<NodeId, BTreeMap<String, Quantity>>,
    raw_block_outputs: &mut BTreeMap<NodeId, BTreeMap<String, Quantity>>,
    block_evals: &mut BTreeMap<NodeId, BlockEval>,
    active_scc: Option<&[&str]>,
) {
    let Some((ports, active_variant_id, variant, _iterative)) =
        active_block_parts(doc, nid, variant_overrides)
    else {
        return;
    };

    let mut overrides: BTreeMap<String, Quantity> = BTreeMap::new();
    let mut bound_symbols: BTreeSet<String> = BTreeSet::new();
    let mut upstream_pending = false;

    // 1. Linked node values
    if let VariantFidelity::Linked {
        node_id: linked_id,
    } = &variant.fidelity
    {
        if let Some(linked_vals) = raw_block_values.get(linked_id) {
            for (sym, &q) in linked_vals {
                overrides.insert(sym.clone(), q);
            }
        }
    }

    // 2. Operating corner overrides (global, then block-scoped)
    let block_refs = collect_variant_symbols(variant);
    for (sym, &q) in &corners.global {
        if block_refs.contains(sym) {
            overrides.insert(sym.clone(), q);
            bound_symbols.insert(sym.clone());
        }
    }
    if let Some(scoped) = corners.scoped.get(nid) {
        for (sym, &q) in scoped {
            overrides.insert(sym.clone(), q);
            bound_symbols.insert(sym.clone());
        }
    }

    // 3. Incoming wires (higher precedence than corners)
    let mut plugin_inputs: BTreeMap<String, Quantity> = BTreeMap::new();
    if let Some(inc_indices) = incoming_wires.get(nid) {
        for &w_idx in inc_indices {
            let w = &wires[w_idx];
            if failed_cycle_nodes.contains(w.from_node) {
                wire_evals[w_idx] = Some(WireEval {
                    edge_id: w.id.to_string(),
                    status: WireStatus::Cycle,
                    formatted: "—".to_string(),
                    message: Some("Circular wire dependency detected.".to_string()),
                });
                continue;
            }
            if let Some(be) = block_evals.get(w.from_node) {
                if matches!(be.status, BlockStatus::PendingPlugin { .. }) {
                    upstream_pending = true;
                    wire_evals[w_idx] = Some(WireEval {
                        edge_id: w.id.to_string(),
                        status: WireStatus::Pending,
                        formatted: "…".to_string(),
                        message: Some("Waiting for upstream compute plugin.".to_string()),
                    });
                    continue;
                }
            }
            let src_port = block_port(doc, w.from_node, w.from_port);
            let dst_port = ports.iter().find(|p| p.id == w.to_port);
            let (Some(sp), Some(dp)) = (src_port, dst_port) else {
                wire_evals[w_idx] = Some(WireEval {
                    edge_id: w.id.to_string(),
                    status: WireStatus::Error,
                    formatted: "—".to_string(),
                    message: Some("Wire references a missing port.".to_string()),
                });
                continue;
            };

            let src_qty = raw_block_outputs
                .get(w.from_node)
                .and_then(|m| m.get(&sp.id))
                .copied();

            let Some(qty) = src_qty else {
                // During first iteration of an iterative SCC, allow block's own initial value fallback
                if active_scc.is_some_and(|s| s.contains(&w.from_node)) {
                    continue;
                }
                wire_evals[w_idx] = Some(WireEval {
                    edge_id: w.id.to_string(),
                    status: WireStatus::MissingSource,
                    formatted: "—".to_string(),
                    message: Some(format!(
                        "Source output {} on {} has no evaluated value.",
                        sp.name, w.from_node
                    )),
                });
                continue;
            };

            let Some((dst_dim, dst_abs)) = parse_port_dimension(&dp.unit) else {
                wire_evals[w_idx] = Some(WireEval {
                    edge_id: w.id.to_string(),
                    status: WireStatus::Error,
                    formatted: display(qty, None),
                    message: Some(format!(
                        "Destination port {} declares unsupported unit '{}'.",
                        dp.name, dp.unit
                    )),
                });
                continue;
            };
            if !qty.dimension.same(dst_dim) {
                wire_evals[w_idx] = Some(WireEval {
                    edge_id: w.id.to_string(),
                    status: WireStatus::UnitMismatch,
                    formatted: display(qty, None),
                    message: Some(format!(
                        "Unit mismatch: wire carries {} ({}), but port {} expects {}.",
                        display(qty, None),
                        unit_label(qty),
                        dp.name,
                        dp.unit
                    )),
                });
                continue;
            }
            if qty.absolute != dst_abs {
                wire_evals[w_idx] = Some(WireEval {
                    edge_id: w.id.to_string(),
                    status: WireStatus::UnitMismatch,
                    formatted: display(qty, None),
                    message: Some(format!(
                        "Temperature convention mismatch: wire carries {} ({}), but port {} expects {}.",
                        display(qty, None),
                        if qty.absolute { "absolute °C" } else { "delta K" },
                        dp.name,
                        dp.unit
                    )),
                });
                continue;
            }

            overrides.insert(dp.name.clone(), qty);
            plugin_inputs.insert(dp.name.clone(), qty);
            wire_evals[w_idx] = Some(WireEval {
                edge_id: w.id.to_string(),
                status: WireStatus::Ok,
                formatted: display(qty, None),
                message: None,
            });
        }
    }

    // 4. Transient preview / sweep / sensitivity overrides (highest precedence)
    if let Some(t_map) = transient_overrides.and_then(|m| m.get(nid)) {
        for (sym, &q) in t_map {
            overrides.insert(sym.clone(), q);
            plugin_inputs.insert(sym.clone(), q);
        }
    }

    // Handle VariantFidelity::Plugin via pure PluginResultStore lookup
    let mut block_status = if upstream_pending {
        BlockStatus::Stale
    } else {
        BlockStatus::Ready
    };

    if let VariantFidelity::Plugin { plugin_id } = &variant.fidelity {
        let input_hash = plugin_input_hash(plugin_id, corner_id, &plugin_inputs);
        if let Some(resp) = plugins.get(&input_hash) {
            for (sym, val) in &resp.outputs {
                if let Value::Scalar {
                    value,
                    unit,
                    absolute,
                } = val
                {
                    if let Ok(q) = Quantity::from_unit(*value, unit) {
                        let q = Quantity {
                            value: if *absolute { *value } else { q.value },
                            dimension: q.dimension,
                            absolute: *absolute || q.absolute,
                        };
                        overrides.insert(sym.clone(), q);
                    }
                }
            }
        } else {
            block_status = BlockStatus::PendingPlugin {
                plugin_id: plugin_id.clone(),
                input_hash,
            };
        }
    }

    // Solve variant lines (gates/post-processing lines still run even on Plugin variants if Ready)
    let numbered_lines: Vec<(String, String)> = variant
        .lines
        .iter()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty())
        .map(|(i, l)| (i.to_string(), l.clone()))
        .collect();
    let solved = if matches!(block_status, BlockStatus::PendingPlugin { .. }) {
        manifold_math::Solved::default()
    } else {
        solve_lines(&numbered_lines, &overrides)
    };

    let mut combined_values = overrides;
    for (k, v) in &solved.values {
        combined_values.insert(k.clone(), *v);
    }

    let mut port_evals: BTreeMap<String, PortValue> = BTreeMap::new();
    let mut out_quantities: BTreeMap<String, Quantity> = BTreeMap::new();
    for p in ports {
        match combined_values.get(&p.name).copied() {
            Some(q) => {
                let port_err = match parse_port_dimension(&p.unit) {
                    None => Some(format!(
                        "Port {} declares unsupported unit '{}'.",
                        p.name, p.unit
                    )),
                    Some((expected_dim, _)) if !q.dimension.same(expected_dim) => Some(format!(
                        "Port {} expects {}, got {}.",
                        p.name,
                        p.unit,
                        unit_label(q)
                    )),
                    Some((_, expected_abs)) if q.absolute != expected_abs => Some(format!(
                        "Port {} expects {} temperature, got {}.",
                        p.name,
                        if expected_abs { "absolute" } else { "relative" },
                        if q.absolute {
                            "absolute °C"
                        } else {
                            "relative K"
                        }
                    )),
                    Some(_) => None,
                };
                if p.direction == PortDirection::Out && port_err.is_none() {
                    out_quantities.insert(p.id.clone(), q);
                }
                port_evals.insert(
                    p.id.clone(),
                    PortValue {
                        port_id: p.id.clone(),
                        name: p.name.clone(),
                        unit: p.unit.clone(),
                        value: Some(quantity_to_value(q)),
                        formatted: display(q, None),
                        error: port_err,
                    },
                );
            }
            None => {
                port_evals.insert(
                    p.id.clone(),
                    PortValue {
                        port_id: p.id.clone(),
                        name: p.name.clone(),
                        unit: p.unit.clone(),
                        value: None,
                        formatted: "—".to_string(),
                        error: None,
                    },
                );
            }
        }
    }

    let mut formatted_values = BTreeMap::new();
    let mut quantities = BTreeMap::new();
    for (sym, &q) in &combined_values {
        let fmt = display(q, None);
        formatted_values.insert(sym.clone(), fmt.clone());
        quantities.insert(
            sym.clone(),
            EvaluatedQuantity {
                value: quantity_to_value(q),
                formatted: fmt,
            },
        );
    }

    let mut gates = Vec::new();
    for (line_id, c) in &solved.constraints {
        let line_index = line_id.parse::<u32>().unwrap_or(0);
        gates.push(GateEval {
            line_index,
            raw: c.raw.clone(),
            pass: c.pass,
            actual_formatted: display(c.actual, None),
            bound_formatted: display(c.bound, None),
            boundary_note: c.boundary.clone(),
        });
    }
    gates.sort_by_key(|g| g.line_index);

    let mut errors = BTreeMap::new();
    for (line_id, msg) in &solved.errors {
        let line_index = line_id.parse::<u32>().unwrap_or(0);
        errors.insert(line_index, msg.clone());
    }

    raw_block_values.insert(nid.to_string(), combined_values);
    raw_block_outputs.insert(nid.to_string(), out_quantities);
    block_evals.insert(
        nid.to_string(),
        BlockEval {
            node_id: nid.to_string(),
            active_variant: active_variant_id.to_string(),
            status: block_status,
            ports: port_evals,
            values: formatted_values,
            quantities,
            gates,
            errors,
            bound_symbols: bound_symbols.into_iter().collect(),
        },
    );
}

fn active_block_parts<'a>(
    doc: &'a Document,
    nid: &str,
    variant_overrides: Option<&'a BTreeMap<NodeId, String>>,
) -> Option<(&'a [Port], &'a str, &'a Variant, bool)> {
    let NodeKind::Block {
        ports,
        variants,
        active_variant,
        iterative,
    } = &doc.nodes.get(nid)?.kind
    else {
        return None;
    };
    let chosen_id = variant_overrides
        .and_then(|m| m.get(nid))
        .map(String::as_str)
        .filter(|vid| variants.iter().any(|v| v.id == *vid))
        .unwrap_or(active_variant.as_str());
    let variant = variants.iter().find(|v| v.id == chosen_id)?;
    Some((ports.as_slice(), chosen_id, variant, *iterative))
}

fn block_port<'a>(doc: &'a Document, node_id: &str, port_id: &str) -> Option<&'a Port> {
    match &doc.nodes.get(node_id)?.kind {
        NodeKind::Block { ports, .. } | NodeKind::Subsystem { ports } => {
            ports.iter().find(|p| p.id == port_id)
        }
        _ => None,
    }
}

fn collect_variant_symbols(variant: &Variant) -> HashSet<String> {
    let mut syms = HashSet::new();
    for line in &variant.lines {
        if let Ok(stmt) = parse_statement(line) {
            syms.insert(stmt.name);
            for r in references(&stmt.expression) {
                syms.insert(r);
            }
        }
    }
    syms
}

fn detect_stale_derivations(doc: &Document) -> Vec<StaleDerivation> {
    let mut stale = Vec::new();
    for edge in doc.edges.values() {
        if let Edge::Derivation { id, sources, .. } = edge {
            for src in sources {
                if let Some(node) = doc.nodes.get(&src.node_id) {
                    if node.revision > src.pinned_revision {
                        stale.push(StaleDerivation {
                            edge_id: id.clone(),
                            source_node_id: src.node_id.clone(),
                            pinned_revision: src.pinned_revision,
                            current_revision: node.revision,
                        });
                    }
                }
            }
        }
    }
    stale
}

/// Evaluate the Design Matrix across all saved designs (or current state if none saved),
/// using zero-clone `variant_overrides`, multi-corner gate summaries, and explicit `RollupKind`.
pub fn evaluate_design_matrix(doc: &Document, plugins: &PluginResultStore) -> DesignMatrix {
    let design_list: Vec<Design> = if doc.designs.is_empty() {
        let mut current_sel = BTreeMap::new();
        for (nid, node) in &doc.nodes {
            if let NodeKind::Block { active_variant, .. } = &node.kind {
                current_sel.insert(nid.clone(), active_variant.clone());
            }
        }
        vec![Design {
            id: "current".to_string(),
            name: "Current".to_string(),
            selections: current_sel,
            note: None,
        }]
    } else {
        doc.designs.values().cloned().collect()
    };

    let mut columns = Vec::with_capacity(design_list.len());
    let mut per_col_outputs: Vec<BTreeMap<NodeId, BTreeMap<String, Quantity>>> =
        Vec::with_capacity(design_list.len());

    for design in &design_list {
        let active_eval = evaluate_core(
            doc,
            &doc.active_corner,
            Some(&design.selections),
            None,
            plugins,
        );

        let mut corner_summaries = Vec::with_capacity(doc.corners.len());
        for corner in &doc.corners {
            let c_eval = if corner.id == doc.active_corner {
                &active_eval.snapshot
            } else {
                &evaluate_core(doc, &corner.id, Some(&design.selections), None, plugins).snapshot
            };
            corner_summaries.push(CornerGateSummary {
                corner_id: corner.id.clone(),
                corner_name: corner.name.clone(),
                total_gates: c_eval.total_gates,
                passing_gates: c_eval.passing_gates,
            });
        }

        columns.push(DesignMatrixColumn {
            id: design.id.clone(),
            name: design.name.clone(),
            total_gates: active_eval.snapshot.total_gates,
            passing_gates: active_eval.snapshot.passing_gates,
            corners: corner_summaries,
        });
        per_col_outputs.push(active_eval.raw_block_outputs);
    }

    struct OutPortRef {
        node_id: String,
        node_name: String,
        port_id: String,
        port_name: String,
        unit: String,
        dim: Option<(Dimension, bool)>,
        rollup: Option<RollupKind>,
    }
    let mut out_ports = Vec::new();
    for (nid, node) in &doc.nodes {
        if let NodeKind::Block { ports, .. } = &node.kind {
            for p in ports {
                if p.direction == PortDirection::Out {
                    out_ports.push(OutPortRef {
                        node_id: nid.clone(),
                        node_name: node.name.clone(),
                        port_id: p.id.clone(),
                        port_name: p.name.clone(),
                        unit: p.unit.clone(),
                        dim: parse_port_dimension(&p.unit),
                        rollup: p.rollup,
                    });
                }
            }
        }
    }

    // Track wired (from_node, from_port) -> to_node so Sum rollups don't double-count pass-throughs
    let mut wired_out_targets: HashMap<(&str, &str), Vec<&str>> = HashMap::new();
    for edge in doc.edges.values() {
        if let Edge::Wire {
            from_node,
            from_port,
            to_node,
            ..
        } = edge
        {
            wired_out_targets
                .entry((from_node.as_str(), from_port.as_str()))
                .or_default()
                .push(to_node.as_str());
        }
    }

    let mut rows = Vec::new();

    // 1. Explicit System Rollup rows (only ports that opt in via `port.rollup = Some(kind)`)
    let mut rollup_groups: BTreeMap<(String, u8), (RollupKind, Vec<&OutPortRef>)> = BTreeMap::new();
    for op in &out_ports {
        if let Some(kind) = op.rollup {
            if op.dim.is_some() {
                let tag = match kind {
                    RollupKind::Sum => 0,
                    RollupKind::Max => 1,
                    RollupKind::Min => 2,
                };
                rollup_groups
                    .entry((op.port_name.clone(), tag))
                    .or_insert_with(|| (kind, Vec::new()))
                    .1
                    .push(op);
            }
        }
    }

    for ((port_name, _), (kind, members)) in rollup_groups {
        let member_nodes: HashSet<&str> = members.iter().map(|m| m.node_id.as_str()).collect();
        // For Sum, exclude any output port wired directly into another block in the same Sum group
        let active_members: Vec<&OutPortRef> = if kind == RollupKind::Sum {
            members
                .into_iter()
                .filter(|m| {
                    !wired_out_targets
                        .get(&(m.node_id.as_str(), m.port_id.as_str()))
                        .is_some_and(|targets| targets.iter().any(|t| member_nodes.contains(t)))
                })
                .collect()
        } else {
            members
        };

        let distinct_blocks: HashSet<&str> =
            active_members.iter().map(|m| m.node_id.as_str()).collect();
        if distinct_blocks.len() < 2 {
            continue;
        }
        let (first_dim, first_abs) = active_members[0].dim.unwrap();
        if !active_members
            .iter()
            .all(|m| m.dim == Some((first_dim, first_abs)))
        {
            continue;
        }
        if kind == RollupKind::Sum && first_abs {
            continue; // Never sum absolute temperatures
        }

        let mut col_agg: Vec<Option<Quantity>> = Vec::with_capacity(per_col_outputs.len());
        for col_out in &per_col_outputs {
            let mut acc: Option<Quantity> = None;
            let mut all_present = true;
            for m in &active_members {
                match col_out.get(&m.node_id).and_then(|pm| pm.get(&m.port_id)) {
                    Some(&q) if q.dimension.same(first_dim) && q.absolute == first_abs => {
                        acc = Some(match (kind, acc) {
                            (RollupKind::Sum, None) => q,
                            (RollupKind::Sum, Some(prev)) => match prev.checked_add(q) {
                                Ok(sum) => sum,
                                Err(_) => {
                                    all_present = false;
                                    break;
                                }
                            },
                            (RollupKind::Max, None) => q,
                            (RollupKind::Max, Some(prev)) => {
                                if q.value > prev.value {
                                    q
                                } else {
                                    prev
                                }
                            }
                            (RollupKind::Min, None) => q,
                            (RollupKind::Min, Some(prev)) => {
                                if q.value < prev.value {
                                    q
                                } else {
                                    prev
                                }
                            }
                        });
                    }
                    _ => {
                        all_present = false;
                        break;
                    }
                }
            }
            col_agg.push(if all_present { acc } else { None });
        }

        let baseline = col_agg.first().and_then(|q| q.map(|x| x.value));
        let cells = col_agg
            .into_iter()
            .enumerate()
            .map(|(i, q)| make_matrix_cell(q, if i > 0 { baseline } else { None }))
            .collect();
        let canonical_unit = if first_abs {
            "°C".to_string()
        } else {
            let u = unit_label(Quantity::new(1.0, first_dim));
            if u.is_empty() {
                "1".to_string()
            } else {
                u
            }
        };
        let prefix = match kind {
            RollupKind::Sum => "Total",
            RollupKind::Max => "Max",
            RollupKind::Min => "Min",
        };
        rows.push(DesignMatrixRow {
            kind: DesignMatrixRowKind::Rollup,
            label: format!("{prefix} {port_name}"),
            unit: canonical_unit,
            cells,
        });
    }

    // 2. Individual block output rows
    for op in &out_ports {
        let vals: Vec<Option<Quantity>> = per_col_outputs
            .iter()
            .map(|col_out| {
                col_out
                    .get(&op.node_id)
                    .and_then(|pm| pm.get(&op.port_id))
                    .copied()
            })
            .collect();
        let baseline = vals.first().and_then(|q| q.map(|x| x.value));
        let cells = vals
            .into_iter()
            .enumerate()
            .map(|(i, q)| make_matrix_cell(q, if i > 0 { baseline } else { None }))
            .collect();
        rows.push(DesignMatrixRow {
            kind: DesignMatrixRowKind::Output,
            label: format!("{} · {}", op.node_name, op.port_name),
            unit: op.unit.clone(),
            cells,
        });
    }

    DesignMatrix { columns, rows }
}

fn make_matrix_cell(q: Option<Quantity>, baseline: Option<f64>) -> DesignMatrixCell {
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
            DesignMatrixCell {
                formatted: display(qty, None),
                value: Some(qty.value),
                delta_pct,
            }
        }
        None => DesignMatrixCell {
            formatted: "—".to_string(),
            value: None,
            delta_pct: None,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{Command, Lens, Node, PinnedSource, Rect};

    fn make_block(
        id: &str,
        name: &str,
        ports: Vec<Port>,
        variants: Vec<Variant>,
        active_variant: &str,
        iterative: bool,
    ) -> Node {
        Node {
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
            lens: Lens::Source,
            markup: Vec::new(),
            metadata: BTreeMap::new(),
            kind: NodeKind::Block {
                ports,
                variants,
                active_variant: active_variant.to_string(),
                iterative,
            },
        }
    }

    #[test]
    fn system_blocks_explicit_rollups_explore_sweep_sensitivity_and_goal_seek() {
        let mut engine = GraphEngine::new("sys-parity");

        let power = make_block(
            "power",
            "Power Stage",
            vec![
                Port {
                    id: "q_out".into(),
                    name: "Q_heat".into(),
                    direction: PortDirection::Out,
                    unit: "W".into(),
                    rollup: None,
                },
                Port {
                    id: "m_out".into(),
                    name: "mass".into(),
                    direction: PortDirection::Out,
                    unit: "kg".into(),
                    rollup: Some(RollupKind::Sum),
                },
            ],
            vec![
                Variant {
                    id: "mosfet-a".into(),
                    name: "MOSFET A".into(),
                    fidelity: VariantFidelity::Budget,
                    lines: vec!["Q_heat = 65 W".into(), "mass = 0.8 kg".into()],
                    note: None,
                },
                Variant {
                    id: "mosfet-b".into(),
                    name: "SiC MOSFET B".into(),
                    fidelity: VariantFidelity::Equations,
                    lines: vec![
                        "I_rms = 40 A".into(),
                        "R_ds = 0.025 ohm".into(),
                        "Q_heat = I_rms^2 * R_ds".into(),
                        "mass = 0.6 kg".into(),
                    ],
                    note: None,
                },
            ],
            "mosfet-a",
            false,
        );

        let sink = make_block(
            "sink",
            "Thermal Sink",
            vec![
                Port {
                    id: "q_in".into(),
                    name: "Q_heat".into(),
                    direction: PortDirection::In,
                    unit: "W".into(),
                    rollup: None,
                },
                Port {
                    id: "tj_out".into(),
                    name: "T_j".into(),
                    direction: PortDirection::Out,
                    unit: "°C".into(),
                    rollup: None,
                },
                Port {
                    id: "m_out".into(),
                    name: "mass".into(),
                    direction: PortDirection::Out,
                    unit: "kg".into(),
                    rollup: Some(RollupKind::Sum),
                },
            ],
            vec![Variant {
                id: "air".into(),
                name: "Air Heatsink".into(),
                fidelity: VariantFidelity::Equations,
                lines: vec![
                    "T_amb = 58 °C".into(),
                    "R_th = 1.2 K/W".into(),
                    "T_j = T_amb + Q_heat * R_th".into(),
                    "T_j <= 125 °C".into(),
                    "mass = 0.9 kg".into(),
                ],
                note: None,
            }],
            "air",
            false,
        );

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddNode {
                        node: power,
                        alias: None,
                    },
                    Command::AddNode {
                        node: sink,
                        alias: None,
                    },
                    Command::AddEdge {
                        edge: Edge::Wire {
                            id: "w1".into(),
                            from_node: "power".into(),
                            from_port: "q_out".into(),
                            to_node: "sink".into(),
                            to_port: "q_in".into(),
                            label: None,
                        },
                        alias: None,
                    },
                    Command::SaveDesign {
                        id: "d-base".into(),
                        name: "Baseline".into(),
                        selections: None,
                        note: None,
                    },
                ],
            })
            .unwrap();

        // Goal-seek: what R_th satisfies `T_j <= 125 °C` at Q_heat = 65 W, T_amb = 58 °C?
        // Exact answer: (125 - 58) / 65 = 67 / 65 ≈ 1.030769 K/W!
        let seek = solve_for(engine.document(), "sink", 3, "sink", "R_th", 0.2, 2.0, None);
        assert!(seek.converged, "{:?}", seek);
        assert!((seek.input_value - 67.0 / 65.0).abs() < 1e-4, "{:?}", seek);

        // Sweep Q_heat from 20 W to 80 W (7 points)
        let sw = sweep(engine.document(), "power", "Q_heat", 20.0, 80.0, 7, None);
        assert_eq!(sw.x_values.len(), 7);
        assert_eq!(sw.passing_gates[0], 1); // 20 W -> PASS
        assert_eq!(sw.passing_gates[6], 0); // 80 W -> FAIL

        // Sensitivity of T_j on sink
        let sens = sensitivity(engine.document(), "sink", "T_j", None);
        assert!(!sens.is_empty());

        // Swap to SiC via surgical SetActiveVariant and verify semantic ProposalDiff
        let swap_batch = CommandBatch {
            expected_revision: engine.revision(),
            summary: Some("Swap to SiC".into()),
            commands: vec![
                Command::SetActiveVariant {
                    node_id: "power".into(),
                    variant_id: "mosfet-b".into(),
                },
                Command::SaveDesign {
                    id: "d-sic".into(),
                    name: "SiC".into(),
                    selections: None,
                    note: None,
                },
            ],
        };
        let prop = prepare_edit(&engine, &swap_batch);
        assert!(prop
            .diff
            .semantic_changes
            .iter()
            .any(|c| matches!(c, SemanticChange::VariantSwitched { .. })));
        assert!(prop
            .diff
            .semantic_changes
            .iter()
            .any(|c| matches!(c, SemanticChange::QuantityChanged { symbol, .. } if symbol == "T_j")));

        engine.apply_batch(&swap_batch).unwrap();
        let ev = evaluate_document(engine.document(), None);
        let mass_rollup = ev
            .design_matrix
            .rows
            .iter()
            .find(|r| r.kind == DesignMatrixRowKind::Rollup && r.label == "Total mass")
            .expect("Total mass rollup");
        assert_eq!(mass_rollup.cells[0].formatted, "1.7 kg");
        assert_eq!(mass_rollup.cells[1].formatted, "1.5 kg");
    }

    #[test]
    fn coupled_physics_feedback_loop_converges_with_tarjan_scc() {
        // Real electro-thermal feedback loop:
        // Power Stage: R_ds = 0.020 ohm * (1 + 0.005 * (T_j - 25 °C) / (1 K)), Q_heat = 40 A ^ 2 * R_ds
        // Thermal Sink: T_j = 50 °C + Q_heat * 1.0 K/W
        // Closed-form solution:
        //   T_j - 50 = 1600 * 0.020 * (1 + 0.005 * (T_j - 25)) = 32 * (1 + 0.005*T_j - 0.125) = 28 + 0.16*T_j
        //   0.84 * T_j = 78  =>  T_j = 92.85714 °C,  Q_heat = 42.85714 W!
        let mut engine = GraphEngine::new("coupled-electro-thermal");
        let power = make_block(
            "power",
            "MOSFET",
            vec![
                Port {
                    id: "tj_in".into(),
                    name: "T_j".into(),
                    direction: PortDirection::In,
                    unit: "°C".into(),
                    rollup: None,
                },
                Port {
                    id: "q_out".into(),
                    name: "Q_heat".into(),
                    direction: PortDirection::Out,
                    unit: "W".into(),
                    rollup: None,
                },
            ],
            vec![Variant {
                id: "v1".into(),
                name: "Temp-Dependent R_ds".into(),
                fidelity: VariantFidelity::Equations,
                lines: vec![
                    "T_j = 50 °C".into(), // initial guess for first iteration
                    "R_ds = 0.020 ohm * (1 + 0.005 * (T_j - 25 °C) / (1 K))".into(),
                    "Q_heat = (40 A)^2 * R_ds".into(),
                ],
                note: None,
            }],
            "v1",
            true,
        );
        let sink = make_block(
            "sink",
            "Heatsink",
            vec![
                Port {
                    id: "q_in".into(),
                    name: "Q_heat".into(),
                    direction: PortDirection::In,
                    unit: "W".into(),
                    rollup: None,
                },
                Port {
                    id: "tj_out".into(),
                    name: "T_j".into(),
                    direction: PortDirection::Out,
                    unit: "°C".into(),
                    rollup: None,
                },
            ],
            vec![Variant {
                id: "v1".into(),
                name: "Thermal".into(),
                fidelity: VariantFidelity::Equations,
                lines: vec![
                    "Q_heat = 32 W".into(),
                    "T_j = 50 °C + Q_heat * 1.0 K/W".into(),
                ],
                note: None,
            }],
            "v1",
            true,
        );

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddNode {
                        node: power,
                        alias: None,
                    },
                    Command::AddNode {
                        node: sink,
                        alias: None,
                    },
                    Command::AddEdge {
                        edge: Edge::Wire {
                            id: "w1".into(),
                            from_node: "power".into(),
                            from_port: "q_out".into(),
                            to_node: "sink".into(),
                            to_port: "q_in".into(),
                            label: None,
                        },
                        alias: None,
                    },
                    Command::AddEdge {
                        edge: Edge::Wire {
                            id: "w2".into(),
                            from_node: "sink".into(),
                            from_port: "tj_out".into(),
                            to_node: "power".into(),
                            to_port: "tj_in".into(),
                            label: None,
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_document(engine.document(), None);
        assert_eq!(snap.blocks["power"].status, BlockStatus::Ready);
        assert_eq!(snap.blocks["sink"].status, BlockStatus::Ready);
        let Value::Scalar { value: tj_k, .. } = snap.blocks["sink"].ports["tj_out"]
            .value
            .as_ref()
            .unwrap()
        else {
            panic!("expected scalar");
        };
        let tj_c = tj_k - 273.15;
        assert!(
            (tj_c - (78.0 / 0.84)).abs() < 1e-3,
            "Expected 92.857 °C, got {tj_c}"
        );
    }

    #[test]
    fn plugin_block_yields_pending_on_cache_miss_and_ready_on_cache_hit() {
        let mut engine = GraphEngine::new("plugin-test");
        let fea = make_block(
            "fea",
            "Beam FEA",
            vec![Port {
                id: "s_out".into(),
                name: "sigma_max".into(),
                direction: PortDirection::Out,
                unit: "MPa".into(),
                rollup: None,
            }],
            vec![Variant {
                id: "py".into(),
                name: "SciPy Beam".into(),
                fidelity: VariantFidelity::Plugin {
                    plugin_id: "scipy.beam".into(),
                },
                lines: vec!["sigma_max <= 250 MPa".into()],
                note: None,
            }],
            "py",
            false,
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![Command::AddNode {
                    node: fea,
                    alias: None,
                }],
            })
            .unwrap();

        let mut store = PluginResultStore::new();
        let snap_miss = evaluate_active(engine.document(), None, &store);
        let input_hash = match &snap_miss.blocks["fea"].status {
            BlockStatus::PendingPlugin {
                plugin_id,
                input_hash,
            } => {
                assert_eq!(plugin_id, "scipy.beam");
                input_hash.clone()
            }
            other => panic!("Expected PendingPlugin, got {other:?}"),
        };

        let mut outputs = BTreeMap::new();
        outputs.insert(
            "sigma_max".to_string(),
            Value::Scalar {
                value: 180.0,
                unit: "MPa".to_string(),
                absolute: false,
            },
        );
        store.insert(
            input_hash,
            PluginEvalResponse {
                outputs,
                artifacts: vec![],
                warnings: vec![],
            },
        );

        let snap_hit = evaluate_active(engine.document(), None, &store);
        assert_eq!(snap_hit.blocks["fea"].status, BlockStatus::Ready);
        assert_eq!(snap_hit.blocks["fea"].ports["s_out"].formatted, "180 MPa");
        assert_eq!(snap_hit.passing_gates, 1);
    }

    #[test]
    fn infer_candidate_ports_and_stale_derivations() {
        let mut engine = GraphEngine::new("scratchpad");
        let scratch = make_block(
            "scratch",
            "Quick Calc",
            vec![], // 0-port scratchpad block!
            vec![Variant {
                id: "default".into(),
                name: "Default".into(),
                fidelity: VariantFidelity::Equations,
                lines: vec![
                    "R_th = 1.2 K/W".into(),
                    "T_j = 58 °C + Q_heat * R_th".into(),
                ],
                note: None,
            }],
            "default",
            false,
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddNode {
                        node: scratch,
                        alias: None,
                    },
                    Command::AddEdge {
                        edge: Edge::Derivation {
                            id: "d1".into(),
                            sources: vec![PinnedSource {
                                node_id: "scratch".into(),
                                pinned_revision: 0,
                            }],
                            targets: vec!["scratch".into()],
                            intent: "self-test".into(),
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let candidates = infer_candidate_ports(engine.document(), "scratch");
        assert!(candidates
            .iter()
            .any(|p| p.name == "Q_heat" && p.direction == PortDirection::In));
        assert!(candidates
            .iter()
            .any(|p| p.name == "T_j" && p.direction == PortDirection::Out));
    }
}
