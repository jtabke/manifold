/** Shadow-Price Breakthrough Radar & Automated Multi-Topology Architecture Synthesizer.
 *
 * 1. `analyzeBreakthroughRadar`:
 *    Solves the constrained NLP via `solveJointSystem`, computes exact KKT Lagrange
 *    multipliers / shadow prices (λ_i = ∂J* / ∂b_i) on every constraint across
 *    worksheet, 2D blueprint, and transient ODE domains via scaled least-squares KKT
 *    stationarity (`solveDampedLinearSystem`), and computes technology-lever shadow
 *    prices (∂J* / ∂p_k) via Envelope Theorem + finite-perturbation re-optimization.
 *
 * 2. `synthesizeTopologies`:
 *    Enumerates grammar-defined multi-slot subsystem combinations obeying `requires`
 *    and `excludes` compatibility rules, optimizes continuous sizing inside each valid
 *    topology, extracts the Global Multi-Topology Pareto Frontier (`paretoIndices2D`),
 *    and computes refined regime crossover intervals across any operating assumption.
 */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { solveJointSystem } from "./jointSolver.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  displayQuantityMeta,
  formatCompactNumber,
  paretoIndices2D,
  solveDampedLinearSystem,
} from "./solverMath.ts";
import { resolveSymbolReferenceStrict } from "./systemDslSymbols.ts";
import {
  createUnifiedEvaluator,
  type UnifiedEvalSummary,
  type UnifiedGate,
} from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

// ============================================================================
// PUBLIC TYPES — SHADOW-PRICE BREAKTHROUGH RADAR
// ============================================================================

export type BreakthroughRadarRequest = {
  objective: string;
  objectiveMode: "min" | "max";
  designInputs?: string[];
  technologyParameters?: string[];
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  boundsScale?: number;
  perturbationFraction?: number;
};

export type ConstraintShadowPrice = {
  gateId: string;
  label: string;
  domain: string;
  active: boolean;
  margin: number;
  unit: string;
  shadowPrice: number;
  normalizedTaxPct: number;
  improvementFor10PctRelaxation: number;
  summary: string;
};

export type TechnologyLeverShadowPrice = {
  parameterId: string;
  name: string;
  unit: string;
  currentValue: number;
  sensitivity: number;
  elasticity: number;
  improvementFor10PctBreakthrough: number;
  summary: string;
};

export type BreakthroughRadarResult = {
  baselineObjective: number;
  optimalObjective: number;
  objectiveName: string;
  objectiveUnit: string;
  objectiveMode: "min" | "max";
  feasible: boolean;
  optimalInputs: Record<string, number>;
  constraintShadowPrices: ConstraintShadowPrice[];
  technologyLevers: TechnologyLeverShadowPrice[];
  topBottleneck: string;
};

// ============================================================================
// PUBLIC TYPES — MULTI-TOPOLOGY ARCHITECTURE SYNTHESIZER
// ============================================================================

export type TopologySlotOption = {
  id: string;
  label: string;
  modelId?: string;
  variantId?: string;
  overrides?: Record<string, number>;
};

export type TopologySlot = {
  id: string;
  name: string;
  options: TopologySlotOption[];
};

export type TopologyRule = {
  kind: "requires" | "excludes";
  ifSlot: string;
  ifOption: string;
  targetSlot: string;
  targetOption: string;
};

export type TopologyCrossoverSweep = {
  parameter: string;
  low: number;
  high: number;
  steps?: number;
};

export type TopologySynthesisRequest = {
  slots: TopologySlot[];
  rules?: TopologyRule[];
  objective: string;
  objectiveMode: "min" | "max";
  secondary?: string;
  secondaryMode?: "min" | "max";
  designInputs?: string[];
  optimizeContinuous?: boolean;
  maxTopologies?: number;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  boundsScale?: number;
  crossoverSweep?: TopologyCrossoverSweep;
};

export type TopologyCandidate = {
  id: string;
  label: string;
  choices: Record<string, string>;
  choiceLabels: Record<string, string>;
  feasible: boolean;
  passedGates: number;
  totalGates: number;
  worstMargin: number;
  objectiveValue: number;
  secondaryValue?: number;
  optimized: boolean;
  optimalInputs: Record<string, number>;
  paretoOptimal: boolean;
  error?: string;
};

export type TopologyRegimeInterval = {
  topologyId: string;
  topologyLabel: string;
  from: number;
  to: number;
  summary: string;
};

export type TopologyCrossoverPoint = {
  parameterValue: number;
  fromTopologyId: string;
  fromTopologyLabel: string;
  toTopologyId: string;
  toTopologyLabel: string;
  objectiveAtCrossover: number;
  summary: string;
};

export type TopologyCrossoverResult = {
  parameterId: string;
  parameterName: string;
  parameterUnit: string;
  low: number;
  high: number;
  steps: number;
  samples: {
    parameterValue: number;
    winnerId: string | null;
    winnerLabel: string | null;
    values: Record<string, { objective: number; feasible: boolean }>;
  }[];
  crossovers: TopologyCrossoverPoint[];
  regimes: TopologyRegimeInterval[];
  summary: string;
};

export type TopologySynthesisResult = {
  objectiveId: string;
  objectiveName: string;
  objectiveUnit: string;
  objectiveMode: "min" | "max";
  secondaryId?: string;
  secondaryName?: string;
  secondaryUnit?: string;
  secondaryMode?: "min" | "max";
  totalCombinations: number;
  prunedByRules: number;
  truncated: boolean;
  evaluatedCount: number;
  feasibleCount: number;
  candidates: TopologyCandidate[];
  paretoFrontier: TopologyCandidate[];
  bestFeasible: TopologyCandidate | null;
  crossover?: TopologyCrossoverResult;
  summary: string;
};

// ============================================================================
// INTERNAL HELPERS
// ============================================================================

function formatUnitSuffix(unit: string): string {
  return unit && unit !== "1" ? ` ${unit}` : "";
}

function gateReferenceScale(gate: UnifiedGate): number {
  const lim = Math.abs(gate.limit);
  if (Number.isFinite(lim) && lim > 1e-6) return lim;
  const val = Math.abs(gate.value);
  if (Number.isFinite(val) && val > 1e-6) return val;
  return 1;
}

function compileScalarEvaluator(
  page: Page,
  projection: Projection,
  targetId: string,
  sweptSet: ReadonlySet<string>,
): (overrides?: Readonly<Record<string, number>>) => number {
  const closures = compileSizingClosures(page, projection, sweptSet);
  const kernel = compileDagKernel(page, [targetId], [], sweptSet, projection);
  const fallback = kernel
    ? null
    : worksheetProjection.studySolver(page, [
        targetId,
        ...sweptSet,
        ...closures.map((c) => c.loop.targetId),
      ]);
  const stmt = projection.statements.get(targetId);

  return (overrides?: Readonly<Record<string, number>>): number => {
    const map = overrides ? { ...overrides } : {};
    if (kernel) {
      const res = kernel.evaluate(map);
      if (res.diverged) return NaN;
      const v = kernel.valueOf(targetId);
      return v !== undefined && Number.isFinite(v) ? v : NaN;
    }
    const qOverrides: Record<string, Quantity> = {};
    for (const [id, val] of Object.entries(map)) {
      const st = projection.statements.get(id);
      const q = responseQuantity(projection, id);
      if (st && q && Number.isFinite(val)) {
        qOverrides[st.name] = { ...q, value: val };
      }
    }
    const solved = closures.length
      ? convergeSizingClosures(closures, qOverrides, fallback!).result
      : fallback!(qOverrides);
    const qVal = stmt ? solved.values.get(stmt.name) : undefined;
    return qVal && Number.isFinite(qVal.value) ? qVal.value : NaN;
  };
}

