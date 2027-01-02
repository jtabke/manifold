//! Core 3-primitive Manifold v2 graph model: `Card` + `Link` + `Case`.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub type DocId = String;
pub type RevId = u64;
pub type CardId = String;
pub type LinkId = String;
pub type TabId = String;
pub type CaseId = String;
pub type AssetHash = String;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Point2D {
    pub x: f64,
    pub y: f64,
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

/// Non-destructive visibility & opacity for each of the 3 fixed Card planes (`Base`, `Ink`, `Live`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct PlaneState {
    pub visible: bool,
    pub opacity: f32,
}

impl Default for PlaneState {
    fn default() -> Self {
        Self {
            visible: true,
            opacity: 1.0,
        }
    }
}

pub fn default_planes() -> [PlaneState; 3] {
    [
        PlaneState::default(),
        PlaneState::default(),
        PlaneState::default(),
    ]
}

fn default_one() -> f64 {
    1.0
}

/// Unified Manifold v2 document: `Card` + `Link` + `Case`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub id: DocId,
    #[ts(type = "number")]
    pub revision: RevId,
    pub cards: BTreeMap<CardId, Card>,
    pub links: BTreeMap<LinkId, Link>,
    pub cases: Vec<Case>,
    /// Ordered stack of active Cases (e.g., `["nominal"]` or `["sic-option", "lunar-night"]`).
    #[serde(default)]
    pub active_cases: Vec<CaseId>,
    pub assets: BTreeMap<AssetHash, AssetMeta>,
    /// Forward-compatible extension bag for UI preferences, viewport state, or custom metadata.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(type = "Record<string, unknown>")]
    pub metadata: BTreeMap<String, serde_json::Value>,
}

/// Normalized local `[u, v]` point (`0..=1` inside card bounds) for attached markup ink.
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

/// Primitive 1: `Card` — one spatial sheet with 3 non-destructive planes (`Base`, `Ink`, `Live`),
/// optional visual/model/data layers, Discipline Reference Set `tags`, `muted` bypass,
/// `count`/`active_count` multiplicity, and `parent_id` subsystem containment.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: CardId,
    /// Optional parent Card ID for zoomable `Tab` Subsystems & subtree rollups.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<CardId>,
    pub name: String,
    #[serde(default)]
    #[ts(type = "number")]
    pub revision: RevId,
    pub bounds: Rect,
    /// Fixed 3-plane stack: `[0] = Base (Media/Sketch)`, `[1] = Ink`, `[2] = Live (Math/View)`.
    #[serde(default = "default_planes")]
    pub planes: [PlaneState; 3],
    /// Multi-valued Discipline Reference Set tags (e.g. `["thermal", "power", "phase-1"]`).
    #[serde(default)]
    pub tags: Vec<String>,
    /// NX Suppression / Blender `M` Mute: bypasses this card's contribution without deleting it.
    #[serde(default)]
    pub muted: bool,
    /// Installed unit count (e.g. `4` reactors for launch mass). Defaults to `1`.
    #[serde(default = "default_one")]
    pub count: f64,
    /// Active operating unit count (e.g. `3` in an N-1 `Reactor-Out` Case). Defaults to `count`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_count: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<VisualLayer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<ModelLayer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<DataLayer>,
    #[serde(default)]
    pub markup: Vec<MarkupStroke>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(type = "Record<string, unknown>")]
    pub metadata: BTreeMap<String, serde_json::Value>,
}

