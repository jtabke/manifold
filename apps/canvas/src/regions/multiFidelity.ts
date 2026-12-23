/** Trust-Region Surrogate-Corrected Multi-Fidelity Optimizer (L0 Analytical + L2 Authoritative Oracle).
 *
 * Bridges Manifold's fast analytical L0 models (Float64 compiled DAG kernels & unified
 * multi-domain constraints) with expensive high-fidelity L2 solvers (registered
 * ExternalComputeRegistry adapters such as CadQuery, SPICE/circuit.ac, RK45, FEA,
 * or user-supplied async/sync oracles).
 *
 * Mathematical method:
 * - Fits an augmented Multiquadric or Thin-Plate-Spline (TPS) RBF discrepancy surrogate
 *   `delta_hat(x) = sum_j w_j * phi(||u(x) - u_j||) + c_0 + c^T (u(x) - u_mean)`
 *   in normalized coordinates to observed discrepancies `delta_j = f_L2(x_j) - f_L0(x_j)`
 *   (and identically for L2 constraint margins when present), solved via Tikhonov-damped
 *   normal equations (`solveDampedLinearSystem`).
 * - Executes Trust-Region Model Management (TRMM):
 *   1. Optimizes the surrogate-corrected model `f_corr(x) = f_L0(x) + delta_hat(x)`
 *      inside the box trust region `[x_k - Delta_k, x_k + Delta_k] ∩ [lb, ub]` using
 *      fast deterministic multi-start Halton + box-clamped Nelder-Mead + Hooke-Jeeves
 *      pattern search on cheap L0 evaluations.
 *   2. Evaluates the proposed step `x_trial` ONCE on the authoritative L2 oracle.
 *   3. Computes the exact trust-region agreement ratio
 *      `rho_k = (f_L2(x_k) - f_L2(x_trial)) / (f_corr(x_k) - f_corr(x_trial))`
 *      (with feasibility-first handling for constrained L2 problems).
 *   4. Accepts steps when `rho_k > 0.05` (and L2-feasible), expands `Delta_k` when
 *      `rho_k > 0.75`, shrinks `Delta_k` when `rho_k < 0.25`, appends `(x_trial, delta_trial)`
 *      to the discrepancy surrogate, and repeats until convergence or `maxL2Evaluations`.
 */

import type { Quantity } from "../notebook/math.ts";
import { scientificQuantity } from "../notebook/scientific.ts";
import { compileDagKernel, type CompiledDagKernel } from "./compiledKernel.ts";
import type { Page } from "./document.ts";
import {
  ExternalComputeRegistry,
  type ExternalAdapterSpec,
  type ExternalComputeReceipt,
  type ExternalComputeValue,
} from "./externalCompute.ts";
import { isRoleSolverAdjustable } from "./quantityRoles.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  PRIMES,
  clamp,
  haltonValue,
  isQuantityValue,
  solveDampedLinearSystem,
} from "./solverMath.ts";
import { resolveSymbolReferenceStrict } from "./systemDslSymbols.ts";
import {
  createUnifiedEvaluator,
  type UnifiedSystemEvaluator,
} from "./unifiedSystem.ts";
import {
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

// ---------------------------------------------------------------------------
// Public Types
// ---------------------------------------------------------------------------

export type RbfKernelKind = "multiquadric" | "tps";

export type DiscrepancySample = Readonly<{
  x: readonly number[];
  delta: number;
}>;

export type RbfDiscrepancyOptions = Readonly<{
  kernel?: RbfKernelKind;
  /** Multiquadric shape parameter in normalized coordinates (defaults to adaptive median distance). */
  shapeParam?: number;
  /** Diagonal ridge regularization on the kernel block (defaults to 1e-8). */
  ridge?: number;
  /** Optional coordinate bounds for normalization. Inferred from samples when omitted. */
  bounds?: readonly Readonly<{ min: number; max: number }>[];
}>;

export type RbfDiscrepancyModel = Readonly<{
  predict: (x: readonly number[]) => number;
  maxAbsTrainingError: number;
  meanBias: number;
  sampleCount: number;
  dimension: number;
  kernel: RbfKernelKind;
  shapeParam: number;
}>;

export type MultiFidelityGoal = "minimize" | "maximize";

export type MultiFidelityDesignInput = Readonly<{
  /** Design variable key (Direct mode) or Manifold symbol ref / region ID (Page mode). */
  id: string;
  /** Lower bound (SI units in Page mode; optional when stored in region.quantity.low). */
  min?: number;
  /** Upper bound (SI units in Page mode; optional when stored in region.quantity.high). */
  max?: number;
  /** Optional starting value (defaults to worksheet value in Page mode, else box midpoint). */
  initial?: number;
}>;

export type DirectOracleOutput =
  | number
  | Readonly<{
      objective: number;
      /** Signed constraint margins where `margin >= 0` is feasible and `margin < 0` is violated. */
      constraints?: Readonly<Record<string, number>>;
    }>;

export type MultiFidelityBaseOptions = Readonly<{
  /** Design variables and search bounds. */
  designInputs: readonly MultiFidelityDesignInput[];
  /** Optimization sense (defaults to `"minimize"`). */
  goal?: MultiFidelityGoal;
  /** Maximum authoritative L2 oracle evaluations (defaults to 20). */
  maxL2Evaluations?: number;
  /** Number of initial Halton anchor evaluations in addition to `x0` (defaults to min(d, 2)). */
  initialAnchorPoints?: number;
  /** RBF discrepancy kernel (defaults to `"multiquadric"`). */
  kernel?: RbfKernelKind;
  /** Optional multiquadric shape parameter in normalized coordinates. */
  shapeParam?: number;
  /** Optional diagonal ridge regularization for RBF fitting. */
  ridge?: number;
  /** Initial box trust-region radius in normalized [0, 1] space (defaults to 0.25). */
  initialTrustRegionRadius?: number;
  /** Minimum trust-region radius in normalized space (defaults to 1e-3). */
  minTrustRegionRadius?: number;
  /** Maximum trust-region radius in normalized space (defaults to 0.6). */
  maxTrustRegionRadius?: number;
  /** Convergence step tolerance in normalized space (defaults to 2e-3). */
  tolX?: number;
  /** Convergence relative objective tolerance (defaults to 1e-5). */
  tolF?: number;
  /** Constraint feasibility tolerance on signed margins (defaults to 1e-9). */
  constraintTolerance?: number;
  /** Agreement ratio threshold to accept a feasible step (defaults to 0.05). */
  acceptRatio?: number;
  /** Agreement ratio threshold to expand trust region (defaults to 0.75). */
  expandRatio?: number;
  /** Agreement ratio threshold to shrink trust region (defaults to 0.25). */
  shrinkRatio?: number;
}>;

export type DirectMultiFidelityRequest = MultiFidelityBaseOptions &
  Readonly<{
    /** Fast analytical L0 model (sync). */
    evaluateL0: (
      inputs: Readonly<Record<string, number>>,
    ) => DirectOracleOutput;
    /** Authoritative high-fidelity L2 oracle (sync or async). */
    evaluateL2: (
      inputs: Readonly<Record<string, number>>,
    ) => DirectOracleOutput | Promise<DirectOracleOutput>;
    page?: undefined;
  }>;

export type ExternalComputeL2Constraint = Readonly<{
  /** Scalar output port name on the external L2 adapter. */
  outputPort: string;
  /** Inequality direction (`output <= bound` or `output >= bound`). */
  relation: "<=" | ">=";
  /** Bound value in SI units, or a Manifold symbol ref / region ID on the page. */
  bound: number | string;
  /** Optional matching L0 worksheet constraint region ID or gate ID to model constraint discrepancy. */
  l0ConstraintId?: string;
  /** Optional display label. */
  label?: string;
}>;

export type ExternalComputeL2Config = Readonly<{
  /** Registry hosting the trusted L2 adapter. */
  registry: ExternalComputeRegistry;
  /** Registered adapter ID (e.g. `"cad.solid"`, `"circuit.ac"`, `"materials.beam"`). */
  adapterId: string;
  /** Adapter version (defaults to `"1.0.0"` or sole registered version for `adapterId`). */
  adapterVersion?: string;
  /** Mapping from adapter input port name -> worksheet symbol ref / region ID / designInput id, or static Quantity / number / vector. */
  inputMap: Readonly<
    Record<string, string | Quantity | number | readonly number[]>
  >;
  /** Scalar output port name representing the authoritative L2 objective (in SI `Quantity.value`). */
  outputPort: string;
  /** Optional static options passed to the external adapter. */
  options?: Readonly<Record<string, unknown>>;
  /** Optional authoritative L2 constraints derived from adapter output ports. */
  constraints?: readonly ExternalComputeL2Constraint[];
  /** Explicit human execution approval trust gate. MUST be `true` to invoke external L2 adapter. */
  allowExecution?: boolean;
  /** Optional per-call timeout in milliseconds. */
  timeoutMs?: number;
  /** Optional AbortSignal for cancellation. */
  signal?: AbortSignal;
}>;

export type PageMultiFidelityRequest = MultiFidelityBaseOptions &
  Readonly<{
    /** Manifold worksheet page providing the L0 analytical DAG & constraints. */
    page: Page;
    /** Objective symbol reference (`"mass"`, `"@p_loss"`, `"sub.val"`, or region ID). */
    objective: string;
    /** Authoritative L2 external compute adapter configuration. */
    l2Adapter: ExternalComputeL2Config;
    /** Include live 2D blueprint geometry constraints in L0 (defaults to true). */
    includeGeometry?: boolean;
    /** Include live transient/ODE mission constraints in L0 (defaults to true). */
    includeTransient?: boolean;
    /** Evaluate L0 constraints across all saved page scenarios (defaults to false). */
    allScenarios?: boolean;
    /** Override persisted quantity role locks on design inputs (defaults to false). */
    allowNonDecisionInputs?: boolean;
    evaluateL0?: undefined;
    evaluateL2?: undefined;
  }>;

export type MultiFidelityRequest =
  | DirectMultiFidelityRequest
  | PageMultiFidelityRequest;

export type MultiFidelityIterationRecord = Readonly<{
  iteration: number;
  phase: "initial" | "trust-region" | "poisedness";
  inputs: Readonly<Record<string, number>>;
  l0Value: number;
  l2Value: number;
  predictedL2Value: number;
  discrepancy: number;
  l2Feasible: boolean;
  l2WorstMargin: number;
  rho: number | null;
  accepted: boolean;
  trustRegionRadius: number;
  stepNorm: number;
  reason: string;
}>;

export type MultiFidelitySurrogateSummary = Readonly<{
  kernel: RbfKernelKind;
  sampleCount: number;
  meanBias: number;
  maxAbsTrainingError: number;
  minObservedDiscrepancy: number;
  maxObservedDiscrepancy: number;
  constraintSurrogateCount: number;
}>;

export type MultiFidelityResult = Readonly<{
  converged: boolean;
  goal: MultiFidelityGoal;
  bestInputs: Readonly<Record<string, number>>;
  bestL0Value: number;
  bestL2Value: number;
  initialL2Value: number;
  discrepancyAtOptimum: number;
  bestFeasible: boolean;
  bestL0ConstraintMargins: Readonly<Record<string, number>>;
  bestL2ConstraintMargins: Readonly<Record<string, number>>;
  l0Evaluations: number;
  l2Evaluations: number;
  speedupFactor: number;
  history: readonly MultiFidelityIterationRecord[];
  trustRegionRadius: number;
  surrogateSummary: MultiFidelitySurrogateSummary;
  receipts?: readonly ExternalComputeReceipt[];
  elapsedMs: number;
}>;

// ---------------------------------------------------------------------------
// Internal Math & RBF Discrepancy Surrogate
// ---------------------------------------------------------------------------

function euclideanDistance(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!;
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function maxNormDiff(a: readonly number[], b: readonly number[]): number {
  let best = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > best) best = d;
  }
  return best;
}

