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
import {
  MAX_STRUCTURED_DIM,
  bodeResponse,
} from "../notebook/structuredMath.ts";
import {
  solvePageAcausal,
  type AcausalPageSolveOptions,
  type AcausalPin,
  type AcausalSolveResult,
} from "./acausalSolver.ts";
import {
  assimilateBenchTelemetry,
  type BayesianAssimilationRequest,
  type BayesianAssimilationResult,
} from "./bayesianAssimilation.ts";
import {
  analyzeBreakthroughRadar,
  synthesizeTopologies,
  type BreakthroughRadarRequest,
  type BreakthroughRadarResult,
  type TopologySynthesisRequest,
  type TopologySynthesisResult,
} from "./breakthroughRadar.ts";
import {
  evaluateCatalogSynthesizer,
  validateSynthesizerSpec,
  type CatalogSourceSpec,
  type CatalogSynthesizerEvaluation,
  type CatalogSynthesizerSpec,
} from "./catalogSynthesizer.ts";
import {
  analyzeCausalLevers,
  type CausalLeversResult,
} from "./causalLevers.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import {
  compileAndSolveConservationNetwork,
  type ConservationNetworkSolution,
  type ConservationNetworkSpec,
} from "./conservationPorts.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import {
  solveJointSystem,
  type JointSolveRequest,
  type JointSolveResult,
} from "./jointSolver.ts";
import type { NestedModel } from "./models.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
  solveCoupledClosures,
  type CoupledClosureOptions,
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
  resolveSymbolReference,
  resolveSymbolReferenceStrict,
} from "./systemDsl.ts";
import {
  propagateUncertainty,
  solveReliableDesign,
  type InputUncertaintySpec,
  type RbdoRequest,
  type RbdoResult,
  type UncertaintyPropagationResult,
} from "./uncertaintyEngine.ts";
import {
  createUnifiedEvaluator,
  type UnifiedEvalSummary,
  type UnifiedGate,
} from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

export type UnifiedStudyOperation =
  | "gates"
  | "levers"
  | "solve"
  | "closures"
  | "pareto"
  | "yield"
  | "bom"
  | "variants"
  | "bode"
  | "acausal"
  | "uncertainty"
  | "rbdo"
  | "radar"
  | "topologies"
  | "assimilate"
  | "conservation";

export type UnifiedGatesRequest = {
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  requirementIds?: string[];
};

export type UnifiedLeversRequest = {
  target: string;
  targetValue?: number;
  limit?: number;
  allScenarios?: boolean;
};

export type UnifiedSolveRequest = {
  inputs?: string[];
  objective?: string;
  objectiveMode?: "min" | "max";
  objectiveWeight?: number;
  boundsScale?: number;
  bounds?: Record<string, [number, number]>;
  maxIterations?: number;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
};

export type UnifiedClosureLoopSpec = {
  input: string;
  target: string;
  tolerance?: number;
  maxIterations?: number;
  damping?: number;
};

export type UnifiedClosuresRequest = {
  loops?: UnifiedClosureLoopSpec[];
  tolerance?: number;
  maxIterations?: number;
  damping?: number;
};

export type UnifiedParetoInputSpec = {
  id: string;
  low: number;
  high: number;
};

export type UnifiedParetoObjectiveSpec = {
  id: string;
  mode: "min" | "max";
};

export type UnifiedParetoRequest = {
  inputs: UnifiedParetoInputSpec[];
  objectives: UnifiedParetoObjectiveSpec[];
  budget?: number;
  seed?: number;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
};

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

export type UnifiedYieldDistributionSpec = {
  input: string;
  sigmaPct?: number;
  sigmaAbs?: number;
  low?: number;
  high?: number;
};

export type UnifiedYieldRequest = {
  distributions: UnifiedYieldDistributionSpec[];
  samples?: number;
  seed?: number;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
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

export type UnifiedVariantsRequest = {
  model?: string;
  objective?: string;
  objectiveMode?: "min" | "max";
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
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

export type UnifiedBodeCoeff = number | string;

export type UnifiedBodeRequest = {
  numerator: readonly UnifiedBodeCoeff[];
  denominator: readonly UnifiedBodeCoeff[];
  fMinHz: number;
  fMaxHz: number;
  points?: number;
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

export type UnifiedAcausalPin = number | { value: number; unit?: string };

export type UnifiedAcausalRequest = {
  pinned: Record<string, UnifiedAcausalPin>;
  unpin?: string[];
  initialGuesses?: Record<string, UnifiedAcausalPin>;
  tolerance?: number;
  maxIterations?: number;
  computeSensitivities?: boolean;
};

export type UnifiedUncertaintyRequest = {
  inputs: InputUncertaintySpec[];
  outputIds?: string[];
  targetYieldPct?: number;
  targetCpk?: number;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  overrides?: Record<string, number>;
};

export type UnifiedStudyRequest = {
  gates?: boolean | UnifiedGatesRequest;
  levers?: UnifiedLeversRequest;
  solve?: boolean | UnifiedSolveRequest;
  closures?: boolean | UnifiedClosuresRequest;
  pareto?: UnifiedParetoRequest;
  yield?: UnifiedYieldRequest;
  bom?: CatalogSynthesizerSpec;
  variants?: boolean | UnifiedVariantsRequest;
  bode?: UnifiedBodeRequest;
  acausal?: UnifiedAcausalRequest;
  uncertainty?: UnifiedUncertaintyRequest;
  rbdo?: RbdoRequest;
  radar?: BreakthroughRadarRequest;
  topologies?: TopologySynthesisRequest;
  assimilate?: BayesianAssimilationRequest;
  conservation?: ConservationNetworkSpec;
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
};

function assertPlainObject(
  value: unknown,
  label: string,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Error(`${label} must be a plain object.`);
  }
  const obj = value as Record<string, unknown>;
  const unknown = Object.keys(obj).filter((k) => !allowedKeys.includes(k));
  if (unknown.length > 0) {
    throw Error(
      `Unknown key(s) in ${label}: ${unknown.join(", ")}. Allowed keys: ${allowedKeys.join(", ")}.`,
    );
  }
  return obj;
}

function assertOptionalBoolean(
  value: unknown,
  label: string,
): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw Error(`${label} must be a boolean.`);
  }
  return value;
}

function assertFiniteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw Error(`${label} must be a finite number.`);
  }
  return value;
}

