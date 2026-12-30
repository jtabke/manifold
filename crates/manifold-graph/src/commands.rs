//! Transactional CommandBatch validation and execution.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use manifold_protocol::{
    Command, CommandBatch, Corner, Design, Document, Edge, NodeKind, PinnedSource, PortDirection,
    ProposalDiff, Rect, RevId, VariantFidelity,
};
use manifold_units::parse_unit_expression;

use crate::{ApplyResult, GraphError};

pub fn execute_batch(
    current: &Document,
    batch: &CommandBatch,
    next_rev: RevId,
    next_seq: &mut u64,
) -> Result<(Document, ApplyResult), GraphError> {
    if batch.expected_revision != current.revision {
        return Err(GraphError::RevisionConflict {
            expected: batch.expected_revision,
            actual: current.revision,
        });
    }

    let mut doc = current.clone();
    let mut aliases: BTreeMap<String, String> = BTreeMap::new();

    for cmd in &batch.commands {
        match cmd {
            Command::AddNode { node, alias } => {
                let mut n = node.clone();
                if n.id.trim().is_empty() {
                    n.id = gen_id("n", next_seq, |id| doc.nodes.contains_key(id));
                }
                if doc.nodes.contains_key(&n.id) {
                    return Err(GraphError::DuplicateNode(n.id));
                }
                validate_rect(&n.id, n.bounds)?;
                resolve_node_kind_aliases(&mut n.kind, &aliases)?;
                validate_node_kind(&n.id, &n.kind)?;
                n.revision = next_rev;
                if let Some(a) = alias {
                    aliases.insert(a.clone(), n.id.clone());
                }
                doc.nodes.insert(n.id.clone(), n);
            }
            Command::UpdateNode { node_id, patch } => {
                let id = resolve_alias(node_id, &aliases)?;
                let mut kind_changed_from_block = false;
                let mut valid_out_ports: Option<HashSet<String>> = None;
                let mut valid_in_ports: Option<HashSet<String>> = None;
                {
                    let node = doc
                        .nodes
                        .get_mut(&id)
                        .ok_or_else(|| GraphError::NodeNotFound(id.clone()))?;
                    if let Some(name) = &patch.name {
                        node.name = name.clone();
                    }
                    if let Some(bounds) = patch.bounds {
                        validate_rect(&id, bounds)?;
                        node.bounds = bounds;
                    }
                    if let Some(lens) = patch.lens {
                        node.lens = lens;
                    }
                    if let Some(kind) = &patch.kind {
                        let mut new_kind = kind.clone();
                        resolve_node_kind_aliases(&mut new_kind, &aliases)?;
                        validate_node_kind(&id, &new_kind)?;
                        if matches!(node.kind, NodeKind::Block { .. }) {
                            match &new_kind {
                                NodeKind::Block { ports, .. } => {
                                    valid_out_ports = Some(
                                        ports
                                            .iter()
                                            .filter(|p| p.direction == PortDirection::Out)
                                            .map(|p| p.id.clone())
                                            .collect(),
                                    );
                                    valid_in_ports = Some(
                                        ports
                                            .iter()
                                            .filter(|p| p.direction == PortDirection::In)
                                            .map(|p| p.id.clone())
                                            .collect(),
                                    );
                                }
                                _ => {
                                    kind_changed_from_block = true;
                                }
                            }
                        }
                        node.kind = new_kind;
                    }
                    node.revision = next_rev;
                }
                if kind_changed_from_block {
                    doc.edges.retain(|_, edge| match edge {
                        Edge::Wire {
                            from_node, to_node, ..
                        } => *from_node != id && *to_node != id,
                        Edge::Derivation { .. } => true,
                    });
                    for design in doc.designs.values_mut() {
                        design.selections.remove(&id);
                    }
                } else if let (Some(out_set), Some(in_set)) = (valid_out_ports, valid_in_ports) {
                    doc.edges.retain(|_, edge| match edge {
                        Edge::Wire {
                            from_node,
                            from_port,
                            to_node,
                            to_port,
                            ..
                        } => {
                            let from_ok = *from_node != id || out_set.contains(from_port);
                            let to_ok = *to_node != id || in_set.contains(to_port);
                            from_ok && to_ok
                        }
                        Edge::Derivation { .. } => true,
                    });
                }
            }
            Command::DeleteNodes { node_ids } => {
                let mut to_remove = HashSet::new();
                for raw_id in node_ids {
                    let id = resolve_alias(raw_id, &aliases)?;
                    if !doc.nodes.contains_key(&id) {
                        return Err(GraphError::NodeNotFound(id));
                    }
                    to_remove.insert(id);
                }
                for id in &to_remove {
                    doc.nodes.remove(id);
                }
                // Auto-clean incident wires and prune derivation edges
                let mut dead_edges = Vec::new();
                for (eid, edge) in &mut doc.edges {
                    match edge {
                        Edge::Wire {
                            from_node, to_node, ..
                        } => {
                            if to_remove.contains(from_node) || to_remove.contains(to_node) {
                                dead_edges.push(eid.clone());
                            }
                        }
                        Edge::Derivation {
                            sources, targets, ..
                        } => {
                            sources.retain(|s| !to_remove.contains(&s.node_id));
                            targets.retain(|t| !to_remove.contains(t));
                            if sources.is_empty() || targets.is_empty() {
                                dead_edges.push(eid.clone());
                            }
                        }
                    }
                }
                for eid in dead_edges {
                    doc.edges.remove(&eid);
                }
                for design in doc.designs.values_mut() {
                    design.selections.retain(|nid, _| !to_remove.contains(nid));
                }
            }
            Command::AddEdge { edge, alias } => {
                let mut e = edge.clone();
                let eid = match &mut e {
                    Edge::Wire {
                        id,
                        from_node,
                        from_port,
                        to_node,
                        to_port,
                        ..
                    } => {
                        if id.trim().is_empty() {
                            *id = gen_id("e", next_seq, |cand| doc.edges.contains_key(cand));
                        }
                        *from_node = resolve_alias(from_node, &aliases)?;
                        *to_node = resolve_alias(to_node, &aliases)?;
                        validate_wire(&doc, id, from_node, from_port, to_node, to_port)?;
                        id.clone()
                    }
                    Edge::Derivation {
                        id,
                        sources,
                        targets,
                        ..
                    } => {
                        if id.trim().is_empty() {
                            *id = gen_id("e", next_seq, |cand| doc.edges.contains_key(cand));
                        }
                        let mut resolved_sources = Vec::with_capacity(sources.len());
                        for src in sources.iter() {
                            let sid = resolve_alias(&src.node_id, &aliases)?;
                            let node = doc
                                .nodes
                                .get(&sid)
                                .ok_or_else(|| GraphError::NodeNotFound(sid.clone()))?;
                            let pinned = if src.pinned_revision == 0 {
                                node.revision
                            } else {
                                src.pinned_revision
                            };
                            resolved_sources.push(PinnedSource {
                                node_id: sid,
                                pinned_revision: pinned,
                            });
                        }
                        *sources = resolved_sources;
                        for tgt in targets.iter_mut() {
                            *tgt = resolve_alias(tgt, &aliases)?;
                            if !doc.nodes.contains_key(tgt) {
                                return Err(GraphError::NodeNotFound(tgt.clone()));
                            }
                        }
                        if sources.is_empty() || targets.is_empty() {
                            return Err(GraphError::InvalidDerivation(
                                "Derivation edge requires at least one source and one target."
                                    .to_string(),
                            ));
                        }
                        id.clone()
                    }
                };
                if doc.edges.contains_key(&eid) {
                    return Err(GraphError::DuplicateEdge(eid));
                }
                if let Some(a) = alias {
                    aliases.insert(a.clone(), eid.clone());
                }
                doc.edges.insert(eid, e);
            }
            Command::DeleteEdges { edge_ids } => {
                for raw_id in edge_ids {
                    let eid = resolve_alias(raw_id, &aliases)?;
                    if doc.edges.remove(&eid).is_none() {
                        return Err(GraphError::EdgeNotFound(eid));
                    }
                }
            }
            Command::SetCorner { corner_id } => {
                if !doc.corners.iter().any(|c| c.id == *corner_id) {
                    return Err(GraphError::CornerNotFound(corner_id.clone()));
                }
                doc.active_corner = corner_id.clone();
            }
            Command::UpsertCorner {
                corner_id,
                name,
                parent_id,
            } => {
                if let Some(pid) = parent_id {
                    if pid == corner_id {
                        return Err(GraphError::InvalidCorner(
                            "Corner cannot be its own parent.".to_string(),
                        ));
                    }
                    if !doc.corners.iter().any(|c| c.id == *pid) {
                        return Err(GraphError::CornerNotFound(pid.clone()));
                    }
                }
                if let Some(existing) = doc.corners.iter_mut().find(|c| c.id == *corner_id) {
                    existing.name = name.clone();
                    existing.parent_id = parent_id.clone();
                } else {
                    doc.corners.push(Corner {
                        id: corner_id.clone(),
                        name: name.clone(),
                        parent_id: parent_id.clone(),
                        overrides: BTreeMap::new(),
                    });
                }
                validate_corner_acyclic(&doc.corners)?;
            }
            Command::UpsertCornerOverride {
                corner_id,
                name,
                parent_id,
                symbol,
                expression,
            } => {
                if let Some(pid) = parent_id {
                    if pid == corner_id {
                        return Err(GraphError::InvalidCorner(
                            "Corner cannot be its own parent.".to_string(),
                        ));
                    }
                    if !doc.corners.iter().any(|c| c.id == *pid) {
                        return Err(GraphError::CornerNotFound(pid.clone()));
                    }
                }
                let corner = if let Some(c) = doc.corners.iter_mut().find(|c| c.id == *corner_id) {
                    if let Some(n) = name {
                        c.name = n.clone();
                    }
                    if parent_id.is_some() {
                        c.parent_id = parent_id.clone();
                    }
                    c
                } else {
                    doc.corners.push(Corner {
                        id: corner_id.clone(),
                        name: name.clone().unwrap_or_else(|| corner_id.clone()),
                        parent_id: parent_id.clone(),
                        overrides: BTreeMap::new(),
                    });
                    doc.corners.last_mut().unwrap()
                };
                if expression.trim().is_empty() {
                    corner.overrides.remove(symbol);
                } else {
                    if expression.contains(['=', '<', '>', '≤', '≥']) {
                        return Err(GraphError::InvalidCorner(format!(
                            "Corner override for {symbol} must be a value expression without relation operators."
                        )));
                    }
                    corner.overrides.insert(symbol.clone(), expression.clone());
                }
                validate_corner_acyclic(&doc.corners)?;
            }
            Command::DeleteCorner { corner_id } => {
                if doc.corners.len() <= 1 {
                    return Err(GraphError::InvalidCorner(
                        "Cannot delete the last remaining corner.".to_string(),
                    ));
                }
                if doc
                    .corners
                    .iter()
                    .any(|c| c.parent_id.as_deref() == Some(corner_id.as_str()))
                {
                    return Err(GraphError::InvalidCorner(format!(
                        "Corner {corner_id} is referenced as a parent by another corner."
                    )));
                }
                let before = doc.corners.len();
                doc.corners.retain(|c| c.id != *corner_id);
                if doc.corners.len() == before {
                    return Err(GraphError::CornerNotFound(corner_id.clone()));
                }
                if doc.active_corner == *corner_id {
                    doc.active_corner = doc.corners[0].id.clone();
                }
            }
            Command::SaveDesign {
                id,
                name,
                selections,
                note,
            } => {
                let did = if id.trim().is_empty() {
                    gen_id("d", next_seq, |cand| doc.designs.contains_key(cand))
                } else {
                    id.clone()
                };
                let resolved_selections = match selections {
                    Some(map) => {
                        let mut out = BTreeMap::new();
                        for (raw_nid, vid) in map {
                            let nid = resolve_alias(raw_nid, &aliases)?;
                            let node = doc
                                .nodes
                                .get(&nid)
                                .ok_or_else(|| GraphError::NodeNotFound(nid.clone()))?;
                            match &node.kind {
                                NodeKind::Block { variants, .. } => {
                                    if !variants.iter().any(|v| v.id == *vid) {
                                        return Err(GraphError::InvalidBlock {
                                            node_id: nid,
                                            reason: format!("Unknown variant {vid}."),
                                        });
                                    }
                                    out.insert(nid, vid.clone());
                                }
                                _ => {
                                    return Err(GraphError::InvalidBlock {
                                        node_id: nid,
                                        reason: "Design selections may only target Block nodes."
                                            .to_string(),
                                    });
                                }
                            }
                        }
                        out
                    }
                    None => {
                        let mut out = BTreeMap::new();
                        for (nid, node) in &doc.nodes {
                            if let NodeKind::Block { active_variant, .. } = &node.kind {
                                out.insert(nid.clone(), active_variant.clone());
                            }
                        }
                        out
                    }
                };
                doc.designs.insert(
                    did.clone(),
                    Design {
                        id: did,
                        name: name.clone(),
                        selections: resolved_selections,
                        note: note.clone(),
                    },
                );
            }
            Command::ApplyDesign { design_id } => {
                let design = doc
                    .designs
                    .get(design_id)
                    .ok_or_else(|| GraphError::DesignNotFound(design_id.clone()))?
                    .clone();
                for (nid, vid) in &design.selections {
                    if let Some(node) = doc.nodes.get_mut(nid) {
                        if let NodeKind::Block {
                            variants,
                            active_variant,
                            ..
                        } = &mut node.kind
                        {
                            if variants.iter().any(|v| v.id == *vid) {
                                *active_variant = vid.clone();
                                node.revision = next_rev;
                            }
                        }
                    }
                }
            }
            Command::DeleteDesign { design_id } => {
                if doc.designs.remove(design_id).is_none() {
                    return Err(GraphError::DesignNotFound(design_id.clone()));
                }
            }
            Command::AttachMarkup { node_id, strokes } => {
                let id = resolve_alias(node_id, &aliases)?;
                let node = doc
                    .nodes
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::NodeNotFound(id.clone()))?;
                node.markup.extend(strokes.iter().cloned());
                node.revision = next_rev;
            }
            Command::ClearMarkup { node_id } => {
                let id = resolve_alias(node_id, &aliases)?;
                let node = doc
                    .nodes
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::NodeNotFound(id.clone()))?;
                node.markup.clear();
                node.revision = next_rev;
            }
        }
    }

    doc.revision = next_rev;
    let diff = compute_diff(current, &doc);
    Ok((
        doc,
        ApplyResult {
            revision: next_rev,
            aliases,
            diff,
        },
    ))
}

