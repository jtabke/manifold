//! Transactional command batches and staged agent/UI proposals.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::graph::{
    CornerId, DesignId, Edge, EdgeId, Lens, MarkupStroke, Node, NodeId, NodeKind, Rect, RevId,
    VariantId,
};

/// Atomic mutation batch dispatched by UI, CLI, or external agents.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CommandBatch {
    #[ts(type = "number")]
    pub expected_revision: RevId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    pub commands: Vec<Command>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct NodePatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bounds: Option<Rect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lens: Option<Lens>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<NodeKind>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
    AddNode {
        node: Node,
        /// Optional `$alias` for referencing this node in subsequent commands of the same batch.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alias: Option<String>,
    },
    UpdateNode {
        node_id: NodeId,
        patch: NodePatch,
    },
    DeleteNodes {
        node_ids: Vec<NodeId>,
    },
    AddEdge {
        edge: Edge,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alias: Option<String>,
    },
    DeleteEdges {
        edge_ids: Vec<EdgeId>,
    },
    SetCorner {
        corner_id: CornerId,
    },
    UpsertCorner {
        corner_id: CornerId,
        name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent_id: Option<CornerId>,
    },
    UpsertCornerOverride {
        corner_id: CornerId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent_id: Option<CornerId>,
        symbol: String,
        /// Empty string removes the override for `symbol` on this corner.
        expression: String,
    },
    DeleteCorner {
        corner_id: CornerId,
    },
    SaveDesign {
        id: DesignId,
        name: String,
        /// Optional explicit block -> variant map; if omitted, snapshots current active variants.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        selections: Option<BTreeMap<NodeId, VariantId>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        note: Option<String>,
    },
    ApplyDesign {
        design_id: DesignId,
    },
    DeleteDesign {
        design_id: DesignId,
    },
    AttachMarkup {
        node_id: NodeId,
        strokes: Vec<MarkupStroke>,
    },
    ClearMarkup {
        node_id: NodeId,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum IssueSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ValidationIssue {
    pub severity: IssueSeverity,
    pub code: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_id: Option<NodeId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge_id: Option<EdgeId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct GateDelta {
    pub node_id: NodeId,
    pub gate_raw: String,
    pub before_pass: Option<bool>,
    pub after_pass: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ProposalDiff {
    pub added_nodes: Vec<NodeId>,
    pub updated_nodes: Vec<NodeId>,
    pub removed_nodes: Vec<NodeId>,
    pub added_edges: Vec<EdgeId>,
    pub removed_edges: Vec<EdgeId>,
}

/// Staged proposal returned by `prepare_edit` for human Apply / Dismiss review.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub proposal_id: String,
    #[ts(type = "number")]
    pub base_revision: RevId,
    pub batch: CommandBatch,
    pub aliases: BTreeMap<String, String>,
    pub diff: ProposalDiff,
    pub gate_deltas: Vec<GateDelta>,
    pub issues: Vec<ValidationIssue>,
    pub can_apply: bool,
}

/// Result returned when a `CommandBatch` is committed to the engine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DispatchResponse {
    #[ts(type = "number")]
    pub revision: RevId,
    pub aliases: BTreeMap<String, String>,
    pub diff: ProposalDiff,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Point2D {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct RoutedWire {
    pub edge_id: EdgeId,
    pub start: Point2D,
    pub cp1: Point2D,
    pub cp2: Point2D,
    pub end: Point2D,
    pub midpoint: Point2D,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SnapResult {
    pub x: f64,
    pub y: f64,
    pub snapped_x: bool,
    pub snapped_y: bool,
}
