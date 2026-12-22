/** Compiled Uncertainty & Affine Arithmetic Propagation Engine +
 * Reliability-Based Design Optimization (RBDO) for Manifold.
 *
 * Propagates input uncertainties (Gaussian 1σ, uniform ±a, or affine interval ±Δ)
 * in sub-millisecond time directly over `compiledKernel.ts` forward-mode
 * dual-number autodiff, with seamless finite-difference fallback for
 * uncompiled rows, 2D Parametric Blueprint clearances, and State-Space / Mission
 * ODE transient limits (`unifiedSystem.ts`).
 *
 * Also provides Reliability-Based Design Optimization (`solveReliableDesign`)
 * using Augmented Lagrangian + Powell-damped BFGS / Projected Levenberg-Marquardt
 * over reliability-shifted margins `margin_k(x) - z_target * sigma_k(x) >= 0`,
 * paired with deterministic Monte Carlo verification. */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel, type CompiledDagKernel } from "./compiledKernel.ts";
import { measurementUnit } from "./dataSources.ts";
import { scenarioPage } from "./designScenarios.ts";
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
  createUnifiedEvaluator,
  type UnifiedGateDomain,
  type UnifiedSystemEvaluator,
} from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

const SQRT_3 = Math.sqrt(3);
const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);

// ============================================================================
// Public Types
// ============================================================================

export type InputUncertaintyDistribution = "normal" | "uniform" | "interval";

export type InputUncertaintySpec = {
  /** Target input identifier: accepts `@symbol`, `subsystem.symbol`, bare symbol name, or region ID. */
  id: string;
  /** 1-sigma as a percentage of nominal magnitude (e.g. `2` = ±2% 1σ). */
  sigmaPct?: number;
  /** 1-sigma in base SI units (e.g. `0.2` for 0.2 A or 0.2 K). */
  sigmaAbs?: number;
  /** Half-width in base SI units (e.g. uniform ±a or affine interval ±Δ). */
  halfWidth?: number;
  /** Half-width as a percentage of nominal magnitude. */
  halfWidthPct?: number;
  /** Distribution model (`"normal"`, `"uniform"`, or `"interval"`). */
  distribution?: InputUncertaintyDistribution;
};

export type VarianceContribution = {
  inputId: string;
  inputName: string;
  sensitivity: number;
  sigmaContribution: number;
  varianceSharePct: number;
};

export type UncertainQuantitySummary = {
  id: string;
  name: string;
  unit: string;
  nominal: number;
  sigma: number;
  relSigmaPct: number;
  intervalLow: number;
  intervalHigh: number;
  varianceBreakdown: VarianceContribution[];
};

export type GateDominantDriver = {
  inputId: string;
  inputName: string;
  varianceSharePct: number;
};

export type UncertainGateSummary = {
  id: string;
  label: string;
  domain: UnifiedGateDomain;
  nominalMargin: number;
  marginSigma: number;
  worstCaseMargin: number;
  passProbability: number;
  passPct: number;
  cpk: number;
  targetMet: boolean;
  dominantDrivers: GateDominantDriver[];
};

export type UncertaintyPropagationOptions = {
  /** Output region IDs or `@symbol` references to report (defaults to derived worksheet equations). */
  outputIds?: readonly string[];
  /** Target per-gate yield percentage used for `targetMet` (default `99.73`). */
  targetYieldPct?: number;
  /** Optional explicit Cpk threshold for `targetMet`. */
  targetCpk?: number;
  /** Include 2D Blueprint clearance & envelope gates (default `true`). */
  includeGeometry?: boolean;
  /** Include State-Space & Mission ODE transient gates (default `true`). */
  includeTransient?: boolean;
  /** Evaluate across all saved operating scenarios (default `false`). */
  allScenarios?: boolean;
  /** Optional base-SI numeric overrides applied before propagation. */
  overrides?: Readonly<Record<string, number>>;
};

export type UncertaintyPropagationResult = {
  compiled: boolean;
  elapsedMs: number;
  overallPassProbLowerBound: number;
  overallPassPctApprox: number;
  minCpk: number;
  limitingGateId: string | null;
  outputs: UncertainQuantitySummary[];
  gates: UncertainGateSummary[];
};

export type ParsedToleranceAnnotation = {
  baseText: string;
  sigmaPct?: number;
  sigmaAbs?: number;
  halfWidth?: number;
  halfWidthPct?: number;
  unit?: string;
  distribution?: InputUncertaintyDistribution;
};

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
// High-Precision Standard Normal CDF & Inverse CDF (< 1e-12 accuracy)
// ============================================================================

/** Standard normal cumulative distribution function Phi(z) accurate to < 1e-12
 * across the entire IEEE-754 Float64 domain using Marsaglia's positive-term
 * series for |z| <= 3.5 and Laplace's continued fraction for tails |z| > 3.5. */
export function normalCdf(z: number): number {
  if (Number.isNaN(z)) return NaN;
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  if (z === 0) return 0.5;

  const absZ = Math.abs(z);
  if (absZ > 38) return z > 0 ? 1 : 0;

  const phi = INV_SQRT_2PI * Math.exp(-0.5 * absZ * absZ);

  if (absZ <= 3.5) {
    const z2 = absZ * absZ;
    let term = absZ;
    let sum = absZ;
    for (let k = 3; k <= 99; k += 2) {
      term = (term * z2) / k;
      sum += term;
      if (term <= sum * 1e-16) break;
    }
    const upper = 0.5 + phi * sum;
    return z > 0 ? Math.min(1, upper) : Math.max(0, 1 - upper);
  }

  // Laplace continued fraction for upper tail Q(x) = phi(x) / (x + 1/(x + 2/(x + ...)))
  let cf = 0;
  for (let k = 120; k >= 1; k--) {
    cf = k / (absZ + cf);
  }
  const tail = phi / (absZ + cf);
  return z > 0 ? 1 - tail : tail;
}