fn gen_id<F>(prefix: &str, seq: &mut u64, exists: F) -> String
where
    F: Fn(&str) -> bool,
{
    loop {
        let cand = format!("{prefix}-{}", *seq);
        *seq += 1;
        if !exists(&cand) {
            return cand;
        }
    }
}

fn resolve_alias(raw: &str, aliases: &BTreeMap<String, String>) -> Result<String, GraphError> {
    if let Some(key) = raw.strip_prefix('$') {
        aliases
            .get(key)
            .cloned()
            .ok_or_else(|| GraphError::UnknownAlias(raw.to_string()))
    } else {
        Ok(raw.to_string())
    }
}

fn resolve_node_kind_aliases(
    kind: &mut NodeKind,
    aliases: &BTreeMap<String, String>,
) -> Result<(), GraphError> {
    if let NodeKind::Block { variants, .. } = kind {
        for v in variants {
            if let VariantFidelity::Linked { node_id } = &mut v.fidelity {
                *node_id = resolve_alias(node_id, aliases)?;
            }
        }
    }
    Ok(())
}

pub(crate) fn validate_rect(node_id: &str, r: Rect) -> Result<(), GraphError> {
    if !r.x.is_finite()
        || !r.y.is_finite()
        || !r.width.is_finite()
        || !r.height.is_finite()
        || r.width < 0.0
        || r.height < 0.0
    {
        return Err(GraphError::InvalidRect {
            node_id: node_id.to_string(),
        });
    }
    Ok(())
}

