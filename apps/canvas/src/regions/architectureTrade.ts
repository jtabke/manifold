import type { Expression, Quantity } from "../notebook/math.ts";
import { scaleUnitValue } from "../notebook/scientific.ts";
import { branchInputs } from "./branchAssumptions.ts";
import { discoverCsvHardwareCatalogs } from "./componentCatalog.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import { createLiveSolver } from "./liveDesign.ts";
import { initialLiveRequest } from "./liveDesignInitial.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import type { LiveRequest } from "./liveDesign.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

export type BudgetBreakdownItem = {
  id: string;
  name: string;
  value: number;
  displayValue: number;
  unit: string;
  share: number;
  regime?: string;
};

export type BudgetBreakdown = {
  totalId: string;
  totalName: string;
  totalValue: number;
  totalDisplay: number;
  unit: string;
  closedLoop: boolean;
  diverged: boolean;
  items: BudgetBreakdownItem[];
};

export type CrossoverSeriesSpec = {
  id: string;
  label: string;
  problemId?: string;
  variant?: { modelId: string; variantId: string };
  /** Overrides keyed by region ID in SI base units. */
  overrides?: Record<string, number>;
};

export type CrossoverSpec = {
  sweepId: string;
  low: number;
  high: number;
  steps?: number;
  metricId: string;
  goalTarget?: number;
  higherIsBetter?: boolean;
  series: CrossoverSeriesSpec[];
};

export type CrossoverPoint = {
  x: number;
  xDisplay: number;
  y: number | null;
  yDisplay: number | null;
  diverged?: boolean;
};

export type CrossoverSeriesResult = {
  id: string;
  label: string;
  points: CrossoverPoint[];
};

export type CrossoverIntersection = {
  x: number;
  xDisplay: number;
  y: number;
  yDisplay: number;
  risingId: string;
  risingLabel: string;
  fallingId: string;
  fallingLabel: string;
  summary: string;
};

export type CrossoverEvaluation = {
  sweepId: string;
  sweepName: string;
  sweepUnit: string;
  metricId: string;
  metricName: string;
  metricUnit: string;
  lowDisplay: number;
  highDisplay: number;
  goalTarget?: number;
  higherIsBetter: boolean;
  closedLoop: boolean;
  series: CrossoverSeriesResult[];
  crossovers: CrossoverIntersection[];
};

const shortNum = (n: number) => String(Number(n.toPrecision(3)));

/** Flatten top-level additive `a + b + c` terms in a math AST. */
function additiveTerms(expr: Expression): string[] {
  if (expr.kind === "name") return [expr.name];
  if (expr.kind === "binary" && expr.op === "+") {
    return [...additiveTerms(expr.left), ...additiveTerms(expr.right)];
  }
  return [];
}

/** Detect active regime winner inside `max(a, b)` or `min(a, b)` equations. */
function detectRegimeTag(
  p: Projection,
  regionId: string,
  readValue: (name: string) => number | undefined,
): string | undefined {
  const stmt = p.statements.get(regionId);
  if (!stmt) return undefined;
  const expr = stmt.expression;
  if (
    expr.kind !== "call" ||
    (expr.name !== "max" && expr.name !== "min") ||
    expr.args.length !== 2
  )
    return undefined;
  const [a, b] = expr.args;
  if (a.kind !== "name" || b.kind !== "name") return undefined;
  const va = readValue(a.name);
  const vb = readValue(b.name);
  if (va === undefined || vb === undefined) return undefined;
  const winner =
    expr.name === "max"
      ? va >= vb
        ? a.name
        : b.name
      : va <= vb
        ? a.name
        : b.name;
  // Derive a crisp engineering regime label from the winning branch identifier
  const lower = winner.toLowerCase();
  if (/_p$|power|pwr|peak|burst/.test(lower)) return "PWR-LIM";
  if (/_e$|energy|eng|cap|fuel/.test(lower)) return "ENG-LIM";
  if (/therm|temp|heat/.test(lower)) return "THERM-LIM";
  if (/struct|stress|buckl/.test(lower)) return "STRUCT-LIM";
  return winner;
}

/** Inspect the additive mass/power/cost breakdown of the active problem's
 * primary objective or limiting requirement at the current probe point
 * (evaluating persistent closed-loop sizing automatically). */