// Acklam's rational approximation coefficients for inverse standard normal CDF
const ACKLAM_A = [
  -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
  1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
] as const;
const ACKLAM_B = [
  -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
  6.680131188771972e1, -1.328068155288572e1,
] as const;
const ACKLAM_C = [
  -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
  -2.549732539343734, 4.374664141464968, 2.938163982698783,
] as const;
const ACKLAM_D = [
  7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
  3.754408661907416,
] as const;

/** Inverse standard normal CDF Phi^{-1}(p) using Acklam's rational approximation
 * followed by one Halley refinement step for < 1e-12 accuracy across (0, 1). */
export function normalInvCdf(p: number): number {
  if (Number.isNaN(p) || p < 0 || p > 1) return NaN;
  if (p === 0) return -Infinity;
  if (p === 1) return Infinity;
  if (p === 0.5) return 0;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let x: number;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    x =
      (((((ACKLAM_C[0] * q + ACKLAM_C[1]) * q + ACKLAM_C[2]) * q +
        ACKLAM_C[3]) *
        q +
        ACKLAM_C[4]) *
        q +
        ACKLAM_C[5]) /
      ((((ACKLAM_D[0] * q + ACKLAM_D[1]) * q + ACKLAM_D[2]) * q + ACKLAM_D[3]) *
        q +
        1);
  } else if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    x =
      ((((((ACKLAM_A[0] * r + ACKLAM_A[1]) * r + ACKLAM_A[2]) * r +
        ACKLAM_A[3]) *
        r +
        ACKLAM_A[4]) *
        r +
        ACKLAM_A[5]) *
        q) /
      (((((ACKLAM_B[0] * r + ACKLAM_B[1]) * r + ACKLAM_B[2]) * r +
        ACKLAM_B[3]) *
        r +
        ACKLAM_B[4]) *
        r +
        1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x =
      -(
        ((((ACKLAM_C[0] * q + ACKLAM_C[1]) * q + ACKLAM_C[2]) * q +
          ACKLAM_C[3]) *
          q +
          ACKLAM_C[4]) *
          q +
        ACKLAM_C[5]
      ) /
      ((((ACKLAM_D[0] * q + ACKLAM_D[1]) * q + ACKLAM_D[2]) * q + ACKLAM_D[3]) *
        q +
        1);
  }

  // Halley refinement pushes accuracy from ~1.15e-9 to machine precision
  const err = normalCdf(x) - p;
  const pdf = INV_SQRT_2PI * Math.exp(-0.5 * x * x);
  if (pdf > 1e-300) {
    const u = err / pdf;
    const denom = 1 + 0.5 * x * u;
    if (Math.abs(denom) > 1e-12) {
      x -= u / denom;
    }
  }
  return x;
}

// ============================================================================
// Inline Engineering Tolerance Annotation Parser
// ============================================================================

function normalizeToleranceUnit(raw: string): string {
  return raw
    .trim()
    .replace(/mΩ/g, "mOhm")
    .replace(/kΩ/g, "kOhm")
    .replace(/MΩ/g, "MOhm")
    .replace(/Ω/g, "ohm")
    .replace(/[µμ]/g, "u");
}

function toleranceUnitScale(rawUnit: string): number | null {
  const trimmed = rawUnit.trim();
  if (!trimmed) return 1;
  if (trimmed === "°C" || trimmed === "degC") return 1;
  if (trimmed === "°F" || trimmed === "degF") return 5 / 9;
  const normalized = normalizeToleranceUnit(trimmed);
  try {
    const q = measurementUnit(normalized);
    if (!Number.isFinite(q.value) || q.value <= 0) return null;
    return q.absolute ? 1 : q.value;
  } catch {
    return null;
  }
}

/** Parse inline engineering tolerance annotations such as:
 *   - `"10 mOhm +- 5%"`
 *   - `"10 mOhm ± 5%"`
 *   - `"25 °C +- 3 K"`
 *   - `"1.5 mm ± 0.05 mm"`
 *   - `"R = 10 mOhm ± 2% (1σ)"`
 * Returns `baseText` stripped of the tolerance suffix plus resolved SI/percent
 * tolerance parameters ready for `InputUncertaintySpec`. */
