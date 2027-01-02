//! Exploratory engineering queries (`sweep`, `sensitivity`, `solve_for`) over `Card + Link + Case`.

use std::collections::{BTreeMap, BTreeSet, HashSet, VecDeque};

use manifold_math::{
    evaluate_expr_draw, has_uncertainty, is_quantity_literal, parse_statement, Relation,
};
use manifold_protocol::{
    AdversarialStressResult, BackSolveAdjustment, BackSolveResult, CalibrateResidual,
    CalibrateResult, CalibrateTarget, Card, CardId, Case, CaseId, CaseKind, CaseStatus, Document,
    FeasibleMap2DResult, FeasibleMap3DResult, FeasibleMapWall, GateRef, GoalSeekResult, LinkKind,
    MultiplicityScale, ParetoCandidate, ParetoResult, RollupKind, SensitivityEntry,
    ShadowPriceDriver, StressScenario, StressScenarioKind, SweepResult, SymbolLock, SymbolRole,
    TornadoResult, Value, VarianceDriver,
};
use manifold_units::{display, format_parseable, reading_unit, Dimension, Quantity};

use crate::{
    active_tab_for_card, evaluate_core, merge_cases, FastEvalContext, FastEvalOut,
    MergedCaseOverlay, PluginResultStore,
};

/// 1D parameter sweep for live `ViewKind::Plot` curves (linear spacing).
pub fn sweep(
    doc: &Document,
    input_card_id: &str,
    input_symbol: &str,
    min: f64,
    max: f64,
    steps: usize,
    case_ids: Option<&[CaseId]>,
) -> SweepResult {
    sweep_with_scale(doc, input_card_id, input_symbol, min, max, steps, case_ids, false)
}

