/** Multi-Constraint Joint Inverse Solver ("Solve All") + Global Multistart +
 * Certified Infeasibility & Breakthrough Detector.
 *
 * Uses damped Levenberg-Marquardt feasibility projection and BFGS Augmented
 * Lagrangian constrained optimization over the Unified Multi-Domain Constraint
 * Evaluator (`unifiedSystem.ts`), wrapped in deterministic Halton/grid
 * multistart so non-convex local traps do not cause false walls.
 *
 * Respects persisted quantity roles (`decision`, `requirement`, `environment`,
 * `uncertain`, `constant`), physical bounds, and `changeCost` weights via
 * `quantityRoles.ts`. Distinguishes certified `"proven-infeasible"` (via
 * zero-DOF or outward-rounded interval contraction in `boundIntervals.ts`)
 * from `"no-solution-found"`.
 */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import { contract, down, outer, up, type Interval } from "./boundIntervals.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import {
  effectiveQuantityRole,
  isRoleSolverAdjustable,
  regionByIdMap,
  resolveSolverDecisionVariables,
  type ExcludedQuantityInfo,
  type QuantityRole,
  type ResolvedDecisionVar,
} from "./quantityRoles.ts";
import {
  analyzeModelCritique,
  type ModelCritiqueReport,
} from "./modelCritique.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  PRIMES,
  formatCompactNumber,
  haltonValue,
  solveLinearSystem,
} from "./solverMath.ts";
import {
  createUnifiedEvaluator,
  type UnifiedEvalSummary,
  type UnifiedGate,
} from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project, worksheetProjection } from "./worksheetProjection.ts";

export type JointSolveStatus =
  | "already-feasible"
  | "solved"
  | "proven-infeasible"
  | "no-solution-found";

export type JointSolveRequest = {
  inputIds?: string[];
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  boundsScale?: number;
  bounds?: Record<string, [number, number]>;
  objectiveId?: string;
  objectiveMode?: "min" | "max";
  objectiveWeight?: number;
  maxIterations?: number;
  /** Global multistart: true (default adaptive budget), false/0 (local only), or integer 1..24. */
  multistart?: boolean | number;
  /** Deterministic seed offset for global screening sequence (default 0). */
  seed?: number;
  /** Allow explicit inputIds to vary non-decision quantities (default false). */
  allowNonDecisionInputs?: boolean;
};

export type JointVarChange = {
  id: string;
  name: string;
  role?: QuantityRole;
  changeCost: number;
  currentValue: number;
  solvedValue: number;
  displayCurrent: number;
  displaySolved: number;
  unit: string;
  deltaPct: number;
  atBound: "low" | "high" | null;
};

export type JointGateComparison = {
  id: string;
  domain: UnifiedGate["domain"];
  scenarioId: string;
  scenarioLabel: string;
  label: string;
  unit: string;
  beforeValue: number;
  afterValue: number;
  limit: number;
  beforePass: boolean;
  afterPass: boolean;
  beforeMargin: number;
  afterMargin: number;
};

export type GateContradiction = {
  gateA: {
    id: string;
    label: string;
    domain: UnifiedGate["domain"];
    scenarioLabel: string;
  };
  gateB: {
    id: string;
    label: string;
    domain: UnifiedGate["domain"];
    scenarioLabel: string;
  };
  cosine: number;
  sharedDrivers: string[];
  proven: boolean;
  summary: string;
};

export type BreakthroughThreshold = {
  kind: "parameter" | "requirement";
  id: string;
  label: string;
  currentFormatted: string;
  requiredFormatted: string;
  requiredValue: number;
  deltaPct: number;
  summary: string;
};

export type InfeasibilityProof = {
  method: "zero-dof" | "interval-contractor";
  summary: string;
  scenarioLabel?: string;
  gateId?: string;
  gateLabel?: string;
  achievableRange?: { low: number; high: number };
  requiredRange?: { low?: number; high?: number };
};

export type JointSearchSummary = {
  startsAttempted: number;
  startsConverged: number;
  globalBestStartIndex: number;
  screeningEvaluations: number;
  totalEvaluations: number;
};

export type JointSolveResult = {
  status: JointSolveStatus;
  solved: boolean;
  iterations: number;
  beforePassCount: number;
  afterPassCount: number;
  totalGates: number;
  counts: {
    worksheet: number;
    geometry: number;
    transient: number;
    scenarios: number;
  };
  inputs: Record<string, number>;
  changes: JointVarChange[];
  excludedInputs: ExcludedQuantityInfo[];
  gates: JointGateComparison[];
  contradictions: GateContradiction[];
  breakthroughs: BreakthroughThreshold[];
  infeasibilityProof?: InfeasibilityProof;
  searchSummary: JointSearchSummary;
  objectiveBefore?: number;
  objectiveAfter?: number;
  objectiveDeltaPct?: number;
  objectiveUnit?: string;
};

/** Attempt a mathematically sound infeasibility proof over the decision box `[lo, hi]^n`
 * using the outward-rounded interval contractor in `boundIntervals.ts` across all active
 * scenarios' worksheet constraints. Returns `undefined` whenever infeasibility cannot be
 * rigorously certified (never produces false positives). */