function evalKernel(
  r: number,
  kind: RbfKernelKind,
  shapeParam: number,
): number {
  if (kind === "tps") {
    return r > 1e-15 ? r * r * Math.log(r) : 0;
  }
  return Math.sqrt(r * r + shapeParam * shapeParam);
}

function medianPositiveDistance(
  points: readonly (readonly number[])[],
): number {
  const dists: number[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const r = euclideanDistance(points[i]!, points[j]!);
      if (r > 1e-12) dists.push(r);
    }
  }
  if (dists.length === 0) return 0.5;
  dists.sort((a, b) => a - b);
  const mid = Math.floor(dists.length / 2);
  return dists.length % 2 === 1
    ? dists[mid]!
    : 0.5 * (dists[mid - 1]! + dists[mid]!);
}

/** Fit an augmented Multiquadric or Thin-Plate-Spline RBF discrepancy surrogate
 * `delta_hat(x) = sum_j w_j * phi(||u(x) - u_j||) + c_0 + c^T (u(x) - u_mean)`
 * in normalized coordinates using `solveDampedLinearSystem`.
 *
 * Handles 0, 1, 2..d, and >d sample counts smoothly with automatic centering,
 * output scaling, and adaptive ridge regularization. */
export function fitDiscrepancySurrogate(
  points: readonly DiscrepancySample[],
  options: RbfDiscrepancyOptions = {},
): RbfDiscrepancyModel {
  const kernel: RbfKernelKind = options.kernel ?? "multiquadric";
  const ridge =
    options.ridge !== undefined &&
    Number.isFinite(options.ridge) &&
    options.ridge >= 0
      ? options.ridge
      : 1e-8;

  const valid: DiscrepancySample[] = [];
  for (const pt of points) {
    if (
      pt &&
      Array.isArray(pt.x) &&
      pt.x.length > 0 &&
      Number.isFinite(pt.delta) &&
      pt.x.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      valid.push(pt);
    }
  }

  if (valid.length === 0) {
    return Object.freeze({
      predict: () => 0,
      maxAbsTrainingError: 0,
      meanBias: 0,
      sampleCount: 0,
      dimension: 0,
      kernel,
      shapeParam: options.shapeParam ?? 0.25,
    });
  }

  const dim = valid[0]!.x.length;
  for (let i = 1; i < valid.length; i++) {
    if (valid[i]!.x.length !== dim) {
      throw new Error(
        `Discrepancy sample ${i} has dimension ${valid[i]!.x.length}, expected ${dim}`,
      );
    }
  }

  // Coordinate normalization into unit hypercube
  const origin = new Float64Array(dim);
  const scale = new Float64Array(dim);
  if (options.bounds && options.bounds.length === dim) {
    for (let k = 0; k < dim; k++) {
      const lo = options.bounds[k]!.min;
      const hi = options.bounds[k]!.max;
      origin[k] = lo;
      const span = hi - lo;
      scale[k] = Number.isFinite(span) && span > 1e-12 ? span : 1;
    }
  } else {
    for (let k = 0; k < dim; k++) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const pt of valid) {
        const v = pt.x[k]!;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      origin[k] = lo;
      const span = hi - lo;
      scale[k] = Number.isFinite(span) && span > 1e-12 ? span : 1;
    }
  }

  const normalize = (x: readonly number[]): number[] => {
    const u = new Array<number>(dim);
    for (let k = 0; k < dim; k++) {
      u[k] = (x[k]! - origin[k]!) / scale[k]!;
    }
    return u;
  };

  // Deduplicate coincident normalized points by averaging their discrepancies
  const uniqueU: number[][] = [];
  const uniqueDeltaSum: number[] = [];
  const uniqueCount: number[] = [];
  for (const pt of valid) {
    const u = normalize(pt.x);
    let merged = false;
    for (let j = 0; j < uniqueU.length; j++) {
      if (euclideanDistance(u, uniqueU[j]!) < 1e-12) {
        uniqueDeltaSum[j] = uniqueDeltaSum[j]! + pt.delta;
        uniqueCount[j] = uniqueCount[j]! + 1;
        merged = true;
        break;
      }
    }
    if (!merged) {
      uniqueU.push(u);
      uniqueDeltaSum.push(pt.delta);
      uniqueCount.push(1);
    }
  }

  const m = uniqueU.length;
  const deltas = uniqueDeltaSum.map((s, j) => s / uniqueCount[j]!);
  const meanBias = deltas.reduce((acc, v) => acc + v, 0) / m;

  const computeMaxError = (predictFn: (x: readonly number[]) => number) => {
    let maxErr = 0;
    for (const pt of valid) {
      const err = Math.abs(predictFn(pt.x) - pt.delta);
      if (err > maxErr) maxErr = err;
    }
    return maxErr;
  };

  // Single sample (or constant discrepancy across all samples): exact constant shift
  let deltaScale = 0;
  for (let j = 0; j < m; j++) {
    const dev = Math.abs(deltas[j]! - meanBias);
    if (dev > deltaScale) deltaScale = dev;
  }

  const defaultShape =
    options.shapeParam !== undefined &&
    Number.isFinite(options.shapeParam) &&
    options.shapeParam > 0
      ? options.shapeParam
      : clamp(0.5 * medianPositiveDistance(uniqueU), 0.05, 0.5);

  if (m === 1 || deltaScale <= 1e-14 * Math.max(1, Math.abs(meanBias))) {
    const predict = () => meanBias;
    return Object.freeze({
      predict,
      maxAbsTrainingError: computeMaxError(predict),
      meanBias,
      sampleCount: valid.length,
      dimension: dim,
      kernel,
      shapeParam: defaultShape,
    });
  }

  // Center polynomial coordinates around sample mean so minimum-norm regularization
  // induces zero spurious slope along unsampled orthogonal dimensions.
  const uMean = new Float64Array(dim);
  for (let j = 0; j < m; j++) {
    for (let k = 0; k < dim; k++) {
      uMean[k] = uMean[k]! + uniqueU[j]![k]! / m;
    }
  }

  const y = deltas.map((d) => (d - meanBias) / deltaScale);

  // Build augmented saddle-point system:
  //   [ Phi + ridge*I   P ] [ w ] = [ y ]
  //   [      P^T        0 ] [ c ]   [ 0 ]
  // When 2 <= m <= d, P^T w = 0 automatically selects the exact minimum-norm affine
  // trend with smooth RBF capture along any collinear/curved directions; when m > d,
  // full augmented RBF + affine polynomial interpolation activates seamlessly.
  const polyDim = dim + 1;
  const totalDim = m + polyDim;
  const A: number[][] = Array.from({ length: totalDim }, () =>
    new Array<number>(totalDim).fill(0),
  );
  const rhs = new Array<number>(totalDim).fill(0);

  for (let i = 0; i < m; i++) {
    rhs[i] = y[i]!;
    A[i]![i] = evalKernel(0, kernel, defaultShape) + ridge;
    for (let j = i + 1; j < m; j++) {
      const r = euclideanDistance(uniqueU[i]!, uniqueU[j]!);
      const val = evalKernel(r, kernel, defaultShape);
      A[i]![j] = val;
      A[j]![i] = val;
    }
    // Polynomial block P
    A[i]![m] = 1;
    A[m]![i] = 1;
    for (let k = 0; k < dim; k++) {
      const centered = uniqueU[i]![k]! - uMean[k]!;
      A[i]![m + 1 + k] = centered;
      A[m + 1 + k]![i] = centered;
    }
  }

  const evalCandidate = (
    theta: readonly number[],
    u: readonly number[],
  ): number => {
    let sum = theta[m]!;
    for (let k = 0; k < dim; k++) {
      sum += theta[m + 1 + k]! * (u[k]! - uMean[k]!);
    }
    for (let j = 0; j < m; j++) {
      const r = euclideanDistance(u, uniqueU[j]!);
      sum += theta[j]! * evalKernel(r, kernel, defaultShape);
    }
    return meanBias + deltaScale * sum;
  };

  // Try adaptive damping ladder via solveDampedLinearSystem to get tight interpolation
  // without weight blowup on clustered trust-region points.
  const dampingLadder = [1e-12, 1e-10, 1e-8, 1e-6, 1e-4];
  let bestTheta: number[] | null = null;
  let bestErr = Infinity;

  for (const damp of dampingLadder) {
    const sol = solveDampedLinearSystem(A, rhs, damp);
    if (!sol) continue;
    let maxWeight = 0;
    for (let j = 0; j < m; j++) {
      const aw = Math.abs(sol[j]!);
      if (aw > maxWeight) maxWeight = aw;
    }
    if (!Number.isFinite(maxWeight)) continue;

    let normErr = 0;
    for (let i = 0; i < m; i++) {
      const pred = evalCandidate(sol, uniqueU[i]!);
      const err = Math.abs(pred - deltas[i]!) / deltaScale;
      if (err > normErr) normErr = err;
    }
    if (!Number.isFinite(normErr)) continue;

    // Prefer accurate, well-behaved weights; accept immediately if clean & accurate
    if (maxWeight <= 1e5 && normErr <= 1e-4) {
      bestTheta = sol;
      bestErr = normErr;
      break;
    }
    const penalizedScore = normErr + (maxWeight > 1e5 ? 1e-2 : 0);
    if (penalizedScore < bestErr) {
      bestErr = penalizedScore;
      bestTheta = sol;
    }
  }

  if (bestTheta) {
    const weights = Float64Array.from(bestTheta.slice(0, m));
    const poly = Float64Array.from(bestTheta.slice(m));
    const predict = (x: readonly number[]): number => {
      if (x.length !== dim) {
        throw new Error(
          `RbfDiscrepancyModel.predict expected dimension ${dim}, received ${x.length}`,
        );
      }
      const u = normalize(x);
      let sum = poly[0]!;
      for (let k = 0; k < dim; k++) {
        sum += poly[k + 1]! * (u[k]! - uMean[k]!);
      }
      for (let j = 0; j < m; j++) {
        const r = euclideanDistance(u, uniqueU[j]!);
        sum += weights[j]! * evalKernel(r, kernel, defaultShape);
      }
      return meanBias + deltaScale * sum;
    };
    return Object.freeze({
      predict,
      maxAbsTrainingError: computeMaxError(predict),
      meanBias,
      sampleCount: valid.length,
      dimension: dim,
      kernel,
      shapeParam: defaultShape,
    });
  }

  // Fallback: regularized affine trend via solveDampedLinearSystem
  const P: number[][] = uniqueU.map((u) => {
    const row = new Array<number>(polyDim);
    row[0] = 1;
    for (let k = 0; k < dim; k++) row[k + 1] = u[k]! - uMean[k]!;
    return row;
  });
  const linSol = solveDampedLinearSystem(P, y, 1e-6);
  if (linSol) {
    const poly = Float64Array.from(linSol);
    const predict = (x: readonly number[]): number => {
      const u = normalize(x);
      let sum = poly[0]!;
      for (let k = 0; k < dim; k++) {
        sum += poly[k + 1]! * (u[k]! - uMean[k]!);
      }
      return meanBias + deltaScale * sum;
    };
    return Object.freeze({
      predict,
      maxAbsTrainingError: computeMaxError(predict),
      meanBias,
      sampleCount: valid.length,
      dimension: dim,
      kernel,
      shapeParam: defaultShape,
    });
  }

  // Ultimate safe fallback: constant mean bias
  const predict = () => meanBias;
  return Object.freeze({
    predict,
    maxAbsTrainingError: computeMaxError(predict),
    meanBias,
    sampleCount: valid.length,
    dimension: dim,
    kernel,
    shapeParam: defaultShape,
  });
}

