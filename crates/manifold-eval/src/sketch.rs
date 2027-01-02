//! Rust post-pass evaluator for Blender-inspired 2D Parametric Living Sketches.
//!
//! Runs ONLY in display/validation entrypoints (`evaluate_active`, `evaluate_document_with_plugins`,
//! `evaluate_with_overrides`) — zero cost in `Pareto`, `FeasibleMap2D/3D`, or `sweep` hot loops.
//! Emits pre-projected `[0..=1]` `EvaluatedPrimitive`s so TypeScript stays a pure Canvas2D painter.

use std::collections::BTreeMap;

use manifold_math::{evaluate_expr, parse_statement};
use manifold_protocol::{
    Card, CardEval, CardId, CardStatus, CardTelemetry, CaseId, Document, EvaluatedPrimitive,
    EvaluatedSketch, EvaluatedSketchHandle, LinkAnchor, LinkKind, ScalarOrExpr, SketchArrayMode,
    SketchArrow, SketchAxis, SketchFrame, SketchHandle, SketchInactiveStyle, SketchMark,
    SketchModifier, SketchStackAlign, SymbolLock, TabId, Value, VisualLayer,
};
use manifold_units::{parse_unit_expression, Quantity};

use crate::InternalEval;

const MAX_ARRAY_COUNT: usize = 64;
const MAX_EVALUATED_PRIMITIVES: usize = 1024;
const COLOR_PASS: &str = "#22c55e";
const COLOR_TIGHT: &str = "#f59e0b";
const COLOR_FAIL: &str = "#ef4444";
const COLOR_DIM: &str = "#64748b";

/// World-space intermediate primitive before isotropic `[0..=1]` projection.
#[derive(Clone)]
enum WorldPrim {
    Polyline {
        color: String,
        width: f64,
        pts: Vec<[f64; 2]>,
        closed: bool,
        dashed: bool,
        fill_alpha: f64,
        arrow_end: bool,
        arrow_start: bool,
    },
    Rect {
        color: String,
        width: f64,
        x: f64,
        y: f64,
        w: f64,
        h: f64,
        dashed: bool,
        fill_frac: f64,
    },
    Circle {
        color: String,
        width: f64,
        cx: f64,
        cy: f64,
        r: f64,
        dashed: bool,
        fill_alpha: f64,
    },
    Arc {
        color: String,
        width: f64,
        cx: f64,
        cy: f64,
        r: f64,
        start_rad: f64,
        end_rad: f64,
        dashed: bool,
    },
    Text {
        color: String,
        x: f64,
        y: f64,
        text: String,
    },
    Dim {
        color: String,
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        label: String,
        uncertainty_frac: Option<f64>,
    },
    Stop {
        color: String,
        x: f64,
        y: f64,
        label: String,
    },
}

struct SketchScope {
    syms: BTreeMap<String, Quantity>,
    formatted: BTreeMap<String, String>,
    /// Gate health keyed by gate LHS symbol (e.g. `"TWR"`, `"endurance"`, `"m_total"`): `(pass, margin_pct)`.
    gates: BTreeMap<String, (bool, Option<f64>)>,
    /// Relative `±1σ` uncertainty fraction (`0.02..=0.35`) for uncertain `Ensemble` symbols.
    uncertainties: BTreeMap<String, f64>,
    active_tab: Option<TabId>,
    unit: String,
    errors: Vec<String>,
    warnings: Vec<String>,
    group_bboxes: BTreeMap<String, [f64; 4]>,
}

/// Evaluate all parametric/physical 2D sketches in `doc` as a lightweight post-pass.
pub(crate) fn evaluate_sketches(doc: &Document, active_cases: &[CaseId], internal: &mut InternalEval) {
    // Collect active Case overrides for active_counts & muted_cards
    let mut active_counts: BTreeMap<CardId, f64> = BTreeMap::new();
    let mut muted_cards: BTreeMap<CardId, bool> = BTreeMap::new();
    for cid in active_cases {
        if let Some(case) = doc.cases.iter().find(|c| &c.id == cid) {
            for (k, v) in &case.active_counts {
                active_counts.insert(k.clone(), *v);
            }
            for m in &case.muted_cards {
                muted_cards.insert(m.clone(), true);
            }
        }
    }

    for (card_id, card) in &doc.cards {
        if card.muted || muted_cards.get(card_id).copied().unwrap_or(false) {
            continue;
        }
        let Some(VisualLayer::Sketch {
            marks,
            frame,
            modifiers,
            handles,
        }) = &card.visual
        else {
            continue;
        };
        if !needs_eval(marks, frame.as_ref(), modifiers) && handles.is_empty() {
            continue;
        }

        let mut scope = build_scope(doc, card, internal, &active_counts, &muted_cards);
        let mut world = eval_mark_list(marks, modifiers, &mut scope, 0);
        if world.len() > MAX_EVALUATED_PRIMITIVES {
            world.truncate(MAX_EVALUATED_PRIMITIVES);
            scope.warnings.push(format!(
                "Sketch capped at {MAX_EVALUATED_PRIMITIVES} primitives."
            ));
        }
        let world_handles = eval_handles(doc, internal, handles, &mut scope);
        let evaluated = project_world(
            world,
            world_handles,
            frame.as_ref(),
            scope.errors,
            scope.warnings,
        );

        let entry = internal
            .snapshot
            .cards
            .entry(card_id.clone())
            .or_insert_with(|| CardEval {
                card_id: card_id.clone(),
                active_tab: None,
                status: CardStatus::Ready,
                symbols: BTreeMap::new(),
                gates: Vec::new(),
                errors: BTreeMap::new(),
                bound_symbols: Vec::new(),
                telemetry: CardTelemetry::default(),
                artifacts: Vec::new(),
                subtree_rollups: BTreeMap::new(),
                sketch: None,
            });
        entry.sketch = Some(evaluated);
        // Mark incoming Flow links targeting this pure Living Sketch card as Ok
        for le in &mut internal.snapshot.links {
            if le.status == manifold_protocol::LinkStatus::Error {
                if let Some(link) = doc.links.get(&le.link_id) {
                    if !link.muted
                        && matches!(link.kind, LinkKind::Flow { .. })
                        && link.to.card_id() == card_id
                    {
                        le.status = manifold_protocol::LinkStatus::Ok;
                        le.formatted = "live".to_string();
                        le.message = None;
                    }
                }
            }
        }
    }
}

fn needs_eval(marks: &[SketchMark], frame: Option<&SketchFrame>, mods: &[SketchModifier]) -> bool {
    if frame.is_some() || !mods.is_empty() {
        return true;
    }
    marks.iter().any(mark_is_parametric)
}

