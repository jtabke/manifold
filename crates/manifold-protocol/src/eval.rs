//! Evaluated snapshot, correlated `Ensemble` / `AxisSeries` Value primitives,
//! pre-binned Canvas2D telemetry, Compare Matrix, and Explore queries.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::graph::{
    AssetHash, CardId, CaseId, DataColumn, GateTier, GateVisualGrade, GroundingStatus, LinkId,
    RevId, SketchAxis, TabId,
};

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
        #[serde(default, skip_serializing_if = "Option::is_none")]
        std_dev: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        p05: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        p95: Option<f64>,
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
pub struct BottleneckGate {
    pub card_id: CardId,
    pub card_name: String,
    pub line_index: u32,
    pub gate_key: String,
    pub raw: String,
    pub margin_pct: f64,
    pub pass: bool,
    pub tier: GateTier,
    pub grounding: GroundingStatus,
    pub visual_grade: GateVisualGrade,
}

/// Kind of load-bearing ungrounded/estimated element driving the design.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum LoadBearingKind {
    Gate,
    Input,
}

/// One ungrounded or estimated input/gate that is currently binding or driving design outcomes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct LoadBearingItem {
    pub card_id: CardId,
    pub card_name: String,
    pub kind: LoadBearingKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gate_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_index: Option<u32>,
    pub raw: String,
    pub grounding: GroundingStatus,
    pub visual_grade: GateVisualGrade,
    pub score: f64,
    pub reason: String,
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
    pub advisory_total_gates: u32,
    #[serde(default)]
    pub advisory_passing_gates: u32,
    #[serde(default)]
    pub muted_gates: u32,
    #[serde(default)]
    pub ungrounded_hard_gates: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bottleneck: Option<BottleneckGate>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub load_bearing: Vec<LoadBearingItem>,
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
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub gate_key: String,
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
    #[serde(default)]
    pub tier: GateTier,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub grounding: GroundingStatus,
    #[serde(default)]
    pub visual_grade: GateVisualGrade,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub basis_source: Option<String>,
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

/// Pre-projected, ready-to-paint 2D primitive emitted by Rust `manifold-eval` in `[0..=1]` card coords.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EvaluatedPrimitive {
    Polyline {
        color: String,
        width: f64,
        points: Vec<[f64; 2]>,
        #[serde(default)]
        closed: bool,
        #[serde(default)]
        dashed: bool,
        #[serde(default)]
        fill_alpha: f64,
        #[serde(default)]
        arrow_end: bool,
        #[serde(default)]
        arrow_start: bool,
    },
    Rect {
        color: String,
        width: f64,
        u: f64,
        v: f64,
        w: f64,
        h: f64,
        #[serde(default)]
        dashed: bool,
        #[serde(default)]
        fill_frac: f64,
    },
    Circle {
        color: String,
        width: f64,
        cu: f64,
        cv: f64,
        /// Isotropic radius normalized against `min(cardW, cardH)` so circles never squash!
        r_iso: f64,
        #[serde(default)]
        dashed: bool,
        #[serde(default)]
        fill_alpha: f64,
    },
    Arc {
        color: String,
        width: f64,
        cu: f64,
        cv: f64,
        r_iso: f64,
        start_rad: f64,
        end_rad: f64,
        #[serde(default)]
        dashed: bool,
    },
    Text {
        color: String,
        u: f64,
        v: f64,
        text: String,
    },
    DimCallout {
        color: String,
        u1: f64,
        v1: f64,
        u2: f64,
        v2: f64,
        label: String,
        /// Optional relative `±1σ` whisker span along the dimension line (`0..0.35`) for uncertain Ensemble values.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        uncertainty_frac: Option<f64>,
    },
    StopMarker {
        color: String,
        u: f64,
        v: f64,
        label: String,
    },
}

/// Evaluated direct-manipulation CAD handle ready for Canvas2D hit-testing and live scrubbing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatedSketchHandle {
    pub id: String,
    pub u: f64,
    pub v: f64,
    pub axis: SketchAxis,
    pub card_id: CardId,
    pub symbol: String,
    pub label: String,
    pub value: f64,
    pub unit: String,
    pub sensitivity: f64,
}