/// 1D parameter sweep with optional logarithmic spacing (`log_scale = true` when `min > 0 && max > 0`).
#[allow(clippy::too_many_arguments)]
pub fn sweep_with_scale(
    doc: &Document,
    input_card_id: &str,
    input_symbol: &str,
    min: f64,
    max: f64,
    steps: usize,
    case_ids: Option<&[CaseId]>,
    log_scale: bool,
) -> SweepResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let plugins = PluginResultStore::default();
    let n = steps.clamp(2, 256);

    let overlay = merge_cases(doc, active);
    let base = evaluate_core(doc, active, None, &plugins, 0, 1);
    let raw_base_qty = base
        .raw_card_values
        .get(input_card_id)
        .and_then(|m| m.get(input_symbol))
        .copied()
        .unwrap_or(Quantity::scalar(min));
    let input_card = overlay
        .added_cards
        .iter()
        .rev()
        .find(|c| c.id == input_card_id)
        .or_else(|| doc.cards.get(input_card_id));
    let base_qty = input_card
        .map(|c| unscale_symbol_quantity(c, input_symbol, raw_base_qty, &overlay))
        .unwrap_or(raw_base_qty);
    let input_unit = reading_unit(base_qty);
    let use_log = log_scale && !base_qty.absolute && min > 0.0 && max > 0.0;

    let mut x_values = Vec::with_capacity(n);
    let mut passing_gates = Vec::with_capacity(n);
    let mut series_data: BTreeMap<String, (String, Vec<f64>)> = BTreeMap::new();

    for i in 0..n {
        let t = i as f64 / (n - 1) as f64;
        let x = if i == 0 {
            min
        } else if i + 1 == n {
            max
        } else if use_log {
            (min.ln() + t * (max.ln() - min.ln())).exp()
        } else {
            min + t * (max - min)
        };
        x_values.push(x);

        let sample_qty = quantity_from_reading(base_qty, x);
        let ov = single_override(input_card_id, input_symbol, sample_qty);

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
                let val = quantity_reading(q);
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
                    x_unit: None,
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

    let overlay = merge_cases(doc, active);
    let mut entries = Vec::new();
    for (cid, card) in &doc.cards {
        if card.muted || overlay.muted_cards.contains(cid) {
            continue;
        }
        let Some((_, tab)) = active_tab_for_card(card, &overlay) else {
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
            let Some(raw_q0) = base
                .raw_card_values
                .get(cid)
                .and_then(|m| m.get(&stmt.name))
                .copied()
            else {
                continue;
            };
            let q0 = unscale_symbol_quantity(card, &stmt.name, raw_q0, &overlay);
            let x0 = quantity_reading(q0);
            let h = if x0.abs() > 1e-30 {
                x0.abs() * 0.005
            } else {
                1e-6
            };

            let eval_at = |x: f64| -> Option<f64> {
                let ov = single_override(cid, &stmt.name, quantity_from_reading(q0, x));
                let ev = evaluate_core(doc, active, Some(&ov), &plugins, 0, 1);
                let qy = ev
                    .raw_card_values
                    .get(target_card_id)
                    .and_then(|m| m.get(target_symbol))?;
                Some(quantity_reading(*qy))
            };
            let (Some(y_plus), Some(y_minus)) = (eval_at(x0 + h), eval_at(x0 - h)) else {
                continue;
            };
            let derivative = (y_plus - y_minus) / (2.0 * h);
            let elasticity = if y0.abs() > 1e-30 && x0.abs() > 1e-30 {
                derivative * (x0 / y0)
            } else {
                derivative
            };
            if !derivative.is_finite()
                || !elasticity.is_finite()
                || (derivative.abs() < 1e-30 && elasticity.abs() < 1e-12)
            {
                continue;
            }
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
    let overlay = merge_cases(doc, active);
    let Some(raw_base_in) = base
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
    let input_card = overlay
        .added_cards
        .iter()
        .rev()
        .find(|c| c.id == input_card_id)
        .or_else(|| doc.cards.get(input_card_id));
    let base_in = input_card
        .map(|c| unscale_symbol_quantity(c, input_symbol, raw_base_in, &overlay))
        .unwrap_or(raw_base_in);

    let gate_line = doc
        .cards
        .get(gate_card_id)
        .or_else(|| {
            overlay
                .added_cards
                .iter()
                .rev()
                .find(|c| c.id == gate_card_id)
        })
        .and_then(|c| active_tab_for_card(c, &overlay))
        .and_then(|(_, t)| t.lines.get(gate_line_idx as usize))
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

    let eval_residual = |x: f64| -> Option<(f64, f64)> {
        let ov = single_override(input_card_id, input_symbol, quantity_from_reading(base_in, x));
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
        let scale = actual.value.abs().max(bound.value.abs()).max(1e-30);
        Some((actual.value - bound.value, scale))
    };

    let (mut a, mut b) = (min.min(max), min.max(max));
    let (Some((mut fa, sa)), Some((fb, sb))) = (eval_residual(a), eval_residual(b)) else {
        return GoalSeekResult {
            converged: false,
            input_value: a,
            input_formatted: "—".to_string(),
            residual: f64::NAN,
            iterations: 0,
            message: Some("Could not evaluate gate residual on bounds.".to_string()),
        };
    };
    if fa.signum() == fb.signum() && fa.abs() > 1e-7 * sa && fb.abs() > 1e-7 * sb {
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
    let mut smid = sa.max(sb);
    let mut iters = 0;
    for i in 1..=60 {
        iters = i;
        mid = 0.5 * (a + b);
        let Some((fm, sm)) = eval_residual(mid) else {
            break;
        };
        fmid = fm;
        smid = sm;
        let x_scale = a.abs().max(b.abs()).max(mid.abs()).max(1e-30);
        if fm.abs() <= 1e-7 * sm || (b - a).abs() <= 1e-9 * x_scale {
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
        converged: fmid.abs() <= 1e-5 * smid,
        input_value: mid,
        input_formatted: display(q, None),
        residual: fmid,
        iterations: iters,
        message: None,
    }
}

/// Multi-objective Pareto frontier explorer + shadow-price driver analysis.
/// Domain-agnostic: automatically discovers rolled-up objectives (or uses `objective_symbol`),
/// searches discrete subsystem load-shedding, asset redundancy (`active_counts`), alternate
/// `Card` tabs, and continuous tunable scalar knobs, returning non-dominated `Case` overlays.
pub fn pareto_explore(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    objective_symbol: Option<&str>,
) -> ParetoResult {
    pareto_explore_with_plugins(doc, case_ids, objective_symbol, &PluginResultStore::default())
}

pub fn pareto_explore_with_plugins(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    objective_symbol: Option<&str>,
    plugins: &PluginResultStore,
) -> ParetoResult {
    pareto_explore_configured(doc, case_ids, objective_symbol, false, plugins)
}

/// Configured multi-objective Pareto frontier explorer supporting both minimization
/// (`maximize == false`) and maximization (`maximize == true`) of any rolled-up objective,
/// combining discrete architectural levers with deterministic 24-sample stratified Latin
/// Hypercube Sampling (LHS) across the top 4 non-`Sacred` continuous knobs and local
/// coordinate-descent polish on the top 2 knee points.
pub fn pareto_explore_configured(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    objective_symbol: Option<&str>,
    maximize: bool,
    plugins: &PluginResultStore,
) -> ParetoResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let base_eval = evaluate_core(doc, active, None, plugins, 0, 1);
    let fast = FastEvalContext::new(doc, active, plugins);
    let base_fast = fast.eval_fast(None);

    // 0. Discover available domain-agnostic objectives (explicit `optimize` goals first, then
    //    `rollup`, then shared evaluated symbols ranked by card frequency descending).
    let mut opt_goals: Vec<(String, bool)> = Vec::new();
    let mut rollup_syms: Vec<String> = Vec::new();
    let mut other_sym_counts: BTreeMap<String, usize> = BTreeMap::new();
    for card in doc.cards.values() {
        if let Some(m) = &card.model {
            for (sym, meta) in &m.symbols {
                if let Some(dir) = meta.optimize {
                    if !opt_goals.iter().any(|(s, _)| s == sym) {
                        opt_goals.push((sym.clone(), dir == manifold_protocol::OptimizeDir::Maximize));
                    }
                }
                if meta.rollup.is_some() && !rollup_syms.contains(sym) {
                    rollup_syms.push(sym.clone());
                }
            }
        }
    }
    for val_map in base_eval.raw_card_values.values() {
        for sym in val_map.keys() {
            if !rollup_syms.contains(sym) {
                *other_sym_counts.entry(sym.clone()).or_insert(0) += 1;
            }
        }
    }
    rollup_syms.sort();
    let mut other_syms: Vec<(String, usize)> = other_sym_counts.into_iter().collect();
    other_syms.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let mut available_objectives = rollup_syms.clone();
    available_objectives.extend(other_syms.into_iter().take(24).map(|(s, _)| s));

    let dual_mode = objective_symbol.is_none() && opt_goals.len() >= 2;
    let maximize = if objective_symbol.is_none() && !maximize {
        opt_goals.first().map(|(_, m)| *m).unwrap_or(maximize)
    } else {
        maximize
    };
    let obj_sym = objective_symbol
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .or_else(|| opt_goals.first().map(|(s, _)| s.clone()))
        .or_else(|| available_objectives.first().cloned())
        .unwrap_or_else(|| "total".to_string());
    let (sec_sym, sec_maximize) = if dual_mode {
        (Some(opt_goals[1].0.clone()), opt_goals[1].1)
    } else {
        (None, false)
    };

    // Determine canonical reading unit, dimension, affine flag, and rollup mode of the chosen
    // objective from baseline (preferring cards that explicitly declare `SymbolMeta.rollup`).
    let mut obj_dim = manifold_units::Dimension::SCALAR;
    let mut obj_abs = false;
    let mut obj_dim_set = false;
    let mut obj_unit = String::new();
    for (cid, card) in &doc.cards {
        let has_rollup = card
            .model
            .as_ref()
            .and_then(|m| m.symbols.get(&obj_sym))
            .is_some_and(|s| s.rollup.is_some());
        if has_rollup {
            if let Some(&q) = base_eval
                .raw_card_values
                .get(cid)
                .and_then(|m| m.get(&obj_sym))
            {
                if q.value.is_finite() {
                    obj_dim = q.dimension;
                    obj_abs = q.absolute;
                    obj_dim_set = true;
                    obj_unit = reading_unit(q);
                    break;
                }
            }
        }
    }
    if !obj_dim_set {
        for val_map in base_eval.raw_card_values.values() {
            if let Some(&q) = val_map.get(&obj_sym) {
                if q.value.is_finite() {
                    obj_dim = q.dimension;
                    obj_abs = q.absolute;
                    obj_dim_set = true;
                    obj_unit = reading_unit(q);
                    break;
                }
            }
        }
    }
    let obj_rollup = doc
        .cards
        .values()
        .filter_map(|c| c.model.as_ref())
        .filter_map(|m| m.symbols.get(&obj_sym))
        .find_map(|s| s.rollup)
        .unwrap_or(if obj_abs {
            RollupKind::Max
        } else {
            RollupKind::Sum
        });

    let aggregate_sym = |raw_vals: &BTreeMap<CardId, BTreeMap<String, Quantity>>,
                         muted: &[String],
                         act_counts: &BTreeMap<String, f64>,
                         sym: &str|
     -> (f64, manifold_units::Dimension, bool) {
        let mut acc: Option<f64> = None;
        let mut f_dim = manifold_units::Dimension::SCALAR;
        let mut f_abs = false;
        let mut locked = false;
        // Prefer the dimension of a card that explicitly declares `SymbolMeta.rollup` for `sym`.
        for (cid, card) in &doc.cards {
            if card.model.as_ref().and_then(|m| m.symbols.get(sym)).is_some_and(|s| s.rollup.is_some()) {
                if let Some(&q) = raw_vals.get(cid).and_then(|m| m.get(sym)) {
                    if q.value.is_finite() {
                        f_dim = q.dimension;
                        f_abs = q.absolute;
                        locked = true;
                        break;
                    }
                }
            }
        }
        let rollup = doc
            .cards
            .values()
            .filter_map(|c| c.model.as_ref())
            .filter_map(|m| m.symbols.get(sym))
            .find_map(|s| s.rollup)
            .unwrap_or(RollupKind::Sum);
        for (cid, val_map) in raw_vals {
            if muted.contains(cid) || doc.cards.get(cid).map(|c| c.muted).unwrap_or(false) {
                continue;
            }
            if let Some(&q) = val_map.get(sym) {
                if !q.value.is_finite() { continue; }
                if locked {
                    if !q.dimension.same(f_dim) || q.absolute != f_abs { continue; }
                } else {
                    f_dim = q.dimension; f_abs = q.absolute; locked = true;
                }
                let card_opt = doc.cards.get(cid);
                let scale_by = card_opt.and_then(|c| c.model.as_ref()).and_then(|m| m.symbols.get(sym)).map(|s| s.scale_by).unwrap_or(MultiplicityScale::None);
                let val = if !q.absolute && scale_by == MultiplicityScale::InstalledCount {
                    let installed = card_opt.map(|c| c.count.max(1.0)).unwrap_or(1.0);
                    let active_c = act_counts.get(cid).copied().unwrap_or(installed);
                    if active_c > installed { q.value * (active_c / installed) } else { q.value }
                } else { q.value };
                acc = Some(match (rollup, acc) {
                    (RollupKind::Sum, None) | (RollupKind::Max, None) | (RollupKind::Min, None) => val,
                    (RollupKind::Sum, Some(p)) => if f_abs { p.max(val) } else { p + val },
                    (RollupKind::Max, Some(p)) => p.max(val),
                    (RollupKind::Min, Some(p)) => p.min(val),
                });
            }
        }
        (acc.unwrap_or(0.0), f_dim, f_abs)
    };
    let sec_unit: Option<String> = sec_sym.as_ref().map(|s| {
        let (v, d, a) = aggregate_sym(&base_eval.raw_card_values, &[], &BTreeMap::new(), s);
        reading_unit(Quantity { value: v, dimension: d, absolute: a })
    });
    let eval_sec_from = |raw_vals: &BTreeMap<CardId, BTreeMap<String, Quantity>>,
                         muted: &[String],
                         act_counts: &BTreeMap<String, f64>|
     -> (Option<f64>, Option<String>) {
        let Some(ref s) = sec_sym else { return (None, None); };
        let (v, d, a) = aggregate_sym(raw_vals, muted, act_counts, s);
        let q = Quantity { value: v, dimension: d, absolute: a };
        (Some(v), Some(display(q, None)))
    };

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
            muted_gates: BTreeMap::new(),
            active_counts: active_counts.clone(),
            added_cards: Vec::new(),
            added_links: Vec::new(),
        });
        let mut probe_cases = active.to_vec();
        probe_cases.push(probe_id);
        let ev = evaluate_core(&temp_doc, &probe_cases, None, plugins, 0, 1);
        let worst_margin = worst_margin_from_snapshot(&ev.snapshot, false);

        let (val, f_dim, f_abs) = aggregate_sym(&ev.raw_card_values, &muted_cards, &active_counts, &obj_sym);
        let qty = Quantity { value: val, dimension: f_dim, absolute: f_abs && obj_rollup != RollupKind::Sum };
        let (secondary_value, secondary_formatted) = eval_sec_from(&ev.raw_card_values, &muted_cards, &active_counts);

        ParetoCandidate {
            id,
            archetype: None,
            summary,
            passing_gates: ev.snapshot.passing_gates,
            total_gates: ev.snapshot.total_gates,
            missing_baseline_gates: base_eval.snapshot.total_gates.saturating_sub(ev.snapshot.total_gates),
            worst_margin_pct: round1(worst_margin),
            objective_value: val,
            objective_formatted: display(qty, None),
            secondary_value,
            secondary_formatted,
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

    // 1. Discover shadow-price drivers FIRST (guides continuous tunable knob exploration!)
    let mut binding_targets: Vec<(String, String, f64)> = Vec::new();
    let mut all_gate_targets: Vec<(String, String, f64)> = Vec::new();
    for (cid, ce) in &base_eval.snapshot.cards {
        if let Some(worst_g) = ce.gates.iter().min_by(|a, b| {
            a.margin_pct
                .unwrap_or(0.0)
                .partial_cmp(&b.margin_pct.unwrap_or(0.0))
                .unwrap_or(std::cmp::Ordering::Equal)
        }) {
            let m = worst_g.margin_pct.unwrap_or(0.0);
            let gate_sym = manifold_math::parse_statement(&worst_g.raw)
                .ok()
                .and_then(|stmt| {
                    if ce.symbols.contains_key(&stmt.name) {
                        Some(stmt.name)
                    } else {
                        manifold_math::references(&stmt.expression)
                            .into_iter()
                            .find(|s| ce.symbols.contains_key(s))
                    }
                })
                .or_else(|| ce.symbols.keys().next().cloned());
            if let Some(sym) = gate_sym {
                if !worst_g.pass || m < 15.0 {
                    binding_targets.push((cid.clone(), sym.clone(), m));
                }
                all_gate_targets.push((cid.clone(), sym, m));
            }
        }
    }
    if binding_targets.is_empty() {
        binding_targets = all_gate_targets;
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
        for s in sensitivity(doc, target_cid, target_sym, case_ids)
            .into_iter()
            .take(4)
        {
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

    // 2. Discover domain-agnostic discrete + continuous levers from graph primitives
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

    // Family A: Shed any non-sacred subsystem (determined purely by lock != sacred, never hardcoded names!)
    let sheddable_subs: Vec<(String, Vec<String>)> = sub_cards
        .iter()
        .filter(|(_, ids)| {
            ids.len() >= 2
                && !ids.iter().any(|id| {
                    doc.cards
                        .get(id)
                        .and_then(|c| c.model.as_ref())
                        .map(|m| {
                            m.symbols
                                .values()
                                .any(|s| s.lock == manifold_protocol::SymbolLock::Sacred)
                        })
                        .unwrap_or(false)
                })
        })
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

    // Family B: Countable asset redundancy steps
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

    // Family C: Alternate Card tabs (prioritize cards upstream of binding gates / high fanout, up to 16)
    let binding_upstream = fast.upstream_cards_for_cards(
        binding_targets.iter().map(|(cid, _, _)| cid.as_str()),
    );
    alt_tabs.sort_by(|a, b| {
        let a_up = usize::from(binding_upstream.contains(&a.0));
        let b_up = usize::from(binding_upstream.contains(&b.0));
        b_up.cmp(&a_up)
            .then_with(|| fast.downstream_card_count(&b.0).cmp(&fast.downstream_card_count(&a.0)))
            .then_with(|| a.0.cmp(&b.0))
            .then_with(|| a.2.cmp(&b.2))
    });
    for (card_id, name, tab_id, tab_name) in alt_tabs.iter().take(16) {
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

    // Family D: Continuous tunable scalar knobs (up to 5 top shadow-price drivers across 6 steps
    // + 2-knob combinations of top 2 drivers, supporting °C and zero-valued knobs, unscaled for
    // multiplicity, clamping dimensionless (0, 1) fractions safely to [0, 1], with machine-parseable overrides).
    let overlay_ref = fast.overlay();
    let mut tunable_drivers: Vec<(&ShadowPriceDriver, Quantity)> = Vec::new();
    for drv in shadow_prices.iter().take(5) {
        let card_opt = doc.cards.get(&drv.card_id);
        let is_sacred = card_opt
            .and_then(|c| c.model.as_ref())
            .and_then(|m| m.symbols.get(&drv.symbol))
            .map(|s| s.lock == manifold_protocol::SymbolLock::Sacred)
            .unwrap_or(false);
        if is_sacred {
            continue;
        }
        if let Some(&raw_q) = base_eval
            .raw_card_values
            .get(&drv.card_id)
            .and_then(|m| m.get(&drv.symbol))
        {
            let q = card_opt
                .map(|c| unscale_symbol_quantity(c, &drv.symbol, raw_q, overlay_ref))
                .unwrap_or(raw_q);
            if q.value.is_finite() {
                tunable_drivers.push((drv, q));
            }
        }
    }

    let mut seen_overrides: std::collections::BTreeSet<BTreeMap<String, String>> =
        std::collections::BTreeSet::new();
    seen_overrides.insert(BTreeMap::new());

    for &(drv, q) in &tunable_drivers {
        for &delta_frac in &[-0.25_f64, -0.15, -0.08, 0.08, 0.15, 0.30] {
            let scaled = pareto_step_quantity(q, delta_frac);
            let expr = format_parseable_quantity(scaled);
            let pretty = display(scaled, None);
            let mut ov = BTreeMap::new();
            ov.insert(format!("{}.{}", drv.card_id, drv.symbol), expr);
            if seen_overrides.insert(ov.clone()) {
                all_candidates.push(eval_overlay(
                    format!("p-{cid_seq}"),
                    format!("{} = {pretty}", drv.symbol),
                    ov,
                    BTreeMap::new(),
                    Vec::new(),
                    BTreeMap::new(),
                ));
                cid_seq += 1;
            }
        }
    }

    // 2-knob combinations of top 2 drivers for richer multi-objective trade-offs
    if tunable_drivers.len() >= 2 {
        let (d0, q0) = tunable_drivers[0];
        let (d1, q1) = tunable_drivers[1];
        for &f0 in &[-0.20_f64, -0.08, 0.10, 0.25] {
            for &f1 in &[-0.20_f64, -0.08, 0.10, 0.25] {
                let s0 = pareto_step_quantity(q0, f0);
                let s1 = pareto_step_quantity(q1, f1);
                let e0 = format_parseable_quantity(s0);
                let e1 = format_parseable_quantity(s1);
                let p0 = display(s0, None);
                let p1 = display(s1, None);
                let mut ov = BTreeMap::new();
                ov.insert(format!("{}.{}", d0.card_id, d0.symbol), e0);
                ov.insert(format!("{}.{}", d1.card_id, d1.symbol), e1);
                if seen_overrides.insert(ov.clone()) {
                    all_candidates.push(eval_overlay(
                        format!("p-{cid_seq}"),
                        format!("{} = {p0}, {} = {p1}", d0.symbol, d1.symbol),
                        ov,
                        BTreeMap::new(),
                        Vec::new(),
                        BTreeMap::new(),
                    ));
                    cid_seq += 1;
                }
            }
        }
    }

    // Family D2: Deterministic stratified Latin Hypercube Sampling (24 multi-knob samples)
    // across the top 4 non-`Sacred` continuous knobs (including °C & zero-valued knobs!)
    // via `FastEvalContext::eval_fast_pruned`, followed by local coordinate-descent polish.
    let mut lhs_knobs: Vec<TunableKnob> = Vec::new();
    let all_tunable = collect_tunable_knobs(doc, &fast, &base_fast);
    for drv in &shadow_prices {
        if lhs_knobs.len() >= 4 {
            break;
        }
        if let Some(k) = all_tunable
            .iter()
            .find(|k| k.card_id == drv.card_id && k.symbol == drv.symbol)
        {
            lhs_knobs.push(k.clone());
        }
    }
    // Top up to 4 knobs from remaining non-Sacred tunable knobs when fewer than 4 shadow-price
    // drivers exist (e.g. pure objective-maximization graphs with few or no gates).
    for k in &all_tunable {
        if lhs_knobs.len() >= 4 {
            break;
        }
        if !lhs_knobs
            .iter()
            .any(|e| e.card_id == k.card_id && e.symbol == k.symbol)
        {
            lhs_knobs.push(k.clone());
        }
    }

    if !lhs_knobs.is_empty() {
        let dirty_mask =
            fast.dirty_scc_mask_for_cards(lhs_knobs.iter().map(|k| k.card_id.as_str()));
        let overlay = fast.overlay();
        let obj_dir = if maximize { 1.0_f64 } else { -1.0_f64 };

        let eval_knob_vec = |readings: &[f64],
                             id: String,
                             label_prefix: &str|
         -> (ParetoCandidate, BTreeMap<String, String>) {
            let mut transient_ov: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
            let mut str_ov: BTreeMap<String, String> = BTreeMap::new();
            let mut parts: Vec<String> = Vec::new();
            for (k, &r) in lhs_knobs.iter().zip(readings.iter()) {
                let q = quantity_from_reading(k.base_qty, r);
                transient_ov
                    .entry(k.card_id.clone())
                    .or_default()
                    .insert(k.symbol.clone(), q);
                let parseable = format_parseable_quantity(q);
                let pretty = display(q, None);
                str_ov.insert(format!("{}.{}", k.card_id, k.symbol), parseable);
                if parts.len() < 2 {
                    parts.push(format!("{}={pretty}", k.symbol));
                }
            }
            if lhs_knobs.len() > 2 {
                parts.push(format!("+{}", lhs_knobs.len() - 2));
            }
            let ev = fast.eval_fast_pruned(&transient_ov, &dirty_mask);
            let worst_margin = worst_margin_from_fast(&ev);

            // Domain-agnostic objective aggregation combining dirty recomputed cards + clean baseline cards
            let mut obj_acc: Option<f64> = None;
            let mut found_dim = obj_dim;
            let mut found_abs = obj_abs;
            let mut acc_dim_locked = obj_dim_set;
            for (cid, base_map) in &base_eval.raw_card_values {
                if overlay.muted_cards.contains(cid)
                    || doc.cards.get(cid).map(|c| c.muted).unwrap_or(false)
                {
                    continue;
                }
                let val_map = ev.raw_card_values.get(cid).unwrap_or(base_map);
                if let Some(&q) = val_map.get(&obj_sym) {
                    if q.value.is_finite() {
                        if acc_dim_locked {
                            if !q.dimension.same(found_dim) || q.absolute != found_abs {
                                continue;
                            }
                        } else {
                            found_dim = q.dimension;
                            found_abs = q.absolute;
                            acc_dim_locked = true;
                        }
                        let val = q.value;
                        obj_acc = Some(match (obj_rollup, obj_acc) {
                            (RollupKind::Sum, None) => val,
                            (RollupKind::Sum, Some(prev)) => {
                                if found_abs {
                                    prev.max(val)
                                } else {
                                    prev + val
                                }
                            }
                            (RollupKind::Max, None) => val,
                            (RollupKind::Max, Some(prev)) => prev.max(val),
                            (RollupKind::Min, None) => val,
                            (RollupKind::Min, Some(prev)) => prev.min(val),
                        });
                    }
                }
            }
            let obj_val = obj_acc.unwrap_or(0.0);
            let obj_qty = Quantity {
                value: obj_val,
                dimension: found_dim,
                absolute: found_abs && (obj_rollup != RollupKind::Sum || obj_acc.is_some()),
            };
            let (secondary_value, secondary_formatted) = if let Some(ref s) = sec_sym {
                let mut merged = base_eval.raw_card_values.clone();
                for (cid, vm) in &ev.raw_card_values {
                    merged.insert(cid.clone(), vm.clone());
                }
                let muted_vec: Vec<String> = overlay.muted_cards.iter().cloned().collect();
                let (sv, sd, sa) = aggregate_sym(&merged, &muted_vec, &overlay.active_counts, s);
                (Some(sv), Some(display(Quantity { value: sv, dimension: sd, absolute: sa }, None)))
            } else {
                (None, None)
            };
            let cand = ParetoCandidate {
                id,
                archetype: None,
                summary: format!("{label_prefix}: {}", parts.join(", ")),
                passing_gates: ev.passing_gates,
                total_gates: ev.total_gates,
                missing_baseline_gates: base_eval.snapshot.total_gates.saturating_sub(ev.total_gates),
                worst_margin_pct: round1(worst_margin),
                objective_value: obj_val,
                objective_formatted: display(obj_qty, None),
                secondary_value,
                secondary_formatted,
                overrides: str_ov.clone(),
                tab_selections: BTreeMap::new(),
                muted_cards: Vec::new(),
                active_counts: BTreeMap::new(),
            };
            (cand, str_ov)
        };

        // 24 deterministic stratified Latin Hypercube samples across knob bounds
        const LHS_SAMPLES: usize = 24;
        let dim = lhs_knobs.len();
        let mut perms: Vec<Vec<usize>> = Vec::with_capacity(dim);
        for d in 0..dim {
            let mut p: Vec<usize> = (0..LHS_SAMPLES).collect();
            let mut rng = 0x9E37_79B9_7F4A_7C15_u64
                ^ ((d as u64 + 1).wrapping_mul(0xBF58_476D_1CE4_E5B9));
            for i in (1..LHS_SAMPLES).rev() {
                rng = rng
                    .wrapping_mul(6_364_136_223_846_793_005)
                    .wrapping_add(1_442_695_040_888_963_407);
                let j = ((rng >> 33) as usize) % (i + 1);
                p.swap(i, j);
            }
            perms.push(p);
        }

        let mut lhs_pool: Vec<(Vec<f64>, ParetoCandidate)> = Vec::with_capacity(LHS_SAMPLES + 1);
        lhs_pool.push((
            lhs_knobs.iter().map(|k| k.reading).collect(),
            baseline.clone(),
        ));

        #[allow(clippy::needless_range_loop)]
        for s in 0..LHS_SAMPLES {
            let readings: Vec<f64> = perms
                .iter()
                .zip(&lhs_knobs)
                .map(|(perm, knob)| {
                    let stratum = perm[s];
                    let u = (stratum as f64 + 0.5) / (LHS_SAMPLES as f64);
                    let (lo, hi) = pareto_knob_bounds(knob.base_qty, 0.35);
                    lo + u * (hi - lo)
                })
                .collect();
            let (cand, str_ov) = eval_knob_vec(&readings, format!("p-{cid_seq}"), "LHS");
            if seen_overrides.insert(str_ov) {
                all_candidates.push(cand.clone());
                cid_seq += 1;
            }
            lhs_pool.push((readings, cand));
        }

        // Identify top 2 knee points from LHS pool for local coordinate-descent polish
        let margin_min = lhs_pool
            .iter()
            .map(|(_, c)| c.worst_margin_pct)
            .fold(f64::INFINITY, f64::min);
        let margin_max = lhs_pool
            .iter()
            .map(|(_, c)| c.worst_margin_pct)
            .fold(f64::NEG_INFINITY, f64::max);
        let margin_span = (margin_max - margin_min).max(1.0);

        let obj_scores: Vec<f64> = lhs_pool
            .iter()
            .map(|(_, c)| c.objective_value * obj_dir)
            .collect();
        let obj_min = obj_scores.iter().copied().fold(f64::INFINITY, f64::min);
        let obj_max = obj_scores.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        let obj_scale = obj_min.abs().max(obj_max.abs()).max(1e-30);
        let obj_span = (obj_max - obj_min).max(obj_scale * 1e-12);

        let mut ranked_indices: Vec<(usize, f64)> = lhs_pool
            .iter()
            .enumerate()
            .map(|(idx, (_, c))| {
                let pr = if c.total_gates == 0 {
                    1.0
                } else {
                    c.passing_gates as f64 / c.total_gates as f64
                };
                let nm = (c.worst_margin_pct - margin_min) / margin_span;
                let no = (c.objective_value * obj_dir - obj_min) / obj_span;
                (idx, 0.50 * pr + 0.25 * nm + 0.25 * no)
            })
            .collect();
        ranked_indices.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.0.cmp(&b.0))
        });

        let mut knee_seeds: Vec<(Vec<f64>, ParetoCandidate)> = Vec::new();
        for (idx, _) in ranked_indices {
            if knee_seeds.len() >= 2 {
                break;
            }
            let (ref r, ref c) = lhs_pool[idx];
            let too_close = knee_seeds.iter().any(|(_, prev)| {
                let pair_scale = prev
                    .objective_value
                    .abs()
                    .max(c.objective_value.abs())
                    .max(1e-30);
                prev.passing_gates == c.passing_gates
                    && (prev.worst_margin_pct - c.worst_margin_pct).abs() < 0.5
                    && (prev.objective_value - c.objective_value).abs() < 1e-4 * pair_scale
            });
            if !too_close {
                knee_seeds.push((r.clone(), c.clone()));
            }
        }

        // Local coordinate-descent polish (2 step scales: ±5%, ±2%) on the top 2 knee points
        let is_polish_improvement = |cand: &ParetoCandidate, cur: &ParetoCandidate| -> bool {
            if cand.passing_gates != cur.passing_gates {
                return cand.passing_gates > cur.passing_gates;
            }
            let cur_obj = cur.objective_value * obj_dir;
            let cand_obj = cand.objective_value * obj_dir;
            let pair_scale = cand_obj.abs().max(cur_obj.abs()).max(1e-30);
            let imp_eps = 1e-4 * pair_scale;
            let tie_eps = 1e-9 * pair_scale;
            if cand.total_gates > 0 && cand.passing_gates == cand.total_gates {
                // Both feasible: prefer better objective without losing feasibility, or better margin at same objective
                (cand_obj > cur_obj + imp_eps && cand.worst_margin_pct >= cur.worst_margin_pct - 0.5)
                    || (cand_obj >= cur_obj - tie_eps
                        && cand.worst_margin_pct > cur.worst_margin_pct + 0.25)
            } else {
                // Infeasible or no gates: improve margin or objective without regressing the other
                (cand.worst_margin_pct > cur.worst_margin_pct + 0.25 && cand_obj >= cur_obj - imp_eps)
                    || (cand_obj > cur_obj + imp_eps
                        && cand.worst_margin_pct >= cur.worst_margin_pct - 0.1)
            }
        };

        for (mut cur_r, mut cur_cand) in knee_seeds {
            for &step_frac in &[0.05_f64, 0.02_f64] {
                for d in 0..dim {
                    let q_base = lhs_knobs[d].base_qty;
                    let (lo, hi) = pareto_knob_bounds(q_base, 0.40);
                    let k_scale = (hi - lo).abs().max(1e-30);
                    let step = k_scale * 0.5 * step_frac / 0.40;
                    for &dir in &[1.0_f64, -1.0_f64] {
                        let next_val = (cur_r[d] + dir * step).clamp(lo, hi);
                        if (next_val - cur_r[d]).abs() <= 1e-12 * k_scale {
                            continue;
                        }
                        let mut trial_r = cur_r.clone();
                        trial_r[d] = next_val;
                        let (trial_cand, str_ov) =
                            eval_knob_vec(&trial_r, format!("p-{cid_seq}"), "Polished");
                        if is_polish_improvement(&trial_cand, &cur_cand) {
                            cur_r = trial_r;
                            cur_cand = trial_cand.clone();
                            if seen_overrides.insert(str_ov) {
                                all_candidates.push(trial_cand);
                                cid_seq += 1;
                            }
                            break;
                        }
                    }
                }
            }
        }
    }

    // Family E: Cross-combinations (Shed subsystem + Asset count boost, and Pairwise asset boosts)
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

    // 3. Non-dominated Pareto filtering (maximize pass_ratio & worst_margin_pct, optimize
    //    primary objective, plus secondary objective when dual-goal mode is active).
    let obj_dir = if maximize { 1.0_f64 } else { -1.0_f64 };
    let sec_dir = if sec_maximize { 1.0_f64 } else { -1.0_f64 };
    let baseline_total_gates = base_eval.snapshot.total_gates;
    let pass_ratio = |c: &ParetoCandidate| -> f64 {
        let denom = c.total_gates.max(baseline_total_gates);
        if denom == 0 {
            1.0
        } else {
            (c.passing_gates as f64) / (denom as f64)
        }
    };
    let mut frontier: Vec<ParetoCandidate> = Vec::new();
    for (i, a) in all_candidates.iter().enumerate() {
        let ra = pass_ratio(a);
        let oa = a.objective_value * obj_dir;
        let sa = a.secondary_value.map(|v| v * sec_dir);
        let dominated = all_candidates.iter().enumerate().any(|(j, b)| {
            if i == j {
                return false;
            }
            let rb = pass_ratio(b);
            let ob = b.objective_value * obj_dir;
            let sb = b.secondary_value.map(|v| v * sec_dir);
            let pair_scale = oa.abs().max(ob.abs()).max(1e-30);
            let tie_eps = 1e-9 * pair_scale;
            let imp_eps = 1e-4 * pair_scale;
            let (sec_ge, sec_gt) = match (sa, sb) {
                (Some(va), Some(vb)) => {
                    let s_scale = va.abs().max(vb.abs()).max(1e-30);
                    (vb >= va - 1e-9 * s_scale, vb > va + 1e-4 * s_scale)
                }
                _ => (true, false),
            };
            let ge_all = rb >= ra - 1e-6
                && b.worst_margin_pct >= a.worst_margin_pct - 1e-6
                && ob >= oa - tie_eps
                && sec_ge;
            let gt_any = rb > ra + 1e-6
                || b.worst_margin_pct > a.worst_margin_pct + 0.5
                || ob > oa + imp_eps
                || sec_gt;
            ge_all && gt_any
        });
        if !dominated {
            let dup = frontier.iter().any(|f| {
                let pair_scale = f
                    .objective_value
                    .abs()
                    .max(a.objective_value.abs())
                    .max(1e-30);
                let sec_close = match (f.secondary_value, a.secondary_value) {
                    (Some(vf), Some(va)) => (vf - va).abs() < 1e-4 * vf.abs().max(va.abs()).max(1e-30),
                    _ => true,
                };
                f.passing_gates == a.passing_gates
                    && f.total_gates == a.total_gates
                    && (f.worst_margin_pct - a.worst_margin_pct).abs() < 0.5
                    && (f.objective_value - a.objective_value).abs() < 1e-4 * pair_scale
                    && sec_close
            });
            if !dup {
                frontier.push(a.clone());
            }
        }
    }
    frontier.sort_by(|a, b| {
        let ord = if maximize {
            b.objective_value.partial_cmp(&a.objective_value)
        } else {
            a.objective_value.partial_cmp(&b.objective_value)
        };
        ord.unwrap_or(std::cmp::Ordering::Equal).then_with(|| {
            b.worst_margin_pct
                .partial_cmp(&a.worst_margin_pct)
                .unwrap_or(std::cmp::Ordering::Equal)
        })
    });
    frontier.truncate(15);

    // 4. Tag intuitive Archetypes on the Pareto frontier
    if !frontier.is_empty() {
        let best_obj_idx = 0;
        frontier[best_obj_idx].archetype = Some(if sec_sym.is_some() {
            format!("{} {}", if maximize { "Max" } else { "Min" }, obj_sym)
        } else if maximize {
            "Peak Output".to_string()
        } else {
            "Minimalist".to_string()
        });
        if let Some(ref s_name) = sec_sym {
            if let Some((sec_idx, _)) = frontier.iter().enumerate().max_by(|(_, a), (_, b)| {
                let va = a.secondary_value.unwrap_or(0.0) * sec_dir;
                let vb = b.secondary_value.unwrap_or(0.0) * sec_dir;
                va.partial_cmp(&vb).unwrap_or(std::cmp::Ordering::Equal)
            }) {
                if sec_idx != best_obj_idx {
                    frontier[sec_idx].archetype = Some(format!(
                        "{} {}",
                        if sec_maximize { "Max" } else { "Min" },
                        s_name
                    ));
                }
            }
        }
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
            if fort_idx != best_obj_idx && frontier[fort_idx].archetype.is_none() {
                frontier[fort_idx].archetype = Some("High-Margin".to_string());
            }
            if frontier.len() >= 3 {
                let mid = frontier.len() / 2;
                if frontier[mid].archetype.is_none() {
                    frontier[mid].archetype = Some("Balanced Knee".to_string());
                }
            }
        }
    }

    ParetoResult {
        objective_symbol: obj_sym,
        objective_unit: obj_unit,
        primary_maximize: maximize,
        secondary_symbol: sec_sym,
        secondary_unit: sec_unit,
        secondary_maximize: sec_maximize,
        available_objectives,
        baseline,
        frontier,
        evaluated_count,
        shadow_prices,
    }
}

// ============================================================================
// Shared Helpers for 2D Feasible Map, Multi-Variable Back-Solve & Stress Tests
// ============================================================================

#[derive(Debug, Clone)]
struct TunableKnob {
    card_id: String,
    card_name: String,
    symbol: String,
    base_qty: Quantity,
    reading: f64,
}

/// Format any physical `Quantity` into a guaranteed ASCII, machine-parseable string suitable
/// for `Case.overrides` via `manifold_units::format_parseable`.
#[inline]
pub(crate) fn format_parseable_quantity(q: Quantity) -> String {
    format_parseable(q)
}

/// Strictly non-negative physical dimensions (geometric sizes, mass, passive component values,
/// time/frequency, material properties). Signed quantities (current, voltage, force, power,
/// energy/torque, velocity, charge, gauge pressure, flow rates, temperatures, scalars) are NOT
/// included so inverse solvers can cross zero freely!
fn is_strictly_positive_dim(dim: Dimension) -> bool {
    let positive_dims: &[Dimension] = &[
        Dimension::MASS,
        Dimension::LENGTH,
        Dimension::from_4(0.0, 2.0, 0.0, 0.0), // m^2 area
        Dimension::VOLUME,
        Dimension::TIME,
        Dimension::FREQUENCY,
        Dimension::RESISTANCE,
        Dimension::CAPACITANCE,
        Dimension::INDUCTANCE,
        Dimension::CONDUCTANCE,
        Dimension::AMOUNT,
        Dimension::LUMINOUS,
        Dimension::from_4(-1.0, -2.0, 3.0, 1.0), // K/W thermal resistance
        Dimension::from_4(1.0, 2.0, -2.0, -1.0), // J/K heat capacity
        Dimension::from_4(1.0, -3.0, 0.0, 0.0),  // kg/m^3 density
    ];
    positive_dims.iter().any(|&d| dim.same(d))
}

/// Bounds `(lo, hi)` in reading units for Pareto continuous exploration (`half_span` is e.g. `0.35`
/// for ±35% LHS or `0.40` for ±40% polish). Supports `°C` knobs, zero-valued knobs, and safely
/// clamps dimensionless fractions originally in `(0, 1)` to `[0, 1]`.
fn pareto_knob_bounds(q: Quantity, half_span: f64) -> (f64, f64) {
    let cur = quantity_reading(q);
    if q.absolute {
        let delta = 100.0 * half_span;
        ((cur - delta).max(-273.0), cur + delta)
    } else if cur.abs() <= 1e-30 {
        (-1.0, 1.0)
    } else if q.dimension.is_dimensionless() && cur > 0.0 && cur < 1.0 {
        let lo = (cur * (1.0 - half_span)).max(0.0);
        let hi = (cur * (1.0 + half_span)).min(1.0);
        (lo, hi)
    } else {
        let a = cur * (1.0 - half_span);
        let b = cur * (1.0 + half_span);
        (a.min(b), a.max(b))
    }
}

/// Single fractional step around `q` for Pareto Family D, supporting `°C`, zero-valued knobs,
/// and dimensionless `(0, 1)` fraction clamping to `[0, 1]`.
fn pareto_step_quantity(q: Quantity, delta_frac: f64) -> Quantity {
    let cur = quantity_reading(q);
    let next_r = if q.absolute {
        (cur + 100.0 * delta_frac).max(-273.0)
    } else if cur.abs() <= 1e-30 {
        delta_frac
    } else if q.dimension.is_dimensionless() && cur > 0.0 && cur < 1.0 {
        (cur * (1.0 + delta_frac)).clamp(0.0, 1.0)
    } else {
        cur * (1.0 + delta_frac)
    };
    quantity_from_reading(q, next_r)
}

fn quantity_reading(q: Quantity) -> f64 {
    if q.absolute {
        q.value - 273.15
    } else {
        q.value
    }
}

fn quantity_from_reading(base: Quantity, reading: f64) -> Quantity {
    Quantity {
        value: if base.absolute {
            reading + 273.15
        } else {
            reading
        },
        dimension: base.dimension,
        absolute: base.absolute,
    }
}

fn default_bounds_for_knob(q: Quantity) -> (f64, f64) {
    let cur = quantity_reading(q);
    if q.absolute {
        (cur - 40.0, cur + 40.0)
    } else if cur.abs() <= 1e-30 {
        (-1.0, 1.0)
    } else if cur > 0.0 {
        (cur * 0.5, cur * 1.5)
    } else {
        (cur * 1.5, cur * 0.5)
    }
}

fn normalize_bounds(lo_opt: Option<f64>, hi_opt: Option<f64>, q: Quantity) -> (f64, f64) {
    let (def_lo, def_hi) = default_bounds_for_knob(q);
    let mut lo = lo_opt.filter(|v| v.is_finite()).unwrap_or(def_lo);
    let mut hi = hi_opt.filter(|v| v.is_finite()).unwrap_or(def_hi);
    if lo > hi {
        std::mem::swap(&mut lo, &mut hi);
    }
    let scale = lo.abs().max(hi.abs());
    let eps = if scale > 1e-30 { scale * 1e-12 } else { 1e-30 };
    if (hi - lo).abs() <= eps {
        let pad = if scale > 1e-30 { scale * 0.1 } else { 1.0 };
        lo -= pad;
        hi += pad;
    }
    (lo, hi)
}

fn gate_margin_fallback(margin_pct: Option<f64>, pass: bool) -> f64 {
    margin_pct.unwrap_or(if pass { 10.0 } else { -25.0 })
}

fn single_override(
    card_id: &str,
    symbol: &str,
    qty: Quantity,
) -> BTreeMap<CardId, BTreeMap<String, Quantity>> {
    let mut card_ov = BTreeMap::new();
    card_ov.insert(symbol.to_string(), qty);
    let mut ov = BTreeMap::new();
    ov.insert(card_id.to_string(), card_ov);
    ov
}

fn worst_margin_from_snapshot(
    snap: &manifold_protocol::EvaluatedSnapshot,
    skip_muted: bool,
) -> f64 {
    let mut worst = f64::INFINITY;
    for ce in snap.cards.values() {
        if skip_muted && ce.status == manifold_protocol::CardStatus::Muted {
            continue;
        }
        for g in &ce.gates {
            let m = gate_margin_fallback(g.margin_pct, g.pass);
            if m < worst {
                worst = m;
            }
        }
    }
    if worst.is_finite() { worst } else { 0.0 }
}

fn worst_margin_from_fast(ev: &FastEvalOut) -> f64 {
    let mut worst = f64::INFINITY;
    for g in &ev.gates {
        let m = gate_margin_fallback(g.margin_pct, g.pass);
        if m < worst {
            worst = m;
        }
    }
    if worst.is_finite() {
        worst
    } else {
        0.0
    }
}

fn round2(v: f64) -> f64 {
    if v.is_finite() {
        (v * 100.0).round() / 100.0
    } else {
        0.0
    }
}

fn round1(v: f64) -> f64 {
    if v.is_finite() {
        (v * 10.0).round() / 10.0
    } else {
        0.0
    }
}

/// Unscale a `raw_card_values` quantity back to its per-unit literal value when the symbol
/// opts into `MultiplicityScale::InstalledCount` or `MultiplicityScale::ActiveCount`.
fn unscale_symbol_quantity(
    card: &Card,
    sym: &str,
    mut q: Quantity,
    overlay: &MergedCaseOverlay,
) -> Quantity {
    if q.absolute {
        return q;
    }
    let scale_by = card
        .model
        .as_ref()
        .and_then(|m| m.symbols.get(sym))
        .map(|s| s.scale_by)
        .unwrap_or(MultiplicityScale::None);
    let factor = match scale_by {
        MultiplicityScale::None => 1.0,
        MultiplicityScale::InstalledCount => card.count,
        MultiplicityScale::ActiveCount => overlay
            .active_counts
            .get(&card.id)
            .copied()
            .or(card.active_count)
            .unwrap_or(card.count),
    };
    if (factor - 1.0).abs() > 1e-12 && factor.abs() > 1e-12 {
        q.value /= factor;
    }
    q
}

/// Collect all non-`Sacred` continuous tunable quantity literals on non-muted active tabs.
fn collect_tunable_knobs(
    doc: &Document,
    fast: &FastEvalContext<'_>,
    base: &FastEvalOut,
) -> Vec<TunableKnob> {
    let mut out = Vec::new();
    let overlay = fast.overlay();
    for (cid, card) in &doc.cards {
        if card.muted || overlay.muted_cards.contains(cid) {
            continue;
        }
        let Some(model) = &card.model else {
            continue;
        };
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
            let is_non_design = model
                .symbols
                .get(&stmt.name)
                .is_some_and(|s| s.lock == SymbolLock::Sacred || s.role != SymbolRole::Design);
            if is_non_design {
                continue;
            }
            let Some(&raw_q) = base
                .raw_card_values
                .get(cid)
                .and_then(|m| m.get(&stmt.name))
            else {
                continue;
            };
            let q = unscale_symbol_quantity(card, &stmt.name, raw_q, overlay);
            if !q.value.is_finite() {
                continue;
            }
            out.push(TunableKnob {
                card_id: cid.clone(),
                card_name: card.name.clone(),
                symbol: stmt.name,
                base_qty: q,
                reading: quantity_reading(q),
            });
        }
    }
    out
}

