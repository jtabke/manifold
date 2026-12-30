//! Reactive topological evaluator for Manifold v2: wire propagation, dimensional checks,
//! operating corner inheritance, automatic Σ system rollups, Design Matrix, and Proposals.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use manifold_graph::GraphEngine;
use manifold_math::{parse_statement, references, solve_lines};
use manifold_protocol::{
    BlockEval, CommandBatch, Corner, CornerGateSummary, Design, DesignMatrix, DesignMatrixCell,
    DesignMatrixColumn, DesignMatrixRow, DesignMatrixRowKind, Document, Edge, EvaluatedQuantity,
    EvaluatedSnapshot, GateDelta, GateEval, IssueSeverity, NodeId, NodeKind, Port, PortDirection,
    PortValue, Proposal, ProposalDiff, StaleDerivation, ValidationIssue, Variant, VariantFidelity,
    WireEval, WireStatus,
};
use manifold_units::{
    display, parse_unit_expression, reading_unit, unit_label, Dimension, Quantity,
};
use sha2::{Digest, Sha256};

/// Internal per-block evaluation result keeping raw `Quantity` values for downstream wires & rollups.
struct InternalEval {
    snapshot: EvaluatedSnapshot,
    raw_block_outputs: BTreeMap<NodeId, BTreeMap<String, Quantity>>,
}

/// Evaluate a Manifold v2 document at the active corner (or an explicit `corner_id`),
/// including the full multi-corner Design Matrix and stale derivation checks.
pub fn evaluate_document(doc: &Document, corner_id: Option<&str>) -> EvaluatedSnapshot {
    let active_corner = corner_id.unwrap_or(&doc.active_corner);
    let mut internal = evaluate_core(doc, active_corner);
    internal.snapshot.design_matrix = evaluate_design_matrix(doc);
    internal.snapshot.stale_derivations = detect_stale_derivations(doc);
    internal.snapshot
}

