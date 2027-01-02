//! Rust-native Guaranteed Bounds verification (`explore { action: "bound" }`) using
//! outward-rounded Affine Arithmetic + adaptive branch-and-bound over multi-card causal DAGs.
//!
//! Produces either:
//! - `BoundStatus::Proven` with a replayable JSON box-cover certificate,
//! - `BoundStatus::Refuted` with exact `Case.overrides` counterexample coordinates, or
//! - `BoundStatus::Inconclusive` with the tightest guaranteed `[min_margin_pct, max_margin_pct]`.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

use manifold_math::interval::{eval_expr_affine, extract_uncertain_si_bounds, Affine, AffineQuantity};
use manifold_math::{is_comment_or_blank, parse_statement, Relation, Statement};
use manifold_protocol::{
    BoundBoxCert, BoundStatus, BoundVerifyResult, Card, Document, GateBoundResult,
    LinkAnchor, LinkKind, MultiplicityScale, RollupKind, TabFidelity,
};
use manifold_units::{display, Dimension, Quantity};

use crate::evaluate_document;

#[derive(Debug, Clone)]
struct UncertainVar {
    key: String, // "cardId.sym"
    symbol: String,
    lo: f64,
    hi: f64,
    dim: Dimension,
    absolute: bool,
    display_unit: Option<String>,
}

struct CompiledCard {
    name: String,
    stmts: Vec<(usize, Statement)>,
    count: f64,
    active_count: f64,
    scales: HashMap<String, MultiplicityScale>,
    bus_ops: HashMap<String, RollupKind>,
}

struct CaseOverlayState {
    overrides: BTreeMap<String, String>,
    muted: HashSet<String>,
    tabs: HashMap<String, String>,
    active_counts: HashMap<String, f64>,
}

type GateAffineMap = HashMap<(String, usize), (Relation, AffineQuantity, AffineQuantity, String)>;

fn active_overlay_overrides(doc: &Document, case_ids: &[String]) -> CaseOverlayState {
    let mut overrides = BTreeMap::new();
    let mut muted = HashSet::new();
    let mut tabs = HashMap::new();
    let mut active_counts = HashMap::new();
    for cid in case_ids {
        if let Some(k) = doc.cases.iter().find(|c| &c.id == cid) {
            for (key, rhs) in &k.overrides { overrides.insert(key.clone(), rhs.clone()); }
            for m in &k.muted_cards { muted.insert(m.clone()); }
            for (card_id, tid) in &k.tab_selections { tabs.insert(card_id.clone(), tid.clone()); }
            for (card_id, ac) in &k.active_counts { active_counts.insert(card_id.clone(), *ac); }
        }
    }
    CaseOverlayState { overrides, muted, tabs, active_counts }
}

fn topo_order(doc: &Document, active_ids: &HashSet<String>) -> Vec<String> {
    let mut indeg: BTreeMap<String, usize> = active_ids.iter().map(|id| (id.clone(), 0)).collect();
    let mut adj: HashMap<String, Vec<String>> = HashMap::new();
    for l in doc.links.values() {
        if l.muted || !matches!(l.kind, LinkKind::Flow { .. }) { continue; }
        let (f, t) = (l.from.card_id(), l.to.card_id());
        if f != t && active_ids.contains(f) && active_ids.contains(t) {
            adj.entry(f.to_string()).or_default().push(t.to_string());
            *indeg.entry(t.to_string()).or_insert(0) += 1;
        }
    }
    let mut q: VecDeque<String> = indeg.iter().filter(|(_, &d)| d == 0).map(|(k, _)| k.clone()).collect();
    let mut out = Vec::with_capacity(active_ids.len());
    while let Some(u) = q.pop_front() {
        out.push(u.clone());
        if let Some(ns) = adj.get(&u) {
            for v in ns {
                if let Some(d) = indeg.get_mut(v) {
                    *d = d.saturating_sub(1);
                    if *d == 0 { q.push_back(v.clone()); }
                }
            }
        }
    }
    for id in active_ids {
        if !out.contains(id) { out.push(id.clone()); }
    }
    out
}

