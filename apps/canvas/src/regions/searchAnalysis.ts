import { unscaleUnitValue } from "../notebook/scientific.ts";
import { unitLabel } from "../notebook/math.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import {
  branchInputs,
  branchStudy,
  branchValue,
  type AssumptionEdit,
  type BranchInput,
} from "./branchAssumptions.ts";
import { branchDeltaPills, branchDeltas } from "./branchDeltas.ts";
import { architectureOptions, trialPage } from "./designArchitecture.ts";
import { designFrontier } from "./designPareto.ts";
import type { DesignPoint } from "./designSpace.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import {
  createLiveSolver,
  type LiveRequest,
  type LiveResult,
} from "./liveDesign.ts";
import type { Cell } from "./liveDesign.worker.ts";
import { responseQuantity } from "./responsePlot.ts";
import { likelyConstant } from "./surfaceStudy.ts";
import { ancestors, project } from "./worksheetProjection.ts";

const shortNum = (n: number) => String(Number(n.toPrecision(4)));

export type CaseMarginRow = {
  index: number;
  name: string;
  pass: boolean | null;
  score: number | null;
  worstMargin: number | null;
  worstCheckId?: string;
  worstCheckName?: string;
  worstCheckUnit?: string;
  checks: {
    id: string;
    name: string;
    pass: boolean | null;
    margin: number | null;
    unit: string;
  }[];
};

export type TornadoRow = {
  id: string;
  name: string;
  unit: string;
  kind: "variable" | "case" | "assumption";
  isVariable: boolean;
  current: number;
  low: number;
  high: number;
  currentText: string;
  lowText: string;
  highText: string;
  lowScore: number | null;
  highScore: number | null;
  lowDelta: number | null;
  highDelta: number | null;
  bestGain: number;
  bestEnd: "low" | "high";
  bestValue: number;
  bestText: string;
  bestDeltaText: string;
  bestScore: number | null;
  bestMatch: boolean;
  bestInputs?: LiveRequest["inputs"];
  branchEdit?: Record<string, AssumptionEdit>;
  caseNames?: string[];
};

export type ToleranceMeasureRow = {
  id: string;
  name: string;
  unit: string;
  span: number;
  failContribution: number;
  worstDelta: number;
};

export type ToleranceAudit = {
  tolerancePct: number;
  evaluated: number;
  passed: number;
  matched: number;
  passRate: number;
  matchRate: number;
  worstScore: number | null;
  worstCaseName?: string;
  worstInputs?: LiveRequest["inputs"];
  measureFirst: ToleranceMeasureRow[];
};

export type ParetoAxisOption = {
  id: string;
  label: string;
  unit: string;
  kind: "objective" | "variable" | "margin";
  mode: "min" | "max";
};

export type ParetoPoint = {
  index: number;
  x: number;
  y: number;
  pass: boolean | null;
  match: boolean;
  frontier: boolean;
  current?: boolean;
  inputs: LiveRequest["inputs"];
};

export type CanvasPareto = {
  xAxis: ParetoAxisOption;
  yAxis: { id: string; label: string; unit: string; mode: "min" | "max" };
  options: ParetoAxisOption[];
  points: ParetoPoint[];
  frontier: ParetoPoint[];
};

export type ComponentSwapOption = {
  id: string;
  name: string;
  kind: "architecture" | "bundle";
  summary: string;
  score: number | null;
  delta: number | null;
  pass: boolean | null;
  match: boolean;
  referenceScore?: number | null;
  referenceMatch?: boolean;
  inputs?: LiveRequest["inputs"];
  branchEdit?: Record<string, AssumptionEdit>;
  routes?: { target: string; source: string }[];
  sourceProblemId?: string;
};

export type OptimizeSummary = {
  beforeScore: number | null;
  afterScore: number | null;
  delta: number | null;
  beforeMatch: boolean;
  afterMatch: boolean;
  pass: boolean | null;
  evaluations: number;
  inputs: LiveRequest["inputs"];
};

function fmtVal(a: BranchInput, base: number) {
  const shown = unscaleUnitValue(base - a.offset, a.scale);
  return (shortNum(shown) + (a.unit ? " " + a.unit : "")).trim();
}