/// Rank all tunable continuous knobs by shadow-price sensitivity on the tightest/failing gates.
fn rank_knobs_by_shadow_price(
    doc: &Document,
    fast: &FastEvalContext<'_>,
    base: &FastEvalOut,
) -> (Vec<TunableKnob>, Vec<ShadowPriceDriver>) {
    let knobs = collect_tunable_knobs(doc, fast, base);
    if knobs.is_empty() {
        return (Vec::new(), Vec::new());
    }

    // Pick top 3 tightest / failing gates as sensitivity targets
    let mut target_gates: Vec<(String, u32, f64, String)> = base
        .gates
        .iter()
        .map(|g| {
            let m = gate_margin_fallback(g.margin_pct, g.pass);
            let cname = doc
                .cards
                .get(&g.card_id)
                .map(|c| c.name.clone())
                .unwrap_or_else(|| g.card_id.clone());
            (g.card_id.clone(), g.line_index, m, cname)
        })
        .collect();
    target_gates.sort_by(|a, b| {
        a.2.partial_cmp(&b.2)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.cmp(&b.0))
            .then_with(|| a.1.cmp(&b.1))
    });
    target_gates.truncate(3);

    let upstream_cone: Option<HashSet<String>> = if target_gates.is_empty() {
        None
    } else {
        Some(fast.upstream_cards_for_cards(target_gates.iter().map(|(cid, _, _, _)| cid.as_str())))
    };

    // Prioritize candidate knobs by reverse-graph hop distance to failing/tightest target gates
    // (and higher downstream fan-out) instead of alphabetical card_id cutoff!
    let mut gate_hop_dist: BTreeMap<String, usize> = BTreeMap::new();
    if !target_gates.is_empty() {
        let mut queue: VecDeque<String> = VecDeque::new();
        for (cid, _, _, _) in &target_gates {
            if !gate_hop_dist.contains_key(cid) {
                gate_hop_dist.insert(cid.clone(), 0);
                queue.push_back(cid.clone());
            }
        }
        while let Some(cur) = queue.pop_front() {
            let d = gate_hop_dist[&cur];
            for link in doc.links.values().chain(fast.overlay().added_links.iter()) {
                if link.muted || !matches!(link.kind, LinkKind::Flow { .. }) {
                    continue;
                }
                if link.to.card_id() == cur {
                    let from = link.from.card_id().to_string();
                    if !gate_hop_dist.contains_key(&from) {
                        gate_hop_dist.insert(from.clone(), d + 1);
                        queue.push_back(from);
                    }
                }
            }
        }
    }

    let mut knob_order: Vec<usize> = (0..knobs.len()).collect();
    knob_order.sort_by(|&a, &b| {
        let ka = &knobs[a];
        let kb = &knobs[b];
        let da = gate_hop_dist.get(&ka.card_id).copied().unwrap_or(usize::MAX);
        let db = gate_hop_dist.get(&kb.card_id).copied().unwrap_or(usize::MAX);
        da.cmp(&db)
            .then_with(|| {
                fast.downstream_card_count(&kb.card_id)
                    .cmp(&fast.downstream_card_count(&ka.card_id))
            })
            .then_with(|| ka.card_id.cmp(&kb.card_id))
            .then_with(|| ka.symbol.cmp(&kb.symbol))
    });

    const MAX_SENSITIVITY_KNOBS: usize = 96;
    let mut evaluated_knobs = 0usize;
    let mut scores: Vec<(usize, f64, String)> = Vec::with_capacity(knobs.len());
    let mut total_score = 0.0_f64;

    for idx in knob_order {
        let knob = &knobs[idx];
        if target_gates.is_empty()
            || evaluated_knobs >= MAX_SENSITIVITY_KNOBS
            || upstream_cone
                .as_ref()
                .is_some_and(|cone| !cone.contains(&knob.card_id))
        {
            scores.push((idx, 0.0, String::new()));
            continue;
        }
        evaluated_knobs += 1;

        let scale = if knob.base_qty.absolute {
            100.0
        } else if knob.reading.abs() > 1e-30 {
            knob.reading.abs()
        } else {
            1.0
        };
        let h = scale * 0.01;
        let dirty_mask = fast.dirty_scc_mask_for_cards([knob.card_id.as_str()]);

        let eval_margin = |x: f64| -> FastEvalOut {
            let ov = single_override(&knob.card_id, &knob.symbol, quantity_from_reading(knob.base_qty, x));
            fast.eval_fast_pruned(&ov, &dirty_mask)
        };

        let ev_plus = eval_margin(knob.reading + h);
        let ev_minus = eval_margin(knob.reading - h);

        let mut score = 0.0_f64;
        let mut top_gate_name = String::new();
        let mut top_contrib = 0.0_f64;

        for (gcid, gline, _, gname) in &target_gates {
            let mp = ev_plus
                .gates
                .iter()
                .find(|g| g.card_id == *gcid && g.line_index == *gline)
                .and_then(|g| g.margin_pct);
            let mm = ev_minus
                .gates
                .iter()
                .find(|g| g.card_id == *gcid && g.line_index == *gline)
                .and_then(|g| g.margin_pct);
            if let (Some(p), Some(m)) = (mp, mm) {
                // Normalized sensitivity |d(margin_pct) / d(u)| where u = (x - x0) / scale
                let sens = ((p - m) / 0.02).abs();
                if sens.is_finite() {
                    score += sens;
                    if sens > top_contrib {
                        top_contrib = sens;
                        top_gate_name = gname.clone();
                    }
                }
            }
        }
        total_score += score;
        scores.push((idx, score, top_gate_name));
    }

    scores.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| knobs[a.0].card_id.cmp(&knobs[b.0].card_id))
            .then_with(|| knobs[a.0].symbol.cmp(&knobs[b.0].symbol))
    });

    let mut ranked_knobs = Vec::with_capacity(knobs.len());
    let mut drivers = Vec::with_capacity(knobs.len());
    for (idx, score, gate_name) in scores {
        let k = &knobs[idx];
        let impact_pct = if total_score > 1e-12 {
            round1((score / total_score) * 100.0)
        } else {
            0.0
        };
        drivers.push(ShadowPriceDriver {
            card_id: k.card_id.clone(),
            card_name: k.card_name.clone(),
            symbol: k.symbol.clone(),
            impact_pct,
            binding_gate: gate_name,
        });
        ranked_knobs.push(k.clone());
    }

    (ranked_knobs, drivers)
}

/// Pure-Rust Gaussian elimination with partial pivoting for small dense systems `A x = b`.
pub(crate) fn solve_linear_system(mut a: Vec<Vec<f64>>, mut b: Vec<f64>) -> Option<Vec<f64>> {
    let n = b.len();
    if n == 0 || a.len() != n {
        return Some(Vec::new());
    }
    for col in 0..n {
        let mut pivot_row = col;
        let mut max_abs = a[col][col].abs();
        for (r, row) in a.iter().enumerate().skip(col + 1) {
            let v = row[col].abs();
            if v > max_abs {
                max_abs = v;
                pivot_row = r;
            }
        }
        if !max_abs.is_finite() || max_abs < 1e-14 {
            return None;
        }
        if pivot_row != col {
            a.swap(col, pivot_row);
            b.swap(col, pivot_row);
        }
        let pivot = a[col][col];
        for r in (col + 1)..n {
            let factor = a[r][col] / pivot;
            if factor == 0.0 {
                continue;
            }
            a[r][col] = 0.0;
            for c in (col + 1)..n {
                a[r][c] -= factor * a[col][c];
            }
            b[r] -= factor * b[col];
        }
    }
    let mut x = vec![0.0; n];
    for r in (0..n).rev() {
        let mut sum = b[r];
        for c in (r + 1)..n {
            sum -= a[r][c] * x[c];
        }
        let val = sum / a[r][r];
        if !val.is_finite() {
            return None;
        }
        x[r] = val;
    }
    Some(x)
}

// ============================================================================
// Breakthrough 1: 2D Feasible Design Space Map
// ============================================================================

