/** Acausal Relational Physics Engine for Manifold.
 *
 * Breaks fixed input -> output worksheet causality by treating every equation
 * `LHS = RHS` as an undirected physical relation:
 *  1. Hopcroft-Karp maximum bipartite matching & Dulmage-Mendelsohn DOF analysis.
 *  2. Tarjan SCC Block Lower Triangularization (BLT) into minimal sequential
 *     1x1 scalar steps and kxk strongly coupled algebraic loops.
 *  3. Symbolic 8-SI dimensional inference (Gauss-Jordan RREF) and absolute
 *     temperature propagation, rejecting unit-mismatched systems cleanly.
 *  4. Damped Newton-Raphson per BLT block with central finite-difference
 *     Jacobians, Armijo backtracking, Tikhonov regularization, and multi-start.
 *  5. Exact implicit sensitivity Jacobian d(x_free)/d(x_pinned) via the
 *     Implicit Function Theorem.
 *  6. `solvePageAcausal` to invert any existing Manifold worksheet in any
 *     direction without rewriting a single equation. */
import {
  evaluate,
  same,
  type Dimension,
  type Quantity,
} from "../notebook/math.ts";
import { scientificQuantity } from "../notebook/scientific.ts";
import {
  SCALAR_DIM,
  TEMP_DIM,
  analyzeAcausalStructure,
  getAcausalAstPair,
  inferDimensionsAndAbsolute,
  isDimensionErrorMessage,
  normalizeDimension,
  parseAcausalRelation,
  type AcausalBlock,
  type AcausalRelation,
  type AcausalStructure,
} from "./acausalStructure.ts";
import type { Page } from "./document.ts";
import {
  isQuantityValue,
  solveDampedLinearSystem,
  solveLinearSystem,
  vectorNormSq,
} from "./solverMath.ts";
import { resolveSymbolReference } from "./systemDslSymbols.ts";
import { project } from "./worksheetProjection.ts";

export {
  analyzeAcausalStructure,
  parseAcausalRelation,
  type AcausalBlock,
  type AcausalRelation,
  type AcausalStructure,
};

export type AcausalPin = Readonly<{ value: number; unit?: string }> | Quantity;

export type AcausalSolveOptions = {
  initialGuesses?: Record<string, number | AcausalPin>;
  tolerance?: number;
  maxIterations?: number;
  computeSensitivities?: boolean;
};

export type AcausalPageSolveOptions = {
  unpin?: string[];
  initialGuesses?: Record<string, number | AcausalPin>;
  tolerance?: number;
  maxIterations?: number;
  computeSensitivities?: boolean;
};

export type AcausalSolveResult = {
  converged: boolean;
  status:
    | "solved"
    | "underdetermined"
    | "overdetermined"
    | "structurally-singular"
    | "diverged"
    | "dimension-mismatch";
  structure: AcausalStructure;
  values: Record<string, Quantity>;
  residuals: Record<string, number>;
  maxResidual: number;
  iterations: number;
  sensitivities: Record<string, Record<string, number>>;
  diagnostics: string[];
};

function freezeQuantity(q: Quantity): Quantity {
  return Object.freeze({
    value: Object.is(q.value, -0) ? 0 : q.value,
    dimension: normalizeDimension(q.dimension),
    ...(q.absolute ? { absolute: true } : {}),
  });
}

function normalizeUnitString(raw: string): string {
  return raw
    .trim()
    .replaceAll("mΩ", "mOhm")
    .replaceAll("kΩ", "kOhm")
    .replaceAll("MΩ", "MOhm")
    .replaceAll("Ω", "ohm")
    .replaceAll("µ", "u")
    .replaceAll("μ", "u")
    .replaceAll("·", "*")
    .replaceAll("²", "^2")
    .replaceAll("³", "^3")
    .replaceAll("−", "-");
}