/** Build an ephemeral Page copy with updated region texts and optional active variants. */
function applyPageTextChanges(
  page: Page,
  textChanges: Readonly<Record<string, string>>,
  activeVariants?: Readonly<Record<string, string>>,
  forceAllContexts = false,
): Page {
  const changedIds = Object.keys(textChanges);
  const hasVariants =
    activeVariants !== undefined && Object.keys(activeVariants).length > 0;
  if (!changedIds.length && !hasVariants) return page;

  const regions = page.regions.map((r) =>
    Object.hasOwn(textChanges, r.id) ? { ...r, text: textChanges[r.id] } : r,
  );

  const contexts = page.contexts.map((c) => {
    let baseChanged = false;
    let ovChanged = false;
    const nextBase = { ...c.base };
    const nextOv = { ...c.overrides };
    for (const id of changedIds) {
      if (Object.hasOwn(nextBase, id)) {
        delete nextBase[id];
        baseChanged = true;
      }
      if (
        (forceAllContexts || c.id === page.active || c.id === "original") &&
        Object.hasOwn(nextOv, id)
      ) {
        delete nextOv[id];
        ovChanged = true;
      }
    }
    if (!baseChanged && !ovChanged) return c;
    return {
      ...c,
      base: nextBase,
      overrides: nextOv,
    };
  });

  const models =
    hasVariants && page.models
      ? page.models.map((m) =>
          Object.hasOwn(activeVariants!, m.id)
            ? { ...m, activeVariant: activeVariants![m.id] }
            : m,
        )
      : page.models;

  return {
    ...page,
    regions,
    contexts,
    ...(models !== undefined ? { models } : {}),
  };
}

/** Build an ephemeral Page copy with numeric values written in each region's authored unit. */
function applyNumericOverridesToPage(
  page: Page,
  overrides: Readonly<Record<string, number>>,
  forceAllContexts = false,
): Page {
  const entries = Object.entries(overrides);
  if (!entries.length) return page;
  const p = project(page);
  const textChanges: Record<string, string> = {};
  for (const [id, value] of entries) {
    if (!Number.isFinite(value)) continue;
    const st = p.statements.get(id);
    const q = responseQuantity(p, id);
    if (!st || !q) continue;
    const u = worksheetInputUnit(st, q);
    const shown = u.fromBase(value);
    if (!Number.isFinite(shown)) continue;
    const literal = Number(shown.toPrecision(12));
    const suffix = u.suffix && u.suffix !== "1" ? u.suffix : "";
    textChanges[id] = `${st.name} := ${literal}${suffix ? ` ${suffix}` : ""}`;
  }
  return applyPageTextChanges(page, textChanges, undefined, forceAllContexts);
}

/** Discover editable design inputs upstream of objective, constraints, and live panels. */
function discoverDesignInputIds(
  page: Page,
  p: Projection,
  objectiveId: string,
  liveReferencedIds: ReadonlySet<string>,
  allScenarios: boolean,
  excludedIds: ReadonlySet<string>,
): string[] {
  const cornerOverrides = new Set<string>();
  if (allScenarios && page.contexts.length > 1) {
    for (const ctx of page.contexts) {
      if (ctx.id === "original") continue;
      for (const k of Object.keys(ctx.overrides)) {
        cornerOverrides.add(k);
      }
    }
  }

  const candidateSet = new Set<string>();
  candidateSet.add(objectiveId);
  for (const a of ancestors(p, objectiveId)) candidateSet.add(a);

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
  for (const refId of liveReferencedIds) {
    candidateSet.add(refId);
    for (const a of ancestors(p, refId)) candidateSet.add(a);
  }

  const allEditable = [...candidateSet].filter(
    (id) => !excludedIds.has(id) && canVaryInput(page, p, id),
  );
  const designEditable = allEditable.filter((id) => !cornerOverrides.has(id));
  return (designEditable.length > 0 ? designEditable : allEditable).slice(
    0,
    32,
  );
}

/** Discover un-varied upstream physical constants / assumptions not in `designInputSet`. */
function discoverTechnologyParameterIds(
  page: Page,
  p: Projection,
  objectiveId: string,
  liveReferencedIds: ReadonlySet<string>,
  designInputSet: ReadonlySet<string>,
): string[] {
  const candidateSet = new Set<string>();
  for (const a of ancestors(p, objectiveId)) candidateSet.add(a);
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
  for (const refId of liveReferencedIds) {
    candidateSet.add(refId);
    for (const a of ancestors(p, refId)) candidateSet.add(a);
  }

  const result: string[] = [];
  for (const id of candidateSet) {
    if (designInputSet.has(id)) continue;
    if (p.kinds[id] !== "quantity" || p.errors.has(id)) continue;
    const st = p.statements.get(id);
    if (!st || p.sources[st.name]?.length !== 1) continue;
    const q = responseQuantity(p, id);
    if (!q || !Number.isFinite(q.value)) continue;
    result.push(id);
    if (result.length >= 16) break;
  }
  return result;
}

type KktColumn = {
  kind: "gate" | "bound";
  gateId?: string;
  grad: number[];
};

/** Solve KKT stationarity `sum_k lambda_k * col_k = gradF` with non-negativity
 * constraints `lambda_k >= 0` via scaled `solveDampedLinearSystem` + active-set pruning. */
function solveNonNegativeKktMultipliers(
  gradF: readonly number[],
  columns: readonly KktColumn[],
): Map<string, number> {
  const result = new Map<string, number>();
  const n = gradF.length;
  if (n === 0 || columns.length === 0) return result;

  let bNormSq = 0;
  for (let j = 0; j < n; j++) bNormSq += gradF[j] * gradF[j];
  const bNorm = Math.sqrt(bNormSq);
  if (!Number.isFinite(bNorm) || bNorm < 1e-14) return result;

  const bHat = gradF.map((v) => v / bNorm);

  // Filter out near-zero gradient columns and normalize remaining columns
  const activeCols: { col: KktColumn; norm: number; unit: number[] }[] = [];
  for (const col of columns) {
    let normSq = 0;
    for (let j = 0; j < n; j++) normSq += col.grad[j] * col.grad[j];
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm) || norm < 1e-14) continue;
    activeCols.push({
      col,
      norm,
      unit: col.grad.map((v) => v / norm),
    });
  }
  if (!activeCols.length) return result;

  const kept = activeCols.map((_, idx) => idx);
  let lastSol: number[] | null = null;

  for (let pass = 0; pass <= activeCols.length; pass++) {
    const m = kept.length;
    if (m === 0) {
      lastSol = [];
      break;
    }
    // Build design matrix A (n x m) where column k is activeCols[kept[k]].unit
    const A: number[][] = Array.from({ length: n }, (_, row) =>
      kept.map((idx) => activeCols[idx].unit[row]),
    );
    const sol = solveDampedLinearSystem(A, bHat, 1e-10);
    if (!sol) {
      lastSol = null;
      break;
    }
    // Check dual feasibility: all lambda_k >= 0
    let minIdx = -1;
    let minVal = -1e-7;
    for (let k = 0; k < m; k++) {
      if (sol[k] < minVal) {
        minVal = sol[k];
        minIdx = k;
      }
    }
    if (minIdx === -1) {
      lastSol = sol;
      break;
    }
    // Prune the most negative multiplier (not binding in improving direction)
    kept.splice(minIdx, 1);
  }

  if (lastSol) {
    for (let k = 0; k < kept.length; k++) {
      const entry = activeCols[kept[k]];
      if (entry.col.kind !== "gate" || !entry.col.gateId) continue;
      const raw = (lastSol[k] * bNorm) / entry.norm;
      if (Number.isFinite(raw) && raw > 0) {
        result.set(entry.col.gateId, raw);
      }
    }
  }
  return result;
}

// ============================================================================
// 1. SHADOW-PRICE BREAKTHROUGH RADAR
// ============================================================================