export function parseToleranceAnnotation(
  text: string,
): ParsedToleranceAnnotation {
  const trimmed = text.trim();
  if (!trimmed) return { baseText: "" };

  const match = trimmed.match(
    /^(.*?)(?<![eE])\s*(?:±|\+\/-|\+-)\s*((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*)$/,
  );
  if (!match) return { baseText: trimmed };

  const baseText = match[1].trim();
  const mag = Number(match[2]);
  if (!baseText || !Number.isFinite(mag) || mag < 0) {
    return { baseText: trimmed };
  }

  let tail = match[3].trim();

  // Extract optional trailing qualifier such as `(1σ)`, `(3σ)`, `(normal)`, `(uniform)`, `(interval)`
  let qualifier:
    | "1sigma"
    | "3sigma"
    | "normal"
    | "uniform"
    | "interval"
    | null = null;
  const qualMatch = tail.match(
    /^(.*?)\s*\(?\s*(1\s*[σs]|1\s*sigma|sigma|3\s*[σs]|3\s*sigma|normal|gaussian|uniform|rect|interval|wc|worst-case)\s*\)?$/i,
  );
  if (qualMatch) {
    const qTok = qualMatch[2].toLowerCase().replace(/\s+/g, "");
    if (qTok === "1σ" || qTok === "1s" || qTok === "1sigma" || qTok === "sigma")
      qualifier = "1sigma";
    else if (qTok === "3σ" || qTok === "3s" || qTok === "3sigma")
      qualifier = "3sigma";
    else if (qTok === "normal" || qTok === "gaussian") qualifier = "normal";
    else if (qTok === "uniform" || qTok === "rect") qualifier = "uniform";
    else if (qTok === "interval" || qTok === "wc" || qTok === "worst-case")
      qualifier = "interval";
    tail = qualMatch[1].trim();
  }

  // Percentage tolerance
  if (tail === "%") {
    if (qualifier === "1sigma" || qualifier === "normal") {
      return {
        baseText,
        sigmaPct: mag,
        halfWidthPct: 3 * mag,
        distribution: "normal",
      };
    }
    if (qualifier === "3sigma") {
      return {
        baseText,
        sigmaPct: mag / 3,
        halfWidthPct: mag,
        distribution: "normal",
      };
    }
    if (qualifier === "interval") {
      return {
        baseText,
        sigmaPct: mag,
        halfWidthPct: mag,
        distribution: "interval",
      };
    }
    return {
      baseText,
      halfWidthPct: mag,
      sigmaPct: mag / SQRT_3,
      distribution: "uniform",
    };
  }

  // Absolute unit tolerance (or dimensionless if tail is empty)
  let unitText = tail;
  if (!unitText) {
    // If no explicit tolerance unit, inherit trailing simple unit from baseText if present
    const baseUnitMatch = baseText.match(
      /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s+([A-Za-z°µμΩ][A-Za-z0-9°µμΩ*/^-]*)$/,
    );
    if (baseUnitMatch) {
      const candidate = baseUnitMatch[1];
      if (toleranceUnitScale(candidate) !== null) {
        unitText = candidate;
      }
    }
  }

  const scale = toleranceUnitScale(unitText);
  if (scale === null) {
    return { baseText: trimmed };
  }

  const valSi = mag * scale;
  const unitOut = unitText ? unitText : undefined;

  if (qualifier === "1sigma" || qualifier === "normal") {
    return {
      baseText,
      sigmaAbs: valSi,
      halfWidth: 3 * valSi,
      ...(unitOut ? { unit: unitOut } : {}),
      distribution: "normal",
    };
  }
  if (qualifier === "3sigma") {
    return {
      baseText,
      sigmaAbs: valSi / 3,
      halfWidth: valSi,
      ...(unitOut ? { unit: unitOut } : {}),
      distribution: "normal",
    };
  }
  if (qualifier === "interval") {
    return {
      baseText,
      sigmaAbs: valSi,
      halfWidth: valSi,
      ...(unitOut ? { unit: unitOut } : {}),
      distribution: "interval",
    };
  }
  return {
    baseText,
    halfWidth: valSi,
    sigmaAbs: valSi / SQRT_3,
    ...(unitOut ? { unit: unitOut } : {}),
    distribution: "uniform",
  };
}

// ============================================================================
// Internal Resolution & Compiled Uncertainty Context
// ============================================================================

type ResolvedUncertaintyInput = {
  id: string;
  name: string;
  baseNominal: number;
  isLeaf: boolean;
  spec: InputUncertaintySpec;
  distribution: InputUncertaintyDistribution;
};

type EvaluatedInputNoise = {
  id: string;
  name: string;
  nominal: number;
  sigma: number;
  halfWidth: number;
  distribution: InputUncertaintyDistribution;
};

function validateNonNegFinite(val: number | undefined, field: string): void {
  if (val === undefined) return;
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
    throw Error(
      `Uncertainty field "${field}" must be a non-negative finite number.`,
    );
  }
}

function resolveUncertaintyInputs(
  page: Page,
  projection: Projection,
  specs: readonly InputUncertaintySpec[],
): ResolvedUncertaintyInput[] {
  const seen = new Set<string>();
  const resolved: ResolvedUncertaintyInput[] = [];

  for (const spec of specs) {
    if (!spec || typeof spec.id !== "string" || !spec.id.trim()) {
      throw Error("Each InputUncertaintySpec requires a non-empty id.");
    }
    validateNonNegFinite(spec.sigmaPct, "sigmaPct");
    validateNonNegFinite(spec.sigmaAbs, "sigmaAbs");
    validateNonNegFinite(spec.halfWidth, "halfWidth");
    validateNonNegFinite(spec.halfWidthPct, "halfWidthPct");
    if (
      spec.distribution !== undefined &&
      spec.distribution !== "normal" &&
      spec.distribution !== "uniform" &&
      spec.distribution !== "interval"
    ) {
      throw Error(
        `Unsupported uncertainty distribution "${String(spec.distribution)}". Use "normal", "uniform", or "interval".`,
      );
    }

    const id = resolveSymbolReferenceStrict(page, spec.id);
    if (seen.has(id)) {
      throw Error(
        `Duplicate uncertainty specification for input "${spec.id}" (${id}).`,
      );
    }
    seen.add(id);

    const st = projection.statements.get(id);
    const q = responseQuantity(projection, id);
    if (!st || !q || !Number.isFinite(q.value) || projection.errors.has(id)) {
      throw Error(
        `Uncertainty input "${spec.id}" (${id}) must resolve to an existing finite numeric quantity.`,
      );
    }

    const hasSigma = spec.sigmaAbs !== undefined || spec.sigmaPct !== undefined;
    const hasHalf =
      spec.halfWidth !== undefined || spec.halfWidthPct !== undefined;
    const distribution: InputUncertaintyDistribution =
      spec.distribution ??
      (hasSigma ? "normal" : hasHalf ? "uniform" : "normal");

    const deps = projection.bindings[id];
    const isLeaf = !deps || Object.keys(deps).length === 0;

    resolved.push({
      id,
      name: st.name || page.regions.find((r) => r.id === id)?.label || id,
      baseNominal: q.value,
      isLeaf,
      spec,
      distribution,
    });
  }

  return resolved;
}

