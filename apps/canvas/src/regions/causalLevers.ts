/** Compiled auto-diff Causal Levers & 1-variable "Solve to Pass" X-Ray engine.
 * Ranks editable upstream drivers by exact normalized sensitivity (∂y/∂x) using
 * Manifold's compiled Float64 DAG kernel (with central-difference fallback under
 * active closed-loop sizing closures or non-compilable expressions), and solves
 * exact 1-variable fixes for failing constraints or target values. */
import { same, unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import { measurementUnit } from "./dataSources.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import {
  effectiveQuantityRole,
  isRoleSolverAdjustable,
  regionByIdMap,
} from "./quantityRoles.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import { formatCompactNumber } from "./solverMath.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
} from "./worksheetProjection.ts";

export type CausalLeversRequest = {
  target: string;
  targetValue?: number;
  limit?: number;
  allScenarios?: boolean;
};

export type CausalLeverFix = {
  value: number;
  displayValue: number;
  formatted: string;
  deltaPct: number;
};

export type CausalLeverItem = {
  id: string;
  name: string;
  currentValue: number;
  displayValue: number;
  unit: string;
  derivative: number;
  elasticityPct: number;
  deltaAtPlus10Pct: number;
  deltaAtPlus10PctDisplay: number;
  plus10Value: number;
  minus10Value: number;
  solveToPass?: CausalLeverFix;
};

export type ScenarioCornerSummary = {
  id: string;
  label: string;
  value: number;
  displayValue: number;
  pass?: boolean;
  margin?: number;
};

export type CausalLeversResult = {
  target: string;
  name: string;
  kind: "equation" | "constraint";
  value: number;
  displayValue: number;
  unit: string;
  pass?: boolean;
  margin?: number;
  compiled: boolean;
  allScenarios?: boolean;
  limitingScenario?: ScenarioCornerSummary;
  scenarios?: ScenarioCornerSummary[];
  levers: CausalLeverItem[];
};

function targetDisplayScale(
  page: Page,
  targetId: string,
  q: Quantity,
): { unit: string; scale: number; offset: number } {
  const raw = page.regions.find((r) => r.id === targetId)?.displayUnit?.trim();
  if (raw) {
    try {
      const u = measurementUnit(raw);
      if (same(u.dimension, q.dimension)) {
        return {
          unit: raw === "degC" ? "°C" : raw,
          scale: u.absolute ? 1 : u.value,
          offset: u.absolute ? 273.15 : 0,
        };
      }
    } catch {
      /* fallback to canonical unit */
    }
  }
  return {
    unit: q.absolute ? "K" : unitLabel(q),
    scale: 1,
    offset: 0,
  };
}

