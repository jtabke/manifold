//! Exploratory engineering queries: 1D sweeps, local sensitivity (Jacobian),
//! 1D goal-seek, and zero-ceremony candidate port inference.

use std::collections::{BTreeMap, HashSet};

use manifold_math::{is_quantity_literal, parse_statement, references, Relation};
use manifold_protocol::{
    Document, GoalSeekResult, NodeKind, Port, PortDirection, SensitivityEntry, SweepResult, Value,
};
use manifold_units::{display, reading_unit, Quantity};

use crate::{evaluate_core, PluginResultStore};

/// Sweep `input_symbol` on `input_node_id` linearly across `[min, max]` with `steps` samples,
/// returning `Value::Series` for every block output port and gate pass counts per sample.
pub fn sweep(
    doc: &Document,
    input_node_id: &str,
    input_symbol: &str,
    min: f64,
    max: f64,
    steps: usize,
    corner_id: Option<&str>,
) -> SweepResult {
    let active_corner = corner_id.unwrap_or(&doc.active_corner);
    let plugins = PluginResultStore::default();
    let n = steps.clamp(2, 256);

    let base = evaluate_core(doc, active_corner, None, None, &plugins);
    let base_qty = base
        .raw_block_values
        .get(input_node_id)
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
        let mut node_ov = BTreeMap::new();
        node_ov.insert(input_symbol.to_string(), sample_qty);
        ov.insert(input_node_id.to_string(), node_ov);

        let ev = evaluate_core(doc, active_corner, None, Some(&ov), &plugins);
        passing_gates.push(ev.snapshot.passing_gates);

        for (nid, out_map) in &ev.raw_block_outputs {
            let block_name = doc
                .nodes
                .get(nid)
                .map(|n| n.name.as_str())
                .unwrap_or(nid.as_str());
            if let Some(NodeKind::Block { ports, .. }) = doc.nodes.get(nid).map(|n| &n.kind) {
                for p in ports {
                    if p.direction == PortDirection::Out {
                        let key = format!("{block_name} · {}", p.name);
                        let q = out_map.get(&p.id).copied();
                        let val = q
                            .map(|x| if x.absolute { x.value - 273.15 } else { x.value })
                            .unwrap_or(f64::NAN);
                        let unit = q.map(reading_unit).unwrap_or_else(|| p.unit.clone());
                        let entry = series_data
                            .entry(key)
                            .or_insert_with(|| (unit, Vec::with_capacity(n)));
                        entry.1.push(val);
                    }
                }
            }
        }
    }

    let series = series_data
        .into_iter()
        .map(|(label, (unit, values))| {
            (
                label.clone(),
                Value::Series {
                    values,
                    unit,
                    label: Some(label),
                },
            )
        })
        .collect();

    SweepResult {
        input_node_id: input_node_id.to_string(),
        input_symbol: input_symbol.to_string(),
        input_unit,
        x_values,
        series,
        passing_gates,
    }
}

