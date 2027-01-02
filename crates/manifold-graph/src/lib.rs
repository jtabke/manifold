//! Unified Manifold v2 graph engine (`Card` + `Link` + `Case`):
//! atomic CommandBatch transactions, Arc-shared 1-step Undo/Redo,
//! upstream/downstream impact queries, content-addressed assets, and `.manifold` v2 archive I/O.

pub mod archive;
pub mod commands;
pub mod layout;

pub use archive::{
    is_canonical_json_bytes, read_archive, read_canonical_json, write_archive, write_canonical_json,
};

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::Arc;

use manifold_protocol::{
    AssetHash, AssetMeta, Card, CardId, Case, CaseId, CaseKind, CaseStatus, CommandBatch, DocId,
    Document, ImpactGraph, Link, LinkId, LinkKind, ProposalDiff, RevId,
};
use sha2::{Digest, Sha256};
use thiserror::Error;

const MAX_UNDO_DEPTH: usize = 256;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum GraphError {
    #[error("Revision conflict: expected {expected}, actual {actual}.")]
    RevisionConflict { expected: RevId, actual: RevId },
    #[error("Card already exists: {0}")]
    DuplicateCard(String),
    #[error("Card not found: {0}")]
    CardNotFound(String),
    #[error("Link already exists: {0}")]
    DuplicateLink(String),
    #[error("Link not found: {0}")]
    LinkNotFound(String),
    #[error("Invalid model on card {card_id}: {reason}")]
    InvalidModel { card_id: String, reason: String },
    #[error("Invalid hierarchy on card {card_id}: {reason}")]
    InvalidHierarchy { card_id: String, reason: String },
    #[error("Invalid link: {0}")]
    InvalidLink(String),
    #[error("Case not found: {0}")]
    CaseNotFound(String),
    #[error("Invalid case operation: {0}")]
    InvalidCase(String),
    #[error("Unknown alias: {0}")]
    UnknownAlias(String),
    #[error("Invalid rectangle on card {card_id}: coordinates must be finite with non-negative dimensions.")]
    InvalidRect { card_id: String },
    #[error("Invalid document operation: {0}")]
    InvalidDocument(String),
    #[error("Archive error: {0}")]
    Archive(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApplyResult {
    pub revision: RevId,
    pub aliases: BTreeMap<String, String>,
    pub diff: ProposalDiff,
    /// True when any card bounds or membership changed (signals R-tree rebuild).
    pub geometry_changed: bool,
}

#[derive(Debug, Clone)]
struct SharedSnapshot {
    id: DocId,
    cards: BTreeMap<CardId, Arc<Card>>,
    links: BTreeMap<LinkId, Arc<Link>>,
    cases: Vec<Case>,
    active_cases: Vec<CaseId>,
    assets: BTreeMap<AssetHash, AssetMeta>,
    metadata: BTreeMap<String, serde_json::Value>,
}

impl SharedSnapshot {
    fn from_doc(doc: &Document, prev: Option<&SharedSnapshot>) -> Self {
        let cards = doc
            .cards
            .iter()
            .map(|(id, card)| {
                let arc = prev
                    .and_then(|p| p.cards.get(id))
                    .filter(|existing| existing.as_ref() == card)
                    .cloned()
                    .unwrap_or_else(|| Arc::new(card.clone()));
                (id.clone(), arc)
            })
            .collect();
        let links = doc
            .links
            .iter()
            .map(|(id, link)| {
                let arc = prev
                    .and_then(|p| p.links.get(id))
                    .filter(|existing| existing.as_ref() == link)
                    .cloned()
                    .unwrap_or_else(|| Arc::new(link.clone()));
                (id.clone(), arc)
            })
            .collect();
        Self {
            id: doc.id.clone(),
            cards,
            links,
            cases: doc.cases.clone(),
            active_cases: doc.active_cases.clone(),
            assets: doc.assets.clone(),
            metadata: doc.metadata.clone(),
        }
    }

    fn to_doc(&self, revision: RevId) -> Document {
        Document {
            id: self.id.clone(),
            revision,
            cards: self
                .cards
                .iter()
                .map(|(k, v)| (k.clone(), (**v).clone()))
                .collect(),
            links: self
                .links
                .iter()
                .map(|(k, v)| (k.clone(), (**v).clone()))
                .collect(),
            cases: self.cases.clone(),
            active_cases: self.active_cases.clone(),
            assets: self.assets.clone(),
            metadata: self.metadata.clone(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct GraphEngine {
    document: Document,
    current_shared: SharedSnapshot,
    assets: BTreeMap<AssetHash, Vec<u8>>,
    undo_stack: Vec<SharedSnapshot>,
    redo_stack: Vec<SharedSnapshot>,
    next_seq: u64,
    next_revision: RevId,
}

impl GraphEngine {
    pub fn new(doc_id: impl Into<DocId>) -> Self {
        let nominal_id = "nominal".to_string();
        let document = Document {
            id: doc_id.into(),
            revision: 0,
            cards: BTreeMap::new(),
            links: BTreeMap::new(),
            cases: vec![Case {
                id: nominal_id.clone(),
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
            }],
            active_cases: vec![nominal_id],
            assets: BTreeMap::new(),
            metadata: BTreeMap::new(),
        };
        let current_shared = SharedSnapshot::from_doc(&document, None);
        Self {
            document,
            current_shared,
            assets: BTreeMap::new(),
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            next_seq: 1,
            next_revision: 1,
        }
    }

    pub fn from_parts(document: Document, assets: BTreeMap<AssetHash, Vec<u8>>) -> Self {
        let next_seq = max_numeric_id_suffix(&document) + 1;
        let next_revision = document.revision + 1;
        let current_shared = SharedSnapshot::from_doc(&document, None);
        Self {
            document,
            current_shared,
            assets,
            undo_stack: Vec::new(),
            redo_stack: Vec::new(),
            next_seq,
            next_revision,
        }
    }

    pub fn document(&self) -> &Document {
        &self.document
    }

    pub fn revision(&self) -> RevId {
        self.document.revision
    }

    pub fn assets(&self) -> &BTreeMap<AssetHash, Vec<u8>> {
        &self.assets
    }

    pub fn get_asset(&self, hash: &str) -> Option<&[u8]> {
        self.assets.get(hash).map(Vec::as_slice)
    }

    pub fn put_asset(
        &mut self,
        bytes: Vec<u8>,
        mime: impl Into<String>,
        filename: Option<String>,
    ) -> AssetHash {
        let hash = sha256_hex(&bytes);
        let byte_len = bytes.len() as u64;
        self.assets.insert(hash.clone(), bytes);
        let meta = AssetMeta {
            hash: hash.clone(),
            mime: mime.into(),
            byte_len,
            filename,
        };
        self.document.assets.insert(hash.clone(), meta.clone());
        self.current_shared.assets.insert(hash.clone(), meta);
        hash
    }

    pub fn simulate_batch(
        &self,
        batch: &CommandBatch,
    ) -> Result<(Document, ApplyResult), GraphError> {
        let mut seq = self.next_seq;
        commands::execute_batch(&self.document, batch, self.next_revision, &mut seq)
    }

    pub fn apply_batch(&mut self, batch: &CommandBatch) -> Result<ApplyResult, GraphError> {
        let mut seq = self.next_seq;
        let (candidate, result) =
            commands::execute_batch(&self.document, batch, self.next_revision, &mut seq)?;
        self.next_seq = seq;
        self.next_revision += 1;
        let next_shared = SharedSnapshot::from_doc(&candidate, Some(&self.current_shared));
        let prev_shared = std::mem::replace(&mut self.current_shared, next_shared);
        self.document = candidate;
        self.undo_stack.push(prev_shared);
        if self.undo_stack.len() > MAX_UNDO_DEPTH {
            self.undo_stack.remove(0);
        }
        self.redo_stack.clear();
        Ok(result)
    }

    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    pub fn undo(&mut self) -> bool {
        let Some(prev_shared) = self.undo_stack.pop() else {
            return false;
        };
        let rev = self.next_revision;
        self.next_revision += 1;
        self.document = prev_shared.to_doc(rev);
        let current_shared = std::mem::replace(&mut self.current_shared, prev_shared);
        self.redo_stack.push(current_shared);
        true
    }

    pub fn redo(&mut self) -> bool {
        let Some(next_shared) = self.redo_stack.pop() else {
            return false;
        };
        let rev = self.next_revision;
        self.next_revision += 1;
        self.document = next_shared.to_doc(rev);
        let current_shared = std::mem::replace(&mut self.current_shared, next_shared);
        self.undo_stack.push(current_shared);
        true
    }

    /// Compute full upstream & downstream causal cones for NX-style cross-highlighting and Focus mode.
    pub fn impact_graph(&self, focus_card_id: &str) -> ImpactGraph {
        impact_graph_for_doc(&self.document, focus_card_id)
    }

    pub fn save_archive(&self) -> Result<Vec<u8>, GraphError> {
        archive::write_archive(&self.document, &self.assets)
    }

    pub fn load_archive(bytes: &[u8]) -> Result<Self, GraphError> {
        let (document, assets) = archive::read_archive(bytes)?;
        Ok(Self::from_parts(document, assets))
    }

    pub fn save_canonical_json(&self) -> Result<String, GraphError> {
        archive::write_canonical_json(&self.document, &self.assets)
    }

    pub fn load_canonical_json(bytes: &[u8]) -> Result<Self, GraphError> {
        let (document, assets) = archive::read_canonical_json(bytes)?;
        Ok(Self::from_parts(document, assets))
    }

    pub fn load_workspace_bytes(bytes: &[u8]) -> Result<Self, GraphError> {
        if archive::is_canonical_json_bytes(bytes) {
            Self::load_canonical_json(bytes)
        } else {
            Self::load_archive(bytes)
        }
    }
}

pub fn impact_graph_for_doc(doc: &Document, focus_card_id: &str) -> ImpactGraph {
    let mut parents: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    let mut children: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for link in doc.links.values() {
        if link.muted {
            continue;
        }
        if matches!(link.kind, LinkKind::Flow { .. } | LinkKind::Provenance { .. }) {
            let from = link.from.card_id();
            let to = link.to.card_id();
            if from != to {
                children.entry(from).or_default().push(to);
                parents.entry(to).or_default().push(from);
            }
        }
    }

    let bfs = |start: &str, adj: &BTreeMap<&str, Vec<&str>>| -> Vec<String> {
        let mut visited = BTreeSet::new();
        let mut queue = VecDeque::new();
        queue.push_back(start);
        while let Some(cur) = queue.pop_front() {
            if let Some(nbrs) = adj.get(cur) {
                for &n in nbrs {
                    if n != start && visited.insert(n.to_string()) {
                        queue.push_back(n);
                    }
                }
            }
        }
        visited.into_iter().collect()
    };

    ImpactGraph {
        focus_card_id: focus_card_id.to_string(),
        upstream: bfs(focus_card_id, &parents),
        downstream: bfs(focus_card_id, &children),
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn max_numeric_id_suffix(doc: &Document) -> u64 {
    let mut max_id = 0u64;
    let extra_ids = doc.cases.iter().flat_map(|case| {
        case.added_cards
            .iter()
            .map(|c| c.id.as_str())
            .chain(case.added_links.iter().map(|l| l.id.as_str()))
    });
    for id in doc
        .cards
        .keys()
        .chain(doc.links.keys())
        .map(String::as_str)
        .chain(extra_ids)
    {
        if let Some((_, suffix)) = id.rsplit_once('-') {
            if let Ok(n) = suffix.parse::<u64>() {
                max_id = max_id.max(n);
            }
        }
    }
    max_id
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{
        default_planes, CardMove, Command, LinkAnchor, ModelLayer, Rect, SemanticChange, Tab,
        TabFidelity,
    };

    fn make_card(id: &str, name: &str, lines: Vec<&str>) -> Card {
        Card {
            id: id.to_string(),
            parent_id: None,
            name: name.to_string(),
            revision: 0,
            bounds: Rect {
                x: 80.0,
                y: 80.0,
                width: 260.0,
                height: 160.0,
            },
            planes: default_planes(),
            tags: vec!["power".into()],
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
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        }
    }

    #[test]
    fn card_link_case_lifecycle_impact_and_monotonic_undo() {
        let mut engine = GraphEngine::new("lunar-doc");
        let res = engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add reactor -> bus -> habitat".into()),
                commands: vec![
                    Command::AddCard {
                        card: make_card("", "Kilopower FSP", vec!["P_out = 10 kW"]),
                        alias: Some("fsp".into()),
                    },
                    Command::AddCard {
                        card: make_card("", "Habitat", vec!["P_margin = P_in - 25 kW"]),
                        alias: Some("hab".into()),
                    },
                    Command::AddLink {
                        link: Link {
                            id: "".into(),
                            from: LinkAnchor::Symbol {
                                card_id: "$fsp".into(),
                                symbol: "P_out".into(),
                            },
                            to: LinkAnchor::Symbol {
                                card_id: "$hab".into(),
                                symbol: "P_in".into(),
                            },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: Some("l1".into()),
                    },
                ],
            })
            .unwrap();

        let fsp_id = res.aliases["fsp"].clone();
        let hab_id = res.aliases["hab"].clone();

        let impact = engine.impact_graph(&hab_id);
        assert_eq!(impact.upstream, vec![fsp_id.clone()]);
        assert!(impact.downstream.is_empty());

        // Surgical PatchTabLines does not trigger geometry_changed
        let patch = engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::PatchTabLines {
                    card_id: fsp_id.clone(),
                    tab_id: "default".into(),
                    lines: vec!["P_out = 12 kW".into()],
                }],
            })
            .unwrap();
        assert!(!patch.geometry_changed);
        assert!(patch
            .diff
            .semantic_changes
            .iter()
            .any(|c| matches!(c, SemanticChange::LinesChanged { .. })));

        // MoveCards sets geometry_changed
        let mv = engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::MoveCards {
                    moves: vec![CardMove {
                        card_id: fsp_id.clone(),
                        x: 200.0,
                        y: 120.0,
                        width: None,
                        height: None,
                    }],
                }],
            })
            .unwrap();
        assert!(mv.geometry_changed);

        // Undo keeps revision strictly monotonic
        let rev_before = engine.revision();
        assert!(engine.undo());
        assert_eq!(engine.revision(), rev_before + 1);
        assert_eq!(engine.document().cards[&fsp_id].bounds.x, 80.0);

        // Archive roundtrip
        let saved = engine.save_archive().unwrap();
        let reopened = GraphEngine::load_archive(&saved).unwrap();
        assert_eq!(reopened.document(), engine.document());
    }

    #[test]
    fn canonical_json_deterministic_roundtrip_assets_and_validation() {
        let mut engine = GraphEngine::new("git-diff-doc");
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add two cards".into()),
                commands: vec![
                    Command::AddCard {
                        card: make_card("c-b", "Module B", vec!["y = 2 m"]),
                        alias: None,
                    },
                    Command::AddCard {
                        card: make_card("c-a", "Module A", vec!["x = 1 m"]),
                        alias: None,
                    },
                ],
            })
            .unwrap();

        // 1. Deterministic output, trailing newline, and "assets" omitted when empty
        let json1 = engine.save_canonical_json().unwrap();
        let json2 = engine.save_canonical_json().unwrap();
        assert_eq!(json1, json2);
        assert!(json1.ends_with('\n'));
        let parsed: serde_json::Value = serde_json::from_str(&json1).unwrap();
        assert_eq!(parsed["format"], "manifold-json-v2");
        assert_eq!(parsed["version"], 2);
        assert!(
            parsed.get("assets").is_none(),
            "top-level empty assets map should be omitted:\n{json1}"
        );

        let reopened = GraphEngine::load_canonical_json(json1.as_bytes()).unwrap();
        assert_eq!(reopened.document(), engine.document());
        assert!(reopened.assets().is_empty());

        // Auto-detection handles both canonical JSON and ZIP
        let auto_json = GraphEngine::load_workspace_bytes(json1.as_bytes()).unwrap();
        assert_eq!(auto_json.document(), engine.document());
        let zip_bytes = engine.save_archive().unwrap();
        let auto_zip = GraphEngine::load_workspace_bytes(&zip_bytes).unwrap();
        assert_eq!(auto_zip.document(), engine.document());

        // 2. Binary asset round-trip (with all byte values 0..=255) + unreferenced asset GC
        let binary_blob: Vec<u8> = (0u8..=255u8).collect();
        let ref_hash = engine.put_asset(
            binary_blob.clone(),
            "application/octet-stream",
            Some("curve.bin".into()),
        );
        let _unreferenced_hash = engine.put_asset(b"orphan".to_vec(), "text/plain", None);
        let mut media_card = make_card("c-media", "Media Card", vec!["k = 3"]);
        media_card.visual = Some(manifold_protocol::VisualLayer::Media {
            asset: ref_hash.clone(),
            mime: "application/octet-stream".into(),
            natural_w: 16,
            natural_h: 16,
        });
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Attach binary asset".into()),
                commands: vec![Command::AddCard {
                    card: media_card,
                    alias: None,
                }],
            })
            .unwrap();

        let json_with_asset = engine.save_canonical_json().unwrap();
        assert!(json_with_asset.contains(&ref_hash));
        let reopened_asset = GraphEngine::load_canonical_json(json_with_asset.as_bytes()).unwrap();
        assert_eq!(reopened_asset.assets().len(), 1);
        assert_eq!(reopened_asset.get_asset(&ref_hash), Some(binary_blob.as_slice()));

        // 3. Reject corrupted asset hash
        let tampered = json_with_asset.replace("AAEC", "AAED");
        assert!(read_canonical_json(tampered.as_bytes()).is_err());

        // 4. Reject cyclic parent_id chain via validate_loaded_document
        let mut cyclic_doc = engine.document().clone();
        cyclic_doc.cards.get_mut("c-a").unwrap().parent_id = Some("c-b".into());
        cyclic_doc.cards.get_mut("c-b").unwrap().parent_id = Some("c-a".into());
        let cyclic_json = write_canonical_json(&cyclic_doc, engine.assets()).unwrap();
        let cyclic_err = read_canonical_json(cyclic_json.as_bytes()).unwrap_err();
        assert!(
            cyclic_err.to_string().contains("cyclic parent_id"),
            "unexpected error: {cyclic_err}"
        );

        // 5. Reject unsupported format & empty input
        assert!(read_canonical_json(b"").is_err());
        assert!(read_canonical_json(br#"{"format":"wrong","version":2,"document":{}}"#).is_err());
    }

    #[test]
    fn inline_csv_empty_data_asset_roundtrips_and_canonical_json_rounds_noisy_coords() {
        use manifold_protocol::{DataColumn, DataLayer};

        let mut engine = GraphEngine::new("csv-doc");
        let mut csv_card = make_card("c-bom", "BOM Catalog", vec!["m = 1 kg"]);
        csv_card.bounds = Rect {
            x: 142.00000000000003,
            y: -0.0,
            width: 280.123456,
            height: 160.999,
        };
        csv_card.data = Some(DataLayer {
            asset: String::new(),
            columns: vec![
                DataColumn {
                    name: "part".into(),
                    unit: None,
                },
                DataColumn {
                    name: "mass".into(),
                    unit: Some("kg".into()),
                },
            ],
            inline_csv: Some("part,mass\nA-1,1.25\nB-2,2.50\n".into()),
            key_column: Some("part".into()),
        });
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add inline CSV card".into()),
                commands: vec![Command::AddCard {
                    card: csv_card,
                    alias: None,
                }],
            })
            .unwrap();

        // Both ZIP archive and canonical JSON must save & reload cleanly with empty data.asset
        let zip_bytes = engine.save_archive().unwrap();
        let reopened_zip = GraphEngine::load_archive(&zip_bytes).unwrap();
        assert_eq!(
            reopened_zip.document().cards["c-bom"]
                .data
                .as_ref()
                .and_then(|d| d.inline_csv.as_deref()),
            Some("part,mass\nA-1,1.25\nB-2,2.50\n")
        );

        let json_str = engine.save_canonical_json().unwrap();
        let reopened_json = GraphEngine::load_canonical_json(json_str.as_bytes()).unwrap();
        let rb = reopened_json.document().cards["c-bom"].bounds;
        assert_eq!(rb.x, 142.0);
        assert_eq!(rb.y, 0.0);
        assert!(!rb.y.is_sign_negative());
        assert_eq!(rb.width, 280.12);
        assert_eq!(rb.height, 161.0);

        // Non-empty missing data.asset must STILL fail validation!
        let mut bad_doc = engine.document().clone();
        bad_doc.cards.get_mut("c-bom").unwrap().data.as_mut().unwrap().asset =
            "deadbeef0000".into();
        let bad_json = write_canonical_json(&bad_doc, engine.assets()).unwrap();
        assert!(read_canonical_json(bad_json.as_bytes()).is_err());
    }

    #[test]
    fn adopt_case_persists_scoped_and_global_overrides_into_nominal_equations() {
        let mut engine = GraphEngine::new("adopt-test");
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add cards".into()),
                commands: vec![
                    Command::AddCard {
                        card: make_card(
                            "pwr",
                            "Power",
                            vec![
                                "P_out = 10 kW # baseline",
                                "T_amb := 25 °C // room",
                                "P_out <= 30 kW",
                            ],
                        ),
                        alias: None,
                    },
                    Command::AddCard {
                        card: make_card(
                            "sink",
                            "Thermal Sink",
                            vec!["T_j = T_amb + 40 K", "T_j <= 125 °C"],
                        ),
                        alias: None,
                    },
                    Command::AddCard {
                        card: make_card("other", "Unrelated", vec!["mass = 5 kg"]),
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let case = Case {
            id: "hot-upgrade".into(),
            name: "Hot Upgrade".into(),
            status: CaseStatus::Proposed,
            author: Some("agent".into()),
            kind: CaseKind::Overlay,
            overrides: BTreeMap::from([
                ("T_amb".into(), "58 °C".into()),
                ("pwr.P_out".into(), "18 kW".into()),
                ("pwr.eta".into(), "0.94".into()),
            ]),
            tab_selections: BTreeMap::new(),
            muted_cards: Vec::new(),
            muted_gates: BTreeMap::new(),
            active_counts: BTreeMap::new(),
            added_cards: Vec::new(),
            added_links: Vec::new(),
        };
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Stage case".into()),
                commands: vec![Command::UpsertCase { case }],
            })
            .unwrap();

        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Adopt case".into()),
                commands: vec![Command::AdoptCase {
                    case_id: "hot-upgrade".into(),
                }],
            })
            .unwrap();

        // Scoped override replaced literal RHS preserving trailing `#` comment,
        // global override updated `:=` preserving `//` comment, and missing `eta` was appended.
        let pwr_lines = &engine.document().cards["pwr"].model.as_ref().unwrap().tabs[0].lines;
        assert_eq!(
            pwr_lines,
            &vec![
                "P_out = 18 kW # baseline".to_string(),
                "T_amb := 58 °C // room".to_string(),
                "P_out <= 30 kW".to_string(),
                "eta = 0.94".to_string(),
            ]
        );
        // Sink referenced T_amb without assigning it -> global override appended `T_amb = 58 °C`.
        let sink_lines = &engine.document().cards["sink"].model.as_ref().unwrap().tabs[0].lines;
        assert_eq!(
            sink_lines,
            &vec![
                "T_j = T_amb + 40 K".to_string(),
                "T_j <= 125 °C".to_string(),
                "T_amb = 58 °C".to_string(),
            ]
        );
        // Unrelated card was NOT polluted by global T_amb override.
        let other_lines = &engine.document().cards["other"].model.as_ref().unwrap().tabs[0].lines;
        assert_eq!(other_lines, &vec!["mass = 5 kg".to_string()]);
        assert_eq!(
            engine.document().cases.iter().find(|c| c.id == "hot-upgrade").unwrap().status,
            CaseStatus::Adopted
        );
    }

    #[test]
    fn visual_and_layout_edits_preserve_card_revision_while_content_edits_bump_it() {
        use manifold_protocol::{CardPatch, MarkupPoint, MarkupStroke, PlaneState};

        let mut engine = GraphEngine::new("rev-hygiene");
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add source & consumer with provenance".into()),
                commands: vec![
                    Command::AddCard {
                        card: make_card("src", "Datasheet", vec!["P_max = 10 kW"]),
                        alias: None,
                    },
                    Command::AddCard {
                        card: make_card("dst", "Model", vec!["P = 8 kW"]),
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "prov-1".into(),
                            from: LinkAnchor::Card {
                                card_id: "src".into(),
                            },
                            to: LinkAnchor::Card {
                                card_id: "dst".into(),
                            },
                            kind: LinkKind::Provenance {
                                pinned_revision: 0,
                                intent: "datasheet".into(),
                            },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();

        let pinned_rev = engine.document().cards["src"].revision;
        assert_eq!(pinned_rev, 1);

        // Layout & cosmetic operations must bump doc.revision but preserve card.revision!
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Move, retag, planes, markup, rename card".into()),
                commands: vec![
                    Command::MoveCards {
                        moves: vec![CardMove {
                            card_id: "src".into(),
                            x: 320.0,
                            y: 240.0,
                            width: None,
                            height: None,
                        }],
                    },
                    Command::SetTags {
                        card_id: "src".into(),
                        tags: vec!["thermal".into()],
                    },
                    Command::SetPlanes {
                        card_id: "src".into(),
                        planes: [
                            PlaneState { visible: true, opacity: 0.5 },
                            PlaneState { visible: false, opacity: 1.0 },
                            PlaneState { visible: true, opacity: 1.0 },
                        ],
                    },
                    Command::AttachMarkup {
                        card_id: "src".into(),
                        strokes: vec![MarkupStroke {
                            id: "s1".into(),
                            color: "#ff0".into(),
                            width: 2.0,
                            points: vec![
                                MarkupPoint { u: 0.1, v: 0.1 },
                                MarkupPoint { u: 0.5, v: 0.5 },
                            ],
                        }],
                    },
                    Command::ClearMarkup {
                        card_id: "src".into(),
                    },
                    Command::UpdateCard {
                        card_id: "src".into(),
                        patch: CardPatch {
                            name: Some("Datasheet Rev A".into()),
                            parent_id: None,
                            bounds: None,
                            visual: None,
                            model: None,
                            data: None,
                        },
                    },
                ],
            })
            .unwrap();

        assert_eq!(engine.revision(), 2);
        assert_eq!(
            engine.document().cards["src"].revision, pinned_rev,
            "Layout/cosmetic operations must NOT bump card.revision"
        );

        // Content mutation DOES bump card.revision
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Edit equation".into()),
                commands: vec![Command::PatchTabLines {
                    card_id: "src".into(),
                    tab_id: "default".into(),
                    lines: vec!["P_max = 12 kW".into()],
                }],
            })
            .unwrap();
        assert!(engine.document().cards["src"].revision > pinned_rev);
    }

    #[test]
    fn new_commands_set_iterative_rename_symbol_update_link_rename_document() {
        use manifold_protocol::{RollupKind, SymbolMeta, ViewKind, VisualLayer};

        let mut engine = GraphEngine::new("orig-doc");
        let mut map_card = make_card("view-map", "Feasible Map", vec![]);
        map_card.model = None;
        map_card.visual = Some(VisualLayer::View {
            view_kind: ViewKind::FeasibleMap2D {
                x_card: "pwr".into(),
                x_symbol: "C".into(),
                y_card: "sink".into(),
                y_symbol: "R_th".into(),
            },
        });
        let mut plot_card = make_card("view-plot", "Plot", vec![]);
        plot_card.model = None;
        plot_card.visual = Some(VisualLayer::View {
            view_kind: ViewKind::Plot {
                x_symbol: "pwr.C".into(),
                y_symbols: vec!["pwr.C".into(), "sink.T_j".into()],
            },
        });

        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Setup workspace".into()),
                commands: vec![
                    Command::AddCard {
                        card: make_card(
                            "pwr",
                            "Power",
                            vec![
                                "C = 100 uF # capacitance C",
                                "T_amb = 25 °C",
                                "E = 0.5 * C * (12 V)^2",
                                "C <= 500 uF",
                            ],
                        ),
                        alias: None,
                    },
                    Command::AddCard {
                        card: make_card("sink", "Sink", vec!["C_in = 10 uF", "R_th = 1 K/W"]),
                        alias: None,
                    },
                    Command::AddCard {
                        card: map_card,
                        alias: None,
                    },
                    Command::AddCard {
                        card: plot_card,
                        alias: None,
                    },
                    Command::SetSymbolMeta {
                        card_id: "pwr".into(),
                        symbol: "C".into(),
                        meta: SymbolMeta {
                            unit: Some("uF".into()),
                            ..SymbolMeta::default()
                        },
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l-flow".into(),
                            from: LinkAnchor::Symbol {
                                card_id: "pwr".into(),
                                symbol: "C".into(),
                            },
                            to: LinkAnchor::Symbol {
                                card_id: "sink".into(),
                                symbol: "C_in".into(),
                            },
                            kind: LinkKind::Flow { label: None },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::AddLink {
                        link: Link {
                            id: "l-prov".into(),
                            from: LinkAnchor::Card {
                                card_id: "pwr".into(),
                            },
                            to: LinkAnchor::Card {
                                card_id: "sink".into(),
                            },
                            kind: LinkKind::Provenance {
                                pinned_revision: 1,
                                intent: "spec".into(),
                            },
                            muted: false,
                            waypoints: vec![],
                        },
                        alias: None,
                    },
                    Command::UpsertCase {
                        case: Case {
                            id: "alt".into(),
                            name: "Alt".into(),
                            status: CaseStatus::Draft,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([("pwr.C".into(), "220 uF".into())]),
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

        // 1. SetIterative
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Enable iterative".into()),
                commands: vec![Command::SetIterative {
                    card_id: "pwr".into(),
                    iterative: true,
                }],
            })
            .unwrap();
        assert!(engine.document().cards["pwr"].model.as_ref().unwrap().iterative);

        // 2. RenameSymbol `C` -> `C_bus`: preserves `25 °C` unit and `# capacitance C` comment,
        //    cascades to SymbolMeta, LinkAnchor::Symbol, Case.overrides, FeasibleMap2D, and Plot!
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Rename C to C_bus".into()),
                commands: vec![Command::RenameSymbol {
                    card_id: "pwr".into(),
                    old_name: "C".into(),
                    new_name: "C_bus".into(),
                }],
            })
            .unwrap();
        let pwr = &engine.document().cards["pwr"];
        let pwr_model = pwr.model.as_ref().unwrap();
        assert_eq!(
            pwr_model.tabs[0].lines,
            vec![
                "C_bus = 100 uF # capacitance C",
                "T_amb = 25 °C",
                "E = 0.5 * C_bus * (12 V)^2",
                "C_bus <= 500 uF",
            ]
        );
        assert!(!pwr_model.symbols.contains_key("C"));
        assert_eq!(pwr_model.symbols["C_bus"].unit.as_deref(), Some("uF"));
        assert_eq!(
            engine.document().links["l-flow"].from,
            LinkAnchor::Symbol {
                card_id: "pwr".into(),
                symbol: "C_bus".into(),
            }
        );
        let alt_case = engine.document().cases.iter().find(|c| c.id == "alt").unwrap();
        assert!(!alt_case.overrides.contains_key("pwr.C"));
        assert_eq!(
            alt_case.overrides.get("pwr.C_bus").map(String::as_str),
            Some("220 uF")
        );
        assert_eq!(
            engine.document().cards["view-map"].visual,
            Some(VisualLayer::View {
                view_kind: ViewKind::FeasibleMap2D {
                    x_card: "pwr".into(),
                    x_symbol: "C_bus".into(),
                    y_card: "sink".into(),
                    y_symbol: "R_th".into(),
                },
            })
        );
        assert_eq!(
            engine.document().cards["view-plot"].visual,
            Some(VisualLayer::View {
                view_kind: ViewKind::Plot {
                    x_symbol: "pwr.C_bus".into(),
                    y_symbols: vec!["pwr.C_bus".into(), "sink.T_j".into()],
                },
            })
        );

        // 3. UpdateLink: 1-step Provenance re-pin via JSON `"pinnedRevision": null` + bus_op on Flow link
        let current_pwr_rev = engine.document().cards["pwr"].revision;
        assert!(current_pwr_rev > 1);
        let repin_cmd: Command = serde_json::from_str(
            r#"{"op":"updateLink","linkId":"l-prov","pinnedRevision":null}"#,
        )
        .unwrap();
        assert_eq!(
            repin_cmd,
            Command::UpdateLink {
                link_id: "l-prov".into(),
                kind: None,
                from: None,
                to: None,
                bus_op: None,
                pinned_revision: Some(None),
            }
        );
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Re-pin provenance & set flow busOp".into()),
                commands: vec![
                    repin_cmd,
                    Command::UpdateLink {
                        link_id: "l-flow".into(),
                        kind: Some(LinkKind::Flow {
                            label: Some("cap".into()),
                        }),
                        from: None,
                        to: None,
                        bus_op: Some(RollupKind::Max),
                        pinned_revision: None,
                    },
                ],
            })
            .unwrap();
        assert_eq!(
            engine.document().links["l-prov"].kind,
            LinkKind::Provenance {
                pinned_revision: current_pwr_rev,
                intent: "spec".into(),
            }
        );
        assert_eq!(
            engine.document().cards["sink"]
                .model
                .as_ref()
                .unwrap()
                .symbols["C_in"]
                .bus_op,
            Some(RollupKind::Max)
        );

        // 4. RenameDocument (with Undo/Redo and invalid empty rejection)
        assert!(engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::RenameDocument { id: "   ".into() }],
            })
            .is_err());
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Rename doc".into()),
                commands: vec![Command::RenameDocument {
                    id: "  lunar-outpost-v2  ".into(),
                }],
            })
            .unwrap();
        assert_eq!(engine.document().id, "lunar-outpost-v2");
        assert!(engine.undo());
        assert_eq!(engine.document().id, "orig-doc");
        assert!(engine.redo());
        assert_eq!(engine.document().id, "lunar-outpost-v2");
    }

    #[test]
    fn delete_cards_detaches_linked_tabs_and_case_added_links_dedup_is_safe() {
        let mut engine = GraphEngine::new("delete-linked");
        let mut consumer = make_card("dst", "Consumer", vec!["x = 1"]);
        consumer.model.as_mut().unwrap().tabs.push(Tab {
            id: "linked".into(),
            name: "Linked".into(),
            fidelity: TabFidelity::Linked {
                card_id: "src".into(),
            },
            lines: vec!["x = 2".into()],
            note: None,
        });
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add linked cards".into()),
                commands: vec![
                    Command::AddCard {
                        card: make_card("src", "Source", vec!["x = 10"]),
                        alias: None,
                    },
                    Command::AddCard {
                        card: consumer,
                        alias: None,
                    },
                ],
            })
            .unwrap();

        // Deleting `src` must detach `dst`'s TabFidelity::Linked pointer -> TabFidelity::Equations
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Delete src".into()),
                commands: vec![Command::DeleteCards {
                    card_ids: vec!["src".into()],
                }],
            })
            .unwrap();
        let linked_tab = &engine.document().cards["dst"].model.as_ref().unwrap().tabs[1];
        assert_eq!(linked_tab.fidelity, TabFidelity::Equations);

        // Case.added_links dedup in UpsertCase + AdoptCase
        let dup_link = Link {
            id: "al-1".into(),
            from: LinkAnchor::Card { card_id: "dst".into() },
            to: LinkAnchor::Card { card_id: "extra".into() },
            kind: LinkKind::Flow { label: None },
            muted: false,
            waypoints: vec![],
        };
        let dup_link_diff_id = Link {
            id: "al-2".into(),
            ..dup_link.clone()
        };
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Upsert case with duplicate added_links".into()),
                commands: vec![Command::UpsertCase {
                    case: Case {
                        id: "branch".into(),
                        name: "Branch".into(),
                        status: CaseStatus::Draft,
                        author: None,
                        kind: CaseKind::Overlay,
                        overrides: BTreeMap::new(),
                        tab_selections: BTreeMap::new(),
                        muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                        active_counts: BTreeMap::new(),
                        added_cards: vec![make_card("extra", "Extra", vec!["y = 2"])],
                        added_links: vec![dup_link.clone(), dup_link, dup_link_diff_id],
                    },
                }],
            })
            .unwrap();
        let branch = engine.document().cases.iter().find(|c| c.id == "branch").unwrap();
        assert_eq!(branch.added_links.len(), 1);
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Adopt branch twice".into()),
                commands: vec![
                    Command::AdoptCase {
                        case_id: "branch".into(),
                    },
                    Command::AdoptCase {
                        case_id: "branch".into(),
                    },
                ],
            })
            .unwrap();
        assert_eq!(engine.document().links.len(), 1);
    }

    #[test]
    fn hardened_linked_tab_crop_case_and_rename_invariants() {
        use manifold_protocol::{CardPatch, PlaneState, VisualLayer};

        let mut engine = GraphEngine::new("invariants");
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add base cards".into()),
                commands: vec![
                    Command::AddCard {
                        card: make_card(
                            "a",
                            "Alpha",
                            vec![
                                "m = 5 kg # mass m",
                                "m := 6 kg // duplicate shadow",
                                "m_max = m + 10 m + 1e2",
                                "label = \"m and \\\"m\\\"\" + other.m",
                                "fn f(m) = m + 1",
                                "fn g(k) = k + m",
                            ],
                        ),
                        alias: Some("alpha".into()),
                    },
                    Command::AddCard {
                        card: Card {
                            visual: Some(VisualLayer::Crop {
                                source_card: "$alpha".into(),
                                page: 0,
                                rect: [0.1, 0.1, 0.5, 0.5],
                            }),
                            ..make_card("b", "Crop", vec!["y = 1"])
                        },
                        alias: None,
                    },
                ],
            })
            .unwrap();
        assert_eq!(
            engine.document().cards["b"].visual,
            Some(VisualLayer::Crop {
                source_card: "a".into(),
                page: 0,
                rect: [0.1, 0.1, 0.5, 0.5],
            })
        );

        let rev = engine.revision();
        // UpsertTab rejects dangling TabFidelity::Linked and empty tab id
        for bad_cmd in [
            Command::UpsertTab {
                card_id: "b".into(),
                tab: Tab {
                    id: "linked".into(),
                    name: "Bad".into(),
                    fidelity: TabFidelity::Linked {
                        card_id: "missing".into(),
                    },
                    lines: vec![],
                    note: None,
                },
                activate: false,
            },
            Command::UpsertTab {
                card_id: "b".into(),
                tab: Tab {
                    id: "   ".into(),
                    name: "Empty".into(),
                    fidelity: TabFidelity::Equations,
                    lines: vec![],
                    note: None,
                },
                activate: false,
            },
            // UpdateCard rejects self-crop and invalid crop rect
            Command::UpdateCard {
                card_id: "b".into(),
                patch: CardPatch {
                    name: None,
                    parent_id: None,
                    bounds: None,
                    visual: Some(Some(VisualLayer::Crop {
                        source_card: "b".into(),
                        page: 0,
                        rect: [0.0, 0.0, 0.5, 0.5],
                    })),
                    model: None,
                    data: None,
                },
            },
            Command::SetPlanes {
                card_id: "b".into(),
                planes: [
                    PlaneState { visible: true, opacity: 1.5 },
                    PlaneState { visible: true, opacity: 1.0 },
                    PlaneState { visible: true, opacity: 1.0 },
                ],
            },
            Command::UpsertCase {
                case: Case {
                    id: "  ".into(),
                    name: "Empty".into(),
                    status: CaseStatus::Draft,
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
        ] {
            assert!(
                engine
                    .apply_batch(&CommandBatch {
                        expected_revision: rev,
                        summary: None,
                        commands: vec![bad_cmd],
                    })
                    .is_err()
            );
        }

        // Archive validation rejects dangling TabFidelity::Linked and self-crop
        let mut bad_doc = engine.document().clone();
        bad_doc.cards.get_mut("b").unwrap().model.as_mut().unwrap().tabs[0].fidelity =
            TabFidelity::Linked {
                card_id: "ghost".into(),
            };
        let bad_json = write_canonical_json(&bad_doc, engine.assets()).unwrap();
        assert!(read_canonical_json(bad_json.as_bytes()).is_err());

        // AdoptCase deduplicates shadowing assignments and preserves `=` + trailing comment
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![
                    Command::UpsertCase {
                        case: Case {
                            id: "ov".into(),
                            name: "Override".into(),
                            status: CaseStatus::Proposed,
                            author: None,
                            kind: CaseKind::Overlay,
                            overrides: BTreeMap::from([("a.m".into(), "9 kg".into())]),
                            tab_selections: BTreeMap::new(),
                            muted_cards: vec![],
                            muted_gates: BTreeMap::new(),
                            active_counts: BTreeMap::new(),
                            added_cards: vec![],
                            added_links: vec![],
                        },
                    },
                    Command::AdoptCase { case_id: "ov".into() },
                ],
            })
            .unwrap();
        // RenameSymbol `m` -> `m_tot` preserves units, quotes, substrings, member access, and fn param shadowing
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::RenameSymbol {
                    card_id: "a".into(),
                    old_name: "m".into(),
                    new_name: "m_tot".into(),
                }],
            })
            .unwrap();
        assert_eq!(
            engine.document().cards["a"].model.as_ref().unwrap().tabs[0].lines,
            vec![
                "m_tot = 9 kg # mass m",
                "m_max = m_tot + 10 m + 1e2",
                "label = \"m and \\\"m\\\"\" + other.m",
                "fn f(m) = m + 1",
                "fn g(k) = k + m_tot",
            ]
        );
    }

    #[test]
    fn gate_meta_migration_rename_and_archive_asset_gc() {
        use manifold_protocol::{GateMeta, GateTier, Provenance};
        let mut engine = GraphEngine::new("gate-test");
        let asset_hash =
            engine.put_asset(b"bench-csv-bytes".to_vec(), "text/csv", Some("bench.csv".into()));
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![
                    Command::AddCard {
                        card: make_card("c1", "Thermal", vec!["T_j = 100 degC", "T_j <= 125 degC"]),
                        alias: None,
                    },
                    Command::SetGateMeta {
                        card_id: "c1".into(),
                        gate_key: "T_j<=".into(),
                        meta: Some(GateMeta {
                            tier: GateTier::Target,
                            muted: false,
                            provenance: Some(Provenance::Measured {
                                asset: asset_hash.clone(),
                            }),
                            rationale: Some("Lab bench derating".into()),
                        }),
                    },
                ],
            })
            .unwrap();
        assert_eq!(
            engine.document().cards["c1"].model.as_ref().unwrap().gates["T_j<="].tier,
            GateTier::Target
        );

        // Inserting a line above and changing `<=` -> `<` migrates GateMeta cleanly!
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::PatchTabLines {
                    card_id: "c1".into(),
                    tab_id: "default".into(),
                    lines: vec![
                        "# comment inserted above".into(),
                        "T_j = 100 degC".into(),
                        "T_j < 125 degC".into(),
                    ],
                }],
            })
            .unwrap();
        assert!(engine.document().cards["c1"].model.as_ref().unwrap().gates.contains_key("T_j<"));

        // Renaming symbol cascades into GateMeta keys
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::RenameSymbol {
                    card_id: "c1".into(),
                    old_name: "T_j".into(),
                    new_name: "T_junc".into(),
                }],
            })
            .unwrap();
        assert!(engine.document().cards["c1"].model.as_ref().unwrap().gates.contains_key("T_junc<"));

        // Archive round-trip must NOT GC asset referenced only by GateMeta.provenance
        let zip_bytes = engine.save_archive().unwrap();
        let reloaded = GraphEngine::load_archive(&zip_bytes).unwrap();
        assert!(reloaded.document().assets.contains_key(&asset_hash));
    }
}
