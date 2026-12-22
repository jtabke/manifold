/** Live Bayesian Parameter Assimilation (MAP + Laplace Posterior) & Structural
 * Discrepancy / Missing-Physics Detector for Manifold scalar engineering models.
 *
 * Assimilates bench telemetry (inline observations or imported CSV dataset
 * regions) into worksheet parameters via damped Gauss-Newton / Levenberg-Marquardt
 * optimization in whitened prior coordinates using exact forward-mode dual-number
 * Jacobians from `compileDagKernel` (with AST finite-difference fallback).
 *
 * After computing the Laplace posterior covariance and 95% credible intervals,
 * projects candidate physical discrepancy bases against the fitted model's
 * Jacobian tangent space (Rao score residualization) to distinguish unmodeled
 * physics (bias, linear, quadratic, cross-interactions, state-dependent thermal
 * runaway feedback) from white measurement noise. */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import { measurementUnit, readCsv } from "./dataSources.ts";
import type { Page } from "./document.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  formatCompactNumber,
  solveDampedLinearSystem,
  solveLinearSystem,
} from "./solverMath.ts";
import { resolveSymbolReferenceStrict } from "./systemDslSymbols.ts";
import { project, worksheetProjection } from "./worksheetProjection.ts";

export type ParameterPriorSpec = {
  /** Region ID or `@symbol` / `subsystem.symbol` reference. */
  id: string;
  /** Prior mean in base SI units (defaults to the current worksheet value). */
  priorMean?: number;
  /** Prior standard deviation in base SI units (must be > 0). */
  priorSigma: number;
  /** Optional lower bound in base SI units. */
  low?: number;
  /** Optional upper bound in base SI units. */
  high?: number;
};

export type BenchObservation = {
  /** Operating-point input values keyed by region ID or `@symbol` reference (in base SI units). */
  inputs: Record<string, number>;
  /** Measured scalar output value (in base SI units). */
  observed: number;
  /** Optional per-observation measurement noise standard deviation (in base SI units). */
  measurementSigma?: number;
};

export type BenchDatasetBinding = {
  /** Region ID of an imported CSV dataset on the page. */
  datasetId: string;
  /** Map of worksheet input region ID or `@symbol` -> CSV column header name. */
  inputColumns: Record<string, string>;
  /** CSV column header name containing the measured output values. */
  outputColumn: string;
  /** Default measurement noise standard deviation for rows in this dataset. */
  measurementSigma?: number;
  /** Optional CSV column header containing per-row measurement noise standard deviations. */
  sigmaColumn?: string;
  /** Optional unit strings per input key or CSV column name (e.g. `"degC"`, `"mA"`). */
  inputUnits?: Record<string, string>;
  /** Optional unit string for the output CSV column (e.g. `"degC"`). */
  outputUnit?: string;
};

export type BayesianAssimilationRequest = {
  /** Target output region ID or `@symbol` reference. */
  outputId: string;
  /** Unknown worksheet parameters to assimilate, each with a Gaussian prior. */
  parameters: readonly ParameterPriorSpec[];
  /** Inline bench observations (operating inputs + measured output). */
  observations?: readonly BenchObservation[];
  /** Optional imported CSV dataset region binding for bench telemetry. */
  dataset?: BenchDatasetBinding;
  /** Default observation noise standard deviation when per-point / dataset sigma is omitted. */
  measurementSigma?: number;
  /** Maximum Levenberg-Marquardt iterations (default 50). */
  maxIterations?: number;
  /** Convergence tolerance on whitened step size (default 1e-9). */
  tolerance?: number;
  /** Optional operating-input region IDs/symbols to inspect in discrepancy analysis. */
  discrepancyInputIds?: readonly string[];
};

export type ParameterPosterior = {
  id: string;
  name: string;
  unit: string;
  priorMean: number;
  priorSigma: number;
  posteriorMean: number;
  posteriorSigma: number;
  credibleInterval95: [number, number];
  uncertaintyReductionPct: number;
  shiftInPriorSigmas: number;
};

export type DiscrepancyFinding = {
  mechanism: string;
  formulaHint: string;
  rSquared: number;
  correlation: number;
  tStatistic: number;
  maxEffect: number;
  significant: boolean;
  diagnosis: string;
};

export type ModelDiscrepancyReport = {
  structuralErrorDetected: boolean;
  explainedVariancePct: number;
  noiseFloorRmse: number;
  findings: DiscrepancyFinding[];
  summary: string;
};

export type BayesianAssimilationResult = {
  converged: boolean;
  iterations: number;
  observationCount: number;
  outputId: string;
  outputName: string;
  outputUnit: string;
  priorRmse: number;
  posteriorRmse: number;
  rmseReductionPct: number;
  posteriors: ParameterPosterior[];
  covarianceMatrix: number[][];
  residuals: {
    index: number;
    predicted: number;
    observed: number;
    residual: number;
    zScore: number;
  }[];
  discrepancy: ModelDiscrepancyReport;
};

export type DiscrepancyInputMeta = {
  id: string;
  name: string;
  unit?: string;
};

export type DiscrepancyAnalysisInput = {
  residuals: readonly number[];
  predicted: readonly number[];
  inputs: readonly Record<string, number>[];
  inputMeta: readonly DiscrepancyInputMeta[];
  outputName: string;
  outputUnit?: string;
  measurementSigmas: readonly number[];
  /** Optional M×P model Jacobian ∂f/∂θ at the MAP estimate for exact post-assimilation
   * Rao score projection of candidate basis features. */
  jacobian?: readonly (readonly number[])[];
};

const MAX_PARAMETERS = 32;
const Z_95 = 1.96;
const DISCREPANCY_R2_THRESHOLD = 0.45;
const DISCREPANCY_T_THRESHOLD = 3.0;
const NOISE_FLOOR_MULTIPLIER = 1.2;

type ResolvedParameter = {
  id: string;
  name: string;
  unit: string;
  priorMean: number;
  priorSigma: number;
  low?: number;
  high?: number;
};

type ResolvedObservation = {
  inputs: Record<string, number>;
  observed: number;
  sigma: number;
};