function evaluateInputNoise(
  input: ResolvedUncertaintyInput,
  overrides?: Readonly<Record<string, number>>,
): EvaluatedInputNoise {
  const nominal =
    overrides && Number.isFinite(overrides[input.id])
      ? overrides[input.id]
      : input.baseNominal;
  const absNom = Math.abs(nominal);
  const { spec, distribution } = input;

  const explicitSigma =
    spec.sigmaAbs !== undefined
      ? spec.sigmaAbs
      : spec.sigmaPct !== undefined
        ? (spec.sigmaPct / 100) * absNom
        : undefined;
  const explicitHalf =
    spec.halfWidth !== undefined
      ? spec.halfWidth
      : spec.halfWidthPct !== undefined
        ? (spec.halfWidthPct / 100) * absNom
        : undefined;

  let sigma = 0;
  let halfWidth = 0;

  if (explicitSigma !== undefined && explicitHalf !== undefined) {
    sigma = explicitSigma;
    halfWidth = explicitHalf;
  } else if (explicitSigma !== undefined) {
    sigma = explicitSigma;
    if (distribution === "uniform") halfWidth = sigma * SQRT_3;
    else if (distribution === "interval") halfWidth = sigma;
    else halfWidth = 3 * sigma;
  } else if (explicitHalf !== undefined) {
    halfWidth = explicitHalf;
    if (distribution === "normal") sigma = halfWidth / 3;
    else if (distribution === "interval") sigma = halfWidth;
    else sigma = halfWidth / SQRT_3;
  }

  return {
    id: input.id,
    name: input.name,
    nominal,
    sigma,
    halfWidth,
    distribution,
  };
}

function hasLivePanels(
  page: Page,
  includeGeometry: boolean,
  includeTransient: boolean,
): boolean {
  if (!includeGeometry && !includeTransient) return false;
  for (const r of page.regions) {
    if (!r.liveView) continue;
    for (const panel of r.liveView.panels) {
      if (includeGeometry && panel.kind === "blueprint") return true;
      if (includeTransient && panel.kind === "mission") return true;
    }
  }
  return false;
}

type ScenarioUncertaintySlot = {
  id: string;
  label: string;
  page: Page;
  projection: Projection;
  reqIds: string[];
  reqMeta: Map<
    string,
    {
      subjectId: string;
      relation: "<=" | ">=" | "<" | ">";
      label: string;
      unit: string;
      boundHasDeps: boolean;
    }
  >;
  kernel: CompiledDagKernel | null;
  closures: ReturnType<typeof compileSizingClosures>;
  fallbackSolver: ReturnType<typeof worksheetProjection.studySolver> | null;
};

type CompiledUncertaintyEngine = {
  baseProjection: Projection;
  resolvedInputs: ResolvedUncertaintyInput[];
  outputIds: string[];
  outputMeta: Map<string, { name: string; unit: string }>;
  primarySlot: ScenarioUncertaintySlot;
  slots: ScenarioUncertaintySlot[];
  nonWorksheetEvaluator: UnifiedSystemEvaluator | null;
  compiled: boolean;
  evaluate: (
    overrides: Readonly<Record<string, number>> | undefined,
    targetYieldPct: number,
    targetCpk: number | undefined,
    includeOutputs: boolean,
  ) => UncertaintyPropagationResult;
  evaluatePointGates: (
    overrides: Readonly<Record<string, number>>,
  ) => { id: string; pass: boolean }[];
};

function buildOutputMeta(
  page: Page,
  p: Projection,
  id: string,
): { name: string; unit: string } {
  const st = p.statements.get(id);
  const q = responseQuantity(p, id);
  const name = st?.name || page.regions.find((r) => r.id === id)?.label || id;
  if (!q) return { name, unit: "" };
  const ul = q.absolute ? "K" : unitLabel(q);
  return { name, unit: ul === "1" ? "" : ul };
}

function finiteCpk(nominalMargin: number, marginSigma: number): number {
  if (marginSigma > 1e-15) {
    return nominalMargin / (3 * marginSigma);
  }
  if (nominalMargin > 1e-12) return 99;
  if (nominalMargin < -1e-9) return -99;
  return 0;
}

