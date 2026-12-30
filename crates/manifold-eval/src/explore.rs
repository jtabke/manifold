//! Exploratory engineering queries (`sweep`, `sensitivity`, `solve_for`) over `Card + Link + Case`.

use std::collections::BTreeMap;

use manifold_math::{is_quantity_literal, parse_statement, Relation};
use manifold_protocol::{
    CaseId, Document, GoalSeekResult, SensitivityEntry, SweepResult, Value,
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