pub(crate) fn is_valid_port_unit(unit: &str) -> bool {
    let trimmed = unit.trim();
    matches!(trimmed, "°C" | "degC" | "°F" | "degF") || parse_unit_expression(trimmed).is_ok()
}

pub(crate) fn validate_node_kind(node_id: &str, kind: &NodeKind) -> Result<(), GraphError> {
    if let NodeKind::Block {
        ports,
        variants,
        active_variant,
    } = kind
    {
        if variants.is_empty() {
            return Err(GraphError::InvalidBlock {
                node_id: node_id.to_string(),
                reason: "Block must have at least one variant.".to_string(),
            });
        }
        let mut seen_ports = HashSet::new();
        for p in ports {
            if !seen_ports.insert(&p.id) {
                return Err(GraphError::InvalidBlock {
                    node_id: node_id.to_string(),
                    reason: format!("Duplicate port id {}.", p.id),
                });
            }
            if !is_valid_port_unit(&p.unit) {
                return Err(GraphError::InvalidBlock {
                    node_id: node_id.to_string(),
                    reason: format!("Unsupported unit '{}' on port {}.", p.unit, p.id),
                });
            }
        }
        let mut seen_variants = HashSet::new();
        for v in variants {
            if !seen_variants.insert(&v.id) {
                return Err(GraphError::InvalidBlock {
                    node_id: node_id.to_string(),
                    reason: format!("Duplicate variant id {}.", v.id),
                });
            }
            if let VariantFidelity::Linked {
                node_id: linked_id,
            } = &v.fidelity
            {
                if linked_id == node_id {
                    return Err(GraphError::InvalidBlock {
                        node_id: node_id.to_string(),
                        reason: format!("Variant {} cannot link to its own block.", v.id),
                    });
                }
            }
        }
        if !variants.iter().any(|v| v.id == *active_variant) {
            return Err(GraphError::InvalidBlock {
                node_id: node_id.to_string(),
                reason: format!("Active variant {active_variant} not found."),
            });
        }
    }
    Ok(())
}