function fmtDelta(a: BranchInput, from: number, to: number) {
  const diff = unscaleUnitValue(to - from, a.scale);
  return (
    (diff > 0 ? "+" : "") +
    shortNum(diff) +
    (a.unit ? " " + a.unit : "")
  ).trim();
}

function goalInfo(problem: EngineeringProblem, objectiveId: string) {
  const goals = [problem.space.objective, ...(problem.space.objectives ?? [])];
  const index = Math.max(
    0,
    goals.findIndex((g) => g.id === objectiveId),
  );
  const goal = goals[index] ?? problem.space.objective;
  const sign = goal.mode === "max" ? 1 : -1;
  return { goals, index, goal, sign };
}

/** Rank every nominal and stress case worst-margin first so bottlenecks surface immediately. */
export function analyzeCaseMargins(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  point?: DesignPoint,
): CaseMarginRow[] {
  if (!point?.cases.length) return [];
  const p = project(page);
  const { index: goalIdx } = goalInfo(problem, request.objective);
  const labelFor = (id: string) =>
    p.statements.get(id)?.name || p.texts[id] || id;
  const rows: CaseMarginRow[] = point.cases.map((c, index) => {
    let worstMargin: number | null = null;
    let worstCheckId: string | undefined;
    let worstCheckName: string | undefined;
    let worstCheckUnit: string | undefined;
    const checks = c.checks.map((ch) => {
      const name = labelFor(ch.id);
      if (
        ch.margin != null &&
        (worstMargin === null || ch.margin < worstMargin)
      ) {
        worstMargin = ch.margin;
        worstCheckId = ch.id;
        worstCheckName = name;
        worstCheckUnit = ch.unit;
      }
      return {
        id: ch.id,
        name,
        pass: ch.pass,
        margin: ch.margin,
        unit: ch.unit,
      };
    });
    return {
      index,
      name: c.name,
      pass: c.pass,
      score: c.values[goalIdx] ?? c.value,
      worstMargin,
      worstCheckId,
      worstCheckName,
      worstCheckUnit,
      checks,
    };
  });
  rows.sort((a, b) => {
    if (a.pass === false && b.pass !== false) return -1;
    if (b.pass === false && a.pass !== false) return 1;
    const am = a.worstMargin ?? Infinity;
    const bm = b.worstMargin ?? Infinity;
    return am - bm;
  });
  return rows;
}

