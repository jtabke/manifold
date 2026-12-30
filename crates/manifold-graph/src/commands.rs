//! Transactional CommandBatch validation and execution for `Card + Link + Case`.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use manifold_protocol::{
    CaseStatus, Command, CommandBatch, Document, LinkAnchor, LinkKind, ModelLayer, ProposalDiff,
    Rect, RevId, SemanticChange, TabFidelity,
};
use manifold_units::parse_unit_expression;

use crate::{ApplyResult, GraphError};

pub fn execute_batch(
    current: &Document,
    batch: &CommandBatch,
    next_rev: RevId,
    next_seq: &mut u64,
) -> Result<(Document, ApplyResult), GraphError> {
    if batch.expected_revision != current.revision {
        return Err(GraphError::RevisionConflict {
            expected: batch.expected_revision,
            actual: current.revision,
        });
    }

    let mut doc = current.clone();
    let mut aliases: BTreeMap<String, String> = BTreeMap::new();
    let mut geometry_changed = false;

    for cmd in &batch.commands {
        match cmd {
            Command::AddCard { card, alias } => {
                let mut c = card.clone();
                if c.id.trim().is_empty() {
                    c.id = gen_id("c", next_seq, |id| doc.cards.contains_key(id));
                }
                if doc.cards.contains_key(&c.id) {
                    return Err(GraphError::DuplicateCard(c.id));
                }
                if let Some(pid) = &mut c.parent_id {
                    *pid = resolve_alias(pid, &aliases)?;
                    validate_parent(&doc, &c.id, pid)?;
                }
                validate_rect(&c.id, c.bounds)?;
                if let Some(model) = &mut c.model {
                    resolve_model_aliases(model, &aliases)?;
                    validate_model(&c.id, model)?;
                }
                c.revision = next_rev;
                if let Some(a) = alias {
                    aliases.insert(a.clone(), c.id.clone());
                }
                doc.cards.insert(c.id.clone(), c);
                geometry_changed = true;
            }
            Command::MoveCards { moves } => {
                for m in moves {
                    let id = resolve_alias(&m.card_id, &aliases)?;
                    let card = doc
                        .cards
                        .get_mut(&id)
                        .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                    let next_rect = Rect {
                        x: m.x,
                        y: m.y,
                        width: m.width.unwrap_or(card.bounds.width),
                        height: m.height.unwrap_or(card.bounds.height),
                    };
                    validate_rect(&id, next_rect)?;
                    card.bounds = next_rect;
                    card.revision = next_rev;
                    geometry_changed = true;
                }
            }
            Command::UpdateCard { card_id, patch } => {
                let id = resolve_alias(card_id, &aliases)?;
                if let Some(Some(raw_pid)) = &patch.parent_id {
                    let pid = resolve_alias(raw_pid, &aliases)?;
                    validate_parent(&doc, &id, &pid)?;
                }
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                if let Some(name) = &patch.name {
                    card.name = name.clone();
                }
                if let Some(parent_patch) = &patch.parent_id {
                    card.parent_id = match parent_patch {
                        Some(raw_pid) => Some(resolve_alias(raw_pid, &aliases)?),
                        None => None,
                    };
                }
                if let Some(bounds) = patch.bounds {
                    validate_rect(&id, bounds)?;
                    card.bounds = bounds;
                    geometry_changed = true;
                }
                if let Some(visual_patch) = &patch.visual {
                    card.visual = visual_patch.clone();
                }
                if let Some(model_patch) = &patch.model {
                    let mut next_model = model_patch.clone();
                    if let Some(m) = &mut next_model {
                        resolve_model_aliases(m, &aliases)?;
                        validate_model(&id, m)?;
                    }
                    card.model = next_model;
                }
                if let Some(data_patch) = &patch.data {
                    card.data = data_patch.clone();
                }
                card.revision = next_rev;
            }
            Command::DeleteCards { card_ids } => {
                let mut to_remove = HashSet::new();
                for raw_id in card_ids {
                    let id = resolve_alias(raw_id, &aliases)?;
                    if !doc.cards.contains_key(&id) {
                        return Err(GraphError::CardNotFound(id));
                    }
                    to_remove.insert(id);
                }
                for id in &to_remove {
                    doc.cards.remove(id);
                }
                // Unparent children of deleted cards
                for card in doc.cards.values_mut() {
                    if let Some(pid) = &card.parent_id {
                        if to_remove.contains(pid) {
                            card.parent_id = None;
                            card.revision = next_rev;
                        }
                    }
                }
                // Auto-clean incident links
                doc.links.retain(|_, link| {
                    !to_remove.contains(link.from.card_id())
                        && !to_remove.contains(link.to.card_id())
                });
                // Prune case references
                for case in &mut doc.cases {
                    case.tab_selections.retain(|cid, _| !to_remove.contains(cid));
                    case.muted_cards.retain(|cid| !to_remove.contains(cid));
                    case.active_counts.retain(|cid, _| !to_remove.contains(cid));
                }
                geometry_changed = true;
            }
            Command::SetActiveTab { card_id, tab_id } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                let model = card.model.as_mut().ok_or_else(|| GraphError::InvalidModel {
                    card_id: id.clone(),
                    reason: "Card has no model layer.".to_string(),
                })?;
                if !model.tabs.iter().any(|t| t.id == *tab_id) {
                    return Err(GraphError::InvalidModel {
                        card_id: id,
                        reason: format!("Unknown tab {tab_id}."),
                    });
                }
                model.active_tab = tab_id.clone();
                card.revision = next_rev;
            }
            Command::UpsertTab {
                card_id,
                tab,
                activate,
            } => {
                let id = resolve_alias(card_id, &aliases)?;
                let mut t = tab.clone();
                if let TabFidelity::Linked {
                    card_id: ref mut lid,
                } = t.fidelity
                {
                    *lid = resolve_alias(lid, &aliases)?;
                    if *lid == id {
                        return Err(GraphError::InvalidModel {
                            card_id: id,
                            reason: format!("Tab {} cannot link to its own card.", t.id),
                        });
                    }
                }
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                let model = card.model.get_or_insert_with(|| ModelLayer {
                    tabs: Vec::new(),
                    active_tab: t.id.clone(),
                    symbols: BTreeMap::new(),
                    iterative: false,
                });
                if let Some(existing) = model.tabs.iter_mut().find(|x| x.id == t.id) {
                    *existing = t.clone();
                } else {
                    model.tabs.push(t.clone());
                }
                if *activate || model.tabs.len() == 1 {
                    model.active_tab = t.id;
                }
                card.revision = next_rev;
            }
            Command::PatchTabLines {
                card_id,
                tab_id,
                lines,
            } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                let model = card.model.as_mut().ok_or_else(|| GraphError::InvalidModel {
                    card_id: id.clone(),
                    reason: "Card has no model layer.".to_string(),
                })?;
                let tab = model
                    .tabs
                    .iter_mut()
                    .find(|t| t.id == *tab_id)
                    .ok_or_else(|| GraphError::InvalidModel {
                        card_id: id.clone(),
                        reason: format!("Unknown tab {tab_id}."),
                    })?;
                tab.lines = lines.clone();
                card.revision = next_rev;
            }
            Command::RemoveTab { card_id, tab_id } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                let model = card.model.as_mut().ok_or_else(|| GraphError::InvalidModel {
                    card_id: id.clone(),
                    reason: "Card has no model layer.".to_string(),
                })?;
                if model.tabs.len() <= 1 {
                    return Err(GraphError::InvalidModel {
                        card_id: id,
                        reason: "Cannot remove the last tab of a model.".to_string(),
                    });
                }
                let before = model.tabs.len();
                model.tabs.retain(|t| t.id != *tab_id);
                if model.tabs.len() == before {
                    return Err(GraphError::InvalidModel {
                        card_id: id,
                        reason: format!("Unknown tab {tab_id}."),
                    });
                }
                if model.active_tab == *tab_id {
                    model.active_tab = model.tabs[0].id.clone();
                }
                card.revision = next_rev;
            }
            Command::SetSymbolMeta {
                card_id,
                symbol,
                meta,
            } => {
                let id = resolve_alias(card_id, &aliases)?;
                if let Some(u) = &meta.unit {
                    if !is_valid_unit(u) {
                        return Err(GraphError::InvalidModel {
                            card_id: id,
                            reason: format!("Unsupported unit '{u}' on symbol {symbol}."),
                        });
                    }
                }
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                let model = card.model.as_mut().ok_or_else(|| GraphError::InvalidModel {
                    card_id: id.clone(),
                    reason: "Card has no model layer.".to_string(),
                })?;
                model.symbols.insert(symbol.clone(), meta.clone());
                card.revision = next_rev;
            }
            Command::SetMuted { card_id, muted } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                card.muted = *muted;
                card.revision = next_rev;
            }
            Command::SetTags { card_id, tags } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                card.tags = tags.clone();
                card.revision = next_rev;
            }
            Command::SetPlanes { card_id, planes } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                card.planes = *planes;
                card.revision = next_rev;
            }
            Command::SetCount {
                card_id,
                count,
                active_count,
            } => {
                let id = resolve_alias(card_id, &aliases)?;
                if !count.is_finite() || *count < 0.0 {
                    return Err(GraphError::InvalidModel {
                        card_id: id,
                        reason: "Card count must be finite and non-negative.".to_string(),
                    });
                }
                if let Some(ac) = active_count {
                    if !ac.is_finite() || *ac < 0.0 {
                        return Err(GraphError::InvalidModel {
                            card_id: id,
                            reason: "Card activeCount must be finite and non-negative.".to_string(),
                        });
                    }
                }
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                card.count = *count;
                card.active_count = *active_count;
                card.revision = next_rev;
            }
            Command::AddLink { link, alias } => {
                let mut l = link.clone();
                if l.id.trim().is_empty() {
                    l.id = gen_id("l", next_seq, |cand| doc.links.contains_key(cand));
                }
                if doc.links.contains_key(&l.id) {
                    return Err(GraphError::DuplicateLink(l.id));
                }
                resolve_anchor_alias(&mut l.from, &aliases)?;
                resolve_anchor_alias(&mut l.to, &aliases)?;
                if !doc.cards.contains_key(l.from.card_id()) {
                    return Err(GraphError::CardNotFound(l.from.card_id().to_string()));
                }
                if !doc.cards.contains_key(l.to.card_id()) {
                    return Err(GraphError::CardNotFound(l.to.card_id().to_string()));
                }
                if matches!(l.kind, LinkKind::Flow { .. })
                    && l.from.card_id() == l.to.card_id()
                {
                    return Err(GraphError::InvalidLink(
                        "Self-loop flow link on the same card is not allowed.".to_string(),
                    ));
                }
                if let LinkKind::Provenance {
                    ref mut pinned_revision,
                    ..
                } = l.kind
                {
                    if *pinned_revision == 0 {
                        *pinned_revision = doc.cards[l.from.card_id()].revision;
                    }
                }
                if let Some(a) = alias {
                    aliases.insert(a.clone(), l.id.clone());
                }
                doc.links.insert(l.id.clone(), l);
            }
            Command::SetLinkMuted { link_id, muted } => {
                let id = resolve_alias(link_id, &aliases)?;
                let link = doc
                    .links
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::LinkNotFound(id.clone()))?;
                link.muted = *muted;
            }
            Command::DeleteLinks { link_ids } => {
                for raw_id in link_ids {
                    let id = resolve_alias(raw_id, &aliases)?;
                    if doc.links.remove(&id).is_none() {
                        return Err(GraphError::LinkNotFound(id));
                    }
                }
            }
            Command::UpsertCase { case } => {
                let mut c = case.clone();
                for (sym, expr) in &c.overrides {
                    if expr.contains(['=', '<', '>', '≤', '≥']) {
                        return Err(GraphError::InvalidCase(format!(
                            "Case override for {sym} must be a value expression without relation operators."
                        )));
                    }
                }
                // Resolve aliases in tab_selections, muted_cards, active_counts
                let mut resolved_tabs = BTreeMap::new();
                for (cid, tid) in c.tab_selections {
                    resolved_tabs.insert(resolve_alias(&cid, &aliases)?, tid);
                }
                c.tab_selections = resolved_tabs;
                let mut resolved_muted = Vec::with_capacity(c.muted_cards.len());
                for cid in c.muted_cards {
                    resolved_muted.push(resolve_alias(&cid, &aliases)?);
                }
                c.muted_cards = resolved_muted;
                let mut resolved_counts = BTreeMap::new();
                for (cid, cnt) in c.active_counts {
                    resolved_counts.insert(resolve_alias(&cid, &aliases)?, cnt);
                }
                c.active_counts = resolved_counts;

                if let Some(existing) = doc.cases.iter_mut().find(|x| x.id == c.id) {
                    *existing = c;
                } else {
                    doc.cases.push(c);
                }
            }
            Command::SetActiveCases { case_ids } => {
                for cid in case_ids {
                    if !doc.cases.iter().any(|c| c.id == *cid) {
                        return Err(GraphError::CaseNotFound(cid.clone()));
                    }
                }
                doc.active_cases = case_ids.clone();
            }
            Command::AdoptCase { case_id } => {
                let case = doc
                    .cases
                    .iter()
                    .find(|c| c.id == *case_id)
                    .ok_or_else(|| GraphError::CaseNotFound(case_id.clone()))?
                    .clone();
                for (cid, tid) in &case.tab_selections {
                    if let Some(card) = doc.cards.get_mut(cid) {
                        if let Some(model) = &mut card.model {
                            if model.tabs.iter().any(|t| t.id == *tid) {
                                model.active_tab = tid.clone();
                                card.revision = next_rev;
                            }
                        }
                    }
                }
                for cid in &case.muted_cards {
                    if let Some(card) = doc.cards.get_mut(cid) {
                        card.muted = true;
                        card.revision = next_rev;
                    }
                }
                for (cid, &ac) in &case.active_counts {
                    if let Some(card) = doc.cards.get_mut(cid) {
                        card.active_count = Some(ac);
                        card.revision = next_rev;
                    }
                }
                for added_card in &case.added_cards {
                    let mut c = added_card.clone();
                    c.revision = next_rev;
                    doc.cards.insert(c.id.clone(), c);
                    geometry_changed = true;
                }
                for added_link in &case.added_links {
                    doc.links.insert(added_link.id.clone(), added_link.clone());
                }
                if let Some(existing) = doc.cases.iter_mut().find(|c| c.id == *case_id) {
                    existing.status = CaseStatus::Adopted;
                }
            }
            Command::DeleteCase { case_id } => {
                if doc.cases.len() <= 1 {
                    return Err(GraphError::InvalidCase(
                        "Cannot delete the last remaining case.".to_string(),
                    ));
                }
                let before = doc.cases.len();
                doc.cases.retain(|c| c.id != *case_id);
                if doc.cases.len() == before {
                    return Err(GraphError::CaseNotFound(case_id.clone()));
                }
                doc.active_cases.retain(|id| id != case_id);
                if doc.active_cases.is_empty() {
                    doc.active_cases.push(doc.cases[0].id.clone());
                }
            }
            Command::AttachMarkup { card_id, strokes } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                card.markup.extend(strokes.iter().cloned());
                card.revision = next_rev;
            }
            Command::ClearMarkup { card_id } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                card.markup.clear();
                card.revision = next_rev;
            }
            Command::SetCardData { card_id, data } => {
                let id = resolve_alias(card_id, &aliases)?;
                if let Some(d) = data {
                    if let Some(csv) = &d.inline_csv {
                        if csv.len() > 65_536 {
                            return Err(GraphError::InvalidModel {
                                card_id: id,
                                reason: "inlineCsv exceeds 64 KiB limit".to_string(),
                            });
                        }
                    }
                }
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                card.data = data.clone();
                card.revision = next_rev;
            }
        }
    }

    doc.revision = next_rev;
    let diff = compute_diff(current, &doc);
    Ok((
        doc,
        ApplyResult {
            revision: next_rev,
            aliases,
            diff,
            geometry_changed,
        },
    ))
}

