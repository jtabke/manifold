/** Unified Composable Study Engine Facade over `unifiedSystem.ts`.
 * Exposes a single validated entry point `runUnifiedStudy(page, request)` that
 * accepts semantic symbol references (`@symbol`, `subsystem.symbol`, bare names,
 * or raw region IDs) and composes any combination of:
 *   - `gates`:    Math + 2D Blueprint + State-Space ODE + Corner gates
 *   - `levers`:   Auto-diff Causal Levers & 1-variable "Solve to Pass"
 *   - `solve`:    Joint multi-constraint LM projection, IIS breakthroughs, & ALM optimization
 *   - `closures`: Simultaneous coupled Newton-Raphson sizing closure loops
 *   - `pareto`:   Deterministic Halton QMC multi-objective Pareto frontier + knee + extremes
 *   - `yield`:    Deterministic Box-Muller / Uniform Monte Carlo yield & Cpk analysis
 *   - `bom`:          Hybrid discrete CSV catalog × continuous sizing trade synthesis
 *   - `variants`:     Polymorphic SubsystemVariant sweep & feasibility ranking
 *   - `bode`:         Transfer-function Bode magnitude/phase sweep & stability margins
 *   - `acausal`:      Bidirectional acausal worksheet equation inversion & sensitivities
 *   - `uncertainty`:  Compiled FOSM + affine arithmetic uncertainty propagation & Cpk
 *   - `rbdo`:         Reliability-based design optimization (RBDO) with MC verification
 *   - `radar`:        KKT shadow-price breakthrough radar & technology lever sensitivities
 *   - `topologies`:   Multi-topology architecture synthesis, Pareto frontier & crossovers
 *   - `assimilate`:   Bayesian MAP parameter assimilation & missing-physics discrepancy detection
 *   - `conservation`: Typed multi-domain bond-graph / MNA conservation network solver */