function canonicalUnitLabel(q: Quantity): string {
  const ul = q.absolute ? "K" : unitLabel(q);
  return ul === "1" ? "" : ul;
}

function clampParam(value: number, low?: number, high?: number): number {
  let out = value;
  if (low !== undefined && out < low) out = low;
  if (high !== undefined && out > high) out = high;
  return out;
}

function convertCsvValue(rawValue: number, unit?: string): number {
  if (!unit || !unit.trim()) return rawValue;
  const one = measurementUnit(unit.trim());
  return one.absolute ? rawValue + (one.value - 1) : rawValue * one.value;
}

function convertCsvDelta(rawDelta: number, unit?: string): number {
  if (!unit || !unit.trim()) return rawDelta;
  const one = measurementUnit(unit.trim());
  return one.absolute ? rawDelta : rawDelta * one.value;
}

function parseStrictFiniteNumber(raw: string, context: string): number {
  const trimmed = raw.trim();
  if (!trimmed) throw Error(`Missing numeric value for ${context}.`);
  const val = Number(trimmed);
  if (!Number.isFinite(val)) {
    throw Error(`Invalid non-finite numeric value "${raw}" for ${context}.`);
  }
  return val;
}

function computeRmse(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < values.length; i++) {
    sumSq += values[i] * values[i];
  }
  return Math.sqrt(sumSq / values.length);
}

function sampleStd(values: readonly number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += values[i];
  mean /= n;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / (n - 1));
}

function vectorNorm(v: readonly number[]): number {
  let sumSq = 0;
  for (let i = 0; i < v.length; i++) sumSq += v[i] * v[i];
  return Math.sqrt(sumSq);
}

/** Build an orthonormal basis for the column space of weighted Jacobian `W^(1/2) J`
 * via Modified Gram-Schmidt with rank-deficiency pruning. */
function buildJacobianOrthonormalBasis(
  jacobian: readonly (readonly number[])[],
  weights: readonly number[],
): number[][] {
  const m = jacobian.length;
  if (m === 0) return [];
  const p = jacobian[0]?.length ?? 0;
  if (p === 0) return [];
  const basis: number[][] = [];
  for (let col = 0; col < p; col++) {
    const v = new Array<number>(m);
    for (let k = 0; k < m; k++) {
      v[k] = jacobian[k][col] * weights[k];
    }
    const origNorm = vectorNorm(v);
    if (!Number.isFinite(origNorm) || origNorm < 1e-15) continue;
    for (const q of basis) {
      let dot = 0;
      for (let k = 0; k < m; k++) dot += v[k] * q[k];
      for (let k = 0; k < m; k++) v[k] -= dot * q[k];
    }
    const residualNorm = vectorNorm(v);
    if (residualNorm > 1e-10 * origNorm) {
      for (let k = 0; k < m; k++) v[k] /= residualNorm;
      basis.push(v);
    }
  }
  return basis;
}

/** Project a candidate feature vector orthogonal to the fitted model Jacobian
 * column space (in the `1/sigma` observation metric), returning `null` if the
 * feature is already spanned by the fitted parameters. */
function projectOutJacobian(
  feature: readonly number[],
  basis: readonly (readonly number[])[],
  weights: readonly number[],
): number[] | null {
  const m = feature.length;
  if (basis.length === 0) return [...feature];
  const wFeat = new Array<number>(m);
  for (let k = 0; k < m; k++) wFeat[k] = feature[k] * weights[k];
  const origNorm = vectorNorm(wFeat);
  if (!Number.isFinite(origNorm) || origNorm < 1e-15) return null;
  for (const q of basis) {
    let dot = 0;
    for (let k = 0; k < m; k++) dot += wFeat[k] * q[k];
    for (let k = 0; k < m; k++) wFeat[k] -= dot * q[k];
  }
  const projNorm = vectorNorm(wFeat);
  if (!Number.isFinite(projNorm) || projNorm < 1e-7 * origNorm) return null;
  const out = new Array<number>(m);
  for (let k = 0; k < m; k++) {
    out[k] = weights[k] > 0 ? wFeat[k] / weights[k] : wFeat[k];
  }
  return out;
}

type RegressionStats = {
  correlation: number;
  rSquared: number;
  tStatistic: number;
  maxEffect: number;
};

function computeFeatureRegression(
  feature: readonly number[],
  residuals: readonly number[],
): RegressionStats | null {
  const n = residuals.length;
  if (n < 3 || feature.length !== n) return null;
  let meanX = 0;
  let meanY = 0;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(feature[i]) || !Number.isFinite(residuals[i])) {
      return null;
    }
    meanX += feature[i];
    meanY += residuals[i];
  }
  meanX /= n;
  meanY /= n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = feature[i] - meanX;
    const dy = residuals[i] - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx < 1e-24 || syy < 1e-24) return null;

  const rawR = sxy / Math.sqrt(sxx * syy);
  const correlation = Math.max(-1, Math.min(1, rawR));
  const rSquared = correlation * correlation;
  const denom = 1 - rSquared;
  const tStatistic =
    denom <= 1e-15
      ? Math.sign(correlation || 1) * 1e6
      : correlation * Math.sqrt((n - 2) / denom);

  const slope = sxy / sxx;
  let maxEffect = 0;
  for (let i = 0; i < n; i++) {
    const fitted = meanY + slope * (feature[i] - meanX);
    const absEff = Math.abs(fitted);
    if (absEff > maxEffect) maxEffect = absEff;
  }

  return { correlation, rSquared, tStatistic, maxEffect };
}

function hasVariation(values: readonly number[]): boolean {
  if (values.length < 2) return false;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) return false;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const scale = Math.max(1, Math.abs(min), Math.abs(max));
  return max - min > 1e-9 * scale;
}

/** Analyze post-assimilation residuals against a physical basis library (bias,
 * linear, quadratic, pairwise cross-terms, and state-dependent feedback) to
 * diagnose unmodeled physics vs. random sensor noise. */