fn soe_is_expr(v: &ScalarOrExpr) -> bool {
    matches!(v, ScalarOrExpr::Expr(_))
}

fn mark_is_parametric(m: &SketchMark) -> bool {
    match m {
        SketchMark::Pen { .. } => false,
        SketchMark::Group { .. }
        | SketchMark::Dimension { .. }
        | SketchMark::Arc { .. }
        | SketchMark::Path { .. }
        | SketchMark::SampledCurve { .. } => true,
        SketchMark::Rect {
            u, v, w, h, fill, dashed, ..
        } => *dashed || fill.is_some() || [u, v, w, h].into_iter().any(soe_is_expr),
        SketchMark::Circle {
            cu, cv, r, fill, dashed, ..
        } => *dashed || fill.is_some() || [cu, cv, r].into_iter().any(soe_is_expr),
        SketchMark::Line {
            u1,
            v1,
            u2,
            v2,
            arrow,
            dashed,
            ..
        } => {
            *dashed
                || *arrow != SketchArrow::None
                || [u1, v1, u2, v2].into_iter().any(soe_is_expr)
        }
        SketchMark::Text { u, v, text, .. } => {
            soe_is_expr(u) || soe_is_expr(v) || text.contains('{')
        }
    }
}

fn build_scope(
    doc: &Document,
    card: &Card,
    internal: &InternalEval,
    active_counts: &BTreeMap<CardId, f64>,
    muted_cards: &BTreeMap<CardId, bool>,
) -> SketchScope {
    let mut syms: BTreeMap<String, Quantity> = BTreeMap::new();
    let mut formatted: BTreeMap<String, String> = BTreeMap::new();
    let mut gates: BTreeMap<String, (bool, Option<f64>)> = BTreeMap::new();
    let mut uncertainties: BTreeMap<String, f64> = BTreeMap::new();
    let rec_unc = |k: &str, v: &Value, dst: &mut BTreeMap<String, f64>| {
        if let Value::Ensemble {
            nominal,
            p05: Some(lo),
            p95: Some(hi),
            ..
        } = v
        {
            let span = (hi - lo).abs();
            if span > 1e-9 && nominal.abs() > 1e-9 {
                let frac = (span / (3.29 * nominal.abs())).clamp(0.02, 0.35);
                dst.entry(k.to_string()).or_insert(frac);
            }
        }
    };

    // 1. Card's own symbols & gates
    if let Some(raw) = internal.raw_card_values.get(&card.id) {
        for (k, v) in raw {
            syms.insert(k.clone(), *v);
        }
    }
    if let Some(ce) = internal.snapshot.cards.get(&card.id) {
        for (k, se) in &ce.symbols {
            formatted.insert(k.clone(), se.formatted.clone());
            rec_unc(k, &se.value, &mut uncertainties);
        }
        record_gates(&ce.gates, &mut gates);
    }

    // 2. Incoming non-muted Flow links (enables pure `model: None` Living Sketch cards!)
    for link in doc.links.values() {
        if link.muted || !matches!(link.kind, LinkKind::Flow { .. }) {
            continue;
        }
        if link.to.card_id() != card.id {
            continue;
        }
        let src_id = link.from.card_id();
        if doc.cards.get(src_id).is_none_or(|c| c.muted)
            || muted_cards.get(src_id).copied().unwrap_or(false)
        {
            continue;
        }
        let src_card = &doc.cards[src_id];
        let eff_active = active_counts
            .get(src_id)
            .copied()
            .unwrap_or(src_card.count);
        if src_card.count > 1.0 {
            syms.entry("count".to_string())
                .or_insert_with(|| Quantity::scalar(src_card.count));
            syms.entry("active_count".to_string())
                .or_insert_with(|| Quantity::scalar(eff_active));
            syms.insert(format!("{src_id}_count"), Quantity::scalar(src_card.count));
            syms.insert(
                format!("{src_id}_active"),
                Quantity::scalar(eff_active),
            );
        }
        match &link.from {
            LinkAnchor::Symbol { symbol, .. } => {
                let target_name = match &link.to {
                    LinkAnchor::Symbol { symbol: dst, .. } => dst.as_str(),
                    _ => symbol.as_str(),
                };
                if let Some(q) = internal
                    .raw_card_values
                    .get(src_id)
                    .and_then(|m| m.get(symbol))
                {
                    syms.insert(target_name.to_string(), *q);
                }
                if let Some(ce) = internal.snapshot.cards.get(src_id) {
                    if let Some(se) = ce.symbols.get(symbol) {
                        formatted.insert(target_name.to_string(), se.formatted.clone());
                        rec_unc(target_name, &se.value, &mut uncertainties);
                    }
                    for g in &ce.gates {
                        let lhs = gate_lhs(&g.raw);
                        if lhs == symbol {
                            gates.insert(target_name.to_string(), (g.pass, g.margin_pct));
                        }
                    }
                }
            }
            LinkAnchor::Card { .. } | LinkAnchor::Region { .. } => {
                if let Some(raw) = internal.raw_card_values.get(src_id) {
                    for (k, v) in raw {
                        syms.entry(k.clone()).or_insert(*v);
                    }
                }
                if let Some(ce) = internal.snapshot.cards.get(src_id) {
                    for (k, se) in &ce.symbols {
                        formatted
                            .entry(k.clone())
                            .or_insert_with(|| se.formatted.clone());
                        rec_unc(k, &se.value, &mut uncertainties);
                    }
                    record_gates(&ce.gates, &mut gates);
                }
            }
        }
    }

    let unit = match &card.visual {
        Some(VisualLayer::Sketch {
            frame: Some(f), ..
        }) => f.unit.clone(),
        _ => String::new(),
    };
    let active_tab = internal
        .snapshot
        .cards
        .get(&card.id)
        .and_then(|ce| ce.active_tab.clone())
        .or_else(|| card.model.as_ref().map(|m| m.active_tab.clone()));

    SketchScope {
        syms,
        formatted,
        gates,
        uncertainties,
        active_tab,
        unit,
        errors: Vec::new(),
        warnings: Vec::new(),
        group_bboxes: BTreeMap::new(),
    }
}

fn gate_lhs(raw: &str) -> &str {
    raw.split(|c| ['<', '>', '=', '≤', '≥'].contains(&c))
        .next()
        .unwrap_or("")
        .trim()
}

fn record_gates(
    src: &[manifold_protocol::GateEval],
    dst: &mut BTreeMap<String, (bool, Option<f64>)>,
) {
    for g in src {
        let lhs = gate_lhs(&g.raw);
        if !lhs.is_empty() {
            dst.insert(lhs.to_string(), (g.pass, g.margin_pct));
        }
    }
}