export function analyzeBudgetBreakdown(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
): BudgetBreakdown | null {
  const p = project(page);

  // Candidate equations to inspect for an additive breakdown (3..7 terms):
  // 1. Primary objective itself, 2. Direct dependencies of objective, 3. Requirement targets.
  const candidates: string[] = [request.objective];
  const objBindings = p.bindings[request.objective];
  if (objBindings) candidates.push(...Object.values(objBindings));
  for (const reqId of problem.space.requirements) {
    const reqBindings = p.bindings[reqId];
    if (reqBindings) candidates.push(...Object.values(reqBindings));
  }

  let totalId: string | undefined;
  let terms: string[] = [];
  const seen = new Set<string>();
  for (const cid of candidates) {
    if (!cid || seen.has(cid)) continue;
    seen.add(cid);
    const stmt = p.statements.get(cid);
    if (!stmt) continue;
    const found = additiveTerms(stmt.expression);
    if (found.length >= 2 && found.length <= 7) {
      totalId = cid;
      terms = found;
      break;
    }
  }
  if (!totalId) return null;

  const totalStmt = p.statements.get(totalId)!;
  const bindings = p.bindings[totalId] ?? {};
  const termRegions = terms
    .map((name) => ({ name, id: bindings[name] }))
    .filter((t): t is { name: string; id: string } => !!t.id);
  if (termRegions.length < 2) return null;

  // Evaluate at current request.inputs with persistent closed-loop sizing
  const sweptIds = new Set(problem.space.variables.map((v) => v.id));
  const closures = compileSizingClosures(page, p, sweptIds);
  const targetIds = [
    totalId,
    ...termRegions.map((t) => t.id),
    ...closures.map((c) => c.loop.targetId),
  ];
  // Also include sub-branches of any max/min regime gates inside terms
  for (const t of termRegions) {
    const sub = p.bindings[t.id];
    if (sub) targetIds.push(...Object.values(sub));
  }

  const solve = worksheetProjection.studySolver(page, [...new Set(targetIds)]);
  const params: Record<string, Quantity> = Object.create(null);
  for (const [id, value] of Object.entries(request.inputs)) {
    const s = p.statements.get(id);
    const q = responseQuantity(p, id);
    if (s && q) params[s.name] = { ...q, value };
  }
  const closed = convergeSizingClosures(closures, params, solve);
  const solved = closed.result;
  const readNum = (name: string) =>
    Object.hasOwn(params, name)
      ? params[name].value
      : solved.values.get(name)?.value;

  const totalVal = readNum(totalStmt.name);
  if (totalVal === undefined || !Number.isFinite(totalVal) || totalVal <= 0)
    return null;

  const totalQ = responseQuantity(p, totalId);
  const totalUnitMeta = totalQ
    ? worksheetInputUnit(totalStmt, totalQ)
    : undefined;
  const totalUnit = totalUnitMeta?.label || "";
  const toTotalDisp = (v: number) =>
    totalUnitMeta ? totalUnitMeta.fromBase(v) : v;

  const items: BudgetBreakdownItem[] = [];
  for (const term of termRegions) {
    const val = readNum(term.name);
    if (val === undefined || !Number.isFinite(val)) continue;
    const share = Math.max(0, (val / totalVal) * 100);
    const disp = toTotalDisp(val);
    const regime = detectRegimeTag(p, term.id, readNum);
    items.push({
      id: term.id,
      name: term.name,
      value: val,
      displayValue: disp,
      unit: totalUnit,
      share,
      ...(regime ? { regime } : {}),
    });
  }
  if (!items.length) return null;

  return {
    totalId,
    totalName: totalStmt.name,
    totalValue: totalVal,
    totalDisplay: toTotalDisp(totalVal),
    unit: totalUnit,
    closedLoop: closures.length > 0,
    diverged: closed.diverged,
    items: items.sort((a, b) => b.share - a.share),
  };
}

/** Build an ephemeral Page copy with one NestedModel's physics variant applied
 * in-memory (without mutating the live workspace session). */