fn gen_id<F>(prefix: &str, seq: &mut u64, exists: F) -> String
where
    F: Fn(&str) -> bool,
{
    loop {
        let cand = format!("{prefix}-{}", *seq);
        *seq += 1;
        if !exists(&cand) {
            return cand;
        }
    }
}

fn resolve_alias(raw: &str, aliases: &BTreeMap<String, String>) -> Result<String, GraphError> {
    if let Some(key) = raw.strip_prefix('$') {
        aliases
            .get(key)
            .cloned()
            .ok_or_else(|| GraphError::UnknownAlias(raw.to_string()))
    } else {
        Ok(raw.to_string())
    }
}

fn resolve_anchor_alias(
    anchor: &mut LinkAnchor,
    aliases: &BTreeMap<String, String>,
) -> Result<(), GraphError> {
    match anchor {
        LinkAnchor::Card { card_id }
        | LinkAnchor::Symbol { card_id, .. }
        | LinkAnchor::Region { card_id, .. } => {
            *card_id = resolve_alias(card_id, aliases)?;
        }
    }
    Ok(())
}

fn resolve_model_aliases(
    model: &mut ModelLayer,
    aliases: &BTreeMap<String, String>,
) -> Result<(), GraphError> {
    for t in &mut model.tabs {
        if let TabFidelity::Linked { card_id } = &mut t.fidelity {
            *card_id = resolve_alias(card_id, aliases)?;
        }
    }
    Ok(())
}