export function detectModelDiscrepancy(
  input: DiscrepancyAnalysisInput,
): ModelDiscrepancyReport {
  const {
    residuals,
    predicted,
    inputs,
    inputMeta,
    outputName,
    outputUnit = "",
    measurementSigmas,
    jacobian,
  } = input;
  const n = residuals.length;
  const unitSuffix = outputUnit ? ` ${outputUnit}` : "";
  const noiseFloorRmse = computeRmse(measurementSigmas);
  const residualRmse = computeRmse(residuals);

  if (n < 4) {
    return {
      structuralErrorDetected: false,
      explainedVariancePct: 0,
      noiseFloorRmse,
      findings: [],
      summary: `Only ${n} bench observation(s) available; at least 4 observations are required to distinguish unmodeled physics from measurement noise.`,
    };
  }

  const exceedsNoiseFloor =
    noiseFloorRmse > 0
      ? residualRmse > NOISE_FLOOR_MULTIPLIER * noiseFloorRmse
      : residualRmse > 1e-12;

  const weights = measurementSigmas.map((s) =>
    Number.isFinite(s) && s > 0 ? 1 / s : 1,
  );
  const jBasis =
    jacobian && jacobian.length === n
      ? buildJacobianOrthonormalBasis(jacobian, weights)
      : [];

  const findings: DiscrepancyFinding[] = [];

  // 1. Constant bias (systematic offset)
  {
    let meanR = 0;
    for (let i = 0; i < n; i++) meanR += residuals[i];
    meanR /= n;
    const sdR = sampleStd(residuals);
    const rmsSq = residualRmse * residualRmse;
    const rSquared = rmsSq > 1e-24 ? Math.min(1, (meanR * meanR) / rmsSq) : 0;
    const correlation =
      residualRmse > 1e-12
        ? Math.max(-1, Math.min(1, meanR / residualRmse))
        : 0;
    const tStatistic =
      sdR > 1e-15
        ? meanR / (sdR / Math.sqrt(n))
        : Math.abs(meanR) > 1e-12
          ? Math.sign(meanR) * 1e6
          : 0;
    const maxEffect = Math.abs(meanR);
    const significant =
      exceedsNoiseFloor &&
      rSquared >= DISCREPANCY_R2_THRESHOLD &&
      Math.abs(tStatistic) >= DISCREPANCY_T_THRESHOLD;
    const sign = meanR >= 0 ? "+" : "-";
    findings.push({
      mechanism: "constant_bias",
      formulaHint: `${sign} ${formatCompactNumber(maxEffect)}${unitSuffix}`,
      rSquared,
      correlation,
      tStatistic,
      maxEffect,
      significant,
      diagnosis: `Systematic constant offset of ${sign}${formatCompactNumber(maxEffect)}${unitSuffix} (R²=${formatCompactNumber(rSquared * 100)}%, t=${formatCompactNumber(tStatistic)}) — check sensor zero calibration, fixed baseline loss, or ambient reference offset.`,
    });
  }

  // Extract operating input vectors that actually vary across observations
  const activeInputs: { meta: DiscrepancyInputMeta; values: number[] }[] = [];
  for (const meta of inputMeta) {
    const vals = new Array<number>(n);
    let ok = true;
    for (let k = 0; k < n; k++) {
      const v = inputs[k]?.[meta.id];
      if (typeof v !== "number" || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      vals[k] = v;
    }
    if (ok && hasVariation(vals)) {
      activeInputs.push({ meta, values: vals });
    }
  }

  const predVaries = hasVariation(predicted);

  const testBasis = (
    mechanism: string,
    formulaHint: string,
    rawFeature: readonly number[],
    buildDiagnosis: (stats: RegressionStats) => string,
  ) => {
    const projected = projectOutJacobian(rawFeature, jBasis, weights);
    if (!projected) return;
    const stats = computeFeatureRegression(projected, residuals);
    if (!stats) return;
    const significant =
      exceedsNoiseFloor &&
      stats.rSquared >= DISCREPANCY_R2_THRESHOLD &&
      Math.abs(stats.tStatistic) >= DISCREPANCY_T_THRESHOLD;
    findings.push({
      mechanism,
      formulaHint,
      rSquared: stats.rSquared,
      correlation: stats.correlation,
      tStatistic: stats.tStatistic,
      maxEffect: stats.maxEffect,
      significant,
      diagnosis: buildDiagnosis(stats),
    });
  };

  // 2. Linear & Quadratic input terms
  for (const u of activeInputs) {
    testBasis(
      "linear_input",
      `+ c * ${u.meta.name}`,
      u.values,
      (s) =>
        `Residuals scale linearly with ${u.meta.name} (R²=${formatCompactNumber(s.rSquared * 100)}%, t=${formatCompactNumber(s.tStatistic)}, peak ${formatCompactNumber(s.maxEffect)}${unitSuffix}) — unmodeled first-order ${u.meta.name} sensitivity or proportional loss.`,
    );

    const sq = u.values.map((v) => v * v);
    if (hasVariation(sq)) {
      testBasis(
        "quadratic_input",
        `+ c * ${u.meta.name}^2`,
        sq,
        (s) =>
          `Residuals scale quadratically with ${u.meta.name}^2 (R²=${formatCompactNumber(s.rSquared * 100)}%, t=${formatCompactNumber(s.tStatistic)}, peak ${formatCompactNumber(s.maxEffect)}${unitSuffix}) — unmodeled quadratic ${u.meta.name}^2 physics (e.g., ohmic I²R, drag, or second-order dissipation).`,
      );
    }
  }

  // 3. Pairwise cross-interactions u_i * u_j
  for (let i = 0; i < activeInputs.length; i++) {
    for (let j = i + 1; j < activeInputs.length; j++) {
      const ui = activeInputs[i];
      const uj = activeInputs[j];
      const cross = ui.values.map((v, k) => v * uj.values[k]);
      if (hasVariation(cross)) {
        testBasis(
          "cross_interaction",
          `+ c * ${ui.meta.name} * ${uj.meta.name}`,
          cross,
          (s) =>
            `Residuals exhibit bilinear ${ui.meta.name}·${uj.meta.name} coupling (R²=${formatCompactNumber(s.rSquared * 100)}%, t=${formatCompactNumber(s.tStatistic)}, peak ${formatCompactNumber(s.maxEffect)}${unitSuffix}) — missing cross-interaction between ${ui.meta.name} and ${uj.meta.name}.`,
        );
      }
    }
  }

  // 4. State-dependent feedback (u_i * y_pred and u_i^2 * y_pred)
  if (predVaries) {
    for (const u of activeInputs) {
      const linFb = u.values.map((v, k) => v * predicted[k]);
      if (hasVariation(linFb)) {
        testBasis(
          "state_feedback_linear",
          `+ c * ${u.meta.name} * ${outputName}`,
          linFb,
          (s) =>
            `Residuals show linear state-dependent feedback ${u.meta.name}·${outputName} (R²=${formatCompactNumber(s.rSquared * 100)}%, t=${formatCompactNumber(s.tStatistic)}, peak ${formatCompactNumber(s.maxEffect)}${unitSuffix}) — output state feeds back into ${u.meta.name} response.`,
        );
      }

      const quadFb = u.values.map((v, k) => v * v * predicted[k]);
      if (hasVariation(quadFb)) {
        testBasis(
          "state_feedback_quadratic",
          `+ c * ${u.meta.name}^2 * ${outputName}`,
          quadFb,
          (s) =>
            `Residuals show quadratic state-dependent feedback ${u.meta.name}^2·${outputName} (R²=${formatCompactNumber(s.rSquared * 100)}%, t=${formatCompactNumber(s.tStatistic)}, peak ${formatCompactNumber(s.maxEffect)}${unitSuffix}) — classic thermal runaway / temperature-dependent R_ds(on)(T) feedback signature.`,
        );
      }

      // When another swept input shares the same physical unit as the output
      // (e.g. ambient temperature T_amb [K] vs junction temperature T_j [K]),
      // also test differential state feedback u_i^2 * (y_pred - u_ref).
      if (outputUnit) {
        for (const ref of activeInputs) {
          if (ref.meta.id === u.meta.id) continue;
          if (ref.meta.unit !== outputUnit) continue;
          const diffQuadFb = u.values.map(
            (v, k) => v * v * (predicted[k] - ref.values[k]),
          );
          if (hasVariation(diffQuadFb)) {
            testBasis(
              "state_feedback_quadratic",
              `+ c * ${u.meta.name}^2 * (${outputName} - ${ref.meta.name})`,
              diffQuadFb,
              (s) =>
                `Residuals show quadratic self-heating feedback ${u.meta.name}^2·(${outputName} - ${ref.meta.name}) (R²=${formatCompactNumber(s.rSquared * 100)}%, t=${formatCompactNumber(s.tStatistic)}, peak ${formatCompactNumber(s.maxEffect)}${unitSuffix}) — classic thermal runaway / R_ds(on)(T) feedback above ${ref.meta.name}.`,
            );
          }
        }
      }
    }
  }

  findings.sort((a, b) => {
    if (a.significant !== b.significant) return a.significant ? -1 : 1;
    const dr2 = b.rSquared - a.rSquared;
    if (Math.abs(dr2) > 1e-12) return dr2;
    return Math.abs(b.tStatistic) - Math.abs(a.tStatistic);
  });

  const top = findings[0];
  const structuralErrorDetected = Boolean(top?.significant);
  const explainedVariancePct = top
    ? Math.max(0, Math.min(100, top.rSquared * 100))
    : 0;

  let summary: string;
  if (structuralErrorDetected && top) {
    summary = `Structural model discrepancy detected (RMSE ${formatCompactNumber(residualRmse)}${unitSuffix} vs noise floor ${formatCompactNumber(noiseFloorRmse)}${unitSuffix}): dominant unmodeled mechanism ${top.formulaHint} explains ${formatCompactNumber(explainedVariancePct)}% of residual variance (|t|=${formatCompactNumber(Math.abs(top.tStatistic))}, peak ${formatCompactNumber(top.maxEffect)}${unitSuffix}).`;
  } else if (!exceedsNoiseFloor) {
    summary = `Post-assimilation residuals (RMSE ${formatCompactNumber(residualRmse)}${unitSuffix}) are within the expected measurement noise floor (${formatCompactNumber(noiseFloorRmse)}${unitSuffix}); no unmodeled physics detected.`;
  } else {
    summary = `Post-assimilation residuals (RMSE ${formatCompactNumber(residualRmse)}${unitSuffix}) exceed the nominal noise floor (${formatCompactNumber(noiseFloorRmse)}${unitSuffix}), but no tested physical basis cleared significance (max R²=${formatCompactNumber(explainedVariancePct)}%).`;
  }

  return {
    structuralErrorDetected,
    explainedVariancePct,
    noiseFloorRmse,
    findings,
    summary,
  };
}

/** Run live Bayesian MAP parameter assimilation + Laplace posterior uncertainty
 * quantification + structural discrepancy / missing-physics detection on a
 * Manifold worksheet using bench telemetry or an imported CSV dataset. */
export function assimilateBenchTelemetry(
  page: Page,
  req: BayesianAssimilationRequest,
): BayesianAssimilationResult {
  const maxIterations = req.maxIterations ?? 50;
  if (
    !Number.isSafeInteger(maxIterations) ||
    maxIterations < 1 ||
    maxIterations > 500
  ) {
    throw Error("Use an integer maxIterations between 1 and 500.");
  }
  const tolerance = req.tolerance ?? 1e-9;
  if (
    typeof tolerance !== "number" ||
    !Number.isFinite(tolerance) ||
    tolerance <= 0
  ) {
    throw Error("Use a positive finite convergence tolerance.");
  }
  if (
    req.measurementSigma !== undefined &&
    (typeof req.measurementSigma !== "number" ||
      !Number.isFinite(req.measurementSigma) ||
      req.measurementSigma <= 0)
  ) {
    throw Error("Use a positive finite measurementSigma.");
  }

  const proj = project(page);

  // Resolve target output quantity
  const outputId = resolveSymbolReferenceStrict(page, req.outputId);
  const outputStmt = proj.statements.get(outputId);
  const outputQ = responseQuantity(proj, outputId);
  if (
    !outputStmt ||
    outputStmt.relation !== "=" ||
    !outputQ ||
    !Number.isFinite(outputQ.value)
  ) {
    throw Error(
      `Assimilation output "${req.outputId}" must resolve to a valid finite worksheet quantity.`,
    );
  }
  const outputName = outputStmt.name || outputId;
  const outputUnit = canonicalUnitLabel(outputQ);

  // Resolve and validate parameter priors
  if (!Array.isArray(req.parameters) || req.parameters.length === 0) {
    throw Error("Provide at least one parameter prior for assimilation.");
  }
  if (req.parameters.length > MAX_PARAMETERS) {
    throw Error(
      `Bayesian assimilation supports at most ${MAX_PARAMETERS} parameters.`,
    );
  }

  const params: ResolvedParameter[] = [];
  const paramIdSet = new Set<string>();
  const refCache = new Map<string, string>();
  const resolveRef = (ref: string): string => {
    const cached = refCache.get(ref);
    if (cached !== undefined) return cached;
    const id = resolveSymbolReferenceStrict(page, ref);
    refCache.set(ref, id);
    return id;
  };

  for (const spec of req.parameters) {
    const pid = resolveRef(spec.id);
    if (paramIdSet.has(pid)) {
      throw Error(`Duplicate parameter "${spec.id}" (${pid}) in assimilation.`);
    }
    const stmt = proj.statements.get(pid);
    const q = responseQuantity(proj, pid);
    if (!stmt || stmt.relation !== "=" || !q || !Number.isFinite(q.value)) {
      throw Error(
        `Parameter "${spec.id}" must resolve to a valid finite numeric quantity.`,
      );
    }
    if (Object.keys(proj.bindings[pid] ?? {}).length > 0) {
      throw Error(
        `Parameter "${spec.id}" (${stmt.name}) is a derived equation; only independent leaf parameters can be assimilated.`,
      );
    }
    if (
      typeof spec.priorSigma !== "number" ||
      !Number.isFinite(spec.priorSigma) ||
      spec.priorSigma <= 0
    ) {
      throw Error(
        `Parameter "${spec.id}" requires a positive finite priorSigma.`,
      );
    }
    const priorMean = spec.priorMean ?? q.value;
    if (typeof priorMean !== "number" || !Number.isFinite(priorMean)) {
      throw Error(`Parameter "${spec.id}" priorMean must be finite.`);
    }
    if (
      spec.low !== undefined &&
      (typeof spec.low !== "number" || !Number.isFinite(spec.low))
    ) {
      throw Error(`Parameter "${spec.id}" lower bound must be finite.`);
    }
    if (
      spec.high !== undefined &&
      (typeof spec.high !== "number" || !Number.isFinite(spec.high))
    ) {
      throw Error(`Parameter "${spec.id}" upper bound must be finite.`);
    }
    if (
      spec.low !== undefined &&
      spec.high !== undefined &&
      spec.low > spec.high
    ) {
      throw Error(
        `Parameter "${spec.id}" bounds require low <= high (got [${spec.low}, ${spec.high}]).`,
      );
    }
    paramIdSet.add(pid);
    params.push({
      id: pid,
      name: stmt.name || pid,
      unit: canonicalUnitLabel(q),
      priorMean,
      priorSigma: spec.priorSigma,
      ...(spec.low !== undefined ? { low: spec.low } : {}),
      ...(spec.high !== undefined ? { high: spec.high } : {}),
    });
  }

  // Gather observations from inline list and/or imported CSV dataset
  type PendingObs = {
    inputs: Record<string, number>;
    observed: number;
    sigma?: number;
  };
  const pendingObs: PendingObs[] = [];
  const observedInputIds = new Set<string>();

  const validateInputId = (ref: string): string => {
    const id = resolveRef(ref);
    if (paramIdSet.has(id)) {
      throw Error(
        `Observation input "${ref}" (${id}) conflicts with an assimilated parameter.`,
      );
    }
    const stmt = proj.statements.get(id);
    const q = responseQuantity(proj, id);
    if (!stmt || stmt.relation !== "=" || !q || !Number.isFinite(q.value)) {
      throw Error(
        `Observation input "${ref}" must resolve to a valid finite worksheet quantity.`,
      );
    }
    observedInputIds.add(id);
    return id;
  };

  if (req.dataset) {
    const ds = req.dataset;
    const region = page.regions.find((r) => r.id === ds.datasetId);
    if (!region?.data) {
      throw Error(
        `Dataset "${ds.datasetId}" must reference an imported CSV dataset region.`,
      );
    }
    if (
      ds.measurementSigma !== undefined &&
      (typeof ds.measurementSigma !== "number" ||
        !Number.isFinite(ds.measurementSigma) ||
        ds.measurementSigma <= 0)
    ) {
      throw Error("Dataset measurementSigma must be positive and finite.");
    }
    const table = readCsv(region.data);
    const headerIndex = new Map<string, number>();
    for (let c = 0; c < table.headers.length; c++) {
      headerIndex.set(table.headers[c], c);
    }
    const outColIdx = headerIndex.get(ds.outputColumn);
    if (outColIdx === undefined) {
      throw Error(
        `Output column "${ds.outputColumn}" was not found in CSV dataset "${region.data.name}".`,
      );
    }
    let sigmaColIdx: number | undefined;
    if (ds.sigmaColumn !== undefined) {
      sigmaColIdx = headerIndex.get(ds.sigmaColumn);
      if (sigmaColIdx === undefined) {
        throw Error(
          `Sigma column "${ds.sigmaColumn}" was not found in CSV dataset "${region.data.name}".`,
        );
      }
    }

    const inputCols: { inputId: string; colIdx: number; unit?: string }[] = [];
    for (const [inputRef, colName] of Object.entries(ds.inputColumns)) {
      const colIdx = headerIndex.get(colName);
      if (colIdx === undefined) {
        throw Error(
          `Input column "${colName}" was not found in CSV dataset "${region.data.name}".`,
        );
      }
      const inputId = validateInputId(inputRef);
      const unit = ds.inputUnits?.[inputRef] ?? ds.inputUnits?.[colName];
      inputCols.push({ inputId, colIdx, unit });
    }

    for (let rowIdx = 0; rowIdx < table.rows.length; rowIdx++) {
      const row = table.rows[rowIdx];
      const inputs: Record<string, number> = {};
      for (const col of inputCols) {
        const raw = parseStrictFiniteNumber(
          row[col.colIdx],
          `row ${rowIdx + 1} column "${table.headers[col.colIdx]}"`,
        );
        inputs[col.inputId] = convertCsvValue(raw, col.unit);
      }
      const rawOut = parseStrictFiniteNumber(
        row[outColIdx],
        `row ${rowIdx + 1} column "${ds.outputColumn}"`,
      );
      const observed = convertCsvValue(rawOut, ds.outputUnit);

      let sigma = ds.measurementSigma ?? req.measurementSigma;
      if (sigmaColIdx !== undefined) {
        const rawSig = parseStrictFiniteNumber(
          row[sigmaColIdx],
          `row ${rowIdx + 1} column "${ds.sigmaColumn}"`,
        );
        sigma = convertCsvDelta(rawSig, ds.outputUnit);
        if (sigma <= 0) {
          throw Error(
            `Row ${rowIdx + 1} measurement sigma must be positive (got ${sigma}).`,
          );
        }
      }
      pendingObs.push({ inputs, observed, sigma });
    }
  }

  if (req.observations) {
    for (let idx = 0; idx < req.observations.length; idx++) {
      const obs = req.observations[idx];
      if (typeof obs.observed !== "number" || !Number.isFinite(obs.observed)) {
        throw Error(`Observation ${idx} has a non-finite observed value.`);
      }
      if (
        obs.measurementSigma !== undefined &&
        (typeof obs.measurementSigma !== "number" ||
          !Number.isFinite(obs.measurementSigma) ||
          obs.measurementSigma <= 0)
      ) {
        throw Error(
          `Observation ${idx} measurementSigma must be positive and finite.`,
        );
      }
      const inputs: Record<string, number> = {};
      for (const [ref, val] of Object.entries(obs.inputs)) {
        if (typeof val !== "number" || !Number.isFinite(val)) {
          throw Error(`Observation ${idx} input "${ref}" must be finite.`);
        }
        const id = validateInputId(ref);
        inputs[id] = val;
      }
      pendingObs.push({
        inputs,
        observed: obs.observed,
        sigma: obs.measurementSigma ?? req.measurementSigma,
      });
    }
  }

  if (pendingObs.length === 0) {
    throw Error(
      "Provide at least one bench observation or a CSV dataset binding.",
    );
  }

  // Resolve fallback measurement sigma if any observation omitted it
  const obsValues = pendingObs.map((o) => o.observed);
  const fallbackSigma = Math.max(1e-6, 0.05 * sampleStd(obsValues));
  const observations: ResolvedObservation[] = pendingObs.map((o) => ({
    inputs: o.inputs,
    observed: o.observed,
    sigma: o.sigma ?? (fallbackSigma > 0 ? fallbackSigma : 1),
  }));

  const m = observations.length;
  const pCount = params.length;
  const paramIds = params.map((p) => p.id);

  // Compile fast Float64 bytecode kernel (with AST fallback if needed)
  const sweptIds = new Set<string>([...paramIds, ...observedInputIds]);
  const kernel = compileDagKernel(page, [outputId], [], sweptIds, proj);
  const closures = kernel ? [] : compileSizingClosures(page, proj, sweptIds);
  const fallbackSolver = kernel
    ? null
    : worksheetProjection.studySolver(page, [
        outputId,
        ...sweptIds,
        ...closures.map((c) => c.loop.targetId),
      ]);

  const evalScalar = (overrides: Record<string, number>): number => {
    if (kernel) {
      const res = kernel.evaluate(overrides);
      if (res.diverged) return NaN;
      const v = kernel.valueOf(outputId);
      return v !== undefined && Number.isFinite(v) ? v : NaN;
    }
    const qOverrides: Record<string, Quantity> = {};
    for (const [id, val] of Object.entries(overrides)) {
      const st = proj.statements.get(id);
      const q = responseQuantity(proj, id);
      if (st && q && Number.isFinite(val)) {
        qOverrides[st.name] = { ...q, value: val };
      }
    }
    const solved = closures.length
      ? convergeSizingClosures(closures, qOverrides, fallbackSolver!).result
      : fallbackSolver!(qOverrides);
    const qVal = solved.values.get(outputStmt.name);
    return qVal && Number.isFinite(qVal.value) ? qVal.value : NaN;
  };

  const finiteDiffPartial = (
    baseOverrides: Record<string, number>,
    paramIdx: number,
  ): number => {
    const param = params[paramIdx];
    const x = baseOverrides[param.id];
    const h = Math.max(
      1e-7 * Math.max(1, Math.abs(x)),
      1e-6 * param.priorSigma,
    );
    const xPlus =
      param.high !== undefined ? Math.min(param.high, x + h) : x + h;
    const xMinus = param.low !== undefined ? Math.max(param.low, x - h) : x - h;
    const span = xPlus - xMinus;
    if (span <= 1e-15) return 0;

    const ovPlus = { ...baseOverrides, [param.id]: xPlus };
    const ovMinus = { ...baseOverrides, [param.id]: xMinus };
    const fPlus = evalScalar(ovPlus);
    const fMinus = evalScalar(ovMinus);
    if (Number.isFinite(fPlus) && Number.isFinite(fMinus)) {
      return (fPlus - fMinus) / span;
    }
    const f0 = evalScalar(baseOverrides);
    if (Number.isFinite(fPlus) && Number.isFinite(f0) && xPlus !== x) {
      return (fPlus - f0) / (xPlus - x);
    }
    if (Number.isFinite(fMinus) && Number.isFinite(f0) && xMinus !== x) {
      return (f0 - fMinus) / (x - xMinus);
    }
    return NaN;
  };

  const evalValueAndGrad = (
    obsInputs: Record<string, number>,
    theta: readonly number[],
  ): { value: number; grad: number[] } => {
    const overrides: Record<string, number> = { ...obsInputs };
    for (let j = 0; j < pCount; j++) {
      overrides[paramIds[j]] = theta[j];
    }

    if (kernel) {
      const g = kernel.gradient(overrides, outputId, paramIds);
      if (!g.diverged && Number.isFinite(g.value)) {
        const grad = new Array<number>(pCount);
        for (let j = 0; j < pCount; j++) {
          const d = g.partials[paramIds[j]];
          grad[j] = Number.isFinite(d) ? d : finiteDiffPartial(overrides, j);
        }
        return { value: g.value, grad };
      }
    }

    const value = evalScalar(overrides);
    const grad = new Array<number>(pCount);
    for (let j = 0; j < pCount; j++) {
      grad[j] = Number.isFinite(value) ? finiteDiffPartial(overrides, j) : NaN;
    }
    return { value, grad };
  };

  const evalObjectiveOnly = (
    theta: readonly number[],
  ): { loss: number; predicted: number[]; residuals: number[] } | null => {
    const predicted = new Array<number>(m);
    const residuals = new Array<number>(m);
    let dataLoss = 0;
    for (let k = 0; k < m; k++) {
      const obs = observations[k];
      const overrides: Record<string, number> = { ...obs.inputs };
      for (let j = 0; j < pCount; j++) overrides[paramIds[j]] = theta[j];
      const pred = evalScalar(overrides);
      if (!Number.isFinite(pred)) return null;
      predicted[k] = pred;
      const r = obs.observed - pred;
      residuals[k] = r;
      const w = r / obs.sigma;
      dataLoss += 0.5 * w * w;
    }
    let priorLoss = 0;
    for (let j = 0; j < pCount; j++) {
      const zj = (theta[j] - params[j].priorMean) / params[j].priorSigma;
      priorLoss += 0.5 * zj * zj;
    }
    return { loss: dataLoss + priorLoss, predicted, residuals };
  };

  // Baseline evaluation at prior mean
  const priorTheta = params.map((p) => p.priorMean);
  const priorEval = evalObjectiveOnly(priorTheta);
  if (!priorEval) {
    throw Error(
      `Model failed to evaluate cleanly at prior mean for output "${outputName}".`,
    );
  }
  const priorRmse = computeRmse(priorEval.residuals);

  // Initialize parameter vector (clamped to optional bounds)
  let theta = params.map((p) => clampParam(p.priorMean, p.low, p.high));
  let curEval = evalObjectiveOnly(theta);
  if (!curEval) {
    throw Error(
      `Model failed to evaluate cleanly at initial bounded parameters for "${outputName}".`,
    );
  }

  // Damped Gauss-Newton / Levenberg-Marquardt in whitened prior coordinates:
  //   z_j = (theta_j - mu_{0,j}) / sigma_{0,j}
  //   L(z) = 1/2 ||e_tilde(z)||^2 + 1/2 ||z||^2
  //   (J_tilde^T J_tilde + (1 + lambda) I) dz = J_tilde^T e_tilde - z
  let lambda = 0;
  let converged = false;
  let iterations = 0;

  const evalSystemAt = (atTheta: readonly number[]) => {
    const predicted = new Array<number>(m);
    const residuals = new Array<number>(m);
    const rawJ: number[][] = new Array(m);
    const wJ: number[][] = new Array(m);
    const wE = new Array<number>(m);

    for (let k = 0; k < m; k++) {
      const obs = observations[k];
      const { value, grad } = evalValueAndGrad(obs.inputs, atTheta);
      if (!Number.isFinite(value) || grad.some((v) => !Number.isFinite(v))) {
        return null;
      }
      predicted[k] = value;
      const r = obs.observed - value;
      residuals[k] = r;
      rawJ[k] = grad;
      const row = new Array<number>(pCount);
      for (let j = 0; j < pCount; j++) {
        row[j] = (params[j].priorSigma / obs.sigma) * grad[j];
      }
      wJ[k] = row;
      wE[k] = r / obs.sigma;
    }
    return { predicted, residuals, rawJ, wJ, wE };
  };

  for (let iter = 0; iter < maxIterations; iter++) {
    const sys = evalSystemAt(theta);
    if (!sys) break;

    const z = params.map((p, j) => (theta[j] - p.priorMean) / p.priorSigma);
    const negZ = z.map((v) => -v);

    // Check projected optimality condition in whitened coordinates
    const gradZ = new Array<number>(pCount);
    let maxProjGrad = 0;
    for (let j = 0; j < pCount; j++) {
      let g = z[j]; // ∂L/∂z_j = z_j - sum_k wJ[k][j] * wE[k]
      for (let k = 0; k < m; k++) g -= sys.wJ[k][j] * sys.wE[k];
      gradZ[j] = g;
      const atLow =
        params[j].low !== undefined &&
        theta[j] <= params[j].low! + 1e-12 &&
        g > 0;
      const atHigh =
        params[j].high !== undefined &&
        theta[j] >= params[j].high! - 1e-12 &&
        g < 0;
      if (!atLow && !atHigh) {
        maxProjGrad = Math.max(maxProjGrad, Math.abs(g));
      }
    }
    if (maxProjGrad <= tolerance) {
      converged = true;
      break;
    }

    iterations = iter + 1;
    let accepted = false;
    let trialLambda = lambda;

    for (let attempt = 0; attempt < 18; attempt++) {
      const dz = solveDampedLinearSystem(sys.wJ, sys.wE, 1 + trialLambda, negZ);
      if (dz) {
        const nextTheta = new Array<number>(pCount);
        let maxStepZ = 0;
        for (let j = 0; j < pCount; j++) {
          const rawNext =
            params[j].priorMean + (z[j] + dz[j]) * params[j].priorSigma;
          const clamped = clampParam(rawNext, params[j].low, params[j].high);
          nextTheta[j] = clamped;
          const actualDz = Math.abs(clamped - theta[j]) / params[j].priorSigma;
          if (actualDz > maxStepZ) maxStepZ = actualDz;
        }

        if (maxStepZ <= tolerance) {
          theta = nextTheta;
          const nextEv = evalObjectiveOnly(theta);
          if (nextEv) curEval = nextEv;
          converged = true;
          accepted = true;
          break;
        }

        const nextEval = evalObjectiveOnly(nextTheta);
        if (
          nextEval &&
          nextEval.loss <= curEval.loss + 1e-12 * Math.max(1, curEval.loss)
        ) {
          const relImprovement =
            (curEval.loss - nextEval.loss) / Math.max(1, curEval.loss);
          theta = nextTheta;
          curEval = nextEval;
          lambda =
            trialLambda === 0 ? 0 : trialLambda < 1e-7 ? 0 : trialLambda * 0.25;
          accepted = true;
          if (
            maxStepZ < tolerance ||
            (relImprovement < tolerance * tolerance && maxStepZ < 1e-5)
          ) {
            converged = true;
          }
          break;
        }
      }
      trialLambda = trialLambda === 0 ? 1e-3 : trialLambda * 8;
    }

    if (converged) break;
    if (!accepted) {
      // No improving LM step found; consider converged only if projected gradient is small
      converged = maxProjGrad < 1e-5;
      break;
    }
  }

  // Final evaluation & exact Laplace posterior covariance at MAP estimate
  const finalSys = evalSystemAt(theta);
  if (!finalSys) {
    throw Error(
      `Model failed to evaluate Jacobian at MAP solution for "${outputName}".`,
    );
  }

  // Precision matrix in whitened coordinates: H_z = I + J_tilde^T J_tilde
  const Hz: number[][] = Array.from({ length: pCount }, (_, i) => {
    const row = new Array<number>(pCount).fill(0);
    row[i] = 1;
    return row;
  });
  for (let i = 0; i < pCount; i++) {
    for (let j = i; j < pCount; j++) {
      let sum = 0;
      for (let k = 0; k < m; k++) {
        sum += finalSys.wJ[k][i] * finalSys.wJ[k][j];
      }
      Hz[i][j] += sum;
      if (j !== i) Hz[j][i] += sum;
    }
  }

  // Invert H_z via solveLinearSystem column-by-column, then un-whiten:
  //   Sigma_post = D * H_z^{-1} * D, where D = diag(priorSigma)
  const covZ: number[][] = Array.from({ length: pCount }, () =>
    new Array<number>(pCount).fill(0),
  );
  for (let col = 0; col < pCount; col++) {
    const e = new Array<number>(pCount).fill(0);
    e[col] = 1;
    const sol = solveLinearSystem(Hz, e);
    if (!sol) {
      throw Error(
        "Failed to invert Laplace posterior precision matrix (ill-conditioned system).",
      );
    }
    for (let row = 0; row < pCount; row++) {
      covZ[row][col] = sol[row];
    }
  }

  const covarianceMatrix: number[][] = Array.from({ length: pCount }, () =>
    new Array<number>(pCount).fill(0),
  );
  for (let i = 0; i < pCount; i++) {
    for (let j = i; j < pCount; j++) {
      const symZ = 0.5 * (covZ[i][j] + covZ[j][i]);
      const val = params[i].priorSigma * symZ * params[j].priorSigma;
      covarianceMatrix[i][j] = val;
      covarianceMatrix[j][i] = val;
    }
  }

  const posteriors: ParameterPosterior[] = params.map((p, j) => {
    const posteriorMean = theta[j];
    const variance = Math.max(0, covarianceMatrix[j][j]);
    const posteriorSigma = Math.sqrt(variance);
    const halfWidth = Z_95 * posteriorSigma;
    const uncertaintyReductionPct = (1 - posteriorSigma / p.priorSigma) * 100;
    const shiftInPriorSigmas = (posteriorMean - p.priorMean) / p.priorSigma;
    return {
      id: p.id,
      name: p.name,
      unit: p.unit,
      priorMean: p.priorMean,
      priorSigma: p.priorSigma,
      posteriorMean,
      posteriorSigma,
      credibleInterval95: [
        posteriorMean - halfWidth,
        posteriorMean + halfWidth,
      ],
      uncertaintyReductionPct,
      shiftInPriorSigmas,
    };
  });

  const posteriorRmse = computeRmse(finalSys.residuals);
  const rmseReductionPct =
    priorRmse > 1e-15 ? ((priorRmse - posteriorRmse) / priorRmse) * 100 : 0;

  const residuals = finalSys.residuals.map((r, index) => ({
    index,
    predicted: finalSys.predicted[index],
    observed: observations[index].observed,
    residual: r,
    zScore: r / observations[index].sigma,
  }));

  // Resolve metadata for operating inputs inspected by the discrepancy detector
  const discrepancyInputIdList = req.discrepancyInputIds
    ? [...new Set(req.discrepancyInputIds.map((ref) => resolveRef(ref)))]
    : [...observedInputIds];
  const inputMeta: DiscrepancyInputMeta[] = discrepancyInputIdList.map((id) => {
    const st = proj.statements.get(id);
    const q = responseQuantity(proj, id);
    return {
      id,
      name: st?.name || id,
      unit: q ? canonicalUnitLabel(q) : "",
    };
  });

  const discrepancy = detectModelDiscrepancy({
    residuals: finalSys.residuals,
    predicted: finalSys.predicted,
    inputs: observations.map((o) => o.inputs),
    inputMeta,
    outputName,
    outputUnit,
    measurementSigmas: observations.map((o) => o.sigma),
    jacobian: finalSys.rawJ,
  });

  return {
    converged,
    iterations,
    observationCount: m,
    outputId,
    outputName,
    outputUnit,
    priorRmse,
    posteriorRmse,
    rmseReductionPct,
    posteriors,
    covarianceMatrix,
    residuals,
    discrepancy,
  };
}