/// Evaluate a 2D feasible design-space map across two continuous tunable knobs.
/// Auto-selects the top 2 non-`Sacred` knobs by shadow-price sensitivity if X/Y are omitted.
#[allow(clippy::too_many_arguments)]
pub fn feasible_map_2d(
    doc: &Document,
    x_card_id: Option<&str>,
    x_symbol: Option<&str>,
    x_min: Option<f64>,
    x_max: Option<f64>,
    y_card_id: Option<&str>,
    y_symbol: Option<&str>,
    y_min: Option<f64>,
    y_max: Option<f64>,
    resolution: Option<usize>,
    case_ids: Option<&[CaseId]>,
) -> FeasibleMap2DResult {
    feasible_map_2d_with_plugins(
        doc,
        x_card_id,
        x_symbol,
        x_min,
        x_max,
        y_card_id,
        y_symbol,
        y_min,
        y_max,
        resolution,
        case_ids,
        &PluginResultStore::default(),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn feasible_map_2d_with_plugins(
    doc: &Document,
    x_card_id: Option<&str>,
    x_symbol: Option<&str>,
    x_min: Option<f64>,
    x_max: Option<f64>,
    y_card_id: Option<&str>,
    y_symbol: Option<&str>,
    y_min: Option<f64>,
    y_max: Option<f64>,
    resolution: Option<usize>,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> FeasibleMap2DResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let res = resolution.unwrap_or(21).clamp(5, 41);
    let fast = FastEvalContext::new(doc, active, plugins);
    let base = fast.eval_fast(None);
    let both_explicit = x_card_id.is_some_and(|s| !s.trim().is_empty())
        && x_symbol.is_some_and(|s| !s.trim().is_empty())
        && y_card_id.is_some_and(|s| !s.trim().is_empty())
        && y_symbol.is_some_and(|s| !s.trim().is_empty());

    let (ranked_knobs, available_knobs) = if both_explicit {
        let knobs = collect_tunable_knobs(doc, &fast, &base);
        let drivers = knobs
            .iter()
            .map(|k| ShadowPriceDriver {
                card_id: k.card_id.clone(),
                card_name: k.card_name.clone(),
                symbol: k.symbol.clone(),
                impact_pct: 0.0,
                binding_gate: String::new(),
            })
            .collect();
        (knobs, drivers)
    } else {
        rank_knobs_by_shadow_price(doc, &fast, &base)
    };

    let resolve_knob = |cid: Option<&str>, sym: Option<&str>| -> Option<TunableKnob> {
        let c = cid.filter(|s| !s.trim().is_empty())?;
        let s = sym.filter(|s| !s.trim().is_empty())?;
        if let Some(found) = ranked_knobs
            .iter()
            .find(|k| k.card_id == c && k.symbol == s)
        {
            return Some(found.clone());
        }
        let raw_q = base.raw_card_values.get(c).and_then(|m| m.get(s)).copied()?;
        let overlay = fast.overlay();
        let card = overlay
            .added_cards
            .iter()
            .rev()
            .find(|card| card.id == c)
            .or_else(|| doc.cards.get(c));
        let q = card
            .map(|card| unscale_symbol_quantity(card, s, raw_q, overlay))
            .unwrap_or(raw_q);
        if !q.value.is_finite() {
            return None;
        }
        let cname = card
            .map(|card| card.name.clone())
            .unwrap_or_else(|| c.to_string());
        Some(TunableKnob {
            card_id: c.to_string(),
            card_name: cname,
            symbol: s.to_string(),
            base_qty: q,
            reading: quantity_reading(q),
        })
    };

    let x_knob = resolve_knob(x_card_id, x_symbol).or_else(|| ranked_knobs.first().cloned());
    let y_knob = resolve_knob(y_card_id, y_symbol).or_else(|| {
        ranked_knobs
            .iter()
            .find(|k| {
                x_knob
                    .as_ref()
                    .is_none_or(|xk| k.card_id != xk.card_id || k.symbol != xk.symbol)
            })
            .cloned()
    });

    let mut gates: Vec<GateRef> = base
        .gates
        .iter()
        .map(|g| GateRef {
            card_id: g.card_id.clone(),
            card_name: doc
                .cards
                .get(&g.card_id)
                .map(|c| c.name.clone())
                .unwrap_or_else(|| g.card_id.clone()),
            line_index: g.line_index,
            gate_key: g.gate_key.clone(),
            raw: g.raw.clone(),
            visual_grade: g.visual_grade,
            grounding: g.grounding,
            basis_source: g.basis_source.clone(),
        })
        .collect();
    gates.sort_by(|a, b| {
        a.card_id
            .cmp(&b.card_id)
            .then_with(|| a.line_index.cmp(&b.line_index))
    });

    let (Some(xk), Some(yk)) = (x_knob, y_knob) else {
        return FeasibleMap2DResult {
            x_card_id: String::new(),
            x_card_name: String::new(),
            x_symbol: String::new(),
            x_unit: String::new(),
            x_current: 0.0,
            x_values: Vec::new(),
            y_card_id: String::new(),
            y_card_name: String::new(),
            y_symbol: String::new(),
            y_unit: String::new(),
            y_current: 0.0,
            y_values: Vec::new(),
            resolution: 0,
            gates,
            passing_gates: Vec::new(),
            total_gates: base.total_gates,
            worst_margin_pct: Vec::new(),
            binding_gate_index: Vec::new(),
            sole_blocker_gate_index: Vec::new(),
            walls: Vec::new(),
            available_knobs,
        };
    };

    let (x_lo, x_hi) = normalize_bounds(x_min, x_max, xk.base_qty);
    let (y_lo, y_hi) = normalize_bounds(y_min, y_max, yk.base_qty);

    let x_values: Vec<f64> = (0..res)
        .map(|i| x_lo + (i as f64 / (res - 1) as f64) * (x_hi - x_lo))
        .collect();
    let y_values: Vec<f64> = (0..res)
        .map(|i| y_lo + (i as f64 / (res - 1) as f64) * (y_hi - y_lo))
        .collect();

    let gate_index_map: BTreeMap<(String, u32), i32> = gates
        .iter()
        .enumerate()
        .map(|(i, g)| ((g.card_id.clone(), g.line_index), i as i32))
        .collect();

    let total_cells = res * res;
    let mut passing_gates = Vec::with_capacity(total_cells);
    let mut worst_margin_pct = Vec::with_capacity(total_cells);
    let mut binding_gate_index = Vec::with_capacity(total_cells);
    let mut sole_blocker_gate_index = Vec::with_capacity(total_cells);
    let mut sole_block_counts = vec![0usize; gates.len()];
    let mut per_gate_pass = vec![vec![true; total_cells]; gates.len()];

    let dirty_mask = fast.dirty_scc_mask_for_cards([xk.card_id.as_str(), yk.card_id.as_str()]);
    let mut ov: BTreeMap<String, BTreeMap<String, Quantity>> = BTreeMap::new();
    for (iy, &yv) in y_values.iter().enumerate() {
        for (ix, &xv) in x_values.iter().enumerate() {
            let cell_idx = iy * res + ix;
            ov.clear();
            ov.entry(xk.card_id.clone())
                .or_default()
                .insert(xk.symbol.clone(), quantity_from_reading(xk.base_qty, xv));
            if yk.card_id != xk.card_id || yk.symbol != xk.symbol {
                ov.entry(yk.card_id.clone())
                    .or_default()
                    .insert(yk.symbol.clone(), quantity_from_reading(yk.base_qty, yv));
            }
            let ev = fast.eval_fast_pruned(&ov, &dirty_mask);
            passing_gates.push(ev.passing_gates);

            let mut worst_m = f64::INFINITY;
            let mut binding_idx = -1i32;
            let mut fail_count = 0usize;
            let mut last_fail_idx = -1i32;
            for g in &ev.gates {
                let g_idx = gate_index_map
                    .get(&(g.card_id.clone(), g.line_index))
                    .copied()
                    .unwrap_or(-1);
                if g_idx >= 0 {
                    per_gate_pass[g_idx as usize][cell_idx] = g.pass;
                    if !g.pass {
                        fail_count += 1;
                        last_fail_idx = g_idx;
                    }
                }
                let m = gate_margin_fallback(g.margin_pct, g.pass);
                if m < worst_m {
                    worst_m = m;
                    binding_idx = g_idx;
                }
            }
            if fail_count == 1 && last_fail_idx >= 0 {
                sole_blocker_gate_index.push(last_fail_idx);
                sole_block_counts[last_fail_idx as usize] += 1;
            } else {
                sole_blocker_gate_index.push(-1);
            }
            worst_margin_pct.push(if worst_m.is_finite() {
                round2(worst_m)
            } else {
                0.0
            });
            binding_gate_index.push(binding_idx);
        }
    }

    let walls = trace_feasible_map_walls(res, &gates, &per_gate_pass, &sole_block_counts);

    FeasibleMap2DResult {
        x_card_id: xk.card_id,
        x_card_name: xk.card_name,
        x_symbol: xk.symbol,
        x_unit: reading_unit(xk.base_qty),
        x_current: xk.reading,
        x_values,
        y_card_id: yk.card_id,
        y_card_name: yk.card_name,
        y_symbol: yk.symbol,
        y_unit: reading_unit(yk.base_qty),
        y_current: yk.reading,
        y_values,
        resolution: res as u32,
        gates,
        passing_gates,
        total_gates: base.total_gates,
        worst_margin_pct,
        binding_gate_index,
        sole_blocker_gate_index,
        walls,
        available_knobs,
    }
}

fn trace_feasible_map_walls(
    res: usize,
    gates: &[GateRef],
    per_gate_pass: &[Vec<bool>],
    sole_block_counts: &[usize],
) -> Vec<FeasibleMapWall> {
    if res < 2 || gates.is_empty() {
        return Vec::new();
    }
    let total_cells = (res * res) as f64;
    let denom = res as f64;
    let mut walls = Vec::new();
    for (gi, gate) in gates.iter().enumerate() {
        let grid = &per_gate_pass[gi];
        let mut segments = Vec::new();
        let mut sum_u = 0.0;
        let mut sum_v = 0.0;
        let mut sum_nx = 0.0_f64;
        let mut sum_ny = 0.0_f64;
        let mut count = 0usize;

        for iy in 0..res {
            for ix in 0..res {
                let p = grid[iy * res + ix];
                // Right neighbor boundary (vertical segment at x = (ix + 1) / res)
                if ix + 1 < res {
                    let pr = grid[iy * res + (ix + 1)];
                    if p != pr {
                        let u = (ix + 1) as f64 / denom;
                        let v0 = iy as f64 / denom;
                        let v1 = (iy + 1) as f64 / denom;
                        segments.extend_from_slice(&[u, v0, u, v1]);
                        sum_u += u;
                        sum_v += 0.5 * (v0 + v1);
                        // Normal pointing toward failing side
                        sum_nx += if p { 1.0 } else { -1.0 };
                        count += 1;
                    }
                }
                // Top neighbor boundary (horizontal segment at y = (iy + 1) / res)
                if iy + 1 < res {
                    let pt = grid[(iy + 1) * res + ix];
                    if p != pt {
                        let u0 = ix as f64 / denom;
                        let u1 = (ix + 1) as f64 / denom;
                        let v = (iy + 1) as f64 / denom;
                        segments.extend_from_slice(&[u0, v, u1, v]);
                        sum_u += 0.5 * (u0 + u1);
                        sum_v += v;
                        sum_ny += if p { 1.0 } else { -1.0 };
                        count += 1;
                    }
                }
            }
        }
        if count > 0 {
            let nlen = (sum_nx * sum_nx + sum_ny * sum_ny).sqrt().max(1e-9);
            walls.push(FeasibleMapWall {
                gate_index: gi as u32,
                visual_grade: gate.visual_grade,
                segments,
                label_anchor: [sum_u / count as f64, sum_v / count as f64],
                fail_normal: [sum_nx / nlen, sum_ny / nlen],
                sole_block_pct: round1((sole_block_counts[gi] as f64 / total_cells) * 100.0),
            });
        }
    }
    walls
}

#[allow(clippy::too_many_arguments)]
pub fn feasible_map_3d(
    doc: &Document,
    x_card_id: Option<&str>,
    x_symbol: Option<&str>,
    x_min: Option<f64>,
    x_max: Option<f64>,
    y_card_id: Option<&str>,
    y_symbol: Option<&str>,
    y_min: Option<f64>,
    y_max: Option<f64>,
    z_card_id: Option<&str>,
    z_symbol: Option<&str>,
    z_min: Option<f64>,
    z_max: Option<f64>,
    resolution: Option<usize>,
    case_ids: Option<&[CaseId]>,
) -> FeasibleMap3DResult {
    feasible_map_3d_with_plugins(
        doc,
        x_card_id,
        x_symbol,
        x_min,
        x_max,
        y_card_id,
        y_symbol,
        y_min,
        y_max,
        z_card_id,
        z_symbol,
        z_min,
        z_max,
        resolution,
        case_ids,
        &PluginResultStore::default(),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn feasible_map_3d_with_plugins(
    doc: &Document,
    x_card_id: Option<&str>,
    x_symbol: Option<&str>,
    x_min: Option<f64>,
    x_max: Option<f64>,
    y_card_id: Option<&str>,
    y_symbol: Option<&str>,
    y_min: Option<f64>,
    y_max: Option<f64>,
    z_card_id: Option<&str>,
    z_symbol: Option<&str>,
    z_min: Option<f64>,
    z_max: Option<f64>,
    resolution: Option<usize>,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> FeasibleMap3DResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let res = resolution.unwrap_or(9).clamp(4, 15);
    let fast = FastEvalContext::new(doc, active, plugins);
    let base = fast.eval_fast(None);
    let all_explicit = [x_card_id, x_symbol, y_card_id, y_symbol, z_card_id, z_symbol]
        .iter()
        .all(|o| o.is_some_and(|s| !s.trim().is_empty()));

    let (ranked_knobs, available_knobs) = if all_explicit {
        let knobs = collect_tunable_knobs(doc, &fast, &base);
        let drivers = knobs
            .iter()
            .map(|k| ShadowPriceDriver {
                card_id: k.card_id.clone(),
                card_name: k.card_name.clone(),
                symbol: k.symbol.clone(),
                impact_pct: 0.0,
                binding_gate: String::new(),
            })
            .collect();
        (knobs, drivers)
    } else {
        rank_knobs_by_shadow_price(doc, &fast, &base)
    };

    let resolve_knob = |cid: Option<&str>, sym: Option<&str>| -> Option<TunableKnob> {
        let c = cid.filter(|s| !s.trim().is_empty())?;
        let s = sym.filter(|s| !s.trim().is_empty())?;
        if let Some(found) = ranked_knobs.iter().find(|k| k.card_id == c && k.symbol == s) {
            return Some(found.clone());
        }
        let raw_q = base.raw_card_values.get(c).and_then(|m| m.get(s)).copied()?;
        let overlay = fast.overlay();
        let card = overlay.added_cards.iter().rev().find(|card| card.id == c).or_else(|| doc.cards.get(c));
        let q = card.map(|card| unscale_symbol_quantity(card, s, raw_q, overlay)).unwrap_or(raw_q);
        if !q.value.is_finite() {
            return None;
        }
        Some(TunableKnob {
            card_id: c.to_string(),
            card_name: card.map(|card| card.name.clone()).unwrap_or_else(|| c.to_string()),
            symbol: s.to_string(),
            base_qty: q,
            reading: quantity_reading(q),
        })
    };

    let x_knob = resolve_knob(x_card_id, x_symbol).or_else(|| ranked_knobs.first().cloned());
    let y_knob = resolve_knob(y_card_id, y_symbol).or_else(|| {
        ranked_knobs.iter().find(|k| x_knob.as_ref().is_none_or(|xk| k.card_id != xk.card_id || k.symbol != xk.symbol)).cloned()
    });
    let z_knob = resolve_knob(z_card_id, z_symbol).or_else(|| {
        ranked_knobs.iter().find(|k| {
            x_knob.as_ref().is_none_or(|xk| k.card_id != xk.card_id || k.symbol != xk.symbol)
                && y_knob.as_ref().is_none_or(|yk| k.card_id != yk.card_id || k.symbol != yk.symbol)
        }).cloned()
    });

    let mut gates: Vec<GateRef> = base.gates.iter().map(|g| GateRef {
        card_id: g.card_id.clone(),
        card_name: doc.cards.get(&g.card_id).map(|c| c.name.clone()).unwrap_or_else(|| g.card_id.clone()),
        line_index: g.line_index,
        gate_key: g.gate_key.clone(),
        raw: g.raw.clone(),
        visual_grade: g.visual_grade,
        grounding: g.grounding,
        basis_source: g.basis_source.clone(),
    }).collect();
    gates.sort_by(|a, b| a.card_id.cmp(&b.card_id).then_with(|| a.line_index.cmp(&b.line_index)));

    let (Some(xk), Some(yk), Some(zk)) = (x_knob, y_knob, z_knob) else {
        return FeasibleMap3DResult {
            x_card_id: String::new(), x_card_name: String::new(), x_symbol: String::new(), x_unit: String::new(), x_current: 0.0, x_values: Vec::new(),
            y_card_id: String::new(), y_card_name: String::new(), y_symbol: String::new(), y_unit: String::new(), y_current: 0.0, y_values: Vec::new(),
            z_card_id: String::new(), z_card_name: String::new(), z_symbol: String::new(), z_unit: String::new(), z_current: 0.0, z_values: Vec::new(),
            resolution: 0, gates, passing_gates: Vec::new(), total_gates: base.total_gates, worst_margin_pct: Vec::new(), available_knobs,
        };
    };

    let (x_lo, x_hi) = normalize_bounds(x_min, x_max, xk.base_qty);
    let (y_lo, y_hi) = normalize_bounds(y_min, y_max, yk.base_qty);
    let (z_lo, z_hi) = normalize_bounds(z_min, z_max, zk.base_qty);
    let linspace = |lo: f64, hi: f64| -> Vec<f64> {
        (0..res).map(|i| lo + (i as f64 / (res - 1) as f64) * (hi - lo)).collect()
    };
    let (x_values, y_values, z_values) = (linspace(x_lo, x_hi), linspace(y_lo, y_hi), linspace(z_lo, z_hi));

    let total_cells = res * res * res;
    let mut passing_gates = Vec::with_capacity(total_cells);
    let mut worst_margin_pct = Vec::with_capacity(total_cells);
    let dirty_mask = fast.dirty_scc_mask_for_cards([xk.card_id.as_str(), yk.card_id.as_str(), zk.card_id.as_str()]);
    let mut ov: BTreeMap<String, BTreeMap<String, Quantity>> = BTreeMap::new();

    for &zv in &z_values {
        for &yv in &y_values {
            for &xv in &x_values {
                ov.clear();
                ov.entry(xk.card_id.clone()).or_default().insert(xk.symbol.clone(), quantity_from_reading(xk.base_qty, xv));
                ov.entry(yk.card_id.clone()).or_default().insert(yk.symbol.clone(), quantity_from_reading(yk.base_qty, yv));
                ov.entry(zk.card_id.clone()).or_default().insert(zk.symbol.clone(), quantity_from_reading(zk.base_qty, zv));
                let ev = fast.eval_fast_pruned(&ov, &dirty_mask);
                passing_gates.push(ev.passing_gates);
                let mut worst_m = f64::INFINITY;
                for g in &ev.gates {
                    worst_m = worst_m.min(gate_margin_fallback(g.margin_pct, g.pass));
                }
                worst_margin_pct.push(if worst_m.is_finite() { round2(worst_m) } else { 0.0 });
            }
        }
    }

    FeasibleMap3DResult {
        x_card_id: xk.card_id, x_card_name: xk.card_name, x_symbol: xk.symbol, x_unit: reading_unit(xk.base_qty), x_current: xk.reading, x_values,
        y_card_id: yk.card_id, y_card_name: yk.card_name, y_symbol: yk.symbol, y_unit: reading_unit(yk.base_qty), y_current: yk.reading, y_values,
        z_card_id: zk.card_id, z_card_name: zk.card_name, z_symbol: zk.symbol, z_unit: reading_unit(zk.base_qty), z_current: zk.reading, z_values,
        resolution: res as u32, gates, passing_gates, total_gates: base.total_gates, worst_margin_pct, available_knobs,
    }
}

// ============================================================================
// Breakthrough 2: Multi-Variable Inverse Design (`back_solve`)
// ============================================================================

/// Collect all cards upstream of `target_card_id` (including `target_card_id` itself).
fn upstream_card_set(doc: &Document, target_card_id: &str) -> HashSet<String> {
    let mut visited = HashSet::new();
    let mut queue = VecDeque::new();
    visited.insert(target_card_id.to_string());
    queue.push_back(target_card_id.to_string());
    while let Some(cur) = queue.pop_front() {
        for link in doc.links.values() {
            if link.muted || !matches!(link.kind, LinkKind::Flow { .. }) {
                continue;
            }
            if link.to.card_id() == cur {
                let from = link.from.card_id().to_string();
                if visited.insert(from.clone()) {
                    queue.push_back(from);
                }
            }
        }
    }
    visited
}

/// Multi-variable normalized minimum-norm damped Gauss-Newton (Levenberg-Marquardt) inverse
/// solver across up to 12 non-`Sacred` continuous tunable literals.
/// Uses an active-set gate residual formulation so fixing Gate A never silently breaks Gate B.
#[allow(clippy::too_many_arguments)]
pub fn back_solve(
    doc: &Document,
    gate_card_id: Option<&str>,
    gate_line_index: Option<u32>,
    target_margin_pct: Option<f64>,
    max_delta_pct: Option<f64>,
    case_ids: Option<&[CaseId]>,
) -> BackSolveResult {
    back_solve_with_plugins(
        doc,
        gate_card_id,
        gate_line_index,
        target_margin_pct,
        max_delta_pct,
        case_ids,
        &PluginResultStore::default(),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn back_solve_with_plugins(
    doc: &Document,
    gate_card_id: Option<&str>,
    gate_line_index: Option<u32>,
    target_margin_pct: Option<f64>,
    max_delta_pct: Option<f64>,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> BackSolveResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let target_margin = target_margin_pct.unwrap_or(2.0).clamp(0.0, 100.0);
    let max_delta = max_delta_pct.unwrap_or(50.0).clamp(1.0, 500.0);
    let max_u = max_delta / 100.0;

    let fast = FastEvalContext::new(doc, active, plugins);
    let base = fast.eval_fast(None);
    let before_passing = base.passing_gates;
    let total_gates = base.total_gates;
    let worst_before = round2(worst_margin_from_fast(&base));

    let explicit_gate = gate_card_id
        .filter(|s| !s.trim().is_empty())
        .map(|cid| (cid.to_string(), gate_line_index));

    let (mut ranked_knobs, _) = rank_knobs_by_shadow_price(doc, &fast, &base);
    if let Some((ref target_cid, _)) = explicit_gate {
        let upstream = upstream_card_set(doc, target_cid);
        let mut upstream_knobs: Vec<TunableKnob> = ranked_knobs
            .iter()
            .filter(|k| upstream.contains(&k.card_id))
            .cloned()
            .collect();
        if !upstream_knobs.is_empty() {
            upstream_knobs.truncate(12);
            ranked_knobs = upstream_knobs;
        } else {
            ranked_knobs.truncate(12);
        }
    } else {
        ranked_knobs.truncate(12);
    }

    let n = ranked_knobs.len();
    if n == 0 || total_gates == 0 {
        return BackSolveResult {
            converged: before_passing == total_gates && worst_before >= target_margin - 0.1,
            iterations: 0,
            before_passing_gates: before_passing,
            after_passing_gates: before_passing,
            total_gates,
            worst_margin_before_pct: worst_before,
            worst_margin_after_pct: worst_before,
            adjustments: Vec::new(),
            overrides: BTreeMap::new(),
        };
    }

    // Normalization scale and box bounds per knob
    let mut scales = Vec::with_capacity(n);
    let mut u_lo = Vec::with_capacity(n);
    let mut u_hi = Vec::with_capacity(n);
    for k in &ranked_knobs {
        let scale = if k.base_qty.absolute {
            100.0
        } else if k.reading.abs() > 1e-30 {
            k.reading.abs()
        } else {
            1.0
        };
        let mut lo_x = k.reading - scale * max_u;
        let hi_x = k.reading + scale * max_u;
        if k.base_qty.absolute {
            if lo_x < -273.0 {
                lo_x = -273.0;
            }
        } else if k.reading > 0.0 && is_strictly_positive_dim(k.base_qty.dimension) {
            let min_pos = k.reading * 1e-4;
            if lo_x < min_pos {
                lo_x = min_pos;
            }
        }
        scales.push(scale);
        u_lo.push((lo_x - k.reading) / scale);
        u_hi.push((hi_x - k.reading) / scale);
    }

    let dirty_mask = fast.dirty_scc_mask_for_cards(ranked_knobs.iter().map(|k| k.card_id.as_str()));

    let eval_at_u = |u: &[f64]| -> FastEvalOut {
        let mut ov: BTreeMap<String, BTreeMap<String, Quantity>> = BTreeMap::new();
        for (j, k) in ranked_knobs.iter().enumerate() {
            if u[j].abs() > 1e-12 {
                let x = k.reading + u[j] * scales[j];
                ov.entry(k.card_id.clone())
                    .or_default()
                    .insert(k.symbol.clone(), quantity_from_reading(k.base_qty, x));
            }
        }
        if ov.is_empty() {
            fast.eval_fast(None)
        } else {
            fast.eval_fast_pruned(&ov, &dirty_mask)
        }
    };

    // Active-set gate keys: all failing/tight gates plus explicit target gate if below target_margin.
    let active_residuals = |ev: &FastEvalOut| -> Vec<((String, u32), f64)> {
        let mut out = Vec::new();
        for g in &ev.gates {
            let m = g.margin_pct.unwrap_or(if g.pass { 10.0 } else { -25.0 });
            let is_explicit = explicit_gate.as_ref().is_some_and(|(cid, lidx)| {
                g.card_id == *cid && lidx.is_none_or(|li| g.line_index == li)
            });
            if !g.pass || m < target_margin || (is_explicit && m < target_margin) {
                let r = (target_margin - m).max(0.0);
                if r > 1e-6 || !g.pass {
                    out.push(((g.card_id.clone(), g.line_index), r.max(if g.pass { 0.0 } else { 1.0 })));
                }
            }
        }
        out
    };

    let knob_dirs: Vec<Option<manifold_protocol::OptimizeDir>> = ranked_knobs
        .iter()
        .map(|k| {
            doc.cards
                .get(&k.card_id)
                .and_then(|c| c.model.as_ref())
                .and_then(|m| m.symbols.get(&k.symbol))
                .and_then(|s| s.optimize)
        })
        .collect();
    let reg = 1e-3_f64;
    let merit = |ev: &FastEvalOut, u: &[f64]| -> f64 {
        let res = active_residuals(ev);
        let r_sq: f64 = res.iter().map(|(_, r)| r * r).sum();
        let u_sq: f64 = u
            .iter()
            .enumerate()
            .map(|(j, &v)| {
                let w = match knob_dirs[j] {
                    Some(manifold_protocol::OptimizeDir::Maximize) => if v < 0.0 { 6.0 } else { 0.25 },
                    Some(manifold_protocol::OptimizeDir::Minimize) => if v > 0.0 { 6.0 } else { 0.25 },
                    None => 1.0,
                };
                w * v * v
            })
            .sum();
        0.5 * r_sq + 0.5 * reg * u_sq
    };

    let mut u = vec![0.0_f64; n];
    let mut lambda = 1e-2_f64;
    let mut iterations = 0u32;
    let mut cur_ev = base;

    for iter in 1..=15 {
        let act = active_residuals(&cur_ev);
        if act.is_empty() {
            break;
        }
        iterations = iter;
        let m = act.len();
        let cur_merit = merit(&cur_ev, &u);

        // Compute Jacobian J (m x n) of residuals r_i(u) = target_margin - m_i(u)
        let mut jac = vec![vec![0.0_f64; n]; m];
        let mut r_vec = vec![0.0_f64; m];
        for (i, (_, r)) in act.iter().enumerate() {
            r_vec[i] = *r;
        }

        for j in 0..n {
            let mut h = 1e-3_f64;
            let mut u_pert = u.clone();
            if u[j] + h <= u_hi[j] {
                u_pert[j] = u[j] + h;
            } else if u[j] - h >= u_lo[j] {
                h = -h;
                u_pert[j] = u[j] + h;
            } else {
                continue;
            }
            let ev_p = eval_at_u(&u_pert);
            for (i, ((gcid, gline), _)) in act.iter().enumerate() {
                let m_cur = cur_ev
                    .gates
                    .iter()
                    .find(|g| g.card_id == *gcid && g.line_index == *gline)
                    .and_then(|g| g.margin_pct)
                    .unwrap_or(-25.0);
                let m_p = ev_p
                    .gates
                    .iter()
                    .find(|g| g.card_id == *gcid && g.line_index == *gline)
                    .and_then(|g| g.margin_pct)
                    .unwrap_or(-25.0);
                let dr = (target_margin - m_p) - (target_margin - m_cur);
                let deriv = dr / h;
                if deriv.is_finite() {
                    jac[i][j] = deriv;
                }
            }
        }

        // Normal equations: (J^T J + (lambda + reg) I) du = -(J^T r + reg * u)
        let mut jt_j = vec![vec![0.0_f64; n]; n];
        let mut rhs = vec![0.0_f64; n];
        for j in 0..n {
            for k in 0..n {
                let mut sum = 0.0;
                for jac_row in &jac {
                    sum += jac_row[j] * jac_row[k];
                }
                jt_j[j][k] = sum;
            }
            jt_j[j][j] += lambda + reg;
            let mut g_sum = 0.0;
            for i in 0..m {
                g_sum += jac[i][j] * r_vec[i];
            }
            rhs[j] = -(g_sum + reg * u[j]);
        }

        let Some(du) = solve_linear_system(jt_j, rhs) else {
            lambda = (lambda * 10.0).min(1e4);
            if lambda >= 1e4 {
                break;
            }
            continue;
        };

        // Backtracking line search with box clamping
        let mut accepted = false;
        for &alpha in &[1.0_f64, 0.5, 0.25, 0.125, 0.0625] {
            let mut u_cand = Vec::with_capacity(n);
            for j in 0..n {
                u_cand.push((u[j] + alpha * du[j]).clamp(u_lo[j], u_hi[j]));
            }
            let ev_cand = eval_at_u(&u_cand);
            let cand_merit = merit(&ev_cand, &u_cand);
            if cand_merit < cur_merit - 1e-9 {
                u = u_cand;
                cur_ev = ev_cand;
                lambda = (lambda * 0.5).max(1e-4);
                accepted = true;
                break;
            }
        }
        if !accepted {
            lambda = (lambda * 4.0).min(1e4);
            if lambda >= 1e4 {
                break;
            }
        }
    }

    let after_passing = cur_ev.passing_gates;
    let worst_after = round2(worst_margin_from_fast(&cur_ev));

    let mut adjustments = Vec::new();
    let mut overrides = BTreeMap::new();
    for (j, k) in ranked_knobs.iter().enumerate() {
        if u[j].abs() <= 1e-4 {
            continue;
        }
        let new_reading = k.reading + u[j] * scales[j];
        let new_qty = quantity_from_reading(k.base_qty, new_reading);
        let before_formatted = display(k.base_qty, None);
        let after_formatted = display(new_qty, None);
        let delta_pct = if k.base_qty.absolute {
            if k.base_qty.value.abs() > 1e-30 {
                round1(((new_qty.value - k.base_qty.value) / k.base_qty.value.abs()) * 100.0)
            } else {
                0.0
            }
        } else if k.reading.abs() > 1e-30 {
            round1(((new_reading - k.reading) / k.reading.abs()) * 100.0)
        } else {
            round1(u[j] * 100.0)
        };
        overrides.insert(
            format!("{}.{}", k.card_id, k.symbol),
            format_parseable_quantity(new_qty),
        );
        adjustments.push(BackSolveAdjustment {
            card_id: k.card_id.clone(),
            card_name: k.card_name.clone(),
            symbol: k.symbol.clone(),
            before_formatted,
            after_formatted,
            delta_pct,
        });
    }
    adjustments.sort_by(|a, b| {
        b.delta_pct
            .abs()
            .partial_cmp(&a.delta_pct.abs())
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let converged = if let Some((ref target_cid, target_line)) = explicit_gate {
        let target_ok = cur_ev
            .gates
            .iter()
            .filter(|g| g.card_id == *target_cid && target_line.is_none_or(|li| g.line_index == li))
            .all(|g| g.pass && g.margin_pct.unwrap_or(0.0) >= target_margin - 0.15);
        target_ok && after_passing >= before_passing
    } else {
        after_passing == total_gates && worst_after >= target_margin - 0.15
    };

    BackSolveResult {
        converged,
        iterations,
        before_passing_gates: before_passing,
        after_passing_gates: after_passing,
        total_gates,
        worst_margin_before_pct: worst_before,
        worst_margin_after_pct: worst_after,
        adjustments,
        overrides,
    }
}

// ============================================================================
// Breakthrough 3: Deterministic Adversarial Stress Test (`adversarial_stress`)
// ============================================================================

#[derive(Debug, Clone)]
struct UncertainParam {
    card_id: String,
    card_name: String,
    symbol: String,
    low: Quantity,
    high: Quantity,
}

fn collect_uncertain_params(doc: &Document, fast: &FastEvalContext<'_>) -> Vec<UncertainParam> {
    let mut out = Vec::new();
    let overlay = fast.overlay();
    for (cid, card) in &doc.cards {
        if card.muted || overlay.muted_cards.contains(cid) {
            continue;
        }
        let Some((_, tab)) = active_tab_for_card(card, overlay) else {
            continue;
        };
        for line in &tab.lines {
            let Ok(stmt) = parse_statement(line) else {
                continue;
            };
            if stmt.relation != Relation::Assign || !has_uncertainty(&stmt.expression) {
                continue;
            }
            // Draw 1 is -1.0 (low bound), Draw 2 is +1.0 (high bound) in manifold-math!
            let low = evaluate_expr_draw(
                &stmt.expression,
                1,
                3,
                1,
                &mut |_| Err(manifold_math::MathError::Eval("non-literal".to_string())),
                &mut |_, _| Ok(None),
            );
            let high = evaluate_expr_draw(
                &stmt.expression,
                2,
                3,
                1,
                &mut |_| Err(manifold_math::MathError::Eval("non-literal".to_string())),
                &mut |_, _| Ok(None),
            );
            if let (Ok(lo), Ok(hi)) = (low, high) {
                if lo.value.is_finite()
                    && hi.value.is_finite()
                    && (hi.value - lo.value).abs() > 1e-30
                {
                    out.push(UncertainParam {
                        card_id: cid.clone(),
                        card_name: card.name.clone(),
                        symbol: stmt.name,
                        low: lo,
                        high: hi,
                    });
                }
            }
        }
    }
    out
}

/// Deterministic 4-family adversarial stress test:
/// (a) Sensitivity-directed `±` tolerance corners (+ 1 coordinate-flip polish pass)
/// (b) `N-1` single-point multiplicity drops (`active_count - 1`)
/// (c) Single-card fault/mute probes (scoring both newly failing gates AND downstream `added_errors`)
/// (d) Combined worst tolerance corner + worst `N-1` drop.
pub fn adversarial_stress(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
) -> AdversarialStressResult {
    adversarial_stress_with_plugins(doc, case_ids, &PluginResultStore::default())
}

pub fn adversarial_stress_with_plugins(
    doc: &Document,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> AdversarialStressResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let fast = FastEvalContext::new(doc, active, plugins);
    let base_full = evaluate_core(doc, active, None, plugins, 0, 1);

    let baseline_passing = base_full.snapshot.passing_gates;
    let total_gates = base_full.snapshot.total_gates;
    let baseline_errors: u32 = base_full
        .snapshot
        .cards
        .values()
        .filter(|ce| ce.status != manifold_protocol::CardStatus::Muted)
        .map(|ce| ce.errors.len() as u32)
        .sum();
    let baseline_worst = {
        round2(worst_margin_from_snapshot(&base_full.snapshot, true))
    };

    let eval_stress_overlay = |label: String,
                               kind: StressScenarioKind,
                               summary: String,
                               culprits: Vec<String>,
                               overrides: BTreeMap<String, String>,
                               active_counts: BTreeMap<String, f64>,
                               muted_cards: Vec<String>|
     -> StressScenario {
        let mut temp_doc = doc.clone();
        let probe_id = "__stress_probe__".to_string();
        temp_doc.cases.push(Case {
            id: probe_id.clone(),
            name: label.clone(),
            status: CaseStatus::Draft,
            author: None,
            kind: CaseKind::Overlay,
            overrides: overrides.clone(),
            tab_selections: BTreeMap::new(),
            muted_cards: muted_cards.clone(),
            muted_gates: BTreeMap::new(),
            active_counts: active_counts.clone(),
            added_cards: Vec::new(),
            added_links: Vec::new(),
        });
        let mut probe_cases = active.to_vec();
        probe_cases.push(probe_id);
        let ev = evaluate_core(&temp_doc, &probe_cases, None, plugins, 0, 1);

        let after_errors: u32 = ev
            .snapshot
            .cards
            .values()
            .filter(|ce| ce.status != manifold_protocol::CardStatus::Muted)
            .map(|ce| ce.errors.len() as u32)
            .sum();
        let added_errors = after_errors.saturating_sub(baseline_errors);

        let worst_after_pct = round2(worst_margin_from_snapshot(&ev.snapshot, true));

        StressScenario {
            id: String::new(),
            label,
            kind,
            summary,
            culprits,
            before_passing_gates: baseline_passing,
            after_passing_gates: ev.snapshot.passing_gates,
            total_gates: ev.snapshot.total_gates,
            added_errors,
            worst_margin_before_pct: baseline_worst,
            worst_margin_after_pct: worst_after_pct,
            overrides,
            active_counts,
            muted_cards,
        }
    };

    let mut scenarios: Vec<StressScenario> = Vec::new();
    let mut best_corner: Option<(StressScenario, BTreeMap<String, String>, Vec<String>)> = None;
    let mut best_n_minus_one: Option<(StressScenario, BTreeMap<String, f64>, Vec<String>)> = None;

    // ------------------------------------------------------------------------
    // Family (a): Sensitivity-directed ± tolerance corners (+ 1 flip polish)
    // ------------------------------------------------------------------------
    let uncertain = collect_uncertain_params(doc, &fast);
    if !uncertain.is_empty() {
        let base_fast = fast.eval_fast(None);
        let mut tight_gates: Vec<(String, u32, f64, String)> = base_fast
            .gates
            .iter()
            .map(|g| {
                let m = g.margin_pct.unwrap_or(if g.pass { 10.0 } else { -25.0 });
                let cname = doc
                    .cards
                    .get(&g.card_id)
                    .map(|c| c.name.clone())
                    .unwrap_or_else(|| g.card_id.clone());
                (g.card_id.clone(), g.line_index, m, cname)
            })
            .collect();
        tight_gates.sort_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal));
        tight_gates.truncate(3);

        let uncertain_dirty_mask =
            fast.dirty_scc_mask_for_cards(uncertain.iter().map(|u| u.card_id.as_str()));

        for (gcid, gline, _, gname) in &tight_gates {
            let gate_margin_at = |ov: &BTreeMap<String, BTreeMap<String, Quantity>>| -> f64 {
                let ev = fast.eval_fast_pruned(ov, &uncertain_dirty_mask);
                ev.gates
                    .iter()
                    .find(|g| g.card_id == *gcid && g.line_index == *gline)
                    .and_then(|g| g.margin_pct)
                    .unwrap_or(worst_margin_from_fast(&ev))
            };

            let mut chosen: Vec<(usize, bool, f64)> = Vec::new(); // (idx, use_high, swing)
            for (idx, u) in uncertain.iter().enumerate() {
                let mut ov_lo: BTreeMap<String, BTreeMap<String, Quantity>> = BTreeMap::new();
                ov_lo
                    .entry(u.card_id.clone())
                    .or_default()
                    .insert(u.symbol.clone(), u.low);
                let mut ov_hi: BTreeMap<String, BTreeMap<String, Quantity>> = BTreeMap::new();
                ov_hi
                    .entry(u.card_id.clone())
                    .or_default()
                    .insert(u.symbol.clone(), u.high);
                let m_lo = gate_margin_at(&ov_lo);
                let m_hi = gate_margin_at(&ov_hi);
                let swing = (m_lo - m_hi).abs();
                if swing > 1e-6 {
                    // Pick whichever bound pushes margin LOWER
                    chosen.push((idx, m_hi < m_lo, swing));
                }
            }

            if chosen.is_empty() {
                continue;
            }

            // Build initial corner override map
            let build_qty_ov = |dirs: &[(usize, bool, f64)]| -> BTreeMap<String, BTreeMap<String, Quantity>> {
                let mut ov: BTreeMap<String, BTreeMap<String, Quantity>> = BTreeMap::new();
                for &(idx, use_high, _) in dirs {
                    let u = &uncertain[idx];
                    let q = if use_high { u.high } else { u.low };
                    ov.entry(u.card_id.clone())
                        .or_default()
                        .insert(u.symbol.clone(), q);
                }
                ov
            };

            // 1 coordinate-flip polish pass to catch non-monotonic interactions
            let mut cur_margin = gate_margin_at(&build_qty_ov(&chosen));
            for i in 0..chosen.len() {
                chosen[i].1 = !chosen[i].1;
                let flipped_m = gate_margin_at(&build_qty_ov(&chosen));
                if flipped_m < cur_margin - 1e-6 {
                    cur_margin = flipped_m;
                } else {
                    chosen[i].1 = !chosen[i].1;
                }
            }

            chosen.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap_or(std::cmp::Ordering::Equal));
            let mut str_overrides = BTreeMap::new();
            let mut culprits = Vec::new();
            for &(idx, use_high, _) in &chosen {
                let u = &uncertain[idx];
                let q = if use_high { u.high } else { u.low };
                str_overrides.insert(
                    format!("{}.{}", u.card_id, u.symbol),
                    format_parseable_quantity(q),
                );
                if culprits.len() < 4 {
                    culprits.push(format!("{}.{}", u.card_name, u.symbol));
                }
            }

            let sc = eval_stress_overlay(
                format!("Tolerance Corner ({gname})"),
                StressScenarioKind::ToleranceCorner,
                format!(
                    "Adversarial ± bounds on {} parameter(s) targeting {gname}",
                    str_overrides.len()
                ),
                culprits.clone(),
                str_overrides.clone(),
                BTreeMap::new(),
                Vec::new(),
            );
            let is_worse = best_corner.as_ref().is_none_or(|(prev, _, _)| {
                sc.after_passing_gates < prev.after_passing_gates
                    || (sc.after_passing_gates == prev.after_passing_gates
                        && sc.worst_margin_after_pct < prev.worst_margin_after_pct)
            });
            if is_worse {
                best_corner = Some((sc.clone(), str_overrides, culprits));
            }
            scenarios.push(sc);
        }
    }

    // ------------------------------------------------------------------------
    // Family (b): N-1 single-point multiplicity drops (active_count - 1),
    // prioritized by downstream fan-out + gate count and capped at 24.
    // ------------------------------------------------------------------------
    let overlay = fast.overlay();
    let card_impact_score = |cid: &str| -> usize {
        let fanout = fast.downstream_card_count(cid);
        let gate_cnt = base_full
            .snapshot
            .cards
            .get(cid)
            .map(|ce| ce.gates.len())
            .unwrap_or(0);
        fanout + gate_cnt
    };

    let mut n1_candidates: Vec<(&String, &Card, f64, usize)> = doc
        .cards
        .iter()
        .filter_map(|(cid, card)| {
            if card.muted || overlay.muted_cards.contains(cid) {
                return None;
            }
            let eff_count = overlay
                .active_counts
                .get(cid)
                .copied()
                .or(card.active_count)
                .unwrap_or(card.count);
            if eff_count >= 2.0 {
                Some((cid, card, eff_count, card_impact_score(cid)))
            } else {
                None
            }
        })
        .collect();
    n1_candidates.sort_by(|a, b| b.3.cmp(&a.3).then_with(|| a.0.cmp(b.0)));
    n1_candidates.truncate(24);

    for (cid, card, eff_count, _) in n1_candidates {
        let dropped = (eff_count - 1.0).max(1.0);
        let mut ac = BTreeMap::new();
        ac.insert(cid.clone(), dropped);
        let culprits = vec![card.name.clone()];
        let sc = eval_stress_overlay(
            format!(
                "{} N-1 ({}×/{}×)",
                card.name, dropped as u32, card.count as u32
            ),
            StressScenarioKind::NMinusOne,
            format!(
                "Drop 1 active unit of {} ({} -> {})",
                card.name, eff_count as u32, dropped as u32
            ),
            culprits.clone(),
            BTreeMap::new(),
            ac.clone(),
            Vec::new(),
        );
        let is_worse = best_n_minus_one.as_ref().is_none_or(|(prev, _, _)| {
            sc.after_passing_gates < prev.after_passing_gates
                || (sc.after_passing_gates == prev.after_passing_gates
                    && sc.worst_margin_after_pct < prev.worst_margin_after_pct)
        });
        if is_worse {
            best_n_minus_one = Some((sc.clone(), ac, culprits));
        }
        scenarios.push(sc);
    }

    // ------------------------------------------------------------------------
    // Family (c): Single-card fault / mute probes (gates + downstream errors!),
    // prioritized by downstream fan-out + gate count and capped at 24.
    // ------------------------------------------------------------------------
    let mut fault_candidates: Vec<(&String, &Card, usize)> = doc
        .cards
        .iter()
        .filter_map(|(cid, card)| {
            if card.muted || overlay.muted_cards.contains(cid) || card.model.is_none() {
                return None;
            }
            Some((cid, card, card_impact_score(cid)))
        })
        .collect();
    fault_candidates.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.0.cmp(b.0)));
    fault_candidates.truncate(24);

    for (cid, card, _) in fault_candidates {
        let sc = eval_stress_overlay(
            format!("Fault: {} offline", card.name),
            StressScenarioKind::SingleCardFault,
            format!("Mute {} to probe single-point-of-failure impact", card.name),
            vec![card.name.clone()],
            BTreeMap::new(),
            BTreeMap::new(),
            vec![cid.clone()],
        );
        let base_fails = total_gates.saturating_sub(baseline_passing);
        let after_fails = sc.total_gates.saturating_sub(sc.after_passing_gates);
        let causes_impact = after_fails > base_fails
            || sc.added_errors > 0
            || sc.worst_margin_after_pct < baseline_worst - 0.1;
        if causes_impact {
            scenarios.push(sc);
        }
    }

    // ------------------------------------------------------------------------
    // Family (d): Combined worst tolerance corner + worst N-1 drop
    // ------------------------------------------------------------------------
    if let (Some((_, corner_ov, corner_culprits)), Some((_, n1_ac, n1_culprits))) =
        (best_corner, best_n_minus_one)
    {
        let mut combined_culprits = n1_culprits;
        for c in corner_culprits {
            if !combined_culprits.contains(&c) {
                combined_culprits.push(c);
            }
        }
        combined_culprits.truncate(5);
        scenarios.push(eval_stress_overlay(
            "Combined: Worst Tolerance + N-1".to_string(),
            StressScenarioKind::CombinedExtreme,
            "Simultaneous worst ± tolerance corner and worst N-1 unit outage".to_string(),
            combined_culprits,
            corner_ov,
            n1_ac,
            Vec::new(),
        ));
    }

    // Deduplicate by exact overlay signature
    type StressKey = (BTreeMap<String, String>, Vec<(String, i64)>, Vec<String>);
    let mut seen: BTreeSet<StressKey> = BTreeSet::new();
    scenarios.retain(|s| {
        let ac_key: Vec<(String, i64)> = s
            .active_counts
            .iter()
            .map(|(k, v)| (k.clone(), (*v * 1000.0).round() as i64))
            .collect();
        seen.insert((s.overrides.clone(), ac_key, s.muted_cards.clone()))
    });

    // Sort by severity descending:
    // 1. Newly failing gates + added downstream errors
    // 2. Added errors
    // 3. Passing gates lost vs baseline
    // 4. Worst margin collapse (lower / more negative is worse)
    let base_failing = total_gates.saturating_sub(baseline_passing);
    scenarios.sort_by(|a, b| {
        let a_new_fail = a
            .total_gates
            .saturating_sub(a.after_passing_gates)
            .saturating_sub(base_failing);
        let b_new_fail = b
            .total_gates
            .saturating_sub(b.after_passing_gates)
            .saturating_sub(base_failing);
        let a_sev = a_new_fail + a.added_errors;
        let b_sev = b_new_fail + b.added_errors;
        b_sev
            .cmp(&a_sev)
            .then_with(|| b.added_errors.cmp(&a.added_errors))
            .then_with(|| {
                baseline_passing
                    .saturating_sub(b.after_passing_gates)
                    .cmp(&baseline_passing.saturating_sub(a.after_passing_gates))
            })
            .then_with(|| {
                a.worst_margin_after_pct
                    .partial_cmp(&b.worst_margin_after_pct)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    });

    scenarios.truncate(10);
    for (idx, sc) in scenarios.iter_mut().enumerate() {
        sc.id = format!("stress-{}", idx + 1);
    }

    AdversarialStressResult {
        baseline_passing_gates: baseline_passing,
        total_gates,
        baseline_worst_margin_pct: baseline_worst,
        scenarios,
    }
}

// ============================================================================
// Breakthrough 4: Bench Telemetry Calibration (`calibrate`)
// ============================================================================

/// Parse a bench measurement or operating override string (e.g. `"75 °C"`, `"1.25 K/W"`, `"0.42"`)
/// via `Quantity::from_unit`, with expression fallback.
fn parse_measured_quantity(raw: &str) -> Option<Quantity> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let bytes = s.as_bytes();
    let mut i = 0;
    if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
        i += 1;
    }
    let mut saw_digit = false;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        saw_digit = true;
        i += 1;
    }
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            saw_digit = true;
            i += 1;
        }
    }
    if saw_digit && i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
        let exp_start = i;
        i += 1;
        if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
            i += 1;
        }
        let mut exp_digits = false;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            exp_digits = true;
            i += 1;
        }
        if !exp_digits {
            i = exp_start;
        }
    }
    if saw_digit {
        if let Ok(val) = s[..i].parse::<f64>() {
            let unit = s[i..].trim();
            let unit_str = if unit.is_empty() { "1" } else { unit };
            if let Ok(q) = Quantity::from_unit(val, unit_str) {
                return Some(q);
            }
        }
    }
    let line = vec![("0".to_string(), format!("__cal_m = {s}"))];
    manifold_math::solve_lines(&line, &BTreeMap::new())
        .values
        .get("__cal_m")
        .copied()
}