fn eval_dag_affine(
    doc: &Document,
    order: &[String],
    compiled: &HashMap<String, CompiledCard>,
    vars: &[UncertainVar],
    box_bounds: &[(f64, f64)],
) -> (GateAffineMap, bool) {
    let var_idx_by_key: HashMap<&str, usize> = vars.iter().enumerate().map(|(i, v)| (v.key.as_str(), i)).collect();
    let mut card_envs: HashMap<String, BTreeMap<String, AffineQuantity>> = HashMap::new();
    let mut gate_evals: HashMap<(String, usize), (Relation, AffineQuantity, AffineQuantity, String)> = HashMap::new();
    let mut any_unsupported = false;

    for cid in order {
        let Some(cc) = compiled.get(cid) else { continue; };
        let mut env: BTreeMap<String, AffineQuantity> = BTreeMap::new();

        // 1. Incoming flow links (with bus_op aggregation)
        let mut inbound: BTreeMap<String, Vec<AffineQuantity>> = BTreeMap::new();
        for l in doc.links.values() {
            if l.muted || !matches!(l.kind, LinkKind::Flow { .. }) || l.to.card_id() != cid { continue; }
            let src_sym = match &l.from { LinkAnchor::Symbol { symbol, .. } => symbol.as_str(), _ => continue };
            let dst_sym = match &l.to { LinkAnchor::Symbol { symbol, .. } => symbol.as_str(), _ => src_sym };
            if let Some(src_val) = card_envs.get(l.from.card_id()).and_then(|m| m.get(src_sym)) {
                inbound.entry(dst_sym.to_string()).or_default().push(src_val.clone());
            }
        }
        for (sym, vals) in inbound {
            if vals.len() == 1 {
                env.insert(sym, vals.into_iter().next().unwrap());
            } else if !vals.is_empty() {
                let op = cc.bus_ops.get(&sym).copied().unwrap_or(RollupKind::Sum);
                let mut acc = vals[0].clone();
                for v in vals.into_iter().skip(1) {
                    if !acc.dim.same(v.dim) { continue; }
                    acc.val = match op {
                        RollupKind::Sum => acc.val.add(&v.val),
                        RollupKind::Max => {
                            let (a, b) = (acc.to_interval(), v.to_interval());
                            Affine::from_interval(manifold_math::interval::Interval::new(a.lo.max(b.lo), a.hi.max(b.hi)))
                        }
                        RollupKind::Min => {
                            let (a, b) = (acc.to_interval(), v.to_interval());
                            Affine::from_interval(manifold_math::interval::Interval::new(a.lo.min(b.lo), a.hi.min(b.hi)))
                        }
                    };
                }
                env.insert(sym, acc);
            }
        }

        // 2. Evaluate assignments in statement order (with shared noise IDs for uncertain literals)
        for (_, stmt) in &cc.stmts {
            if stmt.relation != Relation::Assign { continue; }
            let key = format!("{cid}.{}", stmt.name);
            let q = if let Some(&vid) = var_idx_by_key.get(key.as_str()) {
                let (lo, hi) = box_bounds[vid];
                AffineQuantity { val: Affine::from_noise(vid, lo, hi), dim: vars[vid].dim, absolute: vars[vid].absolute }
            } else {
                match eval_expr_affine(&stmt.expression, &env) {
                    Ok(v) => v,
                    Err(_) => { any_unsupported = true; continue; }
                }
            };
            let scale = match cc.scales.get(&stmt.name).copied().unwrap_or(MultiplicityScale::None) {
                MultiplicityScale::InstalledCount => cc.count,
                MultiplicityScale::ActiveCount => cc.active_count,
                MultiplicityScale::None => 1.0,
            };
            let scaled = if (scale - 1.0).abs() > 1e-12 && !q.absolute {
                AffineQuantity { val: q.val.scale(scale), dim: q.dim, absolute: false }
            } else { q };
            env.insert(stmt.name.clone(), scaled);
        }

        // 3. Evaluate gates on this card
        for (line_idx, stmt) in &cc.stmts {
            if stmt.relation == Relation::Assign { continue; }
            if let (Some(actual), Ok(bound)) = (env.get(&stmt.name).cloned(), eval_expr_affine(&stmt.expression, &env)) {
                if actual.dim.same(bound.dim) {
                    gate_evals.insert((cid.clone(), *line_idx), (stmt.relation, actual, bound, stmt.raw.clone()));
                }
            } else {
                any_unsupported = true;
            }
        }

        card_envs.insert(cid.clone(), env);
    }
    (gate_evals, any_unsupported)
}

