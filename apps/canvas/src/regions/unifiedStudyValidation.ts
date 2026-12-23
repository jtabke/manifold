/** Strict request validators, schema-key checks, and semantic symbol-reference
 * normalizers for all 16 `UnifiedStudyRequest` operations.
 *
 * Strictly acyclic: this module never imports `unifiedStudy.ts`. Shared request
 * types live here and are re-exported from `unifiedStudy.ts`. */
import { MAX_STRUCTURED_DIM } from "../notebook/structuredMath.ts";
import type { AcausalPageSolveOptions, AcausalPin } from "./acausalSolver.ts";
import type { BayesianAssimilationRequest } from "./bayesianAssimilation.ts";
import type {
  BreakthroughRadarRequest,
  TopologySynthesisRequest,
} from "./breakthroughRadar.ts";
import {
  validateSynthesizerSpec,
  type CatalogSourceSpec,
  type CatalogSynthesizerSpec,
} from "./catalogSynthesizer.ts";
import type { ConservationNetworkSpec } from "./conservationPorts.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import type { DecisionFlipOptions } from "./decisionFlip.ts";
import type { JointSolveRequest } from "./jointSolver.ts";
import type { NestedModel } from "./models.ts";
import { responseQuantity } from "./responsePlot.ts";
import { collectCornerOverrideIds } from "./quantityRoles.ts";
import type { CoupledClosureOptions } from "./sizingClosure.ts";
import { displayQuantityMeta } from "./solverMath.ts";
import {
  resolveSymbolReference,
  resolveSymbolReferenceStrict,
} from "./systemDsl.ts";
import type {
  InputUncertaintySpec,
  RbdoRequest,
  UncertaintyPropagationOptions,
} from "./uncertaintyEngine.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project, type Projection } from "./worksheetProjection.ts";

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
  | "conservation"
  | "consistency"
  | "critique"
  | "flip";

export type UnifiedGatesRequest = {
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  requirementIds?: string[];
};

export type UnifiedFlipRequest = {
  allScenarios?: boolean;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  includeDecisions?: boolean;
  /** Plausible range by reference, `[low, high]` in SI units. */
  ranges?: Record<string, [number, number]>;
  maxFactor?: number;
  limit?: number;
};

