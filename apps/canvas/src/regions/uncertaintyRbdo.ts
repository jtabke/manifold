/** Reliability-Based Design Optimization (RBDO) + Monte Carlo Verification.
 *
 * Optimizes design variables via Augmented Lagrangian + Powell-damped BFGS /
 * Projected Levenberg-Marquardt over reliability-shifted margins
 * `margin_k(x) - z_target * sigma_k(x) >= 0`, paired with deterministic Monte
 * Carlo verification over Manifold's compiled uncertainty engine. */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  createSeededRng,
  sampleStandardNormal,
  solveDampedLinearSystem,
  solveLinearSystem,
} from "./solverMath.ts";
import { resolveSymbolReferenceStrict } from "./systemDslSymbols.ts";
import {
  createCompiledUncertaintyEngine,
  evaluateInputNoise,
  normalInvCdf,
  type CompiledUncertaintyEngine,
  type InputUncertaintySpec,
  type UncertainGateSummary,
  type UncertaintyPropagationResult,
} from "./uncertaintyCore.ts";
import { createUnifiedEvaluator } from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
} from "./worksheetProjection.ts";

// ============================================================================
// Public RBDO Types
// ============================================================================

export type RbdoRequest = {
  /** Uncertain inputs (manufacturing tolerances, environmental noise, material scatter). */
  uncertainties: readonly InputUncertaintySpec[];
  /** Design variables to optimize (accepts `@symbol`, `subsystem.symbol`, or region ID).
   * If omitted, auto-discovers editable upstream design variables. */
  designInputs?: readonly string[];
  /** Optional bounds per design variable (keyed by region ID or `@symbol`), in base SI units. */
  bounds?: Readonly<Record<string, readonly [number, number]>>;
  /** Multiplicative bound expansion around current nominal when explicit bounds aren't given (default `4.0`). */
  boundsScale?: number;
  /** Optional objective quantity to minimize or maximize (accepts `@symbol` or region ID). */
  objectiveId?: string;
  /** Direction for objective optimization (default `"min"`). */
  objectiveMode?: "min" | "max";
  /** Relative weight on objective vs reliability feasibility (default `1.0`). */
  objectiveWeight?: number;
  /** Target yield percentage in `(50, 99.9999]` (default `99.73` -> 3σ / Cpk >= 1.0 when unspecified). */
  targetYieldPct?: number;
  /** Optional explicit Cpk target (e.g. `1.0` for 3σ, `1.33` for 4σ). */
  targetCpk?: number;
  /** Include 2D Blueprint clearance gates (default `true`). */
  includeGeometry?: boolean;
  /** Include State-Space & Mission ODE transient gates (default `true`). */
  includeTransient?: boolean;
  /** Evaluate across all saved operating scenarios (default `true`). */
  allScenarios?: boolean;
  /** Maximum optimizer iterations (default `60`). */
  maxIterations?: number;
  /** Number of deterministic Monte Carlo verification draws (default `500`). */
  mcSamples?: number;
  /** Deterministic PRNG seed for Monte Carlo verification (default `20260401`). */
  mcSeed?: number;
};

export type RbdoVarChange = {
  id: string;
  name: string;
  unit: string;
  beforeValue: number;
  afterValue: number;
  displayBefore: number;
  displayAfter: number;
  deltaPct: number;
  atBound: "low" | "high" | null;
};

export type RbdoMonteCarloSummary = {
  samples: number;
  seed: number;
  passCount: number;
  empiricalYieldPct: number;
  perGateYieldPct: Record<string, number>;
  elapsedMs: number;
};

export type RbdoResult = {
  status: "already-reliable" | "solved" | "infeasible";
  solved: boolean;
  iterations: number;
  elapsedMs: number;
  targetYieldPct: number;
  targetZ: number;
  inputs: Record<string, number>;
  changes: RbdoVarChange[];
  before: UncertaintyPropagationResult;
  after: UncertaintyPropagationResult;
  monteCarlo: RbdoMonteCarloSummary;
  objectiveBefore?: number;
  objectiveAfter?: number;
  objectiveDeltaPct?: number;
  objectiveUnit?: string;
};

// ============================================================================
// Monte Carlo Verification
// ============================================================================