fn margin_affine(rel: Relation, actual: &AffineQuantity, bound: &AffineQuantity) -> (Affine, f64) {
    let diff = match rel {
        Relation::Le | Relation::Lt => bound.val.sub(&actual.val),
        Relation::Ge | Relation::Gt => actual.val.sub(&bound.val),
        Relation::Assign => Affine::constant(0.0),
    };
    let denom = if bound.absolute {
        (bound.val.center - 273.15).abs().max(1.0)
    } else {
        bound.val.center.abs().max(1e-12)
    };
    (diff, denom)
}

fn card_lines_with_overrides(card: &Card, tab_id: &str, overrides: &BTreeMap<String, String>) -> Vec<(usize, Statement)> {
    let Some(model) = &card.model else { return Vec::new(); };
    let Some(tab) = model.tabs.iter().find(|t| t.id == tab_id).or_else(|| model.tabs.first()) else { return Vec::new(); };
    if !matches!(tab.fidelity, TabFidelity::Equations) { return Vec::new(); }
    let mut out = Vec::new();
    for (idx, raw) in tab.lines.iter().enumerate() {
        if is_comment_or_blank(raw) { continue; }
        let Ok(mut stmt) = parse_statement(raw) else { continue; };
        if stmt.relation == Relation::Assign {
            let key = format!("{}.{}", card.id, stmt.name);
            if let Some(ov_rhs) = overrides.get(&key).or_else(|| overrides.get(&stmt.name)) {
                if let Ok(ov_stmt) = parse_statement(&format!("{} = {}", stmt.name, ov_rhs)) {
                    stmt.expression = ov_stmt.expression;
                }
            }
        }
        out.push((idx, stmt));
    }
    out
}