/// Stage a `CommandBatch` against `engine` without mutating it, returning a full `Proposal`
/// with structural diff, gate deltas, and validation issues.
pub fn prepare_edit(engine: &GraphEngine, batch: &CommandBatch) -> Proposal {
    let base_revision = engine.revision();
    let proposal_id = compute_proposal_id(base_revision, batch);

    let (candidate_doc, apply_res) = match engine.simulate_batch(batch) {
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

    let before = evaluate_core(engine.document(), &engine.document().active_corner).snapshot;
    let after = evaluate_core(&candidate_doc, &candidate_doc.active_corner).snapshot;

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

fn resolve_corner_overrides(
    corners: &[Corner],
    corner_id: &str,
) -> (BTreeMap<String, Quantity>, BTreeMap<String, String>) {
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

    let mut merged_exprs: BTreeMap<String, String> = BTreeMap::new();
    for c in chain {
        for (sym, expr) in &c.overrides {
            merged_exprs.insert(sym.clone(), expr.clone());
        }
    }
    if merged_exprs.is_empty() {
        return (BTreeMap::new(), BTreeMap::new());
    }

    let lines: Vec<(String, String)> = merged_exprs
        .into_iter()
        .map(|(sym, expr)| (sym.clone(), format!("{sym} = {expr}")))
        .collect();
    let solved = solve_lines(&lines, &BTreeMap::new());
    (solved.values, solved.errors)
}

fn parse_port_dimension(unit: &str) -> Option<(Dimension, bool)> {
    let trimmed = unit.trim();
    if trimmed == "°C" || trimmed == "degC" || trimmed == "°F" || trimmed == "degF" {
        return Some((Dimension::TEMPERATURE, true));
    }
    parse_unit_expression(trimmed)
        .ok()
        .map(|q| (q.dimension, false))
}

struct WireRef<'a> {
    id: &'a str,
    from_node: &'a str,
    from_port: &'a str,
    to_port: &'a str,
}

fn evaluate_core(doc: &Document, corner_id: &str) -> InternalEval {
    let (corner_values, corner_errors) = resolve_corner_overrides(&doc.corners, corner_id);

    // Collect block nodes
    let mut block_ids: BTreeSet<&str> = BTreeSet::new();
    for (id, node) in &doc.nodes {
        if matches!(node.kind, NodeKind::Block { .. }) {
            block_ids.insert(id.as_str());
        }
    }

    // Collect wires & adjacency (both Edge::Wire and VariantFidelity::Linked dependencies)
    let mut wires: Vec<WireRef<'_>> = Vec::new();
    let mut in_degree: BTreeMap<&str, usize> = block_ids.iter().map(|&id| (id, 0)).collect();
    let mut outgoing: HashMap<&str, Vec<&str>> = HashMap::new();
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
                *in_degree.entry(to_node.as_str()).or_insert(0) += 1;
                outgoing
                    .entry(from_node.as_str())
                    .or_default()
                    .push(to_node.as_str());
                incoming_wires
                    .entry(to_node.as_str())
                    .or_default()
                    .push(idx);
            }
        }
    }

    // Include VariantFidelity::Linked dependencies in topological sort so linked blocks evaluate first
    for &nid in &block_ids {
        if let NodeKind::Block {
            variants,
            active_variant,
            ..
        } = &doc.nodes[nid].kind
        {
            if let Some(v) = variants.iter().find(|v| v.id == *active_variant) {
                if let VariantFidelity::Linked { node_id: linked_id } = &v.fidelity {
                    if block_ids.contains(linked_id.as_str()) {
                        *in_degree.entry(nid).or_insert(0) += 1;
                        outgoing.entry(linked_id.as_str()).or_default().push(nid);
                    }
                }
            }
        }
    }

    // Kahn's topological sort (deterministic via BTreeSet)
    let mut ready: BTreeSet<&str> = in_degree
        .iter()
        .filter_map(|(&id, &deg)| if deg == 0 { Some(id) } else { None })
        .collect();
    let mut topo_order: Vec<&str> = Vec::with_capacity(block_ids.len());

    while let Some(nid) = ready.pop_first() {
        topo_order.push(nid);
        if let Some(neighbors) = outgoing.get(nid) {
            for &nbr in neighbors {
                if let Some(deg) = in_degree.get_mut(nbr) {
                    *deg = deg.saturating_sub(1);
                    if *deg == 0 {
                        ready.insert(nbr);
                    }
                }
            }
        }
    }

    let cycle_nodes: HashSet<&str> = block_ids
        .iter()
        .copied()
        .filter(|id| !topo_order.contains(id))
        .collect();

    // Also evaluate cycle nodes after topo_order so their local equations still report diagnostics
    let mut eval_order = topo_order;
    for &cid in &block_ids {
        if cycle_nodes.contains(cid) {
            eval_order.push(cid);
        }
    }

    let mut wire_evals: Vec<Option<WireEval>> = vec![None; wires.len()];
    let mut raw_block_values: HashMap<String, BTreeMap<String, Quantity>> = HashMap::new();
    let mut raw_block_outputs: BTreeMap<NodeId, BTreeMap<String, Quantity>> = BTreeMap::new();
    let mut block_evals: BTreeMap<NodeId, BlockEval> = BTreeMap::new();
    let mut total_gates: u32 = 0;
    let mut passing_gates: u32 = 0;

    for nid in eval_order {
        let node = &doc.nodes[nid];
        let NodeKind::Block {
            ports,
            variants,
            active_variant,
        } = &node.kind
        else {
            continue;
        };
        let Some(variant) = variants.iter().find(|v| v.id == *active_variant) else {
            continue;
        };

        let mut overrides: BTreeMap<String, Quantity> = BTreeMap::new();
        let mut bound_symbols: BTreeSet<String> = BTreeSet::new();

        // 1. Linked node values (lowest precedence)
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

        // 2. Operating corner overrides (bind symbols referenced or defined by this block)
        let block_refs = collect_variant_symbols(variant);
        for (sym, &q) in &corner_values {
            if block_refs.contains(sym) {
                overrides.insert(sym.clone(), q);
                bound_symbols.insert(sym.clone());
            }
        }

        // 3. Incoming wires (highest precedence)
        if let Some(inc_indices) = incoming_wires.get(nid) {
            for &w_idx in inc_indices {
                let w = &wires[w_idx];
                if cycle_nodes.contains(w.from_node) {
                    wire_evals[w_idx] = Some(WireEval {
                        edge_id: w.id.to_string(),
                        status: WireStatus::Cycle,
                        formatted: "—".to_string(),
                        message: Some("Circular wire dependency detected.".to_string()),
                    });
                    continue;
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

                // Check dimensional and affine-temperature compatibility against destination port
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
                wire_evals[w_idx] = Some(WireEval {
                    edge_id: w.id.to_string(),
                    status: WireStatus::Ok,
                    formatted: display(qty, None),
                    message: None,
                });
            }
        }

        // Solve active variant's lines
        let numbered_lines: Vec<(String, String)> = variant
            .lines
            .iter()
            .enumerate()
            .filter(|(_, l)| !l.trim().is_empty())
            .map(|(i, l)| (i.to_string(), l.clone()))
            .collect();
        let solved = solve_lines(&numbered_lines, &overrides);

        // Merge solved values with overrides for port lookup & downstream linked nodes
        let mut combined_values = overrides.clone();
        for (k, v) in &solved.values {
            combined_values.insert(k.clone(), *v);
        }

        // Evaluate ports
        let mut port_evals: BTreeMap<String, PortValue> = BTreeMap::new();
        let mut out_quantities: BTreeMap<String, Quantity> = BTreeMap::new();
        for p in ports {
            match combined_values.get(&p.name).copied() {
                Some(q) => {
                    let port_err = match parse_port_dimension(&p.unit) {
                        None => Some(format!("Port {} declares unsupported unit '{}'.", p.name, p.unit)),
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
                            if q.absolute { "absolute °C" } else { "relative K" }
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
                            value: Some(q.value),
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

        // Build formatted values & structured quantities
        let mut formatted_values = BTreeMap::new();
        let mut quantities = BTreeMap::new();
        for (sym, &q) in &combined_values {
            let fmt = display(q, None);
            formatted_values.insert(sym.clone(), fmt.clone());
            quantities.insert(
                sym.clone(),
                EvaluatedQuantity {
                    value: q.value,
                    unit: reading_unit(q),
                    formatted: fmt,
                    absolute: q.absolute,
                },
            );
        }

        // Build gates
        let mut gates = Vec::new();
        for (line_id, c) in &solved.constraints {
            let line_index = line_id.parse::<u32>().unwrap_or(0);
            total_gates += 1;
            if c.pass {
                passing_gates += 1;
            }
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
                active_variant: active_variant.clone(),
                ports: port_evals,
                values: formatted_values,
                quantities,
                gates,
                errors,
                bound_symbols: bound_symbols.into_iter().collect(),
            },
        );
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
            corner_errors,
            design_matrix: DesignMatrix::default(),
            stale_derivations: Vec::new(),
        },
        raw_block_outputs,
    }
}

fn block_port<'a>(doc: &'a Document, node_id: &str, port_id: &str) -> Option<&'a Port> {
    match &doc.nodes.get(node_id)?.kind {
        NodeKind::Block { ports, .. } => ports.iter().find(|p| p.id == port_id),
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

fn apply_design_clone(doc: &Document, design: &Design) -> Document {
    let mut cloned = doc.clone();
    for (nid, vid) in &design.selections {
        if let Some(node) = cloned.nodes.get_mut(nid) {
            if let NodeKind::Block {
                variants,
                active_variant,
                ..
            } = &mut node.kind
            {
                if variants.iter().any(|v| v.id == *vid) {
                    *active_variant = vid.clone();
                }
            }
        }
    }
    cloned
}

/// Evaluate the Design Matrix across all saved designs (or current state if none saved),
/// including multi-corner gate summaries, automatic `Σ` System Rollups, and `% vs Baseline` deltas.
pub fn evaluate_design_matrix(doc: &Document) -> DesignMatrix {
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
        let d_doc = apply_design_clone(doc, design);
        let active_eval = evaluate_core(&d_doc, &d_doc.active_corner);

        let mut corner_summaries = Vec::with_capacity(d_doc.corners.len());
        for corner in &d_doc.corners {
            let c_eval = if corner.id == d_doc.active_corner {
                &active_eval.snapshot
            } else {
                &evaluate_core(&d_doc, &corner.id).snapshot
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

    // Gather all block output ports in deterministic order
    struct OutPortRef {
        node_id: String,
        node_name: String,
        port_id: String,
        port_name: String,
        unit: String,
        dim: Option<Dimension>,
    }
    let mut out_ports = Vec::new();
    for (nid, node) in &doc.nodes {
        if let NodeKind::Block { ports, .. } = &node.kind {
            for p in ports {
                if p.direction == PortDirection::Out {
                    let dim = parse_port_dimension(&p.unit)
                        .filter(|(_, abs)| !*abs)
                        .map(|(d, _)| d);
                    out_ports.push(OutPortRef {
                        node_id: nid.clone(),
                        node_name: node.name.clone(),
                        port_id: p.id.clone(),
                        port_name: p.name.clone(),
                        unit: p.unit.clone(),
                        dim,
                    });
                }
            }
        }
    }

    let mut rows = Vec::new();

    // 1. Automatic Σ System Rollup rows (same port_name across >= 2 DISTINCT blocks with identical non-affine dimension)
    let mut rollup_groups: BTreeMap<String, Vec<&OutPortRef>> = BTreeMap::new();
    for op in &out_ports {
        if op.dim.is_some() {
            rollup_groups.entry(op.port_name.clone()).or_default().push(op);
        }
    }
    for (port_name, members) in rollup_groups {
        let distinct_blocks: HashSet<&str> = members.iter().map(|m| m.node_id.as_str()).collect();
        if distinct_blocks.len() < 2 {
            continue;
        }
        let first_dim = members[0].dim.unwrap();
        if !members.iter().all(|m| m.dim == Some(first_dim)) {
            continue;
        }
        let mut col_sums: Vec<Option<Quantity>> = Vec::with_capacity(per_col_outputs.len());
        for col_out in &per_col_outputs {
            let mut sum = Quantity::new(0.0, first_dim);
            let mut all_present = true;
            for m in &members {
                match col_out.get(&m.node_id).and_then(|pm| pm.get(&m.port_id)) {
                    Some(&q) if q.dimension.same(first_dim) && !q.absolute => {
                        match sum.checked_add(q) {
                            Ok(next) => sum = next,
                            Err(_) => {
                                all_present = false;
                                break;
                            }
                        }
                    }
                    _ => {
                        all_present = false;
                        break;
                    }
                }
            }
            col_sums.push(if all_present { Some(sum) } else { None });
        }
        let baseline = col_sums.first().and_then(|q| q.map(|x| x.value));
        let cells = col_sums
            .into_iter()
            .enumerate()
            .map(|(i, q)| make_matrix_cell(q, if i > 0 { baseline } else { None }))
            .collect();
        let canonical_unit = unit_label(Quantity::new(1.0, first_dim));
        rows.push(DesignMatrixRow {
            kind: DesignMatrixRowKind::Rollup,
            label: format!("Total {port_name}"),
            unit: if canonical_unit.is_empty() {
                "1".to_string()
            } else {
                canonical_unit
            },
            cells,
        });
    }

    // 2. Individual block output rows
    for op in &out_ports {
        let vals: Vec<Option<Quantity>> = per_col_outputs
            .iter()
            .map(|col_out| col_out.get(&op.node_id).and_then(|pm| pm.get(&op.port_id)).copied())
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
    use manifold_protocol::{
        Command, Lens, Node, NodePatch, PinnedSource, Rect,
    };

    fn make_block(
        id: &str,
        name: &str,
        ports: Vec<Port>,
        variants: Vec<Variant>,
        active_variant: &str,
    ) -> Node {
        Node {
            id: id.to_string(),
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
            kind: NodeKind::Block {
                ports,
                variants,
                active_variant: active_variant.to_string(),
            },
        }
    }

    #[test]
    fn full_v1_system_blocks_parity_wires_variants_rollups_corners_and_proposals() {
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
                },
                Port {
                    id: "m_out".into(),
                    name: "mass".into(),
                    direction: PortDirection::Out,
                    unit: "kg".into(),
                },
            ],
            vec![
                Variant {
                    id: "mosfet-a".into(),
                    name: "MOSFET A (High Loss)".into(),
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
                },
                Port {
                    id: "tj_out".into(),
                    name: "T_j".into(),
                    direction: PortDirection::Out,
                    unit: "°C".into(),
                },
                Port {
                    id: "m_out".into(),
                    name: "mass".into(),
                    direction: PortDirection::Out,
                    unit: "kg".into(),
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
        );

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Create system".into()),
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
                        name: "Baseline MOSFET A".into(),
                        selections: None,
                        note: None,
                    },
                ],
            })
            .unwrap();

        // Baseline: 65 W -> 136 °C -> FAIL
        let ev1 = evaluate_document(engine.document(), None);
        assert_eq!(ev1.wires.len(), 1);
        assert_eq!(ev1.wires[0].status, WireStatus::Ok);
        assert_eq!(ev1.wires[0].formatted, "65 W");
        assert_eq!(ev1.total_gates, 1);
        assert_eq!(ev1.passing_gates, 0);

        // Stage a Proposal swapping to SiC MOSFET B and verify gate delta (FAIL -> PASS)
        let mut sic_kind = engine.document().nodes["power"].kind.clone();
        if let NodeKind::Block {
            ref mut active_variant,
            ..
        } = sic_kind
        {
            *active_variant = "mosfet-b".into();
        }
        let swap_batch = CommandBatch {
            expected_revision: engine.revision(),
            summary: Some("Swap to SiC MOSFET B".into()),
            commands: vec![
                Command::UpdateNode {
                    node_id: "power".into(),
                    patch: NodePatch {
                        name: None,
                        bounds: None,
                        lens: None,
                        kind: Some(sic_kind),
                    },
                },
                Command::SaveDesign {
                    id: "d-sic".into(),
                    name: "SiC Upgrade".into(),
                    selections: None,
                    note: None,
                },
            ],
        };
        let prop = prepare_edit(&engine, &swap_batch);
        assert!(prop.can_apply);
        assert_eq!(prop.gate_deltas.len(), 1);
        assert_eq!(prop.gate_deltas[0].before_pass, Some(false));
        assert_eq!(prop.gate_deltas[0].after_pass, Some(true));

        // Apply proposal
        engine.apply_batch(&swap_batch).unwrap();
        let ev2 = evaluate_document(engine.document(), None);
        assert_eq!(ev2.wires[0].formatted, "40 W");
        assert_eq!(ev2.passing_gates, 1);

        // Verify Design Matrix automatic Σ System Rollup & % vs Baseline
        let matrix = &ev2.design_matrix;
        assert_eq!(matrix.columns.len(), 2);
        let mass_rollup = matrix
            .rows
            .iter()
            .find(|r| r.kind == DesignMatrixRowKind::Rollup && r.label == "Total mass")
            .expect("Total mass rollup");
        assert_eq!(mass_rollup.cells[0].formatted, "1.7 kg");
        assert_eq!(mass_rollup.cells[1].formatted, "1.5 kg");
        assert!(mass_rollup.cells[1].delta_pct.unwrap() < 0.0);

        // Operating Corner override: Cold corner (25 °C) vs Extreme Hot corner (80 °C)
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Add Hot-80C corner".into()),
                commands: vec![Command::UpsertCornerOverride {
                    corner_id: "hot-80".into(),
                    name: Some("Hot 80 °C".into()),
                    parent_id: Some("nominal".into()),
                    symbol: "T_amb".into(),
                    expression: "80 °C".into(),
                }],
            })
            .unwrap();
        // At 80 °C + 40 W * 1.2 K/W = 128 °C > 125 °C -> FAIL!
        let ev_hot = evaluate_document(engine.document(), Some("hot-80"));
        assert_eq!(ev_hot.passing_gates, 0);
        assert!(ev_hot.blocks["sink"]
            .bound_symbols
            .contains(&"T_amb".to_string()));
        // Multi-corner summary on SiC column: Nominal PASS (1/1), Hot-80 FAIL (0/1)
        let sic_col = ev_hot
            .design_matrix
            .columns
            .iter()
            .find(|c| c.id == "d-sic")
            .unwrap();
        assert_eq!(sic_col.corners.len(), 2);
        assert_eq!(sic_col.corners[0].passing_gates, 1);
        assert_eq!(sic_col.corners[1].passing_gates, 0);
    }

    #[test]
    fn unit_mismatch_and_stale_derivation_detection() {
        let mut engine = GraphEngine::new("mismatch-stale");
        let src = make_block(
            "src",
            "Mass Source",
            vec![Port {
                id: "m".into(),
                name: "mass".into(),
                direction: PortDirection::Out,
                unit: "kg".into(),
            }],
            vec![Variant {
                id: "v1".into(),
                name: "Default".into(),
                fidelity: VariantFidelity::Budget,
                lines: vec!["mass = 2 kg".into()],
                note: None,
            }],
            "v1",
        );
        let dst = make_block(
            "dst",
            "Power Load",
            vec![Port {
                id: "p".into(),
                name: "P".into(),
                direction: PortDirection::In,
                unit: "W".into(),
            }],
            vec![Variant {
                id: "v1".into(),
                name: "Default".into(),
                fidelity: VariantFidelity::Equations,
                lines: vec!["P_out = P".into()],
                note: None,
            }],
            "v1",
        );

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddNode {
                        node: src,
                        alias: None,
                    },
                    Command::AddNode {
                        node: dst,
                        alias: None,
                    },
                    Command::AddEdge {
                        edge: Edge::Wire {
                            id: "bad-wire".into(),
                            from_node: "src".into(),
                            from_port: "m".into(),
                            to_node: "dst".into(),
                            to_port: "p".into(),
                            label: None,
                        },
                        alias: None,
                    },
                    Command::AddEdge {
                        edge: Edge::Derivation {
                            id: "deriv-1".into(),
                            sources: vec![PinnedSource {
                                node_id: "src".into(),
                                pinned_revision: 0, // auto-pins to current node revision (1)
                            }],
                            targets: vec!["dst".into()],
                            intent: "Derived load".into(),
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let ev = evaluate_document(engine.document(), None);
        assert_eq!(ev.wires[0].status, WireStatus::UnitMismatch);
        assert!(ev.stale_derivations.is_empty());

        // Mutating `src` makes `deriv-1` stale!
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::UpdateNode {
                    node_id: "src".into(),
                    patch: NodePatch {
                        name: Some("Mass Source Revised".into()),
                        bounds: None,
                        lens: None,
                        kind: None,
                    },
                }],
            })
            .unwrap();

        let ev2 = evaluate_document(engine.document(), None);
        assert_eq!(ev2.stale_derivations.len(), 1);
        assert_eq!(ev2.stale_derivations[0].edge_id, "deriv-1");
        assert_eq!(ev2.stale_derivations[0].pinned_revision, 1);
        assert_eq!(ev2.stale_derivations[0].current_revision, 2);
    }

    #[test]
    fn linked_block_topo_order_and_corner_error_surfacing_and_unique_proposal_ids() {
        let mut engine = GraphEngine::new("adversarial-regressions");
        // "a-child" sorts lexicographically BEFORE "z-parent", yet links to "z-parent"
        let child = make_block(
            "a-child",
            "Child",
            vec![Port {
                id: "p_out".into(),
                name: "P_total".into(),
                direction: PortDirection::Out,
                unit: "W".into(),
            }],
            vec![Variant {
                id: "v1".into(),
                name: "Linked".into(),
                fidelity: VariantFidelity::Linked {
                    node_id: "z-parent".into(),
                },
                lines: vec!["P_total = P_base * 2".into()],
                note: None,
            }],
            "v1",
        );
        let parent = make_block(
            "z-parent",
            "Parent",
            vec![Port {
                id: "p_base".into(),
                name: "P_base".into(),
                direction: PortDirection::Out,
                unit: "W".into(),
            }],
            vec![Variant {
                id: "v1".into(),
                name: "Base".into(),
                fidelity: VariantFidelity::Budget,
                lines: vec!["P_base = 50 W".into()],
                note: None,
            }],
            "v1",
        );

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddNode {
                        node: parent,
                        alias: None,
                    },
                    Command::AddNode {
                        node: child,
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let snap = evaluate_document(engine.document(), None);
        assert_eq!(snap.blocks["a-child"].ports["p_out"].formatted, "100 W");

        // Two distinct 1-command proposals at the same revision must have distinct proposal_ids
        let p1 = prepare_edit(
            &engine,
            &CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::UpdateNode {
                    node_id: "z-parent".into(),
                    patch: NodePatch {
                        name: Some("Parent A".into()),
                        bounds: None,
                        lens: None,
                        kind: None,
                    },
                }],
            },
        );
        let p2 = prepare_edit(
            &engine,
            &CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::UpdateNode {
                    node_id: "z-parent".into(),
                    patch: NodePatch {
                        name: Some("Parent B".into()),
                        bounds: None,
                        lens: None,
                        kind: None,
                    },
                }],
            },
        );
        assert_ne!(p1.proposal_id, p2.proposal_id);

        // Broken corner override expression surfaces in corner_errors
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::UpsertCornerOverride {
                    corner_id: "bad-corner".into(),
                    name: Some("Bad Corner".into()),
                    parent_id: Some("nominal".into()),
                    symbol: "P_base".into(),
                    expression: "50 nonexistent_unit".into(),
                }],
            })
            .unwrap();
        let bad_snap = evaluate_document(engine.document(), Some("bad-corner"));
        assert!(bad_snap.corner_errors.contains_key("P_base"));
    }
}