/** Real finite-difference Sensitivity Tornado across design variables and active assumptions. */
export function computeSensitivityTornado(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  current?: LiveResult,
): TornadoRow[] {
  const solve = createLiveSolver(page, problem, request.stress);
  const base = current ?? solve({ ...request, free: [], budget: 1 });
  const { index: goalIdx, sign } = goalInfo(problem, request.objective);
  const baseScore = base.point.scores[goalIdx];
  const p = project(page);
  const upstream = new Set([
    request.objective,
    ...ancestors(p, request.objective),
    ...problem.space.requirements.flatMap((id) => [id, ...ancestors(p, id)]),
  ]);

  const rows: TornadoRow[] = [];
  const allInputs = branchInputs(page, problem);
  const constants = new Set(problem.space.constants ?? []);

  for (const item of allInputs) {
    if (constants.has(item.id)) continue;
    if (!item.axis && !upstream.has(item.id)) continue;
    if (
      !item.axis &&
      !item.cases.length &&
      (likelyConstant(item.name) || item.name === "g")
    )
      continue;

    const currentVal = item.axis
      ? (request.inputs[item.id] ?? item.value)
      : item.cases.length
        ? (problem.space.cases[item.cases[0]]?.inputs[item.id] ?? item.value)
        : item.value;
    let low: number;
    let high: number;
    if (item.axis) {
      low = item.axis.low;
      high = item.axis.high;
    } else {
      const mag = Math.abs(currentVal - item.offset) || item.scale || 1;
      const step = mag * 0.2;
      low =
        currentVal >= item.offset
          ? Math.max(item.offset, currentVal - step)
          : currentVal - step;
      high = currentVal + step;
      if (low === currentVal) low = currentVal - step * 0.5;
    }
    if (high <= low) continue;

    const evalAt = (
      val: number,
    ): {
      result?: LiveResult;
      inputs?: LiveRequest["inputs"];
      edit?: Record<string, AssumptionEdit>;
    } => {
      try {
        if (item.axis) {
          const nextInputs = { ...request.inputs, [item.id]: val };
          const result = solve({
            ...request,
            inputs: nextInputs,
            free: request.free.filter((id) => id !== item.id),
            budget: Math.min(request.budget, 12),
          });
          return { result, inputs: result.point.inputs };
        }
        const edit: Record<string, AssumptionEdit> = item.cases.length
          ? {
              [item.id]: {
                overrides: Object.fromEntries(
                  item.cases.map((ci) => [ci, branchValue(item, val)]),
                ),
              },
            }
          : {
              [item.id]: {
                include: true,
                low: branchValue(item, Math.min(item.value, val)),
                high: branchValue(item, Math.max(item.value, val)),
              },
            };
        const branched = branchStudy(
          page,
          problem,
          request,
          problem.name + " · Trial",
          edit,
          {},
        );
        const branchedProblem: EngineeringProblem = {
          ...problem,
          ...branched.settings,
        };
        const nextLive = item.cases.length
          ? branched.live
          : {
              ...branched.live,
              inputs: { ...branched.live.inputs, [item.id]: val },
            };
        const cap = adaptiveCapacity(
          branchedProblem.space,
          nextLive.stress ? branchedProblem.stress : undefined,
        );
        const bSolve = createLiveSolver(page, branchedProblem, nextLive.stress);
        const result = bSolve({
          ...nextLive,
          budget: Math.min(nextLive.budget, cap, 10),
        });
        return { result, edit };
      } catch {
        return {};
      }
    };

    const lo = evalAt(low);
    const hi = evalAt(high);
    const lowScore = lo.result?.point.scores[goalIdx] ?? null;
    const highScore = hi.result?.point.scores[goalIdx] ?? null;
    if (lowScore === null && highScore === null) continue;

    const lowDelta =
      lowScore != null && baseScore != null ? lowScore - baseScore : null;
    const highDelta =
      highScore != null && baseScore != null ? highScore - baseScore : null;
    const loGain = lowDelta != null ? sign * lowDelta : -Infinity;
    const hiGain = highDelta != null ? sign * highDelta : -Infinity;

    // Ignore assumptions with effectively zero sensitivity.
    const maxAbs = Math.max(Math.abs(lowDelta ?? 0), Math.abs(highDelta ?? 0));
    if (!item.axis && maxAbs < 1e-9) continue;

    const bestEnd: "low" | "high" = hiGain >= loGain ? "high" : "low";
    const best = bestEnd === "high" ? hi : lo;
    const bestValue = bestEnd === "high" ? high : low;
    const bestGain = Math.max(0, bestEnd === "high" ? hiGain : loGain);
    const bestScore = bestEnd === "high" ? highScore : lowScore;

    rows.push({
      id: item.id,
      name: item.name,
      unit: item.unit,
      kind: item.axis ? "variable" : item.cases.length ? "case" : "assumption",
      isVariable: !!item.axis,
      current: currentVal,
      low,
      high,
      currentText: fmtVal(item, currentVal),
      lowText: fmtVal(item, low),
      highText: fmtVal(item, high),
      lowScore,
      highScore,
      lowDelta,
      highDelta,
      bestGain,
      bestEnd,
      bestValue,
      bestText: fmtVal(item, bestValue),
      bestDeltaText: fmtDelta(item, currentVal, bestValue),
      bestScore,
      bestMatch: !!best.result?.match,
      ...(best.inputs && { bestInputs: best.inputs }),
      ...(best.edit && { branchEdit: best.edit }),
      ...(item.cases.length > 0 && {
        caseNames: item.cases.map(
          (ci) => problem.space.cases[ci]?.name ?? `Case ${ci + 1}`,
        ),
      }),
    });
  }

  rows.sort((a, b) => {
    if (b.bestGain !== a.bestGain) return b.bestGain - a.bestGain;
    const aSpan = Math.abs((a.highScore ?? 0) - (a.lowScore ?? 0));
    const bSpan = Math.abs((b.highScore ?? 0) - (b.lowScore ?? 0));
    return bSpan - aSpan;
  });
  return rows;
}

function halton(index: number, base: number) {
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37];