// ---------------------------------------------------------------------------
// Internal Oracle & Constraint Normalization
// ---------------------------------------------------------------------------

type NormalizedOracleEval = {
  objective: number;
  constraints: Record<string, number>;
};

type EvalPoint = {
  u: number[];
  x: number[];
  inputs: Record<string, number>;
  l0: NormalizedOracleEval;
  l2: NormalizedOracleEval;
  discrepancy: number;
  l2Violation: number;
  l2Feasible: boolean;
  l2WorstMargin: number;
};

type SubproblemCandidate = {
  u: number[];
  signedObj: number;
  rawObj: number;
  violation: number;
  feasible: boolean;
  worstMargin: number;
};

function parseDirectOutput(
  out: DirectOracleOutput,
  label: string,
): NormalizedOracleEval {
  if (typeof out === "number") {
    if (!Number.isFinite(out)) {
      throw new Error(`${label} returned a non-finite objective value`);
    }
    return { objective: out, constraints: {} };
  }
  if (!out || typeof out !== "object" || !Number.isFinite(out.objective)) {
    throw new Error(`${label} returned an invalid or non-finite objective`);
  }
  const constraints: Record<string, number> = {};
  if (out.constraints) {
    for (const [k, v] of Object.entries(out.constraints)) {
      if (typeof v !== "number" || !Number.isFinite(v)) {
        throw new Error(`${label} returned non-finite constraint "${k}"`);
      }
      constraints[k] = v;
    }
  }
  return { objective: out.objective, constraints };
}

function summarizeMargins(
  margins: Readonly<Record<string, number>>,
  scales: Readonly<Record<string, number>>,
  tol: number,
): { violation: number; feasible: boolean; worstMargin: number } {
  let violation = 0;
  let worstMargin = Infinity;
  for (const [key, m] of Object.entries(margins)) {
    if (m < worstMargin) worstMargin = m;
    if (m < -tol) {
      const sc = scales[key] ?? 1;
      violation += -m / sc;
    }
  }
  if (!Number.isFinite(worstMargin)) worstMargin = 1;
  return {
    violation,
    feasible: violation <= tol,
    worstMargin,
  };
}

/** Deb's feasibility-first comparison: true iff `a` is strictly better than `b`. */
function isBetterCandidate(
  a: SubproblemCandidate,
  b: SubproblemCandidate,
): boolean {
  if (a.feasible && !b.feasible) return true;
  if (!a.feasible && b.feasible) return false;
  if (a.feasible && b.feasible) {
    return a.signedObj < b.signedObj;
  }
  if (Math.abs(a.violation - b.violation) > 1e-12) {
    return a.violation < b.violation;
  }
  return a.signedObj < b.signedObj;
}

// ---------------------------------------------------------------------------
// Fast Deterministic Inner Subproblem Solver (Pure L0 + RBF Surrogates)
// ---------------------------------------------------------------------------