import type { Quantity } from "../notebook/math.ts";
import { bodeResponse } from "../notebook/structuredMath.ts";
import { solvePageAcausal, type AcausalSolveResult } from "./acausalSolver.ts";
import {
  assimilateBenchTelemetry,
  type BayesianAssimilationResult,
} from "./bayesianAssimilation.ts";
import {
  analyzeBreakthroughRadar,
  synthesizeTopologies,
  type BreakthroughRadarResult,
  type TopologySynthesisResult,
} from "./breakthroughRadar.ts";
import {
  evaluateCatalogSynthesizer,
  type CatalogSynthesizerEvaluation,
} from "./catalogSynthesizer.ts";
import {
  analyzeCausalLevers,
  type CausalLeversResult,
} from "./causalLevers.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import {
  compileAndSolveConservationNetwork,
  type ConservationNetworkSolution,
} from "./conservationPorts.ts";
import {
  analyzeModelConsistency,
  type ModelConsistencyReport,
} from "./modelConsistency.ts";
import type { Page } from "./document.ts";
import { solveJointSystem, type JointSolveResult } from "./jointSolver.ts";
import type { NestedModel } from "./models.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
  solveCoupledClosures,
  type CoupledClosureResult,
} from "./sizingClosure.ts";
import {
  PRIMES,
  createSeededRng,
  displayQuantityMeta,
  haltonValue,
  paretoIndices2D,
  sampleStandardNormal,
} from "./solverMath.ts";
import {
  propagateUncertainty,
  solveReliableDesign,
  type RbdoResult,
  type UncertaintyPropagationResult,
} from "./uncertaintyEngine.ts";
import {
  validateAcausalRequest,
  validateAssimilateRequest,
  validateBodeRequest,
  validateBomRequest,
  validateClosuresRequest,
  validateConservationRequest,
  validateGatesRequest,
  validateLeversRequest,
  validateParetoRequest,
  validateRadarRequest,
  validateRbdoRequest,
  validateSolveRequest,
  validateTopologiesRequest,
  validateUncertaintyRequest,
  validateUnifiedStudyRequest,
  validateVariantsRequest,
  validateYieldRequest,
  type UnifiedBodeRequest,
  type UnifiedParetoRequest,
  type UnifiedStudyOperation,
  type UnifiedStudyRequest,
  type UnifiedVariantsRequest,
  type UnifiedYieldRequest,
} from "./unifiedStudyValidation.ts";
import {
  createUnifiedEvaluator,
  type UnifiedEvalSummary,
  type UnifiedGate,
} from "./unifiedSystem.ts";
import {
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

export type {
  UnifiedStudyOperation,
  UnifiedGatesRequest,
  UnifiedLeversRequest,
  UnifiedSolveRequest,
  UnifiedClosureLoopSpec,
  UnifiedClosuresRequest,
  UnifiedParetoInputSpec,
  UnifiedParetoObjectiveSpec,
  UnifiedParetoRequest,
  UnifiedYieldDistributionSpec,
  UnifiedYieldRequest,
  UnifiedVariantsRequest,
  UnifiedBodeCoeff,
  UnifiedBodeRequest,
  UnifiedAcausalPin,
  UnifiedAcausalRequest,
  UnifiedUncertaintyRequest,
  UnifiedStudyRequest,
} from "./unifiedStudyValidation.ts";

export type UnifiedParetoCandidate = {
  index: number;
  inputs: Record<string, number>;
  objectives: Record<string, number>;
  objectivesDisplay: Record<string, number>;
  pass: boolean;
  worstMargin: number;
  violatedCount: number;
};

export type UnifiedParetoExtreme = {
  objectiveId: string;
  objectiveName: string;
  mode: "min" | "max";
  candidate: UnifiedParetoCandidate;
};

export type UnifiedParetoResult = {
  inputs: {
    id: string;
    name: string;
    unit: string;
    low: number;
    high: number;
  }[];
  objectives: {
    id: string;
    name: string;
    unit: string;
    mode: "min" | "max";
  }[];
  budget: number;
  seed: number;
  evaluatedCount: number;
  feasibleCount: number;
  frontierCount: number;
  frontier: UnifiedParetoCandidate[];
  knee: UnifiedParetoCandidate | null;
  extremes: UnifiedParetoExtreme[];
  counts: UnifiedEvalSummary["counts"];
};

export type UnifiedYieldGateStats = {
  id: string;
  domain: UnifiedGate["domain"];
  scenarioId: string;
  scenarioLabel: string;
  label: string;
  unit: string;
  limit: number;
  passCount: number;
  passPct: number;
  meanValue: number;
  meanMargin: number;
  stdMargin: number;
  minMargin: number;
  maxMargin: number;
  cpk: number | null;
};

export type UnifiedYieldFailureWitness = {
  sampleIndex: number;
  inputs: Record<string, number>;
  worstMargin: number;
  violatedCount: number;
  failedGates: {
    id: string;
    domain: UnifiedGate["domain"];
    scenarioId: string;
    label: string;
    value: number;
    limit: number;
    unit: string;
    margin: number;
    relMargin: number;
    message: string;
  }[];
};

export type UnifiedYieldResult = {
  samples: number;
  seed: number;
  passCount: number;
  failCount: number;
  yieldPct: number;
  cpk: number | null;
  limitingGateId: string | null;
  gates: UnifiedYieldGateStats[];
  worstFailure: UnifiedYieldFailureWitness | null;
  counts: UnifiedEvalSummary["counts"];
};

export type UnifiedVariantRow = {
  rank: number;
  modelId: string;
  modelName: string;
  variantId: string;
  variantName: string;
  description?: string;
  isActive: boolean;
  pass: boolean;
  worstMargin: number;
  violatedCount: number;
  violationSum: number;
  counts: UnifiedEvalSummary["counts"];
  gates: UnifiedGate[];
  objective?: number;
  objectiveDisplay?: number;
  objectiveUnit?: string;
};

export type UnifiedVariantsResult = {
  modelsSwept: { id: string; name: string; variantCount: number }[];
  objectiveId?: string;
  objectiveName?: string;
  objectiveUnit?: string;
  objectiveMode?: "min" | "max";
  totalVariants: number;
  feasibleCount: number;
  best: UnifiedVariantRow | null;
  rows: UnifiedVariantRow[];
};

export type UnifiedBodePoint = {
  freqHz: number;
  magnitude: number;
  magnitudeDb: number;
  phaseDeg: number;
};

export type UnifiedBodeResult = {
  numerator: number[];
  denominator: number[];
  fMinHz: number;
  fMaxHz: number;
  points: UnifiedBodePoint[];
  dcGainDb: number | null;
  bandwidthHz: number | null;
  gainCrossoverHz: number | null;
  phaseMarginDeg: number | null;
  phaseCrossoverHz: number | null;
  gainMarginDb: number | null;
};

export type UnifiedStudyResult = {
  operations: UnifiedStudyOperation[];
  gates?: UnifiedEvalSummary;
  levers?: CausalLeversResult;
  solve?: JointSolveResult;
  closures?: CoupledClosureResult;
  pareto?: UnifiedParetoResult;
  yield?: UnifiedYieldResult;
  bom?: CatalogSynthesizerEvaluation;
  variants?: UnifiedVariantsResult;
  bode?: UnifiedBodeResult;
  acausal?: AcausalSolveResult;
  uncertainty?: UncertaintyPropagationResult;
  rbdo?: RbdoResult;
  radar?: BreakthroughRadarResult;
  topologies?: TopologySynthesisResult;
  assimilate?: BayesianAssimilationResult;
  conservation?: ConservationNetworkSolution;
  networks?: ConservationNetworkSolution[];
  consistency?: ModelConsistencyReport;
};

/** Build a fast compiled multi-output evaluator (falling back to studySolver + sizing closures). */
function createObjectiveEvaluator(
  page: Page,
  p: Projection,
  targetIds: readonly string[],
  sweptIds: ReadonlySet<string>,
): (overrides?: Readonly<Record<string, number>>) => number[] | null {
  const closures = compileSizingClosures(page, p, sweptIds);
  const kernel = compileDagKernel(page, [...targetIds], [], sweptIds, p);
  const fallback = kernel
    ? null
    : worksheetProjection.studySolver(page, [
        ...targetIds,
        ...sweptIds,
        ...closures.map((c) => c.loop.targetId),
      ]);
  const targetStmts = targetIds.map((id) => p.statements.get(id));

  return (overrides?: Readonly<Record<string, number>>): number[] | null => {
    const ov = overrides ? { ...overrides } : {};
    if (kernel) {
      const res = kernel.evaluate(ov);
      if (res.diverged) return null;
      const out = new Array<number>(targetIds.length);
      for (let i = 0; i < targetIds.length; i++) {
        const v = kernel.valueOf(targetIds[i]);
        if (v === undefined || !Number.isFinite(v)) return null;
        out[i] = v;
      }
      return out;
    }
    const qOverrides: Record<string, Quantity> = {};
    for (const [id, val] of Object.entries(ov)) {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (st && q && Number.isFinite(val)) {
        qOverrides[st.name] = { ...q, value: val };
      }
    }
    const solved = closures.length
      ? convergeSizingClosures(closures, qOverrides, fallback!).result
      : fallback!(qOverrides);
    const out = new Array<number>(targetIds.length);
    for (let i = 0; i < targetIds.length; i++) {
      const st = targetStmts[i];
      const q = st ? solved.values.get(st.name) : undefined;
      if (!q || !Number.isFinite(q.value)) return null;
      out[i] = q.value;
    }
    return out;
  };
}

function runParetoStudy(
  page: Page,
  cfg: UnifiedParetoRequest,
): UnifiedParetoResult {
  const {
    projection: p,
    inputDefs,
    objDefs,
    budget,
    seed,
    includeGeometry,
    includeTransient,
    allScenarios,
  } = validateParetoRequest(page, cfg);

  const sweptSet = new Set<string>(inputDefs.map((d) => d.id));
  const evaluator = createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
    sweptIds: sweptSet,
  });
  const evalObjectives = createObjectiveEvaluator(
    page,
    p,
    objDefs.map((o) => o.id),
    sweptSet,
  );

  // Deterministic Cranley-Patterson shifted Halton sequence (pure Halton when seed === 0)
  const rng = createSeededRng(seed);
  const shifts = inputDefs.map(() => (seed === 0 ? 0 : rng()));

  type SampleRec = {
    candidate: UnifiedParetoCandidate;
    minVec: number[]; // minimization-oriented objective vector
  };
  const feasible: SampleRec[] = [];
  let evaluatedCount = 0;
  let lastCounts: UnifiedEvalSummary["counts"] = {
    worksheet: evaluator.counts.worksheet,
    geometry: 0,
    transient: 0,
    scenarios: evaluator.counts.scenarios,
  };

  for (let i = 0; i < budget; i++) {
    const inputs: Record<string, number> = {};
    for (let d = 0; d < inputDefs.length; d++) {
      const u = (haltonValue(i + 1, PRIMES[d]) + shifts[d]) % 1;
      const def = inputDefs[d];
      inputs[def.id] = def.low + u * (def.high - def.low);
    }
    const objVals = evalObjectives(inputs);
    if (!objVals) continue;
    const ev = evaluator.evaluate(inputs);
    evaluatedCount++;
    lastCounts = ev.counts;
    if (!ev.pass) continue;

    const objectives: Record<string, number> = {};
    const objectivesDisplay: Record<string, number> = {};
    const minVec = new Array<number>(objDefs.length);
    for (let k = 0; k < objDefs.length; k++) {
      const def = objDefs[k];
      const val = objVals[k];
      objectives[def.id] = val;
      objectivesDisplay[def.id] = def.toDisp(val);
      minVec[k] = def.sign * val;
    }

    feasible.push({
      candidate: {
        index: i,
        inputs,
        objectives,
        objectivesDisplay,
        pass: true,
        worstMargin: ev.worstMargin,
        violatedCount: ev.violatedCount,
      },
      minVec,
    });
  }

  // Extract non-dominated feasible frontier
  let frontierRecs: SampleRec[] = [];
  const kObj = objDefs.length;
  const EPS = 1e-12;

  if (kObj === 2 && feasible.length > 0) {
    // O(N log N) exact 2D sweep-line Pareto extraction
    const paretoSet = paretoIndices2D(
      feasible,
      (r) => r.candidate.objectives[objDefs[0].id],
      objDefs[0].mode,
      (r) => r.candidate.objectives[objDefs[1].id],
      objDefs[1].mode,
      EPS,
    );
    frontierRecs = [...paretoSet].map((idx) => feasible[idx]);
  } else if (feasible.length > 0) {
    // General multi-objective dominance filter (3–4 objectives)
    for (let i = 0; i < feasible.length; i++) {
      const a = feasible[i].minVec;
      let dominated = false;
      for (let j = 0; j < feasible.length; j++) {
        if (i === j) continue;
        const b = feasible[j].minVec;
        let allBetterOrEq = true;
        let strictlyBetter = false;
        for (let k = 0; k < kObj; k++) {
          if (b[k] > a[k] + EPS) {
            allBetterOrEq = false;
            break;
          }
          if (b[k] < a[k] - EPS) strictlyBetter = true;
        }
        if (allBetterOrEq && strictlyBetter) {
          dominated = true;
          break;
        }
      }
      if (!dominated) frontierRecs.push(feasible[i]);
    }
    frontierRecs.sort((a, b) => {
      for (let k = 0; k < kObj; k++) {
        const d = a.minVec[k] - b.minVec[k];
        if (Math.abs(d) > EPS) return d;
      }
      return a.candidate.index - b.candidate.index;
    });
  }

  // Identify extreme candidates (one per objective) and utopia-distance knee candidate
  const extremes: UnifiedParetoExtreme[] = [];
  let knee: UnifiedParetoCandidate | null = null;

  if (frontierRecs.length > 0) {
    const mins = new Array<number>(kObj).fill(Infinity);
    const maxs = new Array<number>(kObj).fill(-Infinity);
    const bestIdx = new Array<number>(kObj).fill(0);

    for (let i = 0; i < frontierRecs.length; i++) {
      const mv = frontierRecs[i].minVec;
      for (let k = 0; k < kObj; k++) {
        if (mv[k] < mins[k]) {
          mins[k] = mv[k];
          bestIdx[k] = i;
        }
        if (mv[k] > maxs[k]) {
          maxs[k] = mv[k];
        }
      }
    }

    for (let k = 0; k < kObj; k++) {
      extremes.push({
        objectiveId: objDefs[k].id,
        objectiveName: objDefs[k].name,
        mode: objDefs[k].mode,
        candidate: frontierRecs[bestIdx[k]].candidate,
      });
    }

    if (frontierRecs.length === 1) {
      knee = frontierRecs[0].candidate;
    } else {
      let bestDistSq = Infinity;
      let kneeIdx = 0;
      for (let i = 0; i < frontierRecs.length; i++) {
        const mv = frontierRecs[i].minVec;
        let distSq = 0;
        for (let k = 0; k < kObj; k++) {
          const span = maxs[k] - mins[k];
          const norm = span > EPS ? (mv[k] - mins[k]) / span : 0;
          distSq += norm * norm;
        }
        if (distSq < bestDistSq - 1e-15) {
          bestDistSq = distSq;
          kneeIdx = i;
        }
      }
      knee = frontierRecs[kneeIdx].candidate;
    }
  }

  return {
    inputs: inputDefs,
    objectives: objDefs.map(({ id, name, unit, mode }) => ({
      id,
      name,
      unit,
      mode,
    })),
    budget,
    seed,
    evaluatedCount,
    feasibleCount: feasible.length,
    frontierCount: frontierRecs.length,
    frontier: frontierRecs.map((r) => r.candidate),
    knee,
    extremes,
    counts: lastCounts,
  };
}