pub(crate) fn validate_parent(
    doc: &Document,
    child_id: &str,
    parent_id: &str,
) -> Result<(), GraphError> {
    if child_id == parent_id {
        return Err(GraphError::InvalidHierarchy {
            card_id: child_id.to_string(),
            reason: "Card cannot be its own parent.".to_string(),
        });
    }
    let parent = doc.cards.get(parent_id).ok_or_else(|| {
        GraphError::InvalidHierarchy {
            card_id: child_id.to_string(),
            reason: format!("Parent card {parent_id} not found."),
        }
    })?;
    let mut cur = parent.parent_id.as_deref();
    let mut seen = HashSet::new();
    while let Some(pid) = cur {
        if pid == child_id || !seen.insert(pid) {
            return Err(GraphError::InvalidHierarchy {
                card_id: child_id.to_string(),
                reason: "Circular subsystem containment detected.".to_string(),
            });
        }
        cur = doc.cards.get(pid).and_then(|c| c.parent_id.as_deref());
    }
    Ok(())
}

pub(crate) fn validate_rect(card_id: &str, r: Rect) -> Result<(), GraphError> {
    if !r.x.is_finite()
        || !r.y.is_finite()
        || !r.width.is_finite()
        || !r.height.is_finite()
        || r.width < 0.0
        || r.height < 0.0
    {
        return Err(GraphError::InvalidRect {
            card_id: card_id.to_string(),
        });
    }
    Ok(())
}