/// Compute local finite-difference sensitivities (`elasticity` & `derivative`) of `target_symbol`
/// on `target_node_id` with respect to all free literal inputs across the graph.
pub fn sensitivity(
    doc: &Document,
    target_node_id: &str,
    target_symbol: &str,
    corner_id: Option<&str>,
) -> Vec<SensitivityEntry> {
    let active_corner = corner_id.unwrap_or(&doc.active_corner);
    let plugins = PluginResultStore::default();
    let base = evaluate_core(doc, active_corner, None, None, &plugins);
    let Some(base_target) = base
        .raw_block_values
        .get(target_node_id)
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
    for (nid, node) in &doc.nodes {
        let NodeKind::Block {
            variants,
            active_variant,
            ..
        } = &node.kind
        else {
            continue;
        };
        let Some(variant) = variants.iter().find(|v| v.id == *active_variant) else {
            continue;
        };
        for line in &variant.lines {
            let Ok(stmt) = parse_statement(line) else {
                continue;
            };
            if stmt.relation != Relation::Assign || !is_quantity_literal(&stmt.expression) {
                continue;
            }
            if nid == target_node_id && stmt.name == target_symbol {
                continue;
            }
            let Some(q0) = base
                .raw_block_values
                .get(nid)
                .and_then(|m| m.get(&stmt.name))
                .copied()
            else {
                continue;
            };
            let x0 = if q0.absolute {
                q0.value - 273.15
            } else {
                q0.value
            };
            let h = (x0.abs() * 0.005).max(1e-6);
            let eval_at = |x: f64| -> Option<f64> {
                let mut ov = BTreeMap::new();
                let mut node_ov = BTreeMap::new();
                node_ov.insert(
                    stmt.name.clone(),
                    Quantity {
                        value: if q0.absolute { x + 273.15 } else { x },
                        dimension: q0.dimension,
                        absolute: q0.absolute,
                    },
                );
                ov.insert(nid.clone(), node_ov);
                let ev = evaluate_core(doc, active_corner, None, Some(&ov), &plugins);
                let qy = ev
                    .raw_block_values
                    .get(target_node_id)
                    .and_then(|m| m.get(target_symbol))?;
                Some(if qy.absolute {
                    qy.value - 273.15
                } else {
                    qy.value
                })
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
                input_node_id: nid.clone(),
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

/// 1D Goal-Seek: find `input_symbol` on `input_node_id` in `[min, max]` where the inequality gate
/// at `(gate_node_id, gate_line_idx)` hits its boundary (`actual - bound = 0`).
#[allow(clippy::too_many_arguments)]
pub fn solve_for(
    doc: &Document,
    gate_node_id: &str,
    gate_line_idx: u32,
    input_node_id: &str,
    input_symbol: &str,
    min: f64,
    max: f64,
    corner_id: Option<&str>,
) -> GoalSeekResult {
    let active_corner = corner_id.unwrap_or(&doc.active_corner);
    let plugins = PluginResultStore::default();
    let base = evaluate_core(doc, active_corner, None, None, &plugins);
    let Some(base_in) = base
        .raw_block_values
        .get(input_node_id)
        .and_then(|m| m.get(input_symbol))
        .copied()
    else {
        return GoalSeekResult {
            converged: false,
            input_value: min,
            input_formatted: "—".to_string(),
            residual: f64::NAN,
            iterations: 0,
            message: Some(format!("Input symbol {input_symbol} not found on {input_node_id}.")),
        };
    };

    let gate_line = match doc.nodes.get(gate_node_id).map(|n| &n.kind) {
        Some(NodeKind::Block {
            variants,
            active_variant,
            ..
        }) => variants
            .iter()
            .find(|v| v.id == *active_variant)
            .and_then(|v| v.lines.get(gate_line_idx as usize))
            .cloned(),
        _ => None,
    };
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
    if gate_stmt.relation == Relation::Assign {
        return GoalSeekResult {
            converged: false,
            input_value: min,
            input_formatted: "—".to_string(),
            residual: f64::NAN,
            iterations: 0,
            message: Some("Target line is an assignment, not an inequality gate.".to_string()),
        };
    }

    let eval_residual = |x: f64| -> Option<f64> {
        let mut ov = BTreeMap::new();
        let mut node_ov = BTreeMap::new();
        node_ov.insert(
            input_symbol.to_string(),
            Quantity {
                value: if base_in.absolute { x + 273.15 } else { x },
                dimension: base_in.dimension,
                absolute: base_in.absolute,
            },
        );
        ov.insert(input_node_id.to_string(), node_ov);
        let ev = evaluate_core(doc, active_corner, None, Some(&ov), &plugins);
        let block_vals = ev.raw_block_values.get(gate_node_id)?;
        let actual = block_vals.get(&gate_stmt.name)?;
        // Evaluate bound expression against block_vals
        let bound = manifold_math::evaluate_expr(
            &gate_stmt.expression,
            &mut |name| {
                block_vals
                    .get(name)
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
        return GoalSeekResult {
            converged: false,
            input_value: if fa.abs() < fb.abs() { a } else { b },
            input_formatted: display(
                Quantity {
                    value: if base_in.absolute {
                        (if fa.abs() < fb.abs() { a } else { b }) + 273.15
                    } else if fa.abs() < fb.abs() {
                        a
                    } else {
                        b
                    },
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

/// Zero-ceremony progressive formalization: inspect a block's active variant lines and suggest
/// candidate `In` ports (unresolved free symbols) and `Out` ports (terminal assigned symbols).
pub fn infer_candidate_ports(doc: &Document, node_id: &str) -> Vec<Port> {
    let Some(NodeKind::Block {
        ports: existing_ports,
        variants,
        active_variant,
        ..
    }) = doc.nodes.get(node_id).map(|n| &n.kind)
    else {
        return Vec::new();
    };
    let Some(variant) = variants.iter().find(|v| v.id == *active_variant) else {
        return Vec::new();
    };

    let existing_names: HashSet<&str> = existing_ports.iter().map(|p| p.name.as_str()).collect();
    let mut defined: Vec<String> = Vec::new();
    let mut defined_set: HashSet<String> = HashSet::new();
    let mut referenced: Vec<String> = Vec::new();
    let mut referenced_set: HashSet<String> = HashSet::new();

    for line in &variant.lines {
        if let Ok(stmt) = parse_statement(line) {
            if stmt.relation == Relation::Assign && defined_set.insert(stmt.name.clone()) {
                defined.push(stmt.name.clone());
            }
            for r in references(&stmt.expression) {
                if referenced_set.insert(r.clone()) {
                    referenced.push(r);
                }
            }
        }
    }

    let base = evaluate_core(doc, &doc.active_corner, None, None, &PluginResultStore::default());
    let block_vals = base.raw_block_values.get(node_id);

    let mut candidates = Vec::new();
    // Unresolved references -> candidate In ports
    for sym in &referenced {
        if !defined_set.contains(sym) && !existing_names.contains(sym.as_str()) {
            candidates.push(Port {
                id: format!("in_{sym}"),
                name: sym.clone(),
                direction: PortDirection::In,
                unit: "1".to_string(),
                rollup: None,
            });
        }
    }
    // Terminal outputs (defined, not consumed by another equation in the same block) -> candidate Out ports
    for sym in &defined {
        if !referenced_set.contains(sym) && !existing_names.contains(sym.as_str()) {
            let unit = block_vals
                .and_then(|m| m.get(sym))
                .map(|q| {
                    let u = reading_unit(*q);
                    if u.is_empty() { "1".to_string() } else { u }
                })
                .unwrap_or_else(|| "1".to_string());
            candidates.push(Port {
                id: format!("out_{sym}"),
                name: sym.clone(),
                direction: PortDirection::Out,
                unit,
                rollup: None,
            });
        }
    }
    candidates
}