function pinToQuantity(
  pin: number | AcausalPin,
  fallback?: Quantity,
): Quantity {
  if (typeof pin === "number") {
    if (!Number.isFinite(pin)) {
      throw Error("Pinned value must be a finite real number.");
    }
    if (fallback) {
      return freezeQuantity({
        value: pin,
        dimension: fallback.dimension,
        ...(fallback.absolute ? { absolute: true } : {}),
      });
    }
    return freezeQuantity({ value: pin, dimension: SCALAR_DIM });
  }
  if (isQuantityValue(pin)) {
    if (!Number.isFinite(pin.value)) {
      throw Error("Pinned quantity must have a finite real value.");
    }
    return freezeQuantity(pin);
  }
  if (!Number.isFinite(pin.value)) {
    throw Error("Pinned value must be a finite real number.");
  }
  const rawUnit = pin.unit?.trim();
  if (!rawUnit || rawUnit === "1") {
    return freezeQuantity({ value: pin.value, dimension: SCALAR_DIM });
  }
  if (rawUnit === "°C" || rawUnit === "degC") {
    return freezeQuantity({
      value: pin.value + 273.15,
      dimension: TEMP_DIM,
      absolute: true,
    });
  }
  if (rawUnit === "°F" || rawUnit === "degF") {
    return freezeQuantity({
      value: ((pin.value - 32) * 5) / 9 + 273.15,
      dimension: TEMP_DIM,
      absolute: true,
    });
  }
  const normalized = normalizeUnitString(rawUnit);
  return freezeQuantity(scientificQuantity(pin.value, normalized));
}

// ============================================================================
// NUMERICAL BLOCK SOLVER (DAMPED NEWTON-RAPHSON + ARMIJO + MULTI-START)
// ============================================================================

type EvalOutcome =
  | { kind: "ok"; residuals: number[]; scales: number[] }
  | { kind: "domain-error"; message: string }
  | { kind: "dimension-mismatch"; message: string };

function evaluateBlock(
  blockRels: readonly AcausalRelation[],
  blockVars: readonly string[],
  x: readonly number[],
  resolvedValues: ReadonlyMap<string, Quantity>,
  varDims: ReadonlyMap<string, Dimension>,
  varAbs: ReadonlyMap<string, boolean>,
): EvalOutcome {
  const localMap = new Map<string, Quantity>();
  for (let j = 0; j < blockVars.length; j++) {
    const name = blockVars[j];
    const dim = varDims.get(name) ?? SCALAR_DIM;
    const abs = varAbs.get(name) === true;
    localMap.set(name, {
      value: x[j],
      dimension: dim,
      ...(abs ? { absolute: true } : {}),
    });
  }

  const resolve = (name: string): Quantity => {
    const local = localMap.get(name);
    if (local) return local;
    const known = resolvedValues.get(name);
    if (known) return known;
    throw Error(`Unresolved variable ${name}.`);
  };

  const residuals = new Array<number>(blockRels.length);
  const scales = new Array<number>(blockRels.length);
  for (let i = 0; i < blockRels.length; i++) {
    const rel = blockRels[i];
    const ast = getAcausalAstPair(rel);
    let lhsQ: Quantity;
    let rhsQ: Quantity;
    try {
      lhsQ = evaluate(ast.lhs, resolve, 3);
      rhsQ = evaluate(ast.rhs, resolve, 3);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (isDimensionErrorMessage(message)) {
        return {
          kind: "dimension-mismatch",
          message: `Relation "${rel.id}": ${message}`,
        };
      }
      return { kind: "domain-error", message };
    }
    if (!same(lhsQ.dimension, rhsQ.dimension)) {
      return {
        kind: "dimension-mismatch",
        message: `Dimension mismatch between LHS and RHS of relation "${rel.id}" (${rel.raw}).`,
      };
    }
    if (Boolean(lhsQ.absolute) !== Boolean(rhsQ.absolute)) {
      return {
        kind: "dimension-mismatch",
        message: `Temperature convention mismatch (absolute vs delta) in relation "${rel.id}" (${rel.raw}).`,
      };
    }
    const r = lhsQ.value - rhsQ.value;
    if (!Number.isFinite(r)) {
      return { kind: "domain-error", message: "Non-finite residual." };
    }
    residuals[i] = r;
    scales[i] = Math.max(1, Math.abs(lhsQ.value), Math.abs(rhsQ.value));
  }
  return { kind: "ok", residuals, scales };
}

function maxRelResidual(
  residuals: readonly number[],
  scales: readonly number[],
): number {
  let m = 0;
  for (let i = 0; i < residuals.length; i++) {
    const rel = Math.abs(residuals[i]) / scales[i];
    if (rel > m) m = rel;
  }
  return m;
}

