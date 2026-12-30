//! Evaluated snapshot, correlated `Ensemble` / `AxisSeries` Value primitives,
//! pre-binned Canvas2D telemetry, Compare Matrix, and Explore queries.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::graph::{AssetHash, CardId, CaseId, DataColumn, LinkId, RevId, TabId};

/// Universal engineering value primitive: Scalar, Correlated Ensemble (replaces naive intervals),
/// AxisSeries (time/phase/sweep), or TableRef.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Value {
    Scalar {
        value: f64,
        unit: String,
        #[serde(default)]
        absolute: bool,
    },
    /// Correlated ensemble draws indexed by a shared DrawSet (`x[k] - x[k] == 0` identically).
    Ensemble {
        nominal: f64,
        min: f64,
        max: f64,
        unit: String,
        #[serde(default)]
        absolute: bool,
        /// Optional compact sample draws for sparklines / PDF histograms.
        #[serde(default)]
        draws: Vec<f64>,
    },
    AxisSeries {
        axis: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        x_unit: Option<String>,
        x_values: Vec<f64>,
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

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum CardStatus {
    #[default]
    Ready,
    Muted,
    PendingPlugin {
        plugin_id: String,
        input_hash: String,
    },
    Stale,
    Error {
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatedSnapshot {
    #[ts(type = "number")]
    pub revision: RevId,
    pub active_cases: Vec<CaseId>,
    pub cards: BTreeMap<CardId, CardEval>,
    pub links: Vec<LinkEval>,
    pub total_gates: u32,
    pub passing_gates: u32,
    #[serde(default)]
    pub case_errors: BTreeMap<String, String>,
    pub compare_matrix: CompareMatrix,
    pub stale_links: Vec<StaleLink>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SymbolEval {
    pub symbol: String,
    pub value: Value,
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
    /// Relative margin `(bound - actual) / |bound|` for `<=` (positive = passing margin, negative = violation).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub margin_pct: Option<f64>,
    /// Fraction of correlated ensemble draws failing this gate (`0.0` = 100% pass, `1.0` = 100% fail).
    #[serde(default)]
    pub fail_prob: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub boundary_note: Option<String>,
}

/// Pre-binned display telemetry so immediate-mode Canvas2D only paints (zero stats in JS).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CardTelemetry {
    /// Minimum margin ratio across all gates on this card (`< 0` = failing, `>= 0` = passing).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slack_ratio: Option<f64>,
    /// Worst failure probability across gates (`0.0..=1.0`).
    #[serde(default)]
    pub fail_prob: f64,
    /// Optional 0..=1 normalized sparkline points (e.g. from Sequence or Ensemble).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sparkline: Vec<f64>,
}

/// Lightweight content-addressed reference to a compute plugin's visual artifact (SVG/PNG).
/// Bytes are served out-of-band so `EvaluatedSnapshot` stays tiny for 60fps Canvas2D & MCP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactRef {
    pub input_hash: String,
    pub index: u32,
    pub name: String,
    pub mime: String,
    #[ts(type = "number")]
    pub byte_length: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CardEval {
    pub card_id: CardId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_tab: Option<TabId>,
    #[serde(default)]
    pub status: CardStatus,
    pub symbols: BTreeMap<String, SymbolEval>,
    pub gates: Vec<GateEval>,
    pub errors: BTreeMap<u32, String>,
    pub bound_symbols: Vec<String>,
    #[serde(default)]
    pub telemetry: CardTelemetry,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub artifacts: Vec<ArtifactRef>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "kebab-case")]
pub enum LinkStatus {
    Ok,
    Muted,
    UnitMismatch,
    MissingSource,
    Pending,
    Cycle,
    Stale,
    Error,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct LinkEval {
    pub link_id: LinkId,
    pub status: LinkStatus,
    pub formatted: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CompareColumn {
    pub case_id: CaseId,
    pub name: String,
    pub total_gates: u32,
    pub passing_gates: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum CompareRowKind {
    Rollup,
    Output,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CompareCell {
    pub formatted: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delta_pct: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CompareRow {
    pub kind: CompareRowKind,
    pub label: String,
    pub unit: String,
    pub cells: Vec<CompareCell>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CompareMatrix {
    pub columns: Vec<CompareColumn>,
    pub rows: Vec<CompareRow>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct StaleLink {
    pub link_id: LinkId,
    pub source_card_id: CardId,
    #[ts(type = "number")]
    pub pinned_revision: RevId,
    #[ts(type = "number")]
    pub current_revision: RevId,
}

/// Upstream & downstream causal cones for NX-style cross-highlighting and Focus/Isolation mode.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ImpactGraph {
    pub focus_card_id: CardId,
    pub upstream: Vec<CardId>,
    pub downstream: Vec<CardId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SweepResult {
    pub input_card_id: CardId,
    pub input_symbol: String,
    pub input_unit: String,
    pub x_values: Vec<f64>,
    pub series: BTreeMap<String, Value>,
    pub passing_gates: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SensitivityEntry {
    pub input_card_id: CardId,
    pub input_symbol: String,
    pub elasticity: f64,
    pub derivative: f64,
}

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

/// One candidate architecture on a multi-objective Pareto trade frontier,
/// represented directly as a ready-to-adopt `Case` overlay.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ParetoCandidate {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub archetype: Option<String>,
    pub summary: String,
    pub passing_gates: u32,
    pub total_gates: u32,
    pub worst_margin_pct: f64,
    pub objective_value: f64,
    pub objective_formatted: String,
    #[serde(default)]
    pub overrides: BTreeMap<String, String>,
    #[serde(default)]
    pub tab_selections: BTreeMap<CardId, String>,
    #[serde(default)]
    pub muted_cards: Vec<CardId>,
    #[serde(default)]
    pub active_counts: BTreeMap<CardId, f64>,
}

/// Normalized sensitivity ("shadow-price blame") pointing to the highest-leverage
/// upstream parameter driving failing or tightest binding gates.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ShadowPriceDriver {
    pub card_id: CardId,
    pub card_name: String,
    pub symbol: String,
    pub impact_pct: f64,
    pub binding_gate: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ParetoResult {
    pub objective_symbol: String,
    pub objective_unit: String,
    pub available_objectives: Vec<String>,
    pub baseline: ParetoCandidate,
    pub frontier: Vec<ParetoCandidate>,
    pub evaluated_count: u32,
    pub shadow_prices: Vec<ShadowPriceDriver>,
}
