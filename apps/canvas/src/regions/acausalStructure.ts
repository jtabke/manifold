/** Pure Structural Analysis & Symbolic 8-SI Dimensional Inference Core for
 * Manifold's Acausal Relational Physics Engine.
 *
 * Strict leaf module (zero imports from `acausalSolver.ts` or canvas state):
 *  1. Undirected relation parsing (`LHS = RHS` / `LHS := RHS`) and unit-suffix
 *     AST normalization (`parseAcausalRelation`).
 *  2. Hopcroft-Karp maximum bipartite matching, Dulmage-Mendelsohn DOF
 *     classification, and Tarjan SCC Block Lower Triangularization (BLT)
 *     (`analyzeAcausalStructure`).
 *  3. Symbolic 8-SI dimensional inference via Gauss-Jordan RREF and absolute
 *     temperature convention propagation (`inferDimensionsAndAbsolute`). */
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
  scientificUnit,
  scientificUnits,
} from "../notebook/scientific.ts";

export type AcausalRelation = Readonly<{
  id: string;
  raw: string;
  lhsText: string;
  rhsText: string;
  variables: readonly string[];
}>;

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

export type AcausalParsedAstPair = Readonly<{
  lhs: Expression;
  rhs: Expression;
}>;

export type AcausalDimensionInference = {
  ok: boolean;
  dimensions: Map<string, Dimension>;
  absolutes: Map<string, boolean>;
  diagnostics: string[];
};

const DIM_LEN = 8;
export const SCALAR_DIM: Dimension = Object.freeze<Dimension>([0, 0, 0, 0]);
export const TEMP_DIM: Dimension = Object.freeze<Dimension>([0, 0, 0, 1]);
const RAD_DIM: Dimension = Object.freeze<Dimension>([0, 0, 0, 0, 0, 0, 0, 1]);
const OHM_DIM: Dimension = Object.freeze<Dimension>([1, 2, -3, 0, -2]);
const IND_DIM: Dimension = Object.freeze<Dimension>([1, 2, -2, 0, -2]);
const CAP_DIM: Dimension = Object.freeze<Dimension>([-1, -2, 4, 0, 2]);
const HZ_DIM: Dimension = Object.freeze<Dimension>([0, 0, -1, 0]);

const V3_BUILTINS = functionsForVersion(3);

const relationAstCache = new WeakMap<AcausalRelation, AcausalParsedAstPair>();