function buildMultiStarts(
  blockVars: readonly string[],
  varAbs: ReadonlyMap<string, boolean>,
  userGuesses: ReadonlyMap<string, number>,
): number[][] {
  const k = blockVars.length;
  const phi = 0.6180339887498949;
  const starts: number[][] = [];

  // Start 0: user guesses where provided, otherwise asymmetric positive defaults
  // (asymmetry breaks Jacobian symmetry on coupled polynomial systems like x^2+y^2=25, x*y=12)
  const s0 = new Array<number>(k);
  let hasAnyUserGuess = false;
  for (let j = 0; j < k; j++) {
    const name = blockVars[j];
    const g = userGuesses.get(name);
    if (g !== undefined && Number.isFinite(g)) {
      s0[j] = g;
      hasAnyUserGuess = true;
    } else if (varAbs.get(name)) {
      s0[j] = 300 + 13.7 * j;
    } else {
      s0[j] = 1.0 + phi * j;
    }
  }
  starts.push(s0);

  // Additional deterministic asymmetric multi-start seeds
  const profiles: ((j: number, isAbs: boolean) => number)[] = [
    (j, isAbs) => (isAbs ? 350 + 19.3 * j : 2.3 + 1.41421356 * j),
    (j, isAbs) => (isAbs ? 260 + 11.1 * j : 10.0 * (1 + 0.37 * j)),
    (j, isAbs) => (isAbs ? 420 + 23.7 * j : 0.1 * (1 + 0.43 * j)),
    (j, isAbs) => (isAbs ? 310 + 7.9 * j : -1.5 * (1 + 0.53 * j)),
    (j, isAbs) => (isAbs ? 500 + 31.1 * j : 100.0 * (1 + 0.29 * j)),
    (j, isAbs) => (isAbs ? 280 + 5.3 * j : 1e-3 * (1 + 0.67 * j)),
    (j, isAbs) =>
      isAbs ? 330 + 17.1 * j : (j % 2 === 0 ? 1 : -1) * (3.1 + 1.7 * j),
  ];

  // If user gave symmetric guesses (e.g. x=1, y=1), also add a slightly perturbed start first
  if (hasAnyUserGuess && k > 1) {
    starts.push(
      s0.map((v, j) => v + (j + 1) * 0.137 * Math.max(1, Math.abs(v))),
    );
  }
  for (const fn of profiles) {
    const seed = new Array<number>(k);
    for (let j = 0; j < k; j++) {
      seed[j] = fn(j, varAbs.get(blockVars[j]) === true);
    }
    starts.push(seed);
  }
  return starts;
}

type BlockSolveResult =
  | { kind: "solved"; x: number[]; iterations: number }
  | { kind: "dimension-mismatch"; message: string; iterations: number }
  | { kind: "diverged"; x: number[]; iterations: number; message: string };

