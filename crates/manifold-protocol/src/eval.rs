//! Evaluated snapshot types sent from the Rust engine (WASM or daemon) to the thin Web UI.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::graph::{CornerId, DesignId, EdgeId, NodeId, PortId, RevId, VariantId};

/// Complete evaluated state of a document for a given active corner.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatedSnapshot {
    #[ts(type = "number")]
    pub revision: RevId,
    pub active_corner: CornerId,
    pub blocks: BTreeMap<NodeId, BlockEval>,
    pub wires: Vec<WireEval>,
    pub total_gates: u32,
    pub passing_gates: u32,
    #[serde(default)]
    pub corner_errors: BTreeMap<String, String>,
    pub design_matrix: DesignMatrix,
    pub stale_derivations: Vec<StaleDerivation>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct PortValue {
    pub port_id: PortId,
    pub name: String,
    pub unit: String,
    pub value: Option<f64>,
    pub formatted: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct GateEval {
    pub line_index: u32,
    pub raw: String,
    pub pass: bool,
    pub actual_formatted: String,
    pub bound_formatted: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub boundary_note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatedQuantity {
    pub value: f64,
    pub unit: String,
    pub formatted: String,
    #[serde(default)]
    pub absolute: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct BlockEval {
    pub node_id: NodeId,
    pub active_variant: VariantId,
    pub ports: BTreeMap<PortId, PortValue>,
    pub values: BTreeMap<String, String>,
    pub quantities: BTreeMap<String, EvaluatedQuantity>,
    pub gates: Vec<GateEval>,
    pub errors: BTreeMap<u32, String>,
    pub bound_symbols: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "kebab-case")]
pub enum WireStatus {
    Ok,
    UnitMismatch,
    MissingSource,
    Cycle,
    Error,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct WireEval {
    pub edge_id: EdgeId,
    pub status: WireStatus,
    pub formatted: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CornerGateSummary {
    pub corner_id: CornerId,
    pub corner_name: String,
    pub total_gates: u32,
    pub passing_gates: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DesignMatrixColumn {
    pub id: DesignId,
    pub name: String,
    pub total_gates: u32,
    pub passing_gates: u32,
    pub corners: Vec<CornerGateSummary>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum DesignMatrixRowKind {
    Rollup,
    Output,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DesignMatrixCell {
    pub formatted: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delta_pct: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DesignMatrixRow {
    pub kind: DesignMatrixRowKind,
    pub label: String,
    pub unit: String,
    pub cells: Vec<DesignMatrixCell>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DesignMatrix {
    pub columns: Vec<DesignMatrixColumn>,
    pub rows: Vec<DesignMatrixRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct StaleDerivation {
    pub edge_id: EdgeId,
    pub source_node_id: NodeId,
    #[ts(type = "number")]
    pub pinned_revision: RevId,
    #[ts(type = "number")]
    pub current_revision: RevId,
}
