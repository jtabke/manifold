//! Unified Manifold v2 graph engine: atomic CommandBatch transactions, Arc-shared 1-step Undo/Redo,
//! content-addressed assets, and forward-compatible non-executable `.manifold` v2 archive I/O.

pub mod archive;
pub mod commands;

use std::collections::BTreeMap;
use std::sync::Arc;

use manifold_protocol::{
    AssetHash, AssetMeta, CommandBatch, Corner, CornerId, Design, DesignId, DocId, Document, Edge,
    EdgeId, Node, NodeId, ProposalDiff, RevId,
};
use sha2::{Digest, Sha256};
use thiserror::Error;

const MAX_UNDO_DEPTH: usize = 256;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum GraphError {
    #[error("Revision conflict: expected {expected}, actual {actual}.")]
    RevisionConflict { expected: RevId, actual: RevId },
    #[error("Node already exists: {0}")]
    DuplicateNode(String),
    #[error("Node not found: {0}")]
    NodeNotFound(String),
    #[error("Edge already exists: {0}")]
    DuplicateEdge(String),
    #[error("Edge not found: {0}")]
    EdgeNotFound(String),
    #[error("Invalid block {node_id}: {reason}")]
    InvalidBlock { node_id: String, reason: String },
    #[error("Invalid hierarchy on node {node_id}: {reason}")]
    InvalidHierarchy { node_id: String, reason: String },
    #[error("Invalid wire: {0}")]
    InvalidWire(String),
    #[error("Invalid derivation: {0}")]
    InvalidDerivation(String),
    #[error("Corner not found: {0}")]
    CornerNotFound(String),
    #[error("Invalid corner operation: {0}")]
    InvalidCorner(String),
    #[error("Design not found: {0}")]
    DesignNotFound(String),
    #[error("Unknown alias: {0}")]
    UnknownAlias(String),
    #[error("Invalid rectangle on node {node_id}: coordinates must be finite with non-negative dimensions.")]
    InvalidRect { node_id: String },
    #[error("Archive error: {0}")]
    Archive(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApplyResult {
    pub revision: RevId,
    pub aliases: BTreeMap<String, String>,
    pub diff: ProposalDiff,
    /// True when any node bounds or node membership changed (signals R-tree rebuild).
    pub geometry_changed: bool,
}

/// Structurally shared history snapshot: unchanged `Node`s (including ink/markup vectors)
/// and `Edge`s share `Arc` pointers across up to 256 Undo/Redo entries.
#[derive(Debug, Clone)]
struct SharedSnapshot {
    nodes: BTreeMap<NodeId, Arc<Node>>,
    edges: BTreeMap<EdgeId, Arc<Edge>>,
    corners: Vec<Corner>,
    active_corner: CornerId,
    designs: BTreeMap<DesignId, Design>,
    assets: BTreeMap<AssetHash, AssetMeta>,
    metadata: BTreeMap<String, serde_json::Value>,
}

impl SharedSnapshot {
    fn from_doc(doc: &Document, prev: Option<&SharedSnapshot>) -> Self {
        let nodes = doc
            .nodes
            .iter()
            .map(|(id, node)| {
                let arc = prev
                    .and_then(|p| p.nodes.get(id))
                    .filter(|existing| existing.as_ref() == node)
                    .cloned()
                    .unwrap_or_else(|| Arc::new(node.clone()));
                (id.clone(), arc)
            })
            .collect();
        let edges = doc
            .edges
            .iter()
            .map(|(id, edge)| {
                let arc = prev
                    .and_then(|p| p.edges.get(id))
                    .filter(|existing| existing.as_ref() == edge)
                    .cloned()
                    .unwrap_or_else(|| Arc::new(edge.clone()));
                (id.clone(), arc)
            })
            .collect();
        Self {
            nodes,
            edges,
            corners: doc.corners.clone(),
            active_corner: doc.active_corner.clone(),
            designs: doc.designs.clone(),
            assets: doc.assets.clone(),
            metadata: doc.metadata.clone(),
        }
    }

    fn to_doc(&self, id: DocId, revision: RevId) -> Document {
        Document {
            id,
            revision,
            nodes: self
                .nodes
                .iter()
                .map(|(k, v)| (k.clone(), (**v).clone()))
                .collect(),
            edges: self
                .edges
                .iter()
                .map(|(k, v)| (k.clone(), (**v).clone()))
                .collect(),
            corners: self.corners.clone(),
            active_corner: self.active_corner.clone(),
            designs: self.designs.clone(),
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
            nodes: BTreeMap::new(),
            edges: BTreeMap::new(),
            corners: vec![Corner {
                id: nominal_id.clone(),
                name: "Nominal".to_string(),
                parent_id: None,
                overrides: BTreeMap::new(),
            }],
            active_corner: nominal_id,
            designs: BTreeMap::new(),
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

    /// Store raw asset bytes under their SHA-256 hex digest and register metadata on the document.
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

    /// Validate and execute a `CommandBatch` on a candidate clone without mutating `self`.
    pub fn simulate_batch(
        &self,
        batch: &CommandBatch,
    ) -> Result<(Document, ApplyResult), GraphError> {
        let mut seq = self.next_seq;
        commands::execute_batch(&self.document, batch, self.next_revision, &mut seq)
    }

    /// Atomically apply a `CommandBatch`, pushing a structurally-shared Undo entry on success.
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

    /// Undo the last committed batch while keeping `document.revision` strictly monotonic.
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

    /// Redo the last undone batch while keeping `document.revision` strictly monotonic.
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

    pub fn save_archive(&self) -> Result<Vec<u8>, GraphError> {
        archive::write_archive(&self.document, &self.assets)
    }

    pub fn load_archive(bytes: &[u8]) -> Result<Self, GraphError> {
        let (document, assets) = archive::read_archive(bytes)?;
        Ok(Self::from_parts(document, assets))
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
    for id in doc
        .nodes
        .keys()
        .chain(doc.edges.keys())
        .chain(doc.designs.keys())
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
        Command, Edge, Lens, Node, NodeKind, NodeMove, Port, PortDirection, Rect, RollupKind,
        SemanticChange, Variant, VariantFidelity,
    };

    fn sample_block(id: &str, name: &str, ports: Vec<Port>, variants: Vec<Variant>) -> Node {
        let active_variant = variants[0].id.clone();
        Node {
            id: id.to_string(),
            parent_id: None,
            name: name.to_string(),
            revision: 0,
            bounds: Rect {
                x: 100.0,
                y: 100.0,
                width: 280.0,
                height: 180.0,
            },
            lens: Lens::Source,
            markup: Vec::new(),
            metadata: BTreeMap::new(),
            kind: NodeKind::Block {
                ports,
                variants,
                active_variant,
                iterative: false,
            },
        }
    }

    #[test]
    fn surgical_block_commands_semantic_diffs_and_monotonic_undo() {
        let mut engine = GraphEngine::new("doc-1");
        let power = sample_block(
            "",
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
            vec![Variant {
                id: "mosfet-a".into(),
                name: "MOSFET A".into(),
                fidelity: VariantFidelity::Budget,
                lines: vec!["Q_heat = 65 W".into(), "mass = 0.8 kg".into()],
                note: None,
            }],
        );
        let sink = sample_block(
            "",
            "Thermal Sink",
            vec![Port {
                id: "q_in".into(),
                name: "Q_heat".into(),
                direction: PortDirection::In,
                unit: "W".into(),
                rollup: None,
            }],
            vec![Variant {
                id: "air".into(),
                name: "Air".into(),
                fidelity: VariantFidelity::Equations,
                lines: vec!["T_j = 58 °C + Q_heat * 1.2 K/W".into()],
                note: None,
            }],
        );

        let res = engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: Some("Add power + sink + wire".into()),
                commands: vec![
                    Command::AddNode {
                        node: power,
                        alias: Some("power".into()),
                    },
                    Command::AddNode {
                        node: sink,
                        alias: Some("sink".into()),
                    },
                    Command::AddEdge {
                        edge: Edge::Wire {
                            id: "".into(),
                            from_node: "$power".into(),
                            from_port: "q_out".into(),
                            to_node: "$sink".into(),
                            to_port: "q_in".into(),
                            label: None,
                        },
                        alias: Some("w1".into()),
                    },
                ],
            })
            .unwrap();

        assert!(res.geometry_changed);
        let power_id = res.aliases["power"].clone();

        // Surgical PatchVariantLines (does NOT mark geometry_changed!)
        let patch_res = engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: Some("Lower heat loss".into()),
                commands: vec![Command::PatchVariantLines {
                    node_id: power_id.clone(),
                    variant_id: "mosfet-a".into(),
                    lines: vec!["Q_heat = 40 W".into(), "mass = 0.8 kg".into()],
                }],
            })
            .unwrap();
        assert!(!patch_res.geometry_changed);
        assert!(patch_res
            .diff
            .semantic_changes
            .iter()
            .any(|c| matches!(c, SemanticChange::LinesChanged { .. })));

        // Surgical RemovePort auto-cleans incident wire & emits PortRemoved semantic change
        let rm_res = engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::RemovePort {
                    node_id: power_id.clone(),
                    port_id: "q_out".into(),
                }],
            })
            .unwrap();
        assert_eq!(engine.document().edges.len(), 0);
        assert!(rm_res
            .diff
            .semantic_changes
            .iter()
            .any(|c| matches!(c, SemanticChange::PortRemoved { port_id, .. } if port_id == "q_out")));

        // 1-step Undo restores port AND wire, with strictly monotonic revision
        let rev_before_undo = engine.revision();
        assert!(engine.undo());
        assert_eq!(engine.document().edges.len(), 1);
        assert_eq!(engine.revision(), rev_before_undo + 1);

        // MoveNodes updates bounds cleanly
        let move_res = engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::MoveNodes {
                    moves: vec![NodeMove {
                        node_id: power_id.clone(),
                        x: 240.0,
                        y: 320.0,
                        width: None,
                        height: None,
                    }],
                }],
            })
            .unwrap();
        assert!(move_res.geometry_changed);
        assert_eq!(engine.document().nodes[&power_id].bounds.x, 240.0);
    }

    #[test]
    fn archive_roundtrip_preserves_graph_and_assets() {
        let mut engine = GraphEngine::new("doc-archive");
        let bytes = b"fake-png-bytes-for-test".to_vec();
        let hash = engine.put_asset(bytes.clone(), "image/png", Some("sketch.png".into()));
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![Command::AddNode {
                    node: Node {
                        id: "n-img".into(),
                        parent_id: None,
                        name: "Reference Photo".into(),
                        revision: 0,
                        bounds: Rect {
                            x: 0.0,
                            y: 0.0,
                            width: 320.0,
                            height: 240.0,
                        },
                        lens: Lens::Source,
                        markup: vec![],
                        metadata: BTreeMap::new(),
                        kind: NodeKind::Media {
                            asset: hash.clone(),
                            mime: "image/png".into(),
                            natural_w: 640,
                            natural_h: 480,
                        },
                    },
                    alias: None,
                }],
            })
            .unwrap();

        let saved = engine.save_archive().unwrap();
        let reopened = GraphEngine::load_archive(&saved).unwrap();
        assert_eq!(reopened.document(), engine.document());
        assert_eq!(reopened.get_asset(&hash), Some(bytes.as_slice()));
    }
}