function runYieldStudy(
  page: Page,
  cfg: UnifiedYieldRequest,
): UnifiedYieldResult {
  const {
    distDefs,
    samples,
    seed,
    includeGeometry,
    includeTransient,
    allScenarios,
  } = validateYieldRequest(page, cfg);

  const sweptSet = new Set<string>(distDefs.map((d) => d.id));
  const evaluator = createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
    sweptIds: sweptSet,
  });

  const rng = createSeededRng(seed);

  type GateAccum = {
    id: string;
    domain: UnifiedGate["domain"];
    scenarioId: string;
    scenarioLabel: string;
    label: string;
    unit: string;
    limit: number;
    n: number;
    passCount: number;
    meanVal: number;
    meanMargin: number;
    m2Margin: number;
    minMargin: number;
    maxMargin: number;
  };
  const accum = new Map<string, GateAccum>();

  let passCount = 0;
  let worstFailure: UnifiedYieldFailureWitness | null = null;
  let lastCounts: UnifiedEvalSummary["counts"] = {
    worksheet: evaluator.counts.worksheet,
    geometry: 0,
    transient: 0,
    scenarios: evaluator.counts.scenarios,
  };

  for (let i = 0; i < samples; i++) {
    const inputs: Record<string, number> = {};
    for (const d of distDefs) {
      let val: number;
      if (d.sigma !== undefined) {
        val = d.nominal + sampleStandardNormal(rng) * d.sigma;
        if (d.low !== undefined && val < d.low) val = d.low;
        if (d.high !== undefined && val > d.high) val = d.high;
      } else {
        val = d.low! + rng() * (d.high! - d.low!);
      }
      inputs[d.id] = val;
    }

    const ev = evaluator.evaluate(inputs);
    lastCounts = ev.counts;
    if (ev.pass) {
      passCount++;
    } else if (
      !worstFailure ||
      ev.worstMargin < worstFailure.worstMargin - 1e-12
    ) {
      worstFailure = {
        sampleIndex: i,
        inputs: { ...inputs },
        worstMargin: ev.worstMargin,
        violatedCount: ev.violatedCount,
        failedGates: ev.gates
          .filter((g) => !g.pass)
          .sort((a, b) => a.relMargin - b.relMargin)
          .map((g) => ({
            id: g.id,
            domain: g.domain,
            scenarioId: g.scenarioId,
            label: g.label,
            value: g.value,
            limit: g.limit,
            unit: g.unit,
            margin: g.margin,
            relMargin: g.relMargin,
            message: g.message,
          })),
      };
    }

    for (const g of ev.gates) {
      let acc = accum.get(g.id);
      if (!acc) {
        acc = {
          id: g.id,
          domain: g.domain,
          scenarioId: g.scenarioId,
          scenarioLabel: g.scenarioLabel,
          label: g.label,
          unit: g.unit,
          limit: g.limit,
          n: 0,
          passCount: 0,
          meanVal: 0,
          meanMargin: 0,
          m2Margin: 0,
          minMargin: Infinity,
          maxMargin: -Infinity,
        };
        accum.set(g.id, acc);
      }
      acc.n++;
      if (g.pass) acc.passCount++;
      const v = Number.isFinite(g.value) ? g.value : 0;
      acc.meanVal += (v - acc.meanVal) / acc.n;
      const m = Number.isFinite(g.margin) ? g.margin : -1e3;
      const delta = m - acc.meanMargin;
      acc.meanMargin += delta / acc.n;
      const delta2 = m - acc.meanMargin;
      acc.m2Margin += delta * delta2;
      if (m < acc.minMargin) acc.minMargin = m;
      if (m > acc.maxMargin) acc.maxMargin = m;
    }
  }

  const gateStats: UnifiedYieldGateStats[] = [...accum.values()].map((acc) => {
    const variance = acc.n > 1 ? acc.m2Margin / (acc.n - 1) : 0;
    const stdMargin = Math.sqrt(Math.max(0, variance));
    const cpk = stdMargin > 1e-12 ? acc.meanMargin / (3 * stdMargin) : null;
    return {
      id: acc.id,
      domain: acc.domain,
      scenarioId: acc.scenarioId,
      scenarioLabel: acc.scenarioLabel,
      label: acc.label,
      unit: acc.unit,
      limit: acc.limit,
      passCount: acc.passCount,
      passPct: (acc.passCount / Math.max(1, acc.n)) * 100,
      meanValue: acc.meanVal,
      meanMargin: acc.meanMargin,
      stdMargin,
      minMargin: Number.isFinite(acc.minMargin) ? acc.minMargin : 0,
      maxMargin: Number.isFinite(acc.maxMargin) ? acc.maxMargin : 0,
      cpk,
    };
  });

  gateStats.sort((a, b) => {
    const pDiff = a.passPct - b.passPct;
    if (Math.abs(pDiff) > 1e-9) return pDiff;
    const ca = a.cpk ?? Infinity;
    const cb = b.cpk ?? Infinity;
    return ca - cb;
  });

  let overallCpk: number | null = null;
  let limitingGateId: string | null = null;
  for (const g of gateStats) {
    if (g.cpk !== null && (overallCpk === null || g.cpk < overallCpk)) {
      overallCpk = g.cpk;
      limitingGateId = g.id;
    }
  }
  if (limitingGateId === null && gateStats.length > 0) {
    limitingGateId = gateStats[0].id;
  }

  return {
    samples,
    seed,
    passCount,
    failCount: samples - passCount,
    yieldPct: (passCount / samples) * 100,
    cpk: overallCpk,
    limitingGateId,
    gates: gateStats,
    worstFailure,
    counts: lastCounts,
  };
}

