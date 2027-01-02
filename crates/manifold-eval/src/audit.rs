//! Finite counterfactual Constraint & Assumption Audit (`explore { action: "audit" }`).
//!
//! Answers: "What would have to be wrong for us to choose a different design?"
//! Runs in `< 5 ms` WASM using `FastEvalContext` pruned SCC evaluation—zero domain hardcoding.

use std::collections::BTreeMap;

use manifold_math::{is_quantity_literal, parse_statement, Relation};
use manifold_protocol::{
    Card, CardId, CardStatus, CaseId, ConstraintAuditResult, CoverageSummary, DecisionReversal,
    Document, GateRelaxationCounterfactual, GateVisualGrade, GroundingStatus, LinkAnchor, LinkKind,
    LoadBearingItem, LoadBearingKind, Provenance,
};
use manifold_units::{reading_unit, Quantity};

use crate::{
    active_tab_for_card, evaluate_document_with_plugins, FastEvalContext, PluginResultStore,
};

/// Run a read-only Constraint & Assumption Audit against the active (or requested) `Case` stack.
pub fn audit_constraints(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    relax_pct: Option<f64>,
) -> ConstraintAuditResult {
    audit_constraints_with_plugins(doc, case_ids, relax_pct, &PluginResultStore::default())
}

pub fn audit_constraints_with_plugins(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    relax_pct: Option<f64>,
    plugins: &PluginResultStore,
) -> ConstraintAuditResult {
    let relax = relax_pct.unwrap_or(10.0).clamp(1.0, 50.0);
    let snap = evaluate_document_with_plugins(doc, case_ids, plugins);
    let active = &snap.active_cases;
    let fast = FastEvalContext::new(doc, active, plugins);
    let base = fast.eval_fast(None);

    let pending_plugins = snap
        .cards
        .values()
        .filter(|c| matches!(c.status, CardStatus::PendingPlugin { .. }))
        .count() as u32;

    let coverage = CoverageSummary {
        total_cases: doc.cases.len() as u32,
        active_cases: active.len() as u32,
        enforced_gates: snap.total_gates,
        passing_enforced_gates: snap.passing_gates,
        advisory_gates: snap.advisory_total_gates,
        muted_gates: snap.muted_gates,
        ungrounded_hard_gates: snap.ungrounded_hard_gates,
        stale_provenance_links: snap.stale_links.len() as u32,
        pending_plugins,
    };

    // 1. Finite Gate Relaxation Counterfactuals & Joint Blockers
    let failing_enforced_count = base.gates.iter().filter(|g| !g.pass).count();
    let mut gate_relaxations = Vec::new();
    let mut failing_labels = Vec::new();

    for g in &base.gates {
        let margin = g
            .margin_pct
            .unwrap_or(if g.pass { 100.0 } else { -100.0 });
        if g.pass && margin > 20.0 {
            continue;
        }
        let card_name = doc
            .cards
            .get(&g.card_id)
            .map(|c| c.name.clone())
            .unwrap_or_else(|| g.card_id.clone());
        let sole_blocker = !g.pass && failing_enforced_count == 1;
        let muting_unlocks_feasibility = sole_blocker;
        if !g.pass {
            failing_labels.push(format!("{card_name}: `{}`", g.raw));
        }

        // Finite +relax% relaxation of the gate bound
        let relaxed_margin_pct = round1(margin + relax);
        let relaxed_pass = relaxed_margin_pct >= 0.0;
        let summary = if sole_blocker && relaxed_pass {
            format!(
                "Sole blocker ({:.1}%); relaxing by +{:.0}% restores feasibility ({:?}).",
                margin, relax, g.grounding
            )
        } else if sole_blocker {
            format!(
                "Sole blocker ({:.1}%); muting unlocks feasibility, +{:.0}% relaxation leaves {:.1}% ({:?}).",
                margin, relax, relaxed_margin_pct, g.grounding
            )
        } else if !g.pass {
            format!(
                "Failing ({:.1}%); +{:.0}% relaxation -> {:.1}% ({:?}).",
                margin, relax, relaxed_margin_pct, g.grounding
            )
        } else {
            format!(
                "Tight binding margin ({:.1}%); +{:.0}% relaxation -> {:.1}% ({:?}).",
                margin, relax, relaxed_margin_pct, g.grounding
            )
        };

        gate_relaxations.push(GateRelaxationCounterfactual {
            card_id: g.card_id.clone(),
            card_name,
            line_index: g.line_index,
            gate_key: g.gate_key.clone(),
            raw: g.raw.clone(),
            tier: g.tier,
            grounding: g.grounding,
            visual_grade: g.visual_grade,
            margin_pct: round1(margin),
            pass: g.pass,
            sole_blocker,
            muting_unlocks_feasibility,
            relax_pct: relax,
            relaxed_pass,
            relaxed_margin_pct,
            objective_delta_pct: None,
            summary,
        });
    }

    gate_relaxations.sort_by(|a, b| {
        a.pass
            .cmp(&b.pass)
            .then_with(|| {
                a.margin_pct
                    .partial_cmp(&b.margin_pct)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });

    let mut joint_blockers = Vec::new();
    if failing_enforced_count >= 2 {
        joint_blockers.push(format!(
            "Jointly blocked by {} enforced gates (no single gate lift restores feasibility): {}",
            failing_enforced_count,
            failing_labels.iter().take(4).cloned().collect::<Vec<_>>().join(" + ")
        ));
    }

    // 2. Decision-Reversal Analysis across ALL quantity literals (including Sacred/Condition/Assumption/Limit)
    let mut decision_reversals = Vec::new();
    let mut load_bearing = snap.load_bearing.clone();
    let overlay = fast.overlay();

    let baseline_all_pass = base.total_gates > 0 && base.passing_gates == base.total_gates;
    let mut input_candidates: Vec<(String, String, String, Quantity, GroundingStatus, String)> =
        Vec::new();

    for (cid, card) in &doc.cards {
        if card.muted || overlay.muted_cards.contains(cid) {
            continue;
        }
        if card.model.is_none() {
            continue;
        }
        let Some((_, tab)) = active_tab_for_card(card, overlay) else {
            continue;
        };
        for line in &tab.lines {
            let Ok(stmt) = parse_statement(line) else {
                continue;
            };
            if stmt.relation != Relation::Assign || !is_quantity_literal(&stmt.expression) {
                continue;
            }
            let Some(&raw_q) = base
                .raw_card_values
                .get(cid)
                .and_then(|m| m.get(&stmt.name))
            else {
                continue;
            };
            if !raw_q.value.is_finite() || raw_q.value.abs() < 1e-12 {
                continue;
            }
            let grounding = resolve_symbol_grounding(doc, card, &stmt.name);
            input_candidates.push((
                cid.clone(),
                card.name.clone(),
                stmt.name,
                raw_q,
                grounding,
                line.trim().to_string(),
            ));
        }
    }

    // Cap to 40 inputs to guarantee < 5 ms WASM runtime even on huge workspaces
    input_candidates.truncate(40);

    let mut ov: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
    for (cid, card_name, sym, base_q, grounding, raw_line) in input_candidates {
        if base.total_gates == 0 {
            break;
        }
        let dirty_mask = fast.dirty_scc_mask_for_cards([cid.as_str()]);
        let reading = if base_q.absolute {
            base_q.value - 273.15
        } else {
            base_q.value
        };
        if reading.abs() < 1e-12 {
            continue;
        }

        let eval_at_pct = |pct: f64, ov_buf: &mut BTreeMap<CardId, BTreeMap<String, Quantity>>| -> (bool, String) {
            let new_reading = reading * (1.0 + pct / 100.0);
            let mut q = base_q;
            q.value = if base_q.absolute {
                new_reading + 273.15
            } else {
                new_reading
            };
            ov_buf.clear();
            ov_buf
                .entry(cid.clone())
                .or_default()
                .insert(sym.clone(), q);
            let ev = fast.eval_fast_pruned(ov_buf, &dirty_mask);
            let flipped = if baseline_all_pass {
                ev.passing_gates < ev.total_gates
            } else {
                ev.passing_gates > base.passing_gates
            };
            let culprit = ev
                .gates
                .iter()
                .find(|g| !g.pass)
                .map(|g| g.raw.clone())
                .unwrap_or_else(|| "compliance".to_string());
            (flipped, culprit)
        };

        let mut best_flip: Option<(f64, &'static str, String)> = None;
        for dir in [-1.0_f64, 1.0_f64] {
            let mut bracket_hi: Option<(f64, String)> = None;
            let mut bracket_lo = 0.0_f64;
            for &mag in &[5.0, 15.0, 35.0, 60.0] {
                let (flipped, culprit) = eval_at_pct(dir * mag, &mut ov);
                if flipped {
                    bracket_hi = Some((mag, culprit));
                    break;
                }
                bracket_lo = mag;
            }
            if let Some((mut hi, mut culprit)) = bracket_hi {
                let mut lo = bracket_lo;
                for _ in 0..5 {
                    let mid = 0.5 * (lo + hi);
                    let (flipped, c) = eval_at_pct(dir * mid, &mut ov);
                    if flipped {
                        hi = mid;
                        culprit = c;
                    } else {
                        lo = mid;
                    }
                }
                let dir_label = if dir > 0.0 { "+" } else { "-" };
                if best_flip.as_ref().is_none_or(|(b, _, _)| hi < *b) {
                    best_flip = Some((hi, dir_label, culprit));
                }
            }
        }

        if let Some((pct, dir_label, flips_what)) = best_flip {
            let rounded = round1(pct);
            let verb = if baseline_all_pass {
                "flips pass -> fail"
            } else {
                "improves failing gate(s)"
            };
            let unit = reading_unit(base_q);
            let summary = format!(
                "{card_name}.{sym} ({unit}, {:?}): {dir_label}{rounded:.1}% error {verb} ({flips_what}).",
                grounding
            );
            decision_reversals.push(DecisionReversal {
                card_id: cid.clone(),
                card_name: card_name.clone(),
                symbol: sym.clone(),
                grounding,
                break_even_error_pct: rounded,
                direction: dir_label.to_string(),
                flips_what: flips_what.clone(),
                summary,
            });
            if grounding != GroundingStatus::Verified && rounded <= 35.0 {
                let score = round1((40.0 - rounded).max(1.0) * 3.0);
                load_bearing.push(LoadBearingItem {
                    card_id: cid,
                    card_name,
                    kind: LoadBearingKind::Input,
                    symbol: Some(sym),
                    gate_key: None,
                    line_index: None,
                    raw: raw_line,
                    grounding,
                    visual_grade: GateVisualGrade::Guess,
                    score,
                    reason: format!("{dir_label}{rounded:.1}% error {verb}"),
                });
            }
        }
    }

    decision_reversals.sort_by(|a, b| {
        a.break_even_error_pct
            .partial_cmp(&b.break_even_error_pct)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.card_id.cmp(&b.card_id))
    });
    decision_reversals.truncate(12);

    load_bearing.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.card_id.cmp(&b.card_id))
    });
    load_bearing.truncate(12);

    // 3. Deterministic recommended questions for humans & LLM agents
    let mut recommended_questions = Vec::new();
    for gr in gate_relaxations.iter().take(3) {
        if !gr.pass && gr.grounding != GroundingStatus::Verified {
            recommended_questions.push(format!(
                "Verify {:?} Hard gate `{}` on {}: {}",
                gr.grounding, gr.raw, gr.card_name, gr.summary
            ));
        }
    }
    for dr in decision_reversals.iter().take(3) {
        if dr.grounding != GroundingStatus::Verified && dr.break_even_error_pct <= 25.0 {
            recommended_questions.push(format!(
                "Verify {:?} assumption `{}.{}`: {}{:.1}% error flips `{}`.",
                dr.grounding, dr.card_name, dr.symbol, dr.direction, dr.break_even_error_pct, dr.flips_what
            ));
        }
    }
    if coverage.stale_provenance_links > 0 {
        recommended_questions.push(format!(
            "Re-pin {} stale provenance link(s) before adopting or finalizing sizing.",
            coverage.stale_provenance_links
        ));
    }
    if coverage.muted_gates > 0 {
        recommended_questions.push(format!(
            "Confirm {} muted/lifted gate(s) remain intentionally relaxed in the active Case.",
            coverage.muted_gates
        ));
    }
    recommended_questions.truncate(6);

    ConstraintAuditResult {
        coverage,
        load_bearing,
        gate_relaxations,
        joint_blockers,
        decision_reversals,
        recommended_questions,
        runtime_ms: 0.0,
    }
}