function solveTrustRegionSubproblem(
  uCenter: readonly number[],
  radius: number,
  evalCorrected: (u: readonly number[]) => SubproblemCandidate,
  haltonOffset: number,
): SubproblemCandidate {
  const dim = uCenter.length;
  const lo = new Float64Array(dim);
  const hi = new Float64Array(dim);
  const span = new Float64Array(dim);
  for (let i = 0; i < dim; i++) {
    lo[i] = Math.max(0, uCenter[i]! - radius);
    hi[i] = Math.min(1, uCenter[i]! + radius);
    span[i] = Math.max(0, hi[i]! - lo[i]!);
  }

  const projectBox = (u: readonly number[]): number[] => {
    const out = new Array<number>(dim);
    for (let i = 0; i < dim; i++) {
      out[i] = clamp(u[i]!, lo[i]!, hi[i]!);
    }
    return out;
  };

  let globalBest = evalCorrected(projectBox(uCenter));
  const evaluate = (u: readonly number[]): SubproblemCandidate => {
    const clamped = projectBox(u);
    const cand = evalCorrected(clamped);
    if (isBetterCandidate(cand, globalBest)) {
      globalBest = cand;
    }
    return cand;
  };

  // 1. Multi-start space-filling exploration inside box trust region
  const seeds: SubproblemCandidate[] = [globalBest];

  // Axis endpoints and half-steps around center
  for (let i = 0; i < dim; i++) {
    if (span[i]! <= 1e-12) continue;
    for (const target of [
      lo[i]!,
      hi[i]!,
      0.5 * (uCenter[i]! + lo[i]!),
      0.5 * (uCenter[i]! + hi[i]!),
    ]) {
      const probe = [...uCenter];
      probe[i] = target;
      seeds.push(evaluate(probe));
    }
  }

  // Deterministic Halton quasi-random exploration inside trust region box
  const nHalton = Math.min(48, Math.max(16, 12 * dim));
  for (let s = 1; s <= nHalton; s++) {
    const pt = new Array<number>(dim);
    for (let i = 0; i < dim; i++) {
      const h = haltonValue(s + haltonOffset, PRIMES[i % PRIMES.length]!);
      pt[i] = lo[i]! + h * span[i]!;
    }
    seeds.push(evaluate(pt));
  }

  seeds.sort((a, b) =>
    isBetterCandidate(a, b) ? -1 : isBetterCandidate(b, a) ? 1 : 0,
  );

  // Pick up to 3 diverse starting points (always include best + distinct runners-up)
  const startPoints: SubproblemCandidate[] = [];
  const minSeedSep = 0.08 * Math.max(radius, 1e-4);
  for (const cand of seeds) {
    if (startPoints.length >= 3) break;
    if (
      startPoints.every((s) => euclideanDistance(s.u, cand.u) >= minSeedSep)
    ) {
      startPoints.push(cand);
    }
  }
  if (startPoints.length === 0) startPoints.push(globalBest);

  // 2. Box-clamped Nelder-Mead simplex from each diverse seed
  const runNelderMead = (seed: SubproblemCandidate, maxIter: number) => {
    const simplex: SubproblemCandidate[] = [seed];
    for (let i = 0; i < dim; i++) {
      const v = [...seed.u];
      const step = 0.25 * span[i]!;
      if (step > 1e-12) {
        const up = seed.u[i]! + step;
        v[i] = up <= hi[i]! ? up : Math.max(lo[i]!, seed.u[i]! - step);
      }
      simplex.push(evaluate(v));
    }

    const alpha = 1.0;
    const gamma = 2.0;
    const rho = 0.5;
    const sigma = 0.5;
    const diamTol = Math.max(1e-6 * radius, 1e-7);

    for (let iter = 0; iter < maxIter; iter++) {
      simplex.sort((a, b) =>
        isBetterCandidate(a, b) ? -1 : isBetterCandidate(b, a) ? 1 : 0,
      );
      const best = simplex[0]!;
      const worst = simplex[dim]!;
      const secondWorst = simplex[dim - 1]!;

      let maxDiam = 0;
      for (let i = 1; i <= dim; i++) {
        const d = maxNormDiff(simplex[i]!.u, best.u);
        if (d > maxDiam) maxDiam = d;
      }
      if (maxDiam <= diamTol) break;

      // Centroid of all vertices except worst
      const centroid = new Array<number>(dim).fill(0);
      for (let i = 0; i < dim; i++) {
        const ui = simplex[i]!.u;
        for (let k = 0; k < dim; k++) centroid[k] = centroid[k]! + ui[k]! / dim;
      }

      // Reflection
      const xr = new Array<number>(dim);
      for (let k = 0; k < dim; k++) {
        xr[k] = centroid[k]! + alpha * (centroid[k]! - worst.u[k]!);
      }
      const reflected = evaluate(xr);

      if (isBetterCandidate(reflected, best)) {
        // Expansion
        const xe = new Array<number>(dim);
        for (let k = 0; k < dim; k++) {
          xe[k] = centroid[k]! + gamma * (reflected.u[k]! - centroid[k]!);
        }
        const expanded = evaluate(xe);
        simplex[dim] = isBetterCandidate(expanded, reflected)
          ? expanded
          : reflected;
      } else if (isBetterCandidate(reflected, secondWorst)) {
        simplex[dim] = reflected;
      } else {
        // Contraction (outside or inside)
        const base = isBetterCandidate(reflected, worst) ? reflected : worst;
        const xc = new Array<number>(dim);
        for (let k = 0; k < dim; k++) {
          xc[k] = centroid[k]! + rho * (base.u[k]! - centroid[k]!);
        }
        const contracted = evaluate(xc);
        if (isBetterCandidate(contracted, base)) {
          simplex[dim] = contracted;
        } else {
          // Shrink toward best
          for (let i = 1; i <= dim; i++) {
            const xs = new Array<number>(dim);
            for (let k = 0; k < dim; k++) {
              xs[k] = best.u[k]! + sigma * (simplex[i]!.u[k]! - best.u[k]!);
            }
            simplex[i] = evaluate(xs);
          }
        }
      }
    }
  };

  const nmIter = 25 * dim + 20;
  for (const seed of startPoints) {
    runNelderMead(seed, nmIter);
  }

  // 3. Hooke-Jeeves adaptive coordinate pattern search polish from globalBest
  let current = globalBest;
  let step = 0.15 * Math.max(radius, 1e-4);
  const minStep = Math.max(1e-6 * radius, 1e-7);
  let patternIter = 0;
  while (step >= minStep && patternIter < 45) {
    patternIter++;
    let trial = current;
    let improved = false;
    for (let i = 0; i < dim; i++) {
      if (span[i]! <= 1e-12) continue;
      const stepI = Math.min(step, 0.5 * span[i]!);
      if (stepI <= 1e-12) continue;

      const uPlus = [...trial.u];
      uPlus[i] = clamp(trial.u[i]! + stepI, lo[i]!, hi[i]!);
      if (Math.abs(uPlus[i]! - trial.u[i]!) > 1e-12) {
        const cPlus = evaluate(uPlus);
        if (isBetterCandidate(cPlus, trial)) {
          trial = cPlus;
          improved = true;
          continue;
        }
      }

      const uMinus = [...trial.u];
      uMinus[i] = clamp(trial.u[i]! - stepI, lo[i]!, hi[i]!);
      if (Math.abs(uMinus[i]! - trial.u[i]!) > 1e-12) {
        const cMinus = evaluate(uMinus);
        if (isBetterCandidate(cMinus, trial)) {
          trial = cMinus;
          improved = true;
        }
      }
    }

    if (improved) {
      // Pattern extrapolation step along successful direction
      const uExtrap = new Array<number>(dim);
      for (let i = 0; i < dim; i++) {
        uExtrap[i] = clamp(
          trial.u[i]! + (trial.u[i]! - current.u[i]!),
          lo[i]!,
          hi[i]!,
        );
      }
      const cExtrap = evaluate(uExtrap);
      current = isBetterCandidate(cExtrap, trial) ? cExtrap : trial;
    } else {
      step *= 0.5;
    }
  }

  return globalBest;
}

// ---------------------------------------------------------------------------
// Manifold Page + ExternalComputeRegistry Adapter Bridge
// ---------------------------------------------------------------------------

function normalizeUnitAlias(unit: string): string {
  if (unit === "H") return "ohm*s";
  if (unit === "F") return "s/ohm";
  return unit;
}

type ResolvedPageBridge = {
  initialVector: number[];
  evalL0: (x: readonly number[]) => NormalizedOracleEval;
  evalL2: (
    x: readonly number[],
  ) => Promise<
    | { ok: true; value: NormalizedOracleEval }
    | { ok: false; fatal: boolean; reason: string }
  >;
  receipts: ExternalComputeReceipt[];
};