function applyVariantToPage(
  page: Page,
  model: NestedModel,
  variantId: string,
): Page {
  const variant = model.variants?.find((v) => v.id === variantId);
  if (!variant) return page;
  return {
    ...page,
    regions: page.regions.map((r) =>
      Object.hasOwn(variant.equations, r.id)
        ? { ...r, text: variant.equations[r.id] }
        : r,
    ),
    contexts: page.contexts.map((ctx) => {
      let changed = false;
      const nextBase = { ...ctx.base };
      for (const [rid, text] of Object.entries(variant.equations)) {
        if (Object.hasOwn(nextBase, rid) && nextBase[rid] !== text) {
          nextBase[rid] = text;
          changed = true;
        }
      }
      return changed ? { ...ctx, base: nextBase } : ctx;
    }),
    models: page.models?.map((m) =>
      m.id === model.id ? { ...m, activeVariant: variant.id } : m,
    ),
  };
}

function runVariantsStudy(
  page: Page,
  cfg: boolean | UnifiedVariantsRequest,
): UnifiedVariantsResult {
  const {
    targetModels,
    objectiveId,
    objectiveMode: resolvedMode,
    includeGeometry,
    includeTransient,
    allScenarios,
  } = validateVariantsRequest(page, cfg);

  const baseProj = project(page);
  const baseObjMeta =
    objectiveId !== undefined
      ? displayQuantityMeta(page, baseProj, objectiveId)
      : null;

  const rows: UnifiedVariantRow[] = [];
  for (const model of targetModels) {
    for (const v of model.variants ?? []) {
      const vPage = applyVariantToPage(page, model, v.id);
      const ev = createUnifiedEvaluator(vPage, {
        includeGeometry,
        includeTransient,
        allScenarios,
      }).evaluate();

      let objectiveVal: number | undefined;
      let objectiveDisplay: number | undefined;
      let objectiveUnit: string | undefined;

      if (objectiveId !== undefined) {
        const vp = project(vPage);
        const objMeta = displayQuantityMeta(vPage, vp, objectiveId);
        const evalObj = createObjectiveEvaluator(
          vPage,
          vp,
          [objectiveId],
          new Set<string>(),
        );
        const vals = evalObj();
        if (vals && Number.isFinite(vals[0])) {
          objectiveVal = vals[0];
          objectiveDisplay = objMeta.toDisp(vals[0]);
          objectiveUnit = objMeta.unit;
        }
      }

      rows.push({
        rank: 0,
        modelId: model.id,
        modelName: model.name,
        variantId: v.id,
        variantName: v.name,
        ...(v.description ? { description: v.description } : {}),
        isActive: model.activeVariant === v.id,
        pass: ev.pass,
        worstMargin: ev.worstMargin,
        violatedCount: ev.violatedCount,
        violationSum: ev.violationSum,
        counts: ev.counts,
        gates: ev.gates,
        ...(objectiveVal !== undefined
          ? {
              objective: objectiveVal,
              objectiveDisplay,
              objectiveUnit,
            }
          : {}),
      });
    }
  }

  rows.sort((a, b) => {
    if (a.pass !== b.pass) return a.pass ? -1 : 1;
    if (a.pass && b.pass) {
      if (objectiveId !== undefined && resolvedMode !== undefined) {
        const av = a.objective;
        const bv = b.objective;
        if (av !== undefined && bv !== undefined) {
          const diff = resolvedMode === "min" ? av - bv : bv - av;
          if (Math.abs(diff) > 1e-12) return diff;
        } else if (av !== undefined || bv !== undefined) {
          return av !== undefined ? -1 : 1;
        }
      }
      return b.worstMargin - a.worstMargin;
    }
    if (a.violatedCount !== b.violatedCount) {
      return a.violatedCount - b.violatedCount;
    }
    if (Math.abs(a.violationSum - b.violationSum) > 1e-12) {
      return a.violationSum - b.violationSum;
    }
    return b.worstMargin - a.worstMargin;
  });

  for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;

  const feasibleCount = rows.filter((r) => r.pass).length;
  return {
    modelsSwept: targetModels.map((m) => ({
      id: m.id,
      name: m.name,
      variantCount: m.variants?.length ?? 0,
    })),
    ...(objectiveId !== undefined && baseObjMeta
      ? {
          objectiveId,
          objectiveName: baseObjMeta.name,
          objectiveUnit: baseObjMeta.unit,
          objectiveMode: resolvedMode,
        }
      : {}),
    totalVariants: rows.length,
    feasibleCount,
    best: rows.find((r) => r.pass) ?? null,
    rows,
  };
}

