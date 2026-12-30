//! Flow-aware Sugiyama topological auto-layout for Manifold v2 graphs.
//!
//! Organizes either a selected subset of cards (anchored at its current top-left)
//! or the entire workspace grouped by primary subsystem (`card.tags[0]`), using
//! directed `Flow` links for left-to-right layering and barycenter crossing reduction.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use manifold_protocol::{Card, CardId, CardMove, Command, CommandBatch, Document, LinkKind, Rect};

const CARD_GAP_X: f64 = 76.0;
const CARD_GAP_Y: f64 = 42.0;
const SUBSYSTEM_GAP_X: f64 = 280.0;
const SUBSYSTEM_GAP_Y: f64 = 150.0;

fn effective_card_height(card: &Card) -> f64 {
    let lines = card
        .model
        .as_ref()
        .and_then(|m| {
            m.tabs
                .iter()
                .find(|t| t.id == m.active_tab)
                .or_else(|| m.tabs.first())
        })
        .map(|t| t.lines.len())
        .unwrap_or(0);
    let tab_bar = card
        .model
        .as_ref()
        .map(|m| if m.tabs.is_empty() { 0.0 } else { 24.0 })
        .unwrap_or(0.0);
    let computed = 34.0 + tab_bar + 12.0 + (lines as f64) * 25.0 + 10.0;
    card.bounds.height.max(computed)
}

