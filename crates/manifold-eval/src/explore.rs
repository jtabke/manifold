//! Exploratory engineering queries (`sweep`, `sensitivity`, `solve_for`) over `Card + Link + Case`.

use std::collections::BTreeMap;

use manifold_math::{is_quantity_literal, parse_statement, Relation};
use manifold_protocol::{
    Case, CaseId, CaseKind, CaseStatus, Document, GoalSeekResult, ParetoCandidate, ParetoResult,
    SensitivityEntry, ShadowPriceDriver, SweepResult, Value,
};
use manifold_units::{display, reading_unit, Quantity};

use crate::{evaluate_core, PluginResultStore};

/// 1D parameter sweep for live `ViewKind::Plot` curves.
pub fn sweep(
    doc: &Document,
    input_card_id: &str,
    input_symbol: &str,
    min: f64,
    max: f64,
    steps: usize,
    case_ids: Option<&[CaseId]>,
) -> SweepResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let plugins = PluginResultStore::default();
    let n = steps.clamp(2, 256);

    let base = evaluate_core(doc, active, None, &plugins, 0, 1);
    let base_qty = base
        .raw_card_values
        .get(input_card_id)
        .and_then(|m| m.get(input_symbol))
        .copied()
        .unwrap_or(Quantity::scalar(min));
    let input_unit = reading_unit(base_qty);

    let mut x_values = Vec::with_capacity(n);
    let mut passing_gates = Vec::with_capacity(n);
    let mut series_data: BTreeMap<String, (String, Vec<f64>)> = BTreeMap::new();

    for i in 0..n {
        let t = i as f64 / (n - 1) as f64;
        let x = min + t * (max - min);
        x_values.push(x);

        let sample_qty = Quantity {
            value: if base_qty.absolute { x + 273.15 } else { x },
            dimension: base_qty.dimension,
            absolute: base_qty.absolute,
        };
        let mut ov = BTreeMap::new();
        let mut card_ov = BTreeMap::new();
        card_ov.insert(input_symbol.to_string(), sample_qty);
        ov.insert(input_card_id.to_string(), card_ov);

        let ev = evaluate_core(doc, active, Some(&ov), &plugins, 0, 1);
        passing_gates.push(ev.snapshot.passing_gates);

        for (cid, val_map) in &ev.raw_card_values {
            let card_name = doc
                .cards
                .get(cid)
                .map(|c| c.name.as_str())
                .unwrap_or(cid.as_str());
            for (sym, &q) in val_map {
                let key = format!("{card_name} · {sym}");
                let val = if q.absolute { q.value - 273.15 } else { q.value };
                let unit = reading_unit(q);
                let entry = series_data
                    .entry(key)
                    .or_insert_with(|| (unit, Vec::with_capacity(n)));
                entry.1.push(val);
            }
        }
    }

    let series = series_data
        .into_iter()
        .map(|(label, (unit, values))| {
            (
                label.clone(),
                Value::AxisSeries {
                    axis: input_symbol.to_string(),
                    x_values: x_values.clone(),
                    values,
                    unit,
                    label: Some(label),
                },
            )
        })
        .collect();

    SweepResult {
        input_card_id: input_card_id.to_string(),
        input_symbol: input_symbol.to_string(),
        input_unit,
        x_values,
        series,
        passing_gates,
    }
}