fn eval_qty(soe: &ScalarOrExpr, scope: &mut SketchScope) -> Option<Quantity> {
    match soe {
        ScalarOrExpr::Literal(v) => {
            if v.is_finite() {
                Some(Quantity::scalar(*v))
            } else {
                scope.errors.push("Non-finite sketch literal.".to_string());
                None
            }
        }
        ScalarOrExpr::Expr(expr_str) => match parse_statement(&format!("_ = {expr_str}")) {
            Ok(stmt) => {
                let mut resolve = |name: &str| {
                    scope
                        .syms
                        .get(name)
                        .cloned()
                        .ok_or_else(|| manifold_math::MathError::Eval(format!("Unknown symbol `{name}`")))
                };
                let mut invoke = |_name: &str, _args: &[Quantity]| Ok(None);
                match evaluate_expr(&stmt.expression, &mut resolve, &mut invoke) {
                    Ok(q) if q.value.is_finite() => Some(q),
                    Ok(_) => {
                        scope
                            .errors
                            .push(format!("Non-finite result for `{expr_str}`."));
                        None
                    }
                    Err(e) => {
                        scope.errors.push(format!("`{expr_str}`: {e}"));
                        None
                    }
                }
            }
            _ => {
                scope
                    .errors
                    .push(format!("Invalid sketch expression `{expr_str}`."));
                None
            }
        },
    }
}

/// Evaluate a coordinate/length in the sketch's physical `unit` (or dimensionless if normalized).
fn eval_len(soe: &ScalarOrExpr, scope: &mut SketchScope) -> f64 {
    let Some(q) = eval_qty(soe, scope) else {
        return 0.0;
    };
    if !scope.unit.is_empty() && scope.unit != "1" && !q.dimension.is_dimensionless() {
        if let Ok(u) = parse_unit_expression(&scope.unit) {
            if u.dimension == q.dimension && u.value != 0.0 {
                return q.value / u.value;
            }
        }
    }
    q.value
}

fn eval_scalar(soe: &ScalarOrExpr, scope: &mut SketchScope) -> f64 {
    eval_qty(soe, scope).map(|q| q.value).unwrap_or(0.0)
}

fn format_template(tmpl: &str, scope: &SketchScope) -> String {
    if !tmpl.contains('{') {
        return tmpl.to_string();
    }
    let mut out = String::with_capacity(tmpl.len() + 16);
    let mut chars = tmpl.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '{' {
            let mut key = String::new();
            for c in chars.by_ref() {
                if c == '}' {
                    break;
                }
                key.push(c);
            }
            let k = key.trim();
            if let Some(fmt) = scope.formatted.get(k) {
                let short = fmt
                    .split('[')
                    .next()
                    .unwrap_or(fmt)
                    .split('±')
                    .next()
                    .unwrap_or(fmt)
                    .trim();
                out.push_str(short);
            } else if let Some(q) = scope.syms.get(k) {
                out.push_str(&format!("{:.3}", q.value));
            } else if let Some((pass, m)) = scope.gates.get(k) {
                if let Some(mp) = m {
                    out.push_str(&format!("{}{:.0}%", if *mp >= 0.0 { "+" } else { "" }, mp));
                } else {
                    out.push_str(if *pass { "PASS" } else { "FAIL" });
                }
            } else {
                out.push('{');
                out.push_str(&key);
                out.push('}');
            }
        } else {
            out.push(ch);
        }
    }
    out
}

fn gate_color(gate_key: &str, scope: &SketchScope) -> Option<&'static str> {
    let (pass, margin) = scope.gates.get(gate_key)?;
    if !pass {
        Some(COLOR_FAIL)
    } else if margin.is_some_and(|m| m < 15.0) {
        Some(COLOR_TIGHT)
    } else {
        Some(COLOR_PASS)
    }
}

fn heatmap_color(t: f64) -> String {
    let u = t.clamp(0.0, 1.0);
    let (r, g, b) = if u < 0.35 {
        let k = u / 0.35;
        (56.0 - 22.0 * k, 189.0 + 8.0 * k, 248.0 - 154.0 * k)
    } else if u < 0.7 {
        let k = (u - 0.35) / 0.35;
        (34.0 + 211.0 * k, 197.0 - 39.0 * k, 94.0 - 83.0 * k)
    } else {
        let k = (u - 0.7) / 0.3;
        (245.0 - 6.0 * k, 158.0 - 90.0 * k, 11.0 + 57.0 * k)
    };
    format!("#{:02x}{:02x}{:02x}", r as u8, g as u8, b as u8)
}