function applyVariantInMemory(
  page: Page,
  variant: { modelId: string; variantId: string },
): Page {
  const model = page.models?.find((m) => m.id === variant.modelId);
  const spec = model?.variants?.find((v) => v.id === variant.variantId);
  if (!spec) return page;
  return {
    ...page,
    regions: page.regions.map((r) =>
      Object.hasOwn(spec.equations, r.id)
        ? { ...r, text: spec.equations[r.id] }
        : r,
    ),
  };
}

/** Validate a CrossoverSpec against the current Page. */
export function validateCrossoverSpec(
  page: Page,
  spec: CrossoverSpec,
  structuralOnly = false,
): void {
  if (!spec || typeof spec !== "object" || Array.isArray(spec))
    throw Error("Provide a valid crossover sweep specification.");
  const regionIds = new Set(page.regions.map((r) => r.id));
  if (
    typeof spec.sweepId !== "string" ||
    !regionIds.has(spec.sweepId) ||
    typeof spec.metricId !== "string" ||
    !regionIds.has(spec.metricId) ||
    spec.sweepId === spec.metricId
  )
    throw Error("Choose distinct worksheet sweep input and comparison metric.");
  if (
    typeof spec.low !== "number" ||
    typeof spec.high !== "number" ||
    !Number.isFinite(spec.low) ||
    !Number.isFinite(spec.high) ||
    spec.low >= spec.high
  )
    throw Error("Crossover sweep needs finite increasing low and high bounds.");
  if (
    spec.steps !== undefined &&
    (!Number.isSafeInteger(spec.steps) || spec.steps < 5 || spec.steps > 41)
  )
    throw Error("Use between 5 and 41 crossover sweep steps.");
  if (
    !Array.isArray(spec.series) ||
    spec.series.length < 2 ||
    spec.series.length > 8
  )
    throw Error("Compare between 2 and 8 architectures in a crossover plot.");
  const seen = new Set<string>();
  const problemIds = new Set((page.problems ?? []).map((p) => p.id));
  for (const s of spec.series) {
    if (
      !s ||
      typeof s !== "object" ||
      typeof s.id !== "string" ||
      !s.id.trim() ||
      seen.has(s.id) ||
      typeof s.label !== "string" ||
      !s.label.trim() ||
      s.label.length > 100
    )
      throw Error("Each crossover series needs a unique ID and label.");
    seen.add(s.id);
    if (
      s.problemId !== undefined &&
      !structuralOnly &&
      !problemIds.has(s.problemId)
    )
      throw Error(`Unknown problem "${s.problemId}" in crossover series.`);
    if (s.overrides) {
      for (const [rid, val] of Object.entries(s.overrides)) {
        if (
          !regionIds.has(rid) ||
          typeof val !== "number" ||
          !Number.isFinite(val)
        )
          throw Error(
            "Crossover series overrides must target valid finite inputs.",
          );
      }
    }
  }
}

/** Evaluate 2..8 competing architectures (saved problems, CSV hardware rows,
 * or polymorphic Subsystem Variants) across a shared mission sweep variable,
 * running full per-point closed-loop sizing and computing exact linear-interpolated
 * crossover intersections! */
