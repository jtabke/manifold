/** Compiled Uncertainty & Affine Arithmetic Propagation Core for Manifold.
 *
 * Propagates input uncertainties (Gaussian 1σ, uniform ±a, or affine interval ±Δ)
 * in sub-millisecond time directly over `compiledKernel.ts` forward-mode
 * dual-number autodiff, with seamless finite-difference fallback for
 * uncompiled rows, 2D Parametric Blueprint clearances, and State-Space / Mission
 * ODE transient limits (`unifiedSystem.ts`). */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel, type CompiledDagKernel } from "./compiledKernel.ts";
import { measurementUnit } from "./dataSources.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import { resolveSymbolReferenceStrict } from "./systemDslSymbols.ts";
import {
  createUnifiedEvaluator,
  type UnifiedGateDomain,
} from "./unifiedSystem.ts";
import {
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
  /** Evaluate across all saved operating scenarios (default `true`). */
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
// Internal Resolution & Compiled Uncertainty Context (shared with uncertaintyRbdo)
// ============================================================================

/** @internal */
export type ResolvedUncertaintyInput = {
  id: string;
  name: string;
  baseNominal: number;
  isLeaf: boolean;
  spec: InputUncertaintySpec;
  distribution: InputUncertaintyDistribution;
};

/** @internal */
export type EvaluatedInputNoise = {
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

/** @internal */
export function evaluateInputNoise(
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
  /** Inputs this corner sets itself, with its own nominal value. */
  own: ReadonlyMap<string, number>;
  projection: Projection;
  reqIds: string[];
  reqMeta: Map<
    string,
    {
      subjectId: string;
      relation: "<=" | ">=" | "<" | ">";
      label: string;
      boundHasDeps: boolean;
    }
  >;
  kernel: CompiledDagKernel | null;
  closures: ReturnType<typeof compileSizingClosures>;
  fallbackSolver: ReturnType<typeof worksheetProjection.studySolver> | null;
};

/** @internal */
export type CompiledUncertaintyEngine = {
  resolvedInputs: ResolvedUncertaintyInput[];
  primaryKernel: CompiledDagKernel | null;
  evaluate: (
    overrides: Readonly<Record<string, number>> | undefined,
    targetYieldPct: number,
    targetCpk: number | undefined,
    includeOutputs: boolean,
  ) => UncertaintyPropagationResult;
  /** `design` holds the design values that `ov` scatters around. */
  evaluatePointGates: (
    overrides: Readonly<Record<string, number>>,
    design?: Readonly<Record<string, number>>,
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

/** @internal */
export function createCompiledUncertaintyEngine(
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
      const rowBindings = p.bindings[rid] ?? {};
      const boundHasDeps = Object.keys(rowBindings).some((k) => k !== st.name);
      reqMeta.set(rid, {
        subjectId,
        relation: st.relation,
        label: p.texts[rid] || st.name || rid,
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

    const own = new Map<string, number>();
    if (!isPrimary)
      for (const id of Object.keys({ ...ctx.base, ...ctx.overrides })) {
        const q = responseQuantity(p, id);
        if (q && Number.isFinite(q.value)) own.set(id, q.value);
      }

    slots.push({
      id: ctx.id,
      own,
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
  const needsNonWorksheet =
    !!page.networks?.length ||
    slots.some((s) => s.projection.external) ||
    hasLivePanels(page, options.includeGeometry, options.includeTransient);
  // Worksheet checks come from the slots, except those with no result at all.
  const isExtraGate = (g: { id: string; unresolved?: true }) =>
    !g.id.startsWith("ws:") || !!g.unresolved;

  // A tolerance belongs to the part, so a corner that sets its own value scatters
  // around that value. A design change to such an input does not reach the corner.
  const inputById = new Map(resolvedInputs.map((u) => [u.id, u]));
  const scaleIn = (own: number, id: string, design: number) => {
    const spec = inputById.get(id)?.spec;
    const relative =
      spec?.sigmaPct !== undefined || spec?.halfWidthPct !== undefined;
    return relative && design !== 0 ? Math.abs(own / design) : 1;
  };
  const designValue = (id: string, design: Readonly<Record<string, number>>) =>
    design[id] ?? inputById.get(id)?.baseNominal ?? 0;
  const inSlot = (
    slot: ScenarioUncertaintySlot,
    ov: Readonly<Record<string, number>>,
    design: Readonly<Record<string, number>>,
  ): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [id, value] of Object.entries(ov)) {
      const own = slot.own.get(id);
      if (own === undefined) out[id] = value;
      else if (inputById.has(id)) {
        const at = designValue(id, design);
        out[id] = own + (value - at) * scaleIn(own, id, at);
      }
    }
    return out;
  };
  const cornerInputs = (
    ov: Readonly<Record<string, number>>,
    design: Readonly<Record<string, number>>,
  ) =>
    Object.fromEntries(
      slots
        .filter((s) => s.own.size > 0)
        .map((s) => {
          const seen = inSlot(s, ov, design);
          return [
            s.id,
            Object.fromEntries(
              Object.entries(seen).filter(([id]) => s.own.has(id)),
            ),
          ];
        }),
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
      const slotOv = inSlot(slot, baseOv, baseOv);

      if (slot.kernel) {
        const gradCache = new Map<
          string,
          { value: number; partials: Record<string, number>; diverged: boolean }
        >();
        const getGrad = (id: string) => {
          let hit = gradCache.get(id);
          if (!hit) {
            hit = slot.kernel!.gradient(slotOv, id, uncertainIds);
            // Express a corner's sensitivity per unit of the original scatter.
            for (const [uid, own] of slot.own)
              if (inputById.has(uid) && hit.partials[uid] !== undefined)
                hit.partials[uid] *= scaleIn(
                  own,
                  uid,
                  designValue(uid, baseOv),
                );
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
        const baseSolved = evalFallbackSlot(slot, slotOv);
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
          const at = (value: number) =>
            evalFallbackSlot(
              slot,
              inSlot(slot, { ...baseOv, [u.id]: value }, baseOv),
            );
          const plus = at(u.nominal + dx);
          const minus = at(u.nominal - dx);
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
      const baseEv = nonWorksheetEvaluator.evaluate(
        baseOv,
        cornerInputs(baseOv, baseOv),
      );
      const nonWsGates = baseEv.gates.filter(isExtraGate);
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
          const at = (value: number) => {
            const ov = { ...baseOv, [u.id]: value };
            return nonWorksheetEvaluator.evaluate(ov, cornerInputs(ov, baseOv));
          };
          const evP = at(u.nominal + dx);
          const evM = at(u.nominal - dx);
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
    design: Readonly<Record<string, number>> = {},
  ): { id: string; pass: boolean }[] => {
    const results: { id: string; pass: boolean }[] = [];
    const ovCopy: Record<string, number> = { ...ov };

    for (const slot of slots) {
      const suffix = slots.length > 1 ? `@${slot.id}` : "";
      if (slot.kernel) {
        const res = slot.kernel.evaluate(inSlot(slot, ovCopy, design));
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
        const solved = evalFallbackSlot(slot, inSlot(slot, ovCopy, design));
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
      const ev = nonWorksheetEvaluator.evaluate(
        ovCopy,
        cornerInputs(ovCopy, design),
      );
      for (const g of ev.gates) {
        if (!isExtraGate(g)) continue;
        results.push({ id: g.id, pass: g.pass });
      }
    }

    return results;
  };

  return {
    resolvedInputs,
    primaryKernel: primarySlot.kernel,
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
    allScenarios: options.allScenarios !== false,
    extraSweptIds: extraSwept,
  });

  return engine.evaluate(
    Object.keys(resolvedOverrides).length > 0 ? resolvedOverrides : undefined,
    targetYieldPct,
    options.targetCpk,
    true,
  );
}