/// Local finite-difference sensitivity ranking (`elasticity` & `derivative`) for NX cross-highlighting.
pub fn sensitivity(
    doc: &Document,
    target_card_id: &str,
    target_symbol: &str,
    case_ids: Option<&[CaseId]>,
) -> Vec<SensitivityEntry> {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let plugins = PluginResultStore::default();
    let base = evaluate_core(doc, active, None, &plugins, 0, 1);
    let Some(base_target) = base
        .raw_card_values
        .get(target_card_id)
        .and_then(|m| m.get(target_symbol))
        .copied()
    else {
        return Vec::new();
    };
    let y0 = if base_target.absolute {
        base_target.value - 273.15
    } else {
        base_target.value
    };

    let mut entries = Vec::new();
    for (cid, card) in &doc.cards {
        let Some(model) = &card.model else {
            continue;
        };
        let Some(tab) = model.tabs.iter().find(|t| t.id == model.active_tab) else {
            continue;
        };
        for line in &tab.lines {
            let Ok(stmt) = parse_statement(line) else {
                continue;
            };
            if stmt.relation != Relation::Assign || !is_quantity_literal(&stmt.expression) {
                continue;
            }
            if cid == target_card_id && stmt.name == target_symbol {
                continue;
            }
            let Some(q0) = base
                .raw_card_values
                .get(cid)
                .and_then(|m| m.get(&stmt.name))
                .copied()
            else {
                continue;
            };
            let x0 = if q0.absolute { q0.value - 273.15 } else { q0.value };
            let h = (x0.abs() * 0.005).max(1e-6);

            let eval_at = |x: f64| -> Option<f64> {
                let mut ov = BTreeMap::new();
                let mut card_ov = BTreeMap::new();
                card_ov.insert(
                    stmt.name.clone(),
                    Quantity {
                        value: if q0.absolute { x + 273.15 } else { x },
                        dimension: q0.dimension,
                        absolute: q0.absolute,
                    },
                );
                ov.insert(cid.clone(), card_ov);
                let ev = evaluate_core(doc, active, Some(&ov), &plugins, 0, 1);
                let qy = ev
                    .raw_card_values
                    .get(target_card_id)
                    .and_then(|m| m.get(target_symbol))?;
                Some(if qy.absolute { qy.value - 273.15 } else { qy.value })
            };
            let (Some(y_plus), Some(y_minus)) = (eval_at(x0 + h), eval_at(x0 - h)) else {
                continue;
            };
            let derivative = (y_plus - y_minus) / (2.0 * h);
            if !derivative.is_finite() || derivative.abs() < 1e-12 {
                continue;
            }
            let elasticity = if y0.abs() > 1e-12 {
                derivative * (x0 / y0)
            } else {
                derivative
            };
            entries.push(SensitivityEntry {
                input_card_id: cid.clone(),
                input_symbol: stmt.name,
                elasticity,
                derivative,
            });
        }
    }

    entries.sort_by(|a, b| {
        b.elasticity
            .abs()
            .partial_cmp(&a.elasticity.abs())
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    entries
}

/// 1D Goal-Seek solving for `input_symbol` on `input_card_id` in `[min, max]` where the
/// target inequality gate hits its exact boundary.
#[allow(clippy::too_many_arguments)]
pub fn solve_for(
    doc: &Document,
    gate_card_id: &str,
    gate_line_idx: u32,
    input_card_id: &str,
    input_symbol: &str,
    min: f64,
    max: f64,
    case_ids: Option<&[CaseId]>,
) -> GoalSeekResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let plugins = PluginResultStore::default();
    let base = evaluate_core(doc, active, None, &plugins, 0, 1);
    let Some(base_in) = base
        .raw_card_values
        .get(input_card_id)
        .and_then(|m| m.get(input_symbol))
        .copied()
    else {
        return GoalSeekResult {
            converged: false,
            input_value: min,
            input_formatted: "—".to_string(),
            residual: f64::NAN,
            iterations: 0,
            message: Some(format!("Input symbol {input_symbol} not found on {input_card_id}.")),
        };
    };

    let gate_line = doc
        .cards
        .get(gate_card_id)
        .and_then(|c| c.model.as_ref())
        .and_then(|m| m.tabs.iter().find(|t| t.id == m.active_tab))
        .and_then(|t| t.lines.get(gate_line_idx as usize))
        .cloned();
    let Some(raw_gate) = gate_line else {
        return GoalSeekResult {
            converged: false,
            input_value: min,
            input_formatted: "—".to_string(),
            residual: f64::NAN,
            iterations: 0,
            message: Some("Target gate line not found.".to_string()),
        };
    };
    let Ok(gate_stmt) = parse_statement(&raw_gate) else {
        return GoalSeekResult {
            converged: false,
            input_value: min,
            input_formatted: "—".to_string(),
            residual: f64::NAN,
            iterations: 0,
            message: Some("Target gate line is not a valid inequality.".to_string()),
        };
    };

    let eval_residual = |x: f64| -> Option<f64> {
        let mut ov = BTreeMap::new();
        let mut card_ov = BTreeMap::new();
        card_ov.insert(
            input_symbol.to_string(),
            Quantity {
                value: if base_in.absolute { x + 273.15 } else { x },
                dimension: base_in.dimension,
                absolute: base_in.absolute,
            },
        );
        ov.insert(input_card_id.to_string(), card_ov);
        let ev = evaluate_core(doc, active, Some(&ov), &plugins, 0, 1);
        let vals = ev.raw_card_values.get(gate_card_id)?;
        let actual = vals.get(&gate_stmt.name)?;
        let bound = manifold_math::evaluate_expr(
            &gate_stmt.expression,
            &mut |name| {
                vals.get(name)
                    .copied()
                    .ok_or_else(|| manifold_math::MathError::Eval(format!("Missing {name}")))
            },
            &mut |_, _| Ok(None),
        )
        .ok()?;
        Some(actual.value - bound.value)
    };

    let (mut a, mut b) = (min.min(max), min.max(max));
    let (Some(mut fa), Some(fb)) = (eval_residual(a), eval_residual(b)) else {
        return GoalSeekResult {
            converged: false,
            input_value: a,
            input_formatted: "—".to_string(),
            residual: f64::NAN,
            iterations: 0,
            message: Some("Could not evaluate gate residual on bounds.".to_string()),
        };
    };
    if fa.signum() == fb.signum() && fa.abs() > 1e-9 && fb.abs() > 1e-9 {
        let best = if fa.abs() < fb.abs() { a } else { b };
        return GoalSeekResult {
            converged: false,
            input_value: best,
            input_formatted: display(
                Quantity {
                    value: if base_in.absolute { best + 273.15 } else { best },
                    dimension: base_in.dimension,
                    absolute: base_in.absolute,
                },
                None,
            ),
            residual: fa.abs().min(fb.abs()),
            iterations: 1,
            message: Some("Gate boundary is not bracketed within [min, max].".to_string()),
        };
    }

    let mut mid = 0.5 * (a + b);
    let mut fmid = 0.0;
    let mut iters = 0;
    for i in 1..=60 {
        iters = i;
        mid = 0.5 * (a + b);
        let Some(fm) = eval_residual(mid) else {
            break;
        };
        fmid = fm;
        if fm.abs() < 1e-9 || (b - a).abs() < 1e-9 * mid.abs().max(1.0) {
            let q = Quantity {
                value: if base_in.absolute { mid + 273.15 } else { mid },
                dimension: base_in.dimension,
                absolute: base_in.absolute,
            };
            return GoalSeekResult {
                converged: true,
                input_value: mid,
                input_formatted: display(q, None),
                residual: fmid,
                iterations: iters,
                message: None,
            };
        }
        if fa.signum() == fm.signum() {
            a = mid;
            fa = fm;
        } else {
            b = mid;
        }
    }

    let q = Quantity {
        value: if base_in.absolute { mid + 273.15 } else { mid },
        dimension: base_in.dimension,
        absolute: base_in.absolute,
    };
    GoalSeekResult {
        converged: fmid.abs() < 1e-4,
        input_value: mid,
        input_formatted: display(q, None),
        residual: fmid,
        iterations: iters,
        message: None,
    }
}

/// Multi-objective Pareto frontier explorer + shadow-price driver analysis.
/// Searches discrete subsystem load-shedding, asset redundancy (`active_counts`),
/// alternate `Card` tabs, and top tunable scalar levers, returning non-dominated
/// `Case` overlays and 3 named Archetypes (*Minimalist*, *Balanced*, *Fortress*).
pub fn pareto_explore(doc: &Document, case_ids: Option<&[CaseId]>) -> ParetoResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let plugins = PluginResultStore::default();

    let eval_overlay = |id: String,
                        summary: String,
                        overrides: BTreeMap<String, String>,
                        tab_selections: BTreeMap<String, String>,
                        muted_cards: Vec<String>,
                        active_counts: BTreeMap<String, f64>|
     -> ParetoCandidate {
        let mut temp_doc = doc.clone();
        let probe_id = "__pareto_probe__".to_string();
        temp_doc.cases.push(Case {
            id: probe_id.clone(),
            name: summary.clone(),
            status: CaseStatus::Draft,
            author: None,
            kind: CaseKind::Overlay,
            overrides: overrides.clone(),
            tab_selections: tab_selections.clone(),
            muted_cards: muted_cards.clone(),
            active_counts: active_counts.clone(),
            added_cards: Vec::new(),
            added_links: Vec::new(),
        });
        let mut probe_cases = active.to_vec();
        probe_cases.push(probe_id);
        let ev = evaluate_core(&temp_doc, &probe_cases, None, &plugins, 0, 1);

        let mut worst_margin = f64::INFINITY;
        for ce in ev.snapshot.cards.values() {
            for g in &ce.gates {
                let m = g.margin_pct.unwrap_or(if g.pass { 10.0 } else { -25.0 });
                if m < worst_margin {
                    worst_margin = m;
                }
            }
        }
        if !worst_margin.is_finite() {
            worst_margin = 0.0;
        }

        // Sum rolled-up mass across non-muted cards (accounting for extra hardware when active_count > installed count)
        let mut total_mass_kg = 0.0;
        for (cid, val_map) in &ev.raw_card_values {
            if muted_cards.contains(cid) || doc.cards.get(cid).map(|c| c.muted).unwrap_or(false) {
                continue;
            }
            if let Some(&q) = val_map.get("mass") {
                if q.dimension == manifold_units::Dimension::MASS && q.value.is_finite() {
                    let installed = doc.cards.get(cid).map(|c| c.count.max(1.0)).unwrap_or(1.0);
                    let active_c = active_counts.get(cid).copied().unwrap_or(installed);
                    let scale = if active_c > installed {
                        active_c / installed
                    } else {
                        1.0
                    };
                    total_mass_kg += q.value * scale;
                }
            }
        }

        ParetoCandidate {
            id,
            archetype: None,
            summary,
            passing_gates: ev.snapshot.passing_gates,
            total_gates: ev.snapshot.total_gates,
            worst_margin_pct: (worst_margin * 10.0).round() / 10.0,
            total_mass_kg: total_mass_kg.round(),
            overrides,
            tab_selections,
            muted_cards,
            active_counts,
        }
    };

    let baseline = eval_overlay(
        "baseline".to_string(),
        "Current Baseline".to_string(),
        BTreeMap::new(),
        BTreeMap::new(),
        Vec::new(),
        BTreeMap::new(),
    );

    // 1. Discover discrete levers: subsystems (for load-shedding), countable assets, alternate tabs
    let mut sub_cards: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut countable: Vec<(String, String, f64)> = Vec::new();
    let mut alt_tabs: Vec<(String, String, String, String)> = Vec::new();
    for (cid, card) in &doc.cards {
        if let Some(tag) = card.tags.first() {
            sub_cards.entry(tag.clone()).or_default().push(cid.clone());
        }
        if card.count >= 2.0 {
            countable.push((cid.clone(), card.name.clone(), card.count));
        }
        if let Some(m) = &card.model {
            for t in &m.tabs {
                if t.id != m.active_tab {
                    alt_tabs.push((cid.clone(), card.name.clone(), t.id.clone(), t.name.clone()));
                }
            }
        }
    }

    // Check active counts already overridden by active cases
    let mut cur_counts: BTreeMap<String, f64> = BTreeMap::new();
    for cid in active {
        if let Some(k) = doc.cases.iter().find(|c| &c.id == cid) {
            for (card_id, &cnt) in &k.active_counts {
                cur_counts.insert(card_id.clone(), cnt);
            }
        }
    }

    let mut all_candidates: Vec<ParetoCandidate> = vec![baseline.clone()];
    let mut cid_seq = 1u32;

    // Candidate family A: Shed individual non-power subsystems (e.g. ISRU, COMMS)
    let sheddable_subs: Vec<(String, Vec<String>)> = sub_cards
        .iter()
        .filter(|(tag, ids)| tag.as_str() != "power" && tag.as_str() != "thermal" && ids.len() >= 2)
        .map(|(t, ids)| (t.clone(), ids.clone()))
        .collect();

    for (tag, ids) in &sheddable_subs {
        all_candidates.push(eval_overlay(
            format!("p-{cid_seq}"),
            format!("Shed {}", tag.to_uppercase()),
            BTreeMap::new(),
            BTreeMap::new(),
            ids.clone(),
            BTreeMap::new(),
        ));
        cid_seq += 1;
    }

    // Candidate family B: Restore / uprate countable assets (e.g. FSP 3->4 or 4->5, Radiator 2->3)
    let mut count_options: Vec<(String, String, f64)> = Vec::new();
    for (card_id, name, installed) in &countable {
        let cur = cur_counts.get(card_id).copied().unwrap_or(*installed);
        let short = name.split_whitespace().next().unwrap_or(card_id).to_string();
        if cur < *installed {
            count_options.push((card_id.clone(), format!("{short} {}×", *installed as u32), *installed));
        }
        count_options.push((card_id.clone(), format!("{short} {}×", (*installed + 1.0) as u32), *installed + 1.0));
    }
    count_options.truncate(6);

    for (card_id, label, cnt) in &count_options {
        let mut ac = BTreeMap::new();
        ac.insert(card_id.clone(), *cnt);
        all_candidates.push(eval_overlay(
            format!("p-{cid_seq}"),
            label.clone(),
            BTreeMap::new(),
            BTreeMap::new(),
            Vec::new(),
            ac,
        ));
        cid_seq += 1;
    }

    // Candidate family C: Alternate Card tabs
    for (card_id, name, tab_id, tab_name) in alt_tabs.iter().take(4) {
        let mut ts = BTreeMap::new();
        ts.insert(card_id.clone(), tab_id.clone());
        let short = name.split_whitespace().next().unwrap_or(card_id);
        all_candidates.push(eval_overlay(
            format!("p-{cid_seq}"),
            format!("{short}: {tab_name}"),
            BTreeMap::new(),
            ts,
            Vec::new(),
            BTreeMap::new(),
        ));
        cid_seq += 1;
    }

    // Candidate family D: Cross-combinations (Shed subsystem + Asset count boost, and Pairwise asset boosts)
    for (tag, ids) in sheddable_subs.iter().take(3) {
        for (card_id, label, cnt) in count_options.iter().take(4) {
            let mut ac = BTreeMap::new();
            ac.insert(card_id.clone(), *cnt);
            all_candidates.push(eval_overlay(
                format!("p-{cid_seq}"),
                format!("Shed {} + {label}", tag.to_uppercase()),
                BTreeMap::new(),
                BTreeMap::new(),
                ids.clone(),
                ac,
            ));
            cid_seq += 1;
        }
    }
    for i in 0..count_options.len() {
        for j in (i + 1)..count_options.len() {
            if count_options[i].0 == count_options[j].0 {
                continue;
            }
            let mut ac = BTreeMap::new();
            ac.insert(count_options[i].0.clone(), count_options[i].2);
            ac.insert(count_options[j].0.clone(), count_options[j].2);
            all_candidates.push(eval_overlay(
                format!("p-{cid_seq}"),
                format!("{} + {}", count_options[i].1, count_options[j].1),
                BTreeMap::new(),
                BTreeMap::new(),
                Vec::new(),
                ac,
            ));
            cid_seq += 1;
        }
    }

    let evaluated_count = all_candidates.len() as u32;

    // 2. Non-dominated Pareto filtering (maximize pass_ratio & worst_margin_pct, minimize total_mass_kg)
    let pass_ratio = |c: &ParetoCandidate| -> f64 {
        if c.total_gates == 0 {
            1.0
        } else {
            (c.passing_gates as f64) / (c.total_gates as f64)
        }
    };
    let mut frontier: Vec<ParetoCandidate> = Vec::new();
    for (i, a) in all_candidates.iter().enumerate() {
        let ra = pass_ratio(a);
        let dominated = all_candidates.iter().enumerate().any(|(j, b)| {
            if i == j {
                return false;
            }
            let rb = pass_ratio(b);
            let ge_all = rb >= ra - 1e-6
                && b.worst_margin_pct >= a.worst_margin_pct - 1e-6
                && b.total_mass_kg <= a.total_mass_kg + 1e-6;
            let gt_any = rb > ra + 1e-6
                || b.worst_margin_pct > a.worst_margin_pct + 0.5
                || b.total_mass_kg < a.total_mass_kg - 1.0;
            ge_all && gt_any
        });
        if !dominated {
            // Deduplicate identical objective points
            let dup = frontier.iter().any(|f| {
                f.passing_gates == a.passing_gates
                    && f.total_gates == a.total_gates
                    && (f.worst_margin_pct - a.worst_margin_pct).abs() < 0.5
                    && (f.total_mass_kg - a.total_mass_kg).abs() < 1.0
            });
            if !dup {
                frontier.push(a.clone());
            }
        }
    }
    frontier.sort_by(|a, b| {
        a.total_mass_kg
            .partial_cmp(&b.total_mass_kg)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                b.worst_margin_pct
                    .partial_cmp(&a.worst_margin_pct)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });
    frontier.truncate(12);

    // 3. Tag 3 intuitive Archetypes on the Pareto frontier
    if !frontier.is_empty() {
        // Minimalist Survival: lowest mass among highest pass-rate points (or first point)
        let min_idx = 0;
        frontier[min_idx].archetype = Some("Minimalist Survival".to_string());

        // High-Margin Fortress: highest worst_margin_pct (tie-break highest passing_gates)
        if let Some((fort_idx, _)) = frontier.iter().enumerate().max_by(|(_, a), (_, b)| {
            pass_ratio(a)
                .partial_cmp(&pass_ratio(b))
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| {
                    a.worst_margin_pct
                        .partial_cmp(&b.worst_margin_pct)
                        .unwrap_or(std::cmp::Ordering::Equal)
                })
        }) {
            if fort_idx != min_idx {
                frontier[fort_idx].archetype = Some("High-Margin Fortress".to_string());
            }
            // Balanced Workhorse: middle knee if >= 3 frontier points
            if frontier.len() >= 3 {
                let mid = frontier.len() / 2;
                if frontier[mid].archetype.is_none() {
                    frontier[mid].archetype = Some("Balanced Workhorse".to_string());
                }
            }
        }
    }

    // 4. Shadow-Price Drivers: compute top sensitivities across failing/tightest gates
    let base_eval = evaluate_core(doc, active, None, &plugins, 0, 1);
    let mut binding_targets: Vec<(String, String, f64)> = Vec::new();
    for (cid, ce) in &base_eval.snapshot.cards {
        if let Some(worst_g) = ce
            .gates
            .iter()
            .min_by(|a, b| {
                a.margin_pct
                    .unwrap_or(0.0)
                    .partial_cmp(&b.margin_pct.unwrap_or(0.0))
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
        {
            let m = worst_g.margin_pct.unwrap_or(0.0);
            if !worst_g.pass || m < 15.0 {
                if let Some(sym) = ce.symbols.keys().next() {
                    binding_targets.push((cid.clone(), sym.clone(), m));
                }
            }
        }
    }
    binding_targets.sort_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal));
    binding_targets.truncate(3);

    let mut driver_scores: BTreeMap<(String, String), (f64, String)> = BTreeMap::new();
    for (target_cid, target_sym, _) in &binding_targets {
        let gate_name = doc
            .cards
            .get(target_cid)
            .map(|c| c.name.clone())
            .unwrap_or_else(|| target_cid.clone());
        for s in sensitivity(doc, target_cid, target_sym, case_ids).into_iter().take(4) {
            let score = s.elasticity.abs();
            if score < 1e-4 {
                continue;
            }
            let entry = driver_scores
                .entry((s.input_card_id, s.input_symbol))
                .or_insert((0.0, gate_name.clone()));
            entry.0 += score;
        }
    }
    let total_score: f64 = driver_scores.values().map(|v| v.0).sum();
    let mut shadow_prices: Vec<ShadowPriceDriver> = driver_scores
        .into_iter()
        .map(|((card_id, symbol), (score, binding_gate))| {
            let card_name = doc
                .cards
                .get(&card_id)
                .map(|c| c.name.clone())
                .unwrap_or_else(|| card_id.clone());
            let impact_pct = if total_score > 0.0 {
                ((score / total_score) * 1000.0).round() / 10.0
            } else {
                0.0
            };
            ShadowPriceDriver {
                card_id,
                card_name,
                symbol,
                impact_pct,
                binding_gate,
            }
        })
        .collect();
    shadow_prices.sort_by(|a, b| {
        b.impact_pct
            .partial_cmp(&a.impact_pct)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    shadow_prices.truncate(5);

    ParetoResult {
        baseline,
        frontier,
        evaluated_count,
        shadow_prices,
    }
}