function assertIntInRange(
  value: unknown,
  min: number,
  max: number,
  label: string,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  ) {
    throw Error(`${label} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function assertNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw Error(`${label} must be a non-empty string.`);
  }
  return value.trim();
}

function slugifyModel(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "");
}

function findMatchingModels(page: Page, ref: string): NestedModel[] {
  const trimmed = ref.trim();
  const clean = trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
  if (!clean) return [];
  const low = clean.toLowerCase();
  const hyphen = low.replace(/_/g, "-");
  const slug = slugifyModel(clean);
  return (page.models ?? []).filter((m) => {
    if (m.id === clean || m.id === hyphen || m.id === `model-${hyphen}`)
      return true;
    if (m.componentOrigin?.instance?.toLowerCase() === low) return true;
    if (m.name.toLowerCase() === low) return true;
    if (slug && slugifyModel(m.name) === slug) return true;
    return false;
  });
}

function resolveModelRef(page: Page, ref: string, label: string): NestedModel {
  const clean = assertNonEmptyString(ref, label);
  const matches = findMatchingModels(page, clean);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw Error(
      `Ambiguous subsystem reference "${clean}" matches ${matches.length} models: ${matches.map((m) => `${m.name} (${m.id})`).join(", ")}.`,
    );
  }
  throw Error(`Unresolved subsystem reference "${clean}" on workspace.`);
}

function resolveRegionRef(page: Page, ref: unknown, label: string): string {
  const clean = assertNonEmptyString(ref, label);
  return resolveSymbolReferenceStrict(page, clean);
}

function resolveLeversTarget(page: Page, ref: unknown): string {
  const clean = assertNonEmptyString(ref, "levers.target");
  const direct = resolveSymbolReference(page, clean);
  if (direct) return direct;
  const models = findMatchingModels(page, clean);
  if (models.length === 1) return models[0].id;
  return resolveSymbolReferenceStrict(page, clean);
}

function resolveDatasetRef(page: Page, ref: unknown, label: string): string {
  const clean = assertNonEmptyString(ref, label);
  const direct = resolveSymbolReference(page, clean);
  if (direct) return direct;
  const stripped = clean.startsWith("@") ? clean.slice(1).trim() : clean;
  const low = stripped.toLowerCase();
  const csvMatches = page.regions.filter(
    (r) =>
      r.data &&
      ((r.data.name && r.data.name.trim().toLowerCase() === low) ||
        (r.label && r.label.trim().toLowerCase() === low)),
  );
  if (csvMatches.length === 1) return csvMatches[0].id;
  if (csvMatches.length > 1) {
    throw Error(
      `Ambiguous CSV dataset reference "${clean}" matches ${csvMatches.length} datasets: ${csvMatches.map((r) => `${r.data?.name ?? r.label ?? r.id} (${r.id})`).join(", ")}.`,
    );
  }
  return resolveSymbolReferenceStrict(page, clean);
}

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

function runGatesStudy(
  page: Page,
  cfg: boolean | UnifiedGatesRequest,
): UnifiedEvalSummary {
  let includeGeometry = true;
  let includeTransient = true;
  let allScenarios = true;
  let requirementIds: string[] | undefined;

  if (typeof cfg !== "boolean") {
    assertPlainObject(cfg, "gates", [
      "includeGeometry",
      "includeTransient",
      "allScenarios",
      "requirementIds",
    ]);
    includeGeometry =
      assertOptionalBoolean(cfg.includeGeometry, "gates.includeGeometry") ??
      true;
    includeTransient =
      assertOptionalBoolean(cfg.includeTransient, "gates.includeTransient") ??
      true;
    allScenarios =
      assertOptionalBoolean(cfg.allScenarios, "gates.allScenarios") ?? true;
    if (cfg.requirementIds !== undefined) {
      if (
        !Array.isArray(cfg.requirementIds) ||
        cfg.requirementIds.length > 64
      ) {
        throw Error("gates.requirementIds must be an array of up to 64 refs.");
      }
      requirementIds = cfg.requirementIds.map((ref, i) =>
        resolveRegionRef(page, ref, `gates.requirementIds[${i}]`),
      );
    }
  }

  return createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
    ...(requirementIds !== undefined ? { requirementIds } : {}),
  }).evaluate();
}

function runLeversStudy(
  page: Page,
  cfg: UnifiedLeversRequest,
): CausalLeversResult {
  assertPlainObject(cfg, "levers", [
    "target",
    "targetValue",
    "limit",
    "allScenarios",
  ]);
  const target = resolveLeversTarget(page, cfg.target);
  const targetValue =
    cfg.targetValue !== undefined
      ? assertFiniteNumber(cfg.targetValue, "levers.targetValue")
      : undefined;
  const limit =
    cfg.limit !== undefined
      ? assertIntInRange(cfg.limit, 1, 12, "levers.limit")
      : undefined;
  const allScenarios = assertOptionalBoolean(
    cfg.allScenarios,
    "levers.allScenarios",
  );
  return analyzeCausalLevers(page, {
    target,
    ...(targetValue !== undefined ? { targetValue } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
  });
}

function runSolveStudy(
  page: Page,
  cfg: boolean | UnifiedSolveRequest,
): JointSolveResult {
  if (typeof cfg === "boolean") {
    return solveJointSystem(page, {});
  }
  assertPlainObject(cfg, "solve", [
    "inputs",
    "objective",
    "objectiveMode",
    "objectiveWeight",
    "boundsScale",
    "bounds",
    "maxIterations",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
  ]);

  const includeGeometry = assertOptionalBoolean(
    cfg.includeGeometry,
    "solve.includeGeometry",
  );
  const includeTransient = assertOptionalBoolean(
    cfg.includeTransient,
    "solve.includeTransient",
  );
  const allScenarios = assertOptionalBoolean(
    cfg.allScenarios,
    "solve.allScenarios",
  );

  let inputIds: string[] | undefined;
  if (cfg.inputs !== undefined) {
    if (!Array.isArray(cfg.inputs) || cfg.inputs.length > 32) {
      throw Error("solve.inputs must be an array of up to 32 references.");
    }
    inputIds = cfg.inputs.map((ref, i) =>
      resolveRegionRef(page, ref, `solve.inputs[${i}]`),
    );
  }

  let objectiveId: string | undefined;
  if (cfg.objective !== undefined) {
    objectiveId = resolveRegionRef(page, cfg.objective, "solve.objective");
  }
  if (
    cfg.objectiveMode !== undefined &&
    cfg.objectiveMode !== "min" &&
    cfg.objectiveMode !== "max"
  ) {
    throw Error("solve.objectiveMode must be 'min' or 'max'.");
  }
  if (
    objectiveId === undefined &&
    (cfg.objectiveMode !== undefined || cfg.objectiveWeight !== undefined)
  ) {
    throw Error(
      "Specify solve.objective when setting solve.objectiveMode or solve.objectiveWeight.",
    );
  }
  if (cfg.objectiveWeight !== undefined) {
    const w = assertFiniteNumber(cfg.objectiveWeight, "solve.objectiveWeight");
    if (w <= 0 || w > 1e6) {
      throw Error("solve.objectiveWeight must be positive and at most 1e6.");
    }
  }
  if (cfg.boundsScale !== undefined) {
    const bs = assertFiniteNumber(cfg.boundsScale, "solve.boundsScale");
    if (bs < 1.05 || bs > 25) {
      throw Error("solve.boundsScale must be between 1.05 and 25.");
    }
  }
  if (cfg.maxIterations !== undefined) {
    assertIntInRange(cfg.maxIterations, 1, 200, "solve.maxIterations");
  }

  let bounds: Record<string, [number, number]> | undefined;
  if (cfg.bounds !== undefined) {
    if (
      !cfg.bounds ||
      typeof cfg.bounds !== "object" ||
      Array.isArray(cfg.bounds)
    ) {
      throw Error("solve.bounds must be a map of symbol -> [low, high].");
    }
    bounds = {};
    for (const [rawRef, tuple] of Object.entries(cfg.bounds)) {
      const id = resolveRegionRef(page, rawRef, `solve.bounds["${rawRef}"]`);
      if (Object.hasOwn(bounds, id)) {
        throw Error(
          `Duplicate bound target in solve.bounds for resolved region (${id}).`,
        );
      }
      if (!Array.isArray(tuple) || tuple.length !== 2) {
        throw Error(
          `solve.bounds["${rawRef}"] must be a [low, high] 2-element array.`,
        );
      }
      const lo = assertFiniteNumber(tuple[0], `solve.bounds["${rawRef}"][0]`);
      const hi = assertFiniteNumber(tuple[1], `solve.bounds["${rawRef}"][1]`);
      if (lo >= hi) {
        throw Error(
          `solve.bounds["${rawRef}"] requires low < high (got [${lo}, ${hi}]).`,
        );
      }
      bounds[id] = [lo, hi];
    }
  }

  const jointReq: JointSolveRequest = {
    ...(inputIds !== undefined ? { inputIds } : {}),
    ...(objectiveId !== undefined ? { objectiveId } : {}),
    ...(cfg.objectiveMode !== undefined
      ? { objectiveMode: cfg.objectiveMode }
      : {}),
    ...(cfg.objectiveWeight !== undefined
      ? { objectiveWeight: cfg.objectiveWeight }
      : {}),
    ...(cfg.boundsScale !== undefined ? { boundsScale: cfg.boundsScale } : {}),
    ...(bounds !== undefined ? { bounds } : {}),
    ...(cfg.maxIterations !== undefined
      ? { maxIterations: cfg.maxIterations }
      : {}),
    ...(includeGeometry !== undefined ? { includeGeometry } : {}),
    ...(includeTransient !== undefined ? { includeTransient } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
  };

  return solveJointSystem(page, jointReq);
}

function runClosuresStudy(
  page: Page,
  cfg: boolean | UnifiedClosuresRequest,
): CoupledClosureResult {
  const opts: CoupledClosureOptions = {};
  let resolvedLoops: { inputId: string; targetId: string }[];

  if (typeof cfg === "boolean") {
    const enabled = (page.closures ?? []).filter((c) => c.enabled !== false);
    if (!enabled.length) {
      throw Error(
        "No enabled sizing closure loops found on page; provide closures.loops explicitly.",
      );
    }
    resolvedLoops = enabled.map((c) => ({
      inputId: c.inputId,
      targetId: c.targetId,
    }));
    const tols = enabled
      .map((c) => c.tolerance)
      .filter((v): v is number => v !== undefined);
    const iters = enabled
      .map((c) => c.maxIterations)
      .filter((v): v is number => v !== undefined);
    const damps = enabled
      .map((c) => c.damping)
      .filter((v): v is number => v !== undefined);
    if (tols.length) opts.tolerance = Math.min(...tols);
    if (iters.length) opts.maxIterations = Math.min(60, Math.max(...iters));
    if (damps.length) opts.damping = Math.min(...damps);
    return solveCoupledClosures(page, resolvedLoops, opts);
  }

  assertPlainObject(cfg, "closures", [
    "loops",
    "tolerance",
    "maxIterations",
    "damping",
  ]);
  if (cfg.tolerance !== undefined) {
    const t = assertFiniteNumber(cfg.tolerance, "closures.tolerance");
    if (t <= 0 || t > 1) {
      throw Error("closures.tolerance must be in (0, 1].");
    }
    opts.tolerance = t;
  }
  if (cfg.maxIterations !== undefined) {
    opts.maxIterations = assertIntInRange(
      cfg.maxIterations,
      1,
      60,
      "closures.maxIterations",
    );
  }
  if (cfg.damping !== undefined) {
    const d = assertFiniteNumber(cfg.damping, "closures.damping");
    if (d <= 0 || d > 1) {
      throw Error("closures.damping must be in (0, 1].");
    }
    opts.damping = d;
  }

  if (cfg.loops !== undefined) {
    if (
      !Array.isArray(cfg.loops) ||
      cfg.loops.length < 1 ||
      cfg.loops.length > 32
    ) {
      throw Error("closures.loops must contain between 1 and 32 loops.");
    }
    const loopTols: number[] = [];
    const loopIters: number[] = [];
    const loopDamps: number[] = [];
    resolvedLoops = cfg.loops.map((loop, idx) => {
      assertPlainObject(loop, `closures.loops[${idx}]`, [
        "input",
        "target",
        "tolerance",
        "maxIterations",
        "damping",
      ]);
      const inputId = resolveRegionRef(
        page,
        loop.input,
        `closures.loops[${idx}].input`,
      );
      const targetId = resolveRegionRef(
        page,
        loop.target,
        `closures.loops[${idx}].target`,
      );
      if (loop.tolerance !== undefined) {
        const t = assertFiniteNumber(
          loop.tolerance,
          `closures.loops[${idx}].tolerance`,
        );
        if (t <= 0 || t > 1) {
          throw Error(`closures.loops[${idx}].tolerance must be in (0, 1].`);
        }
        loopTols.push(t);
      }
      if (loop.maxIterations !== undefined) {
        loopIters.push(
          assertIntInRange(
            loop.maxIterations,
            1,
            60,
            `closures.loops[${idx}].maxIterations`,
          ),
        );
      }
      if (loop.damping !== undefined) {
        const d = assertFiniteNumber(
          loop.damping,
          `closures.loops[${idx}].damping`,
        );
        if (d <= 0 || d > 1) {
          throw Error(`closures.loops[${idx}].damping must be in (0, 1].`);
        }
        loopDamps.push(d);
      }
      return { inputId, targetId };
    });
    if (opts.tolerance === undefined && loopTols.length) {
      opts.tolerance = Math.min(...loopTols);
    }
    if (opts.maxIterations === undefined && loopIters.length) {
      opts.maxIterations = Math.max(...loopIters);
    }
    if (opts.damping === undefined && loopDamps.length) {
      opts.damping = Math.min(...loopDamps);
    }
  } else {
    const enabled = (page.closures ?? []).filter((c) => c.enabled !== false);
    if (!enabled.length) {
      throw Error(
        "No enabled sizing closure loops found on page; provide closures.loops explicitly.",
      );
    }
    resolvedLoops = enabled.map((c) => ({
      inputId: c.inputId,
      targetId: c.targetId,
    }));
    if (opts.tolerance === undefined) {
      const tols = enabled
        .map((c) => c.tolerance)
        .filter((v): v is number => v !== undefined);
      if (tols.length) opts.tolerance = Math.min(...tols);
    }
    if (opts.maxIterations === undefined) {
      const iters = enabled
        .map((c) => c.maxIterations)
        .filter((v): v is number => v !== undefined);
      if (iters.length) opts.maxIterations = Math.min(60, Math.max(...iters));
    }
    if (opts.damping === undefined) {
      const damps = enabled
        .map((c) => c.damping)
        .filter((v): v is number => v !== undefined);
      if (damps.length) opts.damping = Math.min(...damps);
    }
  }

  return solveCoupledClosures(page, resolvedLoops, opts);
}

function runParetoStudy(
  page: Page,
  cfg: UnifiedParetoRequest,
): UnifiedParetoResult {
  assertPlainObject(cfg, "pareto", [
    "inputs",
    "objectives",
    "budget",
    "seed",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
  ]);
  const includeGeometry =
    assertOptionalBoolean(cfg.includeGeometry, "pareto.includeGeometry") ??
    true;
  const includeTransient =
    assertOptionalBoolean(cfg.includeTransient, "pareto.includeTransient") ??
    true;
  const allScenarios =
    assertOptionalBoolean(cfg.allScenarios, "pareto.allScenarios") ?? true;

  const budget =
    cfg.budget !== undefined
      ? assertIntInRange(cfg.budget, 4, 5000, "pareto.budget")
      : 256;
  const seed =
    cfg.seed !== undefined
      ? assertIntInRange(cfg.seed, 0, 2147483647, "pareto.seed")
      : 1;

  if (
    !Array.isArray(cfg.inputs) ||
    cfg.inputs.length < 1 ||
    cfg.inputs.length > 16
  ) {
    throw Error("pareto.inputs must contain between 1 and 16 decision inputs.");
  }
  if (
    !Array.isArray(cfg.objectives) ||
    cfg.objectives.length < 2 ||
    cfg.objectives.length > 4
  ) {
    throw Error("pareto.objectives must contain between 2 and 4 objectives.");
  }

  const p = project(page);
  const seenInputs = new Set<string>();
  const inputDefs = cfg.inputs.map((inp, idx) => {
    assertPlainObject(inp, `pareto.inputs[${idx}]`, ["id", "low", "high"]);
    const id = resolveRegionRef(page, inp.id, `pareto.inputs[${idx}].id`);
    if (seenInputs.has(id)) {
      throw Error(`Duplicate input (${id}) in pareto.inputs.`);
    }
    seenInputs.add(id);
    if (!canVaryInput(page, p, id)) {
      throw Error(
        `pareto.inputs[${idx}] (${id}) must be an editable quantity.`,
      );
    }
    const low = assertFiniteNumber(inp.low, `pareto.inputs[${idx}].low`);
    const high = assertFiniteNumber(inp.high, `pareto.inputs[${idx}].high`);
    if (low >= high) {
      throw Error(
        `pareto.inputs[${idx}] requires low < high (got [${low}, ${high}]).`,
      );
    }
    const st = p.statements.get(id)!;
    const q = responseQuantity(p, id)!;
    const u = worksheetInputUnit(st, q);
    return {
      id,
      name: st.name || id,
      unit: u.label && u.label !== "1" ? u.label : "",
      low,
      high,
    };
  });

  const seenObjs = new Set<string>();
  const objDefs = cfg.objectives.map((obj, idx) => {
    assertPlainObject(obj, `pareto.objectives[${idx}]`, ["id", "mode"]);
    const id = resolveRegionRef(page, obj.id, `pareto.objectives[${idx}].id`);
    if (seenObjs.has(id)) {
      throw Error(`Duplicate objective (${id}) in pareto.objectives.`);
    }
    seenObjs.add(id);
    if (obj.mode !== "min" && obj.mode !== "max") {
      throw Error(`pareto.objectives[${idx}].mode must be 'min' or 'max'.`);
    }
    const q = responseQuantity(p, id);
    if (!q || !Number.isFinite(q.value)) {
      throw Error(
        `pareto.objectives[${idx}] (${id}) must be a resolved finite numeric quantity.`,
      );
    }
    const meta = displayQuantityMeta(page, p, id);
    return {
      id,
      name: meta.name,
      unit: meta.unit,
      toDisp: meta.toDisp,
      mode: obj.mode,
      sign: obj.mode === "min" ? 1 : -1,
    };
  });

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
  assertPlainObject(cfg, "yield", [
    "distributions",
    "samples",
    "seed",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
  ]);
  const includeGeometry =
    assertOptionalBoolean(cfg.includeGeometry, "yield.includeGeometry") ?? true;
  const includeTransient =
    assertOptionalBoolean(cfg.includeTransient, "yield.includeTransient") ??
    true;
  const allScenarios =
    assertOptionalBoolean(cfg.allScenarios, "yield.allScenarios") ?? true;

  const samples =
    cfg.samples !== undefined
      ? assertIntInRange(cfg.samples, 10, 5000, "yield.samples")
      : 1000;
  const seed =
    cfg.seed !== undefined
      ? assertIntInRange(cfg.seed, 0, 2147483647, "yield.seed")
      : 42;

  if (
    !Array.isArray(cfg.distributions) ||
    cfg.distributions.length < 1 ||
    cfg.distributions.length > 32
  ) {
    throw Error(
      "yield.distributions must contain between 1 and 32 input distributions.",
    );
  }

  const p = project(page);
  const seen = new Set<string>();
  const distDefs = cfg.distributions.map((d, idx) => {
    assertPlainObject(d, `yield.distributions[${idx}]`, [
      "input",
      "sigmaPct",
      "sigmaAbs",
      "low",
      "high",
    ]);
    const id = resolveRegionRef(
      page,
      d.input,
      `yield.distributions[${idx}].input`,
    );
    if (seen.has(id)) {
      throw Error(`Duplicate input (${id}) in yield.distributions.`);
    }
    seen.add(id);
    if (!canVaryInput(page, p, id)) {
      throw Error(
        `yield.distributions[${idx}] (${id}) must be an editable quantity.`,
      );
    }
    const q = responseQuantity(p, id);
    if (!q || !Number.isFinite(q.value)) {
      throw Error(
        `yield.distributions[${idx}] (${id}) must have a finite nominal value.`,
      );
    }
    const nominal = q.value;
    if (d.sigmaPct !== undefined && d.sigmaAbs !== undefined) {
      throw Error(
        `yield.distributions[${idx}] cannot specify both sigmaPct and sigmaAbs.`,
      );
    }
    let sigma: number | undefined;
    if (d.sigmaPct !== undefined) {
      const pct = assertFiniteNumber(
        d.sigmaPct,
        `yield.distributions[${idx}].sigmaPct`,
      );
      if (pct <= 0 || pct > 100) {
        throw Error(
          `yield.distributions[${idx}].sigmaPct must be in (0, 100].`,
        );
      }
      if (Math.abs(nominal) <= 1e-12) {
        throw Error(
          `yield.distributions[${idx}] nominal value is 0; use sigmaAbs or [low, high] instead of sigmaPct.`,
        );
      }
      sigma = Math.abs(nominal) * (pct / 100);
    } else if (d.sigmaAbs !== undefined) {
      const abs = assertFiniteNumber(
        d.sigmaAbs,
        `yield.distributions[${idx}].sigmaAbs`,
      );
      if (abs <= 0) {
        throw Error(`yield.distributions[${idx}].sigmaAbs must be positive.`);
      }
      sigma = abs;
    }

    const low =
      d.low !== undefined
        ? assertFiniteNumber(d.low, `yield.distributions[${idx}].low`)
        : undefined;
    const high =
      d.high !== undefined
        ? assertFiniteNumber(d.high, `yield.distributions[${idx}].high`)
        : undefined;

    if (low !== undefined && high !== undefined && low >= high) {
      throw Error(
        `yield.distributions[${idx}] requires low < high (got [${low}, ${high}]).`,
      );
    }
    if (sigma === undefined && (low === undefined || high === undefined)) {
      throw Error(
        `yield.distributions[${idx}] requires sigmaPct, sigmaAbs, or both low and high.`,
      );
    }
    return { id, nominal, sigma, low, high };
  });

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

function runBomStudy(
  page: Page,
  cfg: CatalogSynthesizerSpec,
): CatalogSynthesizerEvaluation {
  assertPlainObject(cfg, "bom", [
    "objectiveId",
    "objectiveMode",
    "secondaryId",
    "secondaryMode",
    "catalogs",
    "continuousInputIds",
    "requirementIds",
    "optimizeContinuous",
    "includeLiveConstraints",
    "maxCombos",
  ]);
  if (
    !Array.isArray(cfg.catalogs) ||
    cfg.catalogs.length < 1 ||
    cfg.catalogs.length > 6
  ) {
    throw Error("bom.catalogs requires 1 to 6 CSV catalog sources.");
  }

  const resolvedCatalogs: CatalogSourceSpec[] = cfg.catalogs.map((cat, idx) => {
    assertPlainObject(cat, `bom.catalogs[${idx}]`, [
      "datasetId",
      "labelColumn",
      "columnBindings",
    ]);
    const datasetId = resolveDatasetRef(
      page,
      cat.datasetId,
      `bom.catalogs[${idx}].datasetId`,
    );
    if (
      !cat.columnBindings ||
      typeof cat.columnBindings !== "object" ||
      Array.isArray(cat.columnBindings) ||
      Object.keys(cat.columnBindings).length === 0
    ) {
      throw Error(
        `bom.catalogs[${idx}].columnBindings must map at least one CSV header to a symbol or region ID.`,
      );
    }
    const columnBindings: Record<string, string> = {};
    for (const [header, targetRef] of Object.entries(cat.columnBindings)) {
      columnBindings[header] = resolveRegionRef(
        page,
        targetRef,
        `bom.catalogs[${idx}].columnBindings["${header}"]`,
      );
    }
    return {
      datasetId,
      ...(cat.labelColumn !== undefined
        ? { labelColumn: cat.labelColumn }
        : {}),
      columnBindings,
    };
  });

  const resolvedSpec: CatalogSynthesizerSpec = {
    objectiveId: resolveRegionRef(page, cfg.objectiveId, "bom.objectiveId"),
    objectiveMode: cfg.objectiveMode,
    ...(cfg.secondaryId !== undefined
      ? {
          secondaryId: resolveRegionRef(
            page,
            cfg.secondaryId,
            "bom.secondaryId",
          ),
        }
      : {}),
    ...(cfg.secondaryMode !== undefined
      ? { secondaryMode: cfg.secondaryMode }
      : {}),
    catalogs: resolvedCatalogs,
    ...(cfg.continuousInputIds !== undefined
      ? {
          continuousInputIds: (() => {
            if (!Array.isArray(cfg.continuousInputIds)) {
              throw Error("bom.continuousInputIds must be an array.");
            }
            return cfg.continuousInputIds.map((ref, i) =>
              resolveRegionRef(page, ref, `bom.continuousInputIds[${i}]`),
            );
          })(),
        }
      : {}),
    ...(cfg.requirementIds !== undefined
      ? {
          requirementIds: (() => {
            if (!Array.isArray(cfg.requirementIds)) {
              throw Error("bom.requirementIds must be an array.");
            }
            return cfg.requirementIds.map((ref, i) =>
              resolveRegionRef(page, ref, `bom.requirementIds[${i}]`),
            );
          })(),
        }
      : {}),
    ...(cfg.optimizeContinuous !== undefined
      ? { optimizeContinuous: cfg.optimizeContinuous }
      : {}),
    ...(cfg.includeLiveConstraints !== undefined
      ? { includeLiveConstraints: cfg.includeLiveConstraints }
      : {}),
    ...(cfg.maxCombos !== undefined ? { maxCombos: cfg.maxCombos } : {}),
  };

  validateSynthesizerSpec(page, resolvedSpec);
  return evaluateCatalogSynthesizer(page, resolvedSpec);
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
  let modelRef: string | undefined;
  let objectiveRef: string | undefined;
  let objectiveMode: "min" | "max" | undefined;
  let includeGeometry = true;
  let includeTransient = true;
  let allScenarios = true;

  if (typeof cfg !== "boolean") {
    assertPlainObject(cfg, "variants", [
      "model",
      "objective",
      "objectiveMode",
      "includeGeometry",
      "includeTransient",
      "allScenarios",
    ]);
    if (cfg.model !== undefined) {
      modelRef = assertNonEmptyString(cfg.model, "variants.model");
    }
    if (cfg.objective !== undefined) {
      objectiveRef = assertNonEmptyString(cfg.objective, "variants.objective");
    }
    if (
      cfg.objectiveMode !== undefined &&
      cfg.objectiveMode !== "min" &&
      cfg.objectiveMode !== "max"
    ) {
      throw Error("variants.objectiveMode must be 'min' or 'max'.");
    }
    if (cfg.objectiveMode !== undefined && objectiveRef === undefined) {
      throw Error(
        "Specify variants.objective when setting variants.objectiveMode.",
      );
    }
    objectiveMode = cfg.objectiveMode;
    includeGeometry =
      assertOptionalBoolean(cfg.includeGeometry, "variants.includeGeometry") ??
      true;
    includeTransient =
      assertOptionalBoolean(
        cfg.includeTransient,
        "variants.includeTransient",
      ) ?? true;
    allScenarios =
      assertOptionalBoolean(cfg.allScenarios, "variants.allScenarios") ?? true;
  }

  let targetModels: NestedModel[];
  if (modelRef !== undefined) {
    const model = resolveModelRef(page, modelRef, "variants.model");
    if (!model.variants?.length) {
      throw Error(
        `Subsystem "${model.name}" (${model.id}) has no defined variants to sweep.`,
      );
    }
    targetModels = [model];
  } else {
    targetModels = (page.models ?? []).filter(
      (m) => Array.isArray(m.variants) && m.variants.length > 0,
    );
  }

  const objectiveId =
    objectiveRef !== undefined
      ? resolveRegionRef(page, objectiveRef, "variants.objective")
      : undefined;
  const resolvedMode: "min" | "max" | undefined =
    objectiveId !== undefined ? (objectiveMode ?? "min") : undefined;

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

function resolveBodeCoeffs(
  page: Page,
  raw: unknown,
  label: string,
  projectionRef: { current: Projection | null },
): number[] {
  if (
    !Array.isArray(raw) ||
    raw.length < 1 ||
    raw.length > MAX_STRUCTURED_DIM
  ) {
    throw Error(
      `${label} must be an array of 1 to ${MAX_STRUCTURED_DIM} finite numbers or symbol references.`,
    );
  }
  const out = new Array<number>(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const itemLabel = `${label}[${i}]`;
    if (typeof item === "number") {
      out[i] = assertFiniteNumber(item, itemLabel);
    } else if (typeof item === "string") {
      const regionId = resolveRegionRef(page, item, itemLabel);
      const p = (projectionRef.current ??= project(page));
      if (p.errors.has(regionId)) {
        throw Error(
          `${itemLabel} ("${item}") failed to evaluate: ${p.errors.get(regionId)}`,
        );
      }
      const q = responseQuantity(p, regionId);
      if (!q || !Number.isFinite(q.value)) {
        throw Error(
          `${itemLabel} ("${item}") did not resolve to a finite scalar quantity.`,
        );
      }
      out[i] = q.value;
    } else {
      throw Error(
        `${itemLabel} must be a finite number or worksheet symbol reference.`,
      );
    }
  }
  return out;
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
  assertPlainObject(cfg, "bode", [
    "numerator",
    "denominator",
    "fMinHz",
    "fMaxHz",
    "points",
  ]);
  const projectionRef: { current: Projection | null } = { current: null };
  const numerator = resolveBodeCoeffs(
    page,
    cfg.numerator,
    "bode.numerator",
    projectionRef,
  );
  const denominator = resolveBodeCoeffs(
    page,
    cfg.denominator,
    "bode.denominator",
    projectionRef,
  );
  if (denominator.every((c) => c === 0)) {
    throw Error("bode.denominator must contain at least one non-zero entry.");
  }
  const fMinHz = assertFiniteNumber(cfg.fMinHz, "bode.fMinHz");
  const fMaxHz = assertFiniteNumber(cfg.fMaxHz, "bode.fMaxHz");
  if (fMinHz <= 0) {
    throw Error("bode.fMinHz must be strictly positive.");
  }
  if (fMaxHz <= fMinHz) {
    throw Error("bode.fMaxHz must be greater than bode.fMinHz.");
  }
  const pointCount =
    cfg.points !== undefined
      ? assertIntInRange(cfg.points, 2, 2000, "bode.points")
      : 200;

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

function validateAcausalPin(
  value: unknown,
  label: string,
): number | AcausalPin {
  if (typeof value === "number") {
    return assertFiniteNumber(value, label);
  }
  const obj = assertPlainObject(value, label, ["value", "unit"]);
  const num = assertFiniteNumber(obj.value, `${label}.value`);
  if (obj.unit !== undefined) {
    return {
      value: num,
      unit: assertNonEmptyString(obj.unit, `${label}.unit`),
    };
  }
  return { value: num };
}

function validateUncertaintySpec(
  raw: unknown,
  label: string,
): InputUncertaintySpec {
  const obj = assertPlainObject(raw, label, [
    "id",
    "sigmaPct",
    "sigmaAbs",
    "halfWidth",
    "halfWidthPct",
    "distribution",
  ]);
  const id = assertNonEmptyString(obj.id, `${label}.id`);
  const spec: InputUncertaintySpec = { id };
  if (obj.sigmaPct !== undefined) {
    spec.sigmaPct = assertFiniteNumber(obj.sigmaPct, `${label}.sigmaPct`);
  }
  if (obj.sigmaAbs !== undefined) {
    spec.sigmaAbs = assertFiniteNumber(obj.sigmaAbs, `${label}.sigmaAbs`);
  }
  if (obj.halfWidth !== undefined) {
    spec.halfWidth = assertFiniteNumber(obj.halfWidth, `${label}.halfWidth`);
  }
  if (obj.halfWidthPct !== undefined) {
    spec.halfWidthPct = assertFiniteNumber(
      obj.halfWidthPct,
      `${label}.halfWidthPct`,
    );
  }
  if (obj.distribution !== undefined) {
    if (
      obj.distribution !== "normal" &&
      obj.distribution !== "uniform" &&
      obj.distribution !== "interval"
    ) {
      throw Error(
        `${label}.distribution must be 'normal', 'uniform', or 'interval'.`,
      );
    }
    spec.distribution = obj.distribution;
  }
  return spec;
}

function runAcausalStudy(
  page: Page,
  cfg: UnifiedAcausalRequest,
): AcausalSolveResult {
  assertPlainObject(cfg, "acausal", [
    "pinned",
    "unpin",
    "initialGuesses",
    "tolerance",
    "maxIterations",
    "computeSensitivities",
  ]);
  if (
    !cfg.pinned ||
    typeof cfg.pinned !== "object" ||
    Array.isArray(cfg.pinned)
  ) {
    throw Error(
      "acausal.pinned must be a plain object mapping symbol -> value.",
    );
  }
  const pinned: Record<string, number | AcausalPin> = {};
  for (const [rawRef, rawVal] of Object.entries(cfg.pinned)) {
    const id = resolveRegionRef(page, rawRef, `acausal.pinned["${rawRef}"]`);
    if (Object.hasOwn(pinned, id)) {
      throw Error(
        `Duplicate target in acausal.pinned for resolved region (${id}).`,
      );
    }
    pinned[id] = validateAcausalPin(rawVal, `acausal.pinned["${rawRef}"]`);
  }

  let unpin: string[] | undefined;
  if (cfg.unpin !== undefined) {
    if (!Array.isArray(cfg.unpin) || cfg.unpin.length > 64) {
      throw Error("acausal.unpin must be an array of up to 64 references.");
    }
    unpin = cfg.unpin.map((ref, i) =>
      resolveRegionRef(page, ref, `acausal.unpin[${i}]`),
    );
  }

  let initialGuesses: Record<string, number | AcausalPin> | undefined;
  if (cfg.initialGuesses !== undefined) {
    if (
      !cfg.initialGuesses ||
      typeof cfg.initialGuesses !== "object" ||
      Array.isArray(cfg.initialGuesses)
    ) {
      throw Error("acausal.initialGuesses must be a plain object.");
    }
    initialGuesses = {};
    for (const [rawRef, rawVal] of Object.entries(cfg.initialGuesses)) {
      const id = resolveRegionRef(
        page,
        rawRef,
        `acausal.initialGuesses["${rawRef}"]`,
      );
      if (Object.hasOwn(initialGuesses, id)) {
        throw Error(
          `Duplicate target in acausal.initialGuesses for resolved region (${id}).`,
        );
      }
      initialGuesses[id] = validateAcausalPin(
        rawVal,
        `acausal.initialGuesses["${rawRef}"]`,
      );
    }
  }

  let tolerance: number | undefined;
  if (cfg.tolerance !== undefined) {
    const tol = assertFiniteNumber(cfg.tolerance, "acausal.tolerance");
    if (tol <= 0 || tol > 1) {
      throw Error("acausal.tolerance must be in (0, 1].");
    }
    tolerance = tol;
  }

  const maxIterations =
    cfg.maxIterations !== undefined
      ? assertIntInRange(cfg.maxIterations, 1, 200, "acausal.maxIterations")
      : undefined;
  const computeSensitivities = assertOptionalBoolean(
    cfg.computeSensitivities,
    "acausal.computeSensitivities",
  );

  const opts: AcausalPageSolveOptions = {
    ...(unpin !== undefined ? { unpin } : {}),
    ...(initialGuesses !== undefined ? { initialGuesses } : {}),
    ...(tolerance !== undefined ? { tolerance } : {}),
    ...(maxIterations !== undefined ? { maxIterations } : {}),
    ...(computeSensitivities !== undefined ? { computeSensitivities } : {}),
  };
  return solvePageAcausal(page, pinned, opts);
}

function runUncertaintyStudy(
  page: Page,
  cfg: UnifiedUncertaintyRequest,
): UncertaintyPropagationResult {
  assertPlainObject(cfg, "uncertainty", [
    "inputs",
    "outputIds",
    "targetYieldPct",
    "targetCpk",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
    "overrides",
  ]);
  if (
    !Array.isArray(cfg.inputs) ||
    cfg.inputs.length < 1 ||
    cfg.inputs.length > 64
  ) {
    throw Error(
      "uncertainty.inputs must be an array of 1 to 64 InputUncertaintySpec entries.",
    );
  }
  const specs = cfg.inputs.map((item, i) =>
    validateUncertaintySpec(item, `uncertainty.inputs[${i}]`),
  );

  let outputIds: string[] | undefined;
  if (cfg.outputIds !== undefined) {
    if (!Array.isArray(cfg.outputIds) || cfg.outputIds.length > 64) {
      throw Error("uncertainty.outputIds must be an array of up to 64 refs.");
    }
    outputIds = cfg.outputIds.map((ref, i) =>
      assertNonEmptyString(ref, `uncertainty.outputIds[${i}]`),
    );
  }

  const targetYieldPct =
    cfg.targetYieldPct !== undefined
      ? assertFiniteNumber(cfg.targetYieldPct, "uncertainty.targetYieldPct")
      : undefined;
  const targetCpk =
    cfg.targetCpk !== undefined
      ? assertFiniteNumber(cfg.targetCpk, "uncertainty.targetCpk")
      : undefined;
  const includeGeometry = assertOptionalBoolean(
    cfg.includeGeometry,
    "uncertainty.includeGeometry",
  );
  const includeTransient = assertOptionalBoolean(
    cfg.includeTransient,
    "uncertainty.includeTransient",
  );
  const allScenarios = assertOptionalBoolean(
    cfg.allScenarios,
    "uncertainty.allScenarios",
  );

  let overrides: Record<string, number> | undefined;
  if (cfg.overrides !== undefined) {
    if (
      !cfg.overrides ||
      typeof cfg.overrides !== "object" ||
      Array.isArray(cfg.overrides)
    ) {
      throw Error("uncertainty.overrides must be a plain object.");
    }
    overrides = {};
    for (const [k, v] of Object.entries(cfg.overrides)) {
      overrides[assertNonEmptyString(k, "uncertainty.overrides key")] =
        assertFiniteNumber(v, `uncertainty.overrides["${k}"]`);
    }
  }

  return propagateUncertainty(page, specs, {
    ...(outputIds !== undefined ? { outputIds } : {}),
    ...(targetYieldPct !== undefined ? { targetYieldPct } : {}),
    ...(targetCpk !== undefined ? { targetCpk } : {}),
    ...(includeGeometry !== undefined ? { includeGeometry } : {}),
    ...(includeTransient !== undefined ? { includeTransient } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
    ...(overrides !== undefined ? { overrides } : {}),
  });
}

function runRbdoStudy(page: Page, cfg: RbdoRequest): RbdoResult {
  assertPlainObject(cfg, "rbdo", [
    "uncertainties",
    "designInputs",
    "bounds",
    "boundsScale",
    "objectiveId",
    "objectiveMode",
    "objectiveWeight",
    "targetYieldPct",
    "targetCpk",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
    "maxIterations",
    "mcSamples",
    "mcSeed",
  ]);
  if (
    !Array.isArray(cfg.uncertainties) ||
    cfg.uncertainties.length < 1 ||
    cfg.uncertainties.length > 64
  ) {
    throw Error(
      "rbdo.uncertainties must be an array of 1 to 64 InputUncertaintySpec entries.",
    );
  }
  const uncertainties = cfg.uncertainties.map((item, i) =>
    validateUncertaintySpec(item, `rbdo.uncertainties[${i}]`),
  );

  let designInputs: string[] | undefined;
  if (cfg.designInputs !== undefined) {
    if (!Array.isArray(cfg.designInputs) || cfg.designInputs.length > 32) {
      throw Error("rbdo.designInputs must be an array of up to 32 references.");
    }
    designInputs = cfg.designInputs.map((ref, i) =>
      assertNonEmptyString(ref, `rbdo.designInputs[${i}]`),
    );
  }

  let bounds: Record<string, [number, number]> | undefined;
  if (cfg.bounds !== undefined) {
    if (
      !cfg.bounds ||
      typeof cfg.bounds !== "object" ||
      Array.isArray(cfg.bounds)
    ) {
      throw Error("rbdo.bounds must be a map of symbol -> [low, high].");
    }
    bounds = {};
    for (const [rawRef, tuple] of Object.entries(cfg.bounds)) {
      const ref = assertNonEmptyString(rawRef, "rbdo.bounds key");
      if (!Array.isArray(tuple) || tuple.length !== 2) {
        throw Error(
          `rbdo.bounds["${rawRef}"] must be a [low, high] 2-element array.`,
        );
      }
      const lo = assertFiniteNumber(tuple[0], `rbdo.bounds["${rawRef}"][0]`);
      const hi = assertFiniteNumber(tuple[1], `rbdo.bounds["${rawRef}"][1]`);
      if (lo >= hi) {
        throw Error(
          `rbdo.bounds["${rawRef}"] requires low < high (got [${lo}, ${hi}]).`,
        );
      }
      bounds[ref] = [lo, hi];
    }
  }

  const objectiveId =
    cfg.objectiveId !== undefined
      ? assertNonEmptyString(cfg.objectiveId, "rbdo.objectiveId")
      : undefined;
  if (
    cfg.objectiveMode !== undefined &&
    cfg.objectiveMode !== "min" &&
    cfg.objectiveMode !== "max"
  ) {
    throw Error("rbdo.objectiveMode must be 'min' or 'max'.");
  }
  const includeGeometry = assertOptionalBoolean(
    cfg.includeGeometry,
    "rbdo.includeGeometry",
  );
  const includeTransient = assertOptionalBoolean(
    cfg.includeTransient,
    "rbdo.includeTransient",
  );
  const allScenarios = assertOptionalBoolean(
    cfg.allScenarios,
    "rbdo.allScenarios",
  );
  if (cfg.mcSeed !== undefined) {
    assertIntInRange(cfg.mcSeed, 0, 2147483647, "rbdo.mcSeed");
  }

  return solveReliableDesign(page, {
    uncertainties,
    ...(designInputs !== undefined ? { designInputs } : {}),
    ...(bounds !== undefined ? { bounds } : {}),
    ...(cfg.boundsScale !== undefined ? { boundsScale: cfg.boundsScale } : {}),
    ...(objectiveId !== undefined ? { objectiveId } : {}),
    ...(cfg.objectiveMode !== undefined
      ? { objectiveMode: cfg.objectiveMode }
      : {}),
    ...(cfg.objectiveWeight !== undefined
      ? { objectiveWeight: cfg.objectiveWeight }
      : {}),
    ...(cfg.targetYieldPct !== undefined
      ? { targetYieldPct: cfg.targetYieldPct }
      : {}),
    ...(cfg.targetCpk !== undefined ? { targetCpk: cfg.targetCpk } : {}),
    ...(includeGeometry !== undefined ? { includeGeometry } : {}),
    ...(includeTransient !== undefined ? { includeTransient } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
    ...(cfg.maxIterations !== undefined
      ? { maxIterations: cfg.maxIterations }
      : {}),
    ...(cfg.mcSamples !== undefined ? { mcSamples: cfg.mcSamples } : {}),
    ...(cfg.mcSeed !== undefined ? { mcSeed: cfg.mcSeed } : {}),
  });
}

function runRadarStudy(
  page: Page,
  cfg: BreakthroughRadarRequest,
): BreakthroughRadarResult {
  assertPlainObject(cfg, "radar", [
    "objective",
    "objectiveMode",
    "designInputs",
    "technologyParameters",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
    "boundsScale",
    "perturbationFraction",
  ]);
  const objective = assertNonEmptyString(cfg.objective, "radar.objective");
  if (cfg.objectiveMode !== "min" && cfg.objectiveMode !== "max") {
    throw Error("radar.objectiveMode must be 'min' or 'max'.");
  }
  let designInputs: string[] | undefined;
  if (cfg.designInputs !== undefined) {
    if (!Array.isArray(cfg.designInputs) || cfg.designInputs.length > 32) {
      throw Error("radar.designInputs must be an array of up to 32 refs.");
    }
    designInputs = cfg.designInputs.map((ref, i) =>
      assertNonEmptyString(ref, `radar.designInputs[${i}]`),
    );
  }
  let technologyParameters: string[] | undefined;
  if (cfg.technologyParameters !== undefined) {
    if (
      !Array.isArray(cfg.technologyParameters) ||
      cfg.technologyParameters.length > 32
    ) {
      throw Error(
        "radar.technologyParameters must be an array of up to 32 refs.",
      );
    }
    technologyParameters = cfg.technologyParameters.map((ref, i) =>
      assertNonEmptyString(ref, `radar.technologyParameters[${i}]`),
    );
  }
  const includeGeometry = assertOptionalBoolean(
    cfg.includeGeometry,
    "radar.includeGeometry",
  );
  const includeTransient = assertOptionalBoolean(
    cfg.includeTransient,
    "radar.includeTransient",
  );
  const allScenarios = assertOptionalBoolean(
    cfg.allScenarios,
    "radar.allScenarios",
  );

  return analyzeBreakthroughRadar(page, {
    objective,
    objectiveMode: cfg.objectiveMode,
    ...(designInputs !== undefined ? { designInputs } : {}),
    ...(technologyParameters !== undefined ? { technologyParameters } : {}),
    ...(includeGeometry !== undefined ? { includeGeometry } : {}),
    ...(includeTransient !== undefined ? { includeTransient } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
    ...(cfg.boundsScale !== undefined ? { boundsScale: cfg.boundsScale } : {}),
    ...(cfg.perturbationFraction !== undefined
      ? { perturbationFraction: cfg.perturbationFraction }
      : {}),
  });
}

function runTopologiesStudy(
  page: Page,
  cfg: TopologySynthesisRequest,
): TopologySynthesisResult {
  assertPlainObject(cfg, "topologies", [
    "slots",
    "rules",
    "objective",
    "objectiveMode",
    "secondary",
    "secondaryMode",
    "designInputs",
    "optimizeContinuous",
    "maxTopologies",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
    "boundsScale",
    "crossoverSweep",
  ]);
  if (
    !Array.isArray(cfg.slots) ||
    cfg.slots.length < 1 ||
    cfg.slots.length > 16
  ) {
    throw Error("topologies.slots must contain between 1 and 16 slots.");
  }
  const slots = cfg.slots.map((slot, si) => {
    assertPlainObject(slot, `topologies.slots[${si}]`, [
      "id",
      "name",
      "options",
    ]);
    const id = assertNonEmptyString(slot.id, `topologies.slots[${si}].id`);
    const name = assertNonEmptyString(
      slot.name,
      `topologies.slots[${si}].name`,
    );
    if (!Array.isArray(slot.options) || slot.options.length < 1) {
      throw Error(
        `topologies.slots[${si}].options must contain at least one option.`,
      );
    }
    const options = slot.options.map((opt, oi) => {
      assertPlainObject(opt, `topologies.slots[${si}].options[${oi}]`, [
        "id",
        "label",
        "modelId",
        "variantId",
        "overrides",
      ]);
      const optId = assertNonEmptyString(
        opt.id,
        `topologies.slots[${si}].options[${oi}].id`,
      );
      const label = assertNonEmptyString(
        opt.label,
        `topologies.slots[${si}].options[${oi}].label`,
      );
      let overrides: Record<string, number> | undefined;
      if (opt.overrides !== undefined) {
        if (
          !opt.overrides ||
          typeof opt.overrides !== "object" ||
          Array.isArray(opt.overrides)
        ) {
          throw Error(
            `topologies.slots[${si}].options[${oi}].overrides must be a plain object.`,
          );
        }
        overrides = {};
        for (const [k, v] of Object.entries(opt.overrides)) {
          overrides[k] = assertFiniteNumber(
            v,
            `topologies.slots[${si}].options[${oi}].overrides["${k}"]`,
          );
        }
      }
      return {
        id: optId,
        label,
        ...(opt.modelId !== undefined
          ? {
              modelId: assertNonEmptyString(
                opt.modelId,
                `topologies.slots[${si}].options[${oi}].modelId`,
              ),
            }
          : {}),
        ...(opt.variantId !== undefined
          ? {
              variantId: assertNonEmptyString(
                opt.variantId,
                `topologies.slots[${si}].options[${oi}].variantId`,
              ),
            }
          : {}),
        ...(overrides !== undefined ? { overrides } : {}),
      };
    });
    return { id, name, options };
  });

  if (cfg.rules !== undefined) {
    if (!Array.isArray(cfg.rules)) {
      throw Error("topologies.rules must be an array.");
    }
    for (let i = 0; i < cfg.rules.length; i++) {
      const rule = cfg.rules[i];
      assertPlainObject(rule, `topologies.rules[${i}]`, [
        "kind",
        "ifSlot",
        "ifOption",
        "targetSlot",
        "targetOption",
      ]);
      if (rule.kind !== "requires" && rule.kind !== "excludes") {
        throw Error(
          `topologies.rules[${i}].kind must be 'requires' or 'excludes'.`,
        );
      }
      assertNonEmptyString(rule.ifSlot, `topologies.rules[${i}].ifSlot`);
      assertNonEmptyString(rule.ifOption, `topologies.rules[${i}].ifOption`);
      assertNonEmptyString(
        rule.targetSlot,
        `topologies.rules[${i}].targetSlot`,
      );
      assertNonEmptyString(
        rule.targetOption,
        `topologies.rules[${i}].targetOption`,
      );
    }
  }

  if (cfg.crossoverSweep !== undefined) {
    assertPlainObject(cfg.crossoverSweep, "topologies.crossoverSweep", [
      "parameter",
      "low",
      "high",
      "steps",
    ]);
    assertNonEmptyString(
      cfg.crossoverSweep.parameter,
      "topologies.crossoverSweep.parameter",
    );
    const lo = assertFiniteNumber(
      cfg.crossoverSweep.low,
      "topologies.crossoverSweep.low",
    );
    const hi = assertFiniteNumber(
      cfg.crossoverSweep.high,
      "topologies.crossoverSweep.high",
    );
    if (lo >= hi) {
      throw Error("topologies.crossoverSweep requires low < high.");
    }
    if (cfg.crossoverSweep.steps !== undefined) {
      assertIntInRange(
        cfg.crossoverSweep.steps,
        2,
        200,
        "topologies.crossoverSweep.steps",
      );
    }
  }

  const optimizeContinuous = assertOptionalBoolean(
    cfg.optimizeContinuous,
    "topologies.optimizeContinuous",
  );
  const includeGeometry = assertOptionalBoolean(
    cfg.includeGeometry,
    "topologies.includeGeometry",
  );
  const includeTransient = assertOptionalBoolean(
    cfg.includeTransient,
    "topologies.includeTransient",
  );
  const allScenarios = assertOptionalBoolean(
    cfg.allScenarios,
    "topologies.allScenarios",
  );

  return synthesizeTopologies(page, {
    slots,
    ...(cfg.rules !== undefined ? { rules: cfg.rules } : {}),
    objective: assertNonEmptyString(cfg.objective, "topologies.objective"),
    objectiveMode: cfg.objectiveMode,
    ...(cfg.secondary !== undefined
      ? {
          secondary: assertNonEmptyString(
            cfg.secondary,
            "topologies.secondary",
          ),
        }
      : {}),
    ...(cfg.secondaryMode !== undefined
      ? { secondaryMode: cfg.secondaryMode }
      : {}),
    ...(cfg.designInputs !== undefined
      ? { designInputs: cfg.designInputs }
      : {}),
    ...(optimizeContinuous !== undefined ? { optimizeContinuous } : {}),
    ...(cfg.maxTopologies !== undefined
      ? { maxTopologies: cfg.maxTopologies }
      : {}),
    ...(includeGeometry !== undefined ? { includeGeometry } : {}),
    ...(includeTransient !== undefined ? { includeTransient } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
    ...(cfg.boundsScale !== undefined ? { boundsScale: cfg.boundsScale } : {}),
    ...(cfg.crossoverSweep !== undefined
      ? { crossoverSweep: cfg.crossoverSweep }
      : {}),
  });
}

function runAssimilateStudy(
  page: Page,
  cfg: BayesianAssimilationRequest,
): BayesianAssimilationResult {
  assertPlainObject(cfg, "assimilate", [
    "outputId",
    "parameters",
    "observations",
    "dataset",
    "measurementSigma",
    "maxIterations",
    "tolerance",
    "discrepancyInputIds",
  ]);
  const outputId = assertNonEmptyString(cfg.outputId, "assimilate.outputId");
  if (
    !Array.isArray(cfg.parameters) ||
    cfg.parameters.length < 1 ||
    cfg.parameters.length > 32
  ) {
    throw Error(
      "assimilate.parameters must contain between 1 and 32 parameter priors.",
    );
  }
  const parameters = cfg.parameters.map((param, i) => {
    assertPlainObject(param, `assimilate.parameters[${i}]`, [
      "id",
      "priorMean",
      "priorSigma",
      "low",
      "high",
    ]);
    return {
      id: assertNonEmptyString(param.id, `assimilate.parameters[${i}].id`),
      ...(param.priorMean !== undefined
        ? {
            priorMean: assertFiniteNumber(
              param.priorMean,
              `assimilate.parameters[${i}].priorMean`,
            ),
          }
        : {}),
      priorSigma: assertFiniteNumber(
        param.priorSigma,
        `assimilate.parameters[${i}].priorSigma`,
      ),
      ...(param.low !== undefined
        ? {
            low: assertFiniteNumber(
              param.low,
              `assimilate.parameters[${i}].low`,
            ),
          }
        : {}),
      ...(param.high !== undefined
        ? {
            high: assertFiniteNumber(
              param.high,
              `assimilate.parameters[${i}].high`,
            ),
          }
        : {}),
    };
  });

  if (cfg.observations !== undefined) {
    if (!Array.isArray(cfg.observations)) {
      throw Error("assimilate.observations must be an array.");
    }
    for (let i = 0; i < cfg.observations.length; i++) {
      const obs = cfg.observations[i];
      assertPlainObject(obs, `assimilate.observations[${i}]`, [
        "inputs",
        "observed",
        "measurementSigma",
      ]);
      if (
        !obs.inputs ||
        typeof obs.inputs !== "object" ||
        Array.isArray(obs.inputs)
      ) {
        throw Error(
          `assimilate.observations[${i}].inputs must be a plain object.`,
        );
      }
      for (const [k, v] of Object.entries(obs.inputs)) {
        assertFiniteNumber(v, `assimilate.observations[${i}].inputs["${k}"]`);
      }
      assertFiniteNumber(
        obs.observed,
        `assimilate.observations[${i}].observed`,
      );
      if (obs.measurementSigma !== undefined) {
        assertFiniteNumber(
          obs.measurementSigma,
          `assimilate.observations[${i}].measurementSigma`,
        );
      }
    }
  }

  let dataset = cfg.dataset;
  if (cfg.dataset !== undefined) {
    assertPlainObject(cfg.dataset, "assimilate.dataset", [
      "datasetId",
      "inputColumns",
      "outputColumn",
      "measurementSigma",
      "sigmaColumn",
      "inputUnits",
      "outputUnit",
    ]);
    const datasetId = resolveDatasetRef(
      page,
      cfg.dataset.datasetId,
      "assimilate.dataset.datasetId",
    );
    dataset = { ...cfg.dataset, datasetId };
  }

  let discrepancyInputIds: string[] | undefined;
  if (cfg.discrepancyInputIds !== undefined) {
    if (
      !Array.isArray(cfg.discrepancyInputIds) ||
      cfg.discrepancyInputIds.length > 32
    ) {
      throw Error(
        "assimilate.discrepancyInputIds must be an array of up to 32 refs.",
      );
    }
    discrepancyInputIds = cfg.discrepancyInputIds.map((ref, i) =>
      assertNonEmptyString(ref, `assimilate.discrepancyInputIds[${i}]`),
    );
  }

  return assimilateBenchTelemetry(page, {
    outputId,
    parameters,
    ...(cfg.observations !== undefined
      ? { observations: cfg.observations }
      : {}),
    ...(dataset !== undefined ? { dataset } : {}),
    ...(cfg.measurementSigma !== undefined
      ? { measurementSigma: cfg.measurementSigma }
      : {}),
    ...(cfg.maxIterations !== undefined
      ? { maxIterations: cfg.maxIterations }
      : {}),
    ...(cfg.tolerance !== undefined ? { tolerance: cfg.tolerance } : {}),
    ...(discrepancyInputIds !== undefined ? { discrepancyInputIds } : {}),
  });
}

function runConservationStudy(
  cfg: ConservationNetworkSpec,
): ConservationNetworkSolution {
  assertPlainObject(cfg, "conservation", [
    "id",
    "name",
    "components",
    "connections",
    "autoSpatialCoupling",
  ]);
  if (
    !Array.isArray(cfg.components) ||
    cfg.components.length < 1 ||
    cfg.components.length > 256
  ) {
    throw Error(
      "conservation.components must contain between 1 and 256 components.",
    );
  }
  const kindKeys: Record<string, readonly string[]> = {
    "effort-source": ["id", "label", "kind", "ports", "body", "value"],
    "flow-source": ["id", "label", "kind", "ports", "body", "value"],
    resistor: ["id", "label", "kind", "ports", "body", "resistance"],
    transformer: ["id", "label", "kind", "ports", "body", "ratio"],
    ground: ["id", "label", "kind", "ports", "body", "referenceValue"],
  };
  for (let i = 0; i < cfg.components.length; i++) {
    const comp = cfg.components[i];
    if (!comp || typeof comp !== "object" || Array.isArray(comp)) {
      throw Error(`conservation.components[${i}] must be a plain object.`);
    }
    const allowed = kindKeys[comp.kind];
    if (!allowed) {
      throw Error(
        `Unsupported component kind "${String((comp as { kind?: unknown }).kind)}" in conservation.components[${i}].`,
      );
    }
    assertPlainObject(comp, `conservation.components[${i}]`, allowed);
    if (!Array.isArray(comp.ports) || comp.ports.length < 1) {
      throw Error(
        `conservation.components[${i}].ports must contain at least one port.`,
      );
    }
    for (let j = 0; j < comp.ports.length; j++) {
      assertPlainObject(
        comp.ports[j],
        `conservation.components[${i}].ports[${j}]`,
        ["id", "domain", "label"],
      );
    }
    if (comp.body !== undefined) {
      assertPlainObject(comp.body, `conservation.components[${i}].body`, [
        "x",
        "y",
        "z",
        "width",
        "height",
        "depth",
        "densityKgM3",
        "specificHeatJKgK",
        "thermalConductivityWMK",
      ]);
    }
  }
  if (!Array.isArray(cfg.connections)) {
    throw Error("conservation.connections must be an array.");
  }
  for (let i = 0; i < cfg.connections.length; i++) {
    assertPlainObject(cfg.connections[i], `conservation.connections[${i}]`, [
      "from",
      "to",
    ]);
  }
  if (cfg.autoSpatialCoupling !== undefined) {
    assertPlainObject(
      cfg.autoSpatialCoupling,
      "conservation.autoSpatialCoupling",
      [
        "enabled",
        "maxCouplingDistanceM",
        "airConductivityWMK",
        "minClearanceM",
      ],
    );
  }
  return compileAndSolveConservationNetwork(cfg);
}

/** Run one or more composable multi-domain engineering studies on a Manifold `Page`.
 * Accepts semantic symbol references (`@symbol`, `subsystem.symbol`, bare symbol
 * names, or raw region IDs) for every ID field. Defaults to `{ gates: true }` when
 * no study operations are specified. */
export function runUnifiedStudy(
  page: Page,
  request: UnifiedStudyRequest = {},
): UnifiedStudyResult {
  assertPlainObject(request, "UnifiedStudyRequest", [
    "gates",
    "levers",
    "solve",
    "closures",
    "pareto",
    "yield",
    "bom",
    "variants",
    "bode",
    "acausal",
    "uncertainty",
    "rbdo",
    "radar",
    "topologies",
    "assimilate",
    "conservation",
  ]);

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
    request.conservation !== undefined;

  const effectiveGates = anySpecified ? request.gates : true;
  const operations: UnifiedStudyOperation[] = [];
  const result: UnifiedStudyResult = { operations };

  if (effectiveGates !== undefined && effectiveGates !== false) {
    operations.push("gates");
    result.gates = runGatesStudy(page, effectiveGates);
  }
  if (request.levers !== undefined) {
    operations.push("levers");
    result.levers = runLeversStudy(page, request.levers);
  }
  if (request.solve !== undefined && request.solve !== false) {
    operations.push("solve");
    result.solve = runSolveStudy(page, request.solve);
  }
  if (request.closures !== undefined && request.closures !== false) {
    operations.push("closures");
    result.closures = runClosuresStudy(page, request.closures);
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
    result.bom = runBomStudy(page, request.bom);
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
    result.acausal = runAcausalStudy(page, request.acausal);
  }
  if (request.uncertainty !== undefined) {
    operations.push("uncertainty");
    result.uncertainty = runUncertaintyStudy(page, request.uncertainty);
  }
  if (request.rbdo !== undefined) {
    operations.push("rbdo");
    result.rbdo = runRbdoStudy(page, request.rbdo);
  }
  if (request.radar !== undefined) {
    operations.push("radar");
    result.radar = runRadarStudy(page, request.radar);
  }
  if (request.topologies !== undefined) {
    operations.push("topologies");
    result.topologies = runTopologiesStudy(page, request.topologies);
  }
  if (request.assimilate !== undefined) {
    operations.push("assimilate");
    result.assimilate = runAssimilateStudy(page, request.assimilate);
  }
  if (request.conservation !== undefined) {
    operations.push("conservation");
    result.conservation = runConservationStudy(request.conservation);
  }

  return result;
}