async function createPageMultiFidelityBridge(
  request: PageMultiFidelityRequest,
): Promise<ResolvedPageBridge> {
  const { page, objective, designInputs, l2Adapter } = request;

  // Enforce explicit human execution opt-in trust gate BEFORE any execution.
  if (l2Adapter.allowExecution !== true) {
    throw new Error(
      `Explicit execution approval required (allowExecution: true) to invoke external L2 adapter "${l2Adapter.adapterId}".`,
    );
  }

  const projection: Projection = project(page);
  const objectiveRegionId = resolveSymbolReferenceStrict(page, objective);
  const objBaseQ = responseQuantity(projection, objectiveRegionId);
  if (!objBaseQ || !Number.isFinite(objBaseQ.value)) {
    throw new Error(
      `Objective "${objective}" (${objectiveRegionId}) does not resolve to a finite numeric quantity on the page.`,
    );
  }

  // Resolve adapter spec in registry
  let adapterSpec: ExternalAdapterSpec | undefined = l2Adapter.adapterVersion
    ? l2Adapter.registry.getSpec(l2Adapter.adapterId, l2Adapter.adapterVersion)
    : l2Adapter.registry.getSpec(l2Adapter.adapterId, "1.0.0");

  if (!adapterSpec && !l2Adapter.adapterVersion) {
    const caps = await l2Adapter.registry.inspectCapabilities();
    const matches = caps.adapters.filter(
      (a) => a.spec.id === l2Adapter.adapterId,
    );
    if (matches.length === 1) {
      adapterSpec = matches[0]!.spec;
    }
  }
  if (!adapterSpec) {
    throw new Error(
      `Adapter "${l2Adapter.adapterId}@${l2Adapter.adapterVersion ?? "1.0.0"}" is not registered in ExternalComputeRegistry.`,
    );
  }

  const outputPortSpec = adapterSpec.outputs.find(
    (p) => p.name === l2Adapter.outputPort,
  );
  if (!outputPortSpec || (outputPortSpec.kind ?? "scalar") !== "scalar") {
    throw new Error(
      `Adapter "${adapterSpec.id}" has no scalar output port "${l2Adapter.outputPort}".`,
    );
  }

  // Resolve design input regions & initial values
  const inputRegionIds: string[] = [];
  const inputIdToRegion = new Map<string, string>();
  const initialVector: number[] = [];
  const sweptIds = new Set<string>();

  for (const inp of designInputs) {
    const rid = resolveSymbolReferenceStrict(page, inp.id);
    const region = page.regions.find((r) => r.id === rid);
    if (!request.allowNonDecisionInputs) {
      const explicitRole =
        region?.quantity?.role ??
        (region?.requirement === true ? "requirement" : undefined);
      if (explicitRole !== undefined && !isRoleSolverAdjustable(explicitRole)) {
        const name = projection.statements.get(rid)?.name ?? inp.id;
        throw new Error(
          `Multi-fidelity optimizer cannot vary "${name}" (${rid}) because its role is "${explicitRole}". Change its role to "decision" or pass allowNonDecisionInputs: true to override.`,
        );
      }
    }
    const lo = inp.min ?? region?.quantity?.low;
    const hi = inp.max ?? region?.quantity?.high;
    if (
      lo === undefined ||
      hi === undefined ||
      !Number.isFinite(lo) ||
      !Number.isFinite(hi) ||
      lo >= hi
    ) {
      throw new Error(
        `Design input "${inp.id}" must have finite bounds with min < max (explicit or stored in region.quantity).`,
      );
    }
    inputRegionIds.push(rid);
    inputIdToRegion.set(inp.id, rid);
    sweptIds.add(rid);
    const baseQ = responseQuantity(projection, rid);
    const rawInit =
      inp.initial !== undefined
        ? inp.initial
        : baseQ && Number.isFinite(baseQ.value)
          ? baseQ.value
          : 0.5 * (lo + hi);
    initialVector.push(clamp(rawInit, lo, hi));
  }

  // Resolve inputMap entries (worksheet region refs vs static values)
  type ResolvedPortBinding =
    | { kind: "region"; regionId: string; dimension: Quantity["dimension"] }
    | { kind: "static"; value: ExternalComputeValue };

  const portBindings = new Map<string, ResolvedPortBinding>();
  const compiledTargetSet = new Set<string>([objectiveRegionId]);

  for (const [portName, source] of Object.entries(l2Adapter.inputMap)) {
    const portSpec = adapterSpec.inputs.find((p) => p.name === portName);
    if (!portSpec) {
      throw new Error(
        `inputMap references unknown input port "${portName}" on adapter "${adapterSpec.id}".`,
      );
    }
    if (typeof source === "string") {
      const rid =
        inputIdToRegion.get(source) ??
        resolveSymbolReferenceStrict(page, source);
      const q = responseQuantity(projection, rid);
      if (!q || !Number.isFinite(q.value)) {
        throw new Error(
          `inputMap["${portName}"] symbol "${source}" (${rid}) has no finite numeric quantity.`,
        );
      }
      compiledTargetSet.add(rid);
      portBindings.set(portName, {
        kind: "region",
        regionId: rid,
        dimension: q.dimension,
      });
    } else if (Array.isArray(source)) {
      portBindings.set(portName, {
        kind: "static",
        value: Object.freeze([...source]),
      });
    } else if (isQuantityValue(source)) {
      portBindings.set(portName, { kind: "static", value: source });
    } else if (typeof source === "number" && Number.isFinite(source)) {
      portBindings.set(portName, {
        kind: "static",
        value: scientificQuantity(source, normalizeUnitAlias(portSpec.unit)),
      });
    } else {
      throw new Error(
        `Invalid inputMap binding for port "${portName}" on adapter "${adapterSpec.id}".`,
      );
    }
  }

  // Resolve optional L2 constraints
  type ResolvedL2Constraint = {
    key: string;
    outputPort: string;
    relation: "<=" | ">=";
    boundStatic?: number;
    boundRegionId?: string;
    matchedGateKey?: string;
  };
  const resolvedL2Constraints: ResolvedL2Constraint[] = [];
  const matchedL0GateKeys = new Set<string>();

  for (let idx = 0; idx < (l2Adapter.constraints?.length ?? 0); idx++) {
    const c = l2Adapter.constraints![idx]!;
    const cPort = adapterSpec.outputs.find((p) => p.name === c.outputPort);
    if (!cPort || (cPort.kind ?? "scalar") !== "scalar") {
      throw new Error(
        `L2 constraint references unknown or non-scalar output port "${c.outputPort}" on adapter "${adapterSpec.id}".`,
      );
    }
    let boundStatic: number | undefined;
    let boundRegionId: string | undefined;
    if (typeof c.bound === "number") {
      if (!Number.isFinite(c.bound)) {
        throw new Error(
          `L2 constraint on "${c.outputPort}" has non-finite bound`,
        );
      }
      boundStatic = c.bound;
    } else {
      boundRegionId = resolveSymbolReferenceStrict(page, c.bound);
      compiledTargetSet.add(boundRegionId);
    }
    let matchedGateKey: string | undefined;
    if (c.l0ConstraintId) {
      if (c.l0ConstraintId.includes(":")) {
        matchedGateKey = c.l0ConstraintId;
      } else {
        const rid = resolveSymbolReferenceStrict(page, c.l0ConstraintId);
        matchedGateKey = `ws:${rid}`;
      }
      matchedL0GateKeys.add(matchedGateKey);
    }
    const key = matchedGateKey ?? `l2:${c.outputPort}:${idx}`;
    resolvedL2Constraints.push({
      key,
      outputPort: c.outputPort,
      relation: c.relation,
      boundStatic,
      boundRegionId,
      matchedGateKey,
    });
  }

  // Compile fast L0 Float64 DAG kernel + Unified Multi-Domain Constraint Evaluator
  const compiledTargets = [...compiledTargetSet];
  const kernel: CompiledDagKernel | null = compileDagKernel(
    page,
    compiledTargets,
    [],
    sweptIds,
    projection,
  );
  const fallbackSolver = !kernel
    ? worksheetProjection.studySolver(page, [...compiledTargets, ...sweptIds])
    : null;

  const unifiedEval: UnifiedSystemEvaluator = createUnifiedEvaluator(page, {
    includeGeometry: request.includeGeometry,
    includeTransient: request.includeTransient,
    allScenarios: request.allScenarios,
    sweptIds,
  });
  const hasUnifiedGates =
    unifiedEval.counts.worksheet +
      unifiedEval.counts.geometryPanels +
      unifiedEval.counts.transientPanels >
    0;

  const evalWorksheetValues = (
    x: readonly number[],
  ): {
    overrides: Record<string, number>;
    values: Map<string, number>;
  } => {
    const overrides: Record<string, number> = {};
    for (let i = 0; i < inputRegionIds.length; i++) {
      overrides[inputRegionIds[i]!] = x[i]!;
    }
    const values = new Map<string, number>();

    if (kernel) {
      const res = kernel.evaluate(overrides);
      if (res.diverged) {
        throw new Error(
          `L0 compiled DAG kernel diverged${res.divergedLabel ? ` (${res.divergedLabel})` : ""}`,
        );
      }
      for (const tid of compiledTargets) {
        const v = kernel.valueOf(tid);
        if (v !== undefined) values.set(tid, v);
      }
    } else if (fallbackSolver) {
      const qOv: Record<string, Quantity> = {};
      for (let i = 0; i < inputRegionIds.length; i++) {
        const rid = inputRegionIds[i]!;
        const st = projection.statements.get(rid);
        const q = responseQuantity(projection, rid);
        if (st && q) qOv[st.name] = { ...q, value: x[i]! };
      }
      const solved = fallbackSolver(qOv);
      for (const tid of compiledTargets) {
        const st = projection.statements.get(tid);
        const val = st ? solved.values.get(st.name)?.value : undefined;
        if (val !== undefined) values.set(tid, val);
      }
    }
    for (let i = 0; i < inputRegionIds.length; i++) {
      values.set(inputRegionIds[i]!, x[i]!);
    }
    return { overrides, values };
  };

  const evalL0 = (x: readonly number[]): NormalizedOracleEval => {
    const { overrides, values } = evalWorksheetValues(x);
    const objVal = values.get(objectiveRegionId);
    if (objVal === undefined || !Number.isFinite(objVal)) {
      throw new Error(
        `L0 objective "${objective}" evaluated to a non-finite value`,
      );
    }
    const constraints: Record<string, number> = {};
    if (hasUnifiedGates) {
      const summary = unifiedEval.evaluate(overrides);
      for (const gate of summary.gates) {
        // Use raw SI margin when paired with an L2 constraint so discrepancy is unit-consistent;
        // otherwise use normalized relMargin for balanced multi-domain penalties.
        constraints[gate.id] = matchedL0GateKeys.has(gate.id)
          ? gate.margin
          : gate.relMargin;
      }
    }
    return { objective: objVal, constraints };
  };

  const receipts: ExternalComputeReceipt[] = [];
  const evalL2 = async (
    x: readonly number[],
  ): Promise<
    | { ok: true; value: NormalizedOracleEval }
    | { ok: false; fatal: boolean; reason: string }
  > => {
    const { values } = evalWorksheetValues(x);
    const adapterInputs: Record<string, ExternalComputeValue> = {};
    for (const [portName, binding] of portBindings.entries()) {
      if (binding.kind === "static") {
        adapterInputs[portName] = binding.value;
      } else {
        const v = values.get(binding.regionId);
        if (v === undefined || !Number.isFinite(v)) {
          return {
            ok: false,
            fatal: false,
            reason: `Derived input "${portName}" evaluated to non-finite value`,
          };
        }
        adapterInputs[portName] = { value: v, dimension: binding.dimension };
      }
    }

    const receipt = await l2Adapter.registry.execute(
      {
        adapterId: adapterSpec.id,
        adapterVersion: adapterSpec.version,
        inputs: adapterInputs,
        ...(l2Adapter.options ? { options: l2Adapter.options } : {}),
      },
      {
        allowExecution: l2Adapter.allowExecution === true,
        timeoutMs: l2Adapter.timeoutMs,
        signal: l2Adapter.signal,
      },
    );
    receipts.push(receipt);

    if (receipt.status !== "ok" || !receipt.outputs) {
      const diag =
        receipt.diagnostics?.join("; ") || `status=${receipt.status}`;
      const isTrustOrRegistrationError =
        receipt.status === "rejected" &&
        /Explicit execution approval required|is not registered/i.test(diag);
      return {
        ok: false,
        fatal: isTrustOrRegistrationError,
        reason: `External L2 adapter "${adapterSpec.id}" ${receipt.status}: ${diag}`,
      };
    }

    const outObj = receipt.outputs[l2Adapter.outputPort];
    if (!isQuantityValue(outObj) || !Number.isFinite(outObj.value)) {
      return {
        ok: false,
        fatal: true,
        reason: `External L2 output port "${l2Adapter.outputPort}" did not return a finite Quantity`,
      };
    }

    const constraints: Record<string, number> = {};
    for (const c of resolvedL2Constraints) {
      const outC = receipt.outputs[c.outputPort];
      if (!isQuantityValue(outC) || !Number.isFinite(outC.value)) {
        return {
          ok: false,
          fatal: true,
          reason: `External L2 constraint port "${c.outputPort}" did not return a finite Quantity`,
        };
      }
      const boundVal =
        c.boundStatic !== undefined
          ? c.boundStatic
          : values.get(c.boundRegionId!);
      if (boundVal === undefined || !Number.isFinite(boundVal)) {
        return {
          ok: false,
          fatal: true,
          reason: `Bound for L2 constraint "${c.outputPort}" is non-finite`,
        };
      }
      const rawMargin =
        c.relation === "<=" ? boundVal - outC.value : outC.value - boundVal;
      constraints[c.key] = rawMargin;
    }

    return {
      ok: true,
      value: {
        objective: outObj.value,
        constraints,
      },
    };
  };

  return { initialVector, evalL0, evalL2, receipts };
}

