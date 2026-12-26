/** Automated Multi-Topology Architecture Synthesizer for Manifold.
 *
 * Enumerates grammar-defined multi-slot subsystem combinations obeying
 * `requires` and `excludes` compatibility rules, optimizes continuous sizing
 * inside each valid topology, extracts the Global Multi-Topology Pareto
 * Frontier (`paretoIndices2D`), and computes refined regime crossover
 * intervals across any operating assumption. */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { solveJointSystem } from "./jointSolver.ts";
import { resolveSolverDecisionVariables } from "./quantityRoles.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  displayQuantityMeta,
  formatCompactNumber,
  paretoIndices2D,
} from "./solverMath.ts";
import { resolveSymbolReferenceStrict } from "./systemDslSymbols.ts";
import { createUnifiedEvaluator } from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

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
// SHARED INTERNAL HELPERS (also used by breakthroughRadar.ts)
// ============================================================================

/** @internal */
export function formatUnitSuffix(unit: string): string {
  return unit && unit !== "1" ? ` ${unit}` : "";
}

/** @internal */
export function compileScalarEvaluator(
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

/** Build an ephemeral Page copy with numeric values written in each region's authored unit.
 * @internal */
export function applyNumericOverridesToPage(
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

/** Discover editable design inputs upstream of objective, constraints, and live panels,
 * respecting persisted quantity roles (`decision`, `requirement`, `environment`, `uncertain`, `constant`).
 * @internal */
export function discoverDesignInputIds(
  page: Page,
  p: Projection,
  objectiveId: string,
  liveReferencedIds: ReadonlySet<string>,
  allScenarios: boolean,
  excludedIds: ReadonlySet<string>,
): string[] {
  return resolveSolverDecisionVariables(page, p, {
    objectiveId,
    liveReferencedIds,
    allScenarios,
    boundsScale: 3.0,
    excludeIds: excludedIds,
    callerLabel: "Design discovery",
  }).vars.map((v) => v.id);
}

// ============================================================================
// TOPOLOGY SYNTHESIS INTERNALS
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

// ============================================================================
// PUBLIC ENTRYPOINT
// ============================================================================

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
      if (s.winnerId === null) {
        if (activeWinnerId !== null) {
          boundaries.push({
            winnerId: activeWinnerId,
            winnerLabel: activeWinnerLabel,
            from: segStart,
            to: samples[k - 1].parameterValue,
          });
          activeWinnerId = null;
          activeWinnerLabel = "";
        }
        continue;
      }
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
      if (b.from === b.to) {
        text = `${b.winnerLabel} wins at ${paramMeta.name} = ${formatCompactNumber(b.from)}${pUnitStr}`;
      } else if (boundaries.length === 1) {
        text = `${b.winnerLabel} wins across ${paramMeta.name} in [${formatCompactNumber(b.from)}, ${formatCompactNumber(b.to)}]${pUnitStr}`;
      } else if (
        i === 0 &&
        b.from === sweepLow &&
        b.to === boundaries[1].from
      ) {
        text = `${b.winnerLabel} wins for ${paramMeta.name} < ${formatCompactNumber(b.to)}${pUnitStr}`;
      } else if (
        i === boundaries.length - 1 &&
        b.to === sweepHigh &&
        b.from === boundaries[i - 1].to
      ) {
        text = `${b.winnerLabel} wins for ${paramMeta.name} >= ${formatCompactNumber(b.from)}${pUnitStr}`;
      } else if (
        i > 0 &&
        i < boundaries.length - 1 &&
        b.from === boundaries[i - 1].to &&
        b.to === boundaries[i + 1].from
      ) {
        text = `${b.winnerLabel} wins for ${formatCompactNumber(b.from)} <= ${paramMeta.name} < ${formatCompactNumber(b.to)}${pUnitStr}`;
      } else {
        text = `${b.winnerLabel} wins across ${paramMeta.name} in [${formatCompactNumber(b.from)}, ${formatCompactNumber(b.to)}]${pUnitStr}`;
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