impl Card {
    /// Effective visual card height matching `renderer.ts` (`computeCardHeight`)
    /// so layout and spatial hit-testing stay in lockstep.
    pub fn effective_height(&self) -> f64 {
        let mut h = 42.0_f64;
        if let Some(model) = &self.model {
            if model.tabs.len() > 1 {
                h += 25.0;
            }
            if let Some(tab) = model
                .tabs
                .iter()
                .find(|t| t.id == model.active_tab)
                .or_else(|| model.tabs.first())
            {
                h += (tab.lines.len() as f64) * 25.0 + 16.0;
            }
        } else if matches!(self.visual, Some(VisualLayer::View { .. })) {
            h += 160.0;
        } else if self.data.is_some() {
            h += 24.0;
        }
        self.bounds.height.max(h)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum VisualLayer {
    Media {
        asset: AssetHash,
        mime: String,
        natural_w: u32,
        natural_h: u32,
    },
    /// Non-destructive cropped evidence view pointing into a source Media/PDF card.
    Crop {
        source_card: CardId,
        page: u32,
        /// Normalized `[u, v, w, h]` rectangle in `0..=1`.
        rect: [f64; 4],
    },
    Sketch {
        marks: Vec<SketchMark>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        frame: Option<SketchFrame>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        modifiers: Vec<SketchModifier>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        handles: Vec<SketchHandle>,
    },
    View {
        view_kind: ViewKind,
    },
}

/// Literal numeric value or live `manifold-math` expression string.
/// Untagged so legacy numeric coordinates (`0.25`) deserialize transparently.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(untagged)]
pub enum ScalarOrExpr {
    Literal(f64),
    Expr(String),
}

impl From<f64> for ScalarOrExpr {
    fn from(v: f64) -> Self {
        Self::Literal(v)
    }
}

fn default_true() -> bool {
    true
}
fn default_sketch_pad() -> f64 {
    0.10
}

/// Optional physical coordinate frame for a Living 2D Sketch.
/// When absent (`None`), coordinates remain normalized `[0..=1]` (legacy freehand sketches).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SketchFrame {
    /// Physical length unit (e.g. `"m"`, `"mm"`, `"in"`). Empty or `"1"` = dimensionless.
    #[serde(default)]
    pub unit: String,
    /// Lock 1:1 isotropic aspect ratio (true for physical packaging, false for mission plots).
    #[serde(default = "default_true")]
    pub aspect_lock: bool,
    /// Physical Y-up coordinate system (true for CAD/mission profiles, false for screen Y-down).
    #[serde(default = "default_true")]
    pub y_up: bool,
    /// Auto-fit padding fraction around evaluated geometry (default `0.10`).
    #[serde(default = "default_sketch_pad")]
    pub pad: f64,
    /// Optional fixed world bounds `[x_min, y_min, x_max, y_max]`. When `None`, auto-fits!
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fixed_bounds: Option<[f64; 4]>,
    /// When true in `All Concepts`, shares union bounds across cases for true physical scale.
    #[serde(default = "default_true")]
    pub shared_auto_fit: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum SketchArrow {
    #[default]
    None,
    End,
    Both,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum SketchArrayMode {
    #[default]
    Linear,
    Grid,
    Radial,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum SketchInactiveStyle {
    #[default]
    Fault,
    Dimmed,
    Hidden,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum SketchStackAlign {
    #[default]
    Origin,
    Center,
    Min,
    Max,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum SketchAxis {
    #[default]
    X,
    Y,
    Xy,
}

/// Direct-manipulation CAD handle on a 2D Sketch that scrubs an upstream physics symbol (or card `count`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SketchHandle {
    pub id: String,
    pub u: ScalarOrExpr,
    pub v: ScalarOrExpr,
    #[serde(default)]
    pub axis: SketchAxis,
    pub card_id: CardId,
    pub symbol: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// Units changed per full-card drag width/height (defaults to `max(1.0, |value| * 1.5)`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sensitivity: Option<f64>,
}

/// Non-destructive Blender-inspired 2D CAD Modifier evaluated top-to-bottom in Rust `manifold-eval`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SketchModifier {
    /// Linear, 2D grid, or radial polar instancing with per-instance scope vars (`i, n, t, ix, iy, tx, ty`).
    Array {
        #[serde(default)]
        mode: SketchArrayMode,
        count: ScalarOrExpr,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        count_y: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step_x: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        step_y: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        radius: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        start_deg: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sweep_deg: Option<ScalarOrExpr>,
        /// Optional active count or boolean condition (e.g. `active_count` or `i < active`).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        active: Option<ScalarOrExpr>,
        #[serde(default)]
        inactive_style: SketchInactiveStyle,
        #[serde(default)]
        muted: bool,
    },
    /// Mirror geometry across X, Y, or XY axes (never mirrors Text glyph orientation).
    Mirror {
        axis: SketchAxis,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        offset: Option<ScalarOrExpr>,
        #[serde(default)]
        muted: bool,
    },
    /// Rigid 2D transform (`tx`, `ty`, `rotDeg`, `scale`).
    Transform {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tx: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ty: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rot_deg: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scale: Option<ScalarOrExpr>,
        #[serde(default)]
        muted: bool,
    },
    /// Stack direct child groups/marks sequentially along X or Y with optional gap and centerline alignment.
    Stack {
        axis: SketchAxis,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gap: Option<ScalarOrExpr>,
        #[serde(default)]
        align: SketchStackAlign,
        #[serde(default)]
        muted: bool,
    },
    /// Live trajectory/path trim (`progress` in `0..=1`, e.g. `endurance / 28 min`); marks `< 1` with red `✕`.
    Trim {
        progress: ScalarOrExpr,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(default)]
        muted: bool,
    },
    /// Semantic color override by gate health (LHS symbol or card gate) or continuous `0..1` heatmap.
    Colorize {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gate: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        heatmap: Option<ScalarOrExpr>,
        #[serde(default)]
        muted: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "shape", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SketchMark {
    Pen {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        color: String,
        width: f64,
        points: Vec<MarkupPoint>,
    },
    Rect {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        color: String,
        width: f64,
        u: ScalarOrExpr,
        v: ScalarOrExpr,
        w: ScalarOrExpr,
        h: ScalarOrExpr,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fill: Option<ScalarOrExpr>,
        #[serde(default)]
        dashed: bool,
    },
    Circle {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        color: String,
        width: f64,
        cu: ScalarOrExpr,
        cv: ScalarOrExpr,
        r: ScalarOrExpr,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fill: Option<ScalarOrExpr>,
        #[serde(default)]
        dashed: bool,
    },
    Arc {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        color: String,
        width: f64,
        cu: ScalarOrExpr,
        cv: ScalarOrExpr,
        r: ScalarOrExpr,
        start_deg: ScalarOrExpr,
        end_deg: ScalarOrExpr,
        #[serde(default)]
        dashed: bool,
    },
    Line {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        color: String,
        width: f64,
        u1: ScalarOrExpr,
        v1: ScalarOrExpr,
        u2: ScalarOrExpr,
        v2: ScalarOrExpr,
        #[serde(default)]
        arrow: SketchArrow,
        #[serde(default)]
        dashed: bool,
    },
    Path {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        color: String,
        width: f64,
        points: Vec<[ScalarOrExpr; 2]>,
        #[serde(default)]
        closed: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fill: Option<ScalarOrExpr>,
        #[serde(default)]
        dashed: bool,
    },
    /// CAD Smart Dimension callout between two points (or post-modifier `boundsOf` group ID).
    Dimension {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        u1: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        v1: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        u2: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        v2: Option<ScalarOrExpr>,
        /// Optional group ID (or `"@all"`) whose post-modifier span is measured along `axis`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bounds_of: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        axis: Option<SketchAxis>,
        /// Optional label template (e.g. `"{m_total} / 8.5 kg"`) or gate symbol name.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gate: Option<String>,
    },
    Text {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        color: String,
        u: ScalarOrExpr,
        v: ScalarOrExpr,
        text: String,
    },
    /// Parametric 1D curve `t -> (x(t), y(t))` with optional per-segment heatmap `colorExpr(t) in 0..1`.
    SampledCurve {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        color: String,
        width: f64,
        var: String,
        from: ScalarOrExpr,
        to: ScalarOrExpr,
        #[serde(default)]
        samples: u32,
        x_expr: ScalarOrExpr,
        y_expr: ScalarOrExpr,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color_expr: Option<ScalarOrExpr>,
        #[serde(default)]
        closed: bool,
    },
    /// Sub-assembly group with its own local modifiers, optional tab-sync, visibility, and stack mate bounds.
    Group {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        tab_id: Option<TabId>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        visible_if: Option<ScalarOrExpr>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mate: Option<[ScalarOrExpr; 2]>,
        marks: Vec<SketchMark>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        modifiers: Vec<SketchModifier>,
    },
}

/// Optional live math/plugin layer on a `Card`. Zero mandatory ports: every named symbol is wireable!
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ModelLayer {
    pub tabs: Vec<Tab>,
    pub active_tab: TabId,
    /// Optional per-symbol metadata (unit guardrail, rollup, many-to-one bus op, role, Sacred lock, provenance).
    #[serde(default)]
    pub symbols: BTreeMap<String, SymbolMeta>,
    /// Optional per-gate epistemic metadata keyed by canonical `GateKey` (e.g. `"T_j<="`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub gates: BTreeMap<String, GateMeta>,
    /// When true, this card may participate in coupled feedback loops (solved via Tarjan SCC).
    #[serde(default)]
    pub iterative: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum TabFidelity {
    Equations,
    Plugin { plugin_id: String },
    Linked { card_id: CardId },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Tab {
    pub id: TabId,
    pub name: String,
    pub fidelity: TabFidelity,
    pub lines: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// Explicit aggregation rule for system rollups and many-to-one bus symbols.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum RollupKind {
    Sum,
    Max,
    Min,
}

/// Epistemic lock preventing agents or accidental scrubs from violating human-owned safety limits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum SymbolLock {
    #[default]
    Tunable,
    Sacred,
}

/// Semantic role distinguishing tunable design choices from environments, assumptions, and limits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum SymbolRole {
    /// Tunable engineering design variable (eligible for `pareto` / `back_solve`).
    #[default]
    Design,
    /// Operating or environmental boundary condition (excluded from optimizers).
    Condition,
    /// Model parameter or unverified estimate (excluded from optimizers; audited for decision reversals).
    Assumption,
    /// Named requirement bound extracted from a gate (excluded from optimizers; target of relaxation).
    Limit,
}

/// Epistemic rigor / enforcement tier for an inequality gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum GateTier {
    /// Physical law, safety/regulatory limit, or contractual spec. Enforced by CI, Pareto, Back-Solve, Bound.
    #[default]
    Hard,
    /// Negotiated allocation or engineering target. Evaluated & surfaced; non-blocking by default.
    Target,
    /// Provisional / exploratory constraint. Non-blocking; flagged when load-bearing.
    Hypothesis,
}

/// Epistemic grounding status derived in Rust from `GateMeta.provenance`, `SymbolMeta.provenance`,
/// and incoming `LinkKind::Provenance` links (with automatic stale detection).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum GroundingStatus {
    Verified,
    Stale,
    Estimated,
    #[default]
    Ungrounded,
}

/// ISO 128 drafting visual grade derived in Rust for Canvas2D line styling.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum GateVisualGrade {
    /// Verified physical/regulatory limit: solid 2px object line + 45° ground hatch.
    Wall,
    /// Negotiated allocation with optional owner: phantom `[8,2,2,2]` line.
    Target,
    /// Ungrounded or provisional assumption: dotted `[1,2.5]` construction line.
    #[default]
    Guess,
}

/// Optional per-gate epistemic metadata on `ModelLayer`, keyed by canonical `GateKey` (e.g. `"T_j<="`).
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct GateMeta {
    #[serde(default)]
    pub tier: GateTier,
    #[serde(default)]
    pub muted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provenance: Option<Provenance>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rationale: Option<String>,
}

impl GateMeta {
    pub fn is_default(&self) -> bool {
        self.tier == GateTier::Hard
            && !self.muted
            && self.provenance.is_none()
            && self.rationale.as_deref().is_none_or(|s| s.trim().is_empty())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Provenance {
    Measured { asset: AssetHash },
    Cited { reference: String },
    Plugin { plugin_id: String, input_hash: String },
    Estimate { author: String },
    Target { owner: String },
}

/// Optional user-declared optimization preference on any input knob or output metric.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum OptimizeDir {
    Minimize,
    Maximize,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SymbolMeta {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    /// System-level Compare Matrix aggregation (`Sum` | `Max` | `Min`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rollup: Option<RollupKind>,
    /// Many-to-one incoming `Link` bus aggregation (`Sum` | `Max` | `Min`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bus_op: Option<RollupKind>,
    /// Whether this symbol scales by `card.count` (e.g. `mass`) or `card.active_count` (e.g. `P_out`).
    #[serde(default)]
    pub scale_by: MultiplicityScale,
    #[serde(default)]
    pub lock: SymbolLock,
    /// Semantic role (Design knob vs Condition vs Assumption vs Limit).
    #[serde(default)]
    pub role: SymbolRole,
    /// Optional optimization direction (`Minimize` | `Maximize`) guiding Pareto & Back-Solve.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub optimize: Option<OptimizeDir>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provenance: Option<Provenance>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum MultiplicityScale {
    #[default]
    None,
    /// Scales by installed `card.count` (e.g. launch mass stays 4× even during N-1 Reactor-Out).
    InstalledCount,
    /// Scales by `card.active_count` (e.g. power drops to 3× during N-1 Reactor-Out).
    ActiveCount,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DataColumn {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DataLayer {
    #[serde(default)]
    pub asset: AssetHash,
    #[serde(default)]
    pub columns: Vec<DataColumn>,
    /// Optional bounded inline CSV (`<= 64 KiB`) so agents & standalone WASM can author/diff/undo
    /// tabular catalogs (`lookup()` / `interp()`) transactionally via `Command::SetCardData`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_csv: Option<String>,
    /// Optional primary-key column name for key-addressed `lookup(table, "PART-ID", "col")`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_column: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ViewKind {
    Plot {
        x_symbol: String,
        y_symbols: Vec<String>,
    },
    FeasibleMap2D {
        x_card: CardId,
        x_symbol: String,
        y_card: CardId,
        y_symbol: String,
    },
    FeasibleMap3D {
        x_card: CardId,
        x_symbol: String,
        y_card: CardId,
        y_symbol: String,
        z_card: CardId,
        z_symbol: String,
    },
    Pareto {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        objective: Option<String>,
        #[serde(default)]
        maximize: bool,
    },
    Tornado {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gate_card: Option<CardId>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gate_line_index: Option<usize>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        gate_key: Option<String>,
    },
    Blueprint2D,
    CompareMatrix,
}

/// Endpoint of a `Link`: a whole Card, a named Symbol on a Card, or a cropped `[u,v,w,h]` Region.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "anchor", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LinkAnchor {
    Card {
        card_id: CardId,
    },
    Symbol {
        card_id: CardId,
        symbol: String,
    },
    Region {
        card_id: CardId,
        page: u32,
        rect: [f64; 4],
    },
}

impl LinkAnchor {
    pub fn card_id(&self) -> &str {
        match self {
            Self::Card { card_id }
            | Self::Symbol { card_id, .. }
            | Self::Region { card_id, .. } => card_id,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LinkKind {
    /// Live typed physical value flow (supports many-to-one bus aggregation).
    Flow {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
    },
    /// Reproducible provenance link with automatic stale detection when source card changes.
    Provenance {
        #[ts(type = "number")]
        pinned_revision: RevId,
        intent: String,
    },
}

/// Primitive 2: `Link` — one directed thread carrying either typed physical flow or pinned provenance.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub id: LinkId,
    pub from: LinkAnchor,
    pub to: LinkAnchor,
    pub kind: LinkKind,
    #[serde(default)]
    pub muted: bool,
    /// Optional Blender-style bus rail / reroute waypoints in world space.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub waypoints: Vec<Point2D>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum CaseStatus {
    #[default]
    Draft,
    /// Staged by a human or BYO Agent for visual blink-compare & Apply / Dismiss review.
    Proposed,
    Adopted,
    Archived,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct SequenceStep {
    pub case_id: CaseId,
    /// Duration of this mission phase in seconds (e.g. `336 * 3600` for a 14-day lunar night).
    pub duration_s: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum CaseKind {
    #[default]
    Overlay,
    /// Ordered mission phase sequence (e.g. `Lunar Day -> 336h Eclipse -> Recovery`) with accumulator carry-over.
    Sequence {
        steps: Vec<SequenceStep>,
    },
}

/// Primitive 3: `Case` — one flat, inspectable overlay unifying Operating Corners, Design Options,
/// Agent Proposals, and Mission Phase Sequences.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct Case {
    pub id: CaseId,
    pub name: String,
    #[serde(default)]
    pub status: CaseStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(default)]
    pub kind: CaseKind,
    /// Global (`"T_amb"`) or card-scoped (`"<card_id>.T_amb"`) value overrides.
    #[serde(default)]
    pub overrides: BTreeMap<String, String>,
    /// Card -> active TabId selections (Design Option).
    #[serde(default)]
    pub tab_selections: BTreeMap<CardId, TabId>,
    /// Cards muted/suppressed in this Case (e.g. N-1 fault or phased deployment).
    #[serde(default)]
    pub muted_cards: Vec<CardId>,
    /// Gates temporarily muted/lifted in this Case (`card_id -> [gate_key, ...]`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub muted_gates: BTreeMap<CardId, Vec<String>>,
    /// Per-card `active_count` overrides (e.g. `Reactor-Out`: 3 of 4 reactors active).
    #[serde(default)]
    pub active_counts: BTreeMap<CardId, f64>,
    /// Structural overlay: additional cards active only in this Case (e.g. rival architecture).
    #[serde(default)]
    pub added_cards: Vec<Card>,
    /// Structural overlay: additional links active only in this Case.
    #[serde(default)]
    pub added_links: Vec<Link>,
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