fn resolve_symbol_grounding(doc: &Document, card: &Card, symbol: &str) -> GroundingStatus {
    let mut fresh = false;
    for l in doc.links.values() {
        if l.muted || l.to.card_id() != card.id {
            continue;
        }
        let matches = match &l.to {
            LinkAnchor::Card { .. } => true,
            LinkAnchor::Symbol { symbol: s, .. } => s == symbol,
            LinkAnchor::Region { .. } => false,
        };
        if !matches {
            continue;
        }
        if let LinkKind::Provenance {
            pinned_revision, ..
        } = &l.kind
        {
            let cur_rev = doc.cards.get(l.from.card_id()).map(|c| c.revision).unwrap_or(0);
            if cur_rev > *pinned_revision {
                return GroundingStatus::Stale;
            }
            fresh = true;
        }
    }
    if fresh {
        return GroundingStatus::Verified;
    }
    match card
        .model
        .as_ref()
        .and_then(|m| m.symbols.get(symbol))
        .and_then(|sm| sm.provenance.as_ref())
    {
        Some(Provenance::Measured { .. } | Provenance::Cited { .. } | Provenance::Plugin { .. }) => {
            GroundingStatus::Verified
        }
        Some(Provenance::Estimate { .. } | Provenance::Target { .. }) => GroundingStatus::Estimated,
        None => GroundingStatus::Ungrounded,
    }
}

