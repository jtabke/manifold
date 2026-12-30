//! Evaluated snapshot, tagged Value primitive, Design Matrix, and Explore query types.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::graph::{
    AssetHash, CornerId, DataColumn, DesignId, EdgeId, NodeId, PortId, RevId, VariantId,
};

/// Universal engineering value primitive carried on wires, symbols, and compute plugins.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Value {
    Scalar {
        value: f64,
        unit: String,
        #[serde(default)]
        absolute: bool,
    },
    Interval {
        nominal: f64,
        min: f64,
        max: f64,
        unit: String,
        #[serde(default)]
        absolute: bool,
    },
    Series {
        values: Vec<f64>,
        unit: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
    },
    TableRef {
        asset: AssetHash,
        columns: Vec<DataColumn>,
    },
}

/// Evaluation readiness state of a block (supports async out-of-process compute plugins cleanly).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum BlockStatus {
    #[default]
    Ready,
    PendingPlugin {
        plugin_id: String,
        input_hash: String,
    },
    Stale,
    Error {
        message: String,
    },
}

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
    pub value: Option<Value>,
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
    pub value: Value,
    pub formatted: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct BlockEval {
    pub node_id: NodeId,
    pub active_variant: VariantId,
    #[serde(default)]
    pub status: BlockStatus,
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
    Pending,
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

/// 1D parameter sweep result powering live `ViewKind::Plot` curves.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SweepResult {
    pub input_node_id: NodeId,
    pub input_symbol: String,
    pub input_unit: String,
    pub x_values: Vec<f64>,
    pub series: BTreeMap<String, Value>,
    pub passing_gates: Vec<u32>,
}

/// Local finite-difference sensitivity of a target output with respect to an upstream free input.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SensitivityEntry {
    pub input_node_id: NodeId,
    pub input_symbol: String,
    /// Normalized dimensionless elasticity: `(dTarget / Target) / (dInput / Input)`.
    pub elasticity: f64,
    /// Raw partial derivative `dTarget / dInput` in SI units.
    pub derivative: f64,
}

/// 1D Goal-Seek result solving for an input value that satisfies a target gate boundary.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct GoalSeekResult {
    pub converged: bool,
    pub input_value: f64,
    pub input_formatted: String,
    pub residual: f64,
    pub iterations: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}
