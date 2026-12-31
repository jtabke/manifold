//! Spatial index (R-tree), point/marquee hit-testing, snap guides, and Bezier link routing
//! for `Card + Link` documents.

use std::collections::BTreeMap;

use manifold_protocol::{Card, CardId, Document, LinkAnchor, Rect, VisualLayer};
pub use manifold_protocol::{Point2D, RoutedLink, SnapResult};
use rstar::{RTree, RTreeObject, AABB};

/// Effective visual card height matching `renderer.ts` (`computeCardHeight`) and `layout.rs`
/// so tall equation/tab/view/CSV cards have zero unclickable dead zones at the bottom.
pub fn effective_card_height(card: &Card) -> f64 {
    let mut h = 42.0_f64;
    if let Some(model) = &card.model {
        if model.tabs.len() > 1 {
            h += 25.0;
        }
        if let Some(tab) = model
            .tabs
            .iter()
            .find(|t| t.id == model.active_tab)
            .or_else(|| model.tabs.first())
        {
            h += (tab.lines.len() as f64) * 25.0 + 16.0;
        }
    } else if matches!(card.visual, Some(VisualLayer::View { .. })) {
        h += 160.0;
    } else if card.data.is_some() {
        h += 24.0;
    }
    card.bounds.height.max(h)
}

#[derive(Debug, Clone)]
struct CardEntry {
    id: CardId,
    bounds: Rect,
}

impl RTreeObject for CardEntry {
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

#[derive(Debug, Clone)]
pub struct SpatialIndex {
    tree: RTree<CardEntry>,
}

impl SpatialIndex {
    pub fn from_document(doc: &Document) -> Self {
        Self::from_cards(&doc.cards)
    }

    pub fn from_cards(cards: &BTreeMap<CardId, Card>) -> Self {
        let entries: Vec<CardEntry> = cards
            .values()
            .filter(|c| {
                c.bounds.x.is_finite()
                    && c.bounds.y.is_finite()
                    && c.bounds.width.is_finite()
                    && c.bounds.height.is_finite()
            })
            .map(|c| CardEntry {
                id: c.id.clone(),
                bounds: Rect {
                    x: c.bounds.x,
                    y: c.bounds.y,
                    width: c.bounds.width,
                    height: effective_card_height(c),
                },
            })
            .collect();
        Self {
            tree: RTree::bulk_load(entries),
        }
    }

    pub fn hit_test_point(&self, x: f64, y: f64) -> Vec<CardId> {
        if !x.is_finite() || !y.is_finite() {
            return Vec::new();
        }
        let pt = AABB::from_point([x, y]);
        self.tree
            .locate_in_envelope_intersecting(&pt)
            .map(|e| e.id.clone())
            .collect()
    }