/** Deterministic ±tolerance% uncertainty audit + ranked "Measure first" risk attribution. */
export function computeToleranceAudit(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  tolerancePct: number,
): ToleranceAudit {
  if (!Number.isFinite(tolerancePct) || tolerancePct <= 0 || tolerancePct > 50)
    throw Error("Choose a tolerance percentage between 0.1% and 50%.");

  const solve = createLiveSolver(page, problem, request.stress);
  const { index: goalIdx, sign } = goalInfo(problem, request.objective);
  const vars = problem.space.variables;
  const frac = tolerancePct / 100;
  const baseRes = solve({ ...request, free: [], budget: 1 });
  const baseScore = baseRes.point.scores[goalIdx];

  const allInputs = new Map(branchInputs(page, problem).map((b) => [b.id, b]));

  // 1. Axial ±tolerance extremes for exact per-variable sensitivity attribution
  const measureFirst: ToleranceMeasureRow[] = [];
  let worstScore: number | null = baseScore;
  let worstCaseName: string | undefined;
  let worstInputs: LiveRequest["inputs"] | undefined = baseRes.point.inputs;
  let evaluated = 0;
  let passed = 0;
  let matched = 0;

  const record = (res: LiveResult) => {
    evaluated++;
    if (res.point.pass) passed++;
    if (res.match) matched++;
    const sc = res.point.scores[goalIdx];
    if (sc != null && (worstScore === null || sign * sc < sign * worstScore)) {
      worstScore = sc;
      worstInputs = res.point.inputs;
      const worstCase =
        res.point.cases.find((c) => c.pass === false) ??
        res.point.cases[res.point.worstCase ?? 0];
      worstCaseName = worstCase?.name;
    }
  };

  for (const v of vars) {
    const cur = request.inputs[v.id];
    const span = Math.max(Math.abs(cur) * frac, (v.high - v.low) * frac * 0.25);
    const lo = Math.max(v.low, cur - span);
    const hi = Math.min(v.high, cur + span);
    const loRes = solve({
      ...request,
      inputs: { ...request.inputs, [v.id]: lo },
      free: [],
      budget: 1,
    });
    const hiRes = solve({
      ...request,
      inputs: { ...request.inputs, [v.id]: hi },
      free: [],
      budget: 1,
    });
    record(loRes);
    record(hiRes);
    const sLo = loRes.point.scores[goalIdx];
    const sHi = hiRes.point.scores[goalIdx];
    const scoreSpan = sLo != null && sHi != null ? Math.abs(sHi - sLo) : 0;
    const failCount = (loRes.match ? 0 : 1) + (hiRes.match ? 0 : 1);
    const worstDrop =
      baseScore != null
        ? Math.max(
            0,
            sLo != null ? sign * (baseScore - sLo) : 0,
            sHi != null ? sign * (baseScore - sHi) : 0,
          )
        : scoreSpan;
    const meta = allInputs.get(v.id);
    measureFirst.push({
      id: v.id,
      name: meta?.name ?? v.id,
      unit: meta?.unit ?? "",
      span: scoreSpan,
      failContribution: failCount,
      worstDelta: worstDrop,
    });
  }

  // 2. Deterministic Halton quasi-Monte Carlo joint perturbation samples
  const jointCount = 24;
  for (let k = 1; k <= jointCount; k++) {
    const inputs = { ...request.inputs };
    vars.forEach((v, j) => {
      const cur = request.inputs[v.id];
      const delta = Math.max(
        Math.abs(cur) * frac,
        (v.high - v.low) * frac * 0.25,
      );
      const u = halton(k, PRIMES[j % PRIMES.length]) * 2 - 1;
      inputs[v.id] = Math.max(v.low, Math.min(v.high, cur + u * delta));
    });
    const res = solve({ ...request, inputs, free: [], budget: 1 });
    record(res);
  }

  measureFirst.sort((a, b) => {
    if (b.failContribution !== a.failContribution)
      return b.failContribution - a.failContribution;
    if (b.worstDelta !== a.worstDelta) return b.worstDelta - a.worstDelta;
    return b.span - a.span;
  });

  return {
    tolerancePct,
    evaluated,
    passed,
    matched,
    passRate: evaluated > 0 ? Math.round((passed / evaluated) * 100) : 0,
    matchRate: evaluated > 0 ? Math.round((matched / evaluated) * 100) : 0,
    worstScore,
    worstCaseName,
    worstInputs,
    measureFirst,
  };
}