fn eval_mark_list(
    marks: &[SketchMark],
    modifiers: &[SketchModifier],
    scope: &mut SketchScope,
    depth: usize,
) -> Vec<WorldPrim> {
    if depth > 8 {
        return Vec::new();
    }
    // Check if an unmuted `Stack` or `Array` modifier is first: handle per-instance Array or child-by-child Stack
    if let Some((first_idx, first_mod)) = modifiers
        .iter()
        .enumerate()
        .find(|(_, m)| !modifier_muted(m))
    {
        let rest = &modifiers[first_idx + 1..];
        match first_mod {
            SketchModifier::Array {
                mode,
                count,
                count_y,
                step_x,
                step_y,
                radius,
                start_deg,
                sweep_deg,
                active,
                inactive_style,
                ..
            } => {
                let nx = (eval_scalar(count, scope).round().max(0.0) as usize).min(MAX_ARRAY_COUNT);
                let ny = match (mode, count_y) {
                    (SketchArrayMode::Grid, Some(cy)) => {
                        (eval_scalar(cy, scope).round().max(0.0) as usize).min(MAX_ARRAY_COUNT)
                    }
                    _ => 1,
                };
                let sx = step_x.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0);
                let sy = step_y.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0);
                let rad = radius.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0);
                let s_deg = start_deg.as_ref().map(|e| eval_scalar(e, scope)).unwrap_or(0.0);
                let sw_deg = sweep_deg
                    .as_ref()
                    .map(|e| eval_scalar(e, scope))
                    .unwrap_or(360.0);
                let act_val = active.as_ref().map(|e| eval_scalar(e, scope));
                let total = nx.saturating_mul(ny);
                let mut out = Vec::new();
                for iy in 0..ny {
                    for ix in 0..nx {
                        if out.len() >= MAX_EVALUATED_PRIMITIVES {
                            break;
                        }
                        let idx = iy * nx + ix;
                        let is_act = act_val.is_none_or(|a| (idx as f64) < a - 1e-6);
                        if !is_act && *inactive_style == SketchInactiveStyle::Hidden {
                            continue;
                        }
                        // Inject read-only per-instance loop variables
                        let saved = save_loop_vars(scope);
                        scope.syms.insert("i".into(), Quantity::scalar(idx as f64));
                        scope
                            .syms
                            .insert("n".into(), Quantity::scalar(total.max(1) as f64));
                        scope.syms.insert(
                            "t".into(),
                            Quantity::scalar(idx as f64 / (total.saturating_sub(1).max(1) as f64)),
                        );
                        scope.syms.insert("ix".into(), Quantity::scalar(ix as f64));
                        scope.syms.insert("iy".into(), Quantity::scalar(iy as f64));
                        scope.syms.insert(
                            "tx".into(),
                            Quantity::scalar(ix as f64 / (nx.saturating_sub(1).max(1) as f64)),
                        );
                        scope.syms.insert(
                            "ty".into(),
                            Quantity::scalar(iy as f64 / (ny.saturating_sub(1).max(1) as f64)),
                        );

                        let mut inst = eval_mark_list(marks, &[], scope, depth + 1);
                        restore_loop_vars(scope, saved);

                        match mode {
                            SketchArrayMode::Linear => {
                                transform_prims(&mut inst, sx * ix as f64, sy * ix as f64, 0.0, 1.0);
                            }
                            SketchArrayMode::Grid => {
                                transform_prims(&mut inst, sx * ix as f64, sy * iy as f64, 0.0, 1.0);
                            }
                            SketchArrayMode::Radial => {
                                let denom = if (sw_deg - 360.0).abs() < 1e-3 {
                                    nx.max(1) as f64
                                } else {
                                    nx.saturating_sub(1).max(1) as f64
                                };
                                let ang_deg = s_deg + sw_deg * (ix as f64) / denom;
                                let ang = ang_deg.to_radians();
                                transform_prims(&mut inst, rad * ang.cos(), rad * ang.sin(), ang, 1.0);
                            }
                        }
                        if !is_act {
                            apply_inactive_style(&mut inst, *inactive_style);
                        }
                        out.extend(inst);
                    }
                }
                return apply_post_modifiers(out, rest, scope);
            }
            SketchModifier::Stack {
                axis, gap, align, ..
            } => {
                let g = gap.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0);
                let is_y = matches!(axis, SketchAxis::Y);
                let mut cursor = 0.0;
                let mut out = Vec::new();
                for mark in marks {
                    let mut chunk = eval_single_mark(mark, scope, depth + 1);
                    if chunk.is_empty() {
                        continue;
                    }
                    let bb = prims_bbox(&chunk).unwrap_or([0.0; 4]);
                    let (m_lo, m_hi) = match mark {
                        SketchMark::Group {
                            mate: Some([a, b]), ..
                        } => (eval_len(a, scope), eval_len(b, scope)),
                        _ => {
                            if is_y {
                                (bb[1], bb[3])
                            } else {
                                (bb[0], bb[2])
                            }
                        }
                    };
                    let cross_shift = match align {
                        SketchStackAlign::Origin => 0.0,
                        SketchStackAlign::Center => {
                            if is_y {
                                -(bb[0] + bb[2]) * 0.5
                            } else {
                                -(bb[1] + bb[3]) * 0.5
                            }
                        }
                        SketchStackAlign::Min => {
                            if is_y {
                                -bb[0]
                            } else {
                                -bb[1]
                            }
                        }
                        SketchStackAlign::Max => {
                            if is_y {
                                -bb[2]
                            } else {
                                -bb[3]
                            }
                        }
                    };
                    let main_shift = cursor - m_lo;
                    let (dx, dy) = if is_y {
                        (cross_shift, main_shift)
                    } else {
                        (main_shift, cross_shift)
                    };
                    transform_prims(&mut chunk, dx, dy, 0.0, 1.0);
                    if let SketchMark::Group { id: Some(gid), .. } = mark {
                        if let Some(gbb) = prims_bbox(&chunk) {
                            scope.group_bboxes.insert(gid.clone(), gbb);
                        }
                    }
                    cursor += (m_hi - m_lo).max(0.0) + g;
                    out.extend(chunk);
                }
                return apply_post_modifiers(out, rest, scope);
            }
            _ => {}
        }
    }

    let mut out = Vec::new();
    for mark in marks {
        out.extend(eval_single_mark(mark, scope, depth + 1));
    }
    apply_post_modifiers(out, modifiers, scope)
}