/// Sparse evaluated 2D living sketch emitted ONLY for parametric/physical sketches (never duplicating static Pen ink).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct EvaluatedSketch {
    pub primitives: Vec<EvaluatedPrimitive>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub handles: Vec<EvaluatedSketchHandle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bbox: Option<[f64; 4]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub errors: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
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
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub subtree_rollups: BTreeMap<String, SymbolEval>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sketch: Option<EvaluatedSketch>,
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
    #[serde(default)]
    pub advisory_total_gates: u32,
    #[serde(default)]
    pub advisory_passing_gates: u32,
    #[serde(default)]
    pub muted_gates: u32,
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
    /// Number of baseline enforced gates absent in this candidate (e.g. from muting a card or switching tabs).
    #[serde(default)]
    pub missing_baseline_gates: u32,
    pub worst_margin_pct: f64,
    pub objective_value: f64,
    pub objective_formatted: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secondary_value: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secondary_formatted: Option<String>,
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
    #[serde(default)]
    pub primary_maximize: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secondary_symbol: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secondary_unit: Option<String>,
    #[serde(default)]
    pub secondary_maximize: bool,
    pub available_objectives: Vec<String>,
    pub baseline: ParetoCandidate,
    pub frontier: Vec<ParetoCandidate>,
    pub evaluated_count: u32,
    pub shadow_prices: Vec<ShadowPriceDriver>,
}

/// Reference to a single inequality gate on a Card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct GateRef {
    pub card_id: CardId,
    pub card_name: String,
    pub line_index: u32,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub gate_key: String,
    pub raw: String,
    #[serde(default)]
    pub visual_grade: GateVisualGrade,
    #[serde(default)]
    pub grounding: GroundingStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub basis_source: Option<String>,
}

/// Pre-traced 0% constraint wall contour in normalized `[0..=1]` map space emitted by Rust.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct FeasibleMapWall {
    pub gate_index: u32,
    pub visual_grade: GateVisualGrade,
    /// Flat segment endpoints `[u1, v1, u2, v2, ...]` in normalized `[0..=1]` plot coords.
    pub segments: Vec<f64>,
    /// Label anchor `[u, v]` in normalized `[0..=1]` plot coords.
    pub label_anchor: [f64; 2],
    /// Unit normal `[nx, ny]` pointing toward the infeasible side (for 45° ground hatch ticks).
    pub fail_normal: [f64; 2],
    pub sole_block_pct: f64,
}

/// 2D Feasible Design Space Map across two continuous tunable knobs,
/// with flat row-major grid arrays (`len == resolution * resolution`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct FeasibleMap2DResult {
    pub x_card_id: CardId,
    pub x_card_name: String,
    pub x_symbol: String,
    pub x_unit: String,
    pub x_current: f64,
    pub x_values: Vec<f64>,
    pub y_card_id: CardId,
    pub y_card_name: String,
    pub y_symbol: String,
    pub y_unit: String,
    pub y_current: f64,
    pub y_values: Vec<f64>,
    pub resolution: u32,
    pub gates: Vec<GateRef>,
    pub passing_gates: Vec<u32>,
    pub total_gates: u32,
    pub worst_margin_pct: Vec<f64>,
    /// Index into `gates` for the tightest/binding gate at each cell (`-1` when no gates exist).
    pub binding_gate_index: Vec<i32>,
    /// Index into `gates` when that gate is the *sole* failing gate at this cell (`-1` otherwise).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sole_blocker_gate_index: Vec<i32>,
    /// Pre-traced 0% constraint walls in normalized `[0..=1]` coords for immediate-mode Canvas2D.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub walls: Vec<FeasibleMapWall>,
    pub available_knobs: Vec<ShadowPriceDriver>,
}