/** Exact non-dominated Pareto Frontier directly on evaluated canvas samples. */
export function computeCanvasPareto(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  cells: (Cell | undefined)[],
  point?: DesignPoint,
  secondaryId?: string,
): CanvasPareto {
  const p = project(page);
  const { goals, index: goalIdx, goal } = goalInfo(problem, request.objective);
  const yMode: "min" | "max" = goal.mode === "max" ? "max" : "min";
  const allInputs = new Map(branchInputs(page, problem).map((b) => [b.id, b]));

  const goalMeta = (g: (typeof goals)[number]) => {
    const qty = responseQuantity(p, g.id);
    return {
      label: p.statements.get(g.id)?.name || p.texts[g.id] || g.id,
      unit: qty ? unitLabel(qty) : "",
    };
  };
  const primaryMeta = goalMeta(goal);
  const options: ParetoAxisOption[] = [];
  for (const g of goals) {
    if (g.id === goal.id) continue;
    const gm = goalMeta(g);
    options.push({
      id: "obj:" + g.id,
      label: gm.label,
      unit: gm.unit,
      kind: "objective",
      mode: g.mode === "max" ? "max" : "min",
    });
  }
  if (problem.space.requirements.length > 0) {
    options.push({
      id: "margin",
      label: "Worst check margin",
      unit: "",
      kind: "margin",
      mode: "max",
    });
  }
  for (const v of problem.space.variables) {
    const meta = allInputs.get(v.id);
    options.push({
      id: "var:" + v.id,
      label: meta?.name ?? p.statements.get(v.id)?.name ?? v.id,
      unit: meta?.unit ?? "",
      kind: "variable",
      mode: "min",
    });
  }

  const xAxis = options.find((o) => o.id === secondaryId) ??
    options[0] ?? {
      id: "margin",
      label: "Margin",
      unit: "",
      kind: "margin" as const,
      mode: "max" as const,
    };

  const extractX = (
    scores: (number | null)[],
    margins: (number | null)[],
    inputs: LiveRequest["inputs"],
  ): number | null => {
    if (xAxis.kind === "objective") {
      const id = xAxis.id.slice(4);
      const j = goals.findIndex((g) => g.id === id);
      return j >= 0 ? (scores[j] ?? null) : null;
    }
    if (xAxis.kind === "margin") {
      let least = Infinity;
      for (const m of margins) {
        if (m == null) return null;
        least = Math.min(least, m);
      }
      return Number.isFinite(least) ? least : null;
    }
    const id = xAxis.id.slice(4);
    const raw = inputs[id];
    if (raw == null) return null;
    const meta = allInputs.get(id);
    return meta ? unscaleUnitValue(raw - meta.offset, meta.scale) : raw;
  };

  const rawPoints: ParetoPoint[] = [];
  for (const [i, c] of cells.entries()) {
    if (!c || c.score == null) continue;
    const xv = extractX(c.scores, c.margins, c.inputs);
    if (xv == null || !Number.isFinite(xv)) continue;
    rawPoints.push({
      index: i,
      x: xv,
      y: c.score,
      pass: c.pass,
      match: c.match,
      frontier: false,
      inputs: c.inputs,
    });
  }

  if (point && point.scores[goalIdx] != null) {
    const pMargins = problem.space.requirements.map((id, j) => {
      let least = Infinity;
      for (const c of point.cases) {
        const ch = c.checks[j];
        if (ch?.id !== id || ch.margin == null) return null;
        least = Math.min(least, ch.margin);
      }
      return Number.isFinite(least) ? least : null;
    });
    const xv = extractX(point.scores, pMargins, point.inputs);
    if (xv != null && Number.isFinite(xv)) {
      rawPoints.push({
        index: -1,
        x: xv,
        y: point.scores[goalIdx]!,
        pass: point.pass,
        match: point.pass === true,
        frontier: false,
        current: true,
        inputs: point.inputs,
      });
    }
  }

  const eligible = rawPoints
    .map((pt, idx) => ({ pt, idx }))
    .filter(({ pt }) => pt.pass === true);
  const rankPool = eligible.length
    ? eligible
    : rawPoints.map((pt, idx) => ({ pt, idx }));
  const ranked = rankPool
    .sort((a, b) => (yMode === "max" ? b.pt.y - a.pt.y : a.pt.y - b.pt.y))
    .map((item) => item.idx);

  const syntheticGoals = [
    { ...goal, mode: yMode },
    { ...goal, id: xAxis.id, name: xAxis.label, mode: xAxis.mode },
  ];
  const frontierIdx = new Set(
    designFrontier(
      ranked,
      rawPoints.map((pt) => ({ scores: [pt.y, pt.x] })),
      syntheticGoals,
    ),
  );
  for (const idx of frontierIdx) rawPoints[idx].frontier = true;
  const frontier = rawPoints
    .filter((pt) => pt.frontier)
    .sort((a, b) => a.x - b.x);

  return {
    xAxis,
    yAxis: {
      id: goal.id,
      label: primaryMeta.label,
      unit: primaryMeta.unit,
      mode: yMode,
    },
    options,
    points: rawPoints,
    frontier,
  };
}