function solveSingleBlock(
  blockRels: readonly AcausalRelation[],
  blockVars: readonly string[],
  resolvedValues: ReadonlyMap<string, Quantity>,
  varDims: ReadonlyMap<string, Dimension>,
  varAbs: ReadonlyMap<string, boolean>,
  userGuesses: ReadonlyMap<string, number>,
  tolerance: number,
  maxIterations: number,
): BlockSolveResult {
  const k = blockVars.length;
  const stopTol = Math.min(tolerance, 1e-11);
  const starts = buildMultiStarts(blockVars, varAbs, userGuesses);

  let totalIterations = 0;
  let bestX = [...starts[0]];
  let bestRel = Infinity;
  let lastError = "Newton-Raphson failed to converge.";

  const fdEps = 1e-6;

  for (const start of starts) {
    const x = [...start];
    let evalCur = evaluateBlock(
      blockRels,
      blockVars,
      x,
      resolvedValues,
      varDims,
      varAbs,
    );
    if (evalCur.kind === "dimension-mismatch") {
      return {
        kind: "dimension-mismatch",
        message: evalCur.message,
        iterations: totalIterations,
      };
    }
    if (evalCur.kind !== "ok") {
      lastError = evalCur.message;
      continue;
    }

    let curRel = maxRelResidual(evalCur.residuals, evalCur.scales);
    if (curRel < bestRel) {
      bestRel = curRel;
      bestX = [...x];
    }
    if (curRel <= stopTol) {
      return { kind: "solved", x, iterations: totalIterations };
    }

    let stalled = false;
    for (let iter = 0; iter < maxIterations; iter++) {
      totalIterations++;
      const F = evalCur.residuals;
      const phiCur = 0.5 * vectorNormSq(F);

      // Build k x k Jacobian via central finite differences (with one-sided boundary fallback)
      const J: number[][] = Array.from({ length: k }, () =>
        new Array<number>(k).fill(0),
      );
      let jacFailed = false;
      for (let j = 0; j < k; j++) {
        const xj = x[j];
        const h = fdEps * Math.max(1, Math.abs(xj));

        x[j] = xj + h;
        const plus = evaluateBlock(
          blockRels,
          blockVars,
          x,
          resolvedValues,
          varDims,
          varAbs,
        );
        x[j] = xj - h;
        const minus = evaluateBlock(
          blockRels,
          blockVars,
          x,
          resolvedValues,
          varDims,
          varAbs,
        );
        x[j] = xj;

        if (plus.kind === "dimension-mismatch") {
          return {
            kind: "dimension-mismatch",
            message: plus.message,
            iterations: totalIterations,
          };
        }
        if (minus.kind === "dimension-mismatch") {
          return {
            kind: "dimension-mismatch",
            message: minus.message,
            iterations: totalIterations,
          };
        }

        if (plus.kind === "ok" && minus.kind === "ok") {
          const inv2h = 1 / (2 * h);
          for (let i = 0; i < k; i++) {
            J[i][j] = (plus.residuals[i] - minus.residuals[i]) * inv2h;
          }
        } else if (plus.kind === "ok") {
          const invH = 1 / h;
          for (let i = 0; i < k; i++) {
            J[i][j] = (plus.residuals[i] - F[i]) * invH;
          }
        } else if (minus.kind === "ok") {
          const invH = 1 / h;
          for (let i = 0; i < k; i++) {
            J[i][j] = (F[i] - minus.residuals[i]) * invH;
          }
        } else {
          jacFailed = true;
          break;
        }
      }

      if (jacFailed) {
        stalled = true;
        break;
      }

      const negF = F.map((v) => -v);

      // Try exact Newton step first, then progressively damped Tikhonov (Levenberg-Marquardt) steps
      const newtonStep = solveLinearSystem(J, negF, 1e-12);
      const dampings = [1e-6, 1e-4, 1e-2, 1, 1e2];

      const tryStep = (
        dx: number[],
      ): {
        accepted: boolean;
        nextEval?: Extract<EvalOutcome, { kind: "ok" }>;
        nextX?: number[];
        dimErr?: string;
      } => {
        // Check descent direction g^T dx < 0 where g = J^T F
        let gDotDx = 0;
        for (let j = 0; j < k; j++) {
          let gj = 0;
          for (let i = 0; i < k; i++) gj += J[i][j] * F[i];
          gDotDx += gj * dx[j];
        }
        if (!Number.isFinite(gDotDx) || gDotDx >= 0) {
          return { accepted: false };
        }

        // Armijo backtracking line search
        const c1 = 1e-4;
        let alpha = 1.0;
        for (let ls = 0; ls < 24; ls++) {
          const trial = new Array<number>(k);
          for (let j = 0; j < k; j++) trial[j] = x[j] + alpha * dx[j];
          const res = evaluateBlock(
            blockRels,
            blockVars,
            trial,
            resolvedValues,
            varDims,
            varAbs,
          );
          if (res.kind === "dimension-mismatch") {
            return { accepted: false, dimErr: res.message };
          }
          if (res.kind === "ok") {
            const phiTrial = 0.5 * vectorNormSq(res.residuals);
            if (
              phiTrial <= phiCur + c1 * alpha * gDotDx ||
              phiTrial < phiCur * (1 - 1e-12)
            ) {
              return { accepted: true, nextEval: res, nextX: trial };
            }
          }
          alpha *= 0.5;
        }
        return { accepted: false };
      };

      let acceptedStep: {
        nextEval: Extract<EvalOutcome, { kind: "ok" }>;
        nextX: number[];
      } | null = null;

      if (newtonStep) {
        const attempt = tryStep(newtonStep);
        if (attempt.dimErr) {
          return {
            kind: "dimension-mismatch",
            message: attempt.dimErr,
            iterations: totalIterations,
          };
        }
        if (attempt.accepted && attempt.nextEval && attempt.nextX) {
          acceptedStep = { nextEval: attempt.nextEval, nextX: attempt.nextX };
        }
      }

      if (!acceptedStep) {
        for (const mu of dampings) {
          const damped = solveDampedLinearSystem(J, negF, mu);
          if (!damped) continue;
          const attempt = tryStep(damped);
          if (attempt.dimErr) {
            return {
              kind: "dimension-mismatch",
              message: attempt.dimErr,
              iterations: totalIterations,
            };
          }
          if (attempt.accepted && attempt.nextEval && attempt.nextX) {
            acceptedStep = { nextEval: attempt.nextEval, nextX: attempt.nextX };
            break;
          }
        }
      }

      if (!acceptedStep) {
        stalled = true;
        break;
      }

      let stepNorm = 0;
      for (let j = 0; j < k; j++) {
        const d =
          Math.abs(acceptedStep.nextX[j] - x[j]) / Math.max(1, Math.abs(x[j]));
        if (d > stepNorm) stepNorm = d;
        x[j] = acceptedStep.nextX[j];
      }
      evalCur = acceptedStep.nextEval;
      curRel = maxRelResidual(evalCur.residuals, evalCur.scales);
      if (curRel < bestRel) {
        bestRel = curRel;
        bestX = [...x];
      }

      if (curRel <= stopTol) {
        return { kind: "solved", x, iterations: totalIterations };
      }
      if (stepNorm < 1e-14) {
        if (curRel <= tolerance) {
          return { kind: "solved", x, iterations: totalIterations };
        }
        stalled = true;
        break;
      }
    }

    if (!stalled && curRel <= tolerance) {
      return { kind: "solved", x, iterations: totalIterations };
    }
  }

  if (bestRel <= tolerance) {
    return { kind: "solved", x: bestX, iterations: totalIterations };
  }

  return {
    kind: "diverged",
    x: bestX,
    iterations: totalIterations,
    message: `${lastError} (best relative residual ${bestRel.toExponential(2)} for [${blockVars.join(", ")}])`,
  };
}

