//! Spatial index (R-tree), point/marquee hit-testing, snap guides, and Bezier wire routing.

use std::collections::BTreeMap;

use manifold_protocol::{Document, Edge, Node, NodeId, NodeKind, PortDirection, Rect};
pub use manifold_protocol::{Point2D, RoutedWire, SnapResult};
use rstar::{RTree, RTreeObject, AABB};

#[derive(Debug, Clone)]
struct NodeEntry {
    id: NodeId,
    bounds: Rect,
}

impl RTreeObject for NodeEntry {
    type Envelope = AABB<[f64; 2]>;

    fn envelope(&self) -> Self::Envelope {
        AABB::from_corners(
            [self.bounds.x, self.bounds.y],
            [
                self.bounds.x + self.bounds.width.max(0.0),
                self.bounds.y + self.bounds.height.max(0.0),
            ],
        )
    }
}

/// Spatial index over canvas nodes for sub-millisecond hit-testing and viewport culling.
#[derive(Debug, Clone)]
pub struct SpatialIndex {
    tree: RTree<NodeEntry>,
}

impl SpatialIndex {
    pub fn from_document(doc: &Document) -> Self {
        Self::from_nodes(&doc.nodes)
    }

    pub fn from_nodes(nodes: &BTreeMap<NodeId, Node>) -> Self {
        let entries: Vec<NodeEntry> = nodes
            .values()
            .filter(|n| {
                n.bounds.x.is_finite()
                    && n.bounds.y.is_finite()
                    && n.bounds.width.is_finite()
                    && n.bounds.height.is_finite()
            })
            .map(|n| NodeEntry {
                id: n.id.clone(),
                bounds: n.bounds,
            })
            .collect();
        Self {
            tree: RTree::bulk_load(entries),
        }
    }

    /// Return all node IDs whose bounding box contains `(x, y)`.
    pub fn hit_test_point(&self, x: f64, y: f64) -> Vec<NodeId> {
        if !x.is_finite() || !y.is_finite() {
            return Vec::new();
        }
        let pt = AABB::from_point([x, y]);
        self.tree
            .locate_in_envelope_intersecting(&pt)
            .map(|e| e.id.clone())
            .collect()
    }

    /// Return all node IDs intersecting `rect` (used for marquee selection and viewport culling).
    pub fn query_rect(&self, rect: Rect) -> Vec<NodeId> {
        if !rect.x.is_finite()
            || !rect.y.is_finite()
            || !rect.width.is_finite()
            || !rect.height.is_finite()
        {
            return Vec::new();
        }
        let x1 = rect.x.min(rect.x + rect.width);
        let x2 = rect.x.max(rect.x + rect.width);
        let y1 = rect.y.min(rect.y + rect.height);
        let y2 = rect.y.max(rect.y + rect.height);
        let env = AABB::from_corners([x1, y1], [x2, y2]);
        self.tree
            .locate_in_envelope_intersecting(&env)
            .map(|e| e.id.clone())
            .collect()
    }
}

/// Compute smooth cubic Bezier geometry and flow-pill midpoint for a wire between two ports.
pub fn route_wire(
    edge_id: impl Into<String>,
    from_bounds: Rect,
    from_port_idx: usize,
    from_port_count: usize,
    to_bounds: Rect,
    to_port_idx: usize,
    to_port_count: usize,
) -> RoutedWire {
    let start = port_anchor(from_bounds, PortDirection::Out, from_port_idx, from_port_count);
    let end = port_anchor(to_bounds, PortDirection::In, to_port_idx, to_port_count);
    let dx = (end.x - start.x).abs();
    let handle = (dx * 0.45).clamp(48.0, 220.0);
    let cp1 = Point2D {
        x: start.x + handle,
        y: start.y,
    };
    let cp2 = Point2D {
        x: end.x - handle,
        y: end.y,
    };
    // Cubic Bezier at t = 0.5
    let midpoint = Point2D {
        x: 0.125 * start.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * end.x,
        y: 0.125 * start.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * end.y,
    };
    RoutedWire {
        edge_id: edge_id.into(),
        start,
        cp1,
        cp2,
        end,
        midpoint,
    }
}

pub fn port_anchor(bounds: Rect, direction: PortDirection, idx: usize, count: usize) -> Point2D {
    let x = match direction {
        PortDirection::In => bounds.x,
        PortDirection::Out => bounds.x + bounds.width,
    };
    let header_offset = 44.0_f64.min(bounds.height * 0.3);
    let usable_h = (bounds.height - header_offset - 16.0).max(16.0);
    let step = usable_h / (count.max(1) as f64 + 1.0);
    let y = bounds.y + header_offset + step * (idx as f64 + 1.0);
    Point2D { x, y }
}

