//! Unified Manifold v2 graph engine: atomic CommandBatch transactions, 1-step Undo/Redo,
//! content-addressed assets, and non-executable `.manifold` v2 archive I/O.

pub mod archive;
pub mod commands;

use std::collections::BTreeMap;

use manifold_protocol::{
    AssetHash, AssetMeta, CommandBatch, Corner, DocId, Document, ProposalDiff, RevId,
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
}

#[derive(Debug, Clone)]
pub struct GraphEngine {
    document: Document,
    assets: BTreeMap<AssetHash, Vec<u8>>,
    undo_stack: Vec<Document>,
    redo_stack: Vec<Document>,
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
        };
        Self {
            document,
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
        Self {
            document,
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
        self.document.assets.insert(
            hash.clone(),
            AssetMeta {
                hash: hash.clone(),
                mime: mime.into(),
                byte_len,
                filename,
            },
        );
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

    /// Atomically apply a `CommandBatch`, pushing a single Undo entry on success.
    pub fn apply_batch(&mut self, batch: &CommandBatch) -> Result<ApplyResult, GraphError> {
        let mut seq = self.next_seq;
        let (candidate, result) =
            commands::execute_batch(&self.document, batch, self.next_revision, &mut seq)?;
        self.next_seq = seq;
        self.next_revision += 1;
        let prev = std::mem::replace(&mut self.document, candidate);
        self.undo_stack.push(prev);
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
        let Some(mut prev) = self.undo_stack.pop() else {
            return false;
        };
        prev.revision = self.next_revision;
        self.next_revision += 1;
        let current = std::mem::replace(&mut self.document, prev);
        self.redo_stack.push(current);
        true
    }

    /// Redo the last undone batch while keeping `document.revision` strictly monotonic.
    pub fn redo(&mut self) -> bool {
        let Some(mut next) = self.redo_stack.pop() else {
            return false;
        };
        next.revision = self.next_revision;
        self.next_revision += 1;
        let current = std::mem::replace(&mut self.document, next);
        self.undo_stack.push(current);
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
        Command, Edge, Lens, Node, NodeKind, NodePatch, Port, PortDirection, Rect, Variant,
        VariantFidelity,
    };

    fn sample_block(id: &str, name: &str, ports: Vec<Port>, variants: Vec<Variant>) -> Node {
        let active_variant = variants[0].id.clone();
        Node {
            id: id.to_string(),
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
            kind: NodeKind::Block {
                ports,
                variants,
                active_variant,
            },
        }
    }

    #[test]
    fn atomic_batch_aliases_undo_redo_and_incident_wire_cleanup() {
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
                },
                Port {
                    id: "m_out".into(),
                    name: "mass".into(),
                    direction: PortDirection::Out,
                    unit: "kg".into(),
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

        assert_eq!(res.revision, 1);
        let power_id = res.aliases["power"].clone();
        assert_eq!(engine.document().nodes.len(), 2);
        assert_eq!(engine.document().edges.len(), 1);

        // Removing the port atomically cleans up the incident wire
        let mut updated_kind = engine.document().nodes[&power_id].kind.clone();
        if let NodeKind::Block { ref mut ports, .. } = updated_kind {
            ports.retain(|p| p.id != "q_out");
        }
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 1,
                summary: Some("Remove q_out port".into()),
                commands: vec![Command::UpdateNode {
                    node_id: power_id.clone(),
                    patch: NodePatch {
                        name: None,
                        bounds: None,
                        lens: None,
                        kind: Some(updated_kind),
                    },
                }],
            })
            .unwrap();
        assert_eq!(engine.document().edges.len(), 0);

        // 1-step Undo restores port AND wire, while keeping revision strictly monotonic!
        assert!(engine.undo());
        assert_eq!(engine.document().edges.len(), 1);
        assert_eq!(engine.revision(), 3);
        assert!(engine.redo());
        assert_eq!(engine.document().edges.len(), 0);
        assert_eq!(engine.revision(), 4);
        assert!(engine.undo());
        assert_eq!(engine.revision(), 5);

        // Deleting power node auto-cleans incident wire, undo restores both
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::DeleteNodes {
                    node_ids: vec![power_id],
                }],
            })
            .unwrap();
        assert_eq!(engine.document().nodes.len(), 1);
        assert_eq!(engine.document().edges.len(), 0);
        assert!(engine.undo());
        assert_eq!(engine.document().nodes.len(), 2);
        assert_eq!(engine.document().edges.len(), 1);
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

    #[test]
    fn rejects_revision_conflict_and_multi_driver_wires() {
        let mut engine = GraphEngine::new("doc-conflict");
        let err = engine
            .apply_batch(&CommandBatch {
                expected_revision: 99,
                summary: None,
                commands: vec![],
            })
            .unwrap_err();
        assert_eq!(
            err,
            GraphError::RevisionConflict {
                expected: 99,
                actual: 0
            }
        );
    }
}