// ============================================================================
// IMPLICIT SENSITIVITY JACOBIAN: d(x_free) / d(x_pinned) = -J_free^-1 * J_pin
// ============================================================================

function computeImplicitSensitivities(
  relations: readonly AcausalRelation[],
  freeVariables: readonly string[],
  pinnedVariables: readonly string[],
  values: ReadonlyMap<string, Quantity>,
): Record<string, Record<string, number>> {
  const n = freeVariables.length;
  const p = pinnedVariables.length;
  if (n === 0 || p === 0 || relations.length !== n) return {};

  const evalAll = (overrides: ReadonlyMap<string, number>): number[] | null => {
    const resolve = (name: string): Quantity => {
      const base = values.get(name);
      if (!base) throw Error(`Missing value for ${name}`);
      const ov = overrides.get(name);
      if (ov === undefined) return base;
      return { ...base, value: ov };
    };
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const ast = getAcausalAstPair(relations[i]);
      try {
        const l = evaluate(ast.lhs, resolve, 3);
        const r = evaluate(ast.rhs, resolve, 3);
        const diff = l.value - r.value;
        if (!Number.isFinite(diff)) return null;
        out[i] = diff;
      } catch {
        return null;
      }
    }
    return out;
  };

  const baseF = evalAll(new Map());
  if (!baseF) return {};

  const fdEps = 1e-6;
  const partialColumn = (varName: string): number[] | null => {
    const q = values.get(varName);
    if (!q) return null;
    const x0 = q.value;
    const h = fdEps * Math.max(1, Math.abs(x0));
    const plus = evalAll(new Map([[varName, x0 + h]]));
    const minus = evalAll(new Map([[varName, x0 - h]]));
    if (plus && minus) {
      const inv2h = 1 / (2 * h);
      return plus.map((v, i) => (v - minus[i]) * inv2h);
    }
    if (plus) {
      const invH = 1 / h;
      return plus.map((v, i) => (v - baseF[i]) * invH);
    }
    if (minus) {
      const invH = 1 / h;
      return minus.map((v, i) => (baseF[i] - v) * invH);
    }
    return null;
  };

  // J_free (n x n)
  const Jfree: number[][] = Array.from({ length: n }, () =>
    new Array<number>(n).fill(0),
  );
  for (let j = 0; j < n; j++) {
    const col = partialColumn(freeVariables[j]);
    if (!col) return {};
    for (let i = 0; i < n; i++) Jfree[i][j] = col[i];
  }

  // J_pinned (n x p) -> solve J_free * s = -J_pinned[:, c] for each pinned variable c
  const sensitivities: Record<string, Record<string, number>> = {};
  for (let i = 0; i < n; i++) {
    sensitivities[freeVariables[i]] = {};
  }

  for (let c = 0; c < p; c++) {
    const pinName = pinnedVariables[c];
    const jpCol = partialColumn(pinName);
    if (!jpCol) continue;
    const negJp = jpCol.map((v) => -v);
    const sol =
      solveLinearSystem(Jfree, negJp, 1e-12) ??
      solveDampedLinearSystem(Jfree, negJp, 1e-10);
    if (!sol) continue;
    for (let i = 0; i < n; i++) {
      const s = Math.abs(sol[i]) < 1e-15 ? 0 : sol[i];
      sensitivities[freeVariables[i]][pinName] = s;
    }
  }

  return sensitivities;
}