/// Damped Levenberg-Marquardt parameter calibration fitting up to 12 non-`Sacred` tunable knobs
/// against up to 64 bench telemetry measurements (with optional per-measurement operating overrides).
/// Returns read-only `overrides` in `Case.overrides` format + before/after residuals & fit metrics.
pub fn calibrate(
    doc: &Document,
    targets: &[CalibrateTarget],
    knobs: Option<&[(CardId, String)]>,
    max_delta_pct: Option<f64>,
    case_ids: Option<&[CaseId]>,
) -> CalibrateResult {
    calibrate_with_plugins(
        doc,
        targets,
        knobs,
        max_delta_pct,
        case_ids,
        &PluginResultStore::default(),
    )
}

pub fn calibrate_with_plugins(
    doc: &Document,
    targets: &[CalibrateTarget],
    knobs: Option<&[(CardId, String)]>,
    max_delta_pct: Option<f64>,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> CalibrateResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let max_delta = max_delta_pct.unwrap_or(100.0).clamp(1.0, 1000.0);
    let max_u = max_delta / 100.0;

    let fast = FastEvalContext::new(doc, active, plugins);
    let base = fast.eval_fast(None);
    let overlay = fast.overlay();

    struct ResolvedTarget {
        card_id: String,
        card_name: String,
        symbol: String,
        measured_qty: Quantity,
        measured_reading: f64,
        before_qty: Quantity,
        before_reading: f64,
        denom: f64,
        op_ov: BTreeMap<CardId, BTreeMap<String, Quantity>>,
    }

    let mut resolved_targets: Vec<ResolvedTarget> = Vec::new();
    let mut op_override_keys: HashSet<(String, String)> = HashSet::new();

    for t in targets.iter().take(64) {
        let Some(measured_qty) = parse_measured_quantity(&t.measured) else {
            continue;
        };
        if !measured_qty.value.is_finite() {
            continue;
        }
        let mut op_ov: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
        for (k, expr) in &t.operating_overrides {
            let Some(q) = parse_measured_quantity(expr) else {
                continue;
            };
            if let Some((cid, sym)) = k.split_once('.') {
                op_override_keys.insert((cid.to_string(), sym.to_string()));
                op_ov
                    .entry(cid.to_string())
                    .or_default()
                    .insert(sym.to_string(), q);
            } else {
                op_override_keys.insert((t.card_id.clone(), k.clone()));
                op_ov
                    .entry(t.card_id.clone())
                    .or_default()
                    .insert(k.clone(), q);
            }
        }
        let ev_op = if op_ov.is_empty() {
            None
        } else {
            Some(fast.eval_fast(Some(&op_ov)))
        };
        let ev_ref = ev_op.as_ref().unwrap_or(&base);
        let Some(&before_qty) = ev_ref
            .raw_card_values
            .get(&t.card_id)
            .and_then(|m| m.get(&t.symbol))
        else {
            continue;
        };
        if !before_qty.dimension.same(measured_qty.dimension)
            || before_qty.absolute != measured_qty.absolute
            || !before_qty.value.is_finite()
        {
            continue;
        }
        let measured_reading = quantity_reading(measured_qty);
        let before_reading = quantity_reading(before_qty);
        let denom = if measured_reading.abs() > 1e-30 {
            measured_reading.abs()
        } else if before_reading.abs() > 1e-30 {
            before_reading.abs()
        } else {
            1.0
        };
        let card_name = doc
            .cards
            .get(&t.card_id)
            .map(|c| c.name.clone())
            .unwrap_or_else(|| t.card_id.clone());
        resolved_targets.push(ResolvedTarget {
            card_id: t.card_id.clone(),
            card_name,
            symbol: t.symbol.clone(),
            measured_qty,
            measured_reading,
            before_qty,
            before_reading,
            denom,
            op_ov,
        });
    }

    // Select up to 12 non-Sacred tunable knobs
    let mut selected_knobs: Vec<TunableKnob> = Vec::new();
    let mut seen_knobs: HashSet<(String, String)> = HashSet::new();

    if let Some(explicit) = knobs.filter(|k| !k.is_empty()) {
        for (cid, sym) in explicit {
            if selected_knobs.len() >= 12 {
                break;
            }
            if !seen_knobs.insert((cid.clone(), sym.clone())) {
                continue;
            }
            let card = overlay
                .added_cards
                .iter()
                .rev()
                .find(|c| c.id == *cid)
                .or_else(|| doc.cards.get(cid));
            let Some(card) = card else {
                continue;
            };
            if card.muted || overlay.muted_cards.contains(cid) {
                continue;
            }
            let is_sacred = card
                .model
                .as_ref()
                .and_then(|m| m.symbols.get(sym))
                .is_some_and(|s| s.lock == SymbolLock::Sacred);
            if is_sacred {
                continue;
            }
            let Some(&raw_q) = base.raw_card_values.get(cid).and_then(|m| m.get(sym)) else {
                continue;
            };
            let q = unscale_symbol_quantity(card, sym, raw_q, overlay);
            if !q.value.is_finite() {
                continue;
            }
            selected_knobs.push(TunableKnob {
                card_id: cid.clone(),
                card_name: card.name.clone(),
                symbol: sym.clone(),
                base_qty: q,
                reading: quantity_reading(q),
            });
        }
    } else if !resolved_targets.is_empty() {
        let target_cards: Vec<&str> = resolved_targets
            .iter()
            .map(|t| t.card_id.as_str())
            .collect();
        let upstream = fast.upstream_cards_for_cards(target_cards);
        let all_knobs = collect_tunable_knobs(doc, &fast, &base);
        let target_syms: HashSet<(&str, &str)> = resolved_targets
            .iter()
            .map(|t| (t.card_id.as_str(), t.symbol.as_str()))
            .collect();
        let mut candidates: Vec<TunableKnob> = all_knobs
            .into_iter()
            .filter(|k| {
                upstream.contains(&k.card_id)
                    && !op_override_keys.contains(&(k.card_id.clone(), k.symbol.clone()))
                    && !target_syms.contains(&(k.card_id.as_str(), k.symbol.as_str()))
            })
            .collect();

        // Rank candidate knobs by sensitivity to target outputs
        let mut scored: Vec<(usize, f64)> = Vec::with_capacity(candidates.len());
        for (idx, k) in candidates.iter().enumerate() {
            let scale = if k.base_qty.absolute {
                100.0
            } else if k.reading.abs() > 1e-30 {
                k.reading.abs()
            } else {
                1.0
            };
            let h = scale * 0.01;
            let mut sens = 0.0_f64;
            for rt in &resolved_targets {
                let mut ov = rt.op_ov.clone();
                ov.entry(k.card_id.clone())
                    .or_default()
                    .insert(k.symbol.clone(), quantity_from_reading(k.base_qty, k.reading + h));
                let ev_p = fast.eval_fast(Some(&ov));
                if let Some(&qp) = ev_p
                    .raw_card_values
                    .get(&rt.card_id)
                    .and_then(|m| m.get(&rt.symbol))
                {
                    let dp = (quantity_reading(qp) - rt.before_reading) / rt.denom;
                    if dp.is_finite() {
                        sens += dp.abs();
                    }
                }
            }
            scored.push((idx, sens));
        }
        scored.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| candidates[a.0].card_id.cmp(&candidates[b.0].card_id))
                .then_with(|| candidates[a.0].symbol.cmp(&candidates[b.0].symbol))
        });
        for (idx, sens) in scored.into_iter().take(12) {
            if sens > 1e-12 || selected_knobs.is_empty() {
                selected_knobs.push(candidates[idx].clone());
            }
        }
        candidates.clear();
    }

    let m = resolved_targets.len();
    let n = selected_knobs.len();

    let compute_rmse_pct = |preds: &[f64]| -> f64 {
        if m == 0 {
            return 0.0;
        }
        let sum_sq: f64 = resolved_targets
            .iter()
            .zip(preds.iter())
            .map(|(rt, &p)| {
                let err_pct = ((p - rt.measured_reading) / rt.denom) * 100.0;
                err_pct * err_pct
            })
            .sum();
        (sum_sq / m as f64).sqrt()
    };

    let compute_r_squared = |preds: &[f64]| -> f64 {
        if m == 0 {
            return 0.0;
        }
        let mean_y = resolved_targets
            .iter()
            .map(|rt| rt.measured_reading)
            .sum::<f64>()
            / m as f64;
        let ss_res: f64 = resolved_targets
            .iter()
            .zip(preds.iter())
            .map(|(rt, &p)| (p - rt.measured_reading).powi(2))
            .sum();
        let ss_tot: f64 = resolved_targets
            .iter()
            .map(|rt| (rt.measured_reading - mean_y).powi(2))
            .sum();
        let max_y_abs = resolved_targets
            .iter()
            .map(|rt| rt.measured_reading.abs().max(rt.before_reading.abs()))
            .fold(0.0_f64, f64::max);
        let scale_sq = (max_y_abs * max_y_abs).max(1e-300);
        if ss_tot > 1e-24 * scale_sq {
            let r2 = 1.0 - ss_res / ss_tot;
            if r2.is_finite() {
                (r2 * 10_000.0).round() / 10_000.0
            } else {
                0.0
            }
        } else if ss_res <= 1e-18 * scale_sq {
            1.0
        } else {
            0.0
        }
    };

    let before_preds: Vec<f64> = resolved_targets.iter().map(|rt| rt.before_reading).collect();
    let rmse_before = compute_rmse_pct(&before_preds);

    if m == 0 || n == 0 {
        let residuals = resolved_targets
            .iter()
            .map(|rt| {
                let err = round2(((rt.before_reading - rt.measured_reading) / rt.denom) * 100.0);
                CalibrateResidual {
                    card_id: rt.card_id.clone(),
                    card_name: rt.card_name.clone(),
                    symbol: rt.symbol.clone(),
                    measured_formatted: display(rt.measured_qty, None),
                    before_formatted: display(rt.before_qty, None),
                    after_formatted: display(rt.before_qty, None),
                    error_before_pct: err,
                    error_after_pct: err,
                }
            })
            .collect();
        return CalibrateResult {
            converged: false,
            iterations: 0,
            rmse_before_pct: round2(rmse_before),
            rmse_after_pct: round2(rmse_before),
            r_squared: compute_r_squared(&before_preds),
            residuals,
            adjustments: Vec::new(),
            overrides: BTreeMap::new(),
        };
    }

    // Normalization scales and box bounds per knob
    let mut scales = Vec::with_capacity(n);
    let mut u_lo = Vec::with_capacity(n);
    let mut u_hi = Vec::with_capacity(n);
    for k in &selected_knobs {
        let scale = if k.base_qty.absolute {
            100.0
        } else if k.reading.abs() > 1e-30 {
            k.reading.abs()
        } else {
            1.0
        };
        let mut lo_x = k.reading - scale * max_u;
        let hi_x = k.reading + scale * max_u;
        if k.base_qty.absolute {
            if lo_x < -273.0 {
                lo_x = -273.0;
            }
        } else if k.reading > 0.0 && is_strictly_positive_dim(k.base_qty.dimension) {
            let min_pos = k.reading * 1e-4;
            if lo_x < min_pos {
                lo_x = min_pos;
            }
        }
        scales.push(scale);
        u_lo.push((lo_x - k.reading) / scale);
        u_hi.push((hi_x - k.reading) / scale);
    }

    let knob_dirty_mask =
        fast.dirty_scc_mask_for_cards(selected_knobs.iter().map(|k| k.card_id.as_str()));

    let eval_targets_at_u = |u: &[f64]| -> (Vec<Quantity>, Vec<f64>) {
        let mut knob_ov: BTreeMap<CardId, BTreeMap<String, Quantity>> = BTreeMap::new();
        for (j, k) in selected_knobs.iter().enumerate() {
            if u[j].abs() > 1e-12 {
                let x = k.reading + u[j] * scales[j];
                knob_ov
                    .entry(k.card_id.clone())
                    .or_default()
                    .insert(k.symbol.clone(), quantity_from_reading(k.base_qty, x));
            }
        }

        // Reuse a single pruned eval for all targets that have no operating overrides
        let no_op_eval = if resolved_targets.iter().any(|rt| rt.op_ov.is_empty()) {
            Some(if knob_ov.is_empty() {
                fast.eval_fast(None)
            } else {
                fast.eval_fast_pruned(&knob_ov, &knob_dirty_mask)
            })
        } else {
            None
        };

        let mut qtys = Vec::with_capacity(m);
        let mut res = Vec::with_capacity(m);
        for rt in &resolved_targets {
            let pred_q = if rt.op_ov.is_empty() {
                no_op_eval
                    .as_ref()
                    .and_then(|ev| ev.raw_card_values.get(&rt.card_id))
                    .and_then(|mp| mp.get(&rt.symbol))
                    .copied()
                    .or_else(|| {
                        base.raw_card_values
                            .get(&rt.card_id)
                            .and_then(|mp| mp.get(&rt.symbol))
                            .copied()
                    })
                    .unwrap_or(rt.before_qty)
            } else {
                let mut combined = knob_ov.clone();
                for (cid, sym_map) in &rt.op_ov {
                    let entry = combined.entry(cid.clone()).or_default();
                    for (sym, &q) in sym_map {
                        entry.insert(sym.clone(), q);
                    }
                }
                let ev = fast.eval_fast(Some(&combined));
                ev.raw_card_values
                    .get(&rt.card_id)
                    .and_then(|mp| mp.get(&rt.symbol))
                    .copied()
                    .unwrap_or(rt.before_qty)
            };
            let pred_r = quantity_reading(pred_q);
            qtys.push(pred_q);
            res.push((pred_r - rt.measured_reading) / rt.denom);
        }
        (qtys, res)
    };

    let reg = 1e-6_f64;
    let merit_of = |r: &[f64], u: &[f64]| -> f64 {
        let r_sq: f64 = r.iter().map(|v| v * v).sum();
        let u_sq: f64 = u.iter().map(|v| v * v).sum();
        0.5 * r_sq + 0.5 * reg * u_sq
    };

    let mut u = vec![0.0_f64; n];
    let (mut cur_qtys, mut cur_r) = eval_targets_at_u(&u);
    let mut lambda = 1e-3_f64;
    let mut iterations = 0u32;

    for iter in 1..=25 {
        let cur_rmse = (cur_r.iter().map(|v| (v * 100.0).powi(2)).sum::<f64>() / m as f64).sqrt();
        if cur_rmse < 1e-4 {
            break;
        }
        iterations = iter;
        let cur_merit = merit_of(&cur_r, &u);

        let mut jac = vec![vec![0.0_f64; n]; m];
        for j in 0..n {
            let mut h = 1e-4_f64;
            let mut u_pert = u.clone();
            if u[j] + h <= u_hi[j] {
                u_pert[j] = u[j] + h;
            } else if u[j] - h >= u_lo[j] {
                h = -h;
                u_pert[j] = u[j] + h;
            } else {
                continue;
            }
            let (_, r_p) = eval_targets_at_u(&u_pert);
            for i in 0..m {
                let deriv = (r_p[i] - cur_r[i]) / h;
                if deriv.is_finite() {
                    jac[i][j] = deriv;
                }
            }
        }

        let mut jt_j = vec![vec![0.0_f64; n]; n];
        let mut rhs = vec![0.0_f64; n];
        for j in 0..n {
            for k in 0..n {
                let mut sum = 0.0;
                for jac_row in &jac {
                    sum += jac_row[j] * jac_row[k];
                }
                jt_j[j][k] = sum;
            }
            jt_j[j][j] += lambda + reg;
            let mut g_sum = 0.0;
            for i in 0..m {
                g_sum += jac[i][j] * cur_r[i];
            }
            rhs[j] = -(g_sum + reg * u[j]);
        }

        let Some(du) = solve_linear_system(jt_j, rhs) else {
            lambda = (lambda * 10.0).min(1e5);
            if lambda >= 1e5 {
                break;
            }
            continue;
        };

        let du_max = du.iter().map(|v| v.abs()).fold(0.0_f64, f64::max);
        if du_max < 1e-7 {
            break;
        }

        let mut accepted = false;
        for &alpha in &[1.0_f64, 0.5, 0.25, 0.125, 0.0625] {
            let mut u_cand = Vec::with_capacity(n);
            for j in 0..n {
                u_cand.push((u[j] + alpha * du[j]).clamp(u_lo[j], u_hi[j]));
            }
            let (cand_qtys, cand_r) = eval_targets_at_u(&u_cand);
            if merit_of(&cand_r, &u_cand) < cur_merit - 1e-12 {
                u = u_cand;
                cur_qtys = cand_qtys;
                cur_r = cand_r;
                lambda = (lambda * 0.4).max(1e-6);
                accepted = true;
                break;
            }
        }
        if !accepted {
            lambda = (lambda * 5.0).min(1e5);
            if lambda >= 1e5 {
                break;
            }
        }
    }

    let after_preds: Vec<f64> = cur_qtys.iter().map(|&q| quantity_reading(q)).collect();
    let rmse_after = compute_rmse_pct(&after_preds);
    let r_squared = compute_r_squared(&after_preds);

    let residuals: Vec<CalibrateResidual> = resolved_targets
        .iter()
        .zip(cur_qtys.iter())
        .map(|(rt, &after_q)| {
            let after_r = quantity_reading(after_q);
            CalibrateResidual {
                card_id: rt.card_id.clone(),
                card_name: rt.card_name.clone(),
                symbol: rt.symbol.clone(),
                measured_formatted: display(rt.measured_qty, None),
                before_formatted: display(rt.before_qty, None),
                after_formatted: display(after_q, None),
                error_before_pct: round2(((rt.before_reading - rt.measured_reading) / rt.denom) * 100.0),
                error_after_pct: round2(((after_r - rt.measured_reading) / rt.denom) * 100.0),
            }
        })
        .collect();

    let mut adjustments = Vec::new();
    let mut overrides = BTreeMap::new();
    for (j, k) in selected_knobs.iter().enumerate() {
        if u[j].abs() <= 1e-5 {
            continue;
        }
        let new_reading = k.reading + u[j] * scales[j];
        let new_qty = quantity_from_reading(k.base_qty, new_reading);
        let before_formatted = display(k.base_qty, None);
        let after_formatted = display(new_qty, None);
        let delta_pct = if k.base_qty.absolute {
            if k.base_qty.value.abs() > 1e-30 {
                round1(((new_qty.value - k.base_qty.value) / k.base_qty.value.abs()) * 100.0)
            } else {
                0.0
            }
        } else if k.reading.abs() > 1e-30 {
            round1(((new_reading - k.reading) / k.reading.abs()) * 100.0)
        } else {
            round1(u[j] * 100.0)
        };
        overrides.insert(
            format!("{}.{}", k.card_id, k.symbol),
            format_parseable_quantity(new_qty),
        );
        adjustments.push(BackSolveAdjustment {
            card_id: k.card_id.clone(),
            card_name: k.card_name.clone(),
            symbol: k.symbol.clone(),
            before_formatted,
            after_formatted,
            delta_pct,
        });
    }
    adjustments.sort_by(|a, b| {
        b.delta_pct
            .abs()
            .partial_cmp(&a.delta_pct.abs())
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let converged = rmse_after.is_finite()
        && (rmse_after < rmse_before - 1e-4 || rmse_after < 0.5);

    CalibrateResult {
        converged,
        iterations,
        rmse_before_pct: round2(rmse_before),
        rmse_after_pct: round2(rmse_after),
        r_squared,
        residuals,
        adjustments,
        overrides,
    }
}

// ============================================================================
// Uncertainty Variance-Contribution ("Tornado") Breakdown (`variance_tornado`)
// ============================================================================

/// Compute first-order RSS variance-contribution ("Tornado") breakdown across every
/// upstream `±` uncertain literal for a target inequality gate.
/// Auto-picks the tightest/failing gate if `gate_card_id` is omitted.
pub fn variance_tornado(
    doc: &Document,
    gate_card_id: Option<&str>,
    gate_line_index: Option<u32>,
    case_ids: Option<&[CaseId]>,
) -> TornadoResult {
    variance_tornado_with_plugins(
        doc,
        gate_card_id,
        gate_line_index,
        case_ids,
        &PluginResultStore::default(),
    )
}

pub fn variance_tornado_with_plugins(
    doc: &Document,
    gate_card_id: Option<&str>,
    gate_line_index: Option<u32>,
    case_ids: Option<&[CaseId]>,
    plugins: &PluginResultStore,
) -> TornadoResult {
    let active = case_ids.unwrap_or(&doc.active_cases);
    let fast = FastEvalContext::new(doc, active, plugins);
    let base = fast.eval_fast(None);

    let requested_cid = gate_card_id.map(str::trim).filter(|s| !s.is_empty());

    // Select target gate: explicit (card_id, optional line_index) or auto-pick tightest/failing gate
    let target_gate = if let Some(cid) = requested_cid {
        base.gates
            .iter()
            .filter(|g| g.card_id == cid && gate_line_index.is_none_or(|li| g.line_index == li))
            .min_by(|a, b| {
                let ma = a.margin_pct.unwrap_or(if a.pass { 10.0 } else { -25.0 });
                let mb = b.margin_pct.unwrap_or(if b.pass { 10.0 } else { -25.0 });
                ma.partial_cmp(&mb)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.line_index.cmp(&b.line_index))
            })
            .cloned()
    } else {
        base.gates
            .iter()
            .min_by(|a, b| {
                let ma = a.margin_pct.unwrap_or(if a.pass { 10.0 } else { -25.0 });
                let mb = b.margin_pct.unwrap_or(if b.pass { 10.0 } else { -25.0 });
                ma.partial_cmp(&mb)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| a.card_id.cmp(&b.card_id))
                    .then_with(|| a.line_index.cmp(&b.line_index))
            })
            .cloned()
    };

    let Some(gate) = target_gate else {
        return TornadoResult {
            gate_card_id: String::new(),
            gate_card_name: String::new(),
            gate_line_index: 0,
            gate_raw: String::new(),
            baseline_margin_pct: 0.0,
            drivers: Vec::new(),
        };
    };

    let gate_card_name = doc
        .cards
        .get(&gate.card_id)
        .map(|c| c.name.clone())
        .unwrap_or_else(|| gate.card_id.clone());
    let baseline_margin = gate
        .margin_pct
        .unwrap_or(if gate.pass { 10.0 } else { -25.0 });

    let upstream_cone = fast.upstream_cards_for_cards([gate.card_id.as_str()]);
    let uncertain_params = collect_uncertain_params(doc, &fast);

    let mut raw_drivers: Vec<(UncertainParam, f64, f64, f64)> = Vec::new();
    for param in uncertain_params {
        if !upstream_cone.contains(&param.card_id) {
            continue;
        }
        let dirty_mask = fast.dirty_scc_mask_for_cards([param.card_id.as_str()]);

        let eval_margin = |q: Quantity| -> f64 {
            let mut ov = BTreeMap::new();
            let mut card_ov = BTreeMap::new();
            card_ov.insert(param.symbol.clone(), q);
            ov.insert(param.card_id.clone(), card_ov);
            let ev = fast.eval_fast_pruned(&ov, &dirty_mask);
            ev.gates
                .iter()
                .find(|g| g.card_id == gate.card_id && g.line_index == gate.line_index)
                .map(|g| g.margin_pct.unwrap_or(if g.pass { 10.0 } else { -25.0 }))
                .unwrap_or(baseline_margin)
        };

        let low_m = eval_margin(param.low);
        let high_m = eval_margin(param.high);
        let swing = (high_m - low_m).abs();
        if swing.is_finite() && swing > 1e-12 {
            raw_drivers.push((param, low_m, high_m, swing));
        }
    }

    let sum_sq: f64 = raw_drivers.iter().map(|(_, _, _, s)| s * s).sum();
    let mut drivers: Vec<VarianceDriver> = raw_drivers
        .into_iter()
        .map(|(param, low_m, high_m, swing)| {
            let share = if sum_sq > 1e-30 {
                100.0 * (swing * swing) / sum_sq
            } else {
                0.0
            };
            VarianceDriver {
                card_id: param.card_id,
                card_name: param.card_name,
                symbol: param.symbol,
                variance_share_pct: round2(share),
                low_margin_pct: round2(low_m),
                high_margin_pct: round2(high_m),
                swing_pct: round2(swing),
            }
        })
        .collect();

    drivers.sort_by(|a, b| {
        b.variance_share_pct
            .partial_cmp(&a.variance_share_pct)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| {
                b.swing_pct
                    .partial_cmp(&a.swing_pct)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.card_id.cmp(&b.card_id))
            .then_with(|| a.symbol.cmp(&b.symbol))
    });

    TornadoResult {
        gate_card_id: gate.card_id,
        gate_card_name,
        gate_line_index: gate.line_index,
        gate_raw: gate.raw,
        baseline_margin_pct: round2(baseline_margin),
        drivers,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_graph::GraphEngine;
    use manifold_protocol::{
        default_planes, Card, ModelLayer, Rect, RollupKind, SymbolMeta, Tab, TabFidelity,
    };

    #[test]
    fn pareto_explore_works_on_arbitrary_non_aerospace_domain() {
        // Pure robotics/actuator graph: zero "mass", "power", or "thermal" symbols anywhere!
        let eng = GraphEngine::new("robotics-arm");
        let mut doc = eng.document().clone();
        let mut symbols = BTreeMap::new();
        symbols.insert(
            "cost".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "actuator".to_string(),
            Card {
                id: "actuator".to_string(),
                name: "Harmonic Actuator".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 280.0,
                    height: 180.0,
                },
                planes: default_planes(),
                tags: vec!["drivetrain".to_string()],
                muted: false,
                count: 2.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "gear_ratio = 80".to_string(),
                            "motor_torque = 0.45 N*m".to_string(),
                            "out_torque = motor_torque * gear_ratio".to_string(),
                            "cost = 120 + gear_ratio * 2".to_string(),
                            "out_torque >= 42 N*m".to_string(),
                        ],
                        note: None,
                    }],
                    symbols,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let res = pareto_explore(&doc, None, None);
        // Must auto-discover "cost" via RollupKind::Sum (not "mass")
        assert_eq!(res.objective_symbol, "cost");
        assert!(res.available_objectives.contains(&"cost".to_string()));
        // Baseline fails out_torque >= 42 N*m (36 N*m < 42 N*m)
        assert_eq!(res.baseline.passing_gates, 0);
        assert_eq!(res.baseline.total_gates, 1);
        // Family D continuous knob scaling (e.g. gear_ratio * 1.30 -> 104 -> 46.8 N*m >= 42 N*m)
        // must find at least one passing frontier candidate!
        assert!(
            res.frontier.iter().any(|c| c.passing_gates == 1),
            "expected continuous knob exploration to find a passing candidate, got {:?}",
            res.frontier
        );
    }

    #[test]
    fn pareto_explore_yields_rich_frontier_on_multi_knob_workspace() {
        let eng = GraphEngine::new("multi-knob-actuator");
        let mut doc = eng.document().clone();
        let mut symbols = BTreeMap::new();
        symbols.insert(
            "cost".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "drive".to_string(),
            Card {
                id: "drive".to_string(),
                name: "Drive Stage".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 280.0,
                    height: 180.0,
                },
                planes: default_planes(),
                tags: vec!["drivetrain".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "gear_ratio = 80".to_string(),
                            "motor_torque = 0.5 N*m".to_string(),
                            "out_torque = motor_torque * gear_ratio".to_string(),
                            "cost = 100 + gear_ratio * 2 + motor_torque / (1 N*m) * 400".to_string(),
                            "out_torque >= 42 N*m".to_string(),
                        ],
                        note: None,
                    }],
                    symbols,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let res = pareto_explore(&doc, None, None);
        assert!(
            res.frontier.len() >= 6 && res.frontier.len() <= 15,
            "expected rich 6..=15 point Pareto frontier, got {} points: {:?}",
            res.frontier.len(),
            res.frontier
        );
    }

    #[test]
    fn feasible_map_2d_auto_selects_knobs_respects_sacred_and_handles_celsius() {
        let eng = GraphEngine::new("thermal-2d");
        let mut doc = eng.document().clone();
        let mut symbols = BTreeMap::new();
        symbols.insert(
            "Q_load".to_string(),
            SymbolMeta {
                lock: SymbolLock::Sacred,
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "sink".to_string(),
            Card {
                id: "sink".to_string(),
                name: "Heatsink".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 280.0,
                    height: 180.0,
                },
                planes: default_planes(),
                tags: vec!["thermal".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "Q_load = 100 W".to_string(),
                            "T_amb = 25 °C".to_string(),
                            "R_th = 0.8 K/W".to_string(),
                            "T_j = T_amb + Q_load * R_th".to_string(),
                            "T_j <= 100 °C".to_string(),
                            "R_th >= 0.45 K/W".to_string(),
                        ],
                        note: None,
                    }],
                    symbols,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        // Omit X/Y so auto-selection picks T_amb and R_th (skipping Sacred Q_load!)
        let map = feasible_map_2d(&doc, None, None, None, None, None, None, None, None, Some(11), None);
        assert_eq!(map.resolution, 11);
        assert_eq!(map.passing_gates.len(), 121);
        assert_eq!(map.worst_margin_pct.len(), 121);
        assert_eq!(map.binding_gate_index.len(), 121);
        assert_eq!(map.gates.len(), 2);
        assert_eq!(map.total_gates, 2);
        // Sacred Q_load must never be in available_knobs or selected axes
        assert!(!map.available_knobs.iter().any(|k| k.symbol == "Q_load"));
        assert_ne!(map.x_symbol, "Q_load");
        assert_ne!(map.y_symbol, "Q_load");
        assert_ne!(map.x_symbol, map.y_symbol);
        // Must contain both feasible (2/2) and infeasible (<2) cells
        assert!(map.passing_gates.contains(&2));
        assert!(map.passing_gates.iter().any(|&p| p < 2));
        // Celsius axis bounds must be centered around 25 °C ([-15, 65]), not Kelvin!
        let c_vals = if map.x_symbol == "T_amb" {
            &map.x_values
        } else {
            &map.y_values
        };
        assert!((c_vals[0] - (-15.0)).abs() < 1e-6, "got {:?}", c_vals);
        assert!((c_vals[10] - 65.0).abs() < 1e-6, "got {:?}", c_vals);
        // Resolution clamping
        let clamped = feasible_map_2d(&doc, None, None, None, None, None, None, None, None, Some(2), None);
        assert_eq!(clamped.resolution, 5);
    }

    #[test]
    fn back_solve_fixes_failing_gate_without_breaking_competing_gate() {
        let eng = GraphEngine::new("coupled-backsolve");
        let mut doc = eng.document().clone();
        let mut symbols = BTreeMap::new();
        symbols.insert(
            "load".to_string(),
            SymbolMeta {
                lock: SymbolLock::Sacred,
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "beam".to_string(),
            Card {
                id: "beam".to_string(),
                name: "Support Beam".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 280.0,
                    height: 180.0,
                },
                planes: default_planes(),
                tags: vec!["struct".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "load = 1000 N".to_string(),
                            "width = 0.04 m".to_string(),
                            "height = 0.04 m".to_string(),
                            "stress = load / (width * height)".to_string(),
                            "area = width * height".to_string(),
                            "stress <= 500000 Pa".to_string(), // Fails at baseline (625 kPa > 500 kPa)
                            "area <= 0.0025 m^2".to_string(),  // Competing upper bound (baseline 0.0016 m^2 passes)
                        ],
                        note: None,
                    }],
                    symbols,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let res = back_solve(&doc, None, None, Some(2.0), Some(50.0), None);
        assert_eq!(res.before_passing_gates, 1);
        assert_eq!(res.total_gates, 2);
        assert!(res.converged, "expected back_solve to converge: {res:?}");
        assert_eq!(res.after_passing_gates, 2);
        assert!(res.worst_margin_after_pct >= 1.8, "got {}", res.worst_margin_after_pct);
        // Must NOT touch Sacred symbol "load"
        assert!(!res.overrides.contains_key("beam.load"));
        assert!(!res.overrides.is_empty());

        // Applying returned overrides as a Case overlay must pass all 2 gates in full evaluate_core!
        let mut verify_doc = doc.clone();
        verify_doc.cases.push(Case {
            id: "bs".to_string(),
            name: "BackSolve".to_string(),
            status: CaseStatus::Draft,
            author: None,
            kind: CaseKind::Overlay,
            overrides: res.overrides.clone(),
            tab_selections: BTreeMap::new(),
            muted_cards: Vec::new(),
            muted_gates: BTreeMap::new(),
            active_counts: BTreeMap::new(),
            added_cards: Vec::new(),
            added_links: Vec::new(),
        });
        let snap = crate::evaluate_document(&verify_doc, Some(&["bs".to_string()]));
        assert_eq!(snap.passing_gates, 2);
    }

    #[test]
    fn adversarial_stress_probes_all_four_families_and_catches_spof_errors() {
        use manifold_protocol::{Link, LinkAnchor, MultiplicityScale};

        let eng = GraphEngine::new("stress-rig");
        let mut doc = eng.document().clone();

        let mut gen_syms = BTreeMap::new();
        gen_syms.insert(
            "P_gen".to_string(),
            SymbolMeta {
                scale_by: MultiplicityScale::ActiveCount,
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "gen".to_string(),
            Card {
                id: "gen".to_string(),
                name: "Generator Bank".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 260.0,
                    height: 160.0,
                },
                planes: default_planes(),
                tags: vec!["source".to_string()],
                muted: false,
                count: 2.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["P_gen = 6 ± 1 kW".to_string()],
                        note: None,
                    }],
                    symbols: gen_syms,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        doc.cards.insert(
            "bus".to_string(),
            Card {
                id: "bus".to_string(),
                name: "Main Bus".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 320.0,
                    y: 0.0,
                    width: 260.0,
                    height: 160.0,
                },
                planes: default_planes(),
                tags: vec!["dist".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "P_load = 9.5 ± 1.0 kW".to_string(),
                            "P_margin = P_in - P_load".to_string(),
                            "P_in >= P_load".to_string(),
                        ],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        doc.links.insert(
            "l1".to_string(),
            Link {
                id: "l1".to_string(),
                from: LinkAnchor::Symbol {
                    card_id: "gen".to_string(),
                    symbol: "P_gen".to_string(),
                },
                to: LinkAnchor::Symbol {
                    card_id: "bus".to_string(),
                    symbol: "P_in".to_string(),
                },
                kind: LinkKind::Flow { label: None },
                muted: false,
                waypoints: vec![],
            },
        );

        let res = adversarial_stress(&doc, None);
        // Baseline: 2 * 6 = 12 kW >= 9.5 kW -> 1/1 passing
        assert_eq!(res.baseline_passing_gates, 1);
        assert_eq!(res.total_gates, 1);
        assert!(!res.scenarios.is_empty());
        assert!(res.scenarios.len() <= 10);

        // Must discover all 4 families: ToleranceCorner, NMinusOne, SingleCardFault, CombinedExtreme
        assert!(
            res.scenarios.iter().any(|s| s.kind == StressScenarioKind::ToleranceCorner),
            "missing ToleranceCorner: {:?}",
            res.scenarios
        );
        assert!(
            res.scenarios.iter().any(|s| s.kind == StressScenarioKind::NMinusOne),
            "missing NMinusOne: {:?}",
            res.scenarios
        );
        assert!(
            res.scenarios.iter().any(|s| s.kind == StressScenarioKind::SingleCardFault && s.added_errors > 0),
            "missing SingleCardFault with added_errors > 0: {:?}",
            res.scenarios
        );
        assert!(
            res.scenarios.iter().any(|s| s.kind == StressScenarioKind::CombinedExtreme),
            "missing CombinedExtreme: {:?}",
            res.scenarios
        );
        // CombinedExtreme (N-1 + worst tolerance: 5 kW vs 10.5 kW) must fail the gate
        let comb = res
            .scenarios
            .iter()
            .find(|s| s.kind == StressScenarioKind::CombinedExtreme)
            .unwrap();
        assert_eq!(comb.after_passing_gates, 0);
        assert!(comb.worst_margin_after_pct < 0.0);
    }

    #[test]
    fn scale_by_multiplicity_knobs_are_not_double_scaled_in_feasible_map_2d_and_back_solve() {
        use manifold_protocol::{Link, LinkAnchor};

        let eng = GraphEngine::new("multiplicity-scale");
        let mut doc = eng.document().clone();

        let mut gen_syms = BTreeMap::new();
        gen_syms.insert(
            "P_unit".to_string(),
            SymbolMeta {
                scale_by: MultiplicityScale::ActiveCount,
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "gen".to_string(),
            Card {
                id: "gen".to_string(),
                name: "Reactor Array".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 260.0,
                    height: 160.0,
                },
                planes: default_planes(),
                tags: vec!["source".to_string()],
                muted: false,
                count: 4.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["P_unit = 10 kW".to_string()],
                        note: None,
                    }],
                    symbols: gen_syms,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        doc.cards.insert(
            "load".to_string(),
            Card {
                id: "load".to_string(),
                name: "Primary Load".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 320.0,
                    y: 0.0,
                    width: 260.0,
                    height: 160.0,
                },
                planes: default_planes(),
                tags: vec!["load".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["P_req = 42 kW".to_string(), "P_in >= P_req".to_string()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        doc.links.insert(
            "l1".to_string(),
            Link {
                id: "l1".to_string(),
                from: LinkAnchor::Symbol {
                    card_id: "gen".to_string(),
                    symbol: "P_unit".to_string(),
                },
                to: LinkAnchor::Symbol {
                    card_id: "load".to_string(),
                    symbol: "P_in".to_string(),
                },
                kind: LinkKind::Flow { label: None },
                muted: false,
                waypoints: vec![],
            },
        );

        // 1. Nominal 4x case: 4 * 10 kW = 40 kW vs 42 kW -> margin = (40 - 42) / 42 = -4.76%
        let map = feasible_map_2d(
            &doc,
            Some("gen"),
            Some("P_unit"),
            None,
            None,
            Some("load"),
            Some("P_req"),
            None,
            None,
            Some(11),
            None,
        );
        assert!(
            (map.x_current - 10_000.0).abs() < 1e-6,
            "expected per-unit baseline 10 kW (10000 W), got {}",
            map.x_current
        );
        // Center cell (5, 5) corresponds to exact nominal (10 kW, 42 kW)
        let center_idx = 5 * 11 + 5;
        let expected_nominal_margin = round2(((40_000.0 - 42_000.0) / 42_000.0) * 100.0);
        assert!(
            (map.worst_margin_pct[center_idx] - expected_nominal_margin).abs() < 0.05,
            "expected nominal margin {expected_nominal_margin}%, got {}",
            map.worst_margin_pct[center_idx]
        );

        // 2. Active Case overriding active_counts (3x instead of 4x): 3 * 10 kW = 30 kW vs 42 kW -> -28.57%
        let mut n1_counts = BTreeMap::new();
        n1_counts.insert("gen".to_string(), 3.0);
        doc.cases.push(Case {
            id: "n_minus_1".to_string(),
            name: "N-1".to_string(),
            status: CaseStatus::Draft,
            author: None,
            kind: CaseKind::Overlay,
            overrides: BTreeMap::new(),
            tab_selections: BTreeMap::new(),
            muted_cards: Vec::new(),
            muted_gates: BTreeMap::new(),
            active_counts: n1_counts,
            added_cards: Vec::new(),
            added_links: Vec::new(),
        });
        let map_n1 = feasible_map_2d(
            &doc,
            Some("gen"),
            Some("P_unit"),
            None,
            None,
            Some("load"),
            Some("P_req"),
            None,
            None,
            Some(11),
            Some(&["n_minus_1".to_string()]),
        );
        assert!(
            (map_n1.x_current - 10_000.0).abs() < 1e-6,
            "expected per-unit baseline 10 kW under N-1 case, got {}",
            map_n1.x_current
        );
        let expected_n1_margin = round2(((30_000.0 - 42_000.0) / 42_000.0) * 100.0);
        assert!(
            (map_n1.worst_margin_pct[center_idx] - expected_n1_margin).abs() < 0.05,
            "expected N-1 nominal margin {expected_n1_margin}%, got {}",
            map_n1.worst_margin_pct[center_idx]
        );

        // 3. back_solve on nominal 4x must report per-unit 10 kW baseline and match full evaluate_document
        let bs = back_solve(&doc, None, None, Some(2.0), Some(50.0), None);
        assert!(bs.converged, "expected back_solve to converge: {bs:?}");
        let gen_adj = bs
            .adjustments
            .iter()
            .find(|a| a.card_id == "gen" && a.symbol == "P_unit")
            .expect("expected adjustment on gen.P_unit");
        assert_eq!(
            gen_adj.before_formatted, "10 kW",
            "expected per-unit before_formatted '10 kW', got {}",
            gen_adj.before_formatted
        );

        let mut verify_doc = doc.clone();
        verify_doc.cases.push(Case {
            id: "bs_apply".to_string(),
            name: "BackSolve Apply".to_string(),
            status: CaseStatus::Draft,
            author: None,
            kind: CaseKind::Overlay,
            overrides: bs.overrides.clone(),
            tab_selections: BTreeMap::new(),
            muted_cards: Vec::new(),
            muted_gates: BTreeMap::new(),
            active_counts: BTreeMap::new(),
            added_cards: Vec::new(),
            added_links: Vec::new(),
        });
        let snap = crate::evaluate_document(&verify_doc, Some(&["bs_apply".to_string()]));
        assert_eq!(snap.passing_gates, 1);
        let actual_margin = snap.cards["load"].gates[0].margin_pct.unwrap();
        assert!(
            (actual_margin - bs.worst_margin_after_pct).abs() < 0.2,
            "applied margin {actual_margin}% diverged from back_solve predicted {}%",
            bs.worst_margin_after_pct
        );
    }

    #[test]
    fn feasible_map_2d_returns_empty_grid_with_fewer_than_two_distinct_knobs() {
        let eng = GraphEngine::new("single-knob");
        let mut doc = eng.document().clone();
        let mut symbols = BTreeMap::new();
        symbols.insert(
            "fixed".to_string(),
            SymbolMeta {
                lock: SymbolLock::Sacred,
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "solo".to_string(),
            Card {
                id: "solo".to_string(),
                name: "Solo Card".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 260.0,
                    height: 160.0,
                },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "fixed = 10 W".to_string(),
                            "gain = 2".to_string(),
                            "out = fixed * gain".to_string(),
                            "out >= 15 W".to_string(),
                        ],
                        note: None,
                    }],
                    symbols,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let map = feasible_map_2d(&doc, None, None, None, None, None, None, None, None, Some(11), None);
        assert_eq!(map.resolution, 0);
        assert!(map.x_values.is_empty());
        assert!(map.y_values.is_empty());
        assert!(map.worst_margin_pct.is_empty());
        assert!(map.passing_gates.is_empty());
        assert!(map.binding_gate_index.is_empty());
    }

    #[test]
    fn back_solve_and_feasible_map_2d_handle_sub_nanofarad_si_knobs() {
        // 100 pF = 1e-10 F RC low-pass filter: previously panicked in back_solve due to 1e-9 floor
        // and blew up bounds in feasible_map_2d due to 1e-6 floor!
        let eng = GraphEngine::new("rf-rc-filter");
        let mut doc = eng.document().clone();
        doc.cards.insert(
            "rc".to_string(),
            Card {
                id: "rc".to_string(),
                name: "RC Low-Pass Filter".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 260.0,
                    height: 160.0,
                },
                planes: default_planes(),
                tags: vec!["rf".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "R = 1000 ohm".to_string(),
                            "C = 100 pF".to_string(),
                            "f_c = 1 / (2 * pi * R * C)".to_string(),
                            "f_c >= 2 MHz".to_string(), // Baseline ~1.59 MHz < 2 MHz -> fails
                        ],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let map = feasible_map_2d(
            &doc,
            Some("rc"),
            Some("C"),
            None,
            None,
            Some("rc"),
            Some("R"),
            None,
            None,
            Some(9),
            None,
        );
        assert_eq!(map.resolution, 9);
        assert!((map.x_current - 1e-10).abs() < 1e-18);
        assert!((map.x_values[0] - 0.5e-10).abs() < 1e-18, "got {:?}", map.x_values);
        assert!((map.x_values[8] - 1.5e-10).abs() < 1e-18, "got {:?}", map.x_values);
        assert!(map.passing_gates.contains(&1));
        assert!(map.passing_gates.contains(&0));

        let bs = back_solve(&doc, None, None, Some(2.0), Some(50.0), None);
        assert!(bs.converged, "expected back_solve to converge on 100 pF knob: {bs:?}");
        assert_eq!(bs.after_passing_gates, 1);
        assert!(bs.worst_margin_after_pct >= 1.8);
    }

    #[test]
    fn back_solve_converges_on_zero_bound_gate() {
        // Zero-bound gate `P_margin >= 0 W` must produce smooth non-zero gradients so back_solve converges!
        let eng = GraphEngine::new("zero-bound-gate");
        let mut doc = eng.document().clone();
        let mut symbols = BTreeMap::new();
        symbols.insert(
            "P_load".to_string(),
            SymbolMeta {
                lock: SymbolLock::Sacred,
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "pwr".to_string(),
            Card {
                id: "pwr".to_string(),
                name: "Power Balance".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 260.0,
                    height: 160.0,
                },
                planes: default_planes(),
                tags: vec!["power".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "P_gen = 80 W".to_string(),
                            "P_load = 100 W".to_string(),
                            "P_margin = P_gen - P_load".to_string(),
                            "P_margin >= 0 W".to_string(), // Zero-bound gate, fails at -20 W
                        ],
                        note: None,
                    }],
                    symbols,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let bs = back_solve(&doc, None, None, Some(2.0), Some(50.0), None);
        assert_eq!(bs.before_passing_gates, 0);
        assert!(bs.converged, "expected back_solve to converge on P_margin >= 0 W: {bs:?}");
        assert_eq!(bs.after_passing_gates, 1);
        assert!(bs.overrides.contains_key("pwr.P_gen"));
        assert!(!bs.overrides.contains_key("pwr.P_load"));
    }

    #[test]
    fn calibrate_fits_thermal_resistance_to_synthetic_bench_thermocouple_data() {
        let eng = GraphEngine::new("bench-cal");
        let mut doc = eng.document().clone();
        let mut symbols = BTreeMap::new();
        symbols.insert(
            "T_amb".to_string(),
            SymbolMeta {
                lock: SymbolLock::Sacred,
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "sink".to_string(),
            Card {
                id: "sink".to_string(),
                name: "Coldplate".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect {
                    x: 0.0,
                    y: 0.0,
                    width: 260.0,
                    height: 160.0,
                },
                planes: default_planes(),
                tags: vec!["thermal".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "T_amb = 25 °C".to_string(),
                            "Q = 50 W".to_string(),
                            "R_th = 0.5 K/W".to_string(),
                            "T_j = T_amb + Q * R_th".to_string(),
                        ],
                        note: None,
                    }],
                    symbols,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        // Synthetic bench thermocouple telemetry generated with true R_th = 0.85 K/W:
        // Q = 40 W -> 59 °C, Q = 80 W -> 93 °C, Q = 120 W -> 127 °C
        // Plus one bad-unit target ("100 kg") that must be rejected by SI dimension check!
        let targets = vec![
            CalibrateTarget {
                card_id: "sink".into(),
                symbol: "T_j".into(),
                measured: "59 °C".into(),
                operating_overrides: BTreeMap::from([("sink.Q".into(), "40 W".into())]),
            },
            CalibrateTarget {
                card_id: "sink".into(),
                symbol: "T_j".into(),
                measured: "93 °C".into(),
                operating_overrides: BTreeMap::from([("sink.Q".into(), "80 W".into())]),
            },
            CalibrateTarget {
                card_id: "sink".into(),
                symbol: "T_j".into(),
                measured: "127 °C".into(),
                operating_overrides: BTreeMap::from([("sink.Q".into(), "120 W".into())]),
            },
            CalibrateTarget {
                card_id: "sink".into(),
                symbol: "T_j".into(),
                measured: "100 kg".into(), // dimension mismatch -> skipped
                operating_overrides: BTreeMap::new(),
            },
        ];

        let res = calibrate(&doc, &targets, None, Some(100.0), None);
        assert!(res.converged, "expected calibration convergence: {res:?}");
        assert_eq!(res.residuals.len(), 3, "mismatched-unit target should be skipped");
        assert!(res.rmse_before_pct > 20.0, "got rmse_before={}", res.rmse_before_pct);
        assert!(res.rmse_after_pct < 0.05, "got rmse_after={}", res.rmse_after_pct);
        assert!(res.r_squared > 0.9999, "got r_squared={}", res.r_squared);
        // Sacred T_amb must never be modified
        assert!(!res.overrides.contains_key("sink.T_amb"));
        assert!(res.overrides.contains_key("sink.R_th"));

        // Verify fitted R_th ≈ 0.85 K/W
        let fitted_r = parse_measured_quantity(&res.overrides["sink.R_th"]).unwrap();
        assert!(
            (fitted_r.value - 0.85).abs() < 1e-3,
            "expected fitted R_th ≈ 0.85 K/W, got {}",
            fitted_r.value
        );
    }

    #[test]
    fn variance_tornado_ranks_dominant_uncertain_driver_and_sums_to_100() {
        let eng = GraphEngine::new("tornado-test");
        let mut doc = eng.document().clone();
        doc.cards.insert(
            "src_a".to_string(),
            Card {
                id: "src_a".to_string(),
                name: "Primary Source".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 0.0, width: 240.0, height: 140.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        // Dominant ±20 W uncertainty
                        lines: vec!["q_a = 100 +- 20 W".to_string()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        doc.cards.insert(
            "src_b".to_string(),
            Card {
                id: "src_b".to_string(),
                name: "Secondary Source".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 180.0, width: 240.0, height: 140.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        // Smaller ±5 W uncertainty -> variance ratio = 20^2 : 5^2 = 16 : 1 (94.12% vs 5.88%)
                        lines: vec!["q_b = 50 +- 5 W".to_string()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        doc.cards.insert(
            "unrelated".to_string(),
            Card {
                id: "unrelated".to_string(),
                name: "Unrelated Branch".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 360.0, width: 240.0, height: 140.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["q_u = 200 +- 50 W".to_string()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        doc.cards.insert(
            "gate".to_string(),
            Card {
                id: "gate".to_string(),
                name: "Budget Gate".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 320.0, y: 80.0, width: 240.0, height: 140.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["q_sum <= 180 W".to_string()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        doc.links.insert(
            "l1".to_string(),
            manifold_protocol::Link {
                id: "l1".to_string(),
                from: manifold_protocol::LinkAnchor::Symbol {
                    card_id: "src_a".to_string(),
                    symbol: "q_a".to_string(),
                },
                to: manifold_protocol::LinkAnchor::Symbol {
                    card_id: "gate".to_string(),
                    symbol: "q_sum".to_string(),
                },
                kind: LinkKind::Flow { label: None },
                muted: false,
                waypoints: vec![],
            },
        );
        doc.links.insert(
            "l2".to_string(),
            manifold_protocol::Link {
                id: "l2".to_string(),
                from: manifold_protocol::LinkAnchor::Symbol {
                    card_id: "src_b".to_string(),
                    symbol: "q_b".to_string(),
                },
                to: manifold_protocol::LinkAnchor::Symbol {
                    card_id: "gate".to_string(),
                    symbol: "q_sum".to_string(),
                },
                kind: LinkKind::Flow { label: None },
                muted: false,
                waypoints: vec![],
            },
        );

        let res = variance_tornado(&doc, None, None, None);
        assert_eq!(res.gate_card_id, "gate");
        assert_eq!(res.drivers.len(), 2, "unrelated uncertain card must be excluded: {res:?}");
        assert_eq!(res.drivers[0].card_id, "src_a");
        assert_eq!(res.drivers[0].symbol, "q_a");
        assert_eq!(res.drivers[1].card_id, "src_b");
        assert!(
            (res.drivers[0].variance_share_pct - 94.12).abs() < 0.1,
            "expected ~94.12% share, got {}",
            res.drivers[0].variance_share_pct
        );
        let total_share: f64 = res.drivers.iter().map(|d| d.variance_share_pct).sum();
        assert!(
            (total_share - 100.0).abs() < 0.1,
            "variance_share_pct should sum to 100%, got {total_share}"
        );
    }

    #[test]
    fn pareto_explore_configured_maximizes_objective_with_lhs_and_polish() {
        let eng = GraphEngine::new("pareto-max");
        let mut doc = eng.document().clone();
        let mut syms = BTreeMap::new();
        syms.insert(
            "throughput".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "stage".to_string(),
            Card {
                id: "stage".to_string(),
                name: "Pump Stage".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 0.0, width: 260.0, height: 180.0 },
                planes: default_planes(),
                tags: vec!["fluid".to_string()],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "rpm = 1000".to_string(),
                            "diam = 0.2 m".to_string(),
                            "eff = 0.8".to_string(),
                            "throughput = rpm * diam * eff".to_string(),
                            "stress = rpm * diam".to_string(),
                            "stress <= 260 m".to_string(),
                        ],
                        note: None,
                    }],
                    symbols: syms,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let plugins = PluginResultStore::default();
        let res = pareto_explore_configured(&doc, None, Some("throughput"), true, &plugins);
        assert_eq!(res.objective_symbol, "throughput");
        assert!(
            res.evaluated_count >= 25,
            "expected >= 25 candidates including 24 LHS samples, got {}",
            res.evaluated_count
        );
        assert!(!res.frontier.is_empty());
        // Frontier is sorted descending when maximize = true, with Peak Output first
        assert_eq!(res.frontier[0].archetype.as_deref(), Some("Peak Output"));
        assert!(
            res.frontier[0].objective_value > res.baseline.objective_value,
            "expected maximized frontier[0] ({}) > baseline ({})",
            res.frontier[0].objective_value,
            res.baseline.objective_value
        );
        for w in res.frontier.windows(2) {
            assert!(
                w[0].objective_value >= w[1].objective_value - 1e-6,
                "maximize frontier must be sorted descending: {} vs {}",
                w[0].objective_value,
                w[1].objective_value
            );
        }
    }

    #[test]
    fn microscale_pareto_no_collapse_celsius_zero_efficiency_clamp_and_dim_guard() {
        let eng = GraphEngine::new("micro-pareto");
        let mut doc = eng.document().clone();
        let mut syms = BTreeMap::new();
        syms.insert(
            "P_loss".to_string(),
            SymbolMeta {
                rollup: Some(RollupKind::Sum),
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "stage".to_string(),
            Card {
                id: "stage".to_string(),
                name: "Micro Sensor Stage".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 0.0, width: 260.0, height: 180.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "R_on = 15 mOhm".to_string(),
                            "I_bias = 0.02 A".to_string(),
                            "eff = 0.85".to_string(),
                            "T_amb = 25 °C".to_string(),
                            "offset = 0".to_string(),
                            "P_loss = I_bias^2 * R_on / eff".to_string(), // ~7.06 µW (< 1e-5 W!)
                            "V_sig = I_bias * R_on * eff + (T_amb - 25 °C) * 1e-6 V/K + offset * 1e-5 V".to_string(),
                            "V_sig >= 2.5e-4 V".to_string(),
                        ],
                        note: None,
                    }],
                    symbols: syms,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        // Add a second card with same symbol name `P_loss` in incompatible units (m, not W!)
        // to verify dimensional guard never sums W + m!
        doc.cards.insert(
            "other".to_string(),
            Card {
                id: "other".to_string(),
                name: "Length Card".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 300.0, y: 0.0, width: 220.0, height: 120.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["P_loss = 50 m".to_string()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let res = pareto_explore(&doc, None, Some("P_loss"));
        // Baseline must be ~7.06e-6 W (NOT rounded to 0.00 and NOT summed with 50 m!)
        assert!(
            res.baseline.objective_value > 1e-6 && res.baseline.objective_value < 1e-4,
            "microscale objective collapsed or summed incompatible dims: {}",
            res.baseline.objective_value
        );
        assert!(
            res.frontier.len() >= 3,
            "microscale Pareto collapsed to {} point(s): {:?}",
            res.frontier.len(),
            res.frontier
        );
        // Every generated override must be pure ASCII and parse cleanly with zero case_errors,
        // and dimensionless `eff` (originally 0.85) must stay clamped in [0, 1]!
        for cand in &res.frontier {
            for (k, expr) in &cand.overrides {
                assert!(expr.is_ascii(), "non-ASCII override {k}={expr}");
                if k == "stage.eff" {
                    let v: f64 = expr.parse().expect("numeric eff override");
                    assert!(
                        (0.0..=1.0).contains(&v),
                        "efficiency knob escaped [0, 1]: {v}"
                    );
                }
            }
            let mut verify = doc.clone();
            verify.cases.push(Case {
                id: "probe".into(),
                name: "Probe".into(),
                status: CaseStatus::Draft,
                author: None,
                kind: CaseKind::Overlay,
                overrides: cand.overrides.clone(),
                tab_selections: cand.tab_selections.clone(),
                muted_cards: cand.muted_cards.clone(),
                muted_gates: BTreeMap::new(),
                active_counts: cand.active_counts.clone(),
                added_cards: vec![],
                added_links: vec![],
            });
            let snap = crate::evaluate_active(&verify, Some(&["probe".into()]), &PluginResultStore::default());
            assert!(
                snap.case_errors.is_empty(),
                "generated Pareto override failed to parse: {:?} -> {:?}",
                cand.overrides,
                snap.case_errors
            );
        }
    }

    #[test]
    fn sweep_log_scale_multiplicity_unscaling_in_sensitivity_and_microscale_solve_for() {
        use manifold_protocol::{Link, LinkAnchor};

        let eng = GraphEngine::new("sweep-sens-solve");
        let mut doc = eng.document().clone();
        let mut syms = BTreeMap::new();
        syms.insert(
            "P_unit".to_string(),
            SymbolMeta {
                scale_by: MultiplicityScale::ActiveCount,
                ..SymbolMeta::default()
            },
        );
        doc.cards.insert(
            "gen".to_string(),
            Card {
                id: "gen".to_string(),
                name: "Gen".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 0.0, width: 220.0, height: 120.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 4.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["P_unit = 10 kW".to_string()],
                        note: None,
                    }],
                    symbols: syms,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        doc.cards.insert(
            "bus".to_string(),
            Card {
                id: "bus".to_string(),
                name: "Bus".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 280.0, y: 0.0, width: 220.0, height: 120.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["P_tot = P_in".to_string()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        doc.links.insert(
            "l1".to_string(),
            Link {
                id: "l1".to_string(),
                from: LinkAnchor::Symbol { card_id: "gen".into(), symbol: "P_unit".into() },
                to: LinkAnchor::Symbol { card_id: "bus".into(), symbol: "P_in".into() },
                kind: LinkKind::Flow { label: None },
                muted: false,
                waypoints: vec![],
            },
        );

        // 1. sensitivity() unscales 4x card: d(P_tot)/d(P_unit) == 4.0 and elasticity == 1.0 (NOT 16x!)
        let sens = sensitivity(&doc, "bus", "P_tot", None);
        assert_eq!(sens.len(), 1);
        assert!(
            (sens[0].derivative - 4.0).abs() < 1e-6,
            "expected derivative 4.0, got {}",
            sens[0].derivative
        );
        assert!(
            (sens[0].elasticity - 1.0).abs() < 1e-6,
            "expected elasticity 1.0, got {}",
            sens[0].elasticity
        );

        // 2. sweep_with_scale(..., log_scale = true) generates geometric steps [1, 10, 100, 1000]
        let sw = sweep_with_scale(&doc, "gen", "P_unit", 1.0, 1000.0, 4, None, true);
        assert_eq!(sw.x_values.len(), 4);
        assert!((sw.x_values[0] - 1.0).abs() < 1e-9);
        assert!((sw.x_values[1] - 10.0).abs() < 1e-9);
        assert!((sw.x_values[2] - 100.0).abs() < 1e-9);
        assert!((sw.x_values[3] - 1000.0).abs() < 1e-9);

        // 3. solve_for() on microscale (1e-9) gate converges cleanly with scale-relative tol
        doc.cards.insert(
            "tiny".to_string(),
            Card {
                id: "tiny".to_string(),
                name: "Tiny".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 200.0, width: 220.0, height: 120.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "c = 1e-10 F".to_string(),
                            "v = 10 V".to_string(),
                            "q = c * v".to_string(),
                            "q <= 2.5e-9 A*s".to_string(),
                        ],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        let gs = solve_for(&doc, "tiny", 3, "tiny", "c", 1e-10, 5e-10, None);
        assert!(gs.converged, "microscale solve_for failed: {gs:?}");
        assert!(
            ((gs.input_value - 2.5e-10) / 2.5e-10).abs() < 1e-5,
            "expected 2.5e-10 F, got {:e}",
            gs.input_value
        );
    }

    #[test]
    fn back_solve_signed_zero_crossing_kelvin_delta_pct_and_femto_calibrate() {
        // 1. Signed current crossing zero + absolute temperature Kelvin delta_pct
        let eng = GraphEngine::new("signed-backsolve");
        let mut doc = eng.document().clone();
        doc.cards.insert(
            "ctrl".to_string(),
            Card {
                id: "ctrl".to_string(),
                name: "Bias Controller".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 0.0, width: 240.0, height: 140.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "I_bias = 2 A".to_string(),
                            "I_out = I_bias + 5 A".to_string(),
                            "I_out <= 2 A".to_string(), // requires I_bias <= -3 A (must cross zero!)
                        ],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        let bs = back_solve(&doc, None, None, Some(2.0), Some(400.0), None);
        assert!(bs.converged, "signed current failed to cross zero: {bs:?}");
        let fitted_i = parse_measured_quantity(&bs.overrides["ctrl.I_bias"]).unwrap();
        assert!(
            fitted_i.value < -2.9,
            "expected negative I_bias < -2.9 A, got {}",
            fitted_i.value
        );

        // Absolute temperature delta_pct must be Kelvin-relative percentage, not raw °C!
        let eng_t = GraphEngine::new("abs-temp-delta");
        let mut doc_t = eng_t.document().clone();
        doc_t.cards.insert(
            "oven".to_string(),
            Card {
                id: "oven".to_string(),
                name: "Chamber".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 0.0, width: 240.0, height: 140.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["T_set = 0 °C".to_string(), "T_set >= 27.315 °C".to_string()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        let bs_t = back_solve(&doc_t, None, None, Some(0.0), Some(50.0), None);
        assert!(bs_t.converged, "temp back_solve failed: {bs_t:?}");
        let ov_t = &bs_t.overrides["oven.T_set"];
        assert!(ov_t.is_ascii() && ov_t.contains("degC"), "expected ASCII degC override, got {ov_t}");
        let adj_t = &bs_t.adjustments[0];
        // ~+27.315 K / 273.15 K ≈ +10.0% (NOT raw 27.3!)
        assert!(
            adj_t.delta_pct > 9.0 && adj_t.delta_pct < 12.0,
            "expected Kelvin-relative ~10% delta_pct, got {}",
            adj_t.delta_pct
        );

        // 2. Femtofarad calibration (`< 1e-12` targets): denom and R^2 must not collapse!
        let eng_f = GraphEngine::new("femto-cal");
        let mut doc_f = eng_f.document().clone();
        doc_f.cards.insert(
            "mems".to_string(),
            Card {
                id: "mems".to_string(),
                name: "MEMS Cap".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 0.0, width: 240.0, height: 140.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "gain = 1".to_string(),
                            "c0 = 1e-15 F".to_string(),
                            "c_out = gain * c0".to_string(),
                        ],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        // True c0 = 1.6e-15 F across gain = 1, 2, 3
        let targets = vec![
            CalibrateTarget {
                card_id: "mems".into(),
                symbol: "c_out".into(),
                measured: "1.6e-15 F".into(),
                operating_overrides: BTreeMap::from([("mems.gain".into(), "1".into())]),
            },
            CalibrateTarget {
                card_id: "mems".into(),
                symbol: "c_out".into(),
                measured: "3.2e-15 F".into(),
                operating_overrides: BTreeMap::from([("mems.gain".into(), "2".into())]),
            },
            CalibrateTarget {
                card_id: "mems".into(),
                symbol: "c_out".into(),
                measured: "4.8e-15 F".into(),
                operating_overrides: BTreeMap::from([("mems.gain".into(), "3".into())]),
            },
        ];
        let cal = calibrate(&doc_f, &targets, Some(&[("mems".into(), "c0".into())]), Some(100.0), None);
        assert!(cal.converged, "femtofarad calibrate failed: {cal:?}");
        assert!(cal.r_squared > 0.999, "expected R^2 > 0.999, got {}", cal.r_squared);
        let fitted_c0 = parse_measured_quantity(&cal.overrides["mems.c0"]).unwrap();
        assert!(
            ((fitted_c0.value - 1.6e-15) / 1.6e-15).abs() < 1e-3,
            "expected 1.6e-15 F, got {:e}",
            fitted_c0.value
        );
    }

    #[test]
    fn hundred_card_graph_prioritizes_gate_upstream_knobs_without_alphabetical_starvation() {
        use manifold_protocol::{Link, LinkAnchor};

        let eng = GraphEngine::new("hundred-card-priority");
        let mut doc = eng.document().clone();
        // Create 80 cards `a_00..a_79` each with 2 knobs that feed into `z_99` via a shared bus
        // with tiny weight, PLUS `z_98` directly feeding `z_99` with dominant weight!
        // Previously MAX_SENSITIVITY_KNOBS = 48 in alphabetical order starved `z_98` and `z_99`!
        for i in 0..80usize {
            let cid = format!("a_{i:02}");
            doc.cards.insert(
                cid.clone(),
                Card {
                    id: cid.clone(),
                    name: format!("Upstream {i:02}"),
                    parent_id: None,
                    revision: 1,
                    bounds: Rect { x: 0.0, y: (i as f64) * 20.0, width: 180.0, height: 100.0 },
                    planes: default_planes(),
                    tags: vec![],
                    muted: false,
                    count: 1.0,
                    active_count: None,
                    visual: None,
                    model: Some(ModelLayer {
                        active_tab: "t1".to_string(),
                        tabs: vec![Tab {
                            id: "t1".to_string(),
                            name: "Base".to_string(),
                            fidelity: TabFidelity::Equations,
                            lines: vec!["k1 = 1 W".into(), "k2 = 1 W".into(), "out = 0.001 * (k1 + k2)".into()],
                            note: None,
                        }],
                        symbols: BTreeMap::new(),
                        gates: BTreeMap::new(),
                        iterative: false,
                    }),
                    data: None,
                    markup: vec![],
                    metadata: BTreeMap::new(),
                },
            );
            // Chain a_00 -> ... -> z_98 so a_* have hop distance >= 2 while z_98 has hop 1 and z_99 has hop 0!
            doc.links.insert(
                format!("la_{i:02}"),
                Link {
                    id: format!("la_{i:02}"),
                    from: LinkAnchor::Symbol { card_id: cid, symbol: "out".into() },
                    to: LinkAnchor::Symbol { card_id: "z_98".into(), symbol: "p_bg".into() },
                    kind: LinkKind::Flow { label: None },
                    muted: false,
                    waypoints: vec![],
                },
            );
        }
        doc.cards.insert(
            "z_98".to_string(),
            Card {
                id: "z_98".to_string(),
                name: "Primary Driver".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 300.0, y: 0.0, width: 200.0, height: 120.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["p_main = 70 W".into(), "p_out = p_main + p_bg".into()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        doc.cards.insert(
            "z_99".to_string(),
            Card {
                id: "z_99".to_string(),
                name: "Target Gate".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 560.0, y: 0.0, width: 200.0, height: 120.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec!["p_req = 100 W".into(), "p_in >= p_req".into()],
                        note: None,
                    }],
                    symbols: BTreeMap::new(),
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );
        doc.links.insert(
            "lz".to_string(),
            Link {
                id: "lz".to_string(),
                from: LinkAnchor::Symbol { card_id: "z_98".into(), symbol: "p_out".into() },
                to: LinkAnchor::Symbol { card_id: "z_99".into(), symbol: "p_in".into() },
                kind: LinkKind::Flow { label: None },
                muted: false,
                waypoints: vec![],
            },
        );

        let bs = back_solve(&doc, None, None, Some(2.0), Some(50.0), None);
        assert!(bs.converged, "100-card graph back_solve starved z_98/z_99: {bs:?}");
        assert!(
            bs.overrides.contains_key("z_98.p_main") || bs.overrides.contains_key("z_99.p_req"),
            "expected z_98/z_99 to be prioritized over a_00..a_79, got {:?}",
            bs.overrides
        );
    }

    #[test]
    fn pareto_multi_objective_combines_all_optimize_tagged_symbols() {
        let mut doc = GraphEngine::new("multi-opt").document().clone();
        let mut syms = BTreeMap::new();
        syms.insert(
            "m_batt".to_string(),
            SymbolMeta {
                optimize: Some(manifold_protocol::OptimizeDir::Minimize),
                ..Default::default()
            },
        );
        syms.insert(
            "endurance".to_string(),
            SymbolMeta {
                optimize: Some(manifold_protocol::OptimizeDir::Maximize),
                ..Default::default()
            },
        );
        doc.cards.insert(
            "c1".to_string(),
            Card {
                id: "c1".to_string(),
                name: "Drone".to_string(),
                parent_id: None,
                revision: 1,
                bounds: Rect { x: 0.0, y: 0.0, width: 220.0, height: 140.0 },
                planes: default_planes(),
                tags: vec![],
                muted: false,
                count: 1.0,
                active_count: None,
                visual: None,
                model: Some(ModelLayer {
                    active_tab: "t1".to_string(),
                    tabs: vec![Tab {
                        id: "t1".to_string(),
                        name: "Base".to_string(),
                        fidelity: TabFidelity::Equations,
                        lines: vec![
                            "m_batt = 10 kg".into(),
                            "p_cruise = 500 W".into(),
                            "e_batt = m_batt * 200 Wh/kg".into(),
                            "endurance = e_batt / p_cruise".into(),
                            "endurance >= 3 hr".into(),
                        ],
                        note: None,
                    }],
                    symbols: syms,
                    gates: BTreeMap::new(),
                    iterative: false,
                }),
                data: None,
                markup: vec![],
                metadata: BTreeMap::new(),
            },
        );

        let res = pareto_explore(&doc, None, None);
        assert_eq!(res.objective_symbol, "endurance");
        assert!(res.primary_maximize);
        assert_eq!(res.secondary_symbol.as_deref(), Some("m_batt"));
        assert!(!res.secondary_maximize);
        assert!(res.frontier.len() >= 2, "expected multi-point trade-off frontier, got {}", res.frontier.len());
        assert!(res.frontier.iter().all(|c| c.secondary_value.is_some() && c.secondary_formatted.is_some()));
    }
}