export function analyzeCausalLevers(
  page: Page,
  req: CausalLeversRequest,
): CausalLeversResult {
  if (req.allScenarios && page.contexts.length > 1) {
    const model = page.models?.find((m) => m.id === req.target);
    const targetId = model ? (model.outputs[0] ?? "") : req.target;
    const corners: {
      ctxId: string;
      label: string;
      cornerPage: Page;
      summary: ScenarioCornerSummary;
      score: number;
    }[] = [];

    for (const ctx of page.contexts) {
      const cPage = scenarioPage(page, ctx.id);
      const cp = project(cPage);
      const stmt = cp.statements.get(targetId);
      const kind = cp.kinds[targetId];
      if (!stmt || (kind !== "equation" && kind !== "constraint")) continue;
      if (cp.errors.has(targetId)) continue;
      const isConstraint = kind === "constraint";
      const constraint = isConstraint
        ? cp.solved.constraints.get(targetId)
        : null;
      const subjectId = isConstraint
        ? (cp.bindings[targetId]?.[stmt.name] ?? cp.sources[stmt.name]?.[0])
        : undefined;
      const qty = isConstraint
        ? (cp.solved.values.get(stmt.name) ?? constraint?.bound)
        : responseQuantity(cp, targetId);
      if (!qty || !Number.isFinite(qty.value)) continue;
      const disp = targetDisplayScale(cPage, subjectId ?? targetId, qty);
      const margin =
        isConstraint && constraint
          ? stmt.relation === "<=" || stmt.relation === "<"
            ? constraint.bound.value - qty.value
            : qty.value - constraint.bound.value
          : undefined;
      // Lower score = worse corner (lowest signed margin for constraints, or furthest from targetValue / highest for equations)
      const score =
        isConstraint && margin !== undefined
          ? margin
          : req.targetValue !== undefined
            ? -Math.abs(qty.value - req.targetValue)
            : -qty.value;
      corners.push({
        ctxId: ctx.id,
        label: ctx.label,
        cornerPage: cPage,
        score,
        summary: {
          id: ctx.id,
          label: ctx.label,
          value: qty.value,
          displayValue: (qty.value - disp.offset) / disp.scale,
          ...(isConstraint && constraint
            ? { pass: constraint.pass, margin }
            : {}),
        },
      });
    }

    if (corners.length > 0) {
      corners.sort((a, b) => a.score - b.score);
      const worst = corners[0];
      const worstResult = analyzeCausalLevers(worst.cornerPage, {
        ...req,
        allScenarios: false,
      });
      return {
        ...worstResult,
        allScenarios: true,
        limitingScenario: worst.summary,
        scenarios: corners.map((c) => c.summary),
      };
    }
  }

  const model = page.models?.find((m) => m.id === req.target);
  const targetId = model ? (model.outputs[0] ?? "") : req.target;
  const p = project(page);
  const stmt = p.statements.get(targetId);
  const kind = p.kinds[targetId];
  if (!stmt || (kind !== "equation" && kind !== "constraint")) {
    throw Error(
      "Choose a resolved computed equation, check, or subsystem output to inspect causal levers.",
    );
  }
  if (p.errors.has(targetId)) {
    throw Error(
      `Resolve errors on ${stmt.name || targetId} before inspecting causal levers.`,
    );
  }

  const isConstraint = kind === "constraint";
  const constraint = isConstraint ? p.solved.constraints.get(targetId) : null;
  const subjectId = isConstraint
    ? (p.bindings[targetId]?.[stmt.name] ?? p.sources[stmt.name]?.[0])
    : undefined;
  const targetQty = isConstraint
    ? (p.solved.values.get(stmt.name) ?? constraint?.bound)
    : responseQuantity(p, targetId);
  if (!targetQty || !Number.isFinite(targetQty.value)) {
    throw Error("Target quantity is unresolved.");
  }

  const disp = targetDisplayScale(page, subjectId ?? targetId, targetQty);
  const toDisp = (v: number) => (v - disp.offset) / disp.scale;
  const baseVal = targetQty.value;
  const baseMargin =
    isConstraint && constraint
      ? stmt.relation === "<=" || stmt.relation === "<"
        ? constraint.bound.value - baseVal
        : baseVal - constraint.bound.value
      : undefined;

  // Discover all editable upstream inputs driving targetId (and subjectId for constraints)
  const upstream = new Set<string>(ancestors(p, targetId));
  if (subjectId) {
    upstream.add(subjectId);
    for (const id of ancestors(p, subjectId)) upstream.add(id);
  }
  const drivers: {
    id: string;
    name: string;
    qty: Quantity;
    unitLabel: string;
    fromBase: (v: number) => number;
  }[] = [];
  const byId = regionByIdMap(page);
  for (const id of upstream) {
    if (id === targetId || !canVaryInput(page, p, id)) continue;
    const role = effectiveQuantityRole(byId.get(id));
    if (!isRoleSolverAdjustable(role)) continue;
    const dStmt = p.statements.get(id);
    const dQty = responseQuantity(p, id);
    if (!dStmt || !dQty || !Number.isFinite(dQty.value)) continue;
    const u = worksheetInputUnit(dStmt, dQty);
    drivers.push({
      id,
      name: dStmt.name,
      qty: dQty,
      unitLabel: u.label && u.label !== "1" ? u.label : "",
      fromBase: u.fromBase,
    });
  }

  const maxLevers = Math.max(1, Math.min(12, Math.round(req.limit ?? 5)));
  if (!drivers.length) {
    return {
      target: targetId,
      name: stmt.anonymous ? (p.texts[targetId] ?? targetId) : stmt.name,
      kind,
      value: baseVal,
      displayValue: toDisp(baseVal),
      unit: disp.unit,
      ...(isConstraint && constraint
        ? { pass: constraint.pass, margin: baseMargin }
        : {}),
      compiled: false,
      levers: [],
    };
  }

  const driverIds = drivers.map((d) => d.id);
  const sweptSet = new Set(driverIds);
  const closures = compileSizingClosures(page, p, sweptSet);
  const hasClosures = closures.length > 0;
  const kernel = isConstraint
    ? compileDagKernel(
        page,
        subjectId ? [subjectId] : [],
        [targetId],
        sweptSet,
        p,
      )
    : compileDagKernel(page, [targetId], [], sweptSet, p);

  const baseInputs: Record<string, number> = {};
  for (const d of drivers) baseInputs[d.id] = d.qty.value;

  // Fast scalar evaluator for target metric (equation value OR signed constraint margin)
  const fallbackSolver = kernel
    ? null
    : worksheetProjection.studySolver(page, [
        targetId,
        ...driverIds,
        ...closures.map((c) => c.loop.targetId),
      ]);

  const evalMetric = (overrides: Record<string, number>): number | null => {
    if (kernel) {
      const res = kernel.evaluate(overrides);
      if (res.diverged) return null;
      if (isConstraint) {
        const cr = kernel.requirements[0];
        const subj = cr
          ? res.regs[cr.subjectReg]
          : subjectId
            ? kernel.valueOf(subjectId)
            : undefined;
        const bnd = cr ? res.regs[cr.boundReg] : constraint?.bound.value;
        if (subj == null || bnd == null) return null;
        const rel = cr?.relation ?? stmt.relation;
        const m = rel === "<=" || rel === "<" ? bnd - subj : subj - bnd;
        return Number.isFinite(m) ? m : null;
      }
      const v = kernel.valueOf(targetId);
      return v != null && Number.isFinite(v) ? v : null;
    }
    const qMap: Record<string, Quantity> = {};
    for (const d of drivers) {
      const val = overrides[d.id] ?? d.qty.value;
      qMap[d.name] = { ...d.qty, value: val };
    }
    const solved = hasClosures
      ? convergeSizingClosures(closures, qMap, fallbackSolver!).result
      : fallbackSolver!(qMap);
    if (isConstraint) {
      const c = solved.constraints.get(targetId);
      const actual = solved.values.get(stmt.name);
      if (!c || !actual) return null;
      return stmt.relation === "<=" || stmt.relation === "<"
        ? c.bound.value - actual.value
        : actual.value - c.bound.value;
    }
    const q = solved.values.get(stmt.name);
    return q && Number.isFinite(q.value) ? q.value : null;
  };

  // Exact analytical gradient when compiled equation kernel is available
  let exactPartials: Record<string, number> | null = null;
  if (kernel && !isConstraint) {
    try {
      exactPartials = kernel.gradient(baseInputs, targetId, driverIds).partials;
    } catch {
      exactPartials = null;
    }
  }

  // Determine whether we should compute a 1-variable "Solve to pass / target" fix
  const wantsFix =
    (isConstraint && constraint && !constraint.pass) ||
    (req.targetValue !== undefined && Number.isFinite(req.targetValue));
  const goalMetric = isConstraint ? 0 : (req.targetValue ?? baseVal);
  const metric0 = isConstraint ? (baseMargin ?? 0) : baseVal;

  const solveForDriver = (
    d: (typeof drivers)[number],
    slope: number,
  ): CausalLeverFix | undefined => {
    if (!wantsFix || !Number.isFinite(slope) || Math.abs(slope) < 1e-14)
      return undefined;
    const x0 = d.qty.value;
    const positiveOnly = x0 > 0;
    const xMin = positiveOnly ? x0 * 0.08 : x0 - Math.max(1, Math.abs(x0) * 4);
    const xMax = positiveOnly ? x0 * 6.0 : x0 + Math.max(1, Math.abs(x0) * 4);
    const clampX = (v: number) => Math.max(xMin, Math.min(xMax, v));

    // Aim slightly past 0 (+0.5% margin) for failing constraints so the fix cleanly passes
    const targetM = isConstraint
      ? Math.max(1e-6, Math.abs(metric0) * 0.005)
      : goalMetric;

    let xPrev = x0;
    let fPrev = metric0 - targetM;
    let xCurr = clampX(x0 - fPrev / slope);
    if (Math.abs(xCurr - xPrev) < 1e-12) return undefined;

    for (let iter = 0; iter < 14; iter++) {
      const m = evalMetric({ ...baseInputs, [d.id]: xCurr });
      if (m === null) break;
      const fCurr = m - targetM;
      const converged = isConstraint
        ? m > 0 && m <= Math.max(1e-4, Math.abs(metric0) * 0.08)
        : Math.abs(fCurr) <= Math.max(1e-6, Math.abs(targetM) * 1e-4);
      if (converged) {
        const dispV = d.fromBase(xCurr);
        const deltaPct =
          Math.abs(x0) > 1e-12 ? ((xCurr - x0) / Math.abs(x0)) * 100 : 0;
        return {
          value: xCurr,
          displayValue: dispV,
          formatted: `${formatCompactNumber(dispV)}${d.unitLabel ? " " + d.unitLabel : ""}`,
          deltaPct,
        };
      }
      const denom = fCurr - fPrev;
      if (Math.abs(denom) < 1e-14) break;
      let step = (fCurr * (xCurr - xPrev)) / denom;
      // Dampen huge jumps to keep Newton/secant iterations stable on nonlinear physics
      const maxStep = Math.max(Math.abs(x0) * 0.75, 1e-3);
      if (Math.abs(step) > maxStep) step = Math.sign(step) * maxStep;
      const xNext = clampX(xCurr - step);
      xPrev = xCurr;
      fPrev = fCurr;
      xCurr = xNext;
      if (Math.abs(xCurr - xPrev) < 1e-12) break;
    }

    // Final check in case last iterate already passes
    const finalM = evalMetric({ ...baseInputs, [d.id]: xCurr });
    if (
      finalM !== null &&
      (isConstraint
        ? finalM > 0
        : Math.abs(finalM - targetM) <=
          Math.max(1e-4, Math.abs(targetM) * 0.005))
    ) {
      const dispV = d.fromBase(xCurr);
      const deltaPct =
        Math.abs(x0) > 1e-12 ? ((xCurr - x0) / Math.abs(x0)) * 100 : 0;
      return {
        value: xCurr,
        displayValue: dispV,
        formatted: `${formatCompactNumber(dispV)}${d.unitLabel ? " " + d.unitLabel : ""}`,
        deltaPct,
      };
    }
    return undefined;
  };

  const items: CausalLeverItem[] = [];
  for (const d of drivers) {
    const x0 = d.qty.value;
    let derivative: number;
    if (exactPartials && Number.isFinite(exactPartials[d.id])) {
      derivative = exactPartials[d.id];
    } else {
      const h = Math.max(Math.abs(x0) * 1e-4, 1e-6);
      const mPlus = evalMetric({ ...baseInputs, [d.id]: x0 + h });
      const mMinus = evalMetric({ ...baseInputs, [d.id]: x0 - h });
      if (mPlus === null || mMinus === null) continue;
      derivative = (mPlus - mMinus) / (2 * h);
    }
    if (!Number.isFinite(derivative) || Math.abs(derivative) < 1e-14) continue;

    // For equations: deltaAtPlus10Pct is change in output; for constraints: change in signed margin
    const step10 = Math.abs(x0) > 1e-12 ? x0 * 0.1 : 0.1;
    const delta10 = derivative * step10;
    const denom = Math.max(1e-9, Math.abs(isConstraint ? baseVal : baseVal));
    const elasticityPct = ((derivative * x0) / denom) * 100;
    const solveToPass = solveForDriver(d, derivative);

    items.push({
      id: d.id,
      name: d.name,
      currentValue: x0,
      displayValue: d.fromBase(x0),
      unit: d.unitLabel,
      derivative,
      elasticityPct,
      deltaAtPlus10Pct: delta10,
      deltaAtPlus10PctDisplay: delta10 / disp.scale,
      plus10Value: x0 + step10,
      minus10Value: x0 - step10,
      ...(solveToPass ? { solveToPass } : {}),
    });
  }

  items.sort((a, b) => Math.abs(b.elasticityPct) - Math.abs(a.elasticityPct));

  return {
    target: targetId,
    name: stmt.anonymous ? (p.texts[targetId] ?? targetId) : stmt.name,
    kind,
    value: baseVal,
    displayValue: toDisp(baseVal),
    unit: disp.unit,
    ...(isConstraint && constraint
      ? { pass: constraint.pass, margin: baseMargin }
      : {}),
    compiled: !!kernel,
    levers: items.slice(0, maxLevers),
  };
}