fn round1(v: f64) -> f64 {
    if v.is_finite() {
        (v * 10.0).round() / 10.0
    } else {
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_graph::GraphEngine;
    use manifold_protocol::{
        Command, CommandBatch, GateMeta, GateTier, ModelLayer, Point2D, Rect, SymbolMeta,
        SymbolRole, Tab, TabFidelity,
    };

    fn make_card(id: &str, name: &str, lines: Vec<&str>) -> Card {
        Card {
            id: id.into(),
            parent_id: None,
            name: name.into(),
            revision: 0,
            bounds: Rect {
                x: 0.0,
                y: 0.0,
                width: 260.0,
                height: 180.0,
            },
            planes: manifold_protocol::default_planes(),
            tags: vec![],
            muted: false,
            count: 1.0,
            active_count: None,
            visual: None,
            model: Some(ModelLayer {
                tabs: vec![Tab {
                    id: "default".into(),
                    name: "Default".into(),
                    fidelity: TabFidelity::Equations,
                    lines: lines.into_iter().map(String::from).collect(),
                    note: None,
                }],
                active_tab: "default".into(),
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            markup: vec![],
            metadata: BTreeMap::new(),
        }
    }

    #[test]
    fn audit_detects_sole_blocker_and_nonlinear_break_even_on_audio_amp() {
        // Non-aerospace domain (audio power stage) — zero domain hardcoding
        let mut engine = GraphEngine::new("audio-amp");
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard {
                        card: make_card(
                            "amp",
                            "Class-AB Stage",
                            vec![
                                "I_rms = 4.0 A",
                                "R_load = 8.0 Ohm",
                                "P_out = I_rms^2 * R_load",
                                "P_out <= 120 W",
                            ],
                        ),
                        alias: None,
                    },
                    Command::SetSymbolMeta {
                        card_id: "amp".into(),
                        symbol: "R_load".into(),
                        meta: SymbolMeta {
                            role: SymbolRole::Condition,
                            provenance: Some(Provenance::Cited {
                                reference: "IEC 60268".into(),
                            }),
                            ..SymbolMeta::default()
                        },
                    },
                ],
            })
            .unwrap();

        // P_out = 16 * 8 = 128 W > 120 W (-6.7% margin): sole blocker, ungrounded Hard gate!
        let res = audit_constraints(engine.document(), None, Some(10.0));
        assert_eq!(res.coverage.enforced_gates, 1);
        assert_eq!(res.coverage.passing_enforced_gates, 0);
        assert_eq!(res.coverage.ungrounded_hard_gates, 1);
        assert_eq!(res.gate_relaxations.len(), 1);
        assert!(res.gate_relaxations[0].sole_blocker);
        assert!(res.gate_relaxations[0].relaxed_pass);
        assert!(!res.recommended_questions.is_empty());

        // Nonlinear I^2 * R break-even: sqrt(120/128) = 0.9682 -> ~-3.2% on I_rms
        let i_rev = res
            .decision_reversals
            .iter()
            .find(|r| r.symbol == "I_rms")
            .expect("I_rms reversal");
        assert!(
            (i_rev.break_even_error_pct - 3.2).abs() < 1.5,
            "expected ~3.2% break-even on I_rms, got {}",
            i_rev.break_even_error_pct
        );

        // Verify back_solve respects SymbolRole::Condition (does NOT modify R_load!)
        let bs = crate::explore::back_solve(engine.document(), None, None, None, None, None);
        assert!(
            bs.adjustments.iter().all(|a| a.symbol != "R_load"),
            "Condition symbol R_load must not be tuned by back_solve: {:?}",
            bs.adjustments
        );

        // Demoting gate to Target makes it non-blocking (advisory)
        engine
            .apply_batch(&CommandBatch {
                expected_revision: engine.revision(),
                summary: None,
                commands: vec![Command::SetGateMeta {
                    card_id: "amp".into(),
                    gate_key: "P_out<=".into(),
                    meta: Some(GateMeta {
                        tier: GateTier::Target,
                        muted: false,
                        provenance: Some(Provenance::Target {
                            owner: "Acoustics Lead".into(),
                        }),
                        rationale: None,
                    }),
                }],
            })
            .unwrap();
        let after = audit_constraints(engine.document(), None, Some(10.0));
        assert_eq!(after.coverage.enforced_gates, 0);
        assert_eq!(after.coverage.advisory_gates, 1);
    }

    #[test]
    fn pareto_never_inflates_pass_ratio_by_shedding_gated_card() {
        let mut engine = GraphEngine::new("pump-trade");
        engine
            .apply_batch(&CommandBatch {
                expected_revision: 0,
                summary: None,
                commands: vec![
                    Command::AddCard {
                        card: make_card(
                            "pump",
                            "Hydraulic Pump",
                            vec![
                                "flow = 10 L/s",
                                "mass = 12 kg",
                                "flow >= 12 L/s",
                            ],
                        ),
                        alias: None,
                    },
                    Command::AddCard {
                        card: make_card("tank", "Reservoir", vec!["mass = 5 kg"]),
                        alias: None,
                    },
                ],
            })
            .unwrap();
        let p = crate::explore::pareto_explore(engine.document(), None, Some("mass"));
        for cand in &p.frontier {
            if cand.muted_cards.contains(&"pump".to_string()) {
                assert_eq!(cand.missing_baseline_gates, 1);
                assert_eq!(cand.passing_gates, 0);
            }
        }
        let _ = Point2D { x: 0.0, y: 0.0 };
    }
}