fn eval_single_mark(mark: &SketchMark, scope: &mut SketchScope, depth: usize) -> Vec<WorldPrim> {
    match mark {
        SketchMark::Pen {
            color,
            width,
            points,
            ..
        } => {
            if points.len() < 2 {
                return Vec::new();
            }
            vec![WorldPrim::Polyline {
                color: color.clone(),
                width: *width,
                pts: points.iter().map(|p| [p.u, p.v]).collect(),
                closed: false,
                dashed: false,
                fill_alpha: 0.0,
                arrow_end: false,
                arrow_start: false,
            }]
        }
        SketchMark::Rect {
            color,
            width,
            u,
            v,
            w,
            h,
            fill,
            dashed,
            ..
        } => vec![WorldPrim::Rect {
            color: color.clone(),
            width: *width,
            x: eval_len(u, scope),
            y: eval_len(v, scope),
            w: eval_len(w, scope),
            h: eval_len(h, scope),
            dashed: *dashed,
            fill_frac: fill
                .as_ref()
                .map(|f| eval_scalar(f, scope).clamp(0.0, 1.0))
                .unwrap_or(0.0),
        }],
        SketchMark::Circle {
            color,
            width,
            cu,
            cv,
            r,
            fill,
            dashed,
            ..
        } => vec![WorldPrim::Circle {
            color: color.clone(),
            width: *width,
            cx: eval_len(cu, scope),
            cy: eval_len(cv, scope),
            r: eval_len(r, scope).abs(),
            dashed: *dashed,
            fill_alpha: fill
                .as_ref()
                .map(|f| eval_scalar(f, scope).clamp(0.0, 1.0))
                .unwrap_or(0.0),
        }],
        SketchMark::Arc {
            color,
            width,
            cu,
            cv,
            r,
            start_deg,
            end_deg,
            dashed,
            ..
        } => vec![WorldPrim::Arc {
            color: color.clone(),
            width: *width,
            cx: eval_len(cu, scope),
            cy: eval_len(cv, scope),
            r: eval_len(r, scope).abs(),
            start_rad: eval_scalar(start_deg, scope).to_radians(),
            end_rad: eval_scalar(end_deg, scope).to_radians(),
            dashed: *dashed,
        }],
        SketchMark::Line {
            color,
            width,
            u1,
            v1,
            u2,
            v2,
            arrow,
            dashed,
            ..
        } => vec![WorldPrim::Polyline {
            color: color.clone(),
            width: *width,
            pts: vec![
                [eval_len(u1, scope), eval_len(v1, scope)],
                [eval_len(u2, scope), eval_len(v2, scope)],
            ],
            closed: false,
            dashed: *dashed,
            fill_alpha: 0.0,
            arrow_end: matches!(arrow, SketchArrow::End | SketchArrow::Both),
            arrow_start: matches!(arrow, SketchArrow::Both),
        }],
        SketchMark::Path {
            color,
            width,
            points,
            closed,
            fill,
            dashed,
            ..
        } => {
            if points.len() < 2 {
                return Vec::new();
            }
            let pts = points
                .iter()
                .map(|[px, py]| [eval_len(px, scope), eval_len(py, scope)])
                .collect();
            vec![WorldPrim::Polyline {
                color: color.clone(),
                width: *width,
                pts,
                closed: *closed,
                dashed: *dashed,
                fill_alpha: fill
                    .as_ref()
                    .map(|f| eval_scalar(f, scope).clamp(0.0, 1.0))
                    .unwrap_or(0.0),
                arrow_end: false,
                arrow_start: false,
            }]
        }
        SketchMark::Dimension {
            color,
            u1,
            v1,
            u2,
            v2,
            bounds_of,
            axis,
            label,
            gate,
            ..
        } => {
            let (x1, y1, x2, y2) = if let Some(gid) = bounds_of {
                let bb = if gid == "@all" {
                    scope.group_bboxes.values().copied().reduce(union_bb)
                } else {
                    scope.group_bboxes.get(gid).copied()
                }
                .unwrap_or([0.0, 0.0, 1.0, 1.0]);
                match axis.unwrap_or(SketchAxis::X) {
                    SketchAxis::Y => (bb[2], bb[1], bb[2], bb[3]),
                    _ => (bb[0], bb[1], bb[2], bb[1]),
                }
            } else {
                (
                    u1.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0),
                    v1.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0),
                    u2.as_ref().map(|e| eval_len(e, scope)).unwrap_or(1.0),
                    v2.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0),
                )
            };
            let dist = (x2 - x1).hypot(y2 - y1);
            let txt = if let Some(lbl) = label {
                format_template(lbl, scope)
            } else if !scope.unit.is_empty() && scope.unit != "1" {
                format!("{dist:.2} {}", scope.unit)
            } else {
                format!("{dist:.2}")
            };
            let col = gate
                .as_deref()
                .and_then(|g| gate_color(g, scope))
                .map(str::to_string)
                .or_else(|| color.clone())
                .unwrap_or_else(|| "#94a3b8".to_string());
            let uncertainty_frac = gate.as_deref().and_then(|g| {
                let target_sym = g.split(['<', '>', '=', '≤', '≥']).next()?.trim();
                scope.uncertainties.get(target_sym).copied()
            });
            vec![WorldPrim::Dim {
                color: col,
                x1,
                y1,
                x2,
                y2,
                label: txt,
                uncertainty_frac,
            }]
        }
        SketchMark::Text {
            color, u, v, text, ..
        } => vec![WorldPrim::Text {
            color: color.clone(),
            x: eval_len(u, scope),
            y: eval_len(v, scope),
            text: format_template(text, scope),
        }],
        SketchMark::SampledCurve {
            color,
            width,
            var,
            from,
            to,
            samples,
            x_expr,
            y_expr,
            color_expr,
            closed,
            ..
        } => {
            let n = (*samples as usize).clamp(2, 128);
            let a = eval_scalar(from, scope);
            let b = eval_scalar(to, scope);
            let prev = scope.syms.get(var).copied();
            let mut pts = Vec::with_capacity(n);
            let mut cols = Vec::with_capacity(n);
            for k in 0..n {
                let u = k as f64 / (n - 1) as f64;
                let tv = a + (b - a) * u;
                scope.syms.insert(var.clone(), Quantity::scalar(tv));
                pts.push([eval_len(x_expr, scope), eval_len(y_expr, scope)]);
                if let Some(ce) = color_expr {
                    cols.push(heatmap_color(eval_scalar(ce, scope)));
                }
            }
            if let Some(q) = prev {
                scope.syms.insert(var.clone(), q);
            } else {
                scope.syms.remove(var);
            }
            if cols.len() == pts.len() {
                pts.windows(2)
                    .enumerate()
                    .map(|(k, w)| WorldPrim::Polyline {
                        color: cols[k].clone(),
                        width: *width,
                        pts: vec![w[0], w[1]],
                        closed: false,
                        dashed: false,
                        fill_alpha: 0.0,
                        arrow_end: false,
                        arrow_start: false,
                    })
                    .collect()
            } else {
                vec![WorldPrim::Polyline {
                    color: color.clone(),
                    width: *width,
                    pts,
                    closed: *closed,
                    dashed: false,
                    fill_alpha: 0.0,
                    arrow_end: false,
                    arrow_start: false,
                }]
            }
        }
        SketchMark::Group {
            id,
            tab_id,
            visible_if,
            marks,
            modifiers,
            ..
        } => {
            if let Some(tid) = tab_id {
                if scope.active_tab.as_deref() != Some(tid.as_str()) {
                    return Vec::new();
                }
            }
            if let Some(vis) = visible_if {
                if eval_scalar(vis, scope) <= 0.0 {
                    return Vec::new();
                }
            }
            let out = eval_mark_list(marks, modifiers, scope, depth);
            if let Some(gid) = id {
                if let Some(bb) = prims_bbox(&out) {
                    scope.group_bboxes.insert(gid.clone(), bb);
                }
            }
            out
        }
    }
}

fn modifier_muted(m: &SketchModifier) -> bool {
    match m {
        SketchModifier::Array { muted, .. }
        | SketchModifier::Mirror { muted, .. }
        | SketchModifier::Transform { muted, .. }
        | SketchModifier::Stack { muted, .. }
        | SketchModifier::Trim { muted, .. }
        | SketchModifier::Colorize { muted, .. } => *muted,
    }
}