export function analyzeBreakthroughRadar(
  page: Page,
  req: BreakthroughRadarRequest,
): BreakthroughRadarResult {
  if (!req || typeof req !== "object" || Array.isArray(req)) {
    throw Error("Provide a BreakthroughRadarRequest object.");
  }
  if (typeof req.objective !== "string" || !req.objective.trim()) {
    throw Error("Breakthrough radar requires an objective symbol reference.");
  }
  if (req.objectiveMode !== "min" && req.objectiveMode !== "max") {
    throw Error("Choose 'min' or 'max' for objectiveMode.");
  }
  const boundsScale = req.boundsScale ?? 3.0;
  if (
    typeof boundsScale !== "number" ||
    !Number.isFinite(boundsScale) ||
    boundsScale < 1.05 ||
    boundsScale > 25
  ) {
    throw Error("Use a finite boundsScale between 1.05 and 25.");
  }
  const perturbationFraction = req.perturbationFraction ?? 0.01;
  if (
    typeof perturbationFraction !== "number" ||
    !Number.isFinite(perturbationFraction) ||
    perturbationFraction < 1e-5 ||
    perturbationFraction > 0.25
  ) {
    throw Error("Use a finite perturbationFraction between 1e-5 and 0.25.");
  }

  const includeGeometry = req.includeGeometry !== false;
  const includeTransient = req.includeTransient !== false;
  const allScenarios = req.allScenarios !== false;

  const objectiveId = resolveSymbolReferenceStrict(page, req.objective);
  const p = project(page);
  const objQ = responseQuantity(p, objectiveId);
  if (!objQ || !Number.isFinite(objQ.value)) {
    throw Error(
      `Breakthrough radar objective (${req.objective}) must be a finite numeric quantity.`,
    );
  }
  const objMeta = displayQuantityMeta(page, p, objectiveId);
  const objUl = objQ.absolute ? "K" : unitLabel(objQ);
  const objectiveUnit = objUl === "1" ? "" : objUl;
  const objectiveName = objMeta.name;

  // Resolve explicit technology parameters first so auto-discovered design inputs exclude them
  const explicitTechIds: string[] = [];
  if (req.technologyParameters !== undefined) {
    if (!Array.isArray(req.technologyParameters)) {
      throw Error("technologyParameters must be an array of symbol refs.");
    }
    const seen = new Set<string>();
    for (const ref of req.technologyParameters) {
      const id = resolveSymbolReferenceStrict(page, ref);
      if (!seen.has(id)) {
        seen.add(id);
        explicitTechIds.push(id);
      }
    }
  }
  const explicitTechSet = new Set(explicitTechIds);

  const prelim = createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
  });

  // Resolve design inputs
  let designInputIds: string[];
  if (req.designInputs !== undefined && req.designInputs.length > 0) {
    const seen = new Set<string>();
    designInputIds = [];
    for (const ref of req.designInputs) {
      const id = resolveSymbolReferenceStrict(page, ref);
      if (!canVaryInput(page, p, id)) {
        throw Error(
          `Design input "${ref}" (${id}) must be an editable quantity.`,
        );
      }
      if (!seen.has(id)) {
        seen.add(id);
        designInputIds.push(id);
      }
    }
  } else {
    designInputIds = discoverDesignInputIds(
      page,
      p,
      objectiveId,
      prelim.liveReferencedIds,
      allScenarios,
      explicitTechSet,
    );
  }
  const designInputSet = new Set(designInputIds);

  // Compute baseline box bounds identically to solveJointSystem
  const varSpecs = designInputIds
    .map((id) => {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (!st || !q || !Number.isFinite(q.value)) return null;
      const x0 = q.value;
      const scale = Math.max(Math.abs(x0), 1e-6);
      const lo = x0 > 0 ? x0 / boundsScale : x0 - scale * (boundsScale - 1);
      const hi = x0 > 0 ? x0 * boundsScale : x0 + scale * (boundsScale - 1);
      return { id, name: st.name, x0, scale, lo, hi };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const originalBounds: Record<string, [number, number]> = {};
  for (const v of varSpecs) {
    originalBounds[v.id] = [v.lo, v.hi];
  }

  // Step 1: Solve constrained NLP to land at x*
  const solveRes = solveJointSystem(page, {
    inputIds: varSpecs.map((v) => v.id),
    objectiveId,
    objectiveMode: req.objectiveMode,
    includeGeometry,
    includeTransient,
    allScenarios,
    boundsScale,
    bounds: originalBounds,
    maxIterations: 80,
  });

  const baselineObjective = solveRes.objectiveBefore ?? objQ.value;
  const optimalInputs: Record<string, number> = {};
  for (const v of varSpecs) {
    optimalInputs[v.id] = solveRes.inputs[v.id] ?? v.x0;
  }

  // Resolve technology parameters (explicit or auto-discovered)
  const techIds =
    req.technologyParameters !== undefined
      ? explicitTechIds
      : discoverTechnologyParameterIds(
          page,
          p,
          objectiveId,
          prelim.liveReferencedIds,
          designInputSet,
        );

  const allSweptIds = new Set<string>([...designInputSet, ...techIds]);
  const evaluator = createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
    sweptIds: allSweptIds,
  });
  const evalObjective = compileScalarEvaluator(
    page,
    p,
    objectiveId,
    allSweptIds,
  );

  const optEval: UnifiedEvalSummary = evaluator.evaluate(optimalInputs);
  const evalOptObj = evalObjective(optimalInputs);
  const optimalObjective = Number.isFinite(evalOptObj)
    ? evalOptObj
    : (solveRes.objectiveAfter ?? baselineObjective);
  const feasible = optEval.pass;

  // Step 2: Identify active gates & compute exact gradients at x*
  const objSign = req.objectiveMode === "min" ? 1 : -1;
  const activeTol = 0.015;
  const activeGateIds = new Set<string>();
  for (const g of optEval.gates) {
    if (!g.pass || g.relMargin <= activeTol) {
      activeGateIds.add(g.id);
    }
  }

  const n = varSpecs.length;
  const relH =
    optEval.counts.geometry > 0 || optEval.counts.transient > 0 ? 1e-4 : 1e-5;

  // Compute gradients in scaled coordinates u_j = (x_j - x*_j) / s_j so all columns are well-conditioned
  const gradF = new Array<number>(n).fill(0);
  const gateGrads = new Map<string, number[]>();
  for (const gid of activeGateIds) {
    gateGrads.set(gid, new Array<number>(n).fill(0));
  }

  const varStepScale = varSpecs.map((v) =>
    Math.max(Math.abs(optimalInputs[v.id]), v.scale, 1e-6),
  );

  for (let j = 0; j < n; j++) {
    const v = varSpecs[j];
    const xStar = optimalInputs[v.id];
    const s = varStepScale[j];
    const dx = relH * s;
    const xPlus = Math.min(v.hi, xStar + dx);
    const xMinus = Math.max(v.lo, xStar - dx);
    const denom = xPlus - xMinus;
    if (denom < 1e-14) continue;

    const ovP = { ...optimalInputs, [v.id]: xPlus };
    const ovM = { ...optimalInputs, [v.id]: xMinus };
    const fP = evalObjective(ovP);
    const fM = evalObjective(ovM);
    if (Number.isFinite(fP) && Number.isFinite(fM)) {
      // Derivative with respect to dimensionless coordinate u_j = x_j / s_j
      gradF[j] = (objSign * (fP - fM) * s) / denom;
    }

    if (activeGateIds.size > 0) {
      const evP = evaluator.evaluate(ovP);
      const evM = evaluator.evaluate(ovM);
      const mapP = new Map(evP.gates.map((g) => [g.id, g.margin]));
      const mapM = new Map(evM.gates.map((g) => [g.id, g.margin]));
      for (const gid of activeGateIds) {
        const gBase = optEval.gates.find((g) => g.id === gid);
        const mP = mapP.get(gid) ?? gBase?.margin ?? 0;
        const mM = mapM.get(gid) ?? gBase?.margin ?? 0;
        // Raw margin derivative wrt dimensionless u_j = x_j / s_j
        gateGrads.get(gid)![j] = ((mP - mM) * s) / denom;
      }
    }
  }

  // Step 3: Assemble KKT columns (active gates + active non-redundant box bounds)
  const kktColumns: KktColumn[] = [];
  for (const gid of activeGateIds) {
    const grad = gateGrads.get(gid);
    if (grad) kktColumns.push({ kind: "gate", gateId: gid, grad });
  }

  // Add active box bounds as KKT columns unless an active gate is already collinear with e_j
  const boundTol = 1e-3;
  for (let j = 0; j < n; j++) {
    const v = varSpecs[j];
    const xStar = optimalInputs[v.id];
    const atLow = xStar <= v.lo + boundTol * v.scale;
    const atHigh = xStar >= v.hi - boundTol * v.scale;
    if (!atLow && !atHigh) continue;

    // Skip if an active worksheet/other gate already aligns solely with coordinate j
    let collinearWithGate = false;
    for (const col of kktColumns) {
      if (col.kind !== "gate") continue;
      let normSq = 0;
      for (let r = 0; r < n; r++) normSq += col.grad[r] * col.grad[r];
      const norm = Math.sqrt(normSq);
      if (norm > 1e-14 && Math.abs(col.grad[j]) / norm > 0.999) {
        collinearWithGate = true;
        break;
      }
    }
    if (collinearWithGate) continue;

    const boundGrad = new Array<number>(n).fill(0);
    // Margin for x >= lo is (x - lo) -> grad +e_j; margin for x <= hi is (hi - x) -> grad -e_j
    boundGrad[j] = atLow ? 1 : -1;
    kktColumns.push({ kind: "bound", grad: boundGrad });
  }

  const lambdas = solveNonNegativeKktMultipliers(gradF, kktColumns);

  // Build ConstraintShadowPrice list
  const objDenom = Math.max(Math.abs(optimalObjective), 1e-9);
  const objUnitStr = formatUnitSuffix(objectiveUnit);
  const constraintShadowPrices: ConstraintShadowPrice[] = optEval.gates.map(
    (g) => {
      const lam = lambdas.get(g.id) ?? 0;
      const isActive =
        activeGateIds.has(g.id) &&
        (lam > 1e-12 || !g.pass || g.relMargin <= 0.005);
      const shadowPrice = isActive ? lam : 0;
      const refScale = gateReferenceScale(g);
      const improvementFor10PctRelaxation = shadowPrice * 0.1 * refScale;
      const normalizedTaxPct =
        shadowPrice > 0 ? ((shadowPrice * refScale) / objDenom) * 100 : 0;
      const gateUnitStr = formatUnitSuffix(g.unit);

      let summary: string;
      if (!g.pass) {
        summary = `Violated constraint (${g.label}): margin ${formatCompactNumber(g.margin)}${gateUnitStr}; shadow price λ = ${formatCompactNumber(shadowPrice)}.`;
      } else if (isActive && shadowPrice > 0) {
        summary = `Active bottleneck (${g.label}): λ = ${formatCompactNumber(shadowPrice)}${objectiveUnit && g.unit ? ` ${objectiveUnit}/${g.unit}` : ""}; relaxing by 10% improves ${objectiveName} by ${formatCompactNumber(improvementFor10PctRelaxation)}${objUnitStr} (tax ${formatCompactNumber(normalizedTaxPct)}%).`;
      } else if (isActive) {
        summary = `On boundary (${g.label}): margin ${formatCompactNumber(g.margin)}${gateUnitStr}, negligible objective tax (λ ≈ 0).`;
      } else {
        summary = `Slack constraint (${g.label}): margin +${formatCompactNumber(g.margin)}${gateUnitStr} (shadow price 0).`;
      }

      return {
        gateId: g.id,
        label: g.label,
        domain: g.domain,
        active: isActive,
        margin: g.margin,
        unit: g.unit,
        shadowPrice,
        normalizedTaxPct,
        improvementFor10PctRelaxation,
        summary,
      };
    },
  );

  constraintShadowPrices.sort((a, b) => {
    const dTax = b.normalizedTaxPct - a.normalizedTaxPct;
    if (Math.abs(dTax) > 1e-9) return dTax;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.margin - b.margin;
  });

  // Step 4: Technology-Lever Shadow Prices (Envelope Theorem + Finite-Perturbation Re-Optimization)
  const optPage = applyNumericOverridesToPage(page, optimalInputs, false);
  const technologyLevers: TechnologyLeverShadowPrice[] = [];

  for (const paramId of techIds) {
    const st = p.statements.get(paramId);
    const q = responseQuantity(p, paramId);
    if (!st || !q || !Number.isFinite(q.value)) continue;
    const currentValue = q.value;
    const pMeta = displayQuantityMeta(page, p, paramId);
    const pUl = q.absolute ? "K" : unitLabel(q);
    const pUnit = pUl === "1" ? "" : pUl;

    const pScale = Math.max(Math.abs(currentValue), 1e-6);
    const envDp = 1e-5 * pScale;

    // Envelope Theorem: dJ*/dp = ∂f/∂p - objSign * sum_i (λ_i * ∂g_i/∂p)
    const ovPlusEnv = { ...optimalInputs, [paramId]: currentValue + envDp };
    const ovMinusEnv = { ...optimalInputs, [paramId]: currentValue - envDp };
    const fPEnv = evalObjective(ovPlusEnv);
    const fMEnv = evalObjective(ovMinusEnv);
    const dfdp =
      Number.isFinite(fPEnv) && Number.isFinite(fMEnv)
        ? (fPEnv - fMEnv) / (2 * envDp)
        : 0;

    let constraintTerm = 0;
    let maxDgdp = 0;
    if (lambdas.size > 0) {
      const evPEnv = evaluator.evaluate(ovPlusEnv);
      const evMEnv = evaluator.evaluate(ovMinusEnv);
      const mapP = new Map(evPEnv.gates.map((g) => [g.id, g.margin]));
      const mapM = new Map(evMEnv.gates.map((g) => [g.id, g.margin]));
      for (const [gid, lam] of lambdas.entries()) {
        const mP = mapP.get(gid);
        const mM = mapM.get(gid);
        if (mP === undefined || mM === undefined) continue;
        const dgdp = (mP - mM) / (2 * envDp);
        if (Math.abs(dgdp) > maxDgdp) maxDgdp = Math.abs(dgdp);
        constraintTerm += lam * dgdp;
      }
    }
    const envSensitivity = dfdp - objSign * constraintTerm;

    let sensitivity = envSensitivity;

    // Finite-perturbation re-optimization when feasible and parameter has non-zero impact
    const hasFirstOrderEffect =
      Math.abs(dfdp) * pScale > 1e-12 * objDenom || maxDgdp * pScale > 1e-12;
    if (
      feasible &&
      hasFirstOrderEffect &&
      perturbationFraction >= 2e-3 &&
      varSpecs.length > 0
    ) {
      const dp = perturbationFraction * pScale;
      try {
        const pagePlus = applyNumericOverridesToPage(
          optPage,
          { [paramId]: currentValue + dp },
          true,
        );
        const pageMinus = applyNumericOverridesToPage(
          optPage,
          { [paramId]: currentValue - dp },
          true,
        );
        const resPlus = solveJointSystem(pagePlus, {
          inputIds: varSpecs.map((v) => v.id),
          objectiveId,
          objectiveMode: req.objectiveMode,
          includeGeometry,
          includeTransient,
          allScenarios,
          boundsScale,
          bounds: originalBounds,
          maxIterations: 50,
        });
        const resMinus = solveJointSystem(pageMinus, {
          inputIds: varSpecs.map((v) => v.id),
          objectiveId,
          objectiveMode: req.objectiveMode,
          includeGeometry,
          includeTransient,
          allScenarios,
          boundsScale,
          bounds: originalBounds,
          maxIterations: 50,
        });
        if (
          resPlus.solved &&
          resMinus.solved &&
          resPlus.objectiveAfter !== undefined &&
          resMinus.objectiveAfter !== undefined &&
          Number.isFinite(resPlus.objectiveAfter) &&
          Number.isFinite(resMinus.objectiveAfter)
        ) {
          const fdSens =
            (resPlus.objectiveAfter - resMinus.objectiveAfter) / (2 * dp);
          if (Number.isFinite(fdSens)) {
            sensitivity = fdSens;
          }
        }
      } catch {
        // Fall back to Envelope Theorem sensitivity
      }
    }

    const elasticity =
      Math.abs(optimalObjective) > 1e-12
        ? (currentValue / optimalObjective) * sensitivity
        : 0;
    const step10 =
      Math.abs(currentValue) > 1e-12 ? 0.1 * Math.abs(currentValue) : 0.1;
    const improvementFor10PctBreakthrough = Math.abs(sensitivity) * step10;

    // Determine beneficial breakthrough direction
    const beneficialIncrease =
      req.objectiveMode === "min" ? sensitivity < 0 : sensitivity > 0;
    const verb = beneficialIncrease ? "Increasing" : "Reducing";
    const summary =
      Math.abs(sensitivity) < 1e-12
        ? `${pMeta.name} has negligible effect on optimal ${objectiveName} (elasticity 0).`
        : `${verb} ${pMeta.name} by 10% improves ${objectiveName} by ${formatCompactNumber(improvementFor10PctBreakthrough)}${objUnitStr} (elasticity ${elasticity >= 0 ? "+" : ""}${elasticity.toFixed(2)}).`;

    technologyLevers.push({
      parameterId: paramId,
      name: pMeta.name,
      unit: pUnit,
      currentValue,
      sensitivity,
      elasticity,
      improvementFor10PctBreakthrough,
      summary,
    });
  }

  technologyLevers.sort((a, b) => {
    const dElast = Math.abs(b.elasticity) - Math.abs(a.elasticity);
    if (Math.abs(dElast) > 1e-9) return dElast;
    return (
      b.improvementFor10PctBreakthrough - a.improvementFor10PctBreakthrough
    );
  });

  // Step 5: Identify top bottleneck across constraints and technology levers
  const topConstraint = constraintShadowPrices.find(
    (c) => c.active && (c.shadowPrice > 0 || !feasible),
  );
  const topLever = technologyLevers.find(
    (t) => Math.abs(t.sensitivity) > 1e-12,
  );

  let topBottleneck: string;
  if (!feasible) {
    const worstGate = [...optEval.gates].sort(
      (a, b) => a.relMargin - b.relMargin,
    )[0];
    topBottleneck = worstGate
      ? `Infeasible design: "${worstGate.label}" violated (margin ${formatCompactNumber(worstGate.margin)}${formatUnitSuffix(worstGate.unit)}).`
      : "Infeasible design within current bounds.";
  } else if (
    topConstraint &&
    (!topLever ||
      topConstraint.normalizedTaxPct >= Math.abs(topLever.elasticity) * 100)
  ) {
    topBottleneck = `Constraint "${topConstraint.label}" (tax ${formatCompactNumber(topConstraint.normalizedTaxPct)}%, λ = ${formatCompactNumber(topConstraint.shadowPrice)}): relaxing by 10% improves ${objectiveName} by ${formatCompactNumber(topConstraint.improvementFor10PctRelaxation)}${objUnitStr}.`;
  } else if (topLever) {
    topBottleneck = `Technology lever "${topLever.name}" (elasticity ${topLever.elasticity >= 0 ? "+" : ""}${topLever.elasticity.toFixed(2)}): ${topLever.summary}`;
  } else {
    topBottleneck =
      "No binding constraints or sensitive technology levers detected.";
  }

  return {
    baselineObjective,
    optimalObjective,
    objectiveName,
    objectiveUnit,
    objectiveMode: req.objectiveMode,
    feasible,
    optimalInputs,
    constraintShadowPrices,
    technologyLevers,
    topBottleneck,
  };
}