function createCompiledUncertaintyEngine(
  page: Page,
  specs: readonly InputUncertaintySpec[],
  options: {
    outputIds?: readonly string[];
    includeGeometry: boolean;
    includeTransient: boolean;
    allScenarios: boolean;
    extraSweptIds?: ReadonlySet<string>;
  },
): CompiledUncertaintyEngine {
  const baseProjection = project(page);
  const resolvedInputs = resolveUncertaintyInputs(page, baseProjection, specs);
  const allLeafUncertain = resolvedInputs.every((u) => u.isLeaf);

  // Resolve requested output IDs (default to derived worksheet equations)
  let outputIds: string[];
  if (options.outputIds && options.outputIds.length > 0) {
    outputIds = [
      ...new Set(
        options.outputIds.map((ref) => resolveSymbolReferenceStrict(page, ref)),
      ),
    ];
    for (const oid of outputIds) {
      const q = responseQuantity(baseProjection, oid);
      if (!q || !Number.isFinite(q.value) || baseProjection.errors.has(oid)) {
        throw Error(
          `Uncertainty output "${oid}" must be an existing finite numeric quantity.`,
        );
      }
    }
  } else {
    const eqIds = page.regions
      .filter(
        (r) =>
          baseProjection.kinds[r.id] === "equation" &&
          !baseProjection.errors.has(r.id) &&
          Number.isFinite(responseQuantity(baseProjection, r.id)?.value ?? NaN),
      )
      .map((r) => r.id);
    outputIds =
      eqIds.length > 0
        ? eqIds
        : page.regions
            .filter(
              (r) =>
                baseProjection.kinds[r.id] === "quantity" &&
                !baseProjection.errors.has(r.id) &&
                Number.isFinite(
                  responseQuantity(baseProjection, r.id)?.value ?? NaN,
                ),
            )
            .map((r) => r.id);
  }

  const outputMeta = new Map<string, { name: string; unit: string }>();
  for (const oid of outputIds) {
    outputMeta.set(oid, buildOutputMeta(page, baseProjection, oid));
  }

  const useAllScenarios = options.allScenarios && page.contexts.length > 1;
  const activeCtx =
    page.contexts.find((c) => c.id === page.active) ?? page.contexts[0];
  const targetContexts = useAllScenarios ? page.contexts : [activeCtx];

  const sweptIds = new Set<string>();
  for (const u of resolvedInputs) sweptIds.add(u.id);
  if (options.extraSweptIds) {
    for (const id of options.extraSweptIds) sweptIds.add(id);
  }

  const slots: ScenarioUncertaintySlot[] = [];
  let allCompiled = allLeafUncertain;

  for (let idx = 0; idx < targetContexts.length; idx++) {
    const ctx = targetContexts[idx];
    const isPrimary = ctx.id === activeCtx.id;
    const cPage = isPrimary ? page : scenarioPage(page, ctx.id);
    const p = isPrimary ? baseProjection : project(cPage);

    const reqIds = cPage.regions
      .filter((r) => p.kinds[r.id] === "constraint" && !p.errors.has(r.id))
      .map((r) => r.id);

    const reqMeta = new Map<
      string,
      {
        subjectId: string;
        relation: "<=" | ">=" | "<" | ">";
        label: string;
        unit: string;
        boundHasDeps: boolean;
      }
    >();
    const subjectIds: string[] = [];

    for (const rid of reqIds) {
      const st = p.statements.get(rid);
      if (
        !st ||
        (st.relation !== "<=" &&
          st.relation !== ">=" &&
          st.relation !== "<" &&
          st.relation !== ">")
      ) {
        continue;
      }
      const subjectId = p.bindings[rid]?.[st.name] ?? p.sources[st.name]?.[0];
      if (!subjectId) continue;
      subjectIds.push(subjectId);
      const boundQ = p.solved.constraints.get(rid)?.bound;
      const ul = boundQ ? (boundQ.absolute ? "K" : unitLabel(boundQ)) : "";
      const rowBindings = p.bindings[rid] ?? {};
      const boundHasDeps = Object.keys(rowBindings).some((k) => k !== st.name);
      reqMeta.set(rid, {
        subjectId,
        relation: st.relation,
        label: p.texts[rid] || st.name || rid,
        unit: ul === "1" ? "" : ul,
        boundHasDeps,
      });
    }

    const targetsForSlot = isPrimary
      ? [...new Set([...outputIds, ...subjectIds])]
      : [...new Set(subjectIds)];

    const closures = compileSizingClosures(cPage, p, sweptIds);
    const kernel =
      allLeafUncertain && (targetsForSlot.length > 0 || reqIds.length > 0)
        ? compileDagKernel(cPage, targetsForSlot, reqIds, sweptIds, p)
        : null;

    if (!kernel && (targetsForSlot.length > 0 || reqIds.length > 0)) {
      allCompiled = false;
    }

    const fallbackSolver =
      !kernel && (targetsForSlot.length > 0 || reqIds.length > 0)
        ? worksheetProjection.studySolver(cPage, [
            ...targetsForSlot,
            ...reqIds,
            ...sweptIds,
            ...closures.map((c) => c.loop.targetId),
          ])
        : null;

    slots.push({
      id: ctx.id,
      label: ctx.label,
      page: cPage,
      projection: p,
      reqIds: reqIds.filter((rid) => reqMeta.has(rid)),
      reqMeta,
      kernel,
      closures,
      fallbackSolver,
    });
  }

  const primarySlot = slots.find((s) => s.id === activeCtx.id) ?? slots[0];

  // Only instantiate unified evaluator when live geometry or transient panels exist
  const needsNonWorksheet = hasLivePanels(
    page,
    options.includeGeometry,
    options.includeTransient,
  );
  const nonWorksheetEvaluator = needsNonWorksheet
    ? createUnifiedEvaluator(page, {
        includeGeometry: options.includeGeometry,
        includeTransient: options.includeTransient,
        allScenarios: useAllScenarios,
        requirementIds: [], // Worksheet gates are handled directly by compiled autodiff slots
        sweptIds,
      })
    : null;

  const evalFallbackSlot = (
    slot: ScenarioUncertaintySlot,
    ov: Readonly<Record<string, number>>,
  ) => {
    const p = slot.projection;
    const qOverrides: Record<string, Quantity> = {};
    for (const [id, val] of Object.entries(ov)) {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (st && q && Number.isFinite(val)) {
        qOverrides[st.name] = { ...q, value: val };
      }
    }
    return slot.closures.length
      ? convergeSizingClosures(slot.closures, qOverrides, slot.fallbackSolver!)
          .result
      : Object.keys(qOverrides).length > 0
        ? slot.fallbackSolver!(qOverrides)
        : p.solved;
  };

  const evaluate = (
    overrides: Readonly<Record<string, number>> | undefined,
    targetYieldPct: number,
    targetCpk: number | undefined,
    includeOutputs: boolean,
  ): UncertaintyPropagationResult => {
    const t0 = performance.now();
    const baseOv: Record<string, number> = overrides ? { ...overrides } : {};
    const noises = resolvedInputs.map((u) => evaluateInputNoise(u, baseOv));
    const uncertainIds = noises.map((u) => u.id);

    const outputs: UncertainQuantitySummary[] = [];
    const gates: UncertainGateSummary[] = [];

    // Helper to build UncertainQuantitySummary from (nominal, partials)
    const buildQtySummary = (
      id: string,
      nominal: number,
      partials: Record<string, number>,
    ): UncertainQuantitySummary => {
      const meta =
        outputMeta.get(id) ?? buildOutputMeta(page, baseProjection, id);
      let varSum = 0;
      let affineHalf = 0;
      const rawTerms: {
        inputId: string;
        inputName: string;
        sensitivity: number;
        sigmaContribution: number;
        variance: number;
      }[] = [];

      for (let i = 0; i < noises.length; i++) {
        const u = noises[i];
        const g = partials[u.id] ?? 0;
        const sens = Number.isFinite(g) ? g : 0;
        const sigContrib = Math.abs(sens) * u.sigma;
        const variance = sigContrib * sigContrib;
        varSum += variance;
        affineHalf += Math.abs(sens) * u.halfWidth;
        rawTerms.push({
          inputId: u.id,
          inputName: u.name,
          sensitivity: sens,
          sigmaContribution: sigContrib,
          variance,
        });
      }

      const sigma = Math.sqrt(varSum);
      const relSigmaPct =
        Number.isFinite(nominal) && Math.abs(nominal) > 1e-12
          ? (sigma / Math.abs(nominal)) * 100
          : 0;
      const varianceBreakdown: VarianceContribution[] = rawTerms
        .map((t) => ({
          inputId: t.inputId,
          inputName: t.inputName,
          sensitivity: t.sensitivity,
          sigmaContribution: t.sigmaContribution,
          varianceSharePct: varSum > 0 ? (t.variance / varSum) * 100 : 0,
        }))
        .sort(
          (a, b) =>
            b.varianceSharePct - a.varianceSharePct ||
            a.inputId.localeCompare(b.inputId),
        );

      return {
        id,
        name: meta.name,
        unit: meta.unit,
        nominal,
        sigma,
        relSigmaPct,
        intervalLow: nominal - affineHalf,
        intervalHigh: nominal + affineHalf,
        varianceBreakdown,
      };
    };

    // Helper to build UncertainGateSummary from (nominalMargin, marginPartials)
    const buildGateSummary = (
      id: string,
      label: string,
      domain: UnifiedGateDomain,
      nominalMargin: number,
      marginPartials: Record<string, number>,
    ): UncertainGateSummary => {
      let varSum = 0;
      let affineHalf = 0;
      const rawTerms: {
        inputId: string;
        inputName: string;
        variance: number;
      }[] = [];

      for (let i = 0; i < noises.length; i++) {
        const u = noises[i];
        const g = marginPartials[u.id] ?? 0;
        const sens = Number.isFinite(g) ? g : 0;
        const sigContrib = Math.abs(sens) * u.sigma;
        const variance = sigContrib * sigContrib;
        varSum += variance;
        affineHalf += Math.abs(sens) * u.halfWidth;
        rawTerms.push({
          inputId: u.id,
          inputName: u.name,
          variance,
        });
      }

      const marginSigma = Math.sqrt(varSum);
      const worstCaseMargin = nominalMargin - affineHalf;
      const passProbability = !Number.isFinite(nominalMargin)
        ? 0
        : marginSigma > 1e-15
          ? normalCdf(nominalMargin / marginSigma)
          : nominalMargin >= -1e-9
            ? 1
            : 0;
      const passPct = passProbability * 100;
      const cpk = Number.isFinite(nominalMargin)
        ? finiteCpk(nominalMargin, marginSigma)
        : -99;
      const targetMet =
        passPct >= targetYieldPct - 1e-9 &&
        (targetCpk === undefined || cpk >= targetCpk - 1e-9);

      const dominantDrivers: GateDominantDriver[] = rawTerms
        .map((t) => ({
          inputId: t.inputId,
          inputName: t.inputName,
          varianceSharePct: varSum > 0 ? (t.variance / varSum) * 100 : 0,
        }))
        .filter((d) => d.varianceSharePct > 1e-9)
        .sort(
          (a, b) =>
            b.varianceSharePct - a.varianceSharePct ||
            a.inputId.localeCompare(b.inputId),
        );

      return {
        id,
        label,
        domain,
        nominalMargin,
        marginSigma,
        worstCaseMargin,
        passProbability,
        passPct,
        cpk,
        targetMet,
        dominantDrivers,
      };
    };

    // 1. Evaluate outputs + worksheet gates across slots
    for (const slot of slots) {
      const isPrimary = slot.id === primarySlot.id;
      const suffix = slots.length > 1 ? `@${slot.id}` : "";

      if (slot.kernel) {
        const gradCache = new Map<
          string,
          { value: number; partials: Record<string, number>; diverged: boolean }
        >();
        const getGrad = (id: string) => {
          let hit = gradCache.get(id);
          if (!hit) {
            hit = slot.kernel!.gradient(baseOv, id, uncertainIds);
            gradCache.set(id, hit);
          }
          return hit;
        };

        if (isPrimary && includeOutputs) {
          for (const oid of outputIds) {
            const g = getGrad(oid);
            outputs.push(buildQtySummary(oid, g.value, g.partials));
          }
        }

        for (const rid of slot.reqIds) {
          const meta = slot.reqMeta.get(rid)!;
          const subjGrad = getGrad(meta.subjectId);
          const bndGrad = getGrad(rid);
          const isUpper = meta.relation === "<=" || meta.relation === "<";
          const nominalMargin =
            !subjGrad.diverged &&
            !bndGrad.diverged &&
            Number.isFinite(subjGrad.value) &&
            Number.isFinite(bndGrad.value)
              ? isUpper
                ? bndGrad.value - subjGrad.value
                : subjGrad.value - bndGrad.value
              : -1e3;

          const marginPartials: Record<string, number> = {};
          for (const uid of uncertainIds) {
            const ds = subjGrad.partials[uid] ?? 0;
            const db = meta.boundHasDeps ? (bndGrad.partials[uid] ?? 0) : 0;
            marginPartials[uid] = isUpper ? db - ds : ds - db;
          }

          gates.push(
            buildGateSummary(
              `ws:${rid}${suffix}`,
              meta.label,
              "worksheet",
              nominalMargin,
              marginPartials,
            ),
          );
        }
      } else if (slot.fallbackSolver) {
        // Central finite-difference fallback for uncompiled worksheet rows
        const p = slot.projection;
        const baseSolved = evalFallbackSlot(slot, baseOv);
        const readVal = (solved: typeof baseSolved, id: string): number => {
          const st = p.statements.get(id);
          const q = st ? solved.values.get(st.name) : undefined;
          return q && Number.isFinite(q.value) ? q.value : NaN;
        };
        const readMargin = (solved: typeof baseSolved, rid: string): number => {
          const meta = slot.reqMeta.get(rid)!;
          const st = p.statements.get(rid);
          const c = solved.constraints.get(rid);
          const actual = st ? solved.values.get(st.name) : undefined;
          if (!c || !actual) return -1e3;
          return meta.relation === "<=" || meta.relation === "<"
            ? c.bound.value - actual.value
            : actual.value - c.bound.value;
        };

        const perturbed: {
          uid: string;
          denom: number;
          plus: typeof baseSolved;
          minus: typeof baseSolved;
        }[] = [];

        for (const u of noises) {
          const dx = 1e-6 * Math.max(1e-3, Math.abs(u.nominal));
          const plus = evalFallbackSlot(slot, {
            ...baseOv,
            [u.id]: u.nominal + dx,
          });
          const minus = evalFallbackSlot(slot, {
            ...baseOv,
            [u.id]: u.nominal - dx,
          });
          perturbed.push({ uid: u.id, denom: 2 * dx, plus, minus });
        }

        if (isPrimary && includeOutputs) {
          for (const oid of outputIds) {
            const nom = readVal(baseSolved, oid);
            const partials: Record<string, number> = {};
            for (const pt of perturbed) {
              const vp = readVal(pt.plus, oid);
              const vm = readVal(pt.minus, oid);
              partials[pt.uid] =
                Number.isFinite(vp) && Number.isFinite(vm)
                  ? (vp - vm) / pt.denom
                  : 0;
            }
            outputs.push(buildQtySummary(oid, nom, partials));
          }
        }

        for (const rid of slot.reqIds) {
          const meta = slot.reqMeta.get(rid)!;
          const nomMargin = readMargin(baseSolved, rid);
          const marginPartials: Record<string, number> = {};
          for (const pt of perturbed) {
            const mp = readMargin(pt.plus, rid);
            const mm = readMargin(pt.minus, rid);
            marginPartials[pt.uid] =
              Number.isFinite(mp) && Number.isFinite(mm)
                ? (mp - mm) / pt.denom
                : 0;
          }
          gates.push(
            buildGateSummary(
              `ws:${rid}${suffix}`,
              meta.label,
              "worksheet",
              nomMargin,
              marginPartials,
            ),
          );
        }
      }
    }

    // 2. Evaluate non-worksheet gates (2D Blueprint geometry + State-Space / Mission ODE)
    if (nonWorksheetEvaluator) {
      const baseEv = nonWorksheetEvaluator.evaluate(baseOv);
      const nonWsGates = baseEv.gates.filter((g) => g.domain !== "worksheet");
      if (nonWsGates.length > 0) {
        const pertMaps: {
          uid: string;
          denom: number;
          plus: Map<string, number>;
          minus: Map<string, number>;
        }[] = [];

        for (const u of noises) {
          const dx = Math.max(
            1e-4 * Math.max(1e-3, Math.abs(u.nominal)),
            1e-2 * Math.max(u.sigma, u.halfWidth),
          );
          const evP = nonWorksheetEvaluator.evaluate({
            ...baseOv,
            [u.id]: u.nominal + dx,
          });
          const evM = nonWorksheetEvaluator.evaluate({
            ...baseOv,
            [u.id]: u.nominal - dx,
          });
          pertMaps.push({
            uid: u.id,
            denom: 2 * dx,
            plus: new Map(evP.gates.map((g) => [g.id, g.margin])),
            minus: new Map(evM.gates.map((g) => [g.id, g.margin])),
          });
        }

        for (const g of nonWsGates) {
          const marginPartials: Record<string, number> = {};
          for (const pm of pertMaps) {
            const mp = pm.plus.get(g.id) ?? g.margin;
            const mm = pm.minus.get(g.id) ?? g.margin;
            marginPartials[pm.uid] =
              Number.isFinite(mp) && Number.isFinite(mm)
                ? (mp - mm) / pm.denom
                : 0;
          }
          gates.push(
            buildGateSummary(g.id, g.label, g.domain, g.margin, marginPartials),
          );
        }
      }
    }

    // Aggregate system reliability metrics
    let failProbSum = 0;
    let indepProd = 1;
    let minCpk = gates.length > 0 ? Infinity : 99;
    let limitingGateId: string | null = null;
    let worstPassProb = Infinity;
    let worstCpkForTie = Infinity;
    let worstNomForTie = Infinity;

    for (const g of gates) {
      failProbSum += 1 - g.passProbability;
      indepProd *= g.passProbability;
      if (g.cpk < minCpk) minCpk = g.cpk;
      if (
        g.passProbability < worstPassProb - 1e-12 ||
        (Math.abs(g.passProbability - worstPassProb) <= 1e-12 &&
          (g.cpk < worstCpkForTie - 1e-12 ||
            (Math.abs(g.cpk - worstCpkForTie) <= 1e-12 &&
              g.nominalMargin < worstNomForTie)))
      ) {
        worstPassProb = g.passProbability;
        worstCpkForTie = g.cpk;
        worstNomForTie = g.nominalMargin;
        limitingGateId = g.id;
      }
    }

    const overallPassProbLowerBound =
      gates.length === 0 ? 1 : Math.max(0, Math.min(1, 1 - failProbSum));
    const overallPassPctApprox =
      gates.length === 0 ? 100 : Math.max(0, Math.min(100, indepProd * 100));

    return {
      compiled: allCompiled,
      elapsedMs: performance.now() - t0,
      overallPassProbLowerBound,
      overallPassPctApprox,
      minCpk,
      limitingGateId,
      outputs,
      gates,
    };
  };

  // Fast single-point gate pass/fail check used by Monte Carlo verification
  const evaluatePointGates = (
    ov: Readonly<Record<string, number>>,
  ): { id: string; pass: boolean }[] => {
    const results: { id: string; pass: boolean }[] = [];
    const ovCopy: Record<string, number> = { ...ov };

    for (const slot of slots) {
      const suffix = slots.length > 1 ? `@${slot.id}` : "";
      if (slot.kernel) {
        const res = slot.kernel.evaluate(ovCopy);
        for (const cr of slot.kernel.requirements) {
          if (!slot.reqMeta.has(cr.id)) continue;
          const subj = res.diverged ? NaN : res.regs[cr.subjectReg];
          const bnd = res.diverged ? NaN : res.regs[cr.boundReg];
          const margin =
            Number.isFinite(subj) && Number.isFinite(bnd)
              ? cr.relation === "<=" || cr.relation === "<"
                ? bnd - subj
                : subj - bnd
              : -1;
          results.push({
            id: `ws:${cr.id}${suffix}`,
            pass: !res.diverged && margin >= -1e-9,
          });
        }
      } else if (slot.fallbackSolver) {
        const solved = evalFallbackSlot(slot, ovCopy);
        for (const rid of slot.reqIds) {
          const c = solved.constraints.get(rid);
          results.push({
            id: `ws:${rid}${suffix}`,
            pass: Boolean(c?.pass),
          });
        }
      }
    }

    if (nonWorksheetEvaluator) {
      const ev = nonWorksheetEvaluator.evaluate(ovCopy);
      for (const g of ev.gates) {
        if (g.domain === "worksheet") continue;
        results.push({ id: g.id, pass: g.pass });
      }
    }

    return results;
  };

  return {
    baseProjection,
    resolvedInputs,
    outputIds,
    outputMeta,
    primarySlot,
    slots,
    nonWorksheetEvaluator,
    compiled: allCompiled,
    evaluate,
    evaluatePointGates,
  };
}