fn apply_post_modifiers(
    mut prims: Vec<WorldPrim>,
    modifiers: &[SketchModifier],
    scope: &mut SketchScope,
) -> Vec<WorldPrim> {
    for m in modifiers {
        if modifier_muted(m) {
            continue;
        }
        match m {
            SketchModifier::Mirror { axis, offset, .. } => {
                let off = offset.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0);
                let mut extra = Vec::new();
                if matches!(axis, SketchAxis::X | SketchAxis::Xy) {
                    extra.extend(mirror_prims(&prims, true, false, off));
                }
                if matches!(axis, SketchAxis::Y | SketchAxis::Xy) {
                    extra.extend(mirror_prims(&prims, false, true, off));
                }
                if matches!(axis, SketchAxis::Xy) {
                    extra.extend(mirror_prims(&prims, true, true, off));
                }
                prims.extend(extra);
            }
            SketchModifier::Transform {
                tx,
                ty,
                rot_deg,
                scale,
                ..
            } => {
                let dx = tx.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0);
                let dy = ty.as_ref().map(|e| eval_len(e, scope)).unwrap_or(0.0);
                let rad = rot_deg
                    .as_ref()
                    .map(|e| eval_scalar(e, scope).to_radians())
                    .unwrap_or(0.0);
                let sc = scale.as_ref().map(|e| eval_scalar(e, scope)).unwrap_or(1.0);
                transform_prims(&mut prims, dx, dy, rad, sc);
            }
            SketchModifier::Trim {
                progress, label, ..
            } => {
                let raw_p = eval_scalar(progress, scope);
                let frac = raw_p.clamp(0.0, 1.0);
                let lbl = label
                    .as_deref()
                    .map(|l| format_template(l, scope))
                    .unwrap_or_else(|| format!("{}%", (raw_p * 100.0).round() as i64));
                let mut next = Vec::with_capacity(prims.len() * 2);
                for p in prims {
                    if let WorldPrim::Polyline {
                        ref color,
                        width,
                        ref pts,
                        closed: false,
                        ..
                    } = p
                    {
                        if pts.len() >= 2 {
                            // Ghost target path
                            next.push(WorldPrim::Polyline {
                                color: COLOR_DIM.to_string(),
                                width: (width * 0.75).max(1.0),
                                pts: pts.clone(),
                                closed: false,
                                dashed: true,
                                fill_alpha: 0.0,
                                arrow_end: false,
                                arrow_start: false,
                            });
                            let (trimmed, stop_pt) = trim_polyline(pts, frac);
                            let col = if raw_p < 0.999 {
                                COLOR_FAIL.to_string()
                            } else {
                                color.clone()
                            };
                            next.push(WorldPrim::Polyline {
                                color: col.clone(),
                                width: width + 0.5,
                                pts: trimmed,
                                closed: false,
                                dashed: false,
                                fill_alpha: 0.0,
                                arrow_end: false,
                                arrow_start: false,
                            });
                            if raw_p < 0.999 {
                                next.push(WorldPrim::Stop {
                                    color: COLOR_FAIL.to_string(),
                                    x: stop_pt[0],
                                    y: stop_pt[1],
                                    label: format!("✕ {lbl}"),
                                });
                            }
                            continue;
                        }
                    }
                    next.push(p);
                }
                prims = next;
            }
            SketchModifier::Colorize { gate, heatmap, .. } => {
                let col_opt = if let Some(g) = gate {
                    gate_color(g, scope).map(str::to_string)
                } else {
                    heatmap.as_ref().map(|h| heatmap_color(eval_scalar(h, scope)))
                };
                if let Some(col) = col_opt {
                    for p in &mut prims {
                        set_prim_color(p, &col);
                    }
                }
            }
            SketchModifier::Array { .. } | SketchModifier::Stack { .. } => {}
        }
    }
    prims
}

fn trim_polyline(pts: &[[f64; 2]], frac: f64) -> (Vec<[f64; 2]>, [f64; 2]) {
    let mut seg_lens = Vec::with_capacity(pts.len().saturating_sub(1));
    let mut total = 0.0;
    for w in pts.windows(2) {
        let l = (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]);
        seg_lens.push(l);
        total += l;
    }
    let target = total * frac.clamp(0.0, 1.0);
    let mut out = vec![pts[0]];
    let mut acc = 0.0;
    for (idx, &l) in seg_lens.iter().enumerate() {
        if acc + l >= target && l > 1e-12 {
            let k = ((target - acc) / l).clamp(0.0, 1.0);
            let p0 = pts[idx];
            let p1 = pts[idx + 1];
            let stop = [p0[0] + (p1[0] - p0[0]) * k, p0[1] + (p1[1] - p0[1]) * k];
            out.push(stop);
            return (out, stop);
        }
        acc += l;
        out.push(pts[idx + 1]);
    }
    let last = *pts.last().unwrap_or(&pts[0]);
    (out, last)
}

fn transform_pt(p: [f64; 2], dx: f64, dy: f64, rad: f64, sc: f64) -> [f64; 2] {
    let (c, s) = (rad.cos(), rad.sin());
    let sx = p[0] * sc;
    let sy = p[1] * sc;
    [sx * c - sy * s + dx, sx * s + sy * c + dy]
}

fn transform_prims(prims: &mut [WorldPrim], dx: f64, dy: f64, rad: f64, sc: f64) {
    let has_rot = rad.abs() > 1e-9;
    for p in prims {
        match p {
            WorldPrim::Polyline { pts, .. } => {
                for pt in pts {
                    *pt = transform_pt(*pt, dx, dy, rad, sc);
                }
            }
            WorldPrim::Rect {
                color,
                width,
                x,
                y,
                w,
                h,
                dashed,
                fill_frac,
            } => {
                if has_rot {
                    let corners = [
                        [*x, *y],
                        [*x + *w, *y],
                        [*x + *w, *y + *h],
                        [*x, *y + *h],
                    ]
                    .map(|pt| transform_pt(pt, dx, dy, rad, sc))
                    .to_vec();
                    *p = WorldPrim::Polyline {
                        color: color.clone(),
                        width: *width,
                        pts: corners,
                        closed: true,
                        dashed: *dashed,
                        fill_alpha: *fill_frac * 0.25,
                        arrow_end: false,
                        arrow_start: false,
                    };
                } else {
                    *x = *x * sc + dx;
                    *y = *y * sc + dy;
                    *w *= sc;
                    *h *= sc;
                }
            }
            WorldPrim::Circle { cx, cy, r, .. } => {
                let np = transform_pt([*cx, *cy], dx, dy, rad, sc);
                *cx = np[0];
                *cy = np[1];
                *r *= sc.abs();
            }
            WorldPrim::Arc {
                cx,
                cy,
                r,
                start_rad,
                end_rad,
                ..
            } => {
                let np = transform_pt([*cx, *cy], dx, dy, rad, sc);
                *cx = np[0];
                *cy = np[1];
                *r *= sc.abs();
                *start_rad += rad;
                *end_rad += rad;
            }
            WorldPrim::Text { x, y, .. } | WorldPrim::Stop { x, y, .. } => {
                let np = transform_pt([*x, *y], dx, dy, rad, sc);
                *x = np[0];
                *y = np[1];
            }
            WorldPrim::Dim { x1, y1, x2, y2, .. } => {
                let a = transform_pt([*x1, *y1], dx, dy, rad, sc);
                let b = transform_pt([*x2, *y2], dx, dy, rad, sc);
                *x1 = a[0];
                *y1 = a[1];
                *x2 = b[0];
                *y2 = b[1];
            }
        }
    }
}