// ---------------------------------------------------------------------------
// Main Trust-Region Surrogate-Corrected Multi-Fidelity Optimizer
// ---------------------------------------------------------------------------

/** Run Trust-Region Surrogate-Corrected Multi-Fidelity Optimization (L0 + L2).
 *
 * Supports both direct pure-function L0/L2 oracles and Manifold `Page` +
 * `ExternalComputeRegistry` workflows with strict `allowExecution: true` trust gating. */
export async function runMultiFidelityOptimization(
  request: MultiFidelityRequest,
): Promise<MultiFidelityResult> {
  const started = performance.now();

  if (
    !request ||
    !Array.isArray(request.designInputs) ||
    request.designInputs.length === 0
  ) {
    throw new Error(
      "runMultiFidelityOptimization requires at least one design input.",
    );
  }

  const dim = request.designInputs.length;
  const seenIds = new Set<string>();
  const bounds: { min: number; max: number }[] = [];
  for (const inp of request.designInputs) {
    if (!inp.id || typeof inp.id !== "string") {
      throw new Error("Each design input must have a non-empty string id.");
    }
    if (seenIds.has(inp.id)) {
      throw new Error(`Duplicate design input id "${inp.id}".`);
    }
    seenIds.add(inp.id);
    let minVal = inp.min;
    let maxVal = inp.max;
    if (request.page && (minVal === undefined || maxVal === undefined)) {
      const rid = resolveSymbolReferenceStrict(request.page, inp.id);
      const reg = request.page.regions.find((r) => r.id === rid);
      if (minVal === undefined) minVal = reg?.quantity?.low;
      if (maxVal === undefined) maxVal = reg?.quantity?.high;
    }
    if (
      minVal === undefined ||
      maxVal === undefined ||
      !Number.isFinite(minVal) ||
      !Number.isFinite(maxVal) ||
      minVal >= maxVal
    ) {
      throw new Error(
        `Design input "${inp.id}" must have finite bounds with min < max.`,
      );
    }
    bounds.push({ min: minVal, max: maxVal });
  }

  const goal: MultiFidelityGoal = request.goal ?? "minimize";
  const sign = goal === "minimize" ? 1 : -1;
  const maxL2Evaluations = Math.max(
    1,
    Math.floor(request.maxL2Evaluations ?? 20),
  );
  const defaultAnchors = Math.min(dim, 2, Math.max(0, maxL2Evaluations - 2));
  const requestedAnchors =
    request.initialAnchorPoints !== undefined
      ? Math.max(0, Math.floor(request.initialAnchorPoints))
      : defaultAnchors;
  const initialAnchorCount = Math.min(
    requestedAnchors,
    Math.max(0, maxL2Evaluations - 1),
  );

  const kernel: RbfKernelKind = request.kernel ?? "multiquadric";
  const minRadius = clamp(request.minTrustRegionRadius ?? 1e-3, 1e-6, 0.25);
  const maxRadius = clamp(request.maxTrustRegionRadius ?? 0.6, minRadius, 1.0);
  let trustRegionRadius = clamp(
    request.initialTrustRegionRadius ?? 0.25,
    minRadius,
    maxRadius,
  );
  const tolX = clamp(request.tolX ?? 2e-3, 1e-6, 0.2);
  const tolF = Math.max(1e-12, request.tolF ?? 1e-5);
  const constraintTol = Math.max(0, request.constraintTolerance ?? 1e-9);
  const acceptRatio = request.acceptRatio ?? 0.05;
  const expandRatio = request.expandRatio ?? 0.75;
  const shrinkRatio = request.shrinkRatio ?? 0.25;

  const toNormalized = (x: readonly number[]): number[] =>
    x.map((v, i) =>
      clamp((v - bounds[i]!.min) / (bounds[i]!.max - bounds[i]!.min), 0, 1),
    );
  const toPhysical = (u: readonly number[]): number[] =>
    u.map(
      (ui, i) =>
        bounds[i]!.min + clamp(ui, 0, 1) * (bounds[i]!.max - bounds[i]!.min),
    );
  const toInputMap = (x: readonly number[]): Record<string, number> => {
    const map: Record<string, number> = {};
    for (let i = 0; i < dim; i++) {
      map[request.designInputs[i]!.id] = x[i]!;
    }
    return map;
  };

  // Wire up either Page + ExternalComputeRegistry mode or Direct oracle mode
  let initialX: number[];
  let evalL0Raw: (x: readonly number[]) => NormalizedOracleEval;
  let evalL2Raw: (
    x: readonly number[],
  ) => Promise<
    | { ok: true; value: NormalizedOracleEval }
    | { ok: false; fatal: boolean; reason: string }
  >;
  let pageReceipts: ExternalComputeReceipt[] | undefined;

  if (request.page !== undefined) {
    const bridge = await createPageMultiFidelityBridge(request);
    initialX = bridge.initialVector;
    evalL0Raw = bridge.evalL0;
    evalL2Raw = bridge.evalL2;
    pageReceipts = bridge.receipts;
  } else {
    initialX = request.designInputs.map((inp, i) =>
      inp.initial !== undefined
        ? clamp(inp.initial, bounds[i]!.min, bounds[i]!.max)
        : 0.5 * (bounds[i]!.min + bounds[i]!.max),
    );
    evalL0Raw = (x) =>
      parseDirectOutput(request.evaluateL0(toInputMap(x)), "evaluateL0");
    evalL2Raw = async (x) => {
      try {
        const res = await request.evaluateL2(toInputMap(x));
        return { ok: true, value: parseDirectOutput(res, "evaluateL2") };
      } catch (error) {
        return {
          ok: false,
          fatal: false,
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    };
  }

  let l0Evaluations = 0;
  let l2Evaluations = 0;

  const callL0 = (x: readonly number[]): NormalizedOracleEval => {
    l0Evaluations++;
    return evalL0Raw(x);
  };

  // Constraint scaling map so multi-unit constraints balance cleanly in violation norms
  const constraintScales: Record<string, number> = {};
  const updateConstraintScales = (
    l0C: Readonly<Record<string, number>>,
    l2C: Readonly<Record<string, number>>,
  ) => {
    for (const [k, v] of Object.entries(l0C)) {
      const mag = Math.abs(v);
      constraintScales[k] = Math.max(constraintScales[k] ?? 1, mag);
    }
    for (const [k, v] of Object.entries(l2C)) {
      const mag = Math.abs(v);
      constraintScales[k] = Math.max(constraintScales[k] ?? 1, mag);
    }
  };

  // Combine L2 constraint margins with any L0-only constraints that L2 did not override
  const effectiveL2Margins = (
    l0C: Readonly<Record<string, number>>,
    l2C: Readonly<Record<string, number>>,
  ): Record<string, number> => ({
    ...l0C,
    ...l2C,
  });

  const isBetterEvalPoint = (a: EvalPoint, b: EvalPoint): boolean => {
    if (a.l2Feasible && !b.l2Feasible) return true;
    if (!a.l2Feasible && b.l2Feasible) return false;
    if (a.l2Feasible && b.l2Feasible) {
      return sign * a.l2.objective < sign * b.l2.objective;
    }
    if (Math.abs(a.l2Violation - b.l2Violation) > 1e-12) {
      return a.l2Violation < b.l2Violation;
    }
    return sign * a.l2.objective < sign * b.l2.objective;
  };

  const samples: EvalPoint[] = [];
  const history: MultiFidelityIterationRecord[] = [];
  const l2ConstraintKeys = new Set<string>();

  const evaluatePair = async (
    u: readonly number[],
  ): Promise<
    | { ok: true; point: EvalPoint }
    | { ok: false; fatal: boolean; reason: string }
  > => {
    const x = toPhysical(u);
    const l0 = callL0(x);
    l2Evaluations++;
    const l2Res = await evalL2Raw(x);
    if (!l2Res.ok) {
      return l2Res;
    }
    const l2 = l2Res.value;
    for (const k of Object.keys(l2.constraints)) l2ConstraintKeys.add(k);
    updateConstraintScales(l0.constraints, l2.constraints);
    const merged = effectiveL2Margins(l0.constraints, l2.constraints);
    const { violation, feasible, worstMargin } = summarizeMargins(
      merged,
      constraintScales,
      constraintTol,
    );
    return {
      ok: true,
      point: {
        u: [...u],
        x,
        inputs: toInputMap(x),
        l0,
        l2,
        discrepancy: l2.objective - l0.objective,
        l2Violation: violation,
        l2Feasible: feasible,
        l2WorstMargin: worstMargin,
      },
    };
  };

  // Step 1: Evaluate initial design x0 on L0 and L2
  const u0 = toNormalized(initialX);
  const initRes = await evaluatePair(u0);
  if (!initRes.ok) {
    throw new Error(
      `Initial L2 evaluation failed at starting design: ${initRes.reason}`,
    );
  }
  const initialPoint = initRes.point;
  samples.push(initialPoint);
  let current = initialPoint;
  let best = initialPoint;

  history.push(
    Object.freeze({
      iteration: 0,
      phase: "initial",
      inputs: Object.freeze({ ...initialPoint.inputs }),
      l0Value: initialPoint.l0.objective,
      l2Value: initialPoint.l2.objective,
      predictedL2Value: initialPoint.l2.objective,
      discrepancy: initialPoint.discrepancy,
      l2Feasible: initialPoint.l2Feasible,
      l2WorstMargin: initialPoint.l2WorstMargin,
      rho: null,
      accepted: true,
      trustRegionRadius,
      stepNorm: 0,
      reason: "Initial design evaluation",
    }),
  );

  // Optional initial Halton anchor points (placed within trust region / box away from u0)
  let anchorSeq = 1;
  let anchorsAdded = 0;
  while (
    anchorsAdded < initialAnchorCount &&
    l2Evaluations < maxL2Evaluations &&
    anchorSeq <= 32
  ) {
    const uCand = new Array<number>(dim);
    for (let i = 0; i < dim; i++) {
      const h = haltonValue(anchorSeq, PRIMES[i % PRIMES.length]!);
      // Sample around initial trust region (scaled to [0.1, 0.9] global spread for good conditioning)
      const lo = Math.max(0.05, u0[i]! - Math.max(trustRegionRadius, 0.35));
      const hi = Math.min(0.95, u0[i]! + Math.max(trustRegionRadius, 0.35));
      uCand[i] = clamp(lo + h * (hi - lo), 0, 1);
    }
    anchorSeq++;
    const minSep = Math.min(
      ...samples.map((s) => euclideanDistance(s.u, uCand)),
    );
    if (minSep < 0.12) continue;

    const anchorRes = await evaluatePair(uCand);
    if (!anchorRes.ok) {
      if (anchorRes.fatal) throw new Error(anchorRes.reason);
      continue;
    }
    const pt = anchorRes.point;
    samples.push(pt);
    anchorsAdded++;

    const improved = isBetterEvalPoint(pt, best);
    if (improved) {
      best = pt;
      current = pt;
    }
    history.push(
      Object.freeze({
        iteration: history.length,
        phase: "initial",
        inputs: Object.freeze({ ...pt.inputs }),
        l0Value: pt.l0.objective,
        l2Value: pt.l2.objective,
        predictedL2Value: pt.l0.objective + initialPoint.discrepancy,
        discrepancy: pt.discrepancy,
        l2Feasible: pt.l2Feasible,
        l2WorstMargin: pt.l2WorstMargin,
        rho: null,
        accepted: improved,
        trustRegionRadius,
        stepNorm: maxNormDiff(pt.u, u0),
        reason: improved
          ? "Initial Halton anchor improved incumbent"
          : "Initial Halton anchor added to surrogate",
      }),
    );
  }

  // Fit helper for objective + constraint discrepancy surrogates
  const fitAllSurrogates = () => {
    const objSurrogate = fitDiscrepancySurrogate(
      samples.map((s) => ({ x: s.x, delta: s.discrepancy })),
      {
        kernel,
        shapeParam: request.shapeParam,
        ridge: request.ridge,
        bounds,
      },
    );
    const constraintSurrogates = new Map<string, RbfDiscrepancyModel>();
    for (const cKey of l2ConstraintKeys) {
      const cSamples: DiscrepancySample[] = [];
      for (const s of samples) {
        const l2m = s.l2.constraints[cKey];
        if (l2m === undefined) continue;
        const l0m = s.l0.constraints[cKey] ?? 0;
        cSamples.push({ x: s.x, delta: l2m - l0m });
      }
      if (cSamples.length > 0) {
        constraintSurrogates.set(
          cKey,
          fitDiscrepancySurrogate(cSamples, {
            kernel,
            shapeParam: request.shapeParam,
            ridge: request.ridge,
            bounds,
          }),
        );
      }
    }
    return { objSurrogate, constraintSurrogates };
  };

  // Step 2..6: Main Trust-Region Model Management Loop
  let converged = false;
  let { objSurrogate, constraintSurrogates } = fitAllSurrogates();
  let trIter = 0;

  while (l2Evaluations < maxL2Evaluations) {
    trIter++;

    const evalCorrected = (u: readonly number[]): SubproblemCandidate => {
      const x = toPhysical(u);
      const l0 = callL0(x);
      const corrObj = l0.objective + objSurrogate.predict(x);
      const corrMargins: Record<string, number> = { ...l0.constraints };
      for (const [cKey, cModel] of constraintSurrogates.entries()) {
        const l0m = l0.constraints[cKey] ?? 0;
        corrMargins[cKey] = l0m + cModel.predict(x);
      }
      const { violation, feasible, worstMargin } = summarizeMargins(
        corrMargins,
        constraintScales,
        constraintTol,
      );
      return {
        u: [...u],
        signedObj: sign * corrObj,
        rawObj: corrObj,
        violation,
        feasible,
        worstMargin,
      };
    };

    const currentCorr = evalCorrected(current.u);
    const trialCand = solveTrustRegionSubproblem(
      current.u,
      trustRegionRadius,
      evalCorrected,
      trIter * 53,
    );

    let proposedU = trialCand.u;
    let phase: "trust-region" | "poisedness" = "trust-region";
    let stepNorm = maxNormDiff(proposedU, current.u);

    // Check if proposed step collides with an already-evaluated L2 sample
    const minDistExisting = Math.min(
      ...samples.map((s) => euclideanDistance(s.u, proposedU)),
    );

    if (minDistExisting < Math.max(1e-4 * trustRegionRadius, 1e-5)) {
      const localNeighbors = samples.filter(
        (s) =>
          euclideanDistance(s.u, current.u) <=
          Math.max(2 * trustRegionRadius, 0.15),
      ).length;

      // If locally poised and trust region is small enough (and feasible), we converged!
      if (
        current.l2Feasible &&
        localNeighbors >= Math.min(dim + 1, 2) &&
        trustRegionRadius <= Math.max(tolX * 5, 0.015)
      ) {
        converged = true;
        break;
      }

      // If not locally poised yet, pick a maximin geometry-improvement probe inside the trust region
      if (localNeighbors < dim + 1) {
        phase = "poisedness";
        let bestProbeU: number[] | null = null;
        let bestMinDist = -1;
        for (let pIdx = 1; pIdx <= 24; pIdx++) {
          const probe = new Array<number>(dim);
          for (let i = 0; i < dim; i++) {
            const lo = Math.max(0, current.u[i]! - trustRegionRadius);
            const hi = Math.min(1, current.u[i]! + trustRegionRadius);
            const h = haltonValue(
              pIdx + trIter * 31,
              PRIMES[i % PRIMES.length]!,
            );
            probe[i] = lo + h * (hi - lo);
          }
          const dMin = Math.min(
            ...samples.map((s) => euclideanDistance(s.u, probe)),
          );
          if (dMin > bestMinDist) {
            bestMinDist = dMin;
            bestProbeU = probe;
          }
        }
        if (bestProbeU && bestMinDist > 1e-5) {
          proposedU = bestProbeU;
          stepNorm = maxNormDiff(proposedU, current.u);
        } else {
          trustRegionRadius *= 0.5;
          if (trustRegionRadius <= tolX && current.l2Feasible) {
            converged = true;
            break;
          }
          continue;
        }
      } else {
        // Already poised and stationary inside current trust region -> shrink radius
        trustRegionRadius = Math.max(minRadius, trustRegionRadius * 0.5);
        if (
          trustRegionRadius <= Math.max(tolX, minRadius) &&
          current.l2Feasible
        ) {
          converged = true;
          break;
        }
        continue;
      }
    }

    // Evaluate proposed step ONCE on authoritative L2
    const predAtProposed =
      phase === "trust-region" ? trialCand : evalCorrected(proposedU);
    const trialRes = await evaluatePair(proposedU);

    if (!trialRes.ok) {
      if (trialRes.fatal) throw new Error(trialRes.reason);
      // Domain rejection at trial point: shrink trust region and continue
      trustRegionRadius = Math.max(minRadius, trustRegionRadius * 0.5);
      history.push(
        Object.freeze({
          iteration: history.length,
          phase,
          inputs: Object.freeze(toInputMap(toPhysical(proposedU))),
          l0Value: Number.NaN,
          l2Value: Number.NaN,
          predictedL2Value: predAtProposed.rawObj,
          discrepancy: Number.NaN,
          l2Feasible: false,
          l2WorstMargin: -Infinity,
          rho: null,
          accepted: false,
          trustRegionRadius,
          stepNorm,
          reason: `Trial rejected by L2 oracle (${trialRes.reason}); shrinking trust region`,
        }),
      );
      if (trustRegionRadius <= minRadius && current.l2Feasible) {
        converged = true;
        break;
      }
      continue;
    }

    const trial = trialRes.point;
    samples.push(trial);

    // Exact trust-region agreement ratio rho_k
    const ared = sign * (current.l2.objective - trial.l2.objective);
    const pred = sign * (currentCorr.rawObj - predAtProposed.rawObj);
    const predScale = 1e-12 * Math.max(1, Math.abs(current.l2.objective));
    const rho = Math.abs(pred) > predScale ? ared / pred : ared > 0 ? 1 : 0;

    let accepted = false;
    let reason = "";

    if (current.l2Feasible && trial.l2Feasible) {
      // Standard TRMM acceptance for feasible iterates
      if (ared > 0 && (rho > acceptRatio || pred <= predScale)) {
        accepted = true;
        current = trial;
        if (isBetterEvalPoint(trial, best)) best = trial;
        if (rho > expandRatio && stepNorm >= 0.65 * trustRegionRadius) {
          trustRegionRadius = Math.min(maxRadius, trustRegionRadius * 1.6);
          reason = `Accepted (rho=${rho.toFixed(3)} > ${expandRatio}); expanded trust region`;
        } else if (rho < shrinkRatio) {
          trustRegionRadius = Math.max(minRadius, trustRegionRadius * 0.5);
          reason = `Accepted (rho=${rho.toFixed(3)} < ${shrinkRatio}); shrunk trust region`;
        } else {
          reason = `Accepted (rho=${rho.toFixed(3)})`;
        }
      } else {
        trustRegionRadius = Math.max(minRadius, trustRegionRadius * 0.5);
        reason = `Rejected (rho=${rho.toFixed(3)}, ared=${ared.toPrecision(3)}); shrunk trust region`;
      }
    } else if (!current.l2Feasible && trial.l2Feasible) {
      // Restored L2 feasibility!
      accepted = true;
      current = trial;
      if (isBetterEvalPoint(trial, best)) best = trial;
      reason = "Accepted: restored L2 feasibility";
    } else if (current.l2Feasible && !trial.l2Feasible) {
      // Violated an L2 constraint -> reject move, keep surrogate sample to learn L2 boundary!
      accepted = false;
      trustRegionRadius = Math.max(minRadius, trustRegionRadius * 0.5);
      reason = `Rejected: L2 constraint violated (worst margin ${trial.l2WorstMargin.toPrecision(3)}); updated constraint surrogate`;
    } else {
      // Both infeasible: feasibility restoration phase
      const vRed = current.l2Violation - trial.l2Violation;
      const vPred = currentCorr.violation - predAtProposed.violation;
      const rhoV = Math.abs(vPred) > 1e-12 ? vRed / vPred : vRed > 0 ? 1 : 0;
      if (vRed > 0) {
        accepted = true;
        current = trial;
        if (isBetterEvalPoint(trial, best)) best = trial;
        if (rhoV > expandRatio) {
          trustRegionRadius = Math.min(maxRadius, trustRegionRadius * 1.4);
        } else if (rhoV < shrinkRatio) {
          trustRegionRadius = Math.max(minRadius, trustRegionRadius * 0.5);
        }
        reason = `Accepted restoration step (violation reduced by ${vRed.toPrecision(3)})`;
      } else {
        trustRegionRadius = Math.max(minRadius, trustRegionRadius * 0.5);
        reason = "Rejected restoration step; shrunk trust region";
      }
    }

    history.push(
      Object.freeze({
        iteration: history.length,
        phase,
        inputs: Object.freeze({ ...trial.inputs }),
        l0Value: trial.l0.objective,
        l2Value: trial.l2.objective,
        predictedL2Value: predAtProposed.rawObj,
        discrepancy: trial.discrepancy,
        l2Feasible: trial.l2Feasible,
        l2WorstMargin: trial.l2WorstMargin,
        rho,
        accepted,
        trustRegionRadius,
        stepNorm,
        reason,
      }),
    );

    // Refit discrepancy surrogates with the newly acquired L2 observation
    ({ objSurrogate, constraintSurrogates } = fitAllSurrogates());

    // Check convergence criteria (only once locally poised & feasible)
    if (current.l2Feasible && samples.length >= Math.min(dim + 1, 3)) {
      const relObjChange =
        Math.abs(ared) / Math.max(1, Math.abs(current.l2.objective));
      if (trustRegionRadius <= tolX) {
        converged = true;
        break;
      }
      if (
        accepted &&
        phase === "trust-region" &&
        stepNorm <= tolX &&
        relObjChange <= tolF
      ) {
        converged = true;
        break;
      }
    }
  }

  let minObservedDiscrepancy = Infinity;
  let maxObservedDiscrepancy = -Infinity;
  for (const s of samples) {
    if (s.discrepancy < minObservedDiscrepancy) {
      minObservedDiscrepancy = s.discrepancy;
    }
    if (s.discrepancy > maxObservedDiscrepancy) {
      maxObservedDiscrepancy = s.discrepancy;
    }
  }

  const surrogateSummary: MultiFidelitySurrogateSummary = Object.freeze({
    kernel,
    sampleCount: objSurrogate.sampleCount,
    meanBias: objSurrogate.meanBias,
    maxAbsTrainingError: objSurrogate.maxAbsTrainingError,
    minObservedDiscrepancy,
    maxObservedDiscrepancy,
    constraintSurrogateCount: constraintSurrogates.size,
  });

  const bestMergedL2Margins = effectiveL2Margins(
    best.l0.constraints,
    best.l2.constraints,
  );

  return Object.freeze({
    converged,
    goal,
    bestInputs: Object.freeze({ ...best.inputs }),
    bestL0Value: best.l0.objective,
    bestL2Value: best.l2.objective,
    initialL2Value: initialPoint.l2.objective,
    discrepancyAtOptimum: best.discrepancy,
    bestFeasible: best.l2Feasible,
    bestL0ConstraintMargins: Object.freeze({ ...best.l0.constraints }),
    bestL2ConstraintMargins: Object.freeze(bestMergedL2Margins),
    l0Evaluations,
    l2Evaluations,
    speedupFactor: l0Evaluations / Math.max(1, l2Evaluations),
    history: Object.freeze(history),
    trustRegionRadius,
    surrogateSummary,
    ...(pageReceipts ? { receipts: Object.freeze(pageReceipts) } : {}),
    elapsedMs: Math.round((performance.now() - started) * 1000) / 1000,
  });
}