/// True 3-input 3D Feasible Design Space Volume across three continuous tunable knobs,
/// with flat `z -> y -> x` grid arrays (`len == resolution^3`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct FeasibleMap3DResult {
    pub x_card_id: CardId,
    pub x_card_name: String,
    pub x_symbol: String,
    pub x_unit: String,
    pub x_current: f64,
    pub x_values: Vec<f64>,
    pub y_card_id: CardId,
    pub y_card_name: String,
    pub y_symbol: String,
    pub y_unit: String,
    pub y_current: f64,
    pub y_values: Vec<f64>,
    pub z_card_id: CardId,
    pub z_card_name: String,
    pub z_symbol: String,
    pub z_unit: String,
    pub z_current: f64,
    pub z_values: Vec<f64>,
    pub resolution: u32,
    pub gates: Vec<GateRef>,
    pub passing_gates: Vec<u32>,
    pub total_gates: u32,
    pub worst_margin_pct: Vec<f64>,
    pub available_knobs: Vec<ShadowPriceDriver>,
}

/// Single parameter adjustment produced by multi-variable `back_solve`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct BackSolveAdjustment {
    pub card_id: CardId,
    pub card_name: String,
    pub symbol: String,
    pub before_formatted: String,
    pub after_formatted: String,
    pub delta_pct: f64,
}

/// Read-only multi-variable inverse design result (`overrides` in `Case.overrides` format).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct BackSolveResult {
    pub converged: bool,
    pub iterations: u32,
    pub before_passing_gates: u32,
    pub after_passing_gates: u32,
    pub total_gates: u32,
    pub worst_margin_before_pct: f64,
    pub worst_margin_after_pct: f64,
    pub adjustments: Vec<BackSolveAdjustment>,
    #[serde(default)]
    pub overrides: BTreeMap<String, String>,
}

/// Formal bound-verification verdict for a gate or workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum BoundStatus {
    Proven,
    Refuted,
    Inconclusive,
}

/// One certified sub-box in a replayable branch-and-bound box-cover certificate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct BoundBoxCert {
    pub box_bounds: BTreeMap<String, [f64; 2]>,
    pub min_margin_pct: f64,
    pub max_margin_pct: f64,
}

/// Guaranteed worst-case enclosure / counterexample result for a single requirement gate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct GateBoundResult {
    pub card_id: CardId,
    pub card_name: String,
    pub line_index: usize,
    pub gate_raw: String,
    pub status: BoundStatus,
    pub min_margin_pct: f64,
    pub max_margin_pct: f64,
    pub sub_boxes_checked: u32,
    #[serde(default)]
    pub certificate: Vec<BoundBoxCert>,
    #[serde(default)]
    pub counterexample_overrides: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub counterexample_summary: Option<String>,
}

/// Document-wide guaranteed bound-verification result (`explore { action: "bound" }`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct BoundVerifyResult {
    pub overall_status: BoundStatus,
    pub proven_gates: u32,
    pub refuted_gates: u32,
    pub inconclusive_gates: u32,
    pub total_gates: u32,
    #[serde(default)]
    pub uncertain_inputs: Vec<String>,
    pub gates: Vec<GateBoundResult>,
    pub runtime_ms: f64,
}

/// Category of deterministic adversarial stress scenario.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum StressScenarioKind {
    ToleranceCorner,
    NMinusOne,
    SingleCardFault,
    CombinedExtreme,
}

/// One ranked worst-case stress scenario represented directly as a ready-to-preview `Case` overlay.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct StressScenario {
    pub id: String,
    pub label: String,
    pub kind: StressScenarioKind,
    pub summary: String,
    #[serde(default)]
    pub culprits: Vec<String>,
    pub before_passing_gates: u32,
    pub after_passing_gates: u32,
    pub total_gates: u32,
    pub added_errors: u32,
    pub worst_margin_before_pct: f64,
    pub worst_margin_after_pct: f64,
    #[serde(default)]
    pub overrides: BTreeMap<String, String>,
    #[serde(default)]
    pub active_counts: BTreeMap<CardId, f64>,
    #[serde(default)]
    pub muted_cards: Vec<CardId>,
}