fn mirror_prims(prims: &[WorldPrim], mx: bool, my: bool, off: f64) -> Vec<WorldPrim> {
    let mp = |pt: [f64; 2]| -> [f64; 2] {
        [
            if mx { 2.0 * off - pt[0] } else { pt[0] },
            if my { 2.0 * off - pt[1] } else { pt[1] },
        ]
    };
    prims
        .iter()
        .filter_map(|p| match p {
            WorldPrim::Polyline {
                color,
                width,
                pts,
                closed,
                dashed,
                fill_alpha,
                arrow_end,
                arrow_start,
            } => Some(WorldPrim::Polyline {
                color: color.clone(),
                width: *width,
                pts: pts.iter().map(|&pt| mp(pt)).collect(),
                closed: *closed,
                dashed: *dashed,
                fill_alpha: *fill_alpha,
                arrow_end: *arrow_end,
                arrow_start: *arrow_start,
            }),
            WorldPrim::Rect {
                color,
                width,
                x,
                y,
                w,
                h,
                dashed,
                fill_frac,
            } => {
                let nx = if mx { 2.0 * off - (*x + *w) } else { *x };
                let ny = if my { 2.0 * off - (*y + *h) } else { *y };
                Some(WorldPrim::Rect {
                    color: color.clone(),
                    width: *width,
                    x: nx,
                    y: ny,
                    w: *w,
                    h: *h,
                    dashed: *dashed,
                    fill_frac: *fill_frac,
                })
            }
            WorldPrim::Circle {
                color,
                width,
                cx,
                cy,
                r,
                dashed,
                fill_alpha,
            } => {
                let c = mp([*cx, *cy]);
                Some(WorldPrim::Circle {
                    color: color.clone(),
                    width: *width,
                    cx: c[0],
                    cy: c[1],
                    r: *r,
                    dashed: *dashed,
                    fill_alpha: *fill_alpha,
                })
            }
            WorldPrim::Arc {
                color,
                width,
                cx,
                cy,
                r,
                start_rad,
                end_rad,
                dashed,
            } => {
                let c = mp([*cx, *cy]);
                Some(WorldPrim::Arc {
                    color: color.clone(),
                    width: *width,
                    cx: c[0],
                    cy: c[1],
                    r: *r,
                    start_rad: *start_rad,
                    end_rad: *end_rad,
                    dashed: *dashed,
                })
            }
            WorldPrim::Text { .. } | WorldPrim::Dim { .. } | WorldPrim::Stop { .. } => None,
        })
        .collect()
}

fn apply_inactive_style(prims: &mut Vec<WorldPrim>, style: SketchInactiveStyle) {
    let col = match style {
        SketchInactiveStyle::Fault => COLOR_FAIL,
        SketchInactiveStyle::Dimmed => COLOR_DIM,
        SketchInactiveStyle::Hidden => {
            prims.clear();
            return;
        }
    };
    for p in prims.iter_mut() {
        set_prim_color(p, col);
        match p {
            WorldPrim::Polyline { dashed, .. }
            | WorldPrim::Rect { dashed, .. }
            | WorldPrim::Circle { dashed, .. }
            | WorldPrim::Arc { dashed, .. } => *dashed = true,
            _ => {}
        }
    }
}

fn set_prim_color(p: &mut WorldPrim, col: &str) {
    match p {
        WorldPrim::Polyline { color, .. }
        | WorldPrim::Rect { color, .. }
        | WorldPrim::Circle { color, .. }
        | WorldPrim::Arc { color, .. }
        | WorldPrim::Text { color, .. }
        | WorldPrim::Dim { color, .. }
        | WorldPrim::Stop { color, .. } => *color = col.to_string(),
    }
}

fn union_bb(a: [f64; 4], b: [f64; 4]) -> [f64; 4] {
    [
        a[0].min(b[0]),
        a[1].min(b[1]),
        a[2].max(b[2]),
        a[3].max(b[3]),
    ]
}

fn prims_bbox(prims: &[WorldPrim]) -> Option<[f64; 4]> {
    let mut bb = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    let mut any = false;
    let mut inc = |x: f64, y: f64| {
        if x.is_finite() && y.is_finite() {
            bb[0] = bb[0].min(x);
            bb[1] = bb[1].min(y);
            bb[2] = bb[2].max(x);
            bb[3] = bb[3].max(y);
            any = true;
        }
    };
    for p in prims {
        match p {
            WorldPrim::Polyline { pts, .. } => {
                for &[x, y] in pts {
                    inc(x, y);
                }
            }
            WorldPrim::Rect { x, y, w, h, .. } => {
                inc(*x, *y);
                inc(*x + *w, *y + *h);
            }
            WorldPrim::Circle { cx, cy, r, .. } | WorldPrim::Arc { cx, cy, r, .. } => {
                inc(*cx - *r, *cy - *r);
                inc(*cx + *r, *cy + *r);
            }
            WorldPrim::Text { x, y, .. } | WorldPrim::Stop { x, y, .. } => inc(*x, *y),
            WorldPrim::Dim { x1, y1, x2, y2, .. } => {
                inc(*x1, *y1);
                inc(*x2, *y2);
            }
        }
    }
    any.then_some(bb)
}