    pub fn query_rect(&self, rect: Rect) -> Vec<CardId> {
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

/// Route all `Link`s in a `Document` as smooth cubic Beziers (respecting anchor geometry).
pub fn route_all_links(doc: &Document) -> Vec<RoutedLink> {
    let mut out = Vec::new();
    for link in doc.links.values() {
        let (Some(src), Some(dst)) = (
            doc.cards.get(link.from.card_id()),
            doc.cards.get(link.to.card_id()),
        ) else {
            continue;
        };
        let start = anchor_point(src, &link.from, true);
        let end = anchor_point(dst, &link.to, false);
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
        let midpoint = Point2D {
            x: 0.125 * start.x + 0.375 * cp1.x + 0.375 * cp2.x + 0.125 * end.x,
            y: 0.125 * start.y + 0.375 * cp1.y + 0.375 * cp2.y + 0.125 * end.y,
        };
        out.push(RoutedLink {
            link_id: link.id.clone(),
            start,
            cp1,
            cp2,
            end,
            midpoint,
        });
    }
    out
}

fn anchor_point(card: &Card, anchor: &LinkAnchor, is_source: bool) -> Point2D {
    let b = card.bounds;
    let eff_h = effective_card_height(card);
    match anchor {
        LinkAnchor::Region { rect, .. } => Point2D {
            x: b.x + (rect[0] + rect[2] * 0.5) * b.width,
            y: b.y + (rect[1] + rect[3] * 0.5) * eff_h,
        },
        _ => Point2D {
            x: if is_source { b.x + b.width } else { b.x },
            y: b.y + eff_h * 0.5,
        },
    }
}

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
    use manifold_protocol::default_planes;

    #[test]
    fn rtree_hit_test_and_marquee_query() {
        let mut cards = BTreeMap::new();
        cards.insert(
            "a".into(),
            Card {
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
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: None,
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        let index = SpatialIndex::from_cards(&cards);
        assert_eq!(index.hit_test_point(150.0, 150.0), vec!["a".to_string()]);
        assert!(index.hit_test_point(f64::NAN, 150.0).is_empty());
    }

    #[test]
    fn tall_equation_card_is_hittable_and_selectable_to_bottom_edge() {
        use manifold_protocol::{DataLayer, ModelLayer, Tab, TabFidelity, ViewKind};

        let lines: Vec<String> = (1..=16).map(|i| format!("x_{i} = {i} W")).collect();
        let mut cards = BTreeMap::new();
        cards.insert(
            "tall".into(),
            Card {
                id: "tall".into(),
                parent_id: None,
                name: "Tall Solver".into(),
                revision: 1,
                bounds: Rect {
                    x: 50.0,
                    y: 40.0,
                    width: 280.0,
                    height: 140.0, // stored bounds shorter than 16 equations
                },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    tabs: vec![
                        Tab {
                            id: "t1".into(),
                            name: "Main".into(),
                            fidelity: TabFidelity::Equations,
                            lines,
                            note: None,
                        },
                        Tab {
                            id: "t2".into(),
                            name: "Alt".into(),
                            fidelity: TabFidelity::Equations,
                            lines: vec!["x_1 = 2 W".into()],
                            note: None,
                        },
                    ],
                    active_tab: "t1".into(),
                    symbols: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        cards.insert(
            "view".into(),
            Card {
                id: "view".into(),
                parent_id: None,
                name: "Map".into(),
                revision: 1,
                bounds: Rect {
                    x: 500.0,
                    y: 40.0,
                    width: 280.0,
                    height: 80.0,
                },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: Some(VisualLayer::View {
                    view_kind: ViewKind::Blueprint2D,
                }),
                model: None,
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        cards.insert(
            "csv".into(),
            Card {
                id: "csv".into(),
                parent_id: None,
                name: "Catalog".into(),
                revision: 1,
                bounds: Rect {
                    x: 900.0,
                    y: 40.0,
                    width: 240.0,
                    height: 40.0,
                },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: None,
                data: Some(DataLayer {
                    asset: String::new(),
                    columns: vec![],
                    inline_csv: Some("part,mass\nA,1\n".into()),
                    key_column: None,
                }),
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        // Expected tall card height: 42 (header) + 25 (2 tabs) + 16*25 + 16 = 483
        let tall_h = effective_card_height(&cards["tall"]);
        assert_eq!(tall_h, 483.0);

        let index = SpatialIndex::from_cards(&cards);
        // Point near the very bottom of the 16-equation card (y = 40 + 475 = 515) MUST hit!
        assert_eq!(
            index.hit_test_point(180.0, 515.0),
            vec!["tall".to_string()]
        );
        // Just past the bottom edge (y = 40 + 485 = 525) must NOT hit.
        assert!(index.hit_test_point(180.0, 525.0).is_empty());
        // Marquee intersecting only the bottom slice of the tall card MUST select it.
        assert_eq!(
            index.query_rect(Rect {
                x: 40.0,
                y: 490.0,
                width: 300.0,
                height: 30.0,
            }),
            vec!["tall".to_string()]
        );
        // View card without tall explicit bounds still covers view area (42 + 160 = 202)
        assert_eq!(
            index.hit_test_point(600.0, 230.0),
            vec!["view".to_string()]
        );
        // Compact CSV data card covers header + badge height (42 + 24 = 66)
        assert_eq!(
            index.hit_test_point(1000.0, 100.0),
            vec!["csv".to_string()]
        );
    }
}