export function evaluateCrossoverSweep(
  page: Page,
  spec: CrossoverSpec,
): CrossoverEvaluation {
  validateCrossoverSpec(page, spec);
  const pBase = project(page);
  const sweepStmt = pBase.statements.get(spec.sweepId);
  const metricStmt = pBase.statements.get(spec.metricId);
  if (!sweepStmt || !metricStmt)
    throw Error("Crossover sweep input or metric is unresolved.");

  const sweepQty = responseQuantity(pBase, spec.sweepId);
  const metricQty = responseQuantity(pBase, spec.metricId);
  const sweepUnitMeta = sweepQty
    ? worksheetInputUnit(sweepStmt, sweepQty)
    : undefined;
  const metricUnitMeta = metricQty
    ? worksheetInputUnit(metricStmt, metricQty)
    : undefined;
  const sweepUnit = sweepUnitMeta?.label || "";
  const toSweepDisp = (v: number) =>
    sweepUnitMeta ? sweepUnitMeta.fromBase(v) : v;
  const metricUnit = metricUnitMeta?.label || "";
  const toMetricDisp = (v: number) =>
    metricUnitMeta ? metricUnitMeta.fromBase(v) : v;

  const steps = spec.steps ?? 17;
  const higherIsBetter = spec.higherIsBetter ?? true;
  const seriesResults: CrossoverSeriesResult[] = [];
  let anyClosedLoop = false;

  for (const s of spec.series) {
    const evalPage = s.variant ? applyVariantInMemory(page, s.variant) : page;
    const p = s.variant ? project(evalPage) : pBase;
    const excluded = new Set<string>([spec.sweepId]);

    // Merge pinned inputs from a referenced saved EngineeringProblem (if any) + explicit overrides
    const fixedOverrides: Record<string, number> = {};
    if (s.problemId) {
      const prob = evalPage.problems?.find((pr) => pr.id === s.problemId);
      const disc = prob?.discoveries?.[0];
      if (disc) {
        for (const [id, val] of Object.entries(disc.live.inputs)) {
          if (id !== spec.sweepId) fixedOverrides[id] = val;
        }
      }
      // Also pull non-stress architectural case overrides if a single "Arch Nominal" case exists
      const archNom = prob?.space.cases.find((c) =>
        /arch|nominal/i.test(c.name),
      );
      if (archNom) {
        for (const [id, val] of Object.entries(archNom.inputs)) {
          if (id !== spec.sweepId) fixedOverrides[id] = val;
        }
      }
    }
    if (s.overrides) {
      for (const [id, val] of Object.entries(s.overrides)) {
        if (id !== spec.sweepId) fixedOverrides[id] = val;
      }
    }

    const closures = compileSizingClosures(evalPage, p, excluded);
    if (closures.length) anyClosedLoop = true;
    const kernel = compileDagKernel(evalPage, [spec.metricId], [], excluded, p);
    const metricReg = kernel?.regById.get(spec.metricId);
    const allFixedInKernel =
      !!kernel &&
      kernel.regById.has(spec.sweepId) &&
      Object.keys(fixedOverrides).every((id) => kernel.regById.has(id));

    const points: CrossoverPoint[] = [];
    if (kernel && metricReg !== undefined && allFixedInKernel) {
      for (let i = 0; i < steps; i++) {
        const frac = i / (steps - 1);
        const x = spec.low + (spec.high - spec.low) * frac;
        const res = kernel.evaluate({ ...fixedOverrides, [spec.sweepId]: x });
        const raw = res.diverged ? NaN : res.regs[metricReg];
        const y = Number.isFinite(raw) ? raw : null;
        points.push({
          x,
          xDisplay: toSweepDisp(x),
          y,
          yDisplay: y !== null ? toMetricDisp(y) : null,
          ...(res.diverged ? { diverged: true } : {}),
        });
      }
    } else {
      const solve = worksheetProjection.studySolver(evalPage, [
        spec.metricId,
        ...closures.map((c) => c.loop.targetId),
      ]);
      const sweepQ = responseQuantity(p, spec.sweepId)!;
      const baseParams: Record<string, Quantity> = Object.create(null);
      for (const [id, value] of Object.entries(fixedOverrides)) {
        const st = p.statements.get(id);
        const q = responseQuantity(p, id);
        if (st && q) baseParams[st.name] = { ...q, value };
      }
      for (let i = 0; i < steps; i++) {
        const frac = i / (steps - 1);
        const x = spec.low + (spec.high - spec.low) * frac;
        const params: Record<string, Quantity> = {
          ...baseParams,
          [sweepStmt.name]: { ...sweepQ, value: x },
        };
        const closed = convergeSizingClosures(closures, params, solve);
        const raw = closed.diverged
          ? undefined
          : Object.hasOwn(params, metricStmt.name)
            ? params[metricStmt.name]
            : closed.result.values.get(metricStmt.name);
        const y = raw && Number.isFinite(raw.value) ? raw.value : null;
        points.push({
          x,
          xDisplay: toSweepDisp(x),
          y,
          yDisplay: y !== null ? toMetricDisp(y) : null,
          ...(closed.diverged ? { diverged: true } : {}),
        });
      }
    }
    seriesResults.push({ id: s.id, label: s.label, points });
  }

  // Detect exact linear-interpolated crossover intersections between all pairs
  const crossovers: CrossoverIntersection[] = [];
  for (let a = 0; a < seriesResults.length; a++) {
    for (let b = a + 1; b < seriesResults.length; b++) {
      const sa = seriesResults[a];
      const sb = seriesResults[b];
      let lastNonZeroD: number | null = null;
      for (let i = 0; i < steps - 1; i++) {
        const ya0 = sa.points[i].y;
        const yb0 = sb.points[i].y;
        const ya1 = sa.points[i + 1].y;
        const yb1 = sb.points[i + 1].y;
        if (ya0 === null || yb0 === null || ya1 === null || yb1 === null) {
          lastNonZeroD = null;
          continue;
        }
        const d0 = ya0 - yb0;
        const d1 = ya1 - yb1;
        const prevNull =
          i === 0 || sa.points[i - 1].y === null || sb.points[i - 1].y === null;
        const nextNull =
          i + 2 >= steps ||
          sa.points[i + 2].y === null ||
          sb.points[i + 2].y === null;
        const strictCross = (d0 < 0 && d1 > 0) || (d0 > 0 && d1 < 0);
        const leftBoundaryHit = prevNull && d0 === 0 && d1 !== 0;
        const rightBoundaryHit = nextNull && d0 !== 0 && d1 === 0;
        const interiorZeroCross =
          !prevNull &&
          d0 === 0 &&
          d1 !== 0 &&
          lastNonZeroD !== null &&
          ((lastNonZeroD < 0 && d1 > 0) || (lastNonZeroD > 0 && d1 < 0));
        if (d0 !== 0) lastNonZeroD = d0;
        if (
          strictCross ||
          leftBoundaryHit ||
          rightBoundaryHit ||
          interiorZeroCross
        ) {
          const t = d1 === 0 ? 1 : d0 === 0 ? 0 : -d0 / (d1 - d0);
          if (t < 0 || t > 1) continue;
          const x =
            t === 0
              ? sa.points[i].x
              : t === 1
                ? sa.points[i + 1].x
                : sa.points[i].x + t * (sa.points[i + 1].x - sa.points[i].x);
          const y = t === 0 ? ya0 : t === 1 ? ya1 : ya0 + t * (ya1 - ya0);
          const xDisplay = toSweepDisp(x);
          const yDisplay = toMetricDisp(y);
          const aRising = higherIsBetter ? d1 > d0 : d1 < d0;
          const rising = aRising ? sa : sb;
          const falling = aRising ? sb : sa;
          crossovers.push({
            x,
            xDisplay,
            y,
            yDisplay,
            risingId: rising.id,
            risingLabel: rising.label,
            fallingId: falling.id,
            fallingLabel: falling.label,
            summary: `${rising.label} overtakes ${falling.label} @ ${shortNum(xDisplay)}${sweepUnit ? " " + sweepUnit : ""}`,
          });
        }
      }
    }
  }
  crossovers.sort((a, b) => a.x - b.x);

  return {
    sweepId: spec.sweepId,
    sweepName: sweepStmt.name,
    sweepUnit,
    metricId: spec.metricId,
    metricName: metricStmt.name,
    metricUnit,
    lowDisplay: toSweepDisp(spec.low),
    highDisplay: toSweepDisp(spec.high),
    ...(spec.goalTarget !== undefined ? { goalTarget: spec.goalTarget } : {}),
    higherIsBetter,
    closedLoop: anyClosedLoop,
    series: seriesResults,
    crossovers,
  };
}

