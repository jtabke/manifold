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
  parse,
  same,
  type Dimension,
  type Expression,
  type Quantity,
} from "../notebook/math.ts";
import {
  functionsForVersion,
  scientificQuantity,
  scientificUnit,
  scientificUnits,
} from "../notebook/scientific.ts";
import type { Page } from "./document.ts";
import { solveDampedLinearSystem, solveLinearSystem } from "./solverMath.ts";
import { resolveSymbolReference } from "./systemDslSymbols.ts";
import { project } from "./worksheetProjection.ts";

export type AcausalRelation = Readonly<{
  id: string;
  raw: string;
  lhsText: string;
  rhsText: string;
  variables: readonly string[];
}>;

export type AcausalPin = Readonly<{ value: number; unit?: string }> | Quantity;

export type AcausalBlock = {
  equations: string[];
  variables: string[];
  coupled: boolean;
};

export type AcausalStructure = {
  status:
    | "square"
    | "underdetermined"
    | "overdetermined"
    | "structurally-singular";
  dof: number;
  freeVariables: string[];
  equationCount: number;
  blocks: AcausalBlock[];
  unmatchedEquations: string[];
  unmatchedVariables: string[];
};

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

const DIM_LEN = 8;
const SCALAR_DIM: Dimension = Object.freeze<Dimension>([0, 0, 0, 0]);
const TEMP_DIM: Dimension = Object.freeze<Dimension>([0, 0, 0, 1]);
const RAD_DIM: Dimension = Object.freeze<Dimension>([0, 0, 0, 0, 0, 0, 0, 1]);
const OHM_DIM: Dimension = Object.freeze<Dimension>([1, 2, -3, 0, -2]);
const IND_DIM: Dimension = Object.freeze<Dimension>([1, 2, -2, 0, -2]);
const CAP_DIM: Dimension = Object.freeze<Dimension>([-1, -2, 4, 0, 2]);
const HZ_DIM: Dimension = Object.freeze<Dimension>([0, 0, -1, 0]);

const V3_BUILTINS = functionsForVersion(3);

type ParsedAstPair = Readonly<{
  lhs: Expression;
  rhs: Expression;
}>;

const relationAstCache = new WeakMap<AcausalRelation, ParsedAstPair>();

function normalizeDimension(raw: readonly number[]): Dimension {
  const out = new Array<number>(DIM_LEN);
  for (let i = 0; i < DIM_LEN; i++) {
    const v = raw[i] ?? 0;
    if (Math.abs(v) < 1e-10) {
      out[i] = 0;
    } else {
      const rounded = Math.round(v * 12) / 12;
      out[i] = Math.abs(v - rounded) < 1e-9 ? rounded : v;
    }
  }
  while (out.length > 4 && out[out.length - 1] === 0) out.pop();
  return Object.freeze([
    out[0] ?? 0,
    out[1] ?? 0,
    out[2] ?? 0,
    out[3] ?? 0,
    ...out.slice(4),
  ] as Dimension);
}

function dimVec8(d: Dimension): number[] {
  return [
    d[0] ?? 0,
    d[1] ?? 0,
    d[2] ?? 0,
    d[3] ?? 0,
    d[4] ?? 0,
    d[5] ?? 0,
    d[6] ?? 0,
    d[7] ?? 0,
  ];
}

function isZeroVec8(v: readonly number[]): boolean {
  for (let i = 0; i < DIM_LEN; i++) {
    if (Math.abs(v[i] ?? 0) >= 1e-9) return false;
  }
  return true;
}

function freezeQuantity(q: Quantity): Quantity {
  return Object.freeze({
    value: Object.is(q.value, -0) ? 0 : q.value,
    dimension: normalizeDimension(q.dimension),
    ...(q.absolute ? { absolute: true } : {}),
  });
}