/// Assigns topological left-to-right layers (longest path from sources) with cycle safety,
/// then orders nodes within each layer by the barycenter of their upstream layer indices.
fn layout_subgraph(
    ids: &[String],
    edges: &[(String, String)],
    sizes: &BTreeMap<String, (f64, f64)>,
    gap_x: f64,
    gap_y: f64,
    fold_long_chains: bool,
) -> (BTreeMap<String, (f64, f64)>, f64, f64) {
    let id_set: BTreeSet<&str> = ids.iter().map(String::as_str).collect();
    let mut adj: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    let mut rev: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    let mut indeg: BTreeMap<&str, usize> = BTreeMap::new();
    for id in ids {
        adj.entry(id.as_str()).or_default();
        rev.entry(id.as_str()).or_default();
        indeg.entry(id.as_str()).or_insert(0);
    }
    let mut seen_edges: BTreeSet<(&str, &str)> = BTreeSet::new();
    for (u, v) in edges {
        if u == v || !id_set.contains(u.as_str()) || !id_set.contains(v.as_str()) {
            continue;
        }
        if seen_edges.insert((u.as_str(), v.as_str())) {
            adj.entry(u.as_str()).or_default().push(v.as_str());
            rev.entry(v.as_str()).or_default().push(u.as_str());
            *indeg.entry(v.as_str()).or_insert(0) += 1;
        }
    }

    // Kahn topological sort with cycle-breaking fallback
    let mut q: VecDeque<&str> = indeg
        .iter()
        .filter(|(_, &d)| d == 0)
        .map(|(&k, _)| k)
        .collect();
    let mut order: Vec<&str> = Vec::with_capacity(ids.len());
    let mut visited: BTreeSet<&str> = BTreeSet::new();

    while visited.len() < ids.len() {
        while let Some(u) = q.pop_front() {
            if !visited.insert(u) {
                continue;
            }
            order.push(u);
            if let Some(nexts) = adj.get(u) {
                for &v in nexts {
                    if let Some(d) = indeg.get_mut(v) {
                        *d = d.saturating_sub(1);
                        if *d == 0 && !visited.contains(v) {
                            q.push_back(v);
                        }
                    }
                }
            }
        }
        if visited.len() < ids.len() {
            // Break cycle deterministically by picking lowest remaining indegree
            if let Some(next) = ids
                .iter()
                .map(String::as_str)
                .filter(|id| !visited.contains(id))
                .min_by_key(|id| (indeg.get(id).copied().unwrap_or(0), *id))
            {
                q.push_back(next);
            }
        }
    }

    // Longest-path layer assignment
    let mut layer_of: BTreeMap<&str, usize> = BTreeMap::new();
    for &u in &order {
        let mut l = 0usize;
        if let Some(preds) = rev.get(u) {
            for &p in preds {
                if let Some(&pl) = layer_of.get(p) {
                    l = l.max(pl + 1);
                }
            }
        }
        layer_of.insert(u, l);
    }

    let max_layer = layer_of.values().copied().max().unwrap_or(0);
    let mut layers: Vec<Vec<&str>> = vec![Vec::new(); max_layer + 1];
    for &u in &order {
        layers[layer_of[u]].push(u);
    }

    // 2-pass barycenter crossing reduction (forward then backward)
    let mut pos_in_layer: BTreeMap<&str, f64> = BTreeMap::new();
    for layer in &layers {
        for (i, &u) in layer.iter().enumerate() {
            pos_in_layer.insert(u, i as f64);
        }
    }
    for _ in 0..2 {
        for layer in layers.iter_mut().skip(1) {
            layer.sort_by(|&a, &b| {
                let ba = barycenter(a, &rev, &pos_in_layer);
                let bb = barycenter(b, &rev, &pos_in_layer);
                ba.partial_cmp(&bb)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.cmp(b))
            });
            for (i, &u) in layer.iter().enumerate() {
                pos_in_layer.insert(u, i as f64);
            }
        }
        for layer in layers.iter_mut().rev().skip(1) {
            layer.sort_by(|&a, &b| {
                let ba = barycenter(a, &adj, &pos_in_layer);
                let bb = barycenter(b, &adj, &pos_in_layer);
                ba.partial_cmp(&bb)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.cmp(b))
            });
            for (i, &u) in layer.iter().enumerate() {
                pos_in_layer.insert(u, i as f64);
            }
        }
    }

    // Compute column widths and heights, vertically centering shorter columns
    let col_widths: Vec<f64> = layers
        .iter()
        .map(|layer| {
            layer
                .iter()
                .map(|id| sizes.get(*id).map(|s| s.0).unwrap_or(292.0))
                .fold(0.0_f64, f64::max)
        })
        .collect();
    let col_heights: Vec<f64> = layers
        .iter()
        .map(|layer| {
            if layer.is_empty() {
                0.0
            } else {
                let sum: f64 = layer
                    .iter()
                    .map(|id| sizes.get(*id).map(|s| s.1).unwrap_or(150.0))
                    .sum();
                sum + gap_y * (layer.len().saturating_sub(1) as f64)
            }
        })
        .collect();
    let total_h = col_heights.iter().copied().fold(0.0_f64, f64::max);

    let mut positions: BTreeMap<String, (f64, f64)> = BTreeMap::new();
    let mut cur_x: f64 = 0.0;
    for (l_idx, layer) in layers.iter().enumerate() {
        let mut cur_y = ((total_h - col_heights[l_idx]) * 0.5).max(0.0);
        for &id in layer {
            let (_, h) = sizes.get(id).copied().unwrap_or((292.0, 150.0));
            positions.insert(id.to_string(), (cur_x.round(), cur_y.round()));
            cur_y += h + gap_y;
        }
        cur_x += col_widths[l_idx] + gap_x;
    }
    let total_w = (cur_x - gap_x).max(0.0);

    // Fold skinny linear chains (aspect > 2.2:1 with >= 3 layers) into a balanced 2-row grid
    // for internal subsystem blocks (disabled for macro-subsystem layout so pipelines flow L->R).
    if fold_long_chains && layers.len() >= 3 && total_h > 0.0 && total_w / total_h > 2.2 {
        let cols = layers.len().div_ceil(2);
        let mut folded: BTreeMap<String, (f64, f64)> = BTreeMap::new();
        let mut row0_h: f64 = 0.0;
        let mut max_x: f64 = 0.0;
        let mut max_y: f64 = 0.0;

        // First pass: row 0 (layers 0..cols)
        let mut rx: f64 = 0.0;
        for layer in layers.iter().take(cols) {
            let mut ry: f64 = 0.0;
            let mut cw: f64 = 0.0;
            for &id in layer {
                let (w, h) = sizes.get(id).copied().unwrap_or((292.0, 150.0));
                folded.insert(id.to_string(), (rx.round(), ry.round()));
                cw = cw.max(w);
                ry += h + gap_y;
                max_x = max_x.max(rx + w);
                row0_h = row0_h.max(ry - gap_y);
            }
            rx += cw + gap_x;
        }

        // Second pass: row 1 (layers cols..)
        rx = 0.0;
        let row1_y = row0_h + gap_y;
        for layer in layers.iter().skip(cols) {
            let mut ry = row1_y;
            let mut cw: f64 = 0.0;
            for &id in layer {
                let (w, h) = sizes.get(id).copied().unwrap_or((292.0, 150.0));
                folded.insert(id.to_string(), (rx.round(), ry.round()));
                cw = cw.max(w);
                ry += h + gap_y;
                max_x = max_x.max(rx + w);
                max_y = max_y.max(ry - gap_y);
            }
            rx += cw + gap_x;
        }
        return (folded, max_x, max_y.max(row0_h));
    }

    (positions, total_w, total_h)
}