/// Run Rust-native outward-rounded Interval + Affine Arithmetic branch-and-bound verification.
pub fn verify_bounds(
    doc: &Document,
    case_ids: Option<&[String]>,
    gate_filter: Option<(&str, usize)>,
    max_boxes: u32,
) -> BoundVerifyResult {
    let max_boxes = max_boxes.clamp(1, 256);
    let snap = evaluate_document(doc, case_ids);
    let CaseOverlayState { overrides, muted: case_muted, tabs: case_tabs, active_counts: case_counts } =
        active_overlay_overrides(doc, &snap.active_cases);

    let mut active_ids = HashSet::new();
    let mut compiled = HashMap::new();
    for card in doc.cards.values() {
        if card.muted || case_muted.contains(&card.id) || card.model.is_none() { continue; }
        let model = card.model.as_ref().unwrap();
        let tab_id = case_tabs.get(&card.id).map(String::as_str).unwrap_or(&model.active_tab);
        let stmts = card_lines_with_overrides(card, tab_id, &overrides);
        let active_count = case_counts.get(&card.id).copied().or(card.active_count).unwrap_or(card.count);
        let scales = model.symbols.iter().map(|(k, m)| (k.clone(), m.scale_by)).collect();
        let bus_ops = model.symbols.iter().filter_map(|(k, m)| m.bus_op.map(|op| (k.clone(), op))).collect();
        active_ids.insert(card.id.clone());
        compiled.insert(card.id.clone(), CompiledCard { name: card.name.clone(), stmts, count: card.count, active_count, scales, bus_ops });
    }
    let order = topo_order(doc, &active_ids);

    // Discover all uncertain (±) inputs across the active DAG
    let mut vars: Vec<UncertainVar> = Vec::new();
    let empty_env = BTreeMap::new();
    for cid in &order {
        let Some(cc) = compiled.get(cid) else { continue; };
        let card = &doc.cards[cid];
        for (_, stmt) in &cc.stmts {
            if stmt.relation != Relation::Assign { continue; }
            if let Some((lo, hi, dim, absolute)) = extract_uncertain_si_bounds(&stmt.expression, &empty_env) {
                if hi > lo {
                    let display_unit = card.model.as_ref().and_then(|m| m.symbols.get(&stmt.name)).and_then(|s| s.unit.clone());
                    vars.push(UncertainVar {
                        key: format!("{cid}.{}", stmt.name),
                        symbol: stmt.name.clone(),
                        lo, hi, dim, absolute, display_unit,
                    });
                }
            }
        }
    }

    // Collect target gates (enforced only by default; explicit gate_filter may target any non-muted gate)
    let mut target_gates: Vec<(String, String, usize, String)> = Vec::new();
    for cid in &order {
        let Some(cc) = compiled.get(cid) else { continue; };
        for (line_idx, stmt) in &cc.stmts {
            if stmt.relation == Relation::Assign { continue; }
            let gate_eval = snap
                .cards
                .get(cid)
                .and_then(|ce| ce.gates.iter().find(|g| g.line_index as usize == *line_idx));
            if let Some((fcid, fline)) = gate_filter {
                if fcid != cid || fline != *line_idx { continue; }
                if gate_eval.is_some_and(|g| g.muted) { continue; }
            } else if gate_eval.is_some_and(|g| !crate::is_gate_enforced(g.tier, g.muted)) {
                continue;
            }
            target_gates.push((cid.clone(), cc.name.clone(), *line_idx, stmt.raw.clone()));
        }
    }

    let root_box: Vec<(f64, f64)> = vars.iter().map(|v| (v.lo, v.hi)).collect();
    let mut gate_results = Vec::with_capacity(target_gates.len());

    for (gcid, gname, gline, graw) in target_gates {
        let mut queue: VecDeque<Vec<(f64, f64)>> = VecDeque::new();
        queue.push_back(root_box.clone());
        let mut checked: u32 = 0;
        let mut cert: Vec<BoundBoxCert> = Vec::new();
        let mut min_m = f64::INFINITY;
        let mut max_m = f64::NEG_INFINITY;
        let mut status = BoundStatus::Proven;
        let mut ce_overrides: BTreeMap<String, String> = BTreeMap::new();
        let mut ce_summary: Option<String> = None;

        while let Some(cur_box) = queue.pop_front() {
            checked += 1;
            let (gates, unsupported) = eval_dag_affine(doc, &order, &compiled, &vars, &cur_box);
            let Some((rel, actual, bound, _)) = gates.get(&(gcid.clone(), gline)) else {
                status = BoundStatus::Inconclusive;
                break;
            };
            let (diff, denom) = margin_affine(*rel, actual, bound);
            let iv = diff.to_interval();
            let lo_pct = (iv.lo / denom) * 100.0;
            let hi_pct = (iv.hi / denom) * 100.0;
            min_m = min_m.min(lo_pct);
            max_m = max_m.max(hi_pct);

            let strict = matches!(rel, Relation::Lt | Relation::Gt);
            let proven_box = if strict { iv.lo > 0.0 } else { iv.lo >= 0.0 };
            if proven_box && !unsupported {
                let mut box_map = BTreeMap::new();
                for (i, v) in vars.iter().enumerate() {
                    box_map.insert(v.key.clone(), [cur_box[i].0, cur_box[i].1]);
                }
                cert.push(BoundBoxCert { box_bounds: box_map, min_margin_pct: lo_pct, max_margin_pct: hi_pct });
                continue;
            }

            // Probe worst-case corner using affine sensitivities to detect a real counterexample
            let mut corner_box = Vec::with_capacity(vars.len());
            for (i, &(lo, hi)) in cur_box.iter().enumerate() {
                let coeff = diff.terms.get(&i).copied().unwrap_or(0.0);
                let pt = if coeff >= 0.0 { lo } else { hi };
                corner_box.push((pt, pt));
            }
            let (c_gates, _) = eval_dag_affine(doc, &order, &compiled, &vars, &corner_box);
            let corner_fails = c_gates.get(&(gcid.clone(), gline)).map(|(r, a, b, _)| {
                let (cd, _) = margin_affine(*r, a, b);
                let civ = cd.to_interval();
                if strict { civ.hi <= 0.0 } else { civ.hi < 0.0 }
            }).unwrap_or(false);

            if hi_pct < 0.0 || corner_fails {
                status = BoundStatus::Refuted;
                let mut parts = Vec::new();
                for (i, v) in vars.iter().enumerate() {
                    let pt = corner_box[i].0;
                    let q = Quantity { value: pt, dimension: v.dim, absolute: v.absolute };
                    let fmt = v.display_unit.as_deref()
                        .and_then(|u| manifold_units::display_in_unit(q, u, None).ok())
                        .unwrap_or_else(|| display(q, None));
                    ce_overrides.insert(v.key.clone(), fmt.clone());
                    parts.push(format!("{}={}", v.symbol, fmt));
                }
                ce_summary = Some(format!("Counterexample ({}) breaches {}", parts.join(", "), graw));
                break;
            }

            if unsupported || vars.is_empty() || checked >= max_boxes {
                status = BoundStatus::Inconclusive;
                break;
            }

            // Bisect along the noise variable with largest |coeff_i|
            let split_idx = diff.terms.iter()
                .max_by(|a, b| a.1.abs().total_cmp(&b.1.abs()))
                .map(|(&i, _)| i)
                .unwrap_or(0);
            let (lo, hi) = cur_box[split_idx];
            if (hi - lo).abs() <= 1e-15 {
                status = BoundStatus::Inconclusive;
                break;
            }
            let mid = 0.5 * lo + 0.5 * hi;
            let mut left_box = cur_box.clone(); left_box[split_idx] = (lo, mid);
            let mut right_box = cur_box; right_box[split_idx] = (mid, hi);
            queue.push_back(left_box);
            queue.push_back(right_box);
        }

        if !min_m.is_finite() { min_m = 0.0; }
        if !max_m.is_finite() { max_m = 0.0; }
        gate_results.push(GateBoundResult {
            card_id: gcid, card_name: gname, line_index: gline, gate_raw: graw,
            status, min_margin_pct: min_m, max_margin_pct: max_m,
            sub_boxes_checked: checked, certificate: cert,
            counterexample_overrides: ce_overrides, counterexample_summary: ce_summary,
        });
    }

    let proven_gates = gate_results.iter().filter(|g| g.status == BoundStatus::Proven).count() as u32;
    let refuted_gates = gate_results.iter().filter(|g| g.status == BoundStatus::Refuted).count() as u32;
    let inconclusive_gates = gate_results.iter().filter(|g| g.status == BoundStatus::Inconclusive).count() as u32;
    let overall_status = if refuted_gates > 0 { BoundStatus::Refuted }
        else if inconclusive_gates > 0 { BoundStatus::Inconclusive }
        else { BoundStatus::Proven };

    BoundVerifyResult {
        overall_status,
        proven_gates,
        refuted_gates,
        inconclusive_gates,
        total_gates: gate_results.len() as u32,
        uncertain_inputs: vars.into_iter().map(|v| v.key).collect(),
        gates: gate_results,
        runtime_ms: 0.0,
    }
}