/** Build a sensible default CrossoverSpec from 2..6 saved EngineeringProblems on the canvas. */
export function buildDefaultCrossoverSpec(
  page: Page,
  problemIds?: string[],
): CrossoverSpec | null {
  const problems = (page.problems ?? []).filter(
    (pr) => !problemIds?.length || problemIds.includes(pr.id),
  );
  if (problems.length < 2) return null;
  const p = project(page);
  const metricId = problems[0].space.objective.id;
  const higherIsBetter = problems[0].space.objective.mode !== "min";
  const upstream = new Set(ancestors(p, metricId));

  // Pick a shared mission/design scalar input (prefer non-constant upstream input not pinned differently, or first variable)
  const firstVar = problems[0].space.variables[0];
  let sweepId = firstVar?.id;
  let low = firstVar?.low ?? 0;
  let high = firstVar?.high ?? 10;

  // Prefer a mission parameter like range/outbound/cargo/altitude if present upstream
  for (const region of page.regions) {
    if (!upstream.has(region.id)) continue;
    const stmt = p.statements.get(region.id);
    if (!stmt || Object.keys(p.bindings[region.id] ?? {}).length > 0) continue;
    if (
      /outbound|range|distance|cargo|payload|altitude|t_hover/i.test(stmt.name)
    ) {
      const q = responseQuantity(p, region.id);
      if (q && q.value > 0) {
        sweepId = region.id;
        low = q.value * 0.4;
        high = q.value * 3.5;
        break;
      }
    }
  }
  if (!sweepId) return null;

  const limit = problems[0].limits?.[metricId];
  const metricStmt = p.statements.get(metricId);
  const metricQty = responseQuantity(p, metricId);
  const metricUnitMeta = metricQty
    ? worksheetInputUnit(metricStmt, metricQty)
    : undefined;
  const goalTarget =
    limit !== undefined
      ? metricUnitMeta
        ? metricUnitMeta.fromBase(limit)
        : limit
      : undefined;

  return {
    sweepId,
    low,
    high,
    steps: 17,
    metricId,
    ...(goalTarget !== undefined ? { goalTarget } : {}),
    higherIsBetter,
    series: problems.slice(0, 6).map((pr) => ({
      id: pr.id,
      label: pr.name,
      problemId: pr.id,
    })),
  };
}