pub(crate) fn validate_wire(
    doc: &Document,
    _edge_id: &str,
    from_node: &str,
    from_port: &str,
    to_node: &str,
    to_port: &str,
) -> Result<(), GraphError> {
    if from_node == to_node {
        return Err(GraphError::InvalidWire(
            "Self-loop wire on the same block is not allowed.".to_string(),
        ));
    }
    let src = doc
        .nodes
        .get(from_node)
        .ok_or_else(|| GraphError::NodeNotFound(from_node.to_string()))?;
    let dst = doc
        .nodes
        .get(to_node)
        .ok_or_else(|| GraphError::NodeNotFound(to_node.to_string()))?;

    let src_port = match &src.kind {
        NodeKind::Block { ports, .. } => ports.iter().find(|p| p.id == from_port),
        _ => {
            return Err(GraphError::InvalidWire(format!(
                "Source node {from_node} is not a Block."
            )))
        }
    }
    .ok_or_else(|| {
        GraphError::InvalidWire(format!("Source port {from_port} not found on {from_node}."))
    })?;
    if src_port.direction != PortDirection::Out {
        return Err(GraphError::InvalidWire(format!(
            "Source port {from_port} on {from_node} must be an output port."
        )));
    }

    let dst_port = match &dst.kind {
        NodeKind::Block { ports, .. } => ports.iter().find(|p| p.id == to_port),
        _ => {
            return Err(GraphError::InvalidWire(format!(
                "Target node {to_node} is not a Block."
            )))
        }
    }
    .ok_or_else(|| {
        GraphError::InvalidWire(format!("Target port {to_port} not found on {to_node}."))
    })?;
    if dst_port.direction != PortDirection::In {
        return Err(GraphError::InvalidWire(format!(
            "Target port {to_port} on {to_node} must be an input port."
        )));
    }

    // Reject multiple wires driving the exact same input port
    for existing in doc.edges.values() {
        if let Edge::Wire {
            to_node: existing_to,
            to_port: existing_port,
            ..
        } = existing
        {
            if existing_to == to_node && existing_port == to_port {
                return Err(GraphError::InvalidWire(format!(
                    "Input port {to_port} on {to_node} already has an incoming wire."
                )));
            }
        }
    }
    Ok(())
}