function isQuantityValue(x: number | AcausalPin): x is Quantity {
  return (
    typeof x === "object" &&
    x !== null &&
    "dimension" in x &&
    Array.isArray(x.dimension)
  );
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

function isNumericLiteral(e: Expression): boolean {
  return (
    e.kind === "number" ||
    (e.kind === "unary" && isNumericLiteral(e.expression))
  );
}

function isPureUnitTree(e: Expression): boolean {
  if (e.kind === "unit") return true;
  if (e.kind === "name") {
    return (
      scientificUnits.has(e.name) || e.name === "degC" || e.name === "degF"
    );
  }
  if (e.kind === "binary") {
    if (e.op === "^")
      return isPureUnitTree(e.left) && isNumericLiteral(e.right);
    if (e.op === "*" || e.op === "/") {
      return isPureUnitTree(e.left) && isPureUnitTree(e.right);
    }
  }
  return false;
}

function isQuantityLiteralWithUnit(e: Expression): boolean {
  if (e.kind === "unary") return isQuantityLiteralWithUnit(e.expression);
  if (e.kind === "binary" && (e.op === "*" || e.op === "/")) {
    const leftNumOrQty =
      isNumericLiteral(e.left) || isQuantityLiteralWithUnit(e.left);
    if (leftNumOrQty && e.right.kind === "unit") return true;
    if (
      isQuantityLiteralWithUnit(e.left) &&
      (isPureUnitTree(e.right) || e.right.kind === "unit")
    ) {
      return true;
    }
  }
  return false;
}

function convertTreeToUnits(e: Expression): Expression {
  if (e.kind === "name") return { kind: "unit", name: e.name };
  if (e.kind === "binary") {
    return {
      ...e,
      left: convertTreeToUnits(e.left),
      right: e.op === "^" ? e.right : convertTreeToUnits(e.right),
    };
  }
  return e;
}

/** Normalize compound unit suffixes attached to numeric literals (e.g. `10 m / s^2`,
 * `0.1 K / W`) into explicit `unit` AST nodes, while tagging all remaining
 * physical variable identifiers with `param: true` so single-letter physics
 * variables such as `m`, `s`, `W`, `N`, `J`, `K` resolve as variables rather
 * than being shadowed by legacy v1 unit names. */
function normalizeAcausalAst(e: Expression): Expression {
  if (e.kind === "number" || e.kind === "unit" || e.kind === "constant") {
    return e;
  }
  if (e.kind === "name") {
    if (e.name === "degC" || e.name === "degF") {
      return { kind: "unit", name: e.name };
    }
    return { kind: "name", name: e.name, param: true };
  }
  if (e.kind === "unary") {
    return { kind: "unary", expression: normalizeAcausalAst(e.expression) };
  }
  if (e.kind === "call") {
    return {
      kind: "call",
      name: e.name,
      args: e.args.map(normalizeAcausalAst),
    };
  }
  if (
    (e.op === "/" || e.op === "*") &&
    isQuantityLiteralWithUnit(e.left) &&
    isPureUnitTree(e.right)
  ) {
    return {
      kind: "binary",
      op: e.op,
      left: normalizeAcausalAst(e.left),
      right: convertTreeToUnits(e.right),
    };
  }
  return {
    kind: "binary",
    op: e.op,
    left: normalizeAcausalAst(e.left),
    right: normalizeAcausalAst(e.right),
  };
}

function collectAcausalVariables(e: Expression, out: Set<string>): void {
  if (e.kind === "name") {
    out.add(e.name);
    return;
  }
  if (e.kind === "unary") {
    collectAcausalVariables(e.expression, out);
    return;
  }
  if (e.kind === "binary") {
    collectAcausalVariables(e.left, out);
    collectAcausalVariables(e.right, out);
    return;
  }
  if (e.kind === "call") {
    if (!Object.hasOwn(V3_BUILTINS, e.name)) out.add(e.name);
    for (let i = 0; i < e.args.length; i++) {
      collectAcausalVariables(e.args[i], out);
    }
  }
}

function splitTopLevelEquality(raw: string): {
  lhsText: string;
  rhsText: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw Error("Acausal relation cannot be empty.");
  }
  if (/^fn\s+[A-Za-z_]/.test(trimmed)) {
    throw Error("Function definitions cannot be used as acausal relations.");
  }
  let depth = 0;
  let splitIndex = -1;
  let opLen = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "(" || ch === "[") {
      depth++;
      continue;
    }
    if (ch === ")" || ch === "]") {
      depth--;
      if (depth < 0) throw Error("Unmatched closing parenthesis or bracket.");
      continue;
    }
    if (depth !== 0) continue;

    if (ch === "≤" || ch === "≥" || ch === "<" || ch === ">") {
      throw Error(
        "Acausal relations must be equalities (= or :=), not inequalities.",
      );
    }
    if (ch === ":" && trimmed[i + 1] === "=") {
      if (splitIndex !== -1) {
        throw Error("Acausal relation must contain a single equality sign.");
      }
      splitIndex = i;
      opLen = 2;
      i++;
      continue;
    }
    if (ch === "=") {
      if (splitIndex !== -1) {
        throw Error("Acausal relation must contain a single equality sign.");
      }
      splitIndex = i;
      opLen = trimmed[i + 1] === "=" ? 2 : 1;
      if (opLen === 2) i++;
    }
  }
  if (depth !== 0) {
    throw Error("Unclosed parenthesis or bracket in acausal relation.");
  }
  if (splitIndex === -1) {
    throw Error("Acausal relation must contain an equality (= or :=).");
  }
  const lhsText = trimmed.slice(0, splitIndex).trim();
  const rhsText = trimmed.slice(splitIndex + opLen).trim();
  if (!lhsText || !rhsText) {
    throw Error("Both sides of an acausal relation must be non-empty.");
  }
  return { lhsText, rhsText };
}

