//! Transactional CommandBatch validation and execution for `Card + Link + Case`.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use manifold_protocol::{
    compute_tab_gate_keys, normalize_rhs, parse_gate_header, rename_gate_key_symbol, Card,
    CaseStatus, Command, CommandBatch, Document, GateMeta, Link, LinkAnchor, LinkKind, ModelLayer,
    PlaneState, ProposalChangeClass, ProposalDiff, Rect, RevId, ScalarOrExpr, SemanticChange,
    SketchMark, SketchModifier, SymbolRole, Tab, TabFidelity, ViewKind, VisualLayer,
};
use manifold_units::{is_known_unit, parse_unit_expression};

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
                    c.id = gen_id("c", next_seq, |id| card_id_taken(&doc, id));
                }
                if doc.cards.contains_key(&c.id) {
                    return Err(GraphError::DuplicateCard(c.id));
                }
                if let Some(pid) = &mut c.parent_id {
                    *pid = resolve_alias(pid, &aliases)?;
                    validate_parent(&doc, &c.id, pid)?;
                }
                resolve_visual_aliases(&mut c.visual, &aliases)?;
                if let Some(model) = &mut c.model {
                    resolve_model_aliases(model, &aliases)?;
                }
                validate_card_fields(&c, |cid| doc.cards.contains_key(cid))?;
                c.revision = next_rev;
                if let Some(a) = alias {
                    aliases.insert(a.clone(), c.id.clone());
                }
                doc.cards.insert(c.id.clone(), c);
                geometry_changed = true;
            }
            Command::MoveCards { moves } => {
                for m in moves {
                    let (id, card) = card_mut(&mut doc, &m.card_id, &aliases)?;
                    let next_rect = Rect {
                        x: m.x,
                        y: m.y,
                        width: m.width.unwrap_or(card.bounds.width),
                        height: m.height.unwrap_or(card.bounds.height),
                    };
                    validate_rect(&id, next_rect)?;
                    card.bounds = next_rect;
                    geometry_changed = true;
                }
            }
            Command::UpdateCard { card_id, patch } => {
                let id = resolve_alias(card_id, &aliases)?;
                let next_parent = match &patch.parent_id {
                    Some(Some(raw_pid)) => {
                        let pid = resolve_alias(raw_pid, &aliases)?;
                        validate_parent(&doc, &id, &pid)?;
                        Some(Some(pid))
                    }
                    Some(None) => Some(None),
                    None => None,
                };
                let next_visual = match &patch.visual {
                    Some(vp) => {
                        let mut v = vp.clone();
                        resolve_visual_aliases(&mut v, &aliases)?;
                        validate_visual(&id, &v, |cid| doc.cards.contains_key(cid))?;
                        Some(v)
                    }
                    None => None,
                };
                let next_model = match &patch.model {
                    Some(mp) => {
                        let mut m = mp.clone();
                        if let Some(model) = &mut m {
                            resolve_model_aliases(model, &aliases)?;
                            validate_model(&id, model, |cid| doc.cards.contains_key(cid))?;
                        }
                        Some(m)
                    }
                    None => None,
                };
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                let mut content_changed = false;
                if let Some(name) = &patch.name {
                    card.name = name.clone();
                }
                if let Some(parent_patch) = next_parent {
                    card.parent_id = parent_patch;
                }
                if let Some(bounds) = patch.bounds {
                    validate_rect(&id, bounds)?;
                    card.bounds = bounds;
                    geometry_changed = true;
                }
                if let Some(visual_patch) = next_visual {
                    if card.visual != visual_patch {
                        let is_visual_asset = |v: &Option<VisualLayer>| {
                            matches!(
                                v,
                                Some(VisualLayer::Media { .. } | VisualLayer::Crop { .. })
                            )
                        };
                        if is_visual_asset(&card.visual) || is_visual_asset(&visual_patch) {
                            content_changed = true;
                        }
                        card.visual = visual_patch;
                    }
                }
                if let Some(model_patch) = next_model {
                    if card.model != model_patch {
                        content_changed = true;
                    }
                    card.model = model_patch;
                }
                if let Some(data_patch) = &patch.data {
                    if card.data != *data_patch {
                        content_changed = true;
                    }
                    card.data = data_patch.clone();
                }
                if content_changed {
                    card.revision = next_rev;
                }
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
                // Unparent children, detach dangling TabFidelity::Linked pointers & Crop refs
                for card in doc.cards.values_mut() {
                    if detach_deleted_card_refs(card, &to_remove) {
                        card.revision = next_rev;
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
                    case.muted_gates.retain(|cid, _| !to_remove.contains(cid));
                    case.active_counts.retain(|cid, _| !to_remove.contains(cid));
                    case.overrides.retain(|k, _| {
                        k.split_once('.')
                            .is_none_or(|(cid, _)| !to_remove.contains(cid))
                    });
                    for added_card in &mut case.added_cards {
                        detach_deleted_card_refs(added_card, &to_remove);
                    }
                    case.added_links.retain(|link| {
                        !to_remove.contains(link.from.card_id())
                            && !to_remove.contains(link.to.card_id())
                    });
                }
                geometry_changed = true;
            }
            Command::SetActiveTab { card_id, tab_id } => {
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                let model = model_mut(&id, card)?;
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
                if t.id.trim().is_empty() {
                    return Err(GraphError::InvalidModel {
                        card_id: id,
                        reason: "Tab id must be non-empty.".to_string(),
                    });
                }
                if let TabFidelity::Linked {
                    card_id: ref mut lid,
                } = t.fidelity
                {
                    *lid = resolve_alias(lid, &aliases)?;
                    validate_linked_target(&id, &t.id, lid, |cid| doc.cards.contains_key(cid))?;
                }
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                let model = card.model.get_or_insert_with(|| ModelLayer {
                    tabs: Vec::new(),
                    active_tab: t.id.clone(),
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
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
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                let model = model_mut(&id, card)?;
                let tab = model
                    .tabs
                    .iter_mut()
                    .find(|t| t.id == *tab_id)
                    .ok_or_else(|| GraphError::InvalidModel {
                        card_id: id.clone(),
                        reason: format!("Unknown tab {tab_id}."),
                    })?;
                let old_lines = std::mem::replace(&mut tab.lines, lines.clone());
                let key_remap = compute_gate_key_migration(&old_lines, lines);
                if !key_remap.is_empty() {
                    let mut migrated = BTreeMap::new();
                    for (old_k, meta) in std::mem::take(&mut model.gates) {
                        let new_k = key_remap.get(&old_k).cloned().unwrap_or(old_k);
                        migrated.insert(new_k, meta);
                    }
                    model.gates = migrated;
                }
                card.revision = next_rev;
                if !key_remap.is_empty() {
                    for case in &mut doc.cases {
                        if let Some(list) = case.muted_gates.get_mut(&id) {
                            for k in list.iter_mut() {
                                if let Some(nk) = key_remap.get(k) {
                                    *k = nk.clone();
                                }
                            }
                            list.sort();
                            list.dedup();
                        }
                    }
                }
            }
            Command::RemoveTab { card_id, tab_id } => {
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                let model = model_mut(&id, card)?;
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
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                if let Some(u) = &meta.unit {
                    if !is_valid_unit(u) {
                        return Err(GraphError::InvalidModel {
                            card_id: id,
                            reason: format!("Unsupported unit '{u}' on symbol {symbol}."),
                        });
                    }
                }
                let model = model_mut(&id, card)?;
                model.symbols.insert(symbol.clone(), meta.clone());
                card.revision = next_rev;
            }
            Command::SetGateMeta {
                card_id,
                gate_key,
                meta,
            } => {
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                let key = gate_key.trim();
                if key.is_empty() {
                    return Err(GraphError::InvalidModel {
                        card_id: id,
                        reason: "gateKey must be non-empty.".to_string(),
                    });
                }
                let model = model_mut(&id, card)?;
                match meta {
                    None => {
                        model.gates.remove(key);
                    }
                    Some(m) if m.is_default() => {
                        model.gates.remove(key);
                    }
                    Some(m) => {
                        model.gates.insert(key.to_string(), m.clone());
                    }
                }
                card.revision = next_rev;
            }
            Command::SetMuted { card_id, muted } => {
                let (_, card) = card_mut(&mut doc, card_id, &aliases)?;
                card.muted = *muted;
                card.revision = next_rev;
            }
            Command::SetTags { card_id, tags } => {
                let (_, card) = card_mut(&mut doc, card_id, &aliases)?;
                card.tags = tags.clone();
            }
            Command::SetPlanes { card_id, planes } => {
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                validate_planes(&id, planes)?;
                card.planes = *planes;
            }
            Command::SetCount {
                card_id,
                count,
                active_count,
            } => {
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                validate_card_count(&id, *count, *active_count)?;
                card.count = *count;
                card.active_count = *active_count;
                card.revision = next_rev;
            }
            Command::AddLink { link, alias } => {
                let mut l = link.clone();
                if l.id.trim().is_empty() {
                    l.id = gen_id("l", next_seq, |cand| link_id_taken(&doc, cand));
                }
                if doc.links.contains_key(&l.id) {
                    return Err(GraphError::DuplicateLink(l.id));
                }
                resolve_link_anchors(&mut l, &aliases)?;
                validate_link_endpoints(&doc, &l)?;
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
                if c.id.trim().is_empty() {
                    return Err(GraphError::InvalidCase(
                        "Case id must be non-empty.".to_string(),
                    ));
                }
                c.overrides = c
                    .overrides
                    .into_iter()
                    .map(|(sym, expr)| {
                        if expr.contains(['=', '<', '>', '≤', '≥']) {
                            return Err(GraphError::InvalidCase(format!(
                                "Case override for {sym} must be a value expression without relation operators."
                            )));
                        }
                        let key = match sym.split_once('.') {
                            Some((cid, s)) => format!("{}.{s}", resolve_alias(cid, &aliases)?),
                            None => sym,
                        };
                        Ok((key, expr))
                    })
                    .collect::<Result<_, _>>()?;
                c.tab_selections = c
                    .tab_selections
                    .into_iter()
                    .map(|(cid, tid)| Ok((resolve_alias(&cid, &aliases)?, tid)))
                    .collect::<Result<_, GraphError>>()?;
                c.muted_cards = c
                    .muted_cards
                    .into_iter()
                    .map(|cid| resolve_alias(&cid, &aliases))
                    .collect::<Result<_, _>>()?;
                c.muted_gates = c
                    .muted_gates
                    .into_iter()
                    .map(|(cid, mut keys)| {
                        let resolved = resolve_alias(&cid, &aliases)?;
                        keys.retain(|k| !k.trim().is_empty());
                        keys.sort();
                        keys.dedup();
                        Ok((resolved, keys))
                    })
                    .collect::<Result<BTreeMap<_, _>, GraphError>>()?;
                c.muted_gates.retain(|_, keys| !keys.is_empty());
                c.active_counts = c
                    .active_counts
                    .into_iter()
                    .map(|(cid, cnt)| {
                        if !cnt.is_finite() || cnt < 0.0 {
                            return Err(GraphError::InvalidCase(format!(
                                "Case '{}' has invalid activeCount {cnt} for card '{cid}'.",
                                c.id
                            )));
                        }
                        Ok((resolve_alias(&cid, &aliases)?, cnt))
                    })
                    .collect::<Result<_, _>>()?;
                let added_ids: HashSet<String> = c
                    .added_cards
                    .iter()
                    .filter(|ac| !ac.id.is_empty())
                    .map(|ac| ac.id.clone())
                    .collect();
                let card_exists =
                    |cid: &str| doc.cards.contains_key(cid) || added_ids.contains(cid);
                for added_card in &mut c.added_cards {
                    if let Some(pid) = &mut added_card.parent_id {
                        *pid = resolve_alias(pid, &aliases)?;
                    }
                    resolve_visual_aliases(&mut added_card.visual, &aliases)?;
                    if let Some(model) = &mut added_card.model {
                        resolve_model_aliases(model, &aliases)?;
                    }
                    validate_card_fields(added_card, card_exists)?;
                }
                for added_link in &mut c.added_links {
                    resolve_link_anchors(added_link, &aliases)?;
                }
                c.added_links = dedup_links(c.added_links);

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
                for (cid, keys) in &case.muted_gates {
                    if let Some(card) = doc.cards.get_mut(cid) {
                        if let Some(model) = &mut card.model {
                            for key in keys {
                                let entry = model.gates.entry(key.clone()).or_default();
                                entry.muted = true;
                            }
                            card.revision = next_rev;
                        }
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
                    if c.id.trim().is_empty() {
                        c.id = gen_id("c", next_seq, |id| card_id_taken(&doc, id));
                    }
                    c.revision = next_rev;
                    doc.cards.insert(c.id.clone(), c);
                    geometry_changed = true;
                }
                for added_link in &case.added_links {
                    let mut l = added_link.clone();
                    if !doc.cards.contains_key(l.from.card_id())
                        || !doc.cards.contains_key(l.to.card_id())
                    {
                        continue;
                    }
                    let already_exists = doc.links.values().any(|existing| {
                        existing.from == l.from
                            && existing.to == l.to
                            && existing.kind == l.kind
                    });
                    if already_exists {
                        continue;
                    }
                    if l.id.trim().is_empty() || doc.links.contains_key(&l.id) {
                        l.id = gen_id("l", next_seq, |cand| link_id_taken(&doc, cand));
                    }
                    doc.links.insert(l.id.clone(), l);
                }
                // Persist Case.overrides into target cards' active tab equations:
                // Pass 1: global overrides (`"<sym>"`), applied to cards referencing or assigning `<sym>`.
                for (key, expr) in &case.overrides {
                    if key.contains('.') {
                        continue;
                    }
                    for card in doc.cards.values_mut() {
                        let Some(model) = &mut card.model else {
                            continue;
                        };
                        let Some(tab) = active_tab_mut(model) else {
                            continue;
                        };
                        let touches_sym = tab
                            .lines
                            .iter()
                            .any(|line| line_mentions_ident(line, key));
                        if touches_sym {
                            apply_override_to_lines(&mut tab.lines, key, expr);
                            card.revision = next_rev;
                        }
                    }
                }
                // Pass 2: card-scoped overrides (`"<card_id>.<sym>"`), taking precedence over global ones.
                for (key, expr) in &case.overrides {
                    let Some((cid, sym)) = key.split_once('.') else {
                        continue;
                    };
                    if let Some(card) = doc.cards.get_mut(cid) {
                        if let Some(model) = &mut card.model {
                            if let Some(tab) = active_tab_mut(model) {
                                apply_override_to_lines(&mut tab.lines, sym, expr);
                                card.revision = next_rev;
                            }
                        }
                    }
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
                let (_, card) = card_mut(&mut doc, card_id, &aliases)?;
                card.markup.extend(strokes.iter().cloned());
            }
            Command::ClearMarkup { card_id } => {
                let (_, card) = card_mut(&mut doc, card_id, &aliases)?;
                card.markup.clear();
            }
            Command::SetCardData { card_id, data } => {
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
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
                card.data = data.clone();
                card.revision = next_rev;
            }
            Command::SetIterative { card_id, iterative } => {
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                let model = model_mut(&id, card)?;
                model.iterative = *iterative;
                card.revision = next_rev;
            }
            Command::RenameSymbol {
                card_id,
                old_name,
                new_name,
            } => {
                let (id, card) = card_mut(&mut doc, card_id, &aliases)?;
                let old_sym = old_name.trim();
                let new_sym = new_name.trim();
                if !is_valid_ident(old_sym) {
                    return Err(GraphError::InvalidModel {
                        card_id: id,
                        reason: format!("Invalid source symbol name '{old_name}'."),
                    });
                }
                if !is_valid_ident(new_sym) {
                    return Err(GraphError::InvalidModel {
                        card_id: id,
                        reason: format!("Invalid target symbol name '{new_name}'."),
                    });
                }
                let model = model_mut(&id, card)?;
                if old_sym != new_sym {
                    let collides = model.tabs.iter().any(|tab| {
                        tab.lines.iter().any(|line| {
                            let (code, _) = split_code_and_comment(line);
                            match_assignment(code).is_some_and(|(_, lhs, _, _)| lhs == new_sym)
                        })
                    });
                    if collides {
                        return Err(GraphError::InvalidModel {
                            card_id: id,
                            reason: format!(
                                "Symbol '{new_sym}' is already defined on this card."
                            ),
                        });
                    }
                    for tab in &mut model.tabs {
                        for line in &mut tab.lines {
                            *line = rename_symbol_in_line(line, old_sym, new_sym);
                        }
                    }
                    if let Some(meta) = model.symbols.remove(old_sym) {
                        model.symbols.insert(new_sym.to_string(), meta);
                    }
                    if !model.gates.is_empty() {
                        let mut renamed_gates = BTreeMap::new();
                        for (k, v) in std::mem::take(&mut model.gates) {
                            let nk = rename_gate_key_symbol(&k, old_sym, new_sym).unwrap_or(k);
                            renamed_gates.insert(nk, v);
                        }
                        model.gates = renamed_gates;
                    }
                    card.revision = next_rev;

                    // Cascade to LinkAnchor::Symbol on document links & case added_links
                    for link in doc.links.values_mut() {
                        rename_symbol_in_link(link, &id, old_sym, new_sym);
                    }
                    let old_scoped = format!("{id}.{old_sym}");
                    let new_scoped = format!("{id}.{new_sym}");
                    for case in &mut doc.cases {
                        if let Some(expr) = case.overrides.remove(&old_scoped) {
                            case.overrides.insert(new_scoped.clone(), expr);
                        }
                        if let Some(keys) = case.muted_gates.get_mut(&id) {
                            for k in keys.iter_mut() {
                                if let Some(nk) = rename_gate_key_symbol(k, old_sym, new_sym) {
                                    *k = nk;
                                }
                            }
                            keys.sort();
                            keys.dedup();
                        }
                        for link in &mut case.added_links {
                            rename_symbol_in_link(link, &id, old_sym, new_sym);
                        }
                        for added_card in &mut case.added_cards {
                            rename_symbol_in_view(
                                added_card,
                                &id,
                                old_sym,
                                new_sym,
                                &old_scoped,
                                &new_scoped,
                            );
                        }
                    }
                    // Cascade to VisualLayer::View & VisualLayer::Sketch across all cards
                    for other_card in doc.cards.values_mut() {
                        rename_symbol_in_view(
                            other_card,
                            &id,
                            old_sym,
                            new_sym,
                            &old_scoped,
                            &new_scoped,
                        );
                        if other_card.id == id {
                            rename_symbol_in_sketch(other_card, old_sym, new_sym);
                        }
                    }
                }
            }
            Command::UpdateLink {
                link_id,
                kind,
                from,
                to,
                bus_op,
                pinned_revision,
            } => {
                let id = resolve_alias(link_id, &aliases)?;
                let mut updated = doc
                    .links
                    .get(&id)
                    .cloned()
                    .ok_or_else(|| GraphError::LinkNotFound(id.clone()))?;
                if let Some(new_from) = from {
                    updated.from = new_from.clone();
                    resolve_anchor_alias(&mut updated.from, &aliases)?;
                }
                if let Some(new_to) = to {
                    updated.to = new_to.clone();
                    resolve_anchor_alias(&mut updated.to, &aliases)?;
                }
                if let Some(new_kind) = kind {
                    updated.kind = new_kind.clone();
                }
                validate_link_endpoints(&doc, &updated)?;
                if let LinkKind::Provenance {
                    ref mut pinned_revision,
                    ..
                } = updated.kind
                {
                    if *pinned_revision == 0 {
                        *pinned_revision = doc.cards[updated.from.card_id()].revision;
                    }
                }
                if let Some(opt_rev) = pinned_revision {
                    match &mut updated.kind {
                        LinkKind::Provenance {
                            pinned_revision: pr,
                            ..
                        } => {
                            *pr = match opt_rev {
                                Some(r) if *r > 0 => *r,
                                _ => doc.cards[updated.from.card_id()].revision,
                            };
                        }
                        LinkKind::Flow { .. } => {
                            return Err(GraphError::InvalidLink(
                                "Cannot set pinned_revision on a Flow link.".to_string(),
                            ));
                        }
                    }
                }
                if let Some(op) = bus_op {
                    match &updated.to {
                        LinkAnchor::Symbol { card_id, symbol } => {
                            let target_card = doc
                                .cards
                                .get_mut(card_id)
                                .ok_or_else(|| GraphError::CardNotFound(card_id.clone()))?;
                            let model = target_card.model.as_mut().ok_or_else(|| {
                                GraphError::InvalidModel {
                                    card_id: card_id.clone(),
                                    reason: "Target card has no model layer.".to_string(),
                                }
                            })?;
                            model.symbols.entry(symbol.clone()).or_default().bus_op = Some(*op);
                            target_card.revision = next_rev;
                        }
                        _ => {
                            return Err(GraphError::InvalidLink(
                                "Cannot set bus_op on a link whose target is not a Symbol anchor."
                                    .to_string(),
                            ));
                        }
                    }
                }
                doc.links.insert(id, updated);
            }
            Command::RenameDocument { id } => {
                let trimmed = id.trim();
                if trimmed.is_empty()
                    || trimmed.len() > 256
                    || trimmed.chars().any(char::is_control)
                {
                    return Err(GraphError::InvalidDocument(
                        "Document id must be non-empty (<= 256 chars) with no control characters."
                            .to_string(),
                    ));
                }
                doc.id = trimmed.to_string();
            }
            Command::PatchSketch {
                card_id,
                frame,
                upsert,
                remove,
                modifiers,
            } => {
                let id = resolve_alias(card_id, &aliases)?;
                let card = doc
                    .cards
                    .get_mut(&id)
                    .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
                if !matches!(card.visual, Some(VisualLayer::Sketch { .. })) {
                    card.visual = Some(VisualLayer::Sketch {
                        marks: Vec::new(),
                        frame: None,
                        modifiers: Vec::new(),
                        handles: Vec::new(),
                    });
                }
                if let Some(VisualLayer::Sketch {
                    marks: marks_vec,
                    frame: frame_opt,
                    modifiers: mods_vec,
                    ..
                }) = &mut card.visual
                {
                    if let Some(f) = frame {
                        *frame_opt = Some(f.clone());
                    }
                    if !remove.is_empty() {
                        let rm: HashSet<&str> = remove.iter().map(String::as_str).collect();
                        marks_vec.retain(|m| sketch_mark_id(m).is_none_or(|mid| !rm.contains(mid)));
                    }
                    for mark in upsert {
                        if let Some(mid) = sketch_mark_id(mark) {
                            if let Some(pos) =
                                marks_vec.iter().position(|m| sketch_mark_id(m) == Some(mid))
                            {
                                marks_vec[pos] = mark.clone();
                            } else {
                                marks_vec.push(mark.clone());
                            }
                        } else {
                            marks_vec.push(mark.clone());
                        }
                    }
                    if marks_vec.len() > 256 {
                        return Err(GraphError::InvalidModel {
                            card_id: id,
                            reason: "Sketch exceeds maximum of 256 marks.".to_string(),
                        });
                    }
                    if let Some(m) = modifiers {
                        if m.len() > 8 {
                            return Err(GraphError::InvalidModel {
                                card_id: id,
                                reason: "Sketch exceeds maximum of 8 root modifiers.".to_string(),
                            });
                        }
                        *mods_vec = m.clone();
                    }
                }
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

fn card_mut<'a>(
    doc: &'a mut Document,
    raw_id: &str,
    aliases: &BTreeMap<String, String>,
) -> Result<(String, &'a mut Card), GraphError> {
    let id = resolve_alias(raw_id, aliases)?;
    let card = doc
        .cards
        .get_mut(&id)
        .ok_or_else(|| GraphError::CardNotFound(id.clone()))?;
    Ok((id, card))
}

fn model_mut<'a>(card_id: &str, card: &'a mut Card) -> Result<&'a mut ModelLayer, GraphError> {
    card.model.as_mut().ok_or_else(|| GraphError::InvalidModel {
        card_id: card_id.to_string(),
        reason: "Card has no model layer.".to_string(),
    })
}

fn sketch_mark_id(m: &SketchMark) -> Option<&str> {
    match m {
        SketchMark::Pen { id, .. }
        | SketchMark::Rect { id, .. }
        | SketchMark::Circle { id, .. }
        | SketchMark::Arc { id, .. }
        | SketchMark::Line { id, .. }
        | SketchMark::Path { id, .. }
        | SketchMark::Dimension { id, .. }
        | SketchMark::Text { id, .. }
        | SketchMark::SampledCurve { id, .. }
        | SketchMark::Group { id, .. } => id.as_deref(),
    }
}

fn rename_ident_in_soe(v: &mut ScalarOrExpr, old_sym: &str, new_sym: &str) {
    if let ScalarOrExpr::Expr(expr) = v {
        *expr = rename_ident_in_expr(expr, old_sym, new_sym);
    }
}

fn rename_in_modifiers(mods: &mut [SketchModifier], old_sym: &str, new_sym: &str) {
    for m in mods {
        match m {
            SketchModifier::Array {
                count,
                count_y,
                step_x,
                step_y,
                radius,
                start_deg,
                sweep_deg,
                active,
                ..
            } => {
                rename_ident_in_soe(count, old_sym, new_sym);
                for o in [count_y, step_x, step_y, radius, start_deg, sweep_deg, active]
                    .into_iter()
                    .flatten()
                {
                    rename_ident_in_soe(o, old_sym, new_sym);
                }
            }
            SketchModifier::Mirror { offset, .. } => {
                if let Some(o) = offset {
                    rename_ident_in_soe(o, old_sym, new_sym);
                }
            }
            SketchModifier::Transform {
                tx,
                ty,
                rot_deg,
                scale,
                ..
            } => {
                for o in [tx, ty, rot_deg, scale].into_iter().flatten() {
                    rename_ident_in_soe(o, old_sym, new_sym);
                }
            }
            SketchModifier::Stack { gap, .. } => {
                if let Some(g) = gap {
                    rename_ident_in_soe(g, old_sym, new_sym);
                }
            }
            SketchModifier::Trim { progress, .. } => {
                rename_ident_in_soe(progress, old_sym, new_sym);
            }
            SketchModifier::Colorize { gate, heatmap, .. } => {
                if gate.as_deref() == Some(old_sym) {
                    *gate = Some(new_sym.to_string());
                }
                if let Some(h) = heatmap {
                    rename_ident_in_soe(h, old_sym, new_sym);
                }
            }
        }
    }
}

fn rename_in_marks(marks: &mut [SketchMark], old_sym: &str, new_sym: &str) {
    for m in marks {
        match m {
            SketchMark::Pen { .. } => {}
            SketchMark::Rect { u, v, w, h, fill, .. } => {
                for val in [u, v, w, h] {
                    rename_ident_in_soe(val, old_sym, new_sym);
                }
                if let Some(f) = fill {
                    rename_ident_in_soe(f, old_sym, new_sym);
                }
            }
            SketchMark::Circle { cu, cv, r, fill, .. } => {
                for val in [cu, cv, r] {
                    rename_ident_in_soe(val, old_sym, new_sym);
                }
                if let Some(f) = fill {
                    rename_ident_in_soe(f, old_sym, new_sym);
                }
            }
            SketchMark::Arc {
                cu,
                cv,
                r,
                start_deg,
                end_deg,
                ..
            } => {
                for val in [cu, cv, r, start_deg, end_deg] {
                    rename_ident_in_soe(val, old_sym, new_sym);
                }
            }
            SketchMark::Line { u1, v1, u2, v2, .. } => {
                for val in [u1, v1, u2, v2] {
                    rename_ident_in_soe(val, old_sym, new_sym);
                }
            }
            SketchMark::Path { points, fill, .. } => {
                for [px, py] in points {
                    rename_ident_in_soe(px, old_sym, new_sym);
                    rename_ident_in_soe(py, old_sym, new_sym);
                }
                if let Some(f) = fill {
                    rename_ident_in_soe(f, old_sym, new_sym);
                }
            }
            SketchMark::Dimension {
                u1,
                v1,
                u2,
                v2,
                gate,
                ..
            } => {
                for o in [u1, v1, u2, v2].into_iter().flatten() {
                    rename_ident_in_soe(o, old_sym, new_sym);
                }
                if gate.as_deref() == Some(old_sym) {
                    *gate = Some(new_sym.to_string());
                }
            }
            SketchMark::Text { u, v, .. } => {
                rename_ident_in_soe(u, old_sym, new_sym);
                rename_ident_in_soe(v, old_sym, new_sym);
            }
            SketchMark::SampledCurve {
                from,
                to,
                x_expr,
                y_expr,
                color_expr,
                ..
            } => {
                for val in [from, to, x_expr, y_expr] {
                    rename_ident_in_soe(val, old_sym, new_sym);
                }
                if let Some(c) = color_expr {
                    rename_ident_in_soe(c, old_sym, new_sym);
                }
            }
            SketchMark::Group {
                visible_if,
                mate,
                marks: inner,
                modifiers,
                ..
            } => {
                if let Some(v) = visible_if {
                    rename_ident_in_soe(v, old_sym, new_sym);
                }
                if let Some([a, b]) = mate {
                    rename_ident_in_soe(a, old_sym, new_sym);
                    rename_ident_in_soe(b, old_sym, new_sym);
                }
                rename_in_marks(inner, old_sym, new_sym);
                rename_in_modifiers(modifiers, old_sym, new_sym);
            }
        }
    }
}

fn rename_symbol_in_sketch(card: &mut Card, old_sym: &str, new_sym: &str) {
    if let Some(VisualLayer::Sketch {
        marks,
        modifiers,
        handles,
        ..
    }) = &mut card.visual
    {
        rename_in_marks(marks, old_sym, new_sym);
        rename_in_modifiers(modifiers, old_sym, new_sym);
        for h in handles {
            if h.symbol == old_sym {
                h.symbol = new_sym.to_string();
            }
            rename_ident_in_soe(&mut h.u, old_sym, new_sym);
            rename_ident_in_soe(&mut h.v, old_sym, new_sym);
        }
    }
}

fn active_tab_mut(model: &mut ModelLayer) -> Option<&mut Tab> {
    let idx = model
        .tabs
        .iter()
        .position(|t| t.id == model.active_tab)
        .unwrap_or(0);
    model.tabs.get_mut(idx)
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

fn card_id_taken(doc: &Document, id: &str) -> bool {
    doc.cards.contains_key(id)
        || doc
            .cases
            .iter()
            .any(|case| case.added_cards.iter().any(|c| c.id == id))
}

fn link_id_taken(doc: &Document, id: &str) -> bool {
    doc.links.contains_key(id)
        || doc
            .cases
            .iter()
            .any(|case| case.added_links.iter().any(|l| l.id == id))
}

fn dedup_links(links: Vec<Link>) -> Vec<Link> {
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut out: Vec<Link> = Vec::with_capacity(links.len());
    for link in links {
        if !link.id.is_empty() && !seen_ids.insert(link.id.clone()) {
            continue;
        }
        let dup_endpoint = out.iter().any(|existing| {
            existing.from == link.from && existing.to == link.to && existing.kind == link.kind
        });
        if dup_endpoint {
            continue;
        }
        out.push(link);
    }
    out
}

fn detach_deleted_card_refs(card: &mut Card, deleted: &HashSet<String>) -> bool {
    if let Some(pid) = &card.parent_id {
        if deleted.contains(pid) {
            card.parent_id = None;
        }
    }
    let mut changed = false;
    if let Some(VisualLayer::Crop { source_card, .. }) = &card.visual {
        if deleted.contains(source_card) {
            card.visual = None;
            changed = true;
        }
    }
    if let Some(model) = &mut card.model {
        for tab in &mut model.tabs {
            if matches!(&tab.fidelity, TabFidelity::Linked { card_id } if deleted.contains(card_id))
            {
                tab.fidelity = TabFidelity::Equations;
                changed = true;
            }
        }
    }
    changed
}

fn is_ident_start(c: char) -> bool {
    c.is_alphabetic() || c == '_' || matches!(c, 'µ' | 'μ' | 'Ω' | 'Ω')
}

fn is_ident_continue(c: char) -> bool {
    c.is_alphabetic() || c.is_ascii_digit() || c == '_' || matches!(c, 'µ' | 'μ' | 'Ω' | 'Ω')
}

fn is_valid_ident(s: &str) -> bool {
    if matches!(s, "" | "__proto__" | "constructor" | "prototype") {
        return false;
    }
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if is_ident_start(c) => chars.all(is_ident_continue),
        _ => false,
    }
}

fn split_code_and_comment(line: &str) -> (&str, &str) {
    let mut in_quote: Option<char> = None;
    let mut escaped = false;
    let mut iter = line.char_indices().peekable();
    while let Some((idx, ch)) = iter.next() {
        if let Some(q) = in_quote {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == q {
                in_quote = None;
            }
            continue;
        }
        match ch {
            '"' | '\'' => in_quote = Some(ch),
            '#' => return (&line[..idx], &line[idx..]),
            '/' if iter.peek().is_some_and(|&(_, next)| next == '/') => {
                return (&line[..idx], &line[idx..]);
            }
            _ => {}
        }
    }
    (line, "")
}

/// Parses an assignment line (`<indent><lhs> (=|:=) <rhs>`), rejecting inequalities (`<=`, `>=`, `==`, `!=`)
/// and function definitions (`fn f(x) = ...`).
fn match_assignment(code: &str) -> Option<(&str, &str, &str, &str)> {
    let trimmed = code.trim_start();
    let indent_len = code.len() - trimmed.len();
    let indent = &code[..indent_len];

    let mut chars = trimmed.char_indices();
    let (_, first) = chars.next()?;
    if !is_ident_start(first) {
        return None;
    }
    let mut lhs_end = first.len_utf8();
    for (idx, ch) in chars {
        if is_ident_continue(ch) {
            lhs_end = idx + ch.len_utf8();
        } else {
            break;
        }
    }
    let lhs = &trimmed[..lhs_end];
    let after_lhs = trimmed[lhs_end..].trim_start();
    if lhs == "fn" && after_lhs.chars().next().is_some_and(is_ident_start) {
        return None;
    }
    if let Some(rhs) = after_lhs.strip_prefix(":=") {
        Some((indent, lhs, ":=", rhs))
    } else if let Some(rhs) = after_lhs.strip_prefix('=') {
        if rhs.starts_with('=') {
            None
        } else {
            Some((indent, lhs, "=", rhs))
        }
    } else {
        None
    }
}

fn apply_override_to_lines(lines: &mut Vec<String>, sym: &str, expr: &str) {
    let trimmed_expr = expr.trim();
    let mut updated = false;
    lines.retain_mut(|line| {
        let (code, comment) = split_code_and_comment(line);
        if let Some((indent, lhs, op, _rhs)) = match_assignment(code) {
            if lhs == sym {
                if updated {
                    return false;
                }
                let comment_trimmed = comment.trim_start();
                *line = if comment_trimmed.is_empty() {
                    format!("{indent}{lhs} {op} {trimmed_expr}")
                } else {
                    format!("{indent}{lhs} {op} {trimmed_expr} {comment_trimmed}")
                };
                updated = true;
            }
        }
        true
    });
    if !updated {
        lines.push(format!("{sym} = {trimmed_expr}"));
    }
}

fn line_mentions_ident(line: &str, target: &str) -> bool {
    let (code, _) = split_code_and_comment(line);
    if let Some((_, lhs, _, rhs)) = match_assignment(code) {
        if lhs == target {
            return true;
        }
        return expr_mentions_ident(rhs, target);
    }
    expr_mentions_ident(code, target)
}

fn expr_mentions_ident(expr: &str, target: &str) -> bool {
    let sentinel = "\u{0000}";
    rename_ident_in_expr(expr, target, sentinel) != expr
}

fn rename_ident_in_expr(expr: &str, old_name: &str, new_name: &str) -> String {
    let mut out = String::with_capacity(expr.len());
    let mut i = 0;
    let len = expr.len();
    let mut in_quote: Option<char> = None;
    let mut escaped = false;
    let mut after_number = false;
    let mut in_unit_expr = false;
    let mut unit_paren_depth: usize = 0;
    let mut preceded_by_dot = false;

    while let Some(ch) = expr[i..].chars().next() {
        let ch_len = ch.len_utf8();

        if let Some(q) = in_quote {
            out.push(ch);
            i += ch_len;
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == q {
                in_quote = None;
            }
            continue;
        }

        if ch == '"' || ch == '\'' {
            in_quote = Some(ch);
            after_number = false;
            in_unit_expr = false;
            unit_paren_depth = 0;
            preceded_by_dot = false;
            out.push(ch);
            i += ch_len;
            continue;
        }

        // Numeric literal: digits or `.digit`
        let next_is_digit = expr[i + ch_len..]
            .chars()
            .next()
            .is_some_and(|n| n.is_ascii_digit());
        if ch.is_ascii_digit() || (ch == '.' && next_is_digit) {
            let start = i;
            i += ch_len;
            while let Some(c) = expr[i..].chars().next() {
                if c.is_ascii_digit() || c == '.' {
                    i += c.len_utf8();
                } else {
                    break;
                }
            }
            // Optional scientific notation exponent
            if i < len && matches!(expr.as_bytes()[i], b'e' | b'E') {
                let mut exp_i = i + 1;
                if exp_i < len && matches!(expr.as_bytes()[exp_i], b'+' | b'-') {
                    exp_i += 1;
                }
                let digits_start = exp_i;
                while exp_i < len && expr.as_bytes()[exp_i].is_ascii_digit() {
                    exp_i += 1;
                }
                if exp_i > digits_start {
                    i = exp_i;
                }
            }
            out.push_str(&expr[start..i]);
            if !in_unit_expr {
                after_number = true;
            }
            preceded_by_dot = false;
            continue;
        }

        // Identifier
        if is_ident_start(ch) {
            let start = i;
            i += ch_len;
            while let Some(c) = expr[i..].chars().next() {
                if is_ident_continue(c) {
                    i += c.len_utf8();
                } else {
                    break;
                }
            }
            let ident = &expr[start..i];
            let is_call = expr[i..].trim_start().starts_with('(');
            let is_unit_pos =
                (after_number || in_unit_expr) && !is_call && !preceded_by_dot && is_known_unit(ident);
            if is_unit_pos {
                out.push_str(ident);
                after_number = false;
                in_unit_expr = true;
                preceded_by_dot = false;
                continue;
            }
            after_number = false;
            in_unit_expr = false;
            unit_paren_depth = 0;
            if ident == old_name && !is_call && !preceded_by_dot {
                out.push_str(new_name);
            } else {
                out.push_str(ident);
            }
            preceded_by_dot = false;
            continue;
        }

        out.push(ch);
        i += ch_len;

        if ch.is_whitespace() {
            continue;
        }
        match ch {
            '°' if after_number => {
                after_number = false;
                in_unit_expr = true;
                preceded_by_dot = false;
            }
            '/' | '^' | '·' if in_unit_expr => {
                preceded_by_dot = false;
            }
            '*' if in_unit_expr && unit_paren_depth > 0 => {
                preceded_by_dot = false;
            }
            '(' if in_unit_expr => {
                unit_paren_depth += 1;
                preceded_by_dot = false;
            }
            ')' if in_unit_expr && unit_paren_depth > 0 => {
                unit_paren_depth -= 1;
                preceded_by_dot = false;
            }
            '.' => {
                after_number = false;
                in_unit_expr = false;
                unit_paren_depth = 0;
                preceded_by_dot = true;
            }
            _ => {
                after_number = false;
                in_unit_expr = false;
                unit_paren_depth = 0;
                preceded_by_dot = false;
            }
        }
    }
    out
}

fn rename_symbol_in_line(line: &str, old_name: &str, new_name: &str) -> String {
    let (code, comment) = split_code_and_comment(line);
    if code.trim().is_empty() {
        return line.to_string();
    }
    let trimmed = code.trim_start();
    if trimmed.starts_with("fn ") || trimmed.starts_with("fn\t") {
        if let Some(lparen) = code.find('(') {
            if let Some(rparen_rel) = code[lparen + 1..].find(')') {
                let rparen = lparen + 1 + rparen_rel;
                let params = &code[lparen + 1..rparen];
                if params.split(',').any(|p| p.trim() == old_name) {
                    return line.to_string();
                }
                let after_rparen = &code[rparen + 1..];
                if let Some(eq_rel) = after_rparen.find('=') {
                    let body_start = rparen + 1 + eq_rel + 1;
                    let new_body = rename_ident_in_expr(&code[body_start..], old_name, new_name);
                    return format!("{}{}{}", &code[..body_start], new_body, comment);
                }
            }
        }
        return line.to_string();
    }
    if let Some((indent, lhs, op, _rhs)) = match_assignment(code) {
        let lhs_start = indent.len();
        let lhs_end = lhs_start + lhs.len();
        let after_lhs = &code[lhs_end..];
        let ws_before_op = after_lhs.len() - after_lhs.trim_start().len();
        let rhs_start = lhs_end + ws_before_op + op.len();
        let new_lhs = if lhs == old_name { new_name } else { lhs };
        let new_rhs = rename_ident_in_expr(&code[rhs_start..], old_name, new_name);
        return format!(
            "{}{}{}{}{}",
            &code[..lhs_start],
            new_lhs,
            &code[lhs_end..rhs_start],
            new_rhs,
            comment
        );
    }
    format!("{}{}", rename_ident_in_expr(code, old_name, new_name), comment)
}

fn rename_symbol_in_link(link: &mut Link, card_id: &str, old_name: &str, new_name: &str) {
    for anchor in [&mut link.from, &mut link.to] {
        if let LinkAnchor::Symbol {
            card_id: cid,
            symbol,
        } = anchor
        {
            if cid == card_id && symbol == old_name {
                *symbol = new_name.to_string();
            }
        }
    }
}

fn rename_symbol_in_view(
    card: &mut Card,
    target_card_id: &str,
    old_name: &str,
    new_name: &str,
    old_scoped: &str,
    new_scoped: &str,
) {
    let is_same_card = card.id == target_card_id;
    let Some(VisualLayer::View { view_kind }) = &mut card.visual else {
        return;
    };
    match view_kind {
        ViewKind::FeasibleMap2D {
            x_card,
            x_symbol,
            y_card,
            y_symbol,
        } => {
            if x_card == target_card_id && x_symbol == old_name {
                *x_symbol = new_name.to_string();
            }
            if y_card == target_card_id && y_symbol == old_name {
                *y_symbol = new_name.to_string();
            }
        }
        ViewKind::FeasibleMap3D {
            x_card,
            x_symbol,
            y_card,
            y_symbol,
            z_card,
            z_symbol,
        } => {
            if x_card == target_card_id && x_symbol == old_name {
                *x_symbol = new_name.to_string();
            }
            if y_card == target_card_id && y_symbol == old_name {
                *y_symbol = new_name.to_string();
            }
            if z_card == target_card_id && z_symbol == old_name {
                *z_symbol = new_name.to_string();
            }
        }
        ViewKind::Plot {
            x_symbol,
            y_symbols,
        } => {
            let rewrite = |sym: &mut String| {
                if sym == old_scoped {
                    *sym = new_scoped.to_string();
                } else if is_same_card && sym == old_name {
                    *sym = new_name.to_string();
                }
            };
            rewrite(x_symbol);
            for y in y_symbols.iter_mut() {
                rewrite(y);
            }
        }
        ViewKind::Pareto { objective, .. } => {
            if let Some(obj) = objective.as_mut() {
                if obj == old_name {
                    *obj = new_name.to_string();
                }
            }
        }
        ViewKind::Tornado {
            gate_card,
            gate_key,
            ..
        } => {
            if gate_card.as_deref() == Some(target_card_id) {
                if let Some(gk) = gate_key.as_mut() {
                    if let Some(nk) = rename_gate_key_symbol(gk, old_name, new_name) {
                        *gk = nk;
                    }
                }
            }
        }
        ViewKind::Blueprint2D | ViewKind::CompareMatrix => {}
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

fn resolve_link_anchors(
    link: &mut Link,
    aliases: &BTreeMap<String, String>,
) -> Result<(), GraphError> {
    resolve_anchor_alias(&mut link.from, aliases)?;
    resolve_anchor_alias(&mut link.to, aliases)
}

fn validate_link_endpoints(doc: &Document, link: &Link) -> Result<(), GraphError> {
    if !doc.cards.contains_key(link.from.card_id()) {
        return Err(GraphError::CardNotFound(link.from.card_id().to_string()));
    }
    if !doc.cards.contains_key(link.to.card_id()) {
        return Err(GraphError::CardNotFound(link.to.card_id().to_string()));
    }
    if matches!(link.kind, LinkKind::Flow { .. }) && link.from.card_id() == link.to.card_id() {
        return Err(GraphError::InvalidLink(
            "Self-loop flow link on the same card is not allowed.".to_string(),
        ));
    }
    Ok(())
}

pub(crate) fn validate_card_fields(
    card: &Card,
    card_exists: impl Fn(&str) -> bool,
) -> Result<(), GraphError> {
    validate_rect(&card.id, card.bounds)?;
    validate_card_count(&card.id, card.count, card.active_count)?;
    validate_planes(&card.id, &card.planes)?;
    validate_visual(&card.id, &card.visual, &card_exists)?;
    if let Some(model) = &card.model {
        validate_model(&card.id, model, &card_exists)?;
    }
    Ok(())
}

fn resolve_visual_aliases(
    visual: &mut Option<VisualLayer>,
    aliases: &BTreeMap<String, String>,
) -> Result<(), GraphError> {
    if let Some(VisualLayer::Crop { source_card, .. }) = visual {
        *source_card = resolve_alias(source_card, aliases)?;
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

pub(crate) fn validate_card_count(
    card_id: &str,
    count: f64,
    active_count: Option<f64>,
) -> Result<(), GraphError> {
    if !count.is_finite() || count < 0.0 {
        return Err(GraphError::InvalidModel {
            card_id: card_id.to_string(),
            reason: "Card count must be finite and non-negative.".to_string(),
        });
    }
    if let Some(ac) = active_count {
        if !ac.is_finite() || ac < 0.0 {
            return Err(GraphError::InvalidModel {
                card_id: card_id.to_string(),
                reason: "Card activeCount must be finite and non-negative.".to_string(),
            });
        }
    }
    Ok(())
}

pub(crate) fn validate_planes(card_id: &str, planes: &[PlaneState; 3]) -> Result<(), GraphError> {
    for (idx, plane) in planes.iter().enumerate() {
        if !plane.opacity.is_finite() || !(0.0..=1.0).contains(&plane.opacity) {
            return Err(GraphError::InvalidModel {
                card_id: card_id.to_string(),
                reason: format!("Plane #{idx} opacity must be finite and within 0..=1."),
            });
        }
    }
    Ok(())
}

pub(crate) fn validate_visual(
    card_id: &str,
    visual: &Option<VisualLayer>,
    card_exists: impl Fn(&str) -> bool,
) -> Result<(), GraphError> {
    if let Some(VisualLayer::Crop {
        source_card, rect, ..
    }) = visual
    {
        if source_card == card_id {
            return Err(GraphError::InvalidModel {
                card_id: card_id.to_string(),
                reason: "Crop visual cannot reference its own card.".to_string(),
            });
        }
        if !card_exists(source_card) {
            return Err(GraphError::InvalidModel {
                card_id: card_id.to_string(),
                reason: format!("Crop references missing source card '{source_card}'."),
            });
        }
        if rect.iter().any(|v| !v.is_finite()) || rect[2] <= 0.0 || rect[3] <= 0.0 {
            return Err(GraphError::InvalidModel {
                card_id: card_id.to_string(),
                reason: format!("Invalid crop rect {rect:?}."),
            });
        }
    }
    Ok(())
}

fn validate_linked_target(
    card_id: &str,
    tab_id: &str,
    linked_id: &str,
    card_exists: impl Fn(&str) -> bool,
) -> Result<(), GraphError> {
    if linked_id == card_id {
        return Err(GraphError::InvalidModel {
            card_id: card_id.to_string(),
            reason: format!("Tab {tab_id} cannot link to its own card."),
        });
    }
    if !card_exists(linked_id) {
        return Err(GraphError::InvalidModel {
            card_id: card_id.to_string(),
            reason: format!("Tab {tab_id} links to missing card '{linked_id}'."),
        });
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

pub(crate) fn validate_model(
    card_id: &str,
    model: &ModelLayer,
    card_exists: impl Fn(&str) -> bool,
) -> Result<(), GraphError> {
    if model.tabs.is_empty() {
        return Err(GraphError::InvalidModel {
            card_id: card_id.to_string(),
            reason: "Model layer must have at least one tab.".to_string(),
        });
    }
    let mut seen_tabs = HashSet::new();
    for t in &model.tabs {
        if t.id.trim().is_empty() {
            return Err(GraphError::InvalidModel {
                card_id: card_id.to_string(),
                reason: "Tab id must be non-empty.".to_string(),
            });
        }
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
            validate_linked_target(card_id, &t.id, linked_id, &card_exists)?;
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
                if prev.visual != card.visual {
                    if let Some(VisualLayer::Sketch {
                        marks, modifiers, ..
                    }) = &card.visual
                    {
                        let before_ct = match &prev.visual {
                            Some(VisualLayer::Sketch { marks: pm, .. }) => pm.len() as u32,
                            _ => 0,
                        };
                        semantic_changes.push(SemanticChange::SketchChanged {
                            card_id: id.clone(),
                            mark_count_before: before_ct,
                            mark_count_after: marks.len() as u32,
                            modifier_count_after: modifiers.len() as u32,
                        });
                    }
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
                    if bm.gates != am.gates {
                        let all_keys: BTreeSet<&String> =
                            bm.gates.keys().chain(am.gates.keys()).collect();
                        for key in all_keys {
                            let bg = bm.gates.get(key).cloned().unwrap_or_else(GateMeta::default);
                            let ag = am.gates.get(key).cloned().unwrap_or_else(GateMeta::default);
                            if bg != ag {
                                semantic_changes.push(SemanticChange::GateMetaChanged {
                                    card_id: id.clone(),
                                    gate_key: key.clone(),
                                    tier: ag.tier,
                                    muted: ag.muted,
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

    let change_classes = classify_proposal_changes(before, after, &semantic_changes);

    ProposalDiff {
        added_cards,
        updated_cards,
        removed_cards,
        added_links,
        removed_links,
        semantic_changes,
        change_classes,
    }
}

fn compute_gate_key_migration(
    old_lines: &[String],
    new_lines: &[String],
) -> BTreeMap<String, String> {
    let old_keys = compute_tab_gate_keys(old_lines);
    let new_keys = compute_tab_gate_keys(new_lines);
    let new_set: HashSet<&String> = new_keys.values().collect();
    let old_set: HashSet<&String> = old_keys.values().collect();

    let mut disappeared: Vec<(String, String, String)> = Vec::new();
    for (idx, key) in &old_keys {
        if !new_set.contains(key) {
            if let Some((lhs, _, rhs)) = parse_gate_header(&old_lines[*idx as usize]) {
                disappeared.push((key.clone(), lhs, normalize_rhs(rhs)));
            }
        }
    }
    let mut appeared: Vec<(String, String, String)> = Vec::new();
    for (idx, key) in &new_keys {
        if !old_set.contains(key) {
            if let Some((lhs, _, rhs)) = parse_gate_header(&new_lines[*idx as usize]) {
                appeared.push((key.clone(), lhs, normalize_rhs(rhs)));
            }
        }
    }
    let mut remap = BTreeMap::new();
    for (ok, olhs, orhs) in &disappeared {
        let matches: Vec<&String> = appeared
            .iter()
            .filter(|(_, nlhs, nrhs)| nlhs == olhs && nrhs == orhs)
            .map(|(nk, _, _)| nk)
            .collect();
        if matches.len() == 1 {
            remap.insert(ok.clone(), matches[0].clone());
        }
    }
    remap
}

fn classify_proposal_changes(
    before: &Document,
    after: &Document,
    semantic_changes: &[SemanticChange],
) -> Vec<ProposalChangeClass> {
    let mut classes = BTreeSet::new();
    for sc in semantic_changes {
        match sc {
            SemanticChange::GateMetaChanged { .. } => {
                classes.insert(ProposalChangeClass::RequirementChange);
            }
            SemanticChange::TabSwitched { .. }
            | SemanticChange::CardMuted { .. }
            | SemanticChange::SketchChanged { .. } => {
                classes.insert(ProposalChangeClass::DesignChange);
            }
            SemanticChange::LinesChanged {
                card_id,
                before: bl,
                after: al,
                ..
            } => {
                let model_syms = after
                    .cards
                    .get(card_id)
                    .and_then(|c| c.model.as_ref())
                    .map(|m| &m.symbols);
                let old_gates: HashSet<&str> = bl
                    .iter()
                    .filter(|l| parse_gate_header(l).is_some())
                    .map(String::as_str)
                    .collect();
                let new_gates: HashSet<&str> = al
                    .iter()
                    .filter(|l| parse_gate_header(l).is_some())
                    .map(String::as_str)
                    .collect();
                if old_gates != new_gates {
                    classes.insert(ProposalChangeClass::RequirementChange);
                }
                let old_eqs: HashSet<&str> = bl
                    .iter()
                    .filter(|l| parse_gate_header(l).is_none())
                    .map(String::as_str)
                    .collect();
                let new_eqs: HashSet<&str> = al
                    .iter()
                    .filter(|l| parse_gate_header(l).is_none())
                    .map(String::as_str)
                    .collect();
                if old_eqs != new_eqs {
                    let mut saw_role = false;
                    for line in new_eqs.symmetric_difference(&old_eqs) {
                        let (code, _) = split_code_and_comment(line);
                        if let Some((_, lhs, _, _)) = match_assignment(code) {
                            let role = model_syms
                                .and_then(|m| m.get(lhs))
                                .map(|sm| sm.role)
                                .unwrap_or(SymbolRole::Design);
                            match role {
                                SymbolRole::Design => {
                                    classes.insert(ProposalChangeClass::DesignChange);
                                }
                                SymbolRole::Condition | SymbolRole::Assumption => {
                                    classes.insert(ProposalChangeClass::AssumptionChange);
                                }
                                SymbolRole::Limit => {
                                    classes.insert(ProposalChangeClass::RequirementChange);
                                }
                            }
                            saw_role = true;
                        }
                    }
                    if !saw_role {
                        classes.insert(ProposalChangeClass::DesignChange);
                    }
                }
            }
            SemanticChange::QuantityChanged { .. } => {
                classes.insert(ProposalChangeClass::DesignChange);
            }
        }
    }
    // Check if any Case muted_gates changed
    if before.cases.iter().map(|c| (&c.id, &c.muted_gates)).collect::<Vec<_>>()
        != after.cases.iter().map(|c| (&c.id, &c.muted_gates)).collect::<Vec<_>>()
    {
        classes.insert(ProposalChangeClass::RequirementChange);
    }
    classes.into_iter().collect()
}