export type ArchitectureMatrixSpec = {
  problemId: string;
  includeStudies?: boolean;
  includeVariants?: boolean;
  includeCatalog?: boolean;
};

export type ArchitectureMatrixRow = {
  id: string;
  name: string;
  sourceKind: "study" | "variant" | "catalog";
  sourceLabel: string;
  score: number | null;
  scoreDisplay: number | null;
  unit: string;
  pass: boolean | null;
  diverged: boolean;
  worstCase: string;
  worstMargin: number | null;
  regime?: string;
  budget?: BudgetBreakdown | null;
  /** Ready-to-overlay CrossoverSeriesSpec for 1-click multi-architecture plotting. */
  seriesSpec: CrossoverSeriesSpec;
};

export type ArchitectureMatrixEvaluation = {
  problemId: string;
  metricId: string;
  metricName: string;
  metricUnit: string;
  higherIsBetter: boolean;
  goalTarget?: number;
  closedLoop: boolean;
  rows: ArchitectureMatrixRow[];
};

export function validateMatrixSpec(
  page: Page,
  spec: ArchitectureMatrixSpec,
  structuralOnly = false,
): void {
  if (!spec || typeof spec !== "object" || Array.isArray(spec))
    throw Error("Provide a valid architecture decision matrix specification.");
  const allowed = new Set([
    "problemId",
    "includeStudies",
    "includeVariants",
    "includeCatalog",
  ]);
  if (Object.keys(spec).some((k) => !allowed.has(k)))
    throw Error("Check the architecture matrix fields.");
  if (typeof spec.problemId !== "string" || !spec.problemId.trim())
    throw Error("Choose a reference engineering problem for the matrix.");
  if (!structuralOnly && !page.problems?.some((pr) => pr.id === spec.problemId))
    throw Error("Choose an existing engineering problem for the matrix.");
  for (const flag of [
    spec.includeStudies,
    spec.includeVariants,
    spec.includeCatalog,
  ]) {
    if (flag !== undefined && typeof flag !== "boolean")
      throw Error("Matrix inclusion flags must be true or false.");
  }
}

/** Evaluate a live executive Architecture Decision Matrix across all saved studies,
 * polymorphic subsystem variants, and auto-discovered CSV hardware/architecture
 * catalogs using the compiled Float64 closed-loop kernel across all stress cases. */