function parseSides(lhsText: string, rhsText: string): ParsedAstPair {
  const lhsStmt = parse(`__lhs = ${lhsText}`, undefined, 3);
  const rhsStmt = parse(`__rhs = ${rhsText}`, undefined, 3);
  return Object.freeze({
    lhs: normalizeAcausalAst(lhsStmt.expression),
    rhs: normalizeAcausalAst(rhsStmt.expression),
  });
}

function getAstPair(relation: AcausalRelation): ParsedAstPair {
  const cached = relationAstCache.get(relation);
  if (cached) return cached;
  const parsed = parseSides(relation.lhsText, relation.rhsText);
  relationAstCache.set(relation, parsed);
  return parsed;
}

/** Parse an arbitrary undirected equation `LHS = RHS` (or `LHS := RHS`) with
 * arbitrary expressions on both sides into an `AcausalRelation`. */
export function parseAcausalRelation(
  id: string,
  text: string,
): AcausalRelation {
  const { lhsText, rhsText } = splitTopLevelEquality(text);
  const ast = parseSides(lhsText, rhsText);
  const vars = new Set<string>();
  collectAcausalVariables(ast.lhs, vars);
  collectAcausalVariables(ast.rhs, vars);
  const relation: AcausalRelation = Object.freeze({
    id,
    raw: text,
    lhsText,
    rhsText,
    variables: Object.freeze([...vars]),
  });
  relationAstCache.set(relation, ast);
  return relation;
}

// ============================================================================
// STRUCTURAL ANALYSIS: HOPCROFT-KARP + DULMAGE-MENDELSOHN + TARJAN BLT
// ============================================================================

/** Perform exact Dulmage-Mendelsohn structural decomposition and Tarjan BLT
 * block-triangularization on an acausal relation system given pinned variables. */