export function normalizeDimension(raw: readonly number[]): Dimension {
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
  const normalized: Dimension = [
    out[0] ?? 0,
    out[1] ?? 0,
    out[2] ?? 0,
    out[3] ?? 0,
    ...out.slice(4),
  ];
  return Object.freeze(normalized);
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

function isNumericLiteral(e: Expression): boolean {
  return (
    e.kind === "number" ||
    (e.kind === "unary" && isNumericLiteral(e.expression))
  );
}

function isPureUnitTree(e: Expression, allowUnmarkedNames = true): boolean {
  if (e.kind === "unit") return true;
  if (e.kind === "name") {
    return (
      allowUnmarkedNames &&
      (scientificUnits.has(e.name) || e.name === "degC" || e.name === "degF")
    );
  }
  if (e.kind === "binary") {
    if (e.op === "^")
      return (
        isPureUnitTree(e.left, allowUnmarkedNames) && isNumericLiteral(e.right)
      );
    if (e.op === "*" || e.op === "/") {
      return (
        isPureUnitTree(e.left, allowUnmarkedNames) &&
        isPureUnitTree(e.right, allowUnmarkedNames)
      );
    }
  }
  return false;
}

function isQuantityLiteralWithUnit(e: Expression): boolean {
  if (e.kind === "unary") return isQuantityLiteralWithUnit(e.expression);
  if (e.kind === "binary" && (e.op === "*" || e.op === "/")) {
    if (isNumericLiteral(e.left) && isPureUnitTree(e.right, false)) {
      return true;
    }
    if (isQuantityLiteralWithUnit(e.left) && isPureUnitTree(e.right, true)) {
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

function parseSides(lhsText: string, rhsText: string): AcausalParsedAstPair {
  const lhsStmt = parse(`__lhs = ${lhsText}`, undefined, 3);
  const rhsStmt = parse(`__rhs = ${rhsText}`, undefined, 3);
  return Object.freeze({
    lhs: normalizeAcausalAst(lhsStmt.expression),
    rhs: normalizeAcausalAst(rhsStmt.expression),
  });
}

/** Return the cached normalized LHS/RHS AST pair for an `AcausalRelation`. */
export function getAcausalAstPair(
  relation: AcausalRelation,
): AcausalParsedAstPair {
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

  // Bipartite adjacency: eqAdj[u] = unique free variable indices in eq u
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

export function isDimensionErrorMessage(msg: string): boolean {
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

/** Infer consistent 8-SI dimensions and absolute-temperature conventions for
 * every free variable via Gauss-Jordan RREF over the symbolic dimensional
 * constraint system. */
export function inferDimensionsAndAbsolute(
  relations: readonly AcausalRelation[],
  pinned: ReadonlyMap<string, Quantity>,
  freeVariables: readonly string[],
): AcausalDimensionInference {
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
    const ast = getAcausalAstPair(rel);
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
    if (e.kind === "call") {
      const branchExprs =
        e.name === "select" && e.args.length === 3
          ? [e.args[1], e.args[2]]
          : (e.name === "if_lt" ||
                e.name === "if_le" ||
                e.name === "if_gt" ||
                e.name === "if_ge") &&
              e.args.length === 4
            ? [e.args[2], e.args[3]]
            : undefined;
      if (branchExprs) {
        const a = exprAbs(branchExprs[0]);
        const b = exprAbs(branchExprs[1]);
        if (a !== undefined && b !== undefined) return a === b ? a : undefined;
        return a ?? b;
      }
      return false;
    }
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

  const propagateMatching = (
    exprs: readonly Expression[],
    expected?: boolean,
  ): boolean => {
    let target = expected;
    for (const arg of exprs) {
      const a = exprAbs(arg);
      if (a !== undefined) {
        if (target !== undefined && target !== a) return false;
        target = a;
      }
    }
    for (const arg of exprs) {
      if (!propagateExpr(arg, target)) return false;
    }
    return true;
  };

  const propagateExpr = (e: Expression, expected?: boolean): boolean => {
    if (e.kind === "number" || e.kind === "constant") {
      return expected !== true;
    }
    if (e.kind === "unit") {
      const isAbs = e.name === "degC" || e.name === "degF";
      return expected === undefined || expected === isAbs;
    }
    if (e.kind === "name" && expected !== undefined) {
      return setAbs(e.name, expected);
    }
    if (e.kind === "unary") {
      return expected !== true && propagateExpr(e.expression, false);
    }
    if (e.kind === "call") {
      if (e.name === "select" && e.args.length === 3) {
        return (
          propagateExpr(e.args[0], false) &&
          propagateMatching([e.args[1], e.args[2]], expected)
        );
      }
      if (
        (e.name === "if_lt" ||
          e.name === "if_le" ||
          e.name === "if_gt" ||
          e.name === "if_ge") &&
        e.args.length === 4
      ) {
        return (
          propagateMatching([e.args[0], e.args[1]]) &&
          propagateMatching([e.args[2], e.args[3]], expected)
        );
      }
      if (e.name === "smoothstep" && e.args.length === 3) {
        if (expected === true) return false;
        return propagateMatching(e.args);
      }
      if (expected === true) return false;
      for (const arg of e.args) {
        if (!propagateExpr(arg, false)) return false;
      }
      return true;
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
        return (
          expected !== true &&
          propagateExpr(e.left, false) &&
          propagateExpr(e.right, false)
        );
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
      const ast = getAcausalAstPair(rel);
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