/** Discover coupled Architecture Route Swaps + Multi-Parameter Component Bundles on the canvas. */
export function computeComponentSwaps(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  current?: LiveResult,
): ComponentSwapOption[] {
  const solve = createLiveSolver(page, problem, request.stress);
  const base = current ?? solve({ ...request, free: [], budget: 1 });
  const { index: goalIdx } = goalInfo(problem, request.objective);
  const baseScore = base.point.scores[goalIdx];
  const results: ComponentSwapOption[] = [];

  // 1. Model-based Architecture Route Swaps (when the workspace defines swappable subsystem models)
  try {
    const arch = architectureOptions(page, problem.id);
    for (const swap of arch.swaps.slice(0, 6)) {
      try {
        const nextPage = trialPage(page, problem.id, swap.routes);
        const sSolve = createLiveSolver(nextPage, problem, request.stress);
        const res = sSolve({
          ...request,
          budget: Math.min(request.budget, 16),
        });
        const sc = res.point.scores[goalIdx];
        results.push({
          id: "arch:" + swap.name,
          name: swap.name,
          kind: "architecture",
          summary: `${swap.routes.length} routed signal${swap.routes.length === 1 ? "" : "s"}`,
          score: sc,
          delta: sc != null && baseScore != null ? sc - baseScore : null,
          pass: res.point.pass,
          match: res.match,
          inputs: res.point.inputs,
          routes: swap.routes,
        });
      } catch {
        // Skip incompatible/cyclic route swaps silently
      }
    }
  } catch {
    // Workspace has no swappable model ports — fall through cleanly to coupled bundles
  }

  // 2. Sibling Branch / Concept Assumption Bundles (evaluate each sibling concept's coupled assumptions)
  const siblings = (page.problems ?? []).filter(
    (other) =>
      other.id !== problem.id &&
      other.space.objective.id === problem.space.objective.id &&
      [other.space.objective, ...(other.space.objectives ?? [])].some(
        (g) => g.id === request.objective,
      ),
  );
  for (const other of siblings.slice(0, 5)) {
    const deltas = branchDeltas(page, problem, other);
    if (!deltas.length) continue;
    const pills = branchDeltaPills(deltas);
    const summary = pills
      .slice(0, 3)
      .map((p) => p.label)
      .join(" · ");
    try {
      const otherEntry = other.discoveries?.at(-1);
      const otherGoals = [
        other.space.objective,
        ...(other.space.objectives ?? []),
      ];
      const otherGoalIdx = otherGoals.findIndex(
        (g) => g.id === request.objective,
      );
      if (otherGoalIdx < 0) continue;
      const otherGoalModes = new Map(otherGoals.map((g) => [g.id, g.mode]));
      const otherVarIds = new Set(other.space.variables.map((v) => v.id));
      const otherStress = Boolean(
        other.stress && (otherEntry?.live?.stress ?? request.stress),
      );
      const otherCapacity = adaptiveCapacity(
        other.space,
        otherStress ? other.stress : undefined,
      );
      const seedLive = otherEntry?.live;
      const otherLive: LiveRequest = {
        inputs: Object.fromEntries(
          other.space.variables.map((v) => {
            const raw =
              seedLive?.inputs?.[v.id] ??
              request.inputs[v.id] ??
              (v.low + v.high) / 2;
            const val = Number.isFinite(raw) ? raw : (v.low + v.high) / 2;
            return [v.id, Math.max(v.low, Math.min(v.high, val))];
          }),
        ),
        free: [
          ...new Set(
            (seedLive?.free ?? request.free).filter((id) =>
              otherVarIds.has(id),
            ),
          ),
        ],
        objective: request.objective,
        limits: Object.fromEntries(
          Object.entries(seedLive?.limits ?? request.limits).filter(
            ([id, limit]) => {
              const mode = otherGoalModes.get(id);
              return (
                mode !== undefined &&
                Number.isFinite(limit) &&
                (mode !== "target" || limit >= 0)
              );
            },
          ),
        ),
        stress: otherStress,
        budget: Math.min(
          Math.max(1, seedLive?.budget ?? request.budget),
          otherCapacity,
          12,
        ),
      };
      const oSolve = createLiveSolver(page, other, otherLive.stress);
      const oRes = oSolve(otherLive);
      // Also cross-evaluate the sibling's input vector inside THIS problem's original stress cases
      const sharedInputs = { ...request.inputs };
      for (const v of problem.space.variables) {
        if (Object.hasOwn(oRes.point.inputs, v.id)) {
          sharedInputs[v.id] = Math.max(
            v.low,
            Math.min(v.high, oRes.point.inputs[v.id]),
          );
        }
      }
      const refRes = solve({
        ...request,
        inputs: sharedInputs,
        free: [],
        budget: 1,
      });
      const sc = oRes.point.scores[otherGoalIdx];
      results.push({
        id: "bundle:" + other.id,
        name: other.name,
        kind: "bundle",
        summary,
        score: sc,
        delta: sc != null && baseScore != null ? sc - baseScore : null,
        pass: oRes.point.pass,
        match: oRes.match,
        referenceScore: refRes.point.scores[goalIdx],
        referenceMatch: refRes.match,
        inputs: sharedInputs,
        sourceProblemId: other.id,
      });
    } catch {
      // Skip unsolvable sibling
    }
  }

  // 3. Coupled Top-2 Sensitivity Bundle (combines the top 2 independent Tornado gains into one bundle)
  const tornado = computeSensitivityTornado(page, problem, request, base);
  const topAssumptions = tornado
    .filter((t) => !t.isVariable && t.branchEdit && t.bestGain > 0)
    .slice(0, 2);
  if (topAssumptions.length === 2) {
    const combinedEdit: Record<string, AssumptionEdit> = {
      ...topAssumptions[0].branchEdit,
      ...topAssumptions[1].branchEdit,
    };
    try {
      const branched = branchStudy(
        page,
        problem,
        request,
        problem.name + " · Combined",
        combinedEdit,
        {},
      );
      const branchedProblem: EngineeringProblem = {
        ...problem,
        ...branched.settings,
      };
      const bSolve = createLiveSolver(
        page,
        branchedProblem,
        branched.live.stress,
      );
      const bRes = bSolve({
        ...branched.live,
        budget: Math.min(branched.live.budget, 16),
      });
      const sc = bRes.point.scores[goalIdx];
      results.push({
        id: "bundle:top2-assumptions",
        name: "Combined top-2 relief",
        kind: "bundle",
        summary: `${topAssumptions[0].name} ${topAssumptions[0].bestDeltaText} · ${topAssumptions[1].name} ${topAssumptions[1].bestDeltaText}`,
        score: sc,
        delta: sc != null && baseScore != null ? sc - baseScore : null,
        pass: bRes.point.pass,
        match: bRes.match,
        referenceScore: baseScore,
        referenceMatch: base.match,
        branchEdit: combinedEdit,
      });
    } catch {
      // Skip if combined branch cannot be constructed
    }
  }

  return results;
}