export function analyzeAcausalStructure(
  relations: readonly AcausalRelation[],
  pinnedNames: Iterable<string>,
): AcausalStructure {
  const pinnedSet = new Set(pinnedNames);
  const freeVariables: string[] = [];
  const varIndex = new Map<string, number>();

  for (const rel of relations) {
    for (const v of rel.variables) {
      if (pinnedSet.has(v)) continue;
      if (!varIndex.has(v)) {
        varIndex.set(v, freeVariables.length);
        freeVariables.push(v);
      }
    }
  }

  const m = relations.length;
  const n = freeVariables.length;
  const dof = n - m;

  // Bipartite adjacency: eqAdj[u] = sorted list of free variable indices in eq u
  const eqAdj: number[][] = relations.map((rel) => {
    const indices: number[] = [];
    const seen = new Set<number>();
    for (const v of rel.variables) {
      const idx = varIndex.get(v);
      if (idx !== undefined && !seen.has(idx)) {
        seen.add(idx);
        indices.push(idx);
      }
    }
    return indices;
  });

  // Hopcroft-Karp maximum bipartite matching
  const pairU = new Int32Array(m).fill(-1);
  const pairV = new Int32Array(n).fill(-1);
  const dist = new Float64Array(m);
  let distNil = Infinity;

  const bfs = (): boolean => {
    const queue: number[] = [];
    let head = 0;
    distNil = Infinity;
    for (let u = 0; u < m; u++) {
      if (pairU[u] === -1) {
        dist[u] = 0;
        queue.push(u);
      } else {
        dist[u] = Infinity;
      }
    }
    while (head < queue.length) {
      const u = queue[head++];
      if (dist[u] >= distNil) continue;
      const neighbors = eqAdj[u];
      for (let i = 0; i < neighbors.length; i++) {
        const v = neighbors[i];
        const nextU = pairV[v];
        if (nextU === -1) {
          distNil = dist[u] + 1;
        } else if (dist[nextU] === Infinity) {
          dist[nextU] = dist[u] + 1;
          queue.push(nextU);
        }
      }
    }
    return distNil !== Infinity;
  };

  const dfs = (u: number): boolean => {
    const neighbors = eqAdj[u];
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i];
      const nextU = pairV[v];
      if (nextU === -1) {
        if (dist[u] + 1 === distNil) {
          pairU[u] = v;
          pairV[v] = u;
          return true;
        }
      } else if (dist[nextU] === dist[u] + 1 && dfs(nextU)) {
        pairU[u] = v;
        pairV[v] = u;
        return true;
      }
    }
    dist[u] = Infinity;
    return false;
  };

  let matchingSize = 0;
  while (bfs()) {
    for (let u = 0; u < m; u++) {
      if (pairU[u] === -1 && dfs(u)) {
        matchingSize++;
      }
    }
  }

  const unmatchedEquations: string[] = [];
  for (let u = 0; u < m; u++) {
    if (pairU[u] === -1) unmatchedEquations.push(relations[u].id);
  }
  const unmatchedVariables: string[] = [];
  for (let v = 0; v < n; v++) {
    if (pairV[v] === -1) unmatchedVariables.push(freeVariables[v]);
  }

  let status: AcausalStructure["status"];
  if (dof > 0) {
    status = "underdetermined";
  } else if (dof < 0) {
    status = "overdetermined";
  } else if (matchingSize < m) {
    status = "structurally-singular";
  } else {
    status = "square";
  }

  // Tarjan's Strongly Connected Components (BLT) on the directed dependency graph:
  // Edge u -> w exists when matched equation u references variable v = pairU[w] (w != u).
  // Tarjan pops sink SCCs (dependencies) first, directly yielding BLT solve order!
  const depGraph: number[][] = Array.from({ length: m }, () => []);
  for (let u = 0; u < m; u++) {
    if (pairU[u] === -1) continue;
    const neighbors = eqAdj[u];
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i];
      const w = pairV[v];
      if (w !== -1 && w !== u) {
        depGraph[u].push(w);
      }
    }
  }

  let tarjanIndex = 0;
  const indices = new Int32Array(m).fill(-1);
  const lowlink = new Int32Array(m).fill(0);
  const onStack = new Uint8Array(m);
  const stack: number[] = [];
  const blocks: AcausalBlock[] = [];

  const strongConnect = (u: number): void => {
    indices[u] = tarjanIndex;
    lowlink[u] = tarjanIndex;
    tarjanIndex++;
    stack.push(u);
    onStack[u] = 1;

    const deps = depGraph[u];
    for (let i = 0; i < deps.length; i++) {
      const w = deps[i];
      if (indices[w] === -1) {
        strongConnect(w);
        if (lowlink[w] < lowlink[u]) lowlink[u] = lowlink[w];
      } else if (onStack[w]) {
        if (indices[w] < lowlink[u]) lowlink[u] = indices[w];
      }
    }

    if (lowlink[u] === indices[u]) {
      const comp: number[] = [];
      for (;;) {
        const w = stack.pop()!;
        onStack[w] = 0;
        comp.push(w);
        if (w === u) break;
      }
      comp.sort((a, b) => a - b);
      blocks.push({
        equations: comp.map((idx) => relations[idx].id),
        variables: comp.map((idx) => freeVariables[pairU[idx]]),
        coupled: comp.length > 1,
      });
    }
  };

  for (let u = 0; u < m; u++) {
    if (pairU[u] !== -1 && indices[u] === -1) {
      strongConnect(u);
    }
  }

  return {
    status,
    dof,
    freeVariables,
    equationCount: m,
    blocks,
    unmatchedEquations,
    unmatchedVariables,
  };
}

// ============================================================================
// SYMBOLIC DIMENSIONAL INFERENCE & ABSOLUTE TEMPERATURE PROPAGATION
// ============================================================================

type SymDim = {
  constant: number[]; // length 8
  coeffs: Map<number, number>; // freeVarIdx -> scalar coeff
};

type DimConstraint = {
  coeffs: Map<number, number>;
  rhs: number[]; // sum_j coeffs[j] * D_j = rhs
  relationId: string;
  reason: string;
};

function zeroSymDim(): SymDim {
  return { constant: new Array<number>(DIM_LEN).fill(0), coeffs: new Map() };
}

function constSymDim(d: Dimension): SymDim {
  return { constant: dimVec8(d), coeffs: new Map() };
}

function varSymDim(idx: number): SymDim {
  const coeffs = new Map<number, number>();
  coeffs.set(idx, 1);
  return { constant: new Array<number>(DIM_LEN).fill(0), coeffs };
}

function scaleSymDim(a: SymDim, factor: number): SymDim {
  const constant = a.constant.map((v) => v * factor);
  const coeffs = new Map<number, number>();
  if (Math.abs(factor) >= 1e-12) {
    for (const [k, v] of a.coeffs) {
      const scaled = v * factor;
      if (Math.abs(scaled) >= 1e-12) coeffs.set(k, scaled);
    }
  }
  return { constant, coeffs };
}