pub(crate) fn validate_corner_acyclic(corners: &[Corner]) -> Result<(), GraphError> {
    for c in corners {
        let mut seen = HashSet::new();
        let mut cur = Some(c.id.as_str());
        while let Some(id) = cur {
            if !seen.insert(id) {
                return Err(GraphError::InvalidCorner(format!(
                    "Circular corner inheritance involving {id}."
                )));
            }
            cur = corners
                .iter()
                .find(|x| x.id == id)
                .and_then(|x| x.parent_id.as_deref());
        }
    }
    Ok(())
}

pub fn compute_diff(before: &Document, after: &Document) -> ProposalDiff {
    let mut added_nodes = Vec::new();
    let mut updated_nodes = Vec::new();
    let mut removed_nodes = Vec::new();

    for (id, node) in &after.nodes {
        match before.nodes.get(id) {
            None => added_nodes.push(id.clone()),
            Some(prev) if prev != node => updated_nodes.push(id.clone()),
            _ => {}
        }
    }
    for id in before.nodes.keys() {
        if !after.nodes.contains_key(id) {
            removed_nodes.push(id.clone());
        }
    }

    let before_edges: BTreeSet<&String> = before.edges.keys().collect();
    let after_edges: BTreeSet<&String> = after.edges.keys().collect();
    let added_edges = after_edges
        .difference(&before_edges)
        .map(|s| (*s).clone())
        .collect();
    let removed_edges = before_edges
        .difference(&after_edges)
        .map(|s| (*s).clone())
        .collect();

    ProposalDiff {
        added_nodes,
        updated_nodes,
        removed_nodes,
        added_edges,
        removed_edges,
    }
}