function unwrapPhaseNear(rawDeg: number, refDeg: number): number {
  let v = rawDeg;
  while (v - refDeg > 180) v -= 360;
  while (v - refDeg <= -180) v += 360;
  return v;
}

function refineLogCrossing(
  logF0: number,
  v0: number,
  logF1: number,
  v1: number,
  target: number,
  evalAt: (freqHz: number, hint: number) => number,
): number {
  if (v0 === target) return Math.pow(10, logF0);
  if (v1 === target) return Math.pow(10, logF1);
  let lo = logF0;
  let hi = logF1;
  let fLo = v0 - target;
  let fHi = v1 - target;
  let hint = target;
  for (let iter = 0; iter < 40; iter++) {
    const mid = 0.5 * (lo + hi);
    const val = evalAt(Math.pow(10, mid), hint);
    if (!Number.isFinite(val)) break;
    const fMid = val - target;
    if (Math.abs(fMid) <= 1e-12) return Math.pow(10, mid);
    if ((fLo <= 0 && fMid <= 0) || (fLo >= 0 && fMid >= 0)) {
      lo = mid;
      fLo = fMid;
    } else {
      hi = mid;
      fHi = fMid;
    }
    hint = val;
    if (Math.abs(hi - lo) <= 1e-13) break;
  }
  const denom = fHi - fLo;
  const frac = Math.abs(denom) > 1e-15 ? -fLo / denom : 0.5;
  const clamped = Math.max(0, Math.min(1, frac));
  return Math.pow(10, lo + clamped * (hi - lo));
}