function certifyWorksheetInfeasibility(
  page: Page,
  vars: readonly ResolvedDecisionVar[],
  allScenarios: boolean,
): InfeasibilityProof | undefined {
  // Sizing closures modify fixed-point values outside the open-loop DAG.
  if (page.closures && page.closures.length > 0) return undefined;

  const scenarios = allScenarios
    ? page.contexts
    : [page.contexts.find((c) => c.id === page.active) ?? page.contexts[0]];

  const inputs = new Map<string, Interval>();
  for (const v of vars) {
    if (!Number.isFinite(v.lo) || !Number.isFinite(v.hi)) return undefined;
    inputs.set(v.id, { low: v.lo, high: v.hi });
  }

  // Collect scenario projections and their worksheet inequality constraints.
  const scenarioEntries = scenarios.map((ctx) => {
    const sp = project(page, ctx.id);
    const fixed: Record<string, number> = {};
    if (ctx.id !== "original") {
      for (const k of Object.keys({ ...ctx.base, ...ctx.overrides })) {
        const q = responseQuantity(sp, k);
        if (q && Number.isFinite(q.value)) fixed[k] = q.value;
      }
    }
    const rules: {
      source: string;
      label: string;
      required: Interval;
    }[] = [];
    for (const r of page.regions) {
      if (sp.kinds[r.id] !== "constraint" || sp.errors.has(r.id)) continue;
      const check = sp.solved.constraints.get(r.id);
      if (!check) continue;
      const rel = check.statement.relation;
      if (rel !== "<" && rel !== "<=" && rel !== ">" && rel !== ">=") continue;
      const less = rel.startsWith("<");
      rules.push({
        source: r.id,
        label: sp.texts[r.id] || r.text,
        required: less
          ? { low: -Infinity, high: 0 }
          : { low: 0, high: Infinity },
      });
    }
    return { ctx, sp, fixed, rules };
  });

  if (scenarioEntries.every((s) => s.rules.length === 0)) return undefined;

  const budget = { remaining: 120_000 };
  const spend = (n: number) => {
    budget.remaining -= n;
    if (budget.remaining < 0) throw Error("interval-budget");
  };

  try {
    for (let pass = 0; pass < 6; pass++) {
      let changed = false;
      for (const entry of scenarioEntries) {
        for (const rule of entry.rules) {
          spend(1);
          const solved = contract({
            p: entry.sp,
            source: rule.source,
            inputs,
            fixed: entry.fixed,
            required: rule.required,
            spend,
          });
          if (!solved) continue;
          if (solved.incompatible) {
            const { original } = solved;
            const reqLow = Number.isFinite(rule.required.low)
              ? down(rule.required.low)
              : undefined;
            const reqHigh = Number.isFinite(rule.required.high)
              ? up(rule.required.high)
              : undefined;
            let achievableRange: { low: number; high: number } | undefined;
            try {
              const enclosed = outer(original.low, original.high);
              achievableRange = { low: enclosed.low, high: enclosed.high };
            } catch {
              achievableRange = undefined;
            }
            return {
              method: "interval-contractor",
              scenarioLabel: entry.ctx.label,
              gateId: rule.source,
              gateLabel: rule.label,
              ...(achievableRange ? { achievableRange } : {}),
              ...(reqLow !== undefined || reqHigh !== undefined
                ? {
                    requiredRange: {
                      ...(reqLow !== undefined ? { low: reqLow } : {}),
                      ...(reqHigh !== undefined ? { high: reqHigh } : {}),
                    },
                  }
                : {}),
              summary: `Proven infeasible by rounded interval contraction over bounds: "${rule.label}" (${entry.ctx.label}) has no feasible intersection with the remaining worksheet constraints.`,
            };
          }
          for (const t of solved.variables) {
            const input = t.input!;
            const prior = inputs.get(input)!;
            if (prior.low === t.low && prior.high === t.high) continue;
            inputs.set(input, { low: t.low, high: t.high });
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

/** Critique a joint solution at the point the solver proposes. */
export function critiqueJointSolve(
  page: Page,
  req: JointSolveRequest,
  result: JointSolveResult,
): ModelCritiqueReport {
  return analyzeModelCritique(page, {
    allScenarios: req.allScenarios,
    includeGeometry: req.includeGeometry,
    includeTransient: req.includeTransient,
    inputs: result.inputs,
    decisionIds: result.changes
      .filter((c) => c.solvedValue !== c.currentValue)
      .map((c) => c.id),
    ...(req.objectiveId
      ? { objective: { id: req.objectiveId, mode: req.objectiveMode ?? "min" } }
      : {}),
  });
}

export function solveJointSystem(
  page: Page,
  req: JointSolveRequest = {},
): JointSolveResult {
  const boundsScale = req.boundsScale ?? 3.0;
  if (
    typeof boundsScale !== "number" ||
    !Number.isFinite(boundsScale) ||
    boundsScale < 1.05 ||
    boundsScale > 25
  ) {
    throw Error("Use a finite boundsScale between 1.05 and 25.");
  }
  if (
    req.objectiveMode !== undefined &&
    req.objectiveMode !== "min" &&
    req.objectiveMode !== "max"
  ) {
    throw Error("Choose 'min' or 'max' for objectiveMode.");
  }
  const objectiveWeight = req.objectiveWeight ?? 1.0;
  if (
    typeof objectiveWeight !== "number" ||
    !Number.isFinite(objectiveWeight) ||
    objectiveWeight <= 0 ||
    objectiveWeight > 1e6
  ) {
    throw Error("Use a positive finite objectiveWeight up to 1e6.");
  }
  if (
    req.maxIterations !== undefined &&
    (!Number.isInteger(req.maxIterations) ||
      req.maxIterations < 1 ||
      req.maxIterations > 200)
  ) {
    throw Error("Use an integer maxIterations between 1 and 200.");
  }
  if (req.multistart !== undefined && typeof req.multistart !== "boolean") {
    if (
      !Number.isInteger(req.multistart) ||
      req.multistart < 0 ||
      req.multistart > 24
    ) {
      throw Error(
        "Use a boolean or integer multistart count between 0 and 24.",
      );
    }
  }
  if (
    req.seed !== undefined &&
    (!Number.isInteger(req.seed) || req.seed < 0 || req.seed > 1_000_000)
  ) {
    throw Error("Use a non-negative integer seed up to 1,000,000.");
  }
  if (req.bounds) {
    for (const [id, pair] of Object.entries(req.bounds)) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "number" ||
        typeof pair[1] !== "number" ||
        !Number.isFinite(pair[0]) ||
        !Number.isFinite(pair[1]) ||
        pair[0] > pair[1]
      ) {
        throw Error(
          `Invalid bounds for ${id}: expected [low, high] with low <= high.`,
        );
      }
    }
  }

  const p = project(page);
  const hasObjective = req.objectiveId !== undefined;
  let objectiveUnit = "";
  if (hasObjective) {
    const objId = req.objectiveId!;
    const objQ = responseQuantity(p, objId);
    if (!objQ || !Number.isFinite(objQ.value)) {
      throw Error(
        `Joint solver objective (${objId}) must be an existing finite numeric quantity.`,
      );
    }
    const ul = objQ.absolute ? "K" : unitLabel(objQ);
    objectiveUnit = ul === "1" ? "" : ul;
  }

  const includeGeometry = req.includeGeometry !== false;
  const includeTransient = req.includeTransient !== false;
  const allScenarios = req.allScenarios !== false;

  // First create unified evaluator to discover all constraints + live blueprint/mission bindings
  const prelim = createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
  });

  // Resolve adjustable decision variables respecting quantity roles, stored bounds, and change costs
  const discovery = resolveSolverDecisionVariables(page, p, {
    inputIds: req.inputIds,
    objectiveId: req.objectiveId,
    liveReferencedIds: prelim.liveReferencedIds,
    allScenarios,
    boundsScale,
    explicitBounds: req.bounds,
    allowNonDecisionInputs: req.allowNonDecisionInputs,
    callerLabel: "Joint solver",
  });
  const { vars, excluded: excludedInputs, cornerOverrides } = discovery;

  const sweptSet = new Set<string>(vars.map((v) => v.id));
  const evaluator = createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
    sweptIds: sweptSet,
  });

  // Compile fast objective evaluator when objectiveId is requested
  let evalObjective:
    | ((ov?: Readonly<Record<string, number>>) => number)
    | null = null;
  let objectiveBefore: number | undefined;
  if (hasObjective) {
    const objId = req.objectiveId!;
    const objClosures = compileSizingClosures(page, p, sweptSet);
    const objKernel = compileDagKernel(page, [objId], [], sweptSet, p);
    const objFallback = objKernel
      ? null
      : worksheetProjection.studySolver(page, [
          objId,
          ...sweptSet,
          ...objClosures.map((c) => c.loop.targetId),
        ]);
    const objStmt = p.statements.get(objId);
    evalObjective = (ov?: Readonly<Record<string, number>>): number => {
      const map = ov ? { ...ov } : {};
      if (objKernel) {
        const res = objKernel.evaluate(map);
        if (res.diverged) return NaN;
        const v = objKernel.valueOf(objId);
        return v !== undefined && Number.isFinite(v) ? v : NaN;
      }
      const qOverrides: Record<string, Quantity> = {};
      for (const [id, val] of Object.entries(map)) {
        const st = p.statements.get(id);
        const q = responseQuantity(p, id);
        if (st && q && Number.isFinite(val)) {
          qOverrides[st.name] = { ...q, value: val };
        }
      }
      const solved = objClosures.length
        ? convergeSizingClosures(objClosures, qOverrides, objFallback!).result
        : objFallback!(qOverrides);
      const qVal = objStmt ? solved.values.get(objStmt.name) : undefined;
      return qVal && Number.isFinite(qVal.value) ? qVal.value : NaN;
    };
    objectiveBefore = evalObjective();
  }

  let totalEvaluations = 1;
  const evalSystem = (ov?: Readonly<Record<string, number>>) => {
    totalEvaluations++;
    return evaluator.evaluate(ov);
  };
  const beforeEval = evaluator.evaluate();
  const beforePassCount = beforeEval.gates.filter((g) => g.pass).length;

  const uToOverrides = (uVec: readonly number[]): Record<string, number> => {
    const ov: Record<string, number> = {};
    for (let j = 0; j < vars.length; j++) {
      ov[vars[j].id] = vars[j].x0 + uVec[j] * vars[j].scale;
    }
    return ov;
  };

  const clampU = (uVec: readonly number[]): number[] =>
    uVec.map((val, j) => Math.max(vars[j].uLo, Math.min(vars[j].uHi, val)));

  const currentWithinBounds = vars.every(
    (v) => v.uLo <= 1e-12 && v.uHi >= -1e-12,
  );

  if (
    vars.length === 0 ||
    (!hasObjective &&
      currentWithinBounds &&
      (beforeEval.pass || beforeEval.gates.length === 0))
  ) {
    const zeroDofInfeasible = vars.length === 0 && !beforeEval.pass;
    const status: JointSolveStatus = beforeEval.pass
      ? "already-feasible"
      : "proven-infeasible";
    return {
      status,
      solved: beforeEval.pass,
      iterations: 0,
      beforePassCount,
      afterPassCount: beforePassCount,
      totalGates: beforeEval.gates.length,
      counts: beforeEval.counts,
      inputs: {},
      changes: [],
      excludedInputs,
      gates: beforeEval.gates.map((g) => ({
        id: g.id,
        domain: g.domain,
        scenarioId: g.scenarioId,
        scenarioLabel: g.scenarioLabel,
        label: g.label,
        unit: g.unit,
        beforeValue: g.value,
        afterValue: g.value,
        limit: g.limit,
        beforePass: g.pass,
        afterPass: g.pass,
        beforeMargin: g.margin,
        afterMargin: g.margin,
      })),
      contradictions: [],
      breakthroughs: [],
      ...(zeroDofInfeasible
        ? {
            infeasibilityProof: {
              method: "zero-dof" as const,
              summary:
                excludedInputs.length > 0
                  ? `No adjustable decision variables remain (${excludedInputs.map((e) => `${e.name}: ${e.role}`).join(", ")}) and ${beforeEval.gates.length - beforePassCount} gate(s) fail.`
                  : `No adjustable decision variables exist and ${beforeEval.gates.length - beforePassCount} gate(s) fail.`,
            },
          }
        : {}),
      searchSummary: {
        startsAttempted: 0,
        startsConverged: 0,
        globalBestStartIndex: 0,
        screeningEvaluations: 0,
        totalEvaluations,
      },
      ...(hasObjective && objectiveBefore !== undefined
        ? {
            objectiveBefore,
            objectiveAfter: objectiveBefore,
            objectiveDeltaPct: 0,
            objectiveUnit,
          }
        : {}),
    };
  }

  const n = vars.length;
  const h = 1e-4;

  // Compute scale-invariant normalized changeCost weights for well-conditioned regularization
  // while preserving exact relative cost ratios in both LM steps and cross-start ranking.
  const logMeanCost =
    vars.reduce((acc, v) => acc + Math.log(Math.max(1e-6, v.changeCost)), 0) /
    n;
  const refCost = Math.exp(logMeanCost);
  const wNorm = vars.map((v) =>
    Math.max(1e-3, Math.min(1e3, v.changeCost / refCost)),
  );

  const weightedEffort = (uVec: readonly number[]): number => {
    let sum = 0;
    for (let j = 0; j < n; j++) sum += vars[j].changeCost * uVec[j] * uVec[j];
    return sum;
  };

  const gateViolationSq = (ev: UnifiedEvalSummary, eps = 0): number => {
    let violSq = 0;
    for (const g of ev.gates) {
      if (!Number.isFinite(g.relMargin)) return Infinity;
      const def = eps - g.relMargin;
      if (def > 0) violSq += def * def;
    }
    return violSq;
  };

  const hasTransientGates = beforeEval.counts.transient > 0;
  const requestedMultistart = req.multistart ?? true;
  const extraStarts =
    requestedMultistart === false || requestedMultistart === 0
      ? 0
      : typeof requestedMultistart === "number"
        ? requestedMultistart
        : hasTransientGates
          ? Math.min(4, Math.max(3, n + 1))
          : Math.min(10, Math.max(4, 2 * n + 2));
  const seedOffset = req.seed ?? 0;

  // Helper: single-start local solver (BFGS-ALM for objective mode; weighted LM for feasibility mode)
  const objSign = (req.objectiveMode ?? "min") === "min" ? 1 : -1;

  type LocalStartOutcome = {
    startIndex: number;
    u: number[];
    ev: UnifiedEvalSummary;
    obj?: number;
    iterations: number;
    grads: Map<string, number[]>;
  };

  const runObjectiveStart = (
    startIndex: number,
    uInit: readonly number[],
    evInit: UnifiedEvalSummary,
    objInit: number,
    maxIter: number,
  ): LocalStartOutcome => {
    const objScale = Math.max(1e-6, Math.abs(objectiveBefore!));
    const w = objectiveWeight;
    const epsOpt = 2e-4;
    const fNorm = (objVal: number) =>
      (objSign * (objVal - objectiveBefore!)) / objScale;

    let u = clampU(uInit);
    let curEval = evInit;
    let curObj = objInit;
    let iters = 0;
    let lastGrads = new Map<string, number[]>();

    let bestFeasible: {
      u: number[];
      ev: UnifiedEvalSummary;
      obj: number;
    } | null =
      curEval.pass && Number.isFinite(curObj)
        ? { u: u.slice(), ev: curEval, obj: curObj }
        : null;

    const recordFeasible = (
      uVec: number[],
      ev: UnifiedEvalSummary,
      objVal: number,
    ) => {
      if (!ev.pass || !Number.isFinite(objVal)) return;
      if (
        !bestFeasible ||
        objSign * objVal < objSign * bestFeasible.obj - 1e-12
      ) {
        bestFeasible = { u: uVec.slice(), ev, obj: objVal };
      }
    };

    const mult = new Map<string, number>();
    let rho = curEval.pass ? 25 * w : 80 * w;

    const almValue = (
      ev: UnifiedEvalSummary,
      objVal: number,
      rhoVal: number,
    ): number => {
      if (!Number.isFinite(objVal)) return Infinity;
      let total = w * fNorm(objVal);
      for (const g of ev.gates) {
        if (!Number.isFinite(g.relMargin)) return Infinity;
        const lam = mult.get(g.id) ?? 0;
        const ci = epsOpt - g.relMargin;
        const a = Math.max(0, lam + rhoVal * ci);
        total += (a * a - lam * lam) / (2 * rhoVal);
      }
      return total;
    };

    const B: number[][] = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
    );
    let prevU: number[] | null = null;
    let prevGObj: number[] | null = null;
    let mu = 0.05;
    let curAlm = almValue(curEval, curObj, rho);
    let innerSinceOuter = 0;

    for (let iter = 0; iter < maxIter; iter++) {
      iters = iter + 1;
      innerSinceOuter++;

      const activeIndices: number[] = [];
      for (let i = 0; i < curEval.gates.length; i++) {
        const g = curEval.gates[i];
        const lam = mult.get(g.id) ?? 0;
        if (lam > 0 || g.relMargin < epsOpt + 0.08) {
          activeIndices.push(i);
        }
      }

      const m = activeIndices.length;
      const gObj = new Array<number>(n).fill(0);
      const gradMap = new Map<string, number[]>();
      const Jc: number[][] = Array.from({ length: m }, () =>
        new Array<number>(n).fill(0),
      );
      for (const gi of activeIndices) {
        gradMap.set(curEval.gates[gi].id, new Array<number>(n).fill(0));
      }

      for (let j = 0; j < n; j++) {
        const uP = u.slice();
        const uM = u.slice();
        uP[j] = Math.min(vars[j].uHi, u[j] + h);
        uM[j] = Math.max(vars[j].uLo, u[j] - h);
        const denom = uP[j] - uM[j];
        if (denom < 1e-12) continue;
        const ovP = uToOverrides(uP);
        const ovM = uToOverrides(uM);
        const objP = evalObjective!(ovP);
        const objM = evalObjective!(ovM);
        if (Number.isFinite(objP) && Number.isFinite(objM)) {
          gObj[j] = (fNorm(objP) - fNorm(objM)) / denom;
        }
        const evP = evalSystem(ovP);
        const evM = evalSystem(ovM);
        recordFeasible(uP, evP, objP);
        recordFeasible(uM, evM, objM);
        const mapP = new Map(evP.gates.map((g) => [g.id, g.relMargin]));
        const mapM = new Map(evM.gates.map((g) => [g.id, g.relMargin]));
        for (let k = 0; k < m; k++) {
          const g = curEval.gates[activeIndices[k]];
          const mp = mapP.get(g.id) ?? g.relMargin;
          const mm = mapM.get(g.id) ?? g.relMargin;
          const dmdu = (mp - mm) / denom;
          gradMap.get(g.id)![j] = dmdu;
          Jc[k][j] = -dmdu;
        }
      }
      lastGrads = gradMap;

      if (prevU && prevGObj) {
        const s = u.map((v, j) => v - prevU![j]);
        const y = gObj.map((v, j) => w * (v - prevGObj![j]));
        let sy = 0;
        let ss = 0;
        for (let j = 0; j < n; j++) {
          sy += s[j] * y[j];
          ss += s[j] * s[j];
        }
        if (ss > 1e-16) {
          const Bs = new Array<number>(n).fill(0);
          let sBs = 0;
          for (let i = 0; i < n; i++) {
            let sum = 0;
            for (let j = 0; j < n; j++) sum += B[i][j] * s[j];
            Bs[i] = sum;
            sBs += s[i] * sum;
          }
          let yBar = y;
          let syBar = sy;
          if (sBs > 1e-14 && sy < 0.2 * sBs) {
            const theta = (0.8 * sBs) / (sBs - sy);
            yBar = y.map((yi, i) => theta * yi + (1 - theta) * Bs[i]);
            syBar = 0.2 * sBs;
          }
          if (syBar > 1e-14 && sBs > 1e-14) {
            for (let i = 0; i < n; i++) {
              for (let j = 0; j < n; j++) {
                B[i][j] += (yBar[i] * yBar[j]) / syBar - (Bs[i] * Bs[j]) / sBs;
              }
            }
          }
        }
      }

      const aActive = activeIndices.map((gi) => {
        const g = curEval.gates[gi];
        const lam = mult.get(g.id) ?? 0;
        return Math.max(0, lam + rho * (epsOpt - g.relMargin));
      });
      const gTotal = new Array<number>(n).fill(0);
      for (let j = 0; j < n; j++) {
        let gSum = w * gObj[j];
        for (let k = 0; k < m; k++) {
          if (aActive[k] > 0) gSum += aActive[k] * Jc[k][j];
        }
        gTotal[j] = gSum;
      }

      const freeIdx: number[] = [];
      let projGradSq = 0;
      for (let j = 0; j < n; j++) {
        const atLow = u[j] <= vars[j].uLo + 1e-9 && gTotal[j] > 0;
        const atHigh = u[j] >= vars[j].uHi - 1e-9 && gTotal[j] < 0;
        if (!atLow && !atHigh) {
          freeIdx.push(j);
          projGradSq += gTotal[j] * gTotal[j];
        }
      }
      const projGradNorm = Math.sqrt(projGradSq);

      const doOuterUpdate = () => {
        let maxViol = 0;
        for (const g of curEval.gates) {
          const ci = epsOpt - g.relMargin;
          const prevLam = mult.get(g.id) ?? 0;
          const nextLam = Math.min(1e6, Math.max(0, prevLam + rho * ci));
          if (nextLam > 0) mult.set(g.id, nextLam);
          else mult.delete(g.id);
          if (ci > maxViol) maxViol = ci;
        }
        if (maxViol > 5e-4) {
          rho = Math.min(1e6, rho * 4);
        }
        curAlm = almValue(curEval, curObj, rho);
        mu = 0.05;
        innerSinceOuter = 0;
        return maxViol;
      };

      if (freeIdx.length === 0 || projGradNorm < 1e-5) {
        const maxViol = doOuterUpdate();
        if (curEval.pass && maxViol <= 3e-4 && projGradNorm < 1e-4) {
          break;
        }
        if (freeIdx.length === 0) break;
        continue;
      }

      const nf = freeIdx.length;
      const H: number[][] = Array.from({ length: nf }, () =>
        new Array<number>(nf).fill(0),
      );
      const rhs = new Array<number>(nf).fill(0);
      for (let fi = 0; fi < nf; fi++) {
        const i = freeIdx[fi];
        rhs[fi] = -gTotal[i];
        for (let fj = fi; fj < nf; fj++) {
          const j = freeIdx[fj];
          let sum = B[i][j];
          for (let k = 0; k < m; k++) {
            if (aActive[k] > 0) sum += rho * Jc[k][i] * Jc[k][j];
          }
          H[fi][fj] = sum;
          H[fj][fi] = sum;
        }
        H[fi][fi] += mu;
      }

      const duFree = solveLinearSystem(H, rhs);
      const du = new Array<number>(n).fill(0);
      if (duFree) {
        let dirDot = 0;
        for (let fi = 0; fi < nf; fi++) {
          du[freeIdx[fi]] = duFree[fi];
          dirDot += gTotal[freeIdx[fi]] * duFree[fi];
        }
        if (dirDot >= 0) {
          for (let fi = 0; fi < nf; fi++) {
            du[freeIdx[fi]] = -gTotal[freeIdx[fi]] / (1 + mu);
          }
        }
      } else {
        for (let fi = 0; fi < nf; fi++) {
          du[freeIdx[fi]] = -gTotal[freeIdx[fi]] / (1 + mu);
        }
      }

      const duNorm = Math.sqrt(du.reduce((acc, v) => acc + v * v, 0));
      if (!Number.isFinite(duNorm)) {
        for (let j = 0; j < n; j++) du[j] = 0;
      } else if (duNorm > 2.5) {
        const s = 2.5 / duNorm;
        for (let j = 0; j < n; j++) du[j] *= s;
      }

      let accepted = false;
      let stepScale = 1.0;
      for (let ls = 0; ls < 9; ls++) {
        const uCand = u.map((val, j) =>
          Math.max(vars[j].uLo, Math.min(vars[j].uHi, val + stepScale * du[j])),
        );
        const ovCand = uToOverrides(uCand);
        const candObj = evalObjective!(ovCand);
        if (!Number.isFinite(candObj)) {
          stepScale *= 0.5;
          continue;
        }
        const candEv = evalSystem(ovCand);
        recordFeasible(uCand, candEv, candObj);
        const candAlm = almValue(candEv, candObj, rho);
        if (candAlm < curAlm - 1e-11) {
          prevU = u.slice();
          prevGObj = gObj.slice();
          u = uCand;
          curEval = candEv;
          curObj = candObj;
          curAlm = candAlm;
          mu = Math.max(1e-5, mu * 0.45);
          accepted = true;
          break;
        }
        stepScale *= 0.5;
      }

      if (!accepted) {
        mu = Math.min(1e6, mu * 6);
        if (mu >= 1e4) {
          const maxViol = doOuterUpdate();
          if (curEval.pass && maxViol <= 3e-4) break;
        }
      } else if (innerSinceOuter >= 7) {
        doOuterUpdate();
      }
    }

    if (
      bestFeasible &&
      (!curEval.pass || objSign * bestFeasible.obj < objSign * curObj - 1e-12)
    ) {
      u = bestFeasible.u;
      curEval = bestFeasible.ev;
      curObj = bestFeasible.obj;
    }

    return {
      startIndex,
      u,
      ev: curEval,
      obj: curObj,
      iterations: iters,
      grads: lastGrads,
    };
  };

  const runFeasibilityStart = (
    startIndex: number,
    uInit: readonly number[],
    evInit: UnifiedEvalSummary,
    maxIter: number,
  ): LocalStartOutcome => {
    const eps = 0.008;
    const reg = 2e-4;

    const merit = (ev: UnifiedEvalSummary, uVec: readonly number[]): number => {
      let violSq = 0;
      for (const g of ev.gates) {
        if (!Number.isFinite(g.relMargin)) return Infinity;
        const def = eps - g.relMargin;
        if (def > 0) violSq += def * def;
      }
      let regSq = 0;
      for (let j = 0; j < n; j++) regSq += wNorm[j] * uVec[j] * uVec[j];
      return 0.5 * violSq + 0.5 * reg * regSq;
    };

    let u = clampU(uInit);
    let curEval = evInit;
    let curMerit = merit(curEval, u);
    let lambda = 0.05;
    let iters = 0;
    let lastGrads = new Map<string, number[]>();

    for (let iter = 0; iter < maxIter; iter++) {
      if (curEval.pass) break;
      iters = iter + 1;

      const activeIndices: number[] = [];
      for (let i = 0; i < curEval.gates.length; i++) {
        if (curEval.gates[i].relMargin < eps + 0.02) activeIndices.push(i);
      }
      if (!activeIndices.length) break;

      const m = activeIndices.length;
      const r = activeIndices.map((gi) =>
        Math.max(0, eps - curEval.gates[gi].relMargin),
      );
      const J: number[][] = Array.from({ length: m }, () =>
        new Array<number>(n).fill(0),
      );
      const gradMap = new Map<string, number[]>();
      for (const gi of activeIndices) {
        gradMap.set(curEval.gates[gi].id, new Array<number>(n).fill(0));
      }

      for (let j = 0; j < n; j++) {
        const uPlus = u.slice();
        const uMinus = u.slice();
        uPlus[j] = Math.min(vars[j].uHi, u[j] + h);
        uMinus[j] = Math.max(vars[j].uLo, u[j] - h);
        const denom = uPlus[j] - uMinus[j];
        if (denom < 1e-12) continue;
        const evP = evalSystem(uToOverrides(uPlus));
        const evM = evalSystem(uToOverrides(uMinus));
        const mapP = new Map(evP.gates.map((g) => [g.id, g.relMargin]));
        const mapM = new Map(evM.gates.map((g) => [g.id, g.relMargin]));
        for (let k = 0; k < m; k++) {
          const g = curEval.gates[activeIndices[k]];
          const mp = mapP.get(g.id) ?? g.relMargin;
          const mm = mapM.get(g.id) ?? g.relMargin;
          const dmdu = (mp - mm) / denom;
          gradMap.get(g.id)![j] = dmdu;
          J[k][j] = r[k] > 0 ? -dmdu : 0;
        }
      }
      lastGrads = gradMap;

      // Weighted normal equations: (J^T J + (lambda + reg) * diag(wNorm)) du = -(J^T r + reg * diag(wNorm) * u)
      const H: number[][] = Array.from({ length: n }, () =>
        new Array<number>(n).fill(0),
      );
      const rhs = new Array<number>(n).fill(0);
      for (let i = 0; i < n; i++) {
        let gSum = reg * wNorm[i] * u[i];
        for (let k = 0; k < m; k++) gSum += J[k][i] * r[k];
        rhs[i] = -gSum;
        for (let j = i; j < n; j++) {
          let sum = 0;
          for (let k = 0; k < m; k++) sum += J[k][i] * J[k][j];
          H[i][j] = sum;
          H[j][i] = sum;
        }
        H[i][i] += (lambda + reg) * wNorm[i];
      }

      const du = solveLinearSystem(H, rhs);
      if (!du) {
        lambda *= 10;
        if (lambda > 1e6) break;
        continue;
      }

      let accepted = false;
      let stepScale = 1.0;
      for (let ls = 0; ls < 7; ls++) {
        const uCand = u.map((val, j) =>
          Math.max(vars[j].uLo, Math.min(vars[j].uHi, val + stepScale * du[j])),
        );
        const candEval = evalSystem(uToOverrides(uCand));
        const candMerit = merit(candEval, uCand);
        if (candEval.pass || candMerit < curMerit - 1e-11) {
          u = uCand;
          curEval = candEval;
          curMerit = candMerit;
          lambda = Math.max(1e-5, lambda * 0.4);
          accepted = true;
          break;
        }
        stepScale *= 0.5;
      }
      if (!accepted) {
        lambda = Math.min(1e6, lambda * 5);
        if (lambda >= 1e5) break;
      }
    }

    return {
      startIndex,
      u,
      ev: curEval,
      iterations: iters,
      grads: lastGrads,
    };
  };

  // Compare two candidate outcomes; returns true if `a` strictly beats `b`.
  const isBetterOutcome = (
    a: LocalStartOutcome,
    b: LocalStartOutcome,
  ): boolean => {
    if (a.ev.pass && !b.ev.pass) return true;
    if (!a.ev.pass && b.ev.pass) return false;
    if (a.ev.pass && b.ev.pass) {
      if (hasObjective) {
        const oa = a.obj ?? Infinity;
        const ob = b.obj ?? Infinity;
        if (!Number.isFinite(oa)) return false;
        if (!Number.isFinite(ob)) return true;
        return objSign * oa < objSign * ob - 1e-12;
      }
      return weightedEffort(a.u) < weightedEffort(b.u) - 1e-12;
    }
    const va = gateViolationSq(a.ev);
    const vb = gateViolationSq(b.ev);
    if (va !== vb) return va < vb;
    return a.ev.worstMargin > b.ev.worstMargin;
  };

  const baseMaxIter = req.maxIterations ?? (hasObjective ? 48 : 28);
  const uStart0 = clampU(new Array<number>(n).fill(0));
  const evStart0 = currentWithinBounds
    ? beforeEval
    : evalSystem(uToOverrides(uStart0));
  const objStart0 =
    hasObjective && evalObjective
      ? currentWithinBounds
        ? objectiveBefore!
        : evalObjective(uToOverrides(uStart0))
      : undefined;

  let bestOutcome =
    hasObjective && evalObjective && objectiveBefore !== undefined
      ? runObjectiveStart(0, uStart0, evStart0, objStart0!, baseMaxIter)
      : runFeasibilityStart(0, uStart0, evStart0, baseMaxIter);

  let startsAttempted = 1;
  let startsConverged = bestOutcome.ev.pass ? 1 : 0;
  let screeningEvaluations = 0;
  let totalIterations = bestOutcome.iterations;

  // Run global deterministic screening + multi-basin polish when:
  // - multistart is enabled, AND
  // - either Start 0 failed feasibility OR we are optimizing an objective (global opt).
  const needsMultistart =
    extraStarts > 0 && (!bestOutcome.ev.pass || hasObjective);

  if (needsMultistart) {
    type ScreenCandidate = {
      u: number[];
      t: number[]; // normalized [0, 1]^n box coordinates for diversity filtering
      ev: UnifiedEvalSummary;
      obj?: number;
      violSq: number;
    };

    const candidates: ScreenCandidate[] = [];
    const pushCandidate = (tVec: number[]) => {
      const uVec = tVec.map(
        (tj, j) => vars[j].uLo + tj * (vars[j].uHi - vars[j].uLo),
      );
      const ov = uToOverrides(uVec);
      const ev = evalSystem(ov);
      screeningEvaluations++;
      const obj = hasObjective && evalObjective ? evalObjective(ov) : undefined;
      candidates.push({
        u: uVec,
        t: tVec,
        ev,
        obj,
        violSq: gateViolationSq(ev),
      });
    };

    if (n === 1) {
      // Dense 1D deterministic grid + midpoint/endpoints so narrow basins (e.g. x=2.5) are found reliably
      const gridCount = hasTransientGates
        ? Math.max(12, extraStarts * 3)
        : Math.max(25, extraStarts * 4 + 1);
      for (let i = 0; i < gridCount; i++) {
        pushCandidate([gridCount === 1 ? 0.5 : i / (gridCount - 1)]);
      }
    } else {
      // Deterministic Halton low-discrepancy sequence + box center
      const screenCount = hasTransientGates
        ? Math.min(20, Math.max(10, extraStarts * 4))
        : Math.min(64, Math.max(24, extraStarts * 6));
      pushCandidate(new Array<number>(n).fill(0.5));
      for (let s = 1; s <= screenCount; s++) {
        const tVec: number[] = [];
        for (let j = 0; j < n; j++) {
          const prime = PRIMES[j % PRIMES.length];
          tVec.push(haltonValue(s + seedOffset * 17, prime));
        }
        pushCandidate(tVec);
      }
    }

    // Any directly feasible screening point immediately updates global best
    for (const c of candidates) {
      if (c.ev.pass) {
        const directOutcome: LocalStartOutcome = {
          startIndex: startsAttempted,
          u: c.u,
          ev: c.ev,
          obj: c.obj,
          iterations: 0,
          grads: new Map(),
        };
        if (isBetterOutcome(directOutcome, bestOutcome)) {
          bestOutcome = directOutcome;
        }
      }
    }

    // Sort screening points: feasible first (by objective or effort), then lowest violation
    candidates.sort((a, b) => {
      if (a.ev.pass && !b.ev.pass) return -1;
      if (!a.ev.pass && b.ev.pass) return 1;
      if (a.ev.pass && b.ev.pass) {
        if (hasObjective) {
          const oa = a.obj ?? Infinity;
          const ob = b.obj ?? Infinity;
          if (!Number.isFinite(oa) && !Number.isFinite(ob)) return 0;
          if (!Number.isFinite(oa)) return 1;
          if (!Number.isFinite(ob)) return -1;
          return objSign * oa - objSign * ob;
        }
        return weightedEffort(a.u) - weightedEffort(b.u);
      }
      if (a.violSq !== b.violSq) return a.violSq - b.violSq;
      return b.ev.worstMargin - a.ev.worstMargin;
    });

    // Select diverse starts separated in normalized [0, 1]^n coordinates
    const minSepSq = Math.pow(0.12 / Math.sqrt(n), 2);
    const chosenStarts: ScreenCandidate[] = [];
    const boxDistSq = (a: readonly number[], b: readonly number[]) => {
      let d = 0;
      for (let j = 0; j < n; j++) {
        const diff = a[j] - b[j];
        d += diff * diff;
      }
      return d;
    };
    const start0T = uStart0.map((val, j) => {
      const span = vars[j].uHi - vars[j].uLo;
      return span > 1e-12 ? (val - vars[j].uLo) / span : 0.5;
    });

    for (const c of candidates) {
      if (chosenStarts.length >= extraStarts) break;
      if (boxDistSq(c.t, start0T) < minSepSq) continue;
      if (chosenStarts.some((prev) => boxDistSq(c.t, prev.t) < minSepSq))
        continue;
      chosenStarts.push(c);
    }
    if (chosenStarts.length < extraStarts) {
      for (const c of candidates) {
        if (chosenStarts.length >= extraStarts) break;
        if (chosenStarts.includes(c)) continue;
        chosenStarts.push(c);
      }
    }

    const evalCap = hasTransientGates ? 450 : 2200;
    const polishMaxIter = Math.max(
      14,
      Math.min(baseMaxIter, hasObjective ? 36 : 24),
    );

    for (const seedCand of chosenStarts) {
      if (totalEvaluations >= evalCap) break;
      const idx = startsAttempted++;
      const outcome =
        hasObjective && evalObjective && objectiveBefore !== undefined
          ? runObjectiveStart(
              idx,
              seedCand.u,
              seedCand.ev,
              seedCand.obj ?? evalObjective(uToOverrides(seedCand.u)),
              polishMaxIter,
            )
          : seedCand.ev.pass
            ? {
                startIndex: idx,
                u: seedCand.u,
                ev: seedCand.ev,
                iterations: 0,
                grads: new Map<string, number[]>(),
              }
            : runFeasibilityStart(idx, seedCand.u, seedCand.ev, polishMaxIter);

      totalIterations += outcome.iterations;
      if (outcome.ev.pass) startsConverged++;
      if (isBetterOutcome(outcome, bestOutcome)) {
        bestOutcome = outcome;
      }

      // In feasibility-only mode, once we have a feasible solution and have checked
      // at least 2 diverse basins (or all directly feasible screening candidates), stop early.
      if (!hasObjective && bestOutcome.ev.pass && startsConverged >= 2) {
        break;
      }
    }
  }

  const u = bestOutcome.u;
  const curEval = bestOutcome.ev;
  const lastGateGrads = bestOutcome.grads;
  const objectiveAfter = bestOutcome.obj;
  const finalOverrides = uToOverrides(u);
  const afterPassCount = curEval.gates.filter((g) => g.pass).length;
  const solved = curEval.pass;

  const changes: JointVarChange[] = vars.map((v, j) => {
    const solvedValue = finalOverrides[v.id];
    const dispCur = v.fromBase(v.x0);
    const dispSol = v.fromBase(solvedValue);
    const deltaPct =
      Math.abs(v.x0) > 1e-12
        ? ((solvedValue - v.x0) / Math.abs(v.x0)) * 100
        : 0;
    const atBound =
      Math.abs(u[j] - v.uLo) < 1e-4
        ? "low"
        : Math.abs(u[j] - v.uHi) < 1e-4
          ? "high"
          : null;
    return {
      id: v.id,
      name: v.name,
      ...(v.role !== undefined ? { role: v.role } : {}),
      changeCost: v.changeCost,
      currentValue: v.x0,
      solvedValue,
      displayCurrent: dispCur,
      displaySolved: dispSol,
      unit: v.unit,
      deltaPct,
      atBound,
    };
  });

  const beforeById = new Map(beforeEval.gates.map((g) => [g.id, g]));
  const gateComparisons: JointGateComparison[] = curEval.gates.map((g) => {
    const b = beforeById.get(g.id) ?? g;
    return {
      id: g.id,
      domain: g.domain,
      scenarioId: g.scenarioId,
      scenarioLabel: g.scenarioLabel,
      label: g.label,
      unit: g.unit,
      beforeValue: b.value,
      afterValue: g.value,
      limit: g.limit,
      beforePass: b.pass,
      afterPass: g.pass,
      beforeMargin: b.margin,
      afterMargin: g.margin,
    };
  });

  // Certified infeasibility check + local gradient opposition & breakthroughs when unsolved
  let infeasibilityProof: InfeasibilityProof | undefined;
  const contradictions: GateContradiction[] = [];
  const breakthroughs: BreakthroughThreshold[] = [];

  if (!solved) {
    infeasibilityProof = certifyWorksheetInfeasibility(
      page,
      vars,
      allScenarios,
    );
    const isProven = infeasibilityProof !== undefined;

    const tightGates = curEval.gates.filter((g) => g.relMargin < 0.06);
    if (lastGateGrads.size === 0 && tightGates.length > 0) {
      for (const g of tightGates) lastGateGrads.set(g.id, new Array(n).fill(0));
      for (let j = 0; j < n; j++) {
        const uP = u.slice();
        const uM = u.slice();
        uP[j] = Math.min(vars[j].uHi, u[j] + h);
        uM[j] = Math.max(vars[j].uLo, u[j] - h);
        const denom = uP[j] - uM[j];
        if (denom < 1e-12) continue;
        const mapP = new Map(
          evalSystem(uToOverrides(uP)).gates.map((g) => [g.id, g.relMargin]),
        );
        const mapM = new Map(
          evalSystem(uToOverrides(uM)).gates.map((g) => [g.id, g.relMargin]),
        );
        for (const g of tightGates) {
          lastGateGrads.get(g.id)![j] =
            ((mapP.get(g.id) ?? g.relMargin) -
              (mapM.get(g.id) ?? g.relMargin)) /
            denom;
        }
      }
    }

    // 1. Pairwise gradient cosine tension detection at terminal point
    const normOf = (vec: number[]) =>
      Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
    for (let i = 0; i < tightGates.length; i++) {
      for (let k = i + 1; k < tightGates.length; k++) {
        const ga = tightGates[i];
        const gb = tightGates[k];
        if (ga.pass && gb.pass) continue;
        const va = lastGateGrads.get(ga.id);
        const vb = lastGateGrads.get(gb.id);
        if (!va || !vb) continue;
        const na = normOf(va);
        const nb = normOf(vb);
        if (na < 1e-9 || nb < 1e-9) continue;
        let dot = 0;
        const opposingVars: string[] = [];
        for (let j = 0; j < n; j++) {
          dot += va[j] * vb[j];
          if (va[j] * vb[j] < -1e-6 * na * nb) {
            opposingVars.push(vars[j].name);
          }
        }
        const cos = dot / (na * nb);
        if (cos < -0.35) {
          contradictions.push({
            gateA: {
              id: ga.id,
              label: ga.label,
              domain: ga.domain,
              scenarioLabel: ga.scenarioLabel,
            },
            gateB: {
              id: gb.id,
              label: gb.label,
              domain: gb.domain,
              scenarioLabel: gb.scenarioLabel,
            },
            cosine: cos,
            sharedDrivers: opposingVars,
            proven: isProven,
            summary: isProven
              ? `${ga.label} (${ga.scenarioLabel}) directly opposes ${gb.label} (${gb.scenarioLabel}) across ${opposingVars.join(", ") || "shared inputs"} (cos = ${cos.toFixed(2)})`
              : `Local tension: ${ga.label} (${ga.scenarioLabel}) opposes ${gb.label} (${gb.scenarioLabel}) across ${opposingVars.join(", ") || "shared inputs"} at the best point reached (cos = ${cos.toFixed(2)}; infeasibility not proven)`,
          });
        }
      }
    }
    contradictions.sort((a, b) => a.cosine - b.cosine);

    // 2. Breakthrough Thresholds: probe only solver-adjustable inputs (respecting quantity roles!)
    const byId = regionByIdMap(page);
    const probeIds = page.regions
      .filter((r) => {
        if (!canVaryInput(page, p, r.id)) return false;
        const role = effectiveQuantityRole(byId.get(r.id), cornerOverrides);
        return isRoleSolverAdjustable(role);
      })
      .map((r) => r.id);

    for (const id of probeIds) {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (!st || !q || !Number.isFinite(q.value) || q.value === 0) continue;
      const uConv = worksheetInputUnit(st, q);
      const curVal = finalOverrides[id] ?? q.value;
      if (!Number.isFinite(curVal) || curVal === 0) continue;
      const probeFactors = [0.7, 0.5, 0.35, 0.2, 0.1, 1.4, 2.0, 3.0, 5.0, 8.0];
      let bestFactor: number | null = null;
      let bestDist = Infinity;
      for (const f of probeFactors) {
        const testVal = curVal * f;
        const ev = evalSystem({ ...finalOverrides, [id]: testVal });
        if (ev.pass) {
          const dist = Math.abs(Math.log(f));
          if (dist < bestDist) {
            bestDist = dist;
            bestFactor = f;
          }
        }
      }
      if (bestFactor !== null) {
        let lo = curVal;
        let hi = curVal * bestFactor;
        for (let b = 0; b < 10; b++) {
          const mid = 0.5 * (lo + hi);
          const ev = evalSystem({ ...finalOverrides, [id]: mid });
          if (ev.pass) hi = mid;
          else lo = mid;
        }
        const reqVal = hi;
        const dispCur = uConv.fromBase(q.value);
        const dispReq = uConv.fromBase(reqVal);
        const unitStr =
          uConv.label && uConv.label !== "1" ? ` ${uConv.label}` : "";
        const deltaPct = ((reqVal - q.value) / Math.abs(q.value)) * 100;
        breakthroughs.push({
          kind: "parameter",
          id,
          label: st.name,
          currentFormatted: `${formatCompactNumber(dispCur)}${unitStr}`,
          requiredFormatted: `${formatCompactNumber(dispReq)}${unitStr}`,
          requiredValue: reqVal,
          deltaPct,
          summary: `Breakthrough: ${st.name} ${reqVal < curVal ? "≤" : "≥"} ${formatCompactNumber(dispReq)}${unitStr} (${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(0)}%) unlocks all gates`,
        });
      }
    }
    breakthroughs.sort((a, b) => Math.abs(a.deltaPct) - Math.abs(b.deltaPct));

    // Also include minimum requirement relaxation for the worst failing gate
    const worstFail = curEval.gates
      .filter((g) => !g.pass)
      .sort((a, b) => a.relMargin - b.relMargin)[0];
    if (worstFail) {
      const unitStr = worstFail.unit ? ` ${worstFail.unit}` : "";
      const deltaPct =
        Math.abs(worstFail.limit) > 1e-9
          ? ((worstFail.value - worstFail.limit) / Math.abs(worstFail.limit)) *
            100
          : 0;
      breakthroughs.push({
        kind: "requirement",
        id: worstFail.id,
        label: worstFail.label,
        currentFormatted: `${formatCompactNumber(worstFail.limit)}${unitStr}`,
        requiredFormatted: `${formatCompactNumber(worstFail.value)}${unitStr}`,
        requiredValue: worstFail.value,
        deltaPct,
        summary: isProven
          ? `Or relax "${worstFail.label}" (${worstFail.scenarioLabel}) from ${formatCompactNumber(worstFail.limit)}${unitStr} to ${formatCompactNumber(worstFail.value)}${unitStr}`
          : `No feasible point found after ${startsAttempted} start${startsAttempted === 1 ? "" : "s"} — try widening bounds/restarts, or relaxing "${worstFail.label}" (${worstFail.scenarioLabel}) to ${formatCompactNumber(worstFail.value)}${unitStr}`,
      });
    }
  }

  const objectiveDeltaPct =
    hasObjective &&
    objectiveBefore !== undefined &&
    objectiveAfter !== undefined &&
    Number.isFinite(objectiveAfter)
      ? Math.abs(objectiveBefore) > 1e-12
        ? ((objectiveAfter - objectiveBefore) / Math.abs(objectiveBefore)) * 100
        : 0
      : undefined;
  const moved = u.some((v) => Math.abs(v) > 1e-6);
  const status: JointSolveStatus = !solved
    ? infeasibilityProof
      ? "proven-infeasible"
      : "no-solution-found"
    : beforeEval.pass && !moved
      ? "already-feasible"
      : "solved";

  return {
    status,
    solved,
    iterations: totalIterations,
    beforePassCount,
    afterPassCount,
    totalGates: curEval.gates.length,
    counts: curEval.counts,
    inputs: finalOverrides,
    changes,
    excludedInputs,
    gates: gateComparisons,
    contradictions,
    breakthroughs,
    ...(infeasibilityProof ? { infeasibilityProof } : {}),
    searchSummary: {
      startsAttempted,
      startsConverged,
      globalBestStartIndex: bestOutcome.startIndex,
      screeningEvaluations,
      totalEvaluations,
    },
    ...(hasObjective
      ? {
          objectiveBefore,
          objectiveAfter,
          objectiveDeltaPct,
          objectiveUnit,
        }
      : {}),
  };
}