export type UnifiedCritiqueRequest = {
  allScenarios?: boolean;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  /** Relative margin below which a passing gate is reported (0..1, default 0.02). */
  thinMargin?: number;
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
  multistart?: boolean | number;
  seed?: number;
  allowNonDecisionInputs?: boolean;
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

export type UnifiedYieldDistributionSpec = {
  input: string;
  sigmaPct?: number;
  sigmaAbs?: number;
  low?: number;
  high?: number;
};

export type UnifiedYieldRequest = {
  distributions?: UnifiedYieldDistributionSpec[];
  /** Scatter every eligible input by this 1-sigma percentage instead of listing
   * `distributions`. Corner-defined inputs, closure guesses and constants stay fixed. */
  sigmaPct?: number;
  samples?: number;
  seed?: number;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
};

export type UnifiedVariantsRequest = {
  model?: string;
  objective?: string;
  objectiveMode?: "min" | "max";
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
};

export type UnifiedBodeCoeff = number | string;

export type UnifiedBodeRequest = {
  numerator: readonly UnifiedBodeCoeff[];
  denominator: readonly UnifiedBodeCoeff[];
  fMinHz: number;
  fMaxHz: number;
  points?: number;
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
  conservation?: boolean | ConservationNetworkSpec;
  consistency?: boolean | { allScenarios?: boolean };
  critique?: boolean | UnifiedCritiqueRequest;
  flip?: boolean | UnifiedFlipRequest;
};

export type ValidatedGatesRequest = {
  includeGeometry: boolean;
  includeTransient: boolean;
  allScenarios: boolean;
  requirementIds?: string[];
};

export type ValidatedLeversRequest = {
  target: string;
  targetValue?: number;
  limit?: number;
  allScenarios?: boolean;
};

export type ValidatedClosuresRequest = {
  loops: { inputId: string; targetId: string }[];
  opts: CoupledClosureOptions;
};

export type ValidatedParetoInputDef = {
  id: string;
  name: string;
  unit: string;
  low: number;
  high: number;
};

export type ValidatedParetoObjectiveDef = {
  id: string;
  name: string;
  unit: string;
  toDisp: (val: number) => number;
  mode: "min" | "max";
  sign: 1 | -1;
};

export type ValidatedParetoRequest = {
  projection: Projection;
  inputDefs: ValidatedParetoInputDef[];
  objDefs: ValidatedParetoObjectiveDef[];
  budget: number;
  seed: number;
  includeGeometry: boolean;
  includeTransient: boolean;
  allScenarios: boolean;
};

export type ValidatedYieldDistributionDef = {
  id: string;
  nominal: number;
  sigma?: number;
  /** True when sigma was given as a percentage of the nominal value. */
  relative?: boolean;
  low?: number;
  high?: number;
};

export type ValidatedYieldRequest = {
  /** Inputs left at their stated values when `sigmaPct` chose the inputs. */
  heldFixed: { id: string; name: string; reason: string }[];
  distDefs: ValidatedYieldDistributionDef[];
  samples: number;
  seed: number;
  includeGeometry: boolean;
  includeTransient: boolean;
  allScenarios: boolean;
};

export type ValidatedVariantsRequest = {
  targetModels: NestedModel[];
  objectiveId?: string;
  objectiveMode?: "min" | "max";
  includeGeometry: boolean;
  includeTransient: boolean;
  allScenarios: boolean;
};

export type ValidatedBodeRequest = {
  numerator: number[];
  denominator: number[];
  fMinHz: number;
  fMaxHz: number;
  pointCount: number;
};

export type ValidatedAcausalRequest = {
  pinned: Record<string, number | AcausalPin>;
  opts: AcausalPageSolveOptions;
};

export type ValidatedUncertaintyRequest = {
  specs: InputUncertaintySpec[];
  opts: UncertaintyPropagationOptions;
};

const UNIFIED_STUDY_KEYS = [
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
  "consistency",
  "critique",
  "flip",
] as const;

const CONSERVATION_KIND_KEYS: Record<string, readonly string[]> = {
  "effort-source": ["id", "label", "kind", "ports", "body", "value", "valueId"],
  "flow-source": ["id", "label", "kind", "ports", "body", "value", "valueId"],
  resistor: [
    "id",
    "label",
    "kind",
    "ports",
    "body",
    "resistance",
    "resistanceId",
  ],
  capacitor: [
    "id",
    "label",
    "kind",
    "ports",
    "body",
    "capacitance",
    "capacitanceId",
    "initialDeltaEffort",
  ],
  inductor: [
    "id",
    "label",
    "kind",
    "ports",
    "body",
    "inductance",
    "inductanceId",
    "initialFlow",
  ],
  "nonlinear-resistor": ["id", "label", "kind", "ports", "body", "law"],
  transformer: ["id", "label", "kind", "ports", "body", "ratio", "ratioId"],
  ground: [
    "id",
    "label",
    "kind",
    "ports",
    "body",
    "referenceValue",
    "referenceValueId",
  ],
};

function assertPlainRecord(
  value: unknown,
  message: string,
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw Error(message);
  }
  return value as Record<string, unknown>;
}

