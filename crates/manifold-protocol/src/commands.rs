//! Transactional command batches, surgical Card/Link/Case mutations, and staged proposals.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::graph::{
    Card, CardId, Case, CaseId, DataLayer, GateMeta, GateTier, Link, LinkAnchor, LinkId, LinkKind,
    MarkupStroke, ModelLayer, PlaneState, Point2D, Rect, RevId, RollupKind, SketchFrame,
    SketchMark, SketchModifier, SymbolMeta, Tab, TabId, VisualLayer,
};

mod double_option {
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    pub fn serialize<T, S>(value: &Option<Option<T>>, serializer: S) -> Result<S::Ok, S::Error>
    where
        T: Serialize,
        S: Serializer,
    {
        match value {
            Some(inner) => inner.serialize(serializer),
            None => serializer.serialize_none(),
        }
    }

    pub fn deserialize<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
    where
        T: Deserialize<'de>,
        D: Deserializer<'de>,
    {
        Option::<T>::deserialize(deserializer).map(Some)
    }
}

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
pub struct CardPatch {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<Option<CardId>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bounds: Option<Rect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<Option<VisualLayer>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<Option<ModelLayer>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Option<DataLayer>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct CardMove {
    pub card_id: CardId,
    pub x: f64,
    pub y: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
    AddCard {
        card: Card,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alias: Option<String>,
    },
    MoveCards {
        moves: Vec<CardMove>,
    },
    UpdateCard {
        card_id: CardId,
        patch: CardPatch,
    },
    DeleteCards {
        card_ids: Vec<CardId>,
    },
    /// Surgical Model / Tab / Symbol / Power-Tool mutations
    SetActiveTab {
        card_id: CardId,
        tab_id: TabId,
    },
    UpsertTab {
        card_id: CardId,
        tab: Tab,
        #[serde(default)]
        activate: bool,
    },
    PatchTabLines {
        card_id: CardId,
        tab_id: TabId,
        lines: Vec<String>,
    },
    RemoveTab {
        card_id: CardId,
        tab_id: TabId,
    },
    SetSymbolMeta {
        card_id: CardId,
        symbol: String,
        meta: SymbolMeta,
    },
    /// Surgically set or clear epistemic metadata (`GateTier`, `muted`, `provenance`, `rationale`) on a gate.
    SetGateMeta {
        card_id: CardId,
        gate_key: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        meta: Option<GateMeta>,
    },
    SetMuted {
        card_id: CardId,
        muted: bool,
    },
    SetTags {
        card_id: CardId,
        tags: Vec<String>,
    },
    SetPlanes {
        card_id: CardId,
        planes: [PlaneState; 3],
    },
    SetCount {
        card_id: CardId,
        count: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        active_count: Option<f64>,
    },
    /// Link mutations
    AddLink {
        link: Link,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        alias: Option<String>,
    },
    SetLinkMuted {
        link_id: LinkId,
        muted: bool,
    },
    DeleteLinks {
        link_ids: Vec<LinkId>,
    },
    /// Unified Case mutations (replaces Corner + Design + Proposal silos)
    UpsertCase {
        case: Case,
    },
    SetActiveCases {
        case_ids: Vec<CaseId>,
    },
    /// Promote a `Case` (`Draft` or `Proposed`) into the base Document (`Adopted`).
    AdoptCase {
        case_id: CaseId,
    },
    DeleteCase {
        case_id: CaseId,
    },
    AttachMarkup {
        card_id: CardId,
        strokes: Vec<MarkupStroke>,
    },
    ClearMarkup {
        card_id: CardId,
    },
    /// Attach, update, or clear a Card's tabular CSV `DataLayer` (`<= 64 KiB` inline CSV).
    SetCardData {
        card_id: CardId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        data: Option<DataLayer>,
    },
    /// Toggle coupled feedback loop (Tarjan SCC) participation on a Card's model layer.
    SetIterative {
        card_id: CardId,
        iterative: bool,
    },
    /// Rename a symbol on a Card and cascade to tabs, SymbolMeta, LinkAnchors, Case overrides, and View cards.
    RenameSymbol {
        card_id: CardId,
        old_name: String,
        new_name: String,
    },
    /// Surgically edit an existing Link (endpoints, kind, target bus_op, or 1-step Provenance re-pinning).
    UpdateLink {
        link_id: LinkId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<LinkKind>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<LinkAnchor>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        to: Option<LinkAnchor>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bus_op: Option<RollupKind>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            with = "double_option"
        )]
        #[schemars(with = "Option<Option<u64>>")]
        #[ts(optional, type = "number | null")]
        pinned_revision: Option<Option<u64>>,
    },
    /// Safely rename the Document id (trimmed, non-empty).
    RenameDocument {
        id: String,
    },
    /// Surgically upsert/remove parametric 2D sketch marks, frame, or modifiers without clobbering human ink.
    PatchSketch {
        card_id: CardId,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        frame: Option<SketchFrame>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        upsert: Vec<SketchMark>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        remove: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        modifiers: Option<Vec<SketchModifier>>,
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
    pub card_id: Option<CardId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_id: Option<LinkId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct GateDelta {
    pub card_id: CardId,
    pub gate_raw: String,
    pub before_pass: Option<bool>,
    pub after_pass: Option<bool>,
}

/// Human-legible semantic change emitted inside `ProposalDiff` for visual blink-compare review.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SemanticChange {
    TabSwitched {
        card_id: CardId,
        from_tab: TabId,
        to_tab: TabId,
    },
    LinesChanged {
        card_id: CardId,
        tab_id: TabId,
        before: Vec<String>,
        after: Vec<String>,
    },
    QuantityChanged {
        card_id: CardId,
        symbol: String,
        before: Option<String>,
        after: Option<String>,
    },
    CardMuted {
        card_id: CardId,
        muted: bool,
    },
    SketchChanged {
        card_id: CardId,
        mark_count_before: u32,
        mark_count_after: u32,
        modifier_count_after: u32,
    },
    GateMetaChanged {
        card_id: CardId,
        gate_key: String,
        tier: GateTier,
        muted: bool,
    },
}

/// High-level semantic classification of a staged Proposal so humans immediately see
/// whether an agent is proposing a hardware redesign, an assumption edit, or a requirement relaxation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub enum ProposalChangeClass {
    DesignChange,
    AssumptionChange,
    RequirementChange,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct ProposalDiff {
    pub added_cards: Vec<CardId>,
    pub updated_cards: Vec<CardId>,
    pub removed_cards: Vec<CardId>,
    pub added_links: Vec<LinkId>,
    pub removed_links: Vec<LinkId>,
    #[serde(default)]
    pub semantic_changes: Vec<SemanticChange>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub change_classes: Vec<ProposalChangeClass>,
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct DispatchResponse {
    #[ts(type = "number")]
    pub revision: RevId,
    pub aliases: BTreeMap<String, String>,
    pub diff: ProposalDiff,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, TS)]
#[serde(rename_all = "camelCase")]
pub struct RoutedLink {
    pub link_id: LinkId,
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