function runMonteCarloVerification(
  engine: CompiledUncertaintyEngine,
  designOverrides: Readonly<Record<string, number>>,
  samples: number,
  seed: number,
): RbdoMonteCarloSummary {
  const t0 = performance.now();
  const rng = createSeededRng(seed);
  const noises = engine.resolvedInputs.map((u) =>
    evaluateInputNoise(u, designOverrides),
  );

  let passCount = 0;
  const gatePassCounts = new Map<string, number>();

  for (let s = 0; s < samples; s++) {
    const sampleOv: Record<string, number> = { ...designOverrides };
    for (let i = 0; i < noises.length; i++) {
      const u = noises[i];
      if (u.distribution === "normal") {
        sampleOv[u.id] = u.nominal + u.sigma * sampleStandardNormal(rng);
      } else {
        sampleOv[u.id] = u.nominal + u.halfWidth * (2 * rng() - 1);
      }
    }

    const gateResults = engine.evaluatePointGates(sampleOv);
    let allPass = true;
    for (let g = 0; g < gateResults.length; g++) {
      const gr = gateResults[g];
      if (gr.pass) {
        gatePassCounts.set(gr.id, (gatePassCounts.get(gr.id) ?? 0) + 1);
      } else {
        allPass = false;
        if (!gatePassCounts.has(gr.id)) gatePassCounts.set(gr.id, 0);
      }
    }
    if (allPass) passCount++;
  }

  const perGateYieldPct: Record<string, number> = {};
  for (const [id, count] of gatePassCounts.entries()) {
    perGateYieldPct[id] = samples > 0 ? (count / samples) * 100 : 100;
  }

  return {
    samples,
    seed,
    passCount,
    empiricalYieldPct: samples > 0 ? (passCount / samples) * 100 : 100,
    perGateYieldPct,
    elapsedMs: performance.now() - t0,
  };
}

// ============================================================================
// Reliability-Based Design Optimization (RBDO) Solver
// ============================================================================

/** Reliability-Based Design Optimization (RBDO):
 * Optimizes design variables so that every unified gate satisfies
 *   margin_k(x) - z_target * sigma_k(x) >= 0
 * while optionally minimizing/maximizing an engineering objective, then verifies
 * the converged design with an independent deterministic Monte Carlo run. */