function combineSymDim(a: SymDim, b: SymDim, sign: 1 | -1): SymDim {
  const constant = new Array<number>(DIM_LEN);
  for (let i = 0; i < DIM_LEN; i++) {
    constant[i] = a.constant[i] + sign * b.constant[i];
  }
  const coeffs = new Map<number, number>(a.coeffs);
  for (const [k, v] of b.coeffs) {
    const next = (coeffs.get(k) ?? 0) + sign * v;
    if (Math.abs(next) < 1e-12) coeffs.delete(k);
    else coeffs.set(k, next);
  }
  return { constant, coeffs };
}

function tryEvalConstantScalar(e: Expression): number | null {
  try {
    const q = evaluate(
      e,
      () => {
        throw Error("non-constant");
      },
      3,
    );
    if (same(q.dimension, SCALAR_DIM) && Number.isFinite(q.value)) {
      return q.value;
    }
  } catch {
    /* expression contains variables */
  }
  return null;
}

function isDimensionErrorMessage(msg: string): boolean {
  return (
    /units do not match/i.test(msg) ||
    /matching units/i.test(msg) ||
    /compatible units/i.test(msg) ||
    /share the same units/i.test(msg) ||
    /dimensionless/i.test(msg) ||
    /temperature/i.test(msg) ||
    /celsius/i.test(msg) ||
    /requires [RLCf] in /i.test(msg) ||
    /unsupported engineering unit/i.test(msg) ||
    /needs a plain numeric value/i.test(msg)
  );
}