function runBodeStudy(page: Page, cfg: UnifiedBodeRequest): UnifiedBodeResult {
  const { numerator, denominator, fMinHz, fMaxHz, pointCount } =
    validateBodeRequest(page, cfg);

  // Evaluate DC gain at f = 0 Hz when no integrator pole sits at s = 0
  let dcGainDb: number | null = null;
  try {
    const dc = bodeResponse(numerator, denominator, 0);
    if (Number.isFinite(dc.magnitudeDb)) {
      dcGainDb = dc.magnitudeDb;
    }
  } catch {
    dcGainDb = null;
  }

  const logMin = Math.log10(fMinHz);
  const logMax = Math.log10(fMaxHz);
  const logFreqs = new Float64Array(pointCount);
  const points: UnifiedBodePoint[] = new Array<UnifiedBodePoint>(pointCount);

  let prevRawPhase = 0;
  let unwrappedPhase = 0;
  for (let i = 0; i < pointCount; i++) {
    const t = pointCount > 1 ? i / (pointCount - 1) : 0;
    const logF = logMin + t * (logMax - logMin);
    const freqHz =
      i === 0 ? fMinHz : i === pointCount - 1 ? fMaxHz : Math.pow(10, logF);
    logFreqs[i] = Math.log10(freqHz);
    const pt = bodeResponse(numerator, denominator, freqHz);
    if (i === 0) {
      unwrappedPhase = pt.phaseDeg;
    } else {
      let delta = pt.phaseDeg - prevRawPhase;
      while (delta > 180) delta -= 360;
      while (delta <= -180) delta += 360;
      unwrappedPhase += delta;
    }
    prevRawPhase = pt.phaseDeg;
    points[i] = {
      freqHz: pt.freqHz,
      magnitude: pt.magnitude,
      magnitudeDb: pt.magnitudeDb,
      phaseDeg: unwrappedPhase,
    };
  }

  const evalMagDb = (freqHz: number): number =>
    bodeResponse(numerator, denominator, freqHz).magnitudeDb;
  const evalUnwrappedPhase = (freqHz: number, hintDeg: number): number =>
    unwrapPhaseNear(
      bodeResponse(numerator, denominator, freqHz).phaseDeg,
      hintDeg,
    );

  // -3 dB bandwidth relative to DC gain
  let bandwidthHz: number | null = null;
  if (dcGainDb !== null) {
    const targetDb = dcGainDb - 3;
    for (let i = 0; i < pointCount - 1; i++) {
      const m0 = points[i].magnitudeDb;
      const m1 = points[i + 1].magnitudeDb;
      if (!Number.isFinite(m0) || !Number.isFinite(m1)) continue;
      if (m0 >= targetDb && m1 <= targetDb) {
        bandwidthHz = refineLogCrossing(
          logFreqs[i],
          m0,
          logFreqs[i + 1],
          m1,
          targetDb,
          (f) => evalMagDb(f),
        );
        break;
      }
    }
  }

  // Gain crossover (0 dB) & Phase margin (180 + phaseDeg at gain crossover)
  let gainCrossoverHz: number | null = null;
  let phaseMarginDeg: number | null = null;
  let gcBracket = -1;
  for (let i = 0; i < pointCount - 1; i++) {
    const m0 = points[i].magnitudeDb;
    const m1 = points[i + 1].magnitudeDb;
    if (!Number.isFinite(m0) || !Number.isFinite(m1)) continue;
    if (m0 >= 0 && m1 <= 0) {
      gcBracket = i;
      break;
    }
  }
  if (gcBracket < 0) {
    for (let i = 0; i < pointCount - 1; i++) {
      const m0 = points[i].magnitudeDb;
      const m1 = points[i + 1].magnitudeDb;
      if (!Number.isFinite(m0) || !Number.isFinite(m1)) continue;
      if (m0 <= 0 && m1 >= 0) {
        gcBracket = i;
        break;
      }
    }
  }
  if (gcBracket >= 0) {
    const i = gcBracket;
    gainCrossoverHz = refineLogCrossing(
      logFreqs[i],
      points[i].magnitudeDb,
      logFreqs[i + 1],
      points[i + 1].magnitudeDb,
      0,
      (f) => evalMagDb(f),
    );
    const span = logFreqs[i + 1] - logFreqs[i];
    const frac =
      span > 0 ? (Math.log10(gainCrossoverHz) - logFreqs[i]) / span : 0.5;
    const phaseHint =
      points[i].phaseDeg + frac * (points[i + 1].phaseDeg - points[i].phaseDeg);
    const phaseAtGc = evalUnwrappedPhase(gainCrossoverHz, phaseHint);
    phaseMarginDeg = 180 + phaseAtGc;
  }

  // Phase crossover (-180 deg) & Gain margin (-magnitudeDb at phase crossover)
  let phaseCrossoverHz: number | null = null;
  let gainMarginDb: number | null = null;
  let pcBracket = -1;
  let pcTarget = -180;
  for (let i = 0; i < pointCount - 1; i++) {
    const p0 = points[i].phaseDeg;
    const p1 = points[i + 1].phaseDeg;
    if ((p0 >= -180 && p1 <= -180) || (p0 <= -180 && p1 >= -180)) {
      pcBracket = i;
      pcTarget = -180;
      break;
    }
  }
  if (pcBracket < 0) {
    for (let i = 0; i < pointCount - 1; i++) {
      const p0 = points[i].phaseDeg;
      const p1 = points[i + 1].phaseDeg;
      if ((p0 >= 180 && p1 <= 180) || (p0 <= 180 && p1 >= 180)) {
        pcBracket = i;
        pcTarget = 180;
        break;
      }
    }
  }
  if (pcBracket >= 0) {
    const i = pcBracket;
    phaseCrossoverHz = refineLogCrossing(
      logFreqs[i],
      points[i].phaseDeg,
      logFreqs[i + 1],
      points[i + 1].phaseDeg,
      pcTarget,
      evalUnwrappedPhase,
    );
    const magAtPc = evalMagDb(phaseCrossoverHz);
    gainMarginDb = Number.isFinite(magAtPc) ? -magAtPc : null;
  }

  return {
    numerator,
    denominator,
    fMinHz,
    fMaxHz,
    points,
    dcGainDb,
    bandwidthHz,
    gainCrossoverHz,
    phaseMarginDeg,
    phaseCrossoverHz,
    gainMarginDb,
  };
}

