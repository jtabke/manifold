//! Core unified graph entities for Manifold v2 documents.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub type DocId = String;
pub type RevId = u64;
pub type NodeId = String;
pub type EdgeId = String;
pub type PortId = String;
pub type VariantId = String;
pub type CornerId = String;
pub type DesignId = String;
pub type AssetHash = String;

/// Unified Manifold v2 document: one graph for media, sketches, blocks, subsystems, data, and views.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub id: DocId,
    #[ts(type = "number")]
    pub revision: RevId,
    pub nodes: BTreeMap<NodeId, Node>,
    pub edges: BTreeMap<EdgeId, Edge>,
    pub corners: Vec<Corner>,
    pub active_corner: CornerId,
    pub designs: BTreeMap<DesignId, Design>,
    pub assets: BTreeMap<AssetHash, AssetMeta>,
    /// Forward-compatible extension bag for UI preferences, viewports, or future metadata.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(type = "Record<string, unknown>")]
    pub metadata: BTreeMap<String, serde_json::Value>,
}

/// World-space bounding rectangle.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Visual presentation lens on a node.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum Lens {
    #[default]
    Source,
    Overlay,
    Derived,
}

/// Normalized local `[u, v]` point (`0..=1` inside node bounds) for attached markup ink.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
pub struct MarkupPoint {
    pub u: f64,
    pub v: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct MarkupStroke {
    pub id: String,
    pub color: String,
    pub width: f64,
    pub points: Vec<MarkupPoint>,
}

/// First-class canvas node (supports hierarchical containment via `parent_id`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: NodeId,
    /// Optional parent `Subsystem` node ID for hierarchical models (`None` = root canvas).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<NodeId>,
    pub name: String,
    #[serde(default)]
    #[ts(type = "number")]
    pub revision: RevId,
    pub bounds: Rect,
    #[serde(default)]
    pub lens: Lens,
    #[serde(default)]
    pub markup: Vec<MarkupStroke>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(type = "Record<string, unknown>")]
    pub metadata: BTreeMap<String, serde_json::Value>,
    pub kind: NodeKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum NodeKind {
    Media {
        asset: AssetHash,
        mime: String,
        natural_w: u32,
        natural_h: u32,
    },
    Sketch {
        marks: Vec<SketchMark>,
    },
    Block {
        ports: Vec<Port>,
        variants: Vec<Variant>,
        active_variant: VariantId,
        /// When true, this block may participate in coupled feedback loops (solved via damped fixed-point).
        #[serde(default)]
        iterative: bool,
    },
    /// Hierarchical container encapsulating child nodes (`child.parent_id == Some(this.id)`).
    Subsystem {
        ports: Vec<Port>,
    },
    Data {
        asset: AssetHash,
        columns: Vec<DataColumn>,
    },
    View {
        view_kind: ViewKind,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "shape", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SketchMark {
    Pen {
        color: String,
        width: f64,
        points: Vec<MarkupPoint>,
    },
    Rect {
        color: String,
        width: f64,
        u: f64,
        v: f64,
        w: f64,
        h: f64,
    },
    Circle {
        color: String,
        width: f64,
        cu: f64,
        cv: f64,
        r: f64,
    },
    Line {
        color: String,
        width: f64,
        u1: f64,
        v1: f64,
        u2: f64,
        v2: f64,
    },
    Text {
        color: String,
        u: f64,
        v: f64,
        text: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum PortDirection {
    In,
    Out,
}

/// Explicit aggregation rule for system-level Design Matrix rollups.
/// Prevents intensive quantities (e.g. voltage, efficiency, temperature) from being summed blindly.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum RollupKind {
    Sum,
    Max,
    Min,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Port {
    pub id: PortId,
    pub name: String,
    pub direction: PortDirection,
    /// Declared SI or engineering unit string (e.g. `"W"`, `"kg"`, `"°C"`, `"K"`, `"1"`).
    pub unit: String,
    /// Optional explicit system-level rollup aggregation (`Sum`, `Max`, `Min`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rollup: Option<RollupKind>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum VariantFidelity {
    Budget,
    Equations,
    Plugin { plugin_id: String },
    Linked { node_id: NodeId },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Variant {
    pub id: VariantId,
    pub name: String,
    pub fidelity: VariantFidelity,
    pub lines: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DataColumn {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ViewKind {
    Plot {
        x_symbol: String,
        y_symbols: Vec<String>,
    },
    Blueprint2D,
    DesignMatrix,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct PinnedSource {
    pub node_id: NodeId,
    #[ts(type = "number")]
    pub pinned_revision: RevId,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Edge {
    Wire {
        id: EdgeId,
        from_node: NodeId,
        from_port: PortId,
        to_node: NodeId,
        to_port: PortId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
    },
    Derivation {
        id: EdgeId,
        sources: Vec<PinnedSource>,
        targets: Vec<NodeId>,
        intent: String,
    },
}

/// Operating corner (Nominal or environmental/load corner with inherited symbol overrides).
/// Override keys may be global (`"T_amb"`) or block-scoped (`"<node_id>.T_amb"`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Corner {
    pub id: CornerId,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<CornerId>,
    #[serde(default)]
    pub overrides: BTreeMap<String, String>,
}

/// Pinned system architecture configuration mapping Block NodeId -> VariantId.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Design {
    pub id: DesignId,
    pub name: String,
    pub selections: BTreeMap<NodeId, VariantId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct AssetMeta {
    pub hash: AssetHash,
    pub mime: String,
    #[ts(type = "number")]
    pub byte_len: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filename: Option<String>,
}