/// Route all `Edge::Wire` edges in a `Document`.
pub fn route_all_wires(doc: &Document) -> Vec<RoutedWire> {
    let mut out = Vec::new();
    for edge in doc.edges.values() {
        let Edge::Wire {
            id,
            from_node,
            from_port,
            to_node,
            to_port,
            ..
        } = edge
        else {
            continue;
        };
        let (Some(src), Some(dst)) = (doc.nodes.get(from_node), doc.nodes.get(to_node)) else {
            continue;
        };
        let (from_idx, from_cnt) = port_index_in_dir(src, from_port, PortDirection::Out);
        let (to_idx, to_cnt) = port_index_in_dir(dst, to_port, PortDirection::In);
        out.push(route_wire(
            id.clone(),
            src.bounds,
            from_idx,
            from_cnt,
            dst.bounds,
            to_idx,
            to_cnt,
        ));
    }
    out
}

fn port_index_in_dir(node: &Node, port_id: &str, dir: PortDirection) -> (usize, usize) {
    if let NodeKind::Block { ports, .. } = &node.kind {
        let matching: Vec<&str> = ports
            .iter()
            .filter(|p| p.direction == dir)
            .map(|p| p.id.as_str())
            .collect();
        let idx = matching.iter().position(|&id| id == port_id).unwrap_or(0);
        return (idx, matching.len().max(1));
    }
    (0, 1)
}

/// Snap a dragged rectangle to grid increments (when `grid > 0`).
pub fn snap_to_grid(x: f64, y: f64, grid: f64) -> SnapResult {
    if grid <= 0.0 || !grid.is_finite() {
        return SnapResult {
            x,
            y,
            snapped_x: false,
            snapped_y: false,
        };
    }
    let sx = (x / grid).round() * grid;
    let sy = (y / grid).round() * grid;
    SnapResult {
        x: sx,
        y: sy,
        snapped_x: (sx - x).abs() > 1e-9,
        snapped_y: (sy - y).abs() > 1e-9,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{Lens, Port, Variant, VariantFidelity};

    #[test]
    fn rtree_hit_test_and_marquee_query() {
        let mut nodes = BTreeMap::new();
        nodes.insert(
            "a".into(),
            Node {
                id: "a".into(),
                parent_id: None,
                name: "A".into(),
                revision: 1,
                bounds: Rect {
                    x: 100.0,
                    y: 100.0,
                    width: 200.0,
                    height: 150.0,
                },
                lens: Lens::Source,
                markup: vec![],
                metadata: BTreeMap::new(),
                kind: NodeKind::Sketch { marks: vec![] },
            },
        );
        nodes.insert(
            "b".into(),
            Node {
                id: "b".into(),
                parent_id: None,
                name: "B".into(),
                revision: 1,
                bounds: Rect {
                    x: 500.0,
                    y: 100.0,
                    width: 200.0,
                    height: 150.0,
                },
                lens: Lens::Source,
                markup: vec![],
                metadata: BTreeMap::new(),
                kind: NodeKind::Sketch { marks: vec![] },
            },
        );

        let index = SpatialIndex::from_nodes(&nodes);
        assert_eq!(index.hit_test_point(150.0, 150.0), vec!["a".to_string()]);
        assert!(index.hit_test_point(400.0, 150.0).is_empty());
        let marquee = index.query_rect(Rect {
            x: 0.0,
            y: 0.0,
            width: 600.0,
            height: 400.0,
        });
        assert_eq!(marquee.len(), 2);
    }

    #[test]
    fn bezier_wire_routing_produces_valid_endpoints_and_midpoint() {
        let routed = route_wire(
            "w1",
            Rect {
                x: 100.0,
                y: 100.0,
                width: 200.0,
                height: 160.0,
            },
            0,
            1,
            Rect {
                x: 500.0,
                y: 100.0,
                width: 200.0,
                height: 160.0,
            },
            0,
            1,
        );
        assert_eq!(routed.start.x, 300.0);
        assert_eq!(routed.end.x, 500.0);
        assert_eq!(routed.midpoint.x, 400.0);
        assert_eq!(routed.start.y, routed.end.y);

        // Verify port_index_in_dir works on Block nodes
        let block = Node {
            id: "blk".into(),
            parent_id: None,
            name: "Blk".into(),
            revision: 1,
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: 200.0,
                height: 160.0,
            },
            lens: Lens::Source,
            markup: vec![],
            metadata: BTreeMap::new(),
            kind: NodeKind::Block {
                ports: vec![
                    Port {
                        id: "in1".into(),
                        name: "x".into(),
                        direction: PortDirection::In,
                        unit: "W".into(),
                        rollup: None,
                    },
                    Port {
                        id: "out1".into(),
                        name: "y".into(),
                        direction: PortDirection::Out,
                        unit: "W".into(),
                        rollup: None,
                    },
                    Port {
                        id: "out2".into(),
                        name: "z".into(),
                        direction: PortDirection::Out,
                        unit: "kg".into(),
                        rollup: None,
                    },
                ],
                variants: vec![Variant {
                    id: "v1".into(),
                    name: "V1".into(),
                    fidelity: VariantFidelity::Budget,
                    lines: vec![],
                    note: None,
                }],
                active_variant: "v1".into(),
                iterative: false,
            },
        };
        assert_eq!(port_index_in_dir(&block, "out2", PortDirection::Out), (1, 2));
    }
}