/** Run one or more composable multi-domain engineering studies on a Manifold `Page`.
 * Accepts semantic symbol references (`@symbol`, `subsystem.symbol`, bare symbol
 * names, or raw region IDs) for every ID field. Defaults to `{ gates: true }` when
 * no study operations are specified. */
export function runUnifiedStudy(
  page: Page,
  request: UnifiedStudyRequest = {},
): UnifiedStudyResult {
  validateUnifiedStudyRequest(request);

  const anySpecified =
    request.gates !== undefined ||
    request.levers !== undefined ||
    request.solve !== undefined ||
    request.closures !== undefined ||
    request.pareto !== undefined ||
    request.yield !== undefined ||
    request.bom !== undefined ||
    request.variants !== undefined ||
    request.bode !== undefined ||
    request.acausal !== undefined ||
    request.uncertainty !== undefined ||
    request.rbdo !== undefined ||
    request.radar !== undefined ||
    request.topologies !== undefined ||
    request.assimilate !== undefined ||
    request.conservation !== undefined ||
    request.consistency !== undefined;

  const effectiveGates = anySpecified ? request.gates : true;
  const operations: UnifiedStudyOperation[] = [];
  const result: UnifiedStudyResult = { operations };

  if (effectiveGates !== undefined && effectiveGates !== false) {
    operations.push("gates");
    result.gates = createUnifiedEvaluator(
      page,
      validateGatesRequest(page, effectiveGates),
    ).evaluate();
  }
  if (request.levers !== undefined) {
    operations.push("levers");
    result.levers = analyzeCausalLevers(
      page,
      validateLeversRequest(page, request.levers),
    );
  }
  if (request.solve !== undefined && request.solve !== false) {
    operations.push("solve");
    result.solve = solveJointSystem(
      page,
      validateSolveRequest(page, request.solve),
    );
  }
  if (request.closures !== undefined && request.closures !== false) {
    operations.push("closures");
    const { loops, opts } = validateClosuresRequest(page, request.closures);
    result.closures = solveCoupledClosures(page, loops, opts);
  }
  if (request.pareto !== undefined) {
    operations.push("pareto");
    result.pareto = runParetoStudy(page, request.pareto);
  }
  if (request.yield !== undefined) {
    operations.push("yield");
    result.yield = runYieldStudy(page, request.yield);
  }
  if (request.bom !== undefined) {
    operations.push("bom");
    result.bom = evaluateCatalogSynthesizer(
      page,
      validateBomRequest(page, request.bom),
    );
  }
  if (request.variants !== undefined && request.variants !== false) {
    operations.push("variants");
    result.variants = runVariantsStudy(page, request.variants);
  }
  if (request.bode !== undefined) {
    operations.push("bode");
    result.bode = runBodeStudy(page, request.bode);
  }
  if (request.acausal !== undefined) {
    operations.push("acausal");
    const { pinned, opts } = validateAcausalRequest(page, request.acausal);
    result.acausal = solvePageAcausal(page, pinned, opts);
  }
  if (request.uncertainty !== undefined) {
    operations.push("uncertainty");
    const { specs, opts } = validateUncertaintyRequest(request.uncertainty);
    result.uncertainty = propagateUncertainty(page, specs, opts);
  }
  if (request.rbdo !== undefined) {
    operations.push("rbdo");
    result.rbdo = solveReliableDesign(page, validateRbdoRequest(request.rbdo));
  }
  if (request.radar !== undefined) {
    operations.push("radar");
    result.radar = analyzeBreakthroughRadar(
      page,
      validateRadarRequest(request.radar),
    );
  }
  if (request.topologies !== undefined) {
    operations.push("topologies");
    result.topologies = synthesizeTopologies(
      page,
      validateTopologiesRequest(request.topologies),
    );
  }
  if (request.assimilate !== undefined) {
    operations.push("assimilate");
    result.assimilate = assimilateBenchTelemetry(
      page,
      validateAssimilateRequest(page, request.assimilate),
    );
  }
  if (request.conservation !== undefined && request.conservation !== false) {
    operations.push("conservation");
    if (request.conservation === true) {
      const solved = (page.networks ?? []).map((net) =>
        compileAndSolveConservationNetwork(net, undefined, { page }),
      );
      result.networks = solved;
      if (solved.length > 0) result.conservation = solved[0];
    } else {
      result.conservation = compileAndSolveConservationNetwork(
        validateConservationRequest(request.conservation),
        undefined,
        { page },
      );
    }
  }
  if (request.consistency !== undefined && request.consistency !== false) {
    operations.push("consistency");
    const opts =
      typeof request.consistency === "object" ? request.consistency : {};
    result.consistency = analyzeModelConsistency(page, opts);
  } else if (effectiveGates !== undefined && effectiveGates !== false) {
    const report = analyzeModelConsistency(page, {
      allScenarios:
        typeof effectiveGates === "object"
          ? effectiveGates.allScenarios
          : undefined,
    });
    if (!report.ok) {
      result.consistency = report;
    }
  }

  return result;
}