export function evaluateArchitectureMatrix(
  page: Page,
  spec: ArchitectureMatrixSpec,
): ArchitectureMatrixEvaluation {
  validateMatrixSpec(page, spec);
  const refProblem = page.problems!.find((pr) => pr.id === spec.problemId)!;
  const pBase = project(page);
  const metricId = refProblem.space.objective.id;
  const metricStmt = pBase.statements.get(metricId);
  const metricQty = responseQuantity(pBase, metricId);
  const metricUnitMeta = metricQty
    ? worksheetInputUnit(metricStmt, metricQty)
    : undefined;
  const metricUnit = metricUnitMeta?.label || "";
  const toMetricDisp = (v: number) =>
    metricUnitMeta ? metricUnitMeta.fromBase(v) : v;
  const higherIsBetter = refProblem.space.objective.mode !== "min";
  const sign = higherIsBetter ? 1 : -1;
  const limit = refProblem.limits?.[metricId];
  const goalTarget = limit !== undefined ? toMetricDisp(limit) : undefined;
  const closedLoop = !!page.closures?.some((c) => c.enabled !== false);

  const includeStudies = spec.includeStudies ?? true;
  const includeVariants = spec.includeVariants ?? true;
  const includeCatalog = spec.includeCatalog ?? true;

  const rows: ArchitectureMatrixRow[] = [];
  const reqIds = refProblem.space.requirements;

  // Helper to evaluate one candidate over a targetPage + overrides across all stress cases
  const evalCandidate = (
    targetPage: Page,
    cases: { name: string; inputs: Record<string, number> }[],
    baseOverrides: Record<string, number>,
    reqForBreakdown: LiveRequest,
    probForBreakdown: EngineeringProblem,
  ) => {
    const p = targetPage === page ? pBase : project(targetPage);
    const kernel = compileDagKernel(
      targetPage,
      [metricId],
      reqIds,
      new Set(),
      p,
    );
    const allTrials = [{ name: "Nominal", inputs: {} }, ...cases];
    let worstScore: number | null = null;
    let worstCaseName = "Nominal";
    let worstMargin: number | null = null;
    let allPass: boolean | null = true;
    let anyDiverged = false;

    if (
      kernel &&
      kernel.regById.has(metricId) &&
      Object.keys(baseOverrides).every((id) => kernel.regById.has(id)) &&
      allTrials.every((t) =>
        Object.keys(t.inputs).every((id) => kernel.regById.has(id)),
      )
    ) {
      const mReg = kernel.regById.get(metricId)!;
      let hasInvalidScore = false;
      for (const trial of allTrials) {
        const res = kernel.evaluate({ ...baseOverrides, ...trial.inputs });
        if (res.diverged) {
          anyDiverged = true;
          allPass = false;
          worstCaseName = trial.name;
          worstScore = null;
          break;
        }
        const val = res.regs[mReg];
        if (!Number.isFinite(val)) {
          allPass = false;
          if (!hasInvalidScore) {
            hasInvalidScore = true;
            worstCaseName = trial.name;
            worstScore = null;
          }
          continue;
        }
        if (
          !hasInvalidScore &&
          (worstScore === null || sign * (val - worstScore) < 0)
        ) {
          worstScore = val;
          worstCaseName = trial.name;
        }
        for (const req of kernel.requirements) {
          const actual = res.regs[req.subjectReg];
          const bound = res.regs[req.boundReg];
          const margin =
            req.relationCode === 1 || req.relationCode === 3
              ? bound - actual
              : actual - bound;
          const ok =
            req.relationCode === 1
              ? actual <= bound
              : req.relationCode === 2
                ? actual >= bound
                : req.relationCode === 3
                  ? actual < bound
                  : actual > bound;
          if (!ok) allPass = false;
          if (
            Number.isFinite(margin) &&
            (worstMargin === null || margin < worstMargin)
          ) {
            worstMargin = margin;
          }
        }
      }
    } else {
      const solver = createLiveSolver(targetPage, probForBreakdown, false);
      const res = solver({ ...reqForBreakdown, free: [], budget: 1 });
      worstScore = res.point.scores[0];
      allPass = res.point.pass;
      anyDiverged = !!res.point.diverged;
      const wi = res.point.worstCases[0] ?? 0;
      worstCaseName = res.point.cases[wi]?.name ?? "Nominal";
      for (const c of res.point.cases) {
        for (const chk of c.checks) {
          if (
            chk.margin !== null &&
            (worstMargin === null || chk.margin < worstMargin)
          )
            worstMargin = chk.margin;
        }
      }
    }

    let budget: BudgetBreakdown | null = null;
    try {
      budget = analyzeBudgetBreakdown(
        targetPage,
        probForBreakdown,
        reqForBreakdown,
      );
    } catch {
      budget = null;
    }
    const regime = anyDiverged
      ? "SNOWBALL"
      : budget?.items.find((i) => i.regime)?.regime;
    return {
      score: worstScore,
      scoreDisplay: worstScore !== null ? toMetricDisp(worstScore) : null,
      pass: allPass,
      diverged: anyDiverged,
      worstCase: worstCaseName,
      worstMargin,
      regime,
      budget,
    };
  };

  // 1. Saved EngineeringProblem studies sharing the same objective
  if (includeStudies) {
    for (const pr of page.problems ?? []) {
      if (pr.space.objective.id !== metricId) continue;
      const live = pr.discoveries?.[0]?.live ?? initialLiveRequest(page, pr);
      const res = evalCandidate(page, pr.space.cases, live.inputs, live, pr);
      rows.push({
        id: `study:${pr.id}`,
        name: pr.name,
        sourceKind: "study",
        sourceLabel: "Search Space",
        unit: metricUnit,
        ...res,
        seriesSpec: {
          id: `study:${pr.id}`,
          label: pr.name,
          problemId: pr.id,
        },
      });
    }
  }

  // 2. Polymorphic Subsystem Variants on the canvas
  if (includeVariants) {
    const baseLive =
      refProblem.discoveries?.[0]?.live ?? initialLiveRequest(page, refProblem);
    for (const model of page.models ?? []) {
      if (!model.variants?.length) continue;
      for (const v of model.variants) {
        const varPage = applyVariantInMemory(page, {
          modelId: model.id,
          variantId: v.id,
        });
        const res = evalCandidate(
          varPage,
          refProblem.space.cases,
          baseLive.inputs,
          baseLive,
          refProblem,
        );
        rows.push({
          id: `variant:${model.id}:${v.id}`,
          name: `${model.name} · ${v.name}`,
          sourceKind: "variant",
          sourceLabel: "Subsystem Variant",
          unit: metricUnit,
          ...res,
          seriesSpec: {
            id: `variant:${model.id}:${v.id}`,
            label: v.name,
            variant: { modelId: model.id, variantId: v.id },
            overrides: { ...baseLive.inputs },
          },
        });
      }
    }
  }

  // 3. Auto-discovered CSV Hardware & Architecture Catalogs on the canvas
  if (includeCatalog) {
    const baseLive =
      refProblem.discoveries?.[0]?.live ?? initialLiveRequest(page, refProblem);
    const metaById = new Map(
      branchInputs(page, refProblem).map((b) => [b.id, b]),
    );
    const catalogOpts = discoverCsvHardwareCatalogs(page, refProblem);
    for (const opt of catalogOpts) {
      const siOverrides: Record<string, number> = { ...baseLive.inputs };
      for (const [rid, dispVal] of Object.entries(opt.overrides)) {
        const meta = metaById.get(rid);
        if (!meta) continue;
        siOverrides[rid] = scaleUnitValue(dispVal, meta.scale) + meta.offset;
      }
      const res = evalCandidate(
        page,
        refProblem.space.cases,
        siOverrides,
        { ...baseLive, inputs: siOverrides },
        refProblem,
      );
      rows.push({
        id: opt.id,
        name: opt.name,
        sourceKind: "catalog",
        sourceLabel: opt.source || "CSV Catalog",
        unit: metricUnit,
        ...res,
        seriesSpec: {
          id: opt.id,
          label: opt.name,
          overrides: siOverrides,
        },
      });
    }
  }

  // Rank: passing first, then best closed-loop worst-case score!
  rows.sort((a, b) => {
    const pa = a.pass === true ? 1 : 0;
    const pb = b.pass === true ? 1 : 0;
    if (pa !== pb) return pb - pa;
    if (a.score === null && b.score === null) return 0;
    if (a.score === null) return 1;
    if (b.score === null) return -1;
    return sign * (b.score - a.score);
  });

  return {
    problemId: spec.problemId,
    metricId,
    metricName: metricStmt?.name ?? metricId,
    metricUnit,
    higherIsBetter,
    ...(goalTarget !== undefined ? { goalTarget } : {}),
    closedLoop,
    rows,
  };
}