function inferDimensionsAndAbsolute(
  relations: readonly AcausalRelation[],
  pinned: ReadonlyMap<string, Quantity>,
  freeVariables: readonly string[],
): {
  ok: boolean;
  dimensions: Map<string, Dimension>;
  absolutes: Map<string, boolean>;
  diagnostics: string[];
} {
  const freeIndex = new Map<string, number>();
  for (let i = 0; i < freeVariables.length; i++) {
    freeIndex.set(freeVariables[i], i);
  }

  const constraints: DimConstraint[] = [];
  const diagnostics: string[] = [];

  const addEqual = (
    a: SymDim,
    b: SymDim,
    relationId: string,
    reason: string,
  ) => {
    // a.constant + sum a.c_j D_j = b.constant + sum b.c_j D_j
    // => sum (a.c_j - b.c_j) D_j = b.constant - a.constant
    const diff = combineSymDim(a, b, -1);
    const rhs = diff.constant.map((v) => -v);
    constraints.push({ coeffs: diff.coeffs, rhs, relationId, reason });
  };

  const addZero = (a: SymDim, relationId: string, reason: string) => {
    addEqual(a, zeroSymDim(), relationId, reason);
  };

  const analyzeExpr = (e: Expression, relationId: string): SymDim => {
    if (e.kind === "number" || e.kind === "constant") return zeroSymDim();
    if (e.kind === "unit") {
      if (e.name === "degC" || e.name === "degF") return constSymDim(TEMP_DIM);
      return constSymDim(scientificUnit(e.name).dimension);
    }
    if (e.kind === "name") {
      const p = pinned.get(e.name);
      if (p) return constSymDim(p.dimension);
      const idx = freeIndex.get(e.name);
      if (idx !== undefined) return varSymDim(idx);
      return zeroSymDim();
    }
    if (e.kind === "unary") return analyzeExpr(e.expression, relationId);
    if (e.kind === "binary") {
      if (
        e.op === "*" &&
        e.right.kind === "unit" &&
        (e.right.name === "degC" || e.right.name === "degF")
      ) {
        const leftDim = analyzeExpr(e.left, relationId);
        addZero(
          leftDim,
          relationId,
          "Temperature literal requires plain number",
        );
        return constSymDim(TEMP_DIM);
      }
      const left = analyzeExpr(e.left, relationId);
      const right = analyzeExpr(e.right, relationId);
      if (e.op === "+" || e.op === "-") {
        addEqual(
          left,
          right,
          relationId,
          `Mismatched units across '${e.op}' in relation ${relationId}`,
        );
        return left.coeffs.size <= right.coeffs.size ? left : right;
      }
      if (e.op === "*") return combineSymDim(left, right, 1);
      if (e.op === "/") return combineSymDim(left, right, -1);
      if (e.op === "^") {
        addZero(
          right,
          relationId,
          `Exponent must be dimensionless in ${relationId}`,
        );
        const expVal = tryEvalConstantScalar(e.right);
        if (expVal !== null) {
          return scaleSymDim(left, expVal);
        }
        addZero(
          left,
          relationId,
          `Base of variable exponent must be dimensionless in ${relationId}`,
        );
        return zeroSymDim();
      }
    }
    if (e.kind === "call") {
      const argDims = e.args.map((a) => analyzeExpr(a, relationId));
      const fn = e.name;
      if (fn === "sqrt") return scaleSymDim(argDims[0], 0.5);
      if (fn === "cbrt") return scaleSymDim(argDims[0], 1 / 3);
      if (fn === "abs") return argDims[0];
      if (
        fn === "min" ||
        fn === "max" ||
        fn === "clamp" ||
        fn === "z_mag" ||
        fn === "norm2" ||
        fn === "norm3" ||
        fn === "z_par_mag"
      ) {
        for (let i = 1; i < argDims.length; i++) {
          addEqual(
            argDims[0],
            argDims[i],
            relationId,
            `${fn} arguments must share matching units in ${relationId}`,
          );
        }
        return argDims[0];
      }
      if (fn === "sin" || fn === "cos" || fn === "tan") {
        return zeroSymDim();
      }
      if (fn === "asin" || fn === "acos" || fn === "atan") {
        addZero(
          argDims[0],
          relationId,
          `${fn} needs dimensionless argument in ${relationId}`,
        );
        return constSymDim(RAD_DIM);
      }
      if (fn === "atan2" || fn === "z_phase") {
        addEqual(
          argDims[0],
          argDims[1],
          relationId,
          `${fn} arguments must share matching units in ${relationId}`,
        );
        return constSymDim(RAD_DIM);
      }
      if (fn === "select") {
        addEqual(
          argDims[1],
          argDims[2],
          relationId,
          `select branches must share matching units in ${relationId}`,
        );
        return argDims[1];
      }
      if (
        fn === "if_lt" ||
        fn === "if_le" ||
        fn === "if_gt" ||
        fn === "if_ge"
      ) {
        addEqual(
          argDims[0],
          argDims[1],
          relationId,
          `${fn} compared arguments must match in ${relationId}`,
        );
        addEqual(
          argDims[2],
          argDims[3],
          relationId,
          `${fn} branches must match in ${relationId}`,
        );
        return argDims[2];
      }
      if (fn === "smoothstep") {
        addEqual(
          argDims[0],
          argDims[1],
          relationId,
          `smoothstep edges must match in ${relationId}`,
        );
        addEqual(
          argDims[0],
          argDims[2],
          relationId,
          `smoothstep input must match edges in ${relationId}`,
        );
        return zeroSymDim();
      }
      if (fn === "dot2" || fn === "cross_z") {
        addEqual(
          argDims[0],
          argDims[1],
          relationId,
          `${fn} vector A units must match in ${relationId}`,
        );
        addEqual(
          argDims[2],
          argDims[3],
          relationId,
          `${fn} vector B units must match in ${relationId}`,
        );
        return combineSymDim(argDims[0], argDims[2], 1);
      }
      if (fn === "dot3") {
        addEqual(
          argDims[0],
          argDims[1],
          relationId,
          `dot3 vector A units must match in ${relationId}`,
        );
        addEqual(
          argDims[0],
          argDims[2],
          relationId,
          `dot3 vector A units must match in ${relationId}`,
        );
        addEqual(
          argDims[3],
          argDims[4],
          relationId,
          `dot3 vector B units must match in ${relationId}`,
        );
        addEqual(
          argDims[3],
          argDims[5],
          relationId,
          `dot3 vector B units must match in ${relationId}`,
        );
        return combineSymDim(argDims[0], argDims[3], 1);
      }
      if (fn === "z_rlc_mag" || fn === "z_rlc_phase") {
        addEqual(
          argDims[0],
          constSymDim(OHM_DIM),
          relationId,
          `${fn} requires R in ohm`,
        );
        addEqual(
          argDims[1],
          constSymDim(IND_DIM),
          relationId,
          `${fn} requires L in H`,
        );
        addEqual(
          argDims[2],
          constSymDim(CAP_DIM),
          relationId,
          `${fn} requires C in F`,
        );
        addEqual(
          argDims[3],
          constSymDim(HZ_DIM),
          relationId,
          `${fn} requires f in Hz`,
        );
        return constSymDim(fn === "z_rlc_mag" ? OHM_DIM : RAD_DIM);
      }
      if (fn === "interp" && argDims.length >= 5) {
        for (let k = 1; k < argDims.length; k += 2) {
          addEqual(
            argDims[0],
            argDims[k],
            relationId,
            `interp x-knots must match x in ${relationId}`,
          );
        }
        for (let k = 4; k < argDims.length; k += 2) {
          addEqual(
            argDims[2],
            argDims[k],
            relationId,
            `interp y-knots must match in ${relationId}`,
          );
        }
        return argDims[2];
      }
      if (
        fn === "exp" ||
        fn === "ln" ||
        fn === "log10" ||
        fn === "db20" ||
        fn === "db10" ||
        fn === "sinh" ||
        fn === "cosh" ||
        fn === "tanh" ||
        fn === "floor" ||
        fn === "ceil" ||
        fn === "round" ||
        fn === "step"
      ) {
        if (argDims.length > 0 && fn !== "step") {
          addZero(
            argDims[0],
            relationId,
            `${fn} requires dimensionless argument in ${relationId}`,
          );
        }
        return zeroSymDim();
      }
    }
    return zeroSymDim();
  };

  for (const rel of relations) {
    const ast = getAstPair(rel);
    const lDim = analyzeExpr(ast.lhs, rel.id);
    const rDim = analyzeExpr(ast.rhs, rel.id);
    addEqual(
      lDim,
      rDim,
      rel.id,
      `Dimension mismatch between LHS and RHS of relation "${rel.id}" (${rel.raw})`,
    );
  }

  // Build augmented matrix [C | R] of size numConstraints x (nFree + 8) and compute RREF
  const nFree = freeVariables.length;
  const rows: { c: number[]; r: number[]; reason: string }[] = constraints.map(
    (con) => {
      const c = new Array<number>(nFree).fill(0);
      for (const [col, val] of con.coeffs) c[col] = val;
      return { c, r: [...con.rhs], reason: con.reason };
    },
  );

  // Quick direct contradiction check before elimination for the cleanest diagnostic
  for (const row of rows) {
    if (row.c.every((v) => Math.abs(v) < 1e-10) && !isZeroVec8(row.r)) {
      diagnostics.push(row.reason);
      return {
        ok: false,
        dimensions: new Map(),
        absolutes: new Map(),
        diagnostics,
      };
    }
  }

  let pivotRow = 0;
  const pivotCols: number[] = [];
  for (let col = 0; col < nFree && pivotRow < rows.length; col++) {
    let best = pivotRow;
    let maxAbs = Math.abs(rows[pivotRow].c[col]);
    for (let r = pivotRow + 1; r < rows.length; r++) {
      const a = Math.abs(rows[r].c[col]);
      if (a > maxAbs) {
        maxAbs = a;
        best = r;
      }
    }
    if (maxAbs < 1e-10) continue;
    if (best !== pivotRow) {
      const tmp = rows[pivotRow];
      rows[pivotRow] = rows[best];
      rows[best] = tmp;
    }
    const diag = rows[pivotRow].c[col];
    for (let j = col; j < nFree; j++) rows[pivotRow].c[j] /= diag;
    for (let d = 0; d < DIM_LEN; d++) rows[pivotRow].r[d] /= diag;

    for (let r = 0; r < rows.length; r++) {
      if (r === pivotRow) continue;
      const factor = rows[r].c[col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j < nFree; j++) {
        rows[r].c[j] -= factor * rows[pivotRow].c[j];
      }
      for (let d = 0; d < DIM_LEN; d++) {
        rows[r].r[d] -= factor * rows[pivotRow].r[d];
      }
    }
    pivotCols.push(col);
    pivotRow++;
  }

  // Check for contradictions in zero-coefficient rows
  for (let r = pivotRow; r < rows.length; r++) {
    if (!isZeroVec8(rows[r].r)) {
      diagnostics.push(rows[r].reason);
      return {
        ok: false,
        dimensions: new Map(),
        absolutes: new Map(),
        diagnostics,
      };
    }
  }

  // Assign solved dimensions (any unconstrained dimension basis defaults to dimensionless 0)
  const solvedDimVecs: number[][] = Array.from({ length: nFree }, () =>
    new Array<number>(DIM_LEN).fill(0),
  );
  for (let i = 0; i < pivotCols.length; i++) {
    const col = pivotCols[i];
    solvedDimVecs[col] = [...rows[i].r];
  }

  const dimensions = new Map<string, Dimension>();
  for (let i = 0; i < nFree; i++) {
    dimensions.set(freeVariables[i], normalizeDimension(solvedDimVecs[i]));
  }

  // Absolute-temperature flag propagation (`°C` / `°F` stored internally as K with `absolute: true`).
  const absolutes = new Map<string, boolean | undefined>();
  for (const [name, q] of pinned) {
    absolutes.set(name, Boolean(q.absolute));
  }
  for (const name of freeVariables) {
    const dim = dimensions.get(name)!;
    if (!same(dim, TEMP_DIM)) {
      absolutes.set(name, false);
    } else {
      absolutes.set(name, undefined);
    }
  }

  const exprAbs = (e: Expression): boolean | undefined => {
    if (e.kind === "number" || e.kind === "constant") return false;
    if (e.kind === "unit") return e.name === "degC" || e.name === "degF";
    if (e.kind === "name") return absolutes.get(e.name);
    if (e.kind === "unary") return false;
    if (e.kind === "call") return false;
    if (e.kind === "binary") {
      if (
        e.op === "*" &&
        e.right.kind === "unit" &&
        (e.right.name === "degC" || e.right.name === "degF")
      ) {
        return true;
      }
      if (e.op === "*" || e.op === "/" || e.op === "^") return false;
      const la = exprAbs(e.left);
      const ra = exprAbs(e.right);
      if (e.op === "+") {
        if (la === true || ra === true) return true;
        if (la === false && ra === false) return false;
        return undefined;
      }
      if (e.op === "-") {
        if (ra === true) return false;
        if (la === true && ra === false) return true;
        if (la === false && ra === false) return false;
        return undefined;
      }
    }
    return undefined;
  };

  let changed = true;
  const setAbs = (name: string, val: boolean): boolean => {
    const cur = absolutes.get(name);
    if (cur === undefined) {
      absolutes.set(name, val);
      changed = true;
      return true;
    }
    return cur === val;
  };

  const propagateExpr = (e: Expression, expected?: boolean): boolean => {
    if (e.kind === "name" && expected !== undefined) {
      return setAbs(e.name, expected);
    }
    if (e.kind === "unary") {
      return propagateExpr(e.expression, false);
    }
    if (e.kind === "binary") {
      if (
        e.op === "*" &&
        e.right.kind === "unit" &&
        (e.right.name === "degC" || e.right.name === "degF")
      ) {
        return expected === undefined || expected === true;
      }
      if (e.op === "*" || e.op === "/" || e.op === "^") {
        return propagateExpr(e.left, false) && propagateExpr(e.right, false);
      }
      const la = exprAbs(e.left);
      const ra = exprAbs(e.right);
      if (e.op === "+") {
        if (la === true && !propagateExpr(e.right, false)) return false;
        if (ra === true && !propagateExpr(e.left, false)) return false;
        if (expected === true) {
          if (la === false && !propagateExpr(e.right, true)) return false;
          if (ra === false && !propagateExpr(e.left, true)) return false;
        } else if (expected === false) {
          if (!propagateExpr(e.left, false) || !propagateExpr(e.right, false)) {
            return false;
          }
        }
        return propagateExpr(e.left) && propagateExpr(e.right);
      }
      if (e.op === "-") {
        // In math.ts: `a - b` where `b` is absolute requires `a` to be absolute, yielding delta (false).
        if (ra === true && !propagateExpr(e.left, true)) return false;
        if (expected === true) {
          if (!propagateExpr(e.left, true) || !propagateExpr(e.right, false)) {
            return false;
          }
        } else if (expected === false) {
          if (la === true && !propagateExpr(e.right, true)) return false;
          if (la === false && !propagateExpr(e.right, false)) return false;
        }
        return propagateExpr(e.left) && propagateExpr(e.right);
      }
    }
    return true;
  };

  for (
    let pass = 0;
    pass < relations.length + freeVariables.length + 4 && changed;
    pass++
  ) {
    changed = false;
    for (const rel of relations) {
      const ast = getAstPair(rel);
      const la = exprAbs(ast.lhs);
      const ra = exprAbs(ast.rhs);
      if (la !== undefined && ra !== undefined && la !== ra) {
        diagnostics.push(
          `Temperature convention mismatch (absolute °C vs temperature difference K) in relation "${rel.id}" (${rel.raw}).`,
        );
        return {
          ok: false,
          dimensions,
          absolutes: new Map(),
          diagnostics,
        };
      }
      const okL = propagateExpr(ast.lhs, ra);
      const okR = propagateExpr(ast.rhs, la);
      if (!okL || !okR) {
        diagnostics.push(
          `Incompatible absolute temperature usage in relation "${rel.id}" (${rel.raw}).`,
        );
        return {
          ok: false,
          dimensions,
          absolutes: new Map(),
          diagnostics,
        };
      }
    }
  }

  const finalAbsolutes = new Map<string, boolean>();
  for (const name of freeVariables) {
    finalAbsolutes.set(name, absolutes.get(name) === true);
  }

  return {
    ok: true,
    dimensions,
    absolutes: finalAbsolutes,
    diagnostics,
  };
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
    const ast = getAstPair(rel);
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

function normSq(v: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i] * v[i];
  return s;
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
      const phiCur = 0.5 * normSq(F);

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
      const candidates: (number[] | null)[] = [
        solveLinearSystem(J, negF, 1e-12),
      ];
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
            const phiTrial = 0.5 * normSq(res.residuals);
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

      if (candidates[0]) {
        const attempt = tryStep(candidates[0]);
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
      const ast = getAstPair(relations[i]);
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
    const ast = getAstPair(rel);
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