export function solveReliableDesign(
  page: Page,
  request: RbdoRequest,
): RbdoResult {
  const tStart = performance.now();

  if (!request || !Array.isArray(request.uncertainties)) {
    throw Error("RBDO request requires an uncertainties array.");
  }

  const boundsScale = request.boundsScale ?? 4.0;
  if (
    typeof boundsScale !== "number" ||
    !Number.isFinite(boundsScale) ||
    boundsScale < 1.05 ||
    boundsScale > 50
  ) {
    throw Error("Use a finite boundsScale between 1.05 and 50.");
  }
  if (
    request.objectiveMode !== undefined &&
    request.objectiveMode !== "min" &&
    request.objectiveMode !== "max"
  ) {
    throw Error("Choose 'min' or 'max' for objectiveMode.");
  }
  const objectiveWeight = request.objectiveWeight ?? 1.0;
  if (
    typeof objectiveWeight !== "number" ||
    !Number.isFinite(objectiveWeight) ||
    objectiveWeight <= 0 ||
    objectiveWeight > 1e6
  ) {
    throw Error("Use a positive finite objectiveWeight up to 1e6.");
  }
  const maxIterations = request.maxIterations ?? 60;
  if (
    !Number.isSafeInteger(maxIterations) ||
    maxIterations < 1 ||
    maxIterations > 250
  ) {
    throw Error("Use an integer maxIterations between 1 and 250.");
  }
  const mcSamples = request.mcSamples ?? 500;
  if (!Number.isSafeInteger(mcSamples) || mcSamples < 1 || mcSamples > 50000) {
    throw Error("Use an integer mcSamples between 1 and 50000.");
  }
  const mcSeed = request.mcSeed ?? 20260401;

  const explicitYield = request.targetYieldPct !== undefined;
  const targetYieldPct = request.targetYieldPct ?? 99.73;
  if (
    typeof targetYieldPct !== "number" ||
    !Number.isFinite(targetYieldPct) ||
    targetYieldPct <= 50 ||
    targetYieldPct >= 100
  ) {
    throw Error("targetYieldPct must be a finite number in (50, 100).");
  }
  if (
    request.targetCpk !== undefined &&
    (typeof request.targetCpk !== "number" ||
      !Number.isFinite(request.targetCpk) ||
      request.targetCpk < 0)
  ) {
    throw Error("targetCpk must be a non-negative finite number.");
  }

  // Default 99.73% with no explicit Cpk maps to exact 3σ (Cpk >= 1.0);
  // explicit targetYieldPct maps via Phi^{-1}(p), bounded below by 3 * targetCpk if provided.
  const zFromYield = normalInvCdf(targetYieldPct / 100);
  const zFromCpk = request.targetCpk !== undefined ? 3 * request.targetCpk : 0;
  const targetZ =
    !explicitYield && request.targetCpk === undefined
      ? Math.max(3.0, zFromYield)
      : Math.max(zFromYield, zFromCpk);
  const pTarget = targetYieldPct / 100;

  const p = project(page);

  // Resolve optional objective
  let objectiveId: string | undefined;
  let objectiveUnit = "";
  if (request.objectiveId !== undefined) {
    objectiveId = resolveSymbolReferenceStrict(page, request.objectiveId);
    const objQ = responseQuantity(p, objectiveId);
    if (!objQ || !Number.isFinite(objQ.value) || p.errors.has(objectiveId)) {
      throw Error(
        `RBDO objective "${request.objectiveId}" must resolve to an existing finite numeric quantity.`,
      );
    }
    const ul = objQ.absolute ? "K" : unitLabel(objQ);
    objectiveUnit = ul === "1" ? "" : ul;
  }

  // Resolve explicit bounds (accepting `@symbol` or region ID keys)
  const resolvedBounds = new Map<string, [number, number]>();
  if (request.bounds !== undefined) {
    if (
      !request.bounds ||
      typeof request.bounds !== "object" ||
      Array.isArray(request.bounds)
    ) {
      throw Error("RBDO bounds must be an object of [low, high] pairs.");
    }
    for (const [key, pair] of Object.entries(request.bounds)) {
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
          `RBDO bounds for "${key}" must be finite [low, high] with low <= high.`,
        );
      }
      const rid = resolveSymbolReferenceStrict(page, key);
      resolvedBounds.set(rid, [pair[0], pair[1]]);
    }
  }

  // Discover design variables
  const includeGeometry = request.includeGeometry !== false;
  const includeTransient = request.includeTransient !== false;
  const allScenarios = request.allScenarios !== false;

  let chosenIds: string[];
  if (request.designInputs && request.designInputs.length > 0) {
    chosenIds = [
      ...new Set(
        request.designInputs.map((ref) =>
          resolveSymbolReferenceStrict(page, ref),
        ),
      ),
    ].slice(0, 32);
    for (const id of chosenIds) {
      if (!canVaryInput(page, p, id)) {
        throw Error(`RBDO design input (${id}) must be an editable quantity.`);
      }
    }
  } else {
    const cornerOverrides = new Set<string>();
    if (allScenarios && page.contexts.length > 1) {
      for (const ctx of page.contexts) {
        if (ctx.id === "original") continue;
        for (const k of Object.keys(ctx.overrides)) cornerOverrides.add(k);
      }
    }
    const prelim = createUnifiedEvaluator(page, {
      includeGeometry,
      includeTransient,
      allScenarios,
    });
    const candidateSet = new Set<string>();
    if (objectiveId) {
      candidateSet.add(objectiveId);
      for (const a of ancestors(p, objectiveId)) candidateSet.add(a);
    }
    for (const r of page.regions) {
      if (p.kinds[r.id] !== "constraint" || p.errors.has(r.id)) continue;
      const st = p.statements.get(r.id);
      const subjId = st
        ? (p.bindings[r.id]?.[st.name] ?? p.sources[st.name]?.[0])
        : undefined;
      for (const a of ancestors(p, r.id)) candidateSet.add(a);
      if (subjId) {
        candidateSet.add(subjId);
        for (const a of ancestors(p, subjId)) candidateSet.add(a);
      }
    }
    for (const refId of prelim.liveReferencedIds) {
      candidateSet.add(refId);
      for (const a of ancestors(p, refId)) candidateSet.add(a);
    }
    const allEditable = [...candidateSet].filter((id) =>
      canVaryInput(page, p, id),
    );
    const designEditable = allEditable.filter((id) => !cornerOverrides.has(id));
    chosenIds = (
      designEditable.length > 0 ? designEditable : allEditable
    ).slice(0, 32);
  }

  const vars = chosenIds
    .map((id) => {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (!st || !q || !Number.isFinite(q.value)) return null;
      const u = worksheetInputUnit(st, q);
      const x0 = q.value;
      const scale = Math.max(Math.abs(x0), 1e-6);
      const custom = resolvedBounds.get(id);
      const lo = custom
        ? custom[0]
        : x0 > 0
          ? x0 / boundsScale
          : x0 - scale * (boundsScale - 1);
      const hi = custom
        ? custom[1]
        : x0 > 0
          ? x0 * boundsScale
          : x0 + scale * (boundsScale - 1);
      return {
        id,
        name: st.name,
        x0,
        scale,
        lo,
        hi,
        uLo: (lo - x0) / scale,
        uHi: (hi - x0) / scale,
        unit: u.label && u.label !== "1" ? u.label : "",
        fromBase: u.fromBase,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const sweptSet = new Set<string>(vars.map((v) => v.id));

  // Build ONE compiled uncertainty engine reused across all optimizer iterations + MC check
  const engine = createCompiledUncertaintyEngine(page, request.uncertainties, {
    outputIds: objectiveId ? [objectiveId] : undefined,
    includeGeometry,
    includeTransient,
    allScenarios,
    extraSweptIds: sweptSet,
  });

  // Compile fast objective evaluator when objectiveId is requested
  let evalObjective:
    | ((ov?: Readonly<Record<string, number>>) => number)
    | null = null;
  let objectiveBefore: number | undefined;
  if (objectiveId) {
    const objId = objectiveId;
    const objClosures = compileSizingClosures(page, p, sweptSet);
    const objKernel =
      engine.primaryKernel && engine.primaryKernel.regById.has(objId)
        ? engine.primaryKernel
        : compileDagKernel(page, [objId], [], sweptSet, p);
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

  const before = engine.evaluate(
    undefined,
    targetYieldPct,
    request.targetCpk,
    true,
  );

  // Per-gate normalization scale so reliability margins across mixed units/domains balance cleanly
  const gateScale = new Map<string, number>();
  for (const g of before.gates) {
    const sc = Math.max(
      g.marginSigma * Math.max(1, targetZ),
      Math.abs(g.nominalMargin),
      1e-6,
    );
    gateScale.set(g.id, sc);
  }
  const scaleOf = (g: UncertainGateSummary): number =>
    gateScale.get(g.id) ??
    Math.max(g.marginSigma, Math.abs(g.nominalMargin), 1);

  const isStrictlyReliable = (res: UncertaintyPropagationResult): boolean => {
    if (res.gates.length === 0) return true;
    for (const g of res.gates) {
      const reqMargin = targetZ * g.marginSigma;
      if (
        !Number.isFinite(g.nominalMargin) ||
        g.nominalMargin < reqMargin - 1e-7 * scaleOf(g)
      ) {
        return false;
      }
      if (request.targetCpk !== undefined && g.cpk < request.targetCpk - 1e-6) {
        return false;
      }
    }
    return res.overallPassProbLowerBound >= pTarget - 1e-6;
  };

  const uToOverrides = (u: number[]): Record<string, number> => {
    const ov: Record<string, number> = {};
    for (let j = 0; j < vars.length; j++) {
      ov[vars[j].id] = vars[j].x0 + u[j] * vars[j].scale;
    }
    return ov;
  };

  const alreadyReliable = isStrictlyReliable(before);
  if (
    vars.length === 0 ||
    before.gates.length === 0 ||
    (!objectiveId && alreadyReliable)
  ) {
    const mc = runMonteCarloVerification(engine, {}, mcSamples, mcSeed);
    return {
      status: alreadyReliable ? "already-reliable" : "infeasible",
      solved: alreadyReliable,
      iterations: 0,
      elapsedMs: performance.now() - tStart,
      targetYieldPct,
      targetZ,
      inputs: {},
      changes: [],
      before,
      after: before,
      monteCarlo: mc,
      ...(objectiveId && objectiveBefore !== undefined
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
  let u = new Array<number>(n).fill(0);
  let curRes = before;
  let totalIterations = 0;
  const fdH = 1e-4;

  // Dynamic per-gate reliability index (starts with small positive cushion so
  // converged point cleanly clears targetZ, and adapts upward if multiple gates
  // are simultaneously active to guarantee Boole system yield >= targetYieldPct).
  let zEff = targetZ + 0.04;

  const relReliableMargin = (g: UncertainGateSummary, zVal: number): number => {
    if (!Number.isFinite(g.nominalMargin)) return -1e3;
    return (g.nominalMargin - zVal * g.marginSigma) / scaleOf(g);
  };

  const adaptZEff = (res: UncertaintyPropagationResult): boolean => {
    if (res.gates.length <= 1) return false;
    if (res.overallPassProbLowerBound >= pTarget - 1e-6) return false;
    const activeCount = Math.max(
      2,
      res.gates.filter((g) => 1 - g.passProbability > (1 - pTarget) * 0.05)
        .length,
    );
    const zBonf = normalInvCdf(1 - (1 - pTarget) / activeCount) + 0.04;
    if (zBonf > zEff + 1e-4) {
      zEff = zBonf;
      return true;
    }
    return false;
  };

  // Pure reliability feasibility LM solver (used for feasibility-only mode and as
  // a fallback/warm-start when objective-weighted ALM hasn't reached feasibility yet).
  const runFeasibilityLm = (
    uStart: number[],
    resStart: UncertaintyPropagationResult,
    budget: number,
  ): { u: number[]; res: UncertaintyPropagationResult; iters: number } => {
    let uCur = uStart.slice();
    let rCur = resStart;
    const eps = 5e-4;
    const reg = 2e-4;
    let lambda = 0.05;
    let iters = 0;

    const merit = (res: UncertaintyPropagationResult, uVec: number[]) => {
      let violSq = 0;
      for (const g of res.gates) {
        const def = eps - relReliableMargin(g, zEff);
        if (def > 0) violSq += def * def;
      }
      let regSq = 0;
      for (let j = 0; j < n; j++) regSq += uVec[j] * uVec[j];
      return 0.5 * violSq + 0.5 * reg * regSq;
    };

    let curMerit = merit(rCur, uCur);

    for (let iter = 0; iter < budget; iter++) {
      if (isStrictlyReliable(rCur)) break;
      if (adaptZEff(rCur)) {
        curMerit = merit(rCur, uCur);
      }
      iters++;

      const activeIdx: number[] = [];
      for (let i = 0; i < rCur.gates.length; i++) {
        if (relReliableMargin(rCur.gates[i], zEff) < eps + 0.05) {
          activeIdx.push(i);
        }
      }
      if (!activeIdx.length) break;

      const m = activeIdx.length;
      const rVec = activeIdx.map((gi) =>
        Math.max(0, eps - relReliableMargin(rCur.gates[gi], zEff)),
      );
      const J: number[][] = Array.from({ length: m }, () =>
        new Array<number>(n).fill(0),
      );

      for (let j = 0; j < n; j++) {
        const uP = uCur.slice();
        const uM = uCur.slice();
        uP[j] = Math.min(vars[j].uHi, uCur[j] + fdH);
        uM[j] = Math.max(vars[j].uLo, uCur[j] - fdH);
        const denom = uP[j] - uM[j];
        if (denom < 1e-12) continue;
        const evP = engine.evaluate(
          uToOverrides(uP),
          targetYieldPct,
          request.targetCpk,
          false,
        );
        const evM = engine.evaluate(
          uToOverrides(uM),
          targetYieldPct,
          request.targetCpk,
          false,
        );
        const mapP = new Map(
          evP.gates.map((g) => [g.id, relReliableMargin(g, zEff)]),
        );
        const mapM = new Map(
          evM.gates.map((g) => [g.id, relReliableMargin(g, zEff)]),
        );
        for (let k = 0; k < m; k++) {
          const g = rCur.gates[activeIdx[k]];
          const mp = mapP.get(g.id) ?? relReliableMargin(g, zEff);
          const mm = mapM.get(g.id) ?? relReliableMargin(g, zEff);
          const drdu = -(mp - mm) / denom;
          J[k][j] = rVec[k] > 0 ? drdu : 0;
        }
      }

      const du = solveDampedLinearSystem(
        J,
        rVec.map((v) => -v),
        lambda + reg,
        uCur.map((v) => -reg * v),
      );
      if (!du) {
        lambda = Math.min(1e6, lambda * 10);
        continue;
      }

      const duNorm = Math.sqrt(du.reduce((s, v) => s + v * v, 0));
      if (duNorm > 2.5) {
        const sc = 2.5 / duNorm;
        for (let j = 0; j < n; j++) du[j] *= sc;
      }

      let accepted = false;
      let step = 1.0;
      for (let ls = 0; ls < 8; ls++) {
        const uCand = uCur.map((v, j) =>
          Math.max(vars[j].uLo, Math.min(vars[j].uHi, v + step * du[j])),
        );
        const rCand = engine.evaluate(
          uToOverrides(uCand),
          targetYieldPct,
          request.targetCpk,
          false,
        );
        const mCand = merit(rCand, uCand);
        if (mCand < curMerit - 1e-12) {
          uCur = uCand;
          rCur = rCand;
          curMerit = mCand;
          lambda = Math.max(1e-5, lambda * 0.4);
          accepted = true;
          break;
        }
        step *= 0.5;
      }
      if (!accepted) {
        lambda = Math.min(1e6, lambda * 5);
        if (lambda >= 1e5) break;
      }
    }

    return { u: uCur, res: rCur, iters };
  };

  let objectiveAfter: number | undefined = objectiveBefore;

  if (objectiveId && evalObjective && objectiveBefore !== undefined) {
    // Augmented Lagrangian + Powell-Damped BFGS + Projected Active-Set LM
    // optimizing objective subject to reliability-shifted margins >= 0
    const objSign = (request.objectiveMode ?? "min") === "min" ? 1 : -1;
    const objScale = Math.max(1e-6, Math.abs(objectiveBefore));
    const w = objectiveWeight;
    const epsOpt = 2e-4;

    const fNorm = (objVal: number) =>
      (objSign * (objVal - objectiveBefore!)) / objScale;

    let curObj = objectiveBefore;
    let bestReliable: {
      u: number[];
      res: UncertaintyPropagationResult;
      obj: number;
    } | null = alreadyReliable
      ? { u: u.slice(), res: before, obj: objectiveBefore }
      : null;

    const recordReliable = (
      uVec: number[],
      res: UncertaintyPropagationResult,
      objVal: number,
    ) => {
      if (!isStrictlyReliable(res) || !Number.isFinite(objVal)) return;
      if (
        !bestReliable ||
        objSign * objVal < objSign * bestReliable.obj - 1e-12
      ) {
        bestReliable = { u: uVec.slice(), res, obj: objVal };
      }
    };

    const runAlm = (
      uInit: number[],
      resInit: UncertaintyPropagationResult,
      objInit: number,
      budget: number,
    ) => {
      let uLoc = uInit.slice();
      let resLoc = resInit;
      let objLoc = objInit;

      const mult = new Map<string, number>();
      let rho = isStrictlyReliable(resLoc) ? 30 * w : 100 * w;

      const almValue = (
        res: UncertaintyPropagationResult,
        objVal: number,
        rhoVal: number,
      ): number => {
        if (!Number.isFinite(objVal)) return Infinity;
        let total = w * fNorm(objVal);
        for (const g of res.gates) {
          const rm = relReliableMargin(g, zEff);
          if (!Number.isFinite(rm)) return Infinity;
          const lam = mult.get(g.id) ?? 0;
          const ci = epsOpt - rm;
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
      let curAlm = almValue(resLoc, objLoc, rho);
      let innerSinceOuter = 0;

      for (let iter = 0; iter < budget; iter++) {
        totalIterations++;
        innerSinceOuter++;

        const activeIdx: number[] = [];
        for (let i = 0; i < resLoc.gates.length; i++) {
          const g = resLoc.gates[i];
          const lam = mult.get(g.id) ?? 0;
          if (lam > 0 || relReliableMargin(g, zEff) < epsOpt + 0.12) {
            activeIdx.push(i);
          }
        }

        const m = activeIdx.length;
        const gObj = new Array<number>(n).fill(0);
        const Jc: number[][] = Array.from({ length: m }, () =>
          new Array<number>(n).fill(0),
        );

        for (let j = 0; j < n; j++) {
          const uP = uLoc.slice();
          const uM = uLoc.slice();
          uP[j] = Math.min(vars[j].uHi, uLoc[j] + fdH);
          uM[j] = Math.max(vars[j].uLo, uLoc[j] - fdH);
          const denom = uP[j] - uM[j];
          if (denom < 1e-12) continue;

          const ovP = uToOverrides(uP);
          const ovM = uToOverrides(uM);
          const objP = evalObjective!(ovP);
          const objM = evalObjective!(ovM);
          if (Number.isFinite(objP) && Number.isFinite(objM)) {
            gObj[j] = (fNorm(objP) - fNorm(objM)) / denom;
          }

          const evP = engine.evaluate(
            ovP,
            targetYieldPct,
            request.targetCpk,
            false,
          );
          const evM = engine.evaluate(
            ovM,
            targetYieldPct,
            request.targetCpk,
            false,
          );
          recordReliable(uP, evP, objP);
          recordReliable(uM, evM, objM);

          const mapP = new Map(
            evP.gates.map((g) => [g.id, relReliableMargin(g, zEff)]),
          );
          const mapM = new Map(
            evM.gates.map((g) => [g.id, relReliableMargin(g, zEff)]),
          );
          for (let k = 0; k < m; k++) {
            const g = resLoc.gates[activeIdx[k]];
            const mp = mapP.get(g.id) ?? relReliableMargin(g, zEff);
            const mm = mapM.get(g.id) ?? relReliableMargin(g, zEff);
            Jc[k][j] = -(mp - mm) / denom;
          }
        }

        // Powell-damped BFGS curvature update for objective Hessian B
        if (prevU && prevGObj) {
          const s = uLoc.map((v, j) => v - prevU![j]);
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
                  B[i][j] +=
                    (yBar[i] * yBar[j]) / syBar - (Bs[i] * Bs[j]) / sBs;
                }
              }
            }
          }
        }

        const aActive = activeIdx.map((gi) => {
          const g = resLoc.gates[gi];
          const lam = mult.get(g.id) ?? 0;
          return Math.max(0, lam + rho * (epsOpt - relReliableMargin(g, zEff)));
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
          const atLow = uLoc[j] <= vars[j].uLo + 1e-9 && gTotal[j] > 0;
          const atHigh = uLoc[j] >= vars[j].uHi - 1e-9 && gTotal[j] < 0;
          if (!atLow && !atHigh) {
            freeIdx.push(j);
            projGradSq += gTotal[j] * gTotal[j];
          }
        }
        const projGradNorm = Math.sqrt(projGradSq);

        const doOuterUpdate = () => {
          adaptZEff(resLoc);
          let maxViol = 0;
          for (const g of resLoc.gates) {
            const ci = epsOpt - relReliableMargin(g, zEff);
            const prevLam = mult.get(g.id) ?? 0;
            const nextLam = Math.min(1e7, Math.max(0, prevLam + rho * ci));
            if (nextLam > 0) mult.set(g.id, nextLam);
            else mult.delete(g.id);
            if (ci > maxViol) maxViol = ci;
          }
          if (maxViol > 5e-4) {
            rho = Math.min(1e7, rho * 4);
          }
          curAlm = almValue(resLoc, objLoc, rho);
          mu = 0.05;
          innerSinceOuter = 0;
          return maxViol;
        };

        if (freeIdx.length === 0 || projGradNorm < 1e-5) {
          const maxViol = doOuterUpdate();
          if (
            isStrictlyReliable(resLoc) &&
            maxViol <= 3e-4 &&
            projGradNorm < 1e-4
          ) {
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
          const uCand = uLoc.map((val, j) =>
            Math.max(
              vars[j].uLo,
              Math.min(vars[j].uHi, val + stepScale * du[j]),
            ),
          );
          const ovCand = uToOverrides(uCand);
          const candObj = evalObjective!(ovCand);
          if (!Number.isFinite(candObj)) {
            stepScale *= 0.5;
            continue;
          }
          const candRes = engine.evaluate(
            ovCand,
            targetYieldPct,
            request.targetCpk,
            false,
          );
          recordReliable(uCand, candRes, candObj);
          const candAlm = almValue(candRes, candObj, rho);
          if (candAlm < curAlm - 1e-11) {
            prevU = uLoc.slice();
            prevGObj = gObj.slice();
            uLoc = uCand;
            resLoc = candRes;
            objLoc = candObj;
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
            if (isStrictlyReliable(resLoc) && maxViol <= 3e-4) break;
          }
        } else if (innerSinceOuter >= 7) {
          doOuterUpdate();
        }
      }

      return { u: uLoc, res: resLoc, obj: objLoc };
    };

    const pass1 = runAlm(u, curRes, curObj, maxIterations);
    u = pass1.u;
    curRes = pass1.res;
    curObj = pass1.obj;

    // Safety net: if ALM didn't locate a strictly reliable point, run pure
    // reliability-feasibility LM and polish objective from there.
    if (!bestReliable) {
      const feas = runFeasibilityLm(u, curRes, Math.min(30, maxIterations));
      totalIterations += feas.iters;
      const feasObj = evalObjective(uToOverrides(feas.u));
      recordReliable(feas.u, feas.res, feasObj);
      if (isStrictlyReliable(feas.res) && Number.isFinite(feasObj)) {
        const pass2 = runAlm(
          feas.u,
          feas.res,
          feasObj,
          Math.max(12, Math.floor(maxIterations / 2)),
        );
        u = pass2.u;
        curRes = pass2.res;
        curObj = pass2.obj;
      } else {
        u = feas.u;
        curRes = feas.res;
        curObj = feasObj;
      }
    }

    if (
      bestReliable &&
      (!isStrictlyReliable(curRes) ||
        objSign * bestReliable.obj < objSign * curObj - 1e-12)
    ) {
      u = bestReliable.u;
      curRes = bestReliable.res;
      curObj = bestReliable.obj;
    }
    objectiveAfter = curObj;
  } else {
    const feas = runFeasibilityLm(u, curRes, maxIterations);
    u = feas.u;
    curRes = feas.res;
    totalIterations += feas.iters;
  }

  const solvedOverrides = uToOverrides(u);
  const after = engine.evaluate(
    solvedOverrides,
    targetYieldPct,
    request.targetCpk,
    true,
  );
  const solved = isStrictlyReliable(after);
  const monteCarlo = runMonteCarloVerification(
    engine,
    solvedOverrides,
    mcSamples,
    mcSeed,
  );

  const changes: RbdoVarChange[] = vars.map((v, j) => {
    const afterVal = v.x0 + u[j] * v.scale;
    const deltaPct =
      Math.abs(v.x0) > 1e-12 ? ((afterVal - v.x0) / Math.abs(v.x0)) * 100 : 0;
    const atBound: "low" | "high" | null =
      u[j] <= v.uLo + 1e-7 ? "low" : u[j] >= v.uHi - 1e-7 ? "high" : null;
    return {
      id: v.id,
      name: v.name,
      unit: v.unit,
      beforeValue: v.x0,
      afterValue: afterVal,
      displayBefore: v.fromBase(v.x0),
      displayAfter: v.fromBase(afterVal),
      deltaPct,
      atBound,
    };
  });

  const objectiveDeltaPct =
    objectiveBefore !== undefined &&
    objectiveAfter !== undefined &&
    Number.isFinite(objectiveBefore) &&
    Number.isFinite(objectiveAfter) &&
    Math.abs(objectiveBefore) > 1e-12
      ? ((objectiveAfter - objectiveBefore) / Math.abs(objectiveBefore)) * 100
      : undefined;

  return {
    status: solved ? "solved" : "infeasible",
    solved,
    iterations: totalIterations,
    elapsedMs: performance.now() - tStart,
    targetYieldPct,
    targetZ,
    inputs: solvedOverrides,
    changes,
    before,
    after,
    monteCarlo,
    ...(objectiveId &&
    objectiveBefore !== undefined &&
    objectiveAfter !== undefined
      ? {
          objectiveBefore,
          objectiveAfter,
          objectiveDeltaPct: objectiveDeltaPct ?? 0,
          objectiveUnit,
        }
      : {}),
  };
}