// ============================================================================
// Public Uncertainty Propagation Entrypoint
// ============================================================================

/** Propagate input uncertainties through Manifold's compiled Float64 DAG kernel
 * (exact forward-mode dual-number autodiff) plus any live 2D Blueprint or
 * State-Space / Mission ODE constraints. Computes FOSM standard deviation,
 * Affine Arithmetic worst-case intervals, variance breakdown, Cpk, and yield. */
export function propagateUncertainty(
  page: Page,
  specs: readonly InputUncertaintySpec[],
  options: UncertaintyPropagationOptions = {},
): UncertaintyPropagationResult {
  const targetYieldPct = options.targetYieldPct ?? 99.73;
  if (
    typeof targetYieldPct !== "number" ||
    !Number.isFinite(targetYieldPct) ||
    targetYieldPct <= 0 ||
    targetYieldPct >= 100
  ) {
    throw Error(
      "targetYieldPct must be a finite number strictly between 0 and 100.",
    );
  }
  if (
    options.targetCpk !== undefined &&
    (typeof options.targetCpk !== "number" ||
      !Number.isFinite(options.targetCpk) ||
      options.targetCpk < 0)
  ) {
    throw Error("targetCpk must be a non-negative finite number.");
  }

  const extraSwept = new Set<string>();
  const resolvedOverrides: Record<string, number> = {};
  if (options.overrides) {
    for (const [k, v] of Object.entries(options.overrides)) {
      if (typeof v !== "number" || !Number.isFinite(v)) {
        throw Error(`Override value for "${k}" must be a finite number.`);
      }
      const rid = resolveSymbolReferenceStrict(page, k);
      resolvedOverrides[rid] = v;
      extraSwept.add(rid);
    }
  }

  const engine = createCompiledUncertaintyEngine(page, specs, {
    outputIds: options.outputIds,
    includeGeometry: options.includeGeometry !== false,
    includeTransient: options.includeTransient !== false,
    allScenarios: options.allScenarios === true,
    extraSweptIds: extraSwept,
  });

  return engine.evaluate(
    Object.keys(resolvedOverrides).length > 0 ? resolvedOverrides : undefined,
    targetYieldPct,
    options.targetCpk,
    true,
  );
}

// ============================================================================
// Reliability-Based Design Optimization (RBDO) + Monte Carlo Verification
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
      engine.primarySlot.kernel && engine.primarySlot.kernel.regById.has(objId)
        ? engine.primarySlot.kernel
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