// ============================================================================
// 2. AUTOMATED MULTI-TOPOLOGY ARCHITECTURE SYNTHESIZER
// ============================================================================

type ResolvedSlotOption = {
  id: string;
  label: string;
  modelId?: string;
  variantId?: string;
  variantEquations?: Record<string, string>;
  overrides: Record<string, number>;
};

type ResolvedSlot = {
  id: string;
  name: string;
  options: ResolvedSlotOption[];
};

function ruleSatisfiedForPartial(
  rule: TopologyRule,
  choices: Readonly<Record<string, string>>,
): boolean {
  const ifChosen = choices[rule.ifSlot];
  const targetChosen = choices[rule.targetSlot];
  if (ifChosen === undefined || targetChosen === undefined) return true;
  if (ifChosen !== rule.ifOption) return true;
  if (rule.kind === "excludes") return targetChosen !== rule.targetOption;
  return targetChosen === rule.targetOption;
}

function buildTopologyPage(
  basePage: Page,
  slots: readonly ResolvedSlot[],
  optionIndices: readonly number[],
): Page {
  const variantEqs: Record<string, string> = {};
  const activeVariants: Record<string, string> = {};
  const numOverrides: Record<string, number> = {};

  for (let s = 0; s < slots.length; s++) {
    const opt = slots[s].options[optionIndices[s]];
    if (opt.modelId && opt.variantId && opt.variantEquations) {
      activeVariants[opt.modelId] = opt.variantId;
      for (const [rid, eqText] of Object.entries(opt.variantEquations)) {
        variantEqs[rid] = eqText;
      }
    }
    for (const [rid, val] of Object.entries(opt.overrides)) {
      numOverrides[rid] = val;
    }
  }

  const withVariants = applyPageTextChanges(
    basePage,
    variantEqs,
    activeVariants,
    true,
  );
  return applyNumericOverridesToPage(withVariants, numOverrides, true);
}

