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
            cards,
            links,
            cases: doc.cases.clone(),
            active_cases: doc.active_cases.clone(),
            assets: doc.assets.clone(),
            metadata: doc.metadata.clone(),
        }
    }

    fn to_doc(&self, id: DocId, revision: RevId) -> Document {
        Document {
            id,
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
        let doc_id = self.document.id.clone();
        self.document = prev_shared.to_doc(doc_id, rev);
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
        let doc_id = self.document.id.clone();
        self.document = next_shared.to_doc(doc_id, rev);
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
    for id in doc.cards.keys().chain(doc.links.keys()) {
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
}