// ============================================================================
// PUBLIC SOLVERS: solveAcausalSystem & solvePageAcausal
// ============================================================================

/** Solve a system of undirected physical relations given an arbitrary set of
 * pinned boundary values (`pinned`). */
export function solveAcausalSystem(
  relations: readonly AcausalRelation[],
  pinned: Record<string, number | AcausalPin>,
  options: AcausalSolveOptions = {},
): AcausalSolveResult {
  const tolerance = options.tolerance ?? 1e-10;
  const maxIterations = options.maxIterations ?? 100;
  const wantSensitivities = options.computeSensitivities !== false;

  const pinnedMap = new Map<string, Quantity>();
  const diagnostics: string[] = [];
  for (const [name, rawPin] of Object.entries(pinned)) {
    pinnedMap.set(name, pinToQuantity(rawPin));
  }

  const structure = analyzeAcausalStructure(relations, pinnedMap.keys());
  const valuesOut: Record<string, Quantity> = {};
  for (const [k, q] of pinnedMap) valuesOut[k] = q;

  if (structure.status !== "square") {
    if (structure.status === "underdetermined") {
      diagnostics.push(
        `System is underdetermined (DOF = +${structure.dof}): ${structure.freeVariables.length} free variable(s) for ${structure.equationCount} relation(s). Pin ${structure.dof} more variable(s) or add ${structure.dof} relation(s). Unmatched variables: [${structure.unmatchedVariables.join(", ")}].`,
      );
    } else if (structure.status === "overdetermined") {
      diagnostics.push(
        `System is overdetermined (DOF = ${structure.dof}): ${structure.equationCount} relation(s) for ${structure.freeVariables.length} free variable(s). Unpin ${-structure.dof} variable(s) or remove ${-structure.dof} relation(s). Unmatched equations: [${structure.unmatchedEquations.join(", ")}].`,
      );
    } else {
      diagnostics.push(
        `System is structurally singular (DOF = 0, but maximum matching covers only ${structure.equationCount - structure.unmatchedEquations.length} of ${structure.equationCount} relations). Unmatched equations: [${structure.unmatchedEquations.join(", ")}]; unmatched variables: [${structure.unmatchedVariables.join(", ")}].`,
      );
    }
    return {
      converged: false,
      status: structure.status,
      structure,
      values: valuesOut,
      residuals: {},
      maxResidual: Infinity,
      iterations: 0,
      sensitivities: {},
      diagnostics,
    };
  }

  // Empty square system (0 relations, 0 free variables)
  if (relations.length === 0) {
    return {
      converged: true,
      status: "solved",
      structure,
      values: valuesOut,
      residuals: {},
      maxResidual: 0,
      iterations: 0,
      sensitivities: {},
      diagnostics,
    };
  }

  // Symbolic dimensional inference & consistency check
  const dimInfo = inferDimensionsAndAbsolute(
    relations,
    pinnedMap,
    structure.freeVariables,
  );
  if (!dimInfo.ok) {
    diagnostics.push(...dimInfo.diagnostics);
    return {
      converged: false,
      status: "dimension-mismatch",
      structure,
      values: valuesOut,
      residuals: {},
      maxResidual: Infinity,
      iterations: 0,
      sensitivities: {},
      diagnostics,
    };
  }

  // Convert optional initial guesses to SI numbers
  const userGuesses = new Map<string, number>();
  if (options.initialGuesses) {
    for (const [name, rawGuess] of Object.entries(options.initialGuesses)) {
      const q = pinToQuantity(rawGuess);
      userGuesses.set(name, q.value);
    }
  }

  const relById = new Map<string, AcausalRelation>();
  for (const rel of relations) relById.set(rel.id, rel);

  const resolvedMap = new Map<string, Quantity>(pinnedMap);
  let totalIterations = 0;

  // Solve BLT blocks in topological order
  for (const block of structure.blocks) {
    const blockRels = block.equations.map((id) => relById.get(id)!);
    const blockRes = solveSingleBlock(
      blockRels,
      block.variables,
      resolvedMap,
      dimInfo.dimensions,
      dimInfo.absolutes,
      userGuesses,
      tolerance,
      maxIterations,
    );
    totalIterations += blockRes.iterations;

    if (blockRes.kind === "dimension-mismatch") {
      diagnostics.push(blockRes.message);
      return {
        converged: false,
        status: "dimension-mismatch",
        structure,
        values: valuesOut,
        residuals: {},
        maxResidual: Infinity,
        iterations: totalIterations,
        sensitivities: {},
        diagnostics,
      };
    }

    for (let j = 0; j < block.variables.length; j++) {
      const name = block.variables[j];
      const q = freezeQuantity({
        value: blockRes.x[j],
        dimension: dimInfo.dimensions.get(name) ?? SCALAR_DIM,
        ...(dimInfo.absolutes.get(name) ? { absolute: true } : {}),
      });
      resolvedMap.set(name, q);
      valuesOut[name] = q;
    }

    if (blockRes.kind === "diverged") {
      diagnostics.push(blockRes.message);
      return {
        converged: false,
        status: "diverged",
        structure,
        values: valuesOut,
        residuals: {},
        maxResidual: Infinity,
        iterations: totalIterations,
        sensitivities: {},
        diagnostics,
      };
    }
  }

  // Final full-system residual and dimensional consistency verification
  const residuals: Record<string, number> = {};
  let maxResidual = 0;
  let maxRel = 0;
  const resolveFinal = (name: string): Quantity => {
    const q = resolvedMap.get(name);
    if (!q) throw Error(`Missing resolved value for ${name}.`);
    return q;
  };

  for (const rel of relations) {
    const ast = getAcausalAstPair(rel);
    let lhsQ: Quantity;
    let rhsQ: Quantity;
    try {
      lhsQ = evaluate(ast.lhs, resolveFinal, 3);
      rhsQ = evaluate(ast.rhs, resolveFinal, 3);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      diagnostics.push(`Relation "${rel.id}": ${message}`);
      return {
        converged: false,
        status: isDimensionErrorMessage(message)
          ? "dimension-mismatch"
          : "diverged",
        structure,
        values: valuesOut,
        residuals,
        maxResidual: Infinity,
        iterations: totalIterations,
        sensitivities: {},
        diagnostics,
      };
    }
    if (
      !same(lhsQ.dimension, rhsQ.dimension) ||
      Boolean(lhsQ.absolute) !== Boolean(rhsQ.absolute)
    ) {
      diagnostics.push(
        `Dimension mismatch between LHS and RHS of relation "${rel.id}" (${rel.raw}).`,
      );
      return {
        converged: false,
        status: "dimension-mismatch",
        structure,
        values: valuesOut,
        residuals,
        maxResidual: Infinity,
        iterations: totalIterations,
        sensitivities: {},
        diagnostics,
      };
    }
    const rawR = lhsQ.value - rhsQ.value;
    const cleanR = Math.abs(rawR) === 0 ? 0 : rawR;
    residuals[rel.id] = cleanR;
    const absR = Math.abs(cleanR);
    if (absR > maxResidual) maxResidual = absR;
    const scale = Math.max(1, Math.abs(lhsQ.value), Math.abs(rhsQ.value));
    if (absR / scale > maxRel) maxRel = absR / scale;
  }

  const converged = maxRel <= tolerance;
  if (!converged) {
    diagnostics.push(
      `Final verification residual exceeded tolerance (${maxRel.toExponential(2)} > ${tolerance.toExponential(2)}).`,
    );
    return {
      converged: false,
      status: "diverged",
      structure,
      values: valuesOut,
      residuals,
      maxResidual,
      iterations: totalIterations,
      sensitivities: {},
      diagnostics,
    };
  }

  // Collect pinned variables that participate in the relation system for sensitivity columns
  const activeVars = new Set<string>();
  for (const rel of relations) {
    for (const v of rel.variables) activeVars.add(v);
  }
  const activePinned = [...pinnedMap.keys()].filter((name) =>
    activeVars.has(name),
  );

  const sensitivities = wantSensitivities
    ? computeImplicitSensitivities(
        relations,
        structure.freeVariables,
        activePinned,
        resolvedMap,
      )
    : {};

  return {
    converged: true,
    status: "solved",
    structure,
    values: valuesOut,
    residuals,
    maxResidual,
    iterations: totalIterations,
    sensitivities,
    diagnostics,
  };
}