function evaluateSingleTopology(
  topoPage: Page,
  objectiveId: string,
  objectiveMode: "min" | "max",
  secondaryId: string | undefined,
  explicitDesignInputIds: readonly string[] | undefined,
  excludedAutoInputIds: ReadonlySet<string>,
  optimizeContinuous: boolean,
  includeGeometry: boolean,
  includeTransient: boolean,
  allScenarios: boolean,
  boundsScale: number,
): {
  feasible: boolean;
  passedGates: number;
  totalGates: number;
  worstMargin: number;
  objectiveValue: number;
  secondaryValue?: number;
  optimized: boolean;
  optimalInputs: Record<string, number>;
  error?: string;
} {
  try {
    const p = project(topoPage);
    const prelim = createUnifiedEvaluator(topoPage, {
      includeGeometry,
      includeTransient,
      allScenarios,
    });

    const designIds = explicitDesignInputIds
      ? explicitDesignInputIds.filter(
          (id) =>
            !excludedAutoInputIds.has(id) && canVaryInput(topoPage, p, id),
        )
      : discoverDesignInputIds(
          topoPage,
          p,
          objectiveId,
          prelim.liveReferencedIds,
          allScenarios,
          excludedAutoInputIds,
        );

    let optimalInputs: Record<string, number> = {};
    let optimized = false;
    let feasible: boolean;
    let passedGates: number;
    let totalGates: number;
    let worstMargin: number;
    let objectiveValue: number;

    if (optimizeContinuous && designIds.length > 0) {
      const solveRes = solveJointSystem(topoPage, {
        inputIds: designIds,
        objectiveId,
        objectiveMode,
        includeGeometry,
        includeTransient,
        allScenarios,
        boundsScale,
        maxIterations: 60,
      });
      optimalInputs = { ...solveRes.inputs };
      optimized = true;
      const ev = createUnifiedEvaluator(topoPage, {
        includeGeometry,
        includeTransient,
        allScenarios,
        sweptIds: new Set(designIds),
      }).evaluate(optimalInputs);
      feasible = ev.pass;
      passedGates = ev.gates.filter((g) => g.pass).length;
      totalGates = ev.gates.length;
      worstMargin = ev.worstMargin;
      objectiveValue =
        solveRes.objectiveAfter ??
        compileScalarEvaluator(
          topoPage,
          p,
          objectiveId,
          new Set(designIds),
        )(optimalInputs);
    } else {
      const ev = prelim.evaluate();
      feasible = ev.pass;
      passedGates = ev.gates.filter((g) => g.pass).length;
      totalGates = ev.gates.length;
      worstMargin = ev.worstMargin;
      const qObj = responseQuantity(p, objectiveId);
      objectiveValue = qObj ? qObj.value : NaN;
      for (const id of designIds) {
        const q = responseQuantity(p, id);
        if (q && Number.isFinite(q.value)) optimalInputs[id] = q.value;
      }
    }

    let secondaryValue: number | undefined;
    if (secondaryId) {
      const evalSec = compileScalarEvaluator(
        topoPage,
        p,
        secondaryId,
        new Set(Object.keys(optimalInputs)),
      );
      const secVal = evalSec(optimalInputs);
      if (Number.isFinite(secVal)) secondaryValue = secVal;
    }

    return {
      feasible: feasible && Number.isFinite(objectiveValue),
      passedGates,
      totalGates,
      worstMargin,
      objectiveValue,
      ...(secondaryValue !== undefined ? { secondaryValue } : {}),
      optimized,
      optimalInputs,
    };
  } catch (err) {
    return {
      feasible: false,
      passedGates: 0,
      totalGates: 0,
      worstMargin: -1,
      objectiveValue: NaN,
      optimized: false,
      optimalInputs: {},
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function synthesizeTopologies(
  page: Page,
  req: TopologySynthesisRequest,
): TopologySynthesisResult {
  if (!req || typeof req !== "object" || Array.isArray(req)) {
    throw Error("Provide a TopologySynthesisRequest object.");
  }
  if (!Array.isArray(req.slots) || req.slots.length === 0) {
    throw Error("Provide at least one topology slot.");
  }
  if (req.slots.length > 16) {
    throw Error("Topology synthesis supports up to 16 slots.");
  }
  if (req.objectiveMode !== "min" && req.objectiveMode !== "max") {
    throw Error("Choose 'min' or 'max' for objectiveMode.");
  }
  const secondaryMode: "min" | "max" = req.secondaryMode ?? "min";
  if (secondaryMode !== "min" && secondaryMode !== "max") {
    throw Error("Choose 'min' or 'max' for secondaryMode.");
  }
  const maxTopologies = req.maxTopologies ?? 64;
  if (
    !Number.isSafeInteger(maxTopologies) ||
    maxTopologies < 1 ||
    maxTopologies > 256
  ) {
    throw Error("Use an integer maxTopologies between 1 and 256.");
  }
  const boundsScale = req.boundsScale ?? 3.0;
  if (
    typeof boundsScale !== "number" ||
    !Number.isFinite(boundsScale) ||
    boundsScale < 1.05 ||
    boundsScale > 25
  ) {
    throw Error("Use a finite boundsScale between 1.05 and 25.");
  }

  const includeGeometry = req.includeGeometry !== false;
  const includeTransient = req.includeTransient !== false;
  const allScenarios = req.allScenarios !== false;
  const optimizeContinuous = req.optimizeContinuous !== false;

  const p = project(page);
  const objectiveId = resolveSymbolReferenceStrict(page, req.objective);
  const objQ = responseQuantity(p, objectiveId);
  if (!objQ || !Number.isFinite(objQ.value)) {
    throw Error(
      `Topology synthesis objective (${req.objective}) must be a finite numeric quantity.`,
    );
  }
  const objMeta = displayQuantityMeta(page, p, objectiveId);
  const objUl = objQ.absolute ? "K" : unitLabel(objQ);
  const objectiveUnit = objUl === "1" ? "" : objUl;

  let secondaryId: string | undefined;
  let secondaryName: string | undefined;
  let secondaryUnit: string | undefined;
  if (req.secondary !== undefined) {
    secondaryId = resolveSymbolReferenceStrict(page, req.secondary);
    const secQ = responseQuantity(p, secondaryId);
    if (!secQ || !Number.isFinite(secQ.value)) {
      throw Error(
        `Topology synthesis secondary objective (${req.secondary}) must be a finite numeric quantity.`,
      );
    }
    const secMeta = displayQuantityMeta(page, p, secondaryId);
    secondaryName = secMeta.name;
    const secUl = secQ.absolute ? "K" : unitLabel(secQ);
    secondaryUnit = secUl === "1" ? "" : secUl;
  }

  let explicitDesignInputIds: string[] | undefined;
  if (req.designInputs !== undefined && req.designInputs.length > 0) {
    const seen = new Set<string>();
    explicitDesignInputIds = [];
    for (const ref of req.designInputs) {
      const id = resolveSymbolReferenceStrict(page, ref);
      if (!seen.has(id)) {
        seen.add(id);
        explicitDesignInputIds.push(id);
      }
    }
  }

  // Validate and resolve slots & options
  const slotOverrideIds = new Set<string>();
  const slotIdSet = new Set<string>();
  const slotOptionSets = new Map<string, Set<string>>();
  const resolvedSlots: ResolvedSlot[] = [];

  for (const slot of req.slots) {
    if (!slot || typeof slot.id !== "string" || !slot.id.trim()) {
      throw Error("Every topology slot must have a non-empty id.");
    }
    if (slotIdSet.has(slot.id)) {
      throw Error(`Duplicate topology slot id "${slot.id}".`);
    }
    slotIdSet.add(slot.id);
    if (!Array.isArray(slot.options) || slot.options.length === 0) {
      throw Error(
        `Topology slot "${slot.id}" must define at least one option.`,
      );
    }
    const optIds = new Set<string>();
    const resolvedOptions: ResolvedSlotOption[] = [];
    for (const opt of slot.options) {
      if (!opt || typeof opt.id !== "string" || !opt.id.trim()) {
        throw Error(
          `Every option in slot "${slot.id}" must have a non-empty id.`,
        );
      }
      if (optIds.has(opt.id)) {
        throw Error(
          `Duplicate option id "${opt.id}" in topology slot "${slot.id}".`,
        );
      }
      optIds.add(opt.id);

      let resolvedModelId: string | undefined;
      let resolvedVariantId: string | undefined;
      let variantEquations: Record<string, string> | undefined;
      if (opt.modelId !== undefined || opt.variantId !== undefined) {
        if (!opt.modelId || !opt.variantId) {
          throw Error(
            `Option "${opt.id}" in slot "${slot.id}" must specify both modelId and variantId.`,
          );
        }
        const model = page.models?.find(
          (m) => m.id === opt.modelId || m.name === opt.modelId,
        );
        if (!model) {
          throw Error(
            `Unknown model "${opt.modelId}" in topology option "${opt.id}".`,
          );
        }
        const variant = model.variants?.find(
          (v) => v.id === opt.variantId || v.name === opt.variantId,
        );
        if (!variant) {
          throw Error(
            `Unknown variant "${opt.variantId}" on model "${model.name}" in topology option "${opt.id}".`,
          );
        }
        resolvedModelId = model.id;
        resolvedVariantId = variant.id;
        variantEquations = variant.equations;
      }

      const resolvedOverrides: Record<string, number> = {};
      if (opt.overrides) {
        for (const [k, v] of Object.entries(opt.overrides)) {
          if (typeof v !== "number" || !Number.isFinite(v)) {
            throw Error(
              `Non-finite override value for "${k}" in topology option "${opt.id}".`,
            );
          }
          const rid = resolveSymbolReferenceStrict(page, k);
          resolvedOverrides[rid] = v;
          slotOverrideIds.add(rid);
        }
      }

      resolvedOptions.push({
        id: opt.id,
        label: opt.label || opt.id,
        ...(resolvedModelId ? { modelId: resolvedModelId } : {}),
        ...(resolvedVariantId ? { variantId: resolvedVariantId } : {}),
        ...(variantEquations ? { variantEquations } : {}),
        overrides: resolvedOverrides,
      });
    }
    slotOptionSets.set(slot.id, optIds);
    resolvedSlots.push({
      id: slot.id,
      name: slot.name || slot.id,
      options: resolvedOptions,
    });
  }

  // Validate compatibility rules
  const rules = req.rules ?? [];
  for (const rule of rules) {
    if (rule.kind !== "requires" && rule.kind !== "excludes") {
      throw Error(`Invalid topology rule kind "${String(rule.kind)}".`);
    }
    if (!slotOptionSets.get(rule.ifSlot)?.has(rule.ifOption)) {
      throw Error(
        `Topology rule references unknown source ${rule.ifSlot}:${rule.ifOption}.`,
      );
    }
    if (!slotOptionSets.get(rule.targetSlot)?.has(rule.targetOption)) {
      throw Error(
        `Topology rule references unknown target ${rule.targetSlot}:${rule.targetOption}.`,
      );
    }
  }

  // Validate crossover sweep if requested
  let sweepParamId: string | undefined;
  let sweepSteps = 17;
  if (req.crossoverSweep) {
    sweepParamId = resolveSymbolReferenceStrict(
      page,
      req.crossoverSweep.parameter,
    );
    const { low, high, steps } = req.crossoverSweep;
    if (
      typeof low !== "number" ||
      typeof high !== "number" ||
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      low >= high
    ) {
      throw Error(
        "crossoverSweep requires finite increasing low and high bounds.",
      );
    }
    if (steps !== undefined) {
      if (!Number.isSafeInteger(steps) || steps < 3 || steps > 61) {
        throw Error(
          "crossoverSweep steps must be an integer between 3 and 61.",
        );
      }
      sweepSteps = steps;
    }
  }

  // Combinatorial backtracking enumeration with subtree rule pruning
  const totalCombinations = resolvedSlots.reduce(
    (acc, s) => acc * s.options.length,
    1,
  );
  const suffixProduct = new Array<number>(resolvedSlots.length + 1).fill(1);
  for (let i = resolvedSlots.length - 1; i >= 0; i--) {
    suffixProduct[i] = suffixProduct[i + 1] * resolvedSlots[i].options.length;
  }

  let prunedByRules = 0;
  let truncated = false;
  const validOptionTuples: number[][] = [];
  const curChoices: Record<string, string> = {};
  const curIndices: number[] = [];

  const backtrack = (depth: number) => {
    if (depth === resolvedSlots.length) {
      if (validOptionTuples.length < maxTopologies) {
        validOptionTuples.push(curIndices.slice());
      } else {
        truncated = true;
      }
      return;
    }
    const slot = resolvedSlots[depth];
    for (let oi = 0; oi < slot.options.length; oi++) {
      const opt = slot.options[oi];
      curChoices[slot.id] = opt.id;
      curIndices.push(oi);

      let valid = true;
      for (const rule of rules) {
        if (!ruleSatisfiedForPartial(rule, curChoices)) {
          valid = false;
          break;
        }
      }
      if (!valid) {
        prunedByRules += suffixProduct[depth + 1];
      } else {
        backtrack(depth + 1);
      }

      curIndices.pop();
      delete curChoices[slot.id];
    }
  };
  backtrack(0);

  // Exclude slot-overridden parameters (and sweep parameter if present) from auto-discovered design inputs
  const excludedAutoInputIds = new Set<string>(slotOverrideIds);
  if (sweepParamId) excludedAutoInputIds.add(sweepParamId);

  // Evaluate every valid topology
  const topoPages = new Map<string, Page>();
  const candidates: TopologyCandidate[] = [];

  for (const tuple of validOptionTuples) {
    const choices: Record<string, string> = {};
    const choiceLabels: Record<string, string> = {};
    const idParts: string[] = [];
    const labelParts: string[] = [];

    for (let s = 0; s < resolvedSlots.length; s++) {
      const slot = resolvedSlots[s];
      const opt = slot.options[tuple[s]];
      choices[slot.id] = opt.id;
      choiceLabels[slot.id] = opt.label;
      idParts.push(`${slot.id}=${opt.id}`);
      labelParts.push(opt.label);
    }

    const id = idParts.join("|");
    const label = labelParts.join(" + ");
    const topoPage = buildTopologyPage(page, resolvedSlots, tuple);
    topoPages.set(id, topoPage);

    const evalRes = evaluateSingleTopology(
      topoPage,
      objectiveId,
      req.objectiveMode,
      secondaryId,
      explicitDesignInputIds,
      excludedAutoInputIds,
      optimizeContinuous,
      includeGeometry,
      includeTransient,
      allScenarios,
      boundsScale,
    );

    candidates.push({
      id,
      label,
      choices,
      choiceLabels,
      feasible: evalRes.feasible,
      passedGates: evalRes.passedGates,
      totalGates: evalRes.totalGates,
      worstMargin: evalRes.worstMargin,
      objectiveValue: evalRes.objectiveValue,
      ...(evalRes.secondaryValue !== undefined
        ? { secondaryValue: evalRes.secondaryValue }
        : {}),
      optimized: evalRes.optimized,
      optimalInputs: evalRes.optimalInputs,
      paretoOptimal: false,
      ...(evalRes.error ? { error: evalRes.error } : {}),
    });
  }

  // Sort candidates: feasible first, then best primary objective, then most passing gates
  const objSign = req.objectiveMode === "min" ? 1 : -1;
  candidates.sort((a, b) => {
    if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
    if (a.feasible && b.feasible) {
      const da = objSign * (a.objectiveValue - b.objectiveValue);
      if (Math.abs(da) > 1e-12) return da;
    }
    if (a.passedGates !== b.passedGates) return b.passedGates - a.passedGates;
    return b.worstMargin - a.worstMargin;
  });

  // Extract Global Multi-Topology Pareto Frontier
  const feasibleCandidates = candidates.filter((c) => c.feasible);
  if (feasibleCandidates.length > 0) {
    if (secondaryId) {
      const withBoth = feasibleCandidates.filter(
        (c) =>
          Number.isFinite(c.objectiveValue) &&
          c.secondaryValue !== undefined &&
          Number.isFinite(c.secondaryValue),
      );
      const paretoIdx = paretoIndices2D(
        withBoth,
        (c) => c.objectiveValue,
        req.objectiveMode,
        (c) => c.secondaryValue!,
        secondaryMode,
      );
      for (const idx of paretoIdx) {
        withBoth[idx].paretoOptimal = true;
      }
    } else {
      const bestVal = feasibleCandidates[0].objectiveValue;
      for (const c of feasibleCandidates) {
        if (
          Math.abs(c.objectiveValue - bestVal) <=
          1e-9 * Math.max(1, Math.abs(bestVal))
        ) {
          c.paretoOptimal = true;
        }
      }
    }
  }

  const paretoFrontier = candidates.filter((c) => c.paretoOptimal);
  const bestFeasible = feasibleCandidates[0] ?? null;

  // Optional Regime Crossover Sweep across top topology families
  let crossover: TopologyCrossoverResult | undefined;
  if (req.crossoverSweep && sweepParamId) {
    const sweepLow = req.crossoverSweep.low;
    const sweepHigh = req.crossoverSweep.high;
    const paramMeta = displayQuantityMeta(page, p, sweepParamId);
    const paramQ = responseQuantity(p, sweepParamId);
    const paramUl = paramQ ? (paramQ.absolute ? "K" : unitLabel(paramQ)) : "";
    const paramUnit = paramUl === "1" ? "" : paramUl;

    // Select up to 12 diverse top topologies (prioritizing Pareto frontier, distinct primary-slot options, then best feasible)
    const selectedPool: TopologyCandidate[] = [];
    const selectedIds = new Set<string>();
    const addToPool = (c: TopologyCandidate) => {
      if (selectedIds.has(c.id) || selectedPool.length >= 12) return;
      selectedIds.add(c.id);
      selectedPool.push(c);
    };

    for (const c of paretoFrontier) addToPool(c);
    // Ensure best representative from every distinct option of slot 0 is represented
    const primarySlotId = resolvedSlots[0].id;
    const seenPrimaryOpt = new Set<string>();
    for (const c of feasibleCandidates) {
      const optId = c.choices[primarySlotId];
      if (!seenPrimaryOpt.has(optId)) {
        seenPrimaryOpt.add(optId);
        addToPool(c);
      }
    }
    for (const c of feasibleCandidates) addToPool(c);
    // If fewer than 2 are feasible at nominal, include top infeasible candidates (they may win elsewhere on sweep)
    if (selectedPool.length < 2) {
      for (const c of candidates) addToPool(c);
    }

    const sweepDesignInputs = explicitDesignInputIds
      ? explicitDesignInputIds.filter((id) => id !== sweepParamId)
      : undefined;

    const evalAtSweep = (
      cand: TopologyCandidate,
      paramVal: number,
    ): { objective: number; feasible: boolean } => {
      const baseTopoPage = topoPages.get(cand.id)!;
      const sweptPage = applyNumericOverridesToPage(
        baseTopoPage,
        { [sweepParamId!]: paramVal },
        true,
      );
      const res = evaluateSingleTopology(
        sweptPage,
        objectiveId,
        req.objectiveMode,
        undefined,
        sweepDesignInputs,
        excludedAutoInputIds,
        optimizeContinuous,
        includeGeometry,
        includeTransient,
        allScenarios,
        boundsScale,
      );
      return {
        objective: res.objectiveValue,
        feasible: res.feasible,
      };
    };

    const samples: TopologyCrossoverResult["samples"] = [];
    for (let k = 0; k < sweepSteps; k++) {
      const frac = sweepSteps === 1 ? 0 : k / (sweepSteps - 1);
      const x = sweepLow + (sweepHigh - sweepLow) * frac;
      const values: Record<string, { objective: number; feasible: boolean }> =
        {};
      let winner: TopologyCandidate | null = null;
      let winnerObj = Infinity;

      for (const cand of selectedPool) {
        const pt = evalAtSweep(cand, x);
        values[cand.id] = pt;
        if (pt.feasible && Number.isFinite(pt.objective)) {
          const score = objSign * pt.objective;
          if (score < winnerObj - 1e-12) {
            winnerObj = score;
            winner = cand;
          }
        }
      }

      samples.push({
        parameterValue: x,
        winnerId: winner?.id ?? null,
        winnerLabel: winner?.label ?? null,
        values,
      });
    }

    // Refine crossover points where the winning topology changes between adjacent samples
    const candById = new Map(selectedPool.map((c) => [c.id, c]));
    const crossovers: TopologyCrossoverPoint[] = [];
    const pUnitStr = formatUnitSuffix(paramUnit);

    for (let k = 0; k < samples.length - 1; k++) {
      const s0 = samples[k];
      const s1 = samples[k + 1];
      if (!s0.winnerId || !s1.winnerId || s0.winnerId === s1.winnerId) continue;

      const candA = candById.get(s0.winnerId)!;
      const candB = candById.get(s1.winnerId)!;

      let lo = s0.parameterValue;
      let hi = s1.parameterValue;
      let crossObj = s1.values[candB.id]?.objective ?? NaN;

      // 10-step bisection refinement for exact crossover location (even on nonlinear curves)
      for (let bi = 0; bi < 10; bi++) {
        const mid = 0.5 * (lo + hi);
        const evA = evalAtSweep(candA, mid);
        const evB = evalAtSweep(candB, mid);
        const aBeatsB =
          evA.feasible &&
          (!evB.feasible || objSign * evA.objective <= objSign * evB.objective);
        if (aBeatsB) {
          lo = mid;
          if (Number.isFinite(evA.objective)) crossObj = evA.objective;
        } else {
          hi = mid;
          if (Number.isFinite(evB.objective)) crossObj = evB.objective;
        }
      }

      const xCross = 0.5 * (lo + hi);
      crossovers.push({
        parameterValue: xCross,
        fromTopologyId: candA.id,
        fromTopologyLabel: candA.label,
        toTopologyId: candB.id,
        toTopologyLabel: candB.label,
        objectiveAtCrossover: crossObj,
        summary: `${candB.label} overtakes ${candA.label} at ${paramMeta.name} = ${formatCompactNumber(xCross)}${pUnitStr}`,
      });
    }

    // Build contiguous regime intervals from samples and refined crossover points
    const regimes: TopologyRegimeInterval[] = [];
    const boundaries: {
      winnerId: string;
      winnerLabel: string;
      from: number;
      to: number;
    }[] = [];

    let activeWinnerId: string | null = null;
    let activeWinnerLabel = "";
    let segStart = sweepLow;
    let crossIdx = 0;

    for (let k = 0; k < samples.length; k++) {
      const s = samples[k];
      if (s.winnerId === null) continue;
      if (activeWinnerId === null) {
        activeWinnerId = s.winnerId;
        activeWinnerLabel = s.winnerLabel!;
        segStart = k === 0 ? sweepLow : s.parameterValue;
      } else if (s.winnerId !== activeWinnerId) {
        const cp = crossovers[crossIdx];
        const splitX =
          cp &&
          cp.fromTopologyId === activeWinnerId &&
          cp.toTopologyId === s.winnerId
            ? cp.parameterValue
            : 0.5 * (samples[k - 1].parameterValue + s.parameterValue);
        if (
          cp &&
          cp.fromTopologyId === activeWinnerId &&
          cp.toTopologyId === s.winnerId
        ) {
          crossIdx++;
        }
        boundaries.push({
          winnerId: activeWinnerId,
          winnerLabel: activeWinnerLabel,
          from: segStart,
          to: splitX,
        });
        activeWinnerId = s.winnerId;
        activeWinnerLabel = s.winnerLabel!;
        segStart = splitX;
      }
    }
    if (activeWinnerId !== null) {
      boundaries.push({
        winnerId: activeWinnerId,
        winnerLabel: activeWinnerLabel,
        from: segStart,
        to: sweepHigh,
      });
    }

    for (let i = 0; i < boundaries.length; i++) {
      const b = boundaries[i];
      let text: string;
      if (boundaries.length === 1) {
        text = `${b.winnerLabel} wins across ${paramMeta.name} in [${formatCompactNumber(b.from)}, ${formatCompactNumber(b.to)}]${pUnitStr}`;
      } else if (i === 0) {
        text = `${b.winnerLabel} wins for ${paramMeta.name} < ${formatCompactNumber(b.to)}${pUnitStr}`;
      } else if (i === boundaries.length - 1) {
        text = `${b.winnerLabel} wins for ${paramMeta.name} >= ${formatCompactNumber(b.from)}${pUnitStr}`;
      } else {
        text = `${b.winnerLabel} wins for ${formatCompactNumber(b.from)} <= ${paramMeta.name} < ${formatCompactNumber(b.to)}${pUnitStr}`;
      }
      regimes.push({
        topologyId: b.winnerId,
        topologyLabel: b.winnerLabel,
        from: b.from,
        to: b.to,
        summary: text,
      });
    }

    const crossoverSummary =
      regimes.length > 0
        ? regimes.map((r) => r.summary).join("; ")
        : `No feasible topology across ${paramMeta.name} in [${formatCompactNumber(sweepLow)}, ${formatCompactNumber(sweepHigh)}]${pUnitStr}.`;

    crossover = {
      parameterId: sweepParamId,
      parameterName: paramMeta.name,
      parameterUnit: paramUnit,
      low: sweepLow,
      high: sweepHigh,
      steps: sweepSteps,
      samples,
      crossovers,
      regimes,
      summary: crossoverSummary,
    };
  }

  const objUnitStr = formatUnitSuffix(objectiveUnit);
  const summary = bestFeasible
    ? `Evaluated ${candidates.length}/${totalCombinations} topologies (${prunedByRules} pruned by rules, ${feasibleCandidates.length} feasible, ${paretoFrontier.length} Pareto-optimal). Best ${objMeta.name}: ${bestFeasible.label} (${formatCompactNumber(bestFeasible.objectiveValue)}${objUnitStr}).`
    : `Evaluated ${candidates.length}/${totalCombinations} topologies (${prunedByRules} pruned by rules); 0 feasible.`;

  return {
    objectiveId,
    objectiveName: objMeta.name,
    objectiveUnit,
    objectiveMode: req.objectiveMode,
    ...(secondaryId
      ? {
          secondaryId,
          secondaryName,
          secondaryUnit,
          secondaryMode,
        }
      : {}),
    totalCombinations,
    prunedByRules,
    truncated,
    evaluatedCount: candidates.length,
    feasibleCount: feasibleCandidates.length,
    candidates,
    paretoFrontier,
    bestFeasible,
    ...(crossover ? { crossover } : {}),
    summary,
  };
}