/// Ranked adversarial stress test report across tolerance corners, N-1 drops, single-card faults, and extremes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct AdversarialStressResult {
    pub baseline_passing_gates: u32,
    pub total_gates: u32,
    pub baseline_worst_margin_pct: f64,
    pub scenarios: Vec<StressScenario>,
}

/// One measured bench telemetry target for Levenberg-Marquardt parameter calibration.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CalibrateTarget {
    pub card_id: CardId,
    pub symbol: String,
    pub measured: String,
    #[serde(default)]
    pub operating_overrides: BTreeMap<String, String>,
}

/// Per-target before/after residual from `calibrate`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CalibrateResidual {
    pub card_id: CardId,
    pub card_name: String,
    pub symbol: String,
    pub measured_formatted: String,
    pub before_formatted: String,
    pub after_formatted: String,
    pub error_before_pct: f64,
    pub error_after_pct: f64,
}

/// Read-only bench telemetry calibration result (`overrides` in `Case.overrides` format).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CalibrateResult {
    pub converged: bool,
    pub iterations: u32,
    pub rmse_before_pct: f64,
    pub rmse_after_pct: f64,
    pub r_squared: f64,
    pub residuals: Vec<CalibrateResidual>,
    pub adjustments: Vec<BackSolveAdjustment>,
    #[serde(default)]
    pub overrides: BTreeMap<String, String>,
}

/// One uncertain (`±`) upstream parameter's first-order RSS variance contribution to a gate margin.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct VarianceDriver {
    pub card_id: CardId,
    pub card_name: String,
    pub symbol: String,
    pub variance_share_pct: f64,
    pub low_margin_pct: f64,
    pub high_margin_pct: f64,
    pub swing_pct: f64,
}

/// Uncertainty variance-contribution ("Tornado") breakdown for a single inequality gate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct TornadoResult {
    pub gate_card_id: CardId,
    pub gate_card_name: String,
    pub gate_line_index: u32,
    pub gate_raw: String,
    pub baseline_margin_pct: f64,
    pub drivers: Vec<VarianceDriver>,
}

/// Finite counterfactual relaxation experiment for one binding or failing gate.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct GateRelaxationCounterfactual {
    pub card_id: CardId,
    pub card_name: String,
    pub line_index: u32,
    pub gate_key: String,
    pub raw: String,
    pub tier: GateTier,
    pub grounding: GroundingStatus,
    pub visual_grade: GateVisualGrade,
    pub margin_pct: f64,
    pub pass: bool,
    pub sole_blocker: bool,
    pub muting_unlocks_feasibility: bool,
    pub relax_pct: f64,
    pub relaxed_pass: bool,
    pub relaxed_margin_pct: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub objective_delta_pct: Option<f64>,
    pub summary: String,
}

/// Finite decision-reversal threshold: smallest error % on an assumption/input that flips
/// pass/fail compliance or reverses the preferred architecture Tab/Case.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DecisionReversal {
    pub card_id: CardId,
    pub card_name: String,
    pub symbol: String,
    pub grounding: GroundingStatus,
    pub break_even_error_pct: f64,
    pub direction: String,
    pub flips_what: String,
    pub summary: String,
}

/// Compact model-coverage summary highlighting unverified blind spots at review/adoption time.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CoverageSummary {
    pub total_cases: u32,
    pub active_cases: u32,
    pub enforced_gates: u32,
    pub passing_enforced_gates: u32,
    pub advisory_gates: u32,
    pub muted_gates: u32,
    pub ungrounded_hard_gates: u32,
    pub stale_provenance_links: u32,
    pub pending_plugins: u32,
}

/// Unified Constraint & Assumption Audit result (`explore { action: "audit" }`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ConstraintAuditResult {
    pub coverage: CoverageSummary,
    #[serde(default)]
    pub load_bearing: Vec<LoadBearingItem>,
    #[serde(default)]
    pub gate_relaxations: Vec<GateRelaxationCounterfactual>,
    #[serde(default)]
    pub joint_blockers: Vec<String>,
    #[serde(default)]
    pub decision_reversals: Vec<DecisionReversal>,
    #[serde(default)]
    pub recommended_questions: Vec<String>,
    pub runtime_ms: f64,
}