/** Resolve any worksheet reference (region ID, bare symbol name, or `@symbol`)
 * to its canonical worksheet variable name. */
function resolveWorksheetVarName(
  page: Page,
  projection: ReturnType<typeof project>,
  ref: string,
): string {
  const rid = resolveSymbolReference(page, ref);
  if (rid) {
    const stmt = projection.statements.get(rid);
    if (stmt && !stmt.anonymous) return stmt.name;
  }
  const trimmed = ref.trim();
  return trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
}

/** Solve any existing Manifold worksheet acausally: extracts all resolved
 * derived equations on `page` as undirected relations, automatically pins
 * non-derived leaf inputs EXCEPT those in `options.unpin`, applies all targets
 * in `pinned` (accepting raw IDs, bare symbol names, or `@symbol`), and runs
 * `solveAcausalSystem` with zero equation rewrites. */
export function solvePageAcausal(
  page: Page,
  pinned: Record<string, number | AcausalPin>,
  options: AcausalPageSolveOptions = {},
): AcausalSolveResult {
  const projection = project(page);
  const relations: AcausalRelation[] = [];
  const leafInputs = new Map<string, Quantity>();
  const baselineValues = new Map<string, Quantity>();

  for (const r of page.regions) {
    if (projection.errors.has(r.id)) continue;
    const stmt = projection.statements.get(r.id);
    if (!stmt || stmt.relation !== "=" || stmt.anonymous || stmt.params) {
      continue;
    }
    const q = projection.solved.values.get(stmt.name);
    if (q) baselineValues.set(stmt.name, q);

    const kind = projection.kinds[r.id];
    if (kind === "quantity") {
      if (q) leafInputs.set(stmt.name, q);
    } else if (kind === "equation") {
      const effectiveText = projection.texts[r.id] ?? r.text;
      relations.push(parseAcausalRelation(r.id, effectiveText));
    }
  }

  const unpinSet = new Set<string>();
  for (const ref of options.unpin ?? []) {
    unpinSet.add(resolveWorksheetVarName(page, projection, ref));
  }

  const effectivePinned: Record<string, Quantity> = {};
  for (const [name, q] of leafInputs) {
    if (!unpinSet.has(name)) {
      effectivePinned[name] = q;
    }
  }

  for (const [ref, rawPin] of Object.entries(pinned)) {
    const varName = resolveWorksheetVarName(page, projection, ref);
    const fallback = baselineValues.get(varName);
    effectivePinned[varName] = pinToQuantity(rawPin, fallback);
  }

  // Warm-start free variables from baseline worksheet values, overridden by caller guesses
  const mergedGuesses: Record<string, number | AcausalPin> = {};
  for (const [name, q] of baselineValues) {
    if (!Object.hasOwn(effectivePinned, name)) {
      mergedGuesses[name] = q;
    }
  }
  if (options.initialGuesses) {
    for (const [ref, rawGuess] of Object.entries(options.initialGuesses)) {
      const varName = resolveWorksheetVarName(page, projection, ref);
      const fallback = baselineValues.get(varName);
      mergedGuesses[varName] = pinToQuantity(rawGuess, fallback);
    }
  }

  return solveAcausalSystem(relations, effectivePinned, {
    initialGuesses: mergedGuesses,
    tolerance: options.tolerance,
    maxIterations: options.maxIterations,
    computeSensitivities: options.computeSensitivities,
  });
}