fn barycenter(node: &str, neighbors: &BTreeMap<&str, Vec<&str>>, pos: &BTreeMap<&str, f64>) -> f64 {
    let Some(list) = neighbors.get(node) else {
        return pos.get(node).copied().unwrap_or(0.0);
    };
    if list.is_empty() {
        return pos.get(node).copied().unwrap_or(0.0);
    }
    let sum: f64 = list.iter().filter_map(|n| pos.get(n)).sum();
    let cnt = list.iter().filter(|n| pos.contains_key(*n)).count();
    if cnt == 0 {
        pos.get(node).copied().unwrap_or(0.0)
    } else {
        sum / (cnt as f64)
    }
}

/// Computes clean, zero-overlap, flow-ordered card bounds for either a selected subset
/// or the entire workspace (grouped hierarchically by subsystem when 2+ subsystems exist).
pub fn compute_auto_layout(doc: &Document, selected_ids: Option<&[CardId]>) -> Vec<(CardId, Rect)> {
    let target_ids: Vec<String> = match selected_ids {
        Some(sel) if sel.len() >= 2 => sel
            .iter()
            .filter(|id| doc.cards.contains_key(*id))
            .cloned()
            .collect(),
        _ => doc.cards.keys().cloned().collect(),
    };
    if target_ids.len() < 2 {
        return Vec::new();
    }

    let flow_edges: Vec<(String, String)> = doc
        .links
        .values()
        .filter(|l| matches!(l.kind, LinkKind::Flow { .. }) && !l.muted)
        .map(|l| (l.from.card_id().to_string(), l.to.card_id().to_string()))
        .collect();

    let sizes: BTreeMap<String, (f64, f64)> = target_ids
        .iter()
        .map(|id| {
            let c = &doc.cards[id];
            (id.clone(), (c.bounds.width, effective_card_height(c)))
        })
        .collect();

    let is_subset = selected_ids.map(|s| s.len() >= 2).unwrap_or(false);
    let anchor_x = target_ids
        .iter()
        .map(|id| doc.cards[id].bounds.x)
        .fold(f64::INFINITY, f64::min);
    let anchor_y = target_ids
        .iter()
        .map(|id| doc.cards[id].bounds.y)
        .fold(f64::INFINITY, f64::min);

    // Group by primary subsystem tag for whole-workspace organization when >= 2 subsystems exist
    let mut by_sub: BTreeMap<String, Vec<String>> = BTreeMap::new();
    if !is_subset {
        for id in &target_ids {
            let tag = doc.cards[id]
                .tags
                .first()
                .cloned()
                .unwrap_or_else(|| "_ungrouped".to_string());
            by_sub.entry(tag).or_default().push(id.clone());
        }
    }

    let mut final_pos: BTreeMap<String, (f64, f64)> = BTreeMap::new();

    let tagged_sub_count = by_sub.keys().filter(|k| k.as_str() != "_ungrouped").count();
    if !is_subset && tagged_sub_count >= 2 {
        // 1. Lay out each subsystem internally
        let mut sub_layouts: BTreeMap<String, BTreeMap<String, (f64, f64)>> = BTreeMap::new();
        let mut sub_sizes: BTreeMap<String, (f64, f64)> = BTreeMap::new();
        for (tag, ids) in &by_sub {
            let (pos, w, h) =
                layout_subgraph(ids, &flow_edges, &sizes, CARD_GAP_X, CARD_GAP_Y, true);
            sub_layouts.insert(tag.clone(), pos);
            sub_sizes.insert(tag.clone(), (w, h));
        }

        // 2. Macro-layout the subsystems themselves using cross-subsystem flow links
        let card_to_sub: BTreeMap<&str, &str> = by_sub
            .iter()
            .flat_map(|(tag, ids)| ids.iter().map(move |id| (id.as_str(), tag.as_str())))
            .collect();
        let sub_edges: Vec<(String, String)> = flow_edges
            .iter()
            .filter_map(|(u, v)| {
                let su = card_to_sub.get(u.as_str())?;
                let sv = card_to_sub.get(v.as_str())?;
                if su != sv {
                    Some(((*su).to_string(), (*sv).to_string()))
                } else {
                    None
                }
            })
            .collect();
        let sub_ids: Vec<String> = by_sub.keys().cloned().collect();
        let (sub_origins, _, _) = layout_subgraph(
            &sub_ids,
            &sub_edges,
            &sub_sizes,
            SUBSYSTEM_GAP_X,
            SUBSYSTEM_GAP_Y,
            false,
        );

        let origin_x = 60.0;
        let origin_y = 70.0;
        for (tag, local_map) in sub_layouts {
            let (sx, sy) = sub_origins.get(&tag).copied().unwrap_or((0.0, 0.0));
            for (cid, (lx, ly)) in local_map {
                final_pos.insert(cid, (origin_x + sx + lx, origin_y + sy + ly));
            }
        }
    } else {
        let (local_map, _, _) =
            layout_subgraph(&target_ids, &flow_edges, &sizes, CARD_GAP_X, CARD_GAP_Y, true);
        let ox = if is_subset && anchor_x.is_finite() {
            anchor_x.round()
        } else {
            60.0
        };
        let oy = if is_subset && anchor_y.is_finite() {
            anchor_y.round()
        } else {
            70.0
        };
        for (cid, (lx, ly)) in local_map {
            final_pos.insert(cid, (ox + lx, oy + ly));
        }
    }

    target_ids
        .into_iter()
        .filter_map(|id| {
            let (nx, ny) = final_pos.get(&id).copied()?;
            let c = &doc.cards[&id];
            Some((
                id,
                Rect {
                    x: nx,
                    y: ny,
                    width: c.bounds.width,
                    height: c.bounds.height,
                },
            ))
        })
        .collect()
}

