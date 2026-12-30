//! Transactional command batches, surgical Card/Link/Case mutations, and staged proposals.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::graph::{
    Card, CardId, Case, CaseId, DataLayer, Link, LinkId, MarkupStroke, ModelLayer, PlaneState,
    Point2D, Rect, RevId, SymbolMeta, Tab, TabId, VisualLayer,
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