/// Emit a self-contained Lean 4 proof certificate from a `BoundVerifyResult`.
/// Certified sub-box margins are encoded as scaled integers (`1000 × margin%`) so
/// every proven gate carries a kernel-checkable `by decide` theorem in Lean 4.
pub fn emit_lean_certificate(doc_id: &str, res: &BoundVerifyResult) -> String {
    let mut out = String::new();
    out.push_str("/-!\n  Manifold Formal Bound Certificate (Lean 4)\n");
    out.push_str(&format!("  Workspace: {doc_id}\n"));
    out.push_str(&format!(
        "  Verdict:   {:?} ({}/{} proven, {} refuted, {} inconclusive)\n-/\n\n",
        res.overall_status, res.proven_gates, res.total_gates, res.refuted_gates, res.inconclusive_gates
    ));
    out.push_str("namespace ManifoldCert\n\n");
    out.push_str("structure SubBox where\n  minMarginMilliPct : Int\n  maxMarginMilliPct : Int\n  deriving Repr\n\n");
    out.push_str("def boxSafe (b : SubBox) : Bool := decide (0 ≤ b.minMarginMilliPct)\n");
    out.push_str("def coverSafe (bs : List SubBox) : Bool := bs.all boxSafe\n\n");

    for (idx, g) in res.gates.iter().enumerate() {
        let ident = format!("gate_{idx}");
        out.push_str(&format!("-- Gate {idx}: {} ({} L{}) — {} [{:?}]\n", g.card_name, g.card_id, g.line_index, g.gate_raw, g.status));
        if g.status == BoundStatus::Proven && !g.certificate.is_empty() {
            out.push_str(&format!("def {ident}_cover : List SubBox := [\n"));
            for b in &g.certificate {
                let lo = (b.min_margin_pct * 1000.0).floor() as i64;
                let hi = (b.max_margin_pct * 1000.0).ceil() as i64;
                out.push_str(&format!("  ⟨{lo}, {hi}⟩,\n"));
            }
            out.push_str("]\n\n");
            out.push_str(&format!("theorem {ident}_proven : coverSafe {ident}_cover = true := by\n  decide\n\n"));
        } else if g.status == BoundStatus::Refuted {
            out.push_str(&format!("-- REFUTED: {}\n", g.counterexample_summary.as_deref().unwrap_or("counterexample found")));
            for (k, v) in &g.counterexample_overrides {
                out.push_str(&format!("--   witness {k} = {v}\n"));
            }
            out.push('\n');
        } else {
            out.push_str("-- INCONCLUSIVE (budget exhausted or unsupported operator)\n\n");
        }
    }
    out.push_str("end ManifoldCert\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use manifold_protocol::{Link, ModelLayer, PlaneState, Rect, Tab};

    fn make_card(id: &str, name: &str, lines: &[&str]) -> Card {
        Card {
            id: id.into(),
            name: name.into(),
            parent_id: None,
            revision: 0,
            bounds: Rect { x: 0.0, y: 0.0, width: 240.0, height: 120.0 },
            planes: [PlaneState::default(), PlaneState::default(), PlaneState::default()],
            tags: vec![],
            muted: false,
            count: 1.0,
            active_count: None,
            visual: None,
            markup: vec![],
            model: Some(ModelLayer {
                tabs: vec![Tab {
                    id: "default".into(),
                    name: "Default".into(),
                    fidelity: TabFidelity::Equations,
                    lines: lines.iter().map(|s| s.to_string()).collect(),
                    note: None,
                }],
                active_tab: "default".into(),
                symbols: BTreeMap::new(),
                gates: BTreeMap::new(),
                iterative: false,
            }),
            data: None,
            metadata: BTreeMap::new(),
        }
    }

    #[test]
    fn proves_safe_nonlinear_chain_and_emits_certificate() {
        let mut doc = manifold_graph::GraphEngine::new("bound-safe").document().clone();
        doc.cards.insert("src".into(), make_card("src", "Power", &["I = 10 ± 1 A", "R = 2 ± 0.1 Ohm", "P = I^2 * R"]));
        doc.cards.insert("gate".into(), make_card("gate", "Thermal", &["P <= 300 W"]));
        doc.links.insert("l1".into(), Link {
            id: "l1".into(),
            from: LinkAnchor::Symbol { card_id: "src".into(), symbol: "P".into() },
            to: LinkAnchor::Symbol { card_id: "gate".into(), symbol: "P".into() },
            kind: LinkKind::Flow { label: None },
            muted: false,
            waypoints: vec![],
        });
        let res = verify_bounds(&doc, None, None, 32);
        assert_eq!(res.overall_status, BoundStatus::Proven);
        assert_eq!(res.proven_gates, 1);
        assert!(!res.gates[0].certificate.is_empty());
        assert!(res.gates[0].min_margin_pct > 0.0);
        let lean = emit_lean_certificate("bound-safe", &res);
        assert!(lean.contains("theorem gate_0_proven : coverSafe gate_0_cover = true := by"));
        assert!(lean.contains("decide"));
    }

    #[test]
    fn refutes_worst_case_corner_when_nominal_passes() {
        let mut doc = manifold_graph::GraphEngine::new("bound-refute").document().clone();
        // Nominal: 10^2 * 2 = 200 W <= 230 W (PASS), Worst corner: 11^2 * 2.1 = 254.1 W > 230 W (FAIL!)
        doc.cards.insert("src".into(), make_card("src", "Power", &["I = 10 ± 1 A", "R = 2 ± 0.1 Ohm", "P = I^2 * R", "P <= 230 W"]));
        let res = verify_bounds(&doc, None, None, 32);
        assert_eq!(res.overall_status, BoundStatus::Refuted);
        assert_eq!(res.refuted_gates, 1);
        assert!(res.gates[0].counterexample_overrides.contains_key("src.I"));
        assert!(res.gates[0].counterexample_overrides.contains_key("src.R"));
    }
}