pub(crate) fn is_valid_unit(unit: &str) -> bool {
    let trimmed = unit.trim();
    matches!(trimmed, "°C" | "degC" | "°F" | "degF") || parse_unit_expression(trimmed).is_ok()
}

pub(crate) fn validate_model(card_id: &str, model: &ModelLayer) -> Result<(), GraphError> {
    if model.tabs.is_empty() {
        return Err(GraphError::InvalidModel {
            card_id: card_id.to_string(),
            reason: "Model layer must have at least one tab.".to_string(),
        });
    }
    let mut seen_tabs = HashSet::new();
    for t in &model.tabs {
        if !seen_tabs.insert(&t.id) {
            return Err(GraphError::InvalidModel {
                card_id: card_id.to_string(),
                reason: format!("Duplicate tab id {}.", t.id),
            });
        }
        if let TabFidelity::Linked {
            card_id: linked_id,
        } = &t.fidelity
        {
            if linked_id == card_id {
                return Err(GraphError::InvalidModel {
                    card_id: card_id.to_string(),
                    reason: format!("Tab {} cannot link to its own card.", t.id),
                });
            }
        }
    }
    if !model.tabs.iter().any(|t| t.id == model.active_tab) {
        return Err(GraphError::InvalidModel {
            card_id: card_id.to_string(),
            reason: format!("Active tab {} not found.", model.active_tab),
        });
    }
    for (sym, meta) in &model.symbols {
        if let Some(u) = &meta.unit {
            if !is_valid_unit(u) {
                return Err(GraphError::InvalidModel {
                    card_id: card_id.to_string(),
                    reason: format!("Unsupported unit '{u}' on symbol {sym}."),
                });
            }
        }
    }
    Ok(())
}