/** Multi-variable Optimize Here: release all design variables simultaneously within bounds. */
export function optimizeAllVariables(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
): OptimizeSummary {
  const solve = createLiveSolver(page, problem, request.stress);
  const {
    goals,
    index: goalIdx,
    goal,
    sign,
  } = goalInfo(problem, request.objective);
  const before = solve({ ...request, free: [], budget: 1 });
  const beforeScore = before.point.scores[goalIdx];
  const cap = adaptiveCapacity(
    problem.space,
    request.stress ? problem.stress : undefined,
  );
  const budget = Math.max(
    request.budget,
    Math.min(cap, Math.max(60, problem.space.variables.length * 32)),
  );
  let best = solve({
    ...request,
    free: problem.space.variables.map((v) => v.id),
    budget,
  });
  let totalEvals = best.evaluations;

  // Projected exact-gradient polish using forward-mode dual-number auto-diff
  // (including Implicit Function Theorem closed-loop derivatives). Every step
  // is verified against the full multi-case solver so requirements stay satisfied.
  if (goal.mode !== "target" && best.point.scores[goalIdx] !== null) {
    const passRank = (p: boolean | null) =>
      p === true ? 2 : p === false ? 1 : 0;
    const otherLimitsOk = (pt: DesignPoint) =>
      goals.every((g, j) => {
        if (j === goalIdx || !Object.hasOwn(request.limits, g.id)) return true;
        const val = pt.scores[j];
        if (val === null) return false;
        const gSign = g.mode === "max" ? 1 : -1;
        return gSign * (val - request.limits[g.id]) >= 0;
      });
    const varIds = problem.space.variables.map((v) => v.id);
    const kernel = compileDagKernel(
      page,
      [request.objective],
      problem.space.requirements,
      new Set(varIds),
    );
    if (kernel) {
      let cur = { ...best.point.inputs };
      for (let step = 0; step < 6; step++) {
        // Compute exact gradient in the worst active case
        const worstIdx = best.point.worstCases[goalIdx] ?? 0;
        const caseOverrides =
          worstIdx > 0 ? (problem.space.cases[worstIdx - 1]?.inputs ?? {}) : {};
        const grad = kernel.gradient(
          { ...cur, ...caseOverrides },
          request.objective,
          varIds,
        );
        if (grad.diverged) break;
        // Scale step per variable by its search span and gradient direction
        let norm = 0;
        const dir: Record<string, number> = {};
        for (const v of problem.space.variables) {
          const g = grad.partials[v.id];
          if (!Number.isFinite(g)) continue;
          const scaled = sign * g * (v.high - v.low);
          dir[v.id] = scaled;
          norm = Math.max(norm, Math.abs(scaled));
        }
        if (norm < 1e-12) break;
        let improved = false;
        for (const alpha of [0.16, 0.06, 0.02]) {
          const cand: Record<string, number> = { ...cur };
          for (const v of problem.space.variables) {
            const d = (dir[v.id] ?? 0) / norm;
            cand[v.id] = Math.max(
              v.low,
              Math.min(v.high, cur[v.id] + alpha * d * (v.high - v.low)),
            );
          }
          const trial = solve({
            ...request,
            inputs: cand,
            free: [],
            budget: 1,
          });
          totalEvals++;
          const curScore = best.point.scores[goalIdx];
          const trialScore = trial.point.scores[goalIdx];
          const betterFeas =
            passRank(trial.point.pass) > passRank(best.point.pass);
          const sameOrBetterFeas =
            passRank(trial.point.pass) >= passRank(best.point.pass);
          const betterMatch = trial.match && !best.match;
          const sameOrBetterMatch = trial.match || !best.match;
          const betterOtherLimits =
            trial.point.pass === true &&
            otherLimitsOk(trial.point) &&
            !otherLimitsOk(best.point);
          const sameOrBetterOtherLimits =
            otherLimitsOk(trial.point) || !otherLimitsOk(best.point);
          if (
            trialScore !== null &&
            sameOrBetterFeas &&
            sameOrBetterMatch &&
            (betterFeas ||
              betterMatch ||
              betterOtherLimits ||
              (sameOrBetterOtherLimits &&
                curScore !== null &&
                sign * (trialScore - curScore) > 1e-9))
          ) {
            best = trial;
            cur = { ...trial.point.inputs };
            improved = true;
            break;
          }
        }
        if (!improved) break;
      }
    }
  }

  const afterScore = best.point.scores[goalIdx];
  return {
    beforeScore,
    afterScore,
    delta:
      beforeScore != null && afterScore != null
        ? afterScore - beforeScore
        : null,
    beforeMatch: before.match,
    afterMatch: best.match,
    pass: best.point.pass,
    evaluations: totalEvals,
    inputs: best.point.inputs,
  };
}