fn eval_handles(
    doc: &Document,
    internal: &InternalEval,
    handles: &[SketchHandle],
    scope: &mut SketchScope,
) -> Vec<(EvaluatedSketchHandle, f64, f64)> {
    let mut out = Vec::new();
    for h in handles {
        let Some(target) = doc.cards.get(&h.card_id) else {
            continue;
        };
        if target.muted {
            continue;
        }
        let hx = eval_len(&h.u, scope);
        let hy = eval_len(&h.v, scope);
        if h.symbol == "count" {
            let val = target.count;
            out.push((
                EvaluatedSketchHandle {
                    id: h.id.clone(),
                    u: hx,
                    v: hy,
                    axis: h.axis,
                    card_id: h.card_id.clone(),
                    symbol: h.symbol.clone(),
                    label: h.label.clone().unwrap_or_else(|| target.name.clone()),
                    value: val,
                    unit: "×".to_string(),
                    sensitivity: h.sensitivity.unwrap_or(6.0),
                },
                hx,
                hy,
            ));
            continue;
        }
        if target
            .model
            .as_ref()
            .and_then(|m| m.symbols.get(&h.symbol))
            .is_some_and(|meta| meta.lock == SymbolLock::Sacred)
        {
            continue;
        }
        let Some(se) = internal
            .snapshot
            .cards
            .get(&h.card_id)
            .and_then(|ce| ce.symbols.get(&h.symbol))
        else {
            continue;
        };
        let (val, unit) = match &se.value {
            Value::Scalar { value, unit, .. } => (*value, unit.clone()),
            Value::Ensemble { nominal, unit, .. } => (*nominal, unit.clone()),
            _ => continue,
        };
        if !val.is_finite() {
            continue;
        }
        let sens = h
            .sensitivity
            .unwrap_or_else(|| (val.abs() * 1.5).max(1.0));
        out.push((
            EvaluatedSketchHandle {
                id: h.id.clone(),
                u: hx,
                v: hy,
                axis: h.axis,
                card_id: h.card_id.clone(),
                symbol: h.symbol.clone(),
                label: h.label.clone().unwrap_or_else(|| h.symbol.clone()),
                value: val,
                unit,
                sensitivity: sens,
            },
            hx,
            hy,
        ));
    }
    out
}

fn project_world(
    world: Vec<WorldPrim>,
    world_handles: Vec<(EvaluatedSketchHandle, f64, f64)>,
    frame: Option<&SketchFrame>,
    errors: Vec<String>,
    warnings: Vec<String>,
) -> EvaluatedSketch {
    let bbox = prims_bbox(&world);
    let (px, py, sr, unit) = if let Some(f) = frame {
        let bb = f
            .fixed_bounds
            .or(bbox)
            .unwrap_or([0.0, 0.0, 1.0, 1.0]);
        let dx = (bb[2] - bb[0]).max(1e-9);
        let dy = (bb[3] - bb[1]).max(1e-9);
        let pad = f.pad.clamp(0.02, 0.35);
        let span = 1.0 - 2.0 * pad;
        let (sx, sy) = if f.aspect_lock {
            let s = span / dx.max(dy);
            (s, s)
        } else {
            (span / dx, span / dy)
        };
        let cx = (bb[0] + bb[2]) * 0.5;
        let cy = (bb[1] + bb[3]) * 0.5;
        let y_up = f.y_up;
        (
            Box::new(move |x: f64| 0.5 + (x - cx) * sx) as Box<dyn Fn(f64) -> f64>,
            Box::new(move |y: f64| {
                if y_up {
                    0.5 - (y - cy) * sy
                } else {
                    0.5 + (y - cy) * sy
                }
            }) as Box<dyn Fn(f64) -> f64>,
            sx.min(sy),
            (!f.unit.is_empty()).then(|| f.unit.clone()),
        )
    } else {
        (
            Box::new(|x: f64| x) as Box<dyn Fn(f64) -> f64>,
            Box::new(|y: f64| y) as Box<dyn Fn(f64) -> f64>,
            1.0,
            None,
        )
    };

    let primitives = world
        .into_iter()
        .map(|p| match p {
            WorldPrim::Polyline {
                color,
                width,
                pts,
                closed,
                dashed,
                fill_alpha,
                arrow_end,
                arrow_start,
            } => EvaluatedPrimitive::Polyline {
                color,
                width,
                points: pts.into_iter().map(|[x, y]| [px(x), py(y)]).collect(),
                closed,
                dashed,
                fill_alpha,
                arrow_end,
                arrow_start,
            },
            WorldPrim::Rect {
                color,
                width,
                x,
                y,
                w,
                h,
                dashed,
                fill_frac,
            } => {
                let x0 = px(x);
                let x1 = px(x + w);
                let y0 = py(y);
                let y1 = py(y + h);
                EvaluatedPrimitive::Rect {
                    color,
                    width,
                    u: x0.min(x1),
                    v: y0.min(y1),
                    w: (x1 - x0).abs(),
                    h: (y1 - y0).abs(),
                    dashed,
                    fill_frac,
                }
            }
            WorldPrim::Circle {
                color,
                width,
                cx,
                cy,
                r,
                dashed,
                fill_alpha,
            } => EvaluatedPrimitive::Circle {
                color,
                width,
                cu: px(cx),
                cv: py(cy),
                r_iso: (r * sr).abs(),
                dashed,
                fill_alpha,
            },
            WorldPrim::Arc {
                color,
                width,
                cx,
                cy,
                r,
                start_rad,
                end_rad,
                dashed,
            } => EvaluatedPrimitive::Arc {
                color,
                width,
                cu: px(cx),
                cv: py(cy),
                r_iso: (r * sr).abs(),
                start_rad,
                end_rad,
                dashed,
            },
            WorldPrim::Text { color, x, y, text } => EvaluatedPrimitive::Text {
                color,
                u: px(x),
                v: py(y),
                text,
            },
            WorldPrim::Dim {
                color,
                x1,
                y1,
                x2,
                y2,
                label,
                uncertainty_frac,
            } => EvaluatedPrimitive::DimCallout {
                color,
                u1: px(x1),
                v1: py(y1),
                u2: px(x2),
                v2: py(y2),
                label,
                uncertainty_frac,
            },
            WorldPrim::Stop { color, x, y, label } => EvaluatedPrimitive::StopMarker {
                color,
                u: px(x),
                v: py(y),
                label,
            },
        })
        .collect();

    let handles = world_handles
        .into_iter()
        .map(|(mut h, hx, hy)| {
            h.u = px(hx);
            h.v = py(hy);
            h
        })
        .collect();

    EvaluatedSketch {
        primitives,
        handles,
        bbox,
        unit,
        errors,
        warnings,
    }
}

fn save_loop_vars(scope: &SketchScope) -> Vec<(&'static str, Option<Quantity>)> {
    ["i", "n", "t", "ix", "iy", "tx", "ty"]
        .into_iter()
        .map(|k| (k, scope.syms.get(k).cloned()))
        .collect()
}

fn restore_loop_vars(scope: &mut SketchScope, saved: Vec<(&'static str, Option<Quantity>)>) {
    for (k, v) in saved {
        if let Some(q) = v {
            scope.syms.insert(k.to_string(), q);
        } else {
            scope.syms.remove(k);
        }
    }
}