pub fn compute_diff(before: &Document, after: &Document) -> ProposalDiff {
    let mut added_cards = Vec::new();
    let mut updated_cards = Vec::new();
    let mut removed_cards = Vec::new();
    let mut semantic_changes = Vec::new();

    for (id, card) in &after.cards {
        match before.cards.get(id) {
            None => added_cards.push(id.clone()),
            Some(prev) if prev != card => {
                updated_cards.push(id.clone());
                if prev.muted != card.muted {
                    semantic_changes.push(SemanticChange::CardMuted {
                        card_id: id.clone(),
                        muted: card.muted,
                    });
                }
                if let (Some(bm), Some(am)) = (&prev.model, &card.model) {
                    if bm.active_tab != am.active_tab {
                        semantic_changes.push(SemanticChange::TabSwitched {
                            card_id: id.clone(),
                            from_tab: bm.active_tab.clone(),
                            to_tab: am.active_tab.clone(),
                        });
                    }
                    for t_after in &am.tabs {
                        if let Some(t_before) = bm.tabs.iter().find(|x| x.id == t_after.id) {
                            if t_before.lines != t_after.lines {
                                semantic_changes.push(SemanticChange::LinesChanged {
                                    card_id: id.clone(),
                                    tab_id: t_after.id.clone(),
                                    before: t_before.lines.clone(),
                                    after: t_after.lines.clone(),
                                });
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }
    for id in before.cards.keys() {
        if !after.cards.contains_key(id) {
            removed_cards.push(id.clone());
        }
    }

    let before_links: BTreeSet<&String> = before.links.keys().collect();
    let after_links: BTreeSet<&String> = after.links.keys().collect();
    let added_links = after_links
        .difference(&before_links)
        .map(|s| (*s).clone())
        .collect();
    let removed_links = before_links
        .difference(&after_links)
        .map(|s| (*s).clone())
        .collect();

    ProposalDiff {
        added_cards,
        updated_cards,
        removed_cards,
        added_links,
        removed_links,
        semantic_changes,
    }
}