function assertPlainObject(
  value: unknown,
  label: string,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  const obj = assertPlainRecord(value, `${label} must be a plain object.`);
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

function assertUnitInterval(value: unknown, label: string): number {
  const num = assertFiniteNumber(value, label);
  if (num <= 0 || num > 1) {
    throw Error(`${label} must be in (0, 1].`);
  }
  return num;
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

function assertObjectiveMode(value: unknown, label: string): "min" | "max" {
  if (value !== "min" && value !== "max") {
    throw Error(`${label} must be 'min' or 'max'.`);
  }
  return value;
}

function validateStringRefArray(
  raw: unknown,
  maxLen: number,
  label: string,
  arrayError: string,
): string[] {
  if (!Array.isArray(raw) || raw.length > maxLen) {
    throw Error(arrayError);
  }
  return raw.map((ref, i) => assertNonEmptyString(ref, `${label}[${i}]`));
}

function resolveRegionRefArray(
  page: Page,
  raw: unknown,
  maxLen: number,
  label: string,
  arrayError: string,
): string[] {
  if (!Array.isArray(raw) || raw.length > maxLen) {
    throw Error(arrayError);
  }
  return raw.map((ref, i) => resolveRegionRef(page, ref, `${label}[${i}]`));
}

function validateEvalFlags(
  cfg: {
    includeGeometry?: unknown;
    includeTransient?: unknown;
    allScenarios?: unknown;
  },
  prefix: string,
): {
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
} {
  const includeGeometry = assertOptionalBoolean(
    cfg.includeGeometry,
    `${prefix}.includeGeometry`,
  );
  const includeTransient = assertOptionalBoolean(
    cfg.includeTransient,
    `${prefix}.includeTransient`,
  );
  const allScenarios = assertOptionalBoolean(
    cfg.allScenarios,
    `${prefix}.allScenarios`,
  );
  return {
    ...(includeGeometry !== undefined ? { includeGeometry } : {}),
    ...(includeTransient !== undefined ? { includeTransient } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
  };
}

function validateBoundsMap(
  raw: unknown,
  label: string,
  page?: Page,
): Record<string, [number, number]> {
  const obj = assertPlainRecord(
    raw,
    `${label} must be a map of symbol -> [low, high].`,
  );
  const bounds: Record<string, [number, number]> = {};
  for (const [rawRef, tuple] of Object.entries(obj)) {
    const key = page
      ? resolveRegionRef(page, rawRef, `${label}["${rawRef}"]`)
      : assertNonEmptyString(rawRef, `${label} key`);
    if (page && Object.hasOwn(bounds, key)) {
      throw Error(
        `Duplicate bound target in ${label} for resolved region (${key}).`,
      );
    }
    if (!Array.isArray(tuple) || tuple.length !== 2) {
      throw Error(
        `${label}["${rawRef}"] must be a [low, high] 2-element array.`,
      );
    }
    const lo = assertFiniteNumber(tuple[0], `${label}["${rawRef}"][0]`);
    const hi = assertFiniteNumber(tuple[1], `${label}["${rawRef}"][1]`);
    if (lo >= hi) {
      throw Error(
        `${label}["${rawRef}"] requires low < high (got [${lo}, ${hi}]).`,
      );
    }
    bounds[key] = [lo, hi];
  }
  return bounds;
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
    if (m.id === clean || m.id === hyphen || m.id === `model-${hyphen}`) {
      return true;
    }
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

function resolveAcausalPinMap(
  page: Page,
  raw: unknown,
  label: string,
  recordError: string,
): Record<string, number | AcausalPin> {
  const obj = assertPlainRecord(raw, recordError);
  const out: Record<string, number | AcausalPin> = {};
  for (const [rawRef, rawVal] of Object.entries(obj)) {
    const id = resolveRegionRef(page, rawRef, `${label}["${rawRef}"]`);
    if (Object.hasOwn(out, id)) {
      throw Error(`Duplicate target in ${label} for resolved region (${id}).`);
    }
    out[id] = validateAcausalPin(rawVal, `${label}["${rawRef}"]`);
  }
  return out;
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

function extractPageClosures(
  page: Page,
  opts: CoupledClosureOptions,
): ValidatedClosuresRequest {
  const enabled = (page.closures ?? []).filter((c) => c.enabled !== false);
  if (!enabled.length) {
    throw Error(
      "No enabled sizing closure loops found on page; provide closures.loops explicitly.",
    );
  }
  const loops = enabled.map((c) => ({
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
  return { loops, opts };
}

export function validateUnifiedStudyRequest(
  request: UnifiedStudyRequest,
): void {
  assertPlainObject(request, "UnifiedStudyRequest", UNIFIED_STUDY_KEYS);
}

export function validateGatesRequest(
  page: Page,
  cfg: boolean | UnifiedGatesRequest,
): ValidatedGatesRequest {
  if (typeof cfg === "boolean") {
    return {
      includeGeometry: true,
      includeTransient: true,
      allScenarios: true,
    };
  }
  assertPlainObject(cfg, "gates", [
    "includeGeometry",
    "includeTransient",
    "allScenarios",
    "requirementIds",
  ]);
  const flags = validateEvalFlags(cfg, "gates");
  const requirementIds =
    cfg.requirementIds !== undefined
      ? resolveRegionRefArray(
          page,
          cfg.requirementIds,
          64,
          "gates.requirementIds",
          "gates.requirementIds must be an array of up to 64 refs.",
        )
      : undefined;
  return {
    includeGeometry: flags.includeGeometry ?? true,
    includeTransient: flags.includeTransient ?? true,
    allScenarios: flags.allScenarios ?? true,
    ...(requirementIds !== undefined ? { requirementIds } : {}),
  };
}

export function validateLeversRequest(
  page: Page,
  cfg: UnifiedLeversRequest,
): ValidatedLeversRequest {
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
  return {
    target,
    ...(targetValue !== undefined ? { targetValue } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
  };
}

export function validateCritiqueRequest(
  cfg: boolean | UnifiedCritiqueRequest,
): UnifiedCritiqueRequest {
  if (typeof cfg === "boolean") return {};
  assertPlainObject(cfg, "critique", [
    "allScenarios",
    "includeGeometry",
    "includeTransient",
    "thinMargin",
  ]);
  if (cfg.thinMargin !== undefined) {
    const m = assertFiniteNumber(cfg.thinMargin, "critique.thinMargin");
    if (m < 0 || m > 1)
      throw Error("critique.thinMargin must be between 0 and 1.");
  }
  return {
    ...validateEvalFlags(cfg, "critique"),
    ...(cfg.thinMargin !== undefined ? { thinMargin: cfg.thinMargin } : {}),
  };
}

export function validateFlipRequest(
  page: Page,
  cfg: boolean | UnifiedFlipRequest,
): DecisionFlipOptions {
  if (typeof cfg === "boolean") return {};
  assertPlainObject(cfg, "flip", [
    "allScenarios",
    "includeGeometry",
    "includeTransient",
    "includeDecisions",
    "ranges",
    "maxFactor",
    "limit",
  ]);
  const includeDecisions = assertOptionalBoolean(
    cfg.includeDecisions,
    "flip.includeDecisions",
  );
  const ranges =
    cfg.ranges !== undefined
      ? validateBoundsMap(cfg.ranges, "flip.ranges", page)
      : undefined;
  return {
    ...validateEvalFlags(cfg, "flip"),
    ...(includeDecisions !== undefined ? { includeDecisions } : {}),
    ...(ranges ? { ranges } : {}),
    ...(cfg.maxFactor !== undefined
      ? { maxFactor: assertFiniteNumber(cfg.maxFactor, "flip.maxFactor") }
      : {}),
    ...(cfg.limit !== undefined
      ? { limit: assertIntInRange(cfg.limit, 1, 64, "flip.limit") }
      : {}),
  };
}

export function validateSolveRequest(
  page: Page,
  cfg: boolean | UnifiedSolveRequest,
): JointSolveRequest {
  if (typeof cfg === "boolean") {
    return {};
  }
  assertPlainObject(cfg, "solve", [
    "inputs",
    "objective",
    "objectiveMode",
    "objectiveWeight",
    "boundsScale",
    "bounds",
    "maxIterations",
    "multistart",
    "seed",
    "allowNonDecisionInputs",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
  ]);

  const flags = validateEvalFlags(cfg, "solve");
  const inputIds =
    cfg.inputs !== undefined
      ? resolveRegionRefArray(
          page,
          cfg.inputs,
          32,
          "solve.inputs",
          "solve.inputs must be an array of up to 32 references.",
        )
      : undefined;

  const objectiveId =
    cfg.objective !== undefined
      ? resolveRegionRef(page, cfg.objective, "solve.objective")
      : undefined;
  const objectiveMode =
    cfg.objectiveMode !== undefined
      ? assertObjectiveMode(cfg.objectiveMode, "solve.objectiveMode")
      : undefined;
  if (
    objectiveId === undefined &&
    (objectiveMode !== undefined || cfg.objectiveWeight !== undefined)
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
  if (cfg.multistart !== undefined && typeof cfg.multistart !== "boolean") {
    assertIntInRange(cfg.multistart, 0, 24, "solve.multistart");
  }
  if (cfg.seed !== undefined) {
    assertIntInRange(cfg.seed, 0, 1_000_000, "solve.seed");
  }
  if (
    cfg.allowNonDecisionInputs !== undefined &&
    typeof cfg.allowNonDecisionInputs !== "boolean"
  ) {
    throw Error("solve.allowNonDecisionInputs must be a boolean.");
  }

  const bounds =
    cfg.bounds !== undefined
      ? validateBoundsMap(cfg.bounds, "solve.bounds", page)
      : undefined;

  return {
    ...(inputIds !== undefined ? { inputIds } : {}),
    ...(objectiveId !== undefined ? { objectiveId } : {}),
    ...(objectiveMode !== undefined ? { objectiveMode } : {}),
    ...(cfg.objectiveWeight !== undefined
      ? { objectiveWeight: cfg.objectiveWeight }
      : {}),
    ...(cfg.boundsScale !== undefined ? { boundsScale: cfg.boundsScale } : {}),
    ...(bounds !== undefined ? { bounds } : {}),
    ...(cfg.maxIterations !== undefined
      ? { maxIterations: cfg.maxIterations }
      : {}),
    ...(cfg.multistart !== undefined ? { multistart: cfg.multistart } : {}),
    ...(cfg.seed !== undefined ? { seed: cfg.seed } : {}),
    ...(cfg.allowNonDecisionInputs !== undefined
      ? { allowNonDecisionInputs: cfg.allowNonDecisionInputs }
      : {}),
    ...flags,
  };
}

export function validateClosuresRequest(
  page: Page,
  cfg: boolean | UnifiedClosuresRequest,
): ValidatedClosuresRequest {
  const opts: CoupledClosureOptions = {};
  if (typeof cfg === "boolean") {
    return extractPageClosures(page, opts);
  }

  assertPlainObject(cfg, "closures", [
    "loops",
    "tolerance",
    "maxIterations",
    "damping",
  ]);
  if (cfg.tolerance !== undefined) {
    opts.tolerance = assertUnitInterval(cfg.tolerance, "closures.tolerance");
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
    opts.damping = assertUnitInterval(cfg.damping, "closures.damping");
  }

  if (cfg.loops === undefined) {
    return extractPageClosures(page, opts);
  }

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
  const loops = cfg.loops.map((loop, idx) => {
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
      loopTols.push(
        assertUnitInterval(loop.tolerance, `closures.loops[${idx}].tolerance`),
      );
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
      loopDamps.push(
        assertUnitInterval(loop.damping, `closures.loops[${idx}].damping`),
      );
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
  return { loops, opts };
}

export function validateParetoRequest(
  page: Page,
  cfg: UnifiedParetoRequest,
): ValidatedParetoRequest {
  assertPlainObject(cfg, "pareto", [
    "inputs",
    "objectives",
    "budget",
    "seed",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
  ]);
  const flags = validateEvalFlags(cfg, "pareto");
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

  const projection = project(page);
  const seenInputs = new Set<string>();
  const inputDefs: ValidatedParetoInputDef[] = cfg.inputs.map((inp, idx) => {
    assertPlainObject(inp, `pareto.inputs[${idx}]`, ["id", "low", "high"]);
    const id = resolveRegionRef(page, inp.id, `pareto.inputs[${idx}].id`);
    if (seenInputs.has(id)) {
      throw Error(`Duplicate input (${id}) in pareto.inputs.`);
    }
    seenInputs.add(id);
    if (!canVaryInput(page, projection, id)) {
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
    const st = projection.statements.get(id)!;
    const q = responseQuantity(projection, id)!;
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
  const objDefs: ValidatedParetoObjectiveDef[] = cfg.objectives.map(
    (obj, idx) => {
      assertPlainObject(obj, `pareto.objectives[${idx}]`, ["id", "mode"]);
      const id = resolveRegionRef(page, obj.id, `pareto.objectives[${idx}].id`);
      if (seenObjs.has(id)) {
        throw Error(`Duplicate objective (${id}) in pareto.objectives.`);
      }
      seenObjs.add(id);
      const mode = assertObjectiveMode(
        obj.mode,
        `pareto.objectives[${idx}].mode`,
      );
      const q = responseQuantity(projection, id);
      if (!q || !Number.isFinite(q.value)) {
        throw Error(
          `pareto.objectives[${idx}] (${id}) must be a resolved finite numeric quantity.`,
        );
      }
      const meta = displayQuantityMeta(page, projection, id);
      return {
        id,
        name: meta.name,
        unit: meta.unit,
        toDisp: meta.toDisp,
        mode,
        sign: mode === "min" ? 1 : -1,
      };
    },
  );

  return {
    projection,
    inputDefs,
    objDefs,
    budget,
    seed,
    includeGeometry: flags.includeGeometry ?? true,
    includeTransient: flags.includeTransient ?? true,
    allScenarios: flags.allScenarios ?? true,
  };
}

/** Inputs that scatter by default. Corner-defined conditions and constants are part
 * of the question being asked, not manufacturing variation. */
function defaultYieldInputs(page: Page, p: Projection, allScenarios: boolean) {
  const corners = collectCornerOverrideIds(page, allScenarios);
  const closures = new Set(
    (page.closures ?? [])
      .filter((c) => c.enabled !== false)
      .map((c) => c.inputId),
  );
  const ids: string[] = [];
  const heldFixed: ValidatedYieldRequest["heldFixed"] = [];
  for (const r of page.regions) {
    if (!canVaryInput(page, p, r.id)) continue;
    const q = responseQuantity(p, r.id);
    if (!q || !Number.isFinite(q.value)) continue;
    const reason = corners.has(r.id)
      ? "set by an operating corner"
      : closures.has(r.id)
        ? "computed by a sizing closure"
        : r.quantity?.role === "constant"
          ? "constant"
          : Math.abs(q.value) <= 1e-12
            ? "zero nominal value"
            : ids.length >= 32
              ? "over the 32-input limit"
              : undefined;
    if (reason)
      heldFixed.push({
        id: r.id,
        name: p.statements.get(r.id)?.name ?? r.id,
        reason,
      });
    else ids.push(r.id);
  }
  return { ids, heldFixed };
}

export function validateYieldRequest(
  page: Page,
  cfg: UnifiedYieldRequest,
): ValidatedYieldRequest {
  assertPlainObject(cfg, "yield", [
    "distributions",
    "sigmaPct",
    "samples",
    "seed",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
  ]);
  const flags = validateEvalFlags(cfg, "yield");
  const samples =
    cfg.samples !== undefined
      ? assertIntInRange(cfg.samples, 10, 5000, "yield.samples")
      : 1000;
  const seed =
    cfg.seed !== undefined
      ? assertIntInRange(cfg.seed, 0, 2147483647, "yield.seed")
      : 42;

  const p = project(page);
  let distributions = cfg.distributions;
  let heldFixed: ValidatedYieldRequest["heldFixed"] = [];
  if (cfg.sigmaPct !== undefined) {
    if (distributions !== undefined)
      throw Error(
        "Use either yield.sigmaPct or yield.distributions, not both.",
      );
    const chosen = defaultYieldInputs(page, p, flags.allScenarios ?? true);
    heldFixed = chosen.heldFixed;
    distributions = chosen.ids.map((input) => ({
      input,
      sigmaPct: cfg.sigmaPct,
    }));
    if (!distributions.length)
      throw Error(
        "yield.sigmaPct found no non-zero editable input to vary. Specify yield.distributions.",
      );
  }
  if (
    !Array.isArray(distributions) ||
    distributions.length < 1 ||
    distributions.length > 32
  ) {
    throw Error(
      "yield.distributions must contain between 1 and 32 input distributions.",
    );
  }

  const seen = new Set<string>();
  const distDefs: ValidatedYieldDistributionDef[] = distributions.map(
    (d, idx) => {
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
      return {
        id,
        nominal,
        sigma,
        ...(d.sigmaPct !== undefined ? { relative: true } : {}),
        low,
        high,
      };
    },
  );

  return {
    distDefs,
    heldFixed,
    samples,
    seed,
    includeGeometry: flags.includeGeometry ?? true,
    includeTransient: flags.includeTransient ?? true,
    allScenarios: flags.allScenarios ?? true,
  };
}

export function validateBomRequest(
  page: Page,
  cfg: CatalogSynthesizerSpec,
): CatalogSynthesizerSpec {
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
    const bindingsObj = assertPlainRecord(
      cat.columnBindings,
      `bom.catalogs[${idx}].columnBindings must map at least one CSV header to a symbol or region ID.`,
    );
    if (Object.keys(bindingsObj).length === 0) {
      throw Error(
        `bom.catalogs[${idx}].columnBindings must map at least one CSV header to a symbol or region ID.`,
      );
    }
    const columnBindings: Record<string, string> = {};
    for (const [header, targetRef] of Object.entries(bindingsObj)) {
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
          continuousInputIds: resolveRegionRefArray(
            page,
            cfg.continuousInputIds,
            Infinity,
            "bom.continuousInputIds",
            "bom.continuousInputIds must be an array.",
          ),
        }
      : {}),
    ...(cfg.requirementIds !== undefined
      ? {
          requirementIds: resolveRegionRefArray(
            page,
            cfg.requirementIds,
            Infinity,
            "bom.requirementIds",
            "bom.requirementIds must be an array.",
          ),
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
  return resolvedSpec;
}

export function validateVariantsRequest(
  page: Page,
  cfg: boolean | UnifiedVariantsRequest,
): ValidatedVariantsRequest {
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
    if (cfg.objectiveMode !== undefined) {
      objectiveMode = assertObjectiveMode(
        cfg.objectiveMode,
        "variants.objectiveMode",
      );
      if (objectiveRef === undefined) {
        throw Error(
          "Specify variants.objective when setting variants.objectiveMode.",
        );
      }
    }
    const flags = validateEvalFlags(cfg, "variants");
    includeGeometry = flags.includeGeometry ?? true;
    includeTransient = flags.includeTransient ?? true;
    allScenarios = flags.allScenarios ?? true;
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

  return {
    targetModels,
    ...(objectiveId !== undefined ? { objectiveId } : {}),
    ...(resolvedMode !== undefined ? { objectiveMode: resolvedMode } : {}),
    includeGeometry,
    includeTransient,
    allScenarios,
  };
}

export function validateBodeRequest(
  page: Page,
  cfg: UnifiedBodeRequest,
): ValidatedBodeRequest {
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
  return { numerator, denominator, fMinHz, fMaxHz, pointCount };
}

export function validateAcausalRequest(
  page: Page,
  cfg: UnifiedAcausalRequest,
): ValidatedAcausalRequest {
  assertPlainObject(cfg, "acausal", [
    "pinned",
    "unpin",
    "initialGuesses",
    "tolerance",
    "maxIterations",
    "computeSensitivities",
  ]);
  const pinned = resolveAcausalPinMap(
    page,
    cfg.pinned,
    "acausal.pinned",
    "acausal.pinned must be a plain object mapping symbol -> value.",
  );
  const unpin =
    cfg.unpin !== undefined
      ? resolveRegionRefArray(
          page,
          cfg.unpin,
          64,
          "acausal.unpin",
          "acausal.unpin must be an array of up to 64 references.",
        )
      : undefined;
  const initialGuesses =
    cfg.initialGuesses !== undefined
      ? resolveAcausalPinMap(
          page,
          cfg.initialGuesses,
          "acausal.initialGuesses",
          "acausal.initialGuesses must be a plain object.",
        )
      : undefined;
  const tolerance =
    cfg.tolerance !== undefined
      ? assertUnitInterval(cfg.tolerance, "acausal.tolerance")
      : undefined;
  const maxIterations =
    cfg.maxIterations !== undefined
      ? assertIntInRange(cfg.maxIterations, 1, 200, "acausal.maxIterations")
      : undefined;
  const computeSensitivities = assertOptionalBoolean(
    cfg.computeSensitivities,
    "acausal.computeSensitivities",
  );

  return {
    pinned,
    opts: {
      ...(unpin !== undefined ? { unpin } : {}),
      ...(initialGuesses !== undefined ? { initialGuesses } : {}),
      ...(tolerance !== undefined ? { tolerance } : {}),
      ...(maxIterations !== undefined ? { maxIterations } : {}),
      ...(computeSensitivities !== undefined ? { computeSensitivities } : {}),
    },
  };
}

export function validateUncertaintyRequest(
  cfg: UnifiedUncertaintyRequest,
): ValidatedUncertaintyRequest {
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
  const outputIds =
    cfg.outputIds !== undefined
      ? validateStringRefArray(
          cfg.outputIds,
          64,
          "uncertainty.outputIds",
          "uncertainty.outputIds must be an array of up to 64 refs.",
        )
      : undefined;
  const targetYieldPct =
    cfg.targetYieldPct !== undefined
      ? assertFiniteNumber(cfg.targetYieldPct, "uncertainty.targetYieldPct")
      : undefined;
  const targetCpk =
    cfg.targetCpk !== undefined
      ? assertFiniteNumber(cfg.targetCpk, "uncertainty.targetCpk")
      : undefined;
  const flags = validateEvalFlags(cfg, "uncertainty");

  let overrides: Record<string, number> | undefined;
  if (cfg.overrides !== undefined) {
    const obj = assertPlainRecord(
      cfg.overrides,
      "uncertainty.overrides must be a plain object.",
    );
    overrides = {};
    for (const [k, v] of Object.entries(obj)) {
      overrides[assertNonEmptyString(k, "uncertainty.overrides key")] =
        assertFiniteNumber(v, `uncertainty.overrides["${k}"]`);
    }
  }

  return {
    specs,
    opts: {
      ...(outputIds !== undefined ? { outputIds } : {}),
      ...(targetYieldPct !== undefined ? { targetYieldPct } : {}),
      ...(targetCpk !== undefined ? { targetCpk } : {}),
      ...flags,
      ...(overrides !== undefined ? { overrides } : {}),
    },
  };
}

export function validateRbdoRequest(cfg: RbdoRequest): RbdoRequest {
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
  const designInputs =
    cfg.designInputs !== undefined
      ? validateStringRefArray(
          cfg.designInputs,
          32,
          "rbdo.designInputs",
          "rbdo.designInputs must be an array of up to 32 references.",
        )
      : undefined;
  const bounds =
    cfg.bounds !== undefined
      ? validateBoundsMap(cfg.bounds, "rbdo.bounds")
      : undefined;
  const objectiveId =
    cfg.objectiveId !== undefined
      ? assertNonEmptyString(cfg.objectiveId, "rbdo.objectiveId")
      : undefined;
  const objectiveMode =
    cfg.objectiveMode !== undefined
      ? assertObjectiveMode(cfg.objectiveMode, "rbdo.objectiveMode")
      : undefined;
  const flags = validateEvalFlags(cfg, "rbdo");
  if (cfg.mcSeed !== undefined) {
    assertIntInRange(cfg.mcSeed, 0, 2147483647, "rbdo.mcSeed");
  }

  return {
    uncertainties,
    ...(designInputs !== undefined ? { designInputs } : {}),
    ...(bounds !== undefined ? { bounds } : {}),
    ...(cfg.boundsScale !== undefined ? { boundsScale: cfg.boundsScale } : {}),
    ...(objectiveId !== undefined ? { objectiveId } : {}),
    ...(objectiveMode !== undefined ? { objectiveMode } : {}),
    ...(cfg.objectiveWeight !== undefined
      ? { objectiveWeight: cfg.objectiveWeight }
      : {}),
    ...(cfg.targetYieldPct !== undefined
      ? { targetYieldPct: cfg.targetYieldPct }
      : {}),
    ...(cfg.targetCpk !== undefined ? { targetCpk: cfg.targetCpk } : {}),
    ...flags,
    ...(cfg.maxIterations !== undefined
      ? { maxIterations: cfg.maxIterations }
      : {}),
    ...(cfg.mcSamples !== undefined ? { mcSamples: cfg.mcSamples } : {}),
    ...(cfg.mcSeed !== undefined ? { mcSeed: cfg.mcSeed } : {}),
  };
}

export function validateRadarRequest(
  cfg: BreakthroughRadarRequest,
): BreakthroughRadarRequest {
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
  const objectiveMode = assertObjectiveMode(
    cfg.objectiveMode,
    "radar.objectiveMode",
  );
  const designInputs =
    cfg.designInputs !== undefined
      ? validateStringRefArray(
          cfg.designInputs,
          32,
          "radar.designInputs",
          "radar.designInputs must be an array of up to 32 refs.",
        )
      : undefined;
  const technologyParameters =
    cfg.technologyParameters !== undefined
      ? validateStringRefArray(
          cfg.technologyParameters,
          32,
          "radar.technologyParameters",
          "radar.technologyParameters must be an array of up to 32 refs.",
        )
      : undefined;
  const flags = validateEvalFlags(cfg, "radar");

  return {
    objective,
    objectiveMode,
    ...(designInputs !== undefined ? { designInputs } : {}),
    ...(technologyParameters !== undefined ? { technologyParameters } : {}),
    ...flags,
    ...(cfg.boundsScale !== undefined ? { boundsScale: cfg.boundsScale } : {}),
    ...(cfg.perturbationFraction !== undefined
      ? { perturbationFraction: cfg.perturbationFraction }
      : {}),
  };
}

export function validateTopologiesRequest(
  cfg: TopologySynthesisRequest,
): TopologySynthesisRequest {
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
        const obj = assertPlainRecord(
          opt.overrides,
          `topologies.slots[${si}].options[${oi}].overrides must be a plain object.`,
        );
        overrides = {};
        for (const [k, v] of Object.entries(obj)) {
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
  const flags = validateEvalFlags(cfg, "topologies");

  return {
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
    ...flags,
    ...(cfg.boundsScale !== undefined ? { boundsScale: cfg.boundsScale } : {}),
    ...(cfg.crossoverSweep !== undefined
      ? { crossoverSweep: cfg.crossoverSweep }
      : {}),
  };
}

export function validateAssimilateRequest(
  page: Page,
  cfg: BayesianAssimilationRequest,
): BayesianAssimilationRequest {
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
      const inputsObj = assertPlainRecord(
        obs.inputs,
        `assimilate.observations[${i}].inputs must be a plain object.`,
      );
      for (const [k, v] of Object.entries(inputsObj)) {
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

  const discrepancyInputIds =
    cfg.discrepancyInputIds !== undefined
      ? validateStringRefArray(
          cfg.discrepancyInputIds,
          32,
          "assimilate.discrepancyInputIds",
          "assimilate.discrepancyInputIds must be an array of up to 32 refs.",
        )
      : undefined;

  return {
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
  };
}

export function validateConservationRequest(
  cfg: ConservationNetworkSpec,
): ConservationNetworkSpec {
  assertPlainObject(cfg, "conservation", [
    "id",
    "name",
    "temperatureUnit",
    "components",
    "connections",
    "autoSpatialCoupling",
    "transient",
    "limits",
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
  for (let i = 0; i < cfg.components.length; i++) {
    const comp = cfg.components[i];
    assertPlainRecord(
      comp,
      `conservation.components[${i}] must be a plain object.`,
    );
    const allowed = CONSERVATION_KIND_KEYS[comp.kind];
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
  return cfg;
}