/// Builds an atomic, 1-step Undoable `CommandBatch` moving cards into their organized layout.
pub fn build_auto_organize_batch(
    doc: &Document,
    selected_ids: Option<&[CardId]>,
) -> CommandBatch {
    let moves = compute_auto_layout(doc, selected_ids);
    let summary = match selected_ids {
        Some(sel) if sel.len() >= 2 => format!("Organize {} selected cards", sel.len()),
        _ => "Auto-organize workspace layout".to_string(),
    };
    CommandBatch {
        expected_revision: doc.revision,
        summary: Some(summary),
        commands: if moves.is_empty() {
            Vec::new()
        } else {
            vec![Command::MoveCards {
                moves: moves
                    .into_iter()
                    .map(|(card_id, bounds)| CardMove {
                        card_id,
                        x: bounds.x,
                        y: bounds.y,
                        width: None,
                        height: None,
                    })
                    .collect(),
            }]
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{Link, LinkAnchor, PlaneState};

    fn dummy_card(id: &str, tag: &str, x: f64, y: f64) -> Card {
        Card {
            id: id.to_string(),
            name: id.to_string(),
            revision: 0,
            bounds: Rect {
                x,
                y,
                width: 280.0,
                height: 140.0,
            },
            planes: [
                PlaneState { visible: true, opacity: 1.0 },
                PlaneState { visible: true, opacity: 1.0 },
                PlaneState { visible: true, opacity: 1.0 },
            ],
            tags: vec![tag.to_string()],
            muted: false,
            count: 1.0,
            active_count: None,
            parent_id: None,
            visual: None,
            model: None,
            data: None,
            markup: Vec::new(),
            metadata: BTreeMap::new(),
        }
    }

    fn flow(id: &str, from: &str, to: &str) -> Link {
        Link {
            id: id.to_string(),
            from: LinkAnchor::Symbol {
                card_id: from.to_string(),
                symbol: "out".to_string(),
            },
            to: LinkAnchor::Symbol {
                card_id: to.to_string(),
                symbol: "in".to_string(),
            },
            kind: LinkKind::Flow { label: None },
            muted: false,
            waypoints: Vec::new(),
        }
    }

    #[test]
    fn auto_layout_orders_subsystems_left_to_right_and_folds_long_chains() {
        let mut doc = crate::GraphEngine::new("layout-test").document().clone();
        // Power -> Thermal (4-node chain that should fold into 2x2)
        for id in ["p1", "p2"] {
            doc.cards.insert(id.into(), dummy_card(id, "power", 0.0, 0.0));
        }
        for id in ["t1", "t2", "t3", "t4"] {
            doc.cards.insert(id.into(), dummy_card(id, "thermal", 0.0, 0.0));
        }
        doc.links.insert("l1".into(), flow("l1", "p1", "p2"));
        doc.links.insert("l2".into(), flow("l2", "p2", "t1"));
        doc.links.insert("l3".into(), flow("l3", "t1", "t2"));
        doc.links.insert("l4".into(), flow("l4", "t2", "t3"));
        doc.links.insert("l5".into(), flow("l5", "t3", "t4"));

        let rects: BTreeMap<String, Rect> = compute_auto_layout(&doc, None).into_iter().collect();
        assert_eq!(rects.len(), 6);
        // Power sits strictly left of Thermal with wide gutter
        assert!(rects["p2"].x + rects["p2"].width < rects["t1"].x);
        // 4-node Thermal chain folded into 2 rows (t3/t4 sit below t1/t2)
        assert!(rects["t3"].y > rects["t1"].y);
        // Zero pairwise overlap
        let vals: Vec<&Rect> = rects.values().collect();
        for i in 0..vals.len() {
            for j in (i + 1)..vals.len() {
                let a = vals[i];
                let b = vals[j];
                let overlap = a.x < b.x + b.width
                    && a.x + a.width > b.x
                    && a.y < b.y + b.height
                    && a.y + a.height > b.y;
                assert!(!overlap, "Cards overlap: {a:?} vs {b:?}");
            }
        }
    }

    #[test]
    fn selection_layout_anchors_at_selection_origin() {
        let mut doc = crate::GraphEngine::new("sel-test").document().clone();
        doc.cards.insert("a".into(), dummy_card("a", "power", 500.0, 300.0));
        doc.cards.insert("b".into(), dummy_card("b", "power", 510.0, 310.0));
        doc.cards.insert("c".into(), dummy_card("c", "other", 10.0, 10.0));
        doc.links.insert("l1".into(), flow("l1", "a", "b"));

        let sel = vec!["a".to_string(), "b".to_string()];
        let rects: BTreeMap<String, Rect> = compute_auto_layout(&doc, Some(&sel)).into_iter().collect();
        assert_eq!(rects.len(), 2);
        assert!((rects["a"].x - 500.0).abs() < 1.0);
        assert!(rects["b"].x > rects["a"].x + rects["a"].width);
    }
}
