/** CSP-safe, zero-allocation Float64 register bytecode VM & forward-mode
 * dual-number auto-differentiation kernel for Manifold scalar equation DAGs.
 *
 * Dimensional analysis is verified once at compile time using Manifold's
 * authoritative worksheet projection. Every subsequent grid cell, closure
 * iteration, tornado bar, Pareto point, hardware swap, and crossover sweep
 * executes pure Float64Array register ops with exact IEEE-754 double precision
 * and zero dynamic code execution (no eval / new Function).
 */
import {
  evaluate as evaluateAst,
  type Expression,
  type Quantity,
} from "../notebook/math.ts";
import type { Page } from "./document.ts";
import { baseUnit } from "./designSpaceInputs.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  type CompiledSizingClosure,
} from "./sizingClosure.ts";
import {
  EXTERNAL_RESULT_MISSING,
  invalidatedExternalOutputs,
  project,
  type LiveRow,
  type Projection,
} from "./worksheetProjection.ts";
import { liveSlope } from "./liveModels.ts";

// Compact flat opcode enum (4 Int32 slots per instruction: [op, dst, a, b])
const OP_ADD = 1;
const OP_SUB = 2;
const OP_MUL = 3;
const OP_DIV = 4;
const OP_POW = 5;
const OP_NEG = 6;
const OP_SQRT = 7;
const OP_ABS = 8;
const OP_MIN = 9;
const OP_MAX = 10;
const OP_SIN = 11;
const OP_COS = 12;
const OP_TAN = 13;
const OP_ASIN = 14;
const OP_ACOS = 15;
const OP_ATAN = 16;
const OP_EXP = 17;
const OP_LN = 18;
const OP_LOG10 = 19;
const OP_FLOOR = 20;
const OP_CEIL = 21;
const OP_ROUND = 22;
const OP_HYPOT = 23;
const OP_COPY = 24;
const OP_INTERP = 25;
const OP_SINH = 26;
const OP_COSH = 27;
const OP_TANH = 28;
const OP_CBRT = 29;
const OP_ATAN2 = 30;
const OP_STEP = 31;
const OP_CLAMP = 32;
const OP_SELECT = 33;
const OP_IF_LT = 34;
const OP_IF_LE = 35;
const OP_IF_GT = 36;
const OP_IF_GE = 37;
const OP_SMOOTHSTEP = 38;
const OP_LIVE = 39;

// Relation codes for requirement checks
const REL_LE = 1; // <=
const REL_GE = 2; // >=
const REL_LT = 3; // <
const REL_GT = 4; // >

const RELATION_CODE: Record<string, number> = {
  "<=": REL_LE,
  ">=": REL_GE,
  "<": REL_LT,
  ">": REL_GT,
};

export type CompiledRequirement = {
  id: string;
  subjectReg: number;
  boundReg: number;
  relation: "<=" | ">=" | "<" | ">";
  relationCode: number;
  unit: string;
};

type CompiledLoop = {
  inputId: string;
  targetId: string;
  inputName: string;
  targetName: string;
  inputReg: number;
  targetReg: number;
  tolerance: number;
  maxIterations: number;
  damping: number;
  positiveOnly: boolean;
};

export type CompiledKernelEval = {
  diverged: boolean;
  divergedLabel?: string;
  /** An approved function gave no result; rows that need it are NaN. */
  external?: true;
  /** Live Float64Array register file (read values via kernel.regOf(id)). */
  regs: Float64Array;
};

export type CompiledDagKernel = {
  /** Number of Float64 registers and bytecode instructions. */
  registerCount: number;
  instructionCount: number;
  /** Map region ID -> Float64 register index. */
  regById: ReadonlyMap<string, number>;
  /** Compiled requirement check descriptors. */
  requirements: readonly CompiledRequirement[];
  /** Number of active persistent closure loops compiled into this kernel. */
  closureCount: number;
  /** Evaluate one point (with inline closed-loop convergence if active closures exist). */
  evaluate: (overrides: Record<string, number>) => CompiledKernelEval;
  /** Read a region's evaluated Float64 value from the last `evaluate` call. */
  valueOf: (id: string) => number | undefined;
  /** Forward-mode dual-number exact gradient ∂output/∂input for all requested inputs
   * (automatically applying the Implicit Function Theorem across closed-loop sizing!). */
  gradient: (
    overrides: Record<string, number>,
    outputId: string,
    inputIds: readonly string[],
  ) => { value: number; partials: Record<string, number>; diverged: boolean };
};

const CALL_UNARY: Record<string, number> = {
  sqrt: OP_SQRT,
  abs: OP_ABS,
  sin: OP_SIN,
  cos: OP_COS,
  tan: OP_TAN,
  asin: OP_ASIN,
  acos: OP_ACOS,
  atan: OP_ATAN,
  sinh: OP_SINH,
  cosh: OP_COSH,
  tanh: OP_TANH,
  cbrt: OP_CBRT,
  step: OP_STEP,
  exp: OP_EXP,
  ln: OP_LN,
  log: OP_LN,
  log10: OP_LOG10,
  floor: OP_FLOOR,
  ceil: OP_CEIL,
  round: OP_ROUND,
};

const CALL_BINARY: Record<string, number> = {
  min: OP_MIN,
  max: OP_MAX,
  pow: OP_POW,
  hypot: OP_HYPOT,
  atan2: OP_ATAN2,
};

const CALL_IF: Record<string, number> = {
  if_lt: OP_IF_LT,
  if_le: OP_IF_LE,
  if_gt: OP_IF_GT,
  if_ge: OP_IF_GE,
};

/** Attempt to compile a worksheet slice into a flat, zero-allocation Float64
 * bytecode kernel. Returns `null` if any row uses unsupported syntax, absolute
 * temperature offsets, or unresolved dimensions so callers seamlessly fall back
 * to the reference AST evaluator. */
export function compileDagKernel(
  page: Page,
  targetIds: readonly string[],
  requirementIds: readonly string[] = [],
  sweptIds: ReadonlySet<string> = new Set(),
  existingProjection?: Projection,
): CompiledDagKernel | null {
  const p = existingProjection ?? project(page);
  const closures: CompiledSizingClosure[] = compileSizingClosures(
    page,
    p,
    sweptIds,
  );
  const allRoots = [
    ...targetIds,
    ...requirementIds,
    ...closures.map((c) => c.loop.targetId),
  ];

  // Rows set by an external tool hold its result; their authored text is unused.
  const externalOutputs = new Set(
    p.external?.nodes.flatMap((node) => node.outputs) ?? [],
  );

  // Collect topological dependency order across all needed rows
  const needed = new Set<string>();
  const ordered: string[] = [];
  const visiting = new Set<string>();

  const visit = (id: string): boolean => {
    if (needed.has(id)) return true;
    if (visiting.has(id)) return false; // cycle guard
    const stmt = p.statements.get(id);
    if (!stmt || p.solved.errors.has(id)) return false;
    visiting.add(id);
    const deps = externalOutputs.has(id) ? undefined : p.bindings[id];
    if (deps) {
      for (const depId of Object.values(deps)) {
        if (depId && !visit(depId)) return false;
      }
    }
    visiting.delete(id);
    needed.add(id);
    ordered.push(id);
    return true;
  };

  for (const root of allRoots) {
    if (!visit(root)) return null;
  }

  // Also include any swept input IDs even if independent of baseline
  for (const sid of sweptIds) {
    if (!needed.has(sid) && p.statements.has(sid)) {
      needed.add(sid);
      ordered.unshift(sid);
    }
  }

  // Register allocator
  const baseValues: number[] = [];
  const ops: number[] = [];
  const regById = new Map<string, number>();
  const absById = new Map<string, boolean>();
  const constRegMap = new Map<number, number>();
  const interpTables: { xs: Int32Array; ys: Int32Array }[] = [];
  const clampTables: { x: number; lo: number; hi: number }[] = [];
  const condTables: { x: number; y: number; a: number; b: number }[] = [];
  const liveTables: { row: LiveRow; regs: number[] }[] = [];
  const smoothstepTables: { e0: number; e1: number; x: number }[] = [];
  const allocReg = (initial = 0) => {
    const idx = baseValues.length;
    baseValues.push(initial);
    return idx;
  };
  const constReg = (val: number) => {
    if (Object.is(val, -0)) val = 0;
    const existing = constRegMap.get(val);
    if (existing !== undefined) return existing;
    const idx = allocReg(val);
    constRegMap.set(val, idx);
    return idx;
  };
  const emit = (op: number, dst: number, a: number, b = 0) => {
    ops.push(op, dst, a, b);
  };

  // Pre-allocate registers for all rows in dependency order so names resolve.
  // Absolute temperatures (°C / °F) are stored directly in Kelvin so affine
  // additions, subtractions, and bounds compile cleanly to Float64 ops.
  for (const id of ordered) {
    const stmt = p.statements.get(id)!;
    if (stmt.params) continue;
    const q =
      stmt.relation === "="
        ? responseQuantity(p, id)
        : p.solved.constraints.get(id)?.bound;
    if (!q || !Number.isFinite(q.value)) return null;
    regById.set(id, allocReg(q.value));
    absById.set(id, !!q.absolute);
  }

  type Lowered = { reg: number; absolute: boolean };

  // Lower an AST Expression into register ops while enforcing affine-temperature rules
  const lowerExpr = (
    expr: Expression,
    rowBindings: Record<string, string>,
    mathVersion: 1 | 2 | 3,
    localScope?: ReadonlyMap<string, Lowered>,
    callDepth = 0,
    callStack?: ReadonlySet<string>,
  ): Lowered | null => {
    const subLower = (e: Expression) =>
      lowerExpr(e, rowBindings, mathVersion, localScope, callDepth, callStack);
    switch (expr.kind) {
      case "number":
        return { reg: constReg(expr.value), absolute: false };
      case "unit":
      case "constant": {
        try {
          const q: Quantity = evaluateAst(
            expr,
            () => {
              throw Error("unresolved");
            },
            mathVersion,
          );
          if (!Number.isFinite(q.value) || q.absolute) return null;
          return { reg: constReg(q.value), absolute: false };
        } catch {
          return null;
        }
      }
      case "name": {
        const local = localScope?.get(expr.name);
        if (local !== undefined) return local;
        const depId = rowBindings[expr.name];
        if (depId) {
          const reg = regById.get(depId);
          return reg !== undefined
            ? { reg, absolute: !!absById.get(depId) }
            : null;
        }
        // Built-in unit symbol or mathematical constant (e.g. N, m, s, kg, kW, Wh, pi)
        try {
          const q: Quantity = evaluateAst(
            expr,
            () => {
              throw Error("unresolved");
            },
            mathVersion,
          );
          if (!Number.isFinite(q.value) || q.absolute) return null;
          return { reg: constReg(q.value), absolute: false };
        } catch {
          return null;
        }
      }
      case "unary": {
        const sub = subLower(expr.expression);
        if (sub === null || sub.absolute) return null;
        const dst = allocReg(0);
        emit(OP_NEG, dst, sub.reg, 0);
        return { reg: dst, absolute: false };
      }
      case "binary": {
        // Affine Celsius: (n) °C => n + 273.15 K (absolute)
        if (
          expr.op === "*" &&
          (expr.right.kind === "name" || expr.right.kind === "unit") &&
          expr.right.name === "degC"
        ) {
          const l = subLower(expr.left);
          if (l === null || l.absolute) return null;
          const dst = allocReg(0);
          emit(OP_ADD, dst, l.reg, constReg(273.15));
          return { reg: dst, absolute: true };
        }
        // Affine Fahrenheit (v3): (n) °F => ((n - 32) * 5) / 9 + 273.15 K (absolute)
        if (
          mathVersion >= 3 &&
          expr.op === "*" &&
          expr.right.kind === "unit" &&
          expr.right.name === "degF"
        ) {
          const l = subLower(expr.left);
          if (l === null || l.absolute) return null;
          const t1 = allocReg(0);
          const t2 = allocReg(0);
          const t3 = allocReg(0);
          const dst = allocReg(0);
          emit(OP_SUB, t1, l.reg, constReg(32));
          emit(OP_MUL, t2, t1, constReg(5));
          emit(OP_DIV, t3, t2, constReg(9));
          emit(OP_ADD, dst, t3, constReg(273.15));
          return { reg: dst, absolute: true };
        }
        const l = subLower(expr.left);
        const r = subLower(expr.right);
        if (l === null || r === null) return null;
        let op = 0;
        let absolute = false;
        if (expr.op === "+") {
          if (l.absolute && r.absolute) return null;
          op = OP_ADD;
          absolute = l.absolute || r.absolute;
        } else if (expr.op === "-") {
          if (!l.absolute && r.absolute) return null;
          op = OP_SUB;
          absolute = l.absolute && !r.absolute;
        } else {
          if (l.absolute || r.absolute) return null;
          if (expr.op === "*") op = OP_MUL;
          else if (expr.op === "/") op = OP_DIV;
          else if (expr.op === "^") op = OP_POW;
          else return null;
        }
        const dst = allocReg(0);
        emit(op, dst, l.reg, r.reg);
        return { reg: dst, absolute };
      }
      case "call": {
        // Inline user-defined pure functions defined on the worksheet
        const fnDepId = rowBindings[expr.name];
        const fnStmt = fnDepId ? p.statements.get(fnDepId) : undefined;
        if (fnStmt?.params) {
          if (
            expr.args.length !== fnStmt.params.length ||
            callDepth >= 8 ||
            callStack?.has(fnStmt.name)
          )
            return null;
          const fnLocals = new Map<string, Lowered>();
          for (let k = 0; k < expr.args.length; k++) {
            const argLowered = subLower(expr.args[k]);
            if (argLowered === null) return null;
            fnLocals.set(fnStmt.params[k], argLowered);
          }
          const nextStack = new Set(callStack);
          nextStack.add(fnStmt.name);
          return lowerExpr(
            fnStmt.expression,
            p.bindings[fnDepId!] ?? {},
            (fnStmt.mathVersion ?? 3) as 1 | 2 | 3,
            fnLocals,
            callDepth + 1,
            nextStack,
          );
        }

        const fn = expr.name.toLowerCase();
        if (expr.args.length === 1 && Object.hasOwn(CALL_UNARY, fn)) {
          const a = subLower(expr.args[0]);
          if (a === null || a.absolute) return null;
          const dst = allocReg(0);
          emit(CALL_UNARY[fn], dst, a.reg, 0);
          return { reg: dst, absolute: false };
        }
        if ((fn === "db20" || fn === "db10") && expr.args.length === 1) {
          const a = subLower(expr.args[0]);
          if (a === null || a.absolute) return null;
          const logReg = allocReg(0);
          const dst = allocReg(0);
          emit(OP_LOG10, logReg, a.reg, 0);
          emit(OP_MUL, dst, constReg(fn === "db20" ? 20 : 10), logReg);
          return { reg: dst, absolute: false };
        }
        if (
          (fn === "min" || fn === "max") &&
          expr.args.length >= 2 &&
          expr.args.length <= 16
        ) {
          let acc = subLower(expr.args[0]);
          if (acc === null || acc.absolute) return null;
          const op = fn === "min" ? OP_MIN : OP_MAX;
          for (let k = 1; k < expr.args.length; k++) {
            const next = subLower(expr.args[k]);
            if (next === null || next.absolute) return null;
            const dst = allocReg(0);
            emit(op, dst, acc.reg, next.reg);
            acc = { reg: dst, absolute: false };
          }
          return acc;
        }
        if (expr.args.length === 2 && Object.hasOwn(CALL_BINARY, fn)) {
          const a = subLower(expr.args[0]);
          const b = subLower(expr.args[1]);
          if (a === null || b === null || a.absolute || b.absolute) return null;
          const dst = allocReg(0);
          emit(CALL_BINARY[fn], dst, a.reg, b.reg);
          return { reg: dst, absolute: false };
        }
        if ((fn === "z_mag" || fn === "norm2") && expr.args.length === 2) {
          const a = subLower(expr.args[0]);
          const b = subLower(expr.args[1]);
          if (a === null || b === null || a.absolute || b.absolute) return null;
          const dst = allocReg(0);
          emit(OP_HYPOT, dst, a.reg, b.reg);
          return { reg: dst, absolute: false };
        }
        if (fn === "z_phase" && expr.args.length === 2) {
          const re = subLower(expr.args[0]);
          const im = subLower(expr.args[1]);
          if (re === null || im === null || re.absolute || im.absolute)
            return null;
          const dst = allocReg(0);
          emit(OP_ATAN2, dst, im.reg, re.reg);
          return { reg: dst, absolute: false };
        }
        if (fn === "norm3" && expr.args.length === 3) {
          const x = subLower(expr.args[0]);
          const y = subLower(expr.args[1]);
          const z = subLower(expr.args[2]);
          if (
            x === null ||
            y === null ||
            z === null ||
            x.absolute ||
            y.absolute ||
            z.absolute
          )
            return null;
          const xy = allocReg(0);
          const dst = allocReg(0);
          emit(OP_HYPOT, xy, x.reg, y.reg);
          emit(OP_HYPOT, dst, xy, z.reg);
          return { reg: dst, absolute: false };
        }
        if (
          (fn === "z_rlc_mag" || fn === "z_rlc_phase") &&
          expr.args.length === 4
        ) {
          const R = subLower(expr.args[0]);
          const L = subLower(expr.args[1]);
          const C = subLower(expr.args[2]);
          const f = subLower(expr.args[3]);
          if (
            R === null ||
            L === null ||
            C === null ||
            f === null ||
            R.absolute ||
            L.absolute ||
            C.absolute ||
            f.absolute
          )
            return null;
          const w = allocReg(0);
          const xl = allocReg(0);
          const wc = allocReg(0);
          const xc = allocReg(0);
          const x = allocReg(0);
          const dst = allocReg(0);
          emit(OP_MUL, w, constReg(2 * Math.PI), f.reg);
          emit(OP_MUL, xl, w, L.reg);
          emit(OP_MUL, wc, w, C.reg);
          emit(OP_DIV, xc, constReg(1), wc);
          emit(OP_SUB, x, xl, xc);
          if (fn === "z_rlc_mag") emit(OP_HYPOT, dst, R.reg, x);
          else emit(OP_ATAN2, dst, x, R.reg);
          return { reg: dst, absolute: false };
        }
        if (fn === "z_par_mag" && expr.args.length === 4) {
          const r1 = subLower(expr.args[0]);
          const x1 = subLower(expr.args[1]);
          const r2 = subLower(expr.args[2]);
          const x2 = subLower(expr.args[3]);
          if (
            r1 === null ||
            x1 === null ||
            r2 === null ||
            x2 === null ||
            r1.absolute ||
            x1.absolute ||
            r2.absolute ||
            x2.absolute
          )
            return null;
          const m1 = allocReg(0);
          const m2 = allocReg(0);
          const sr = allocReg(0);
          const sx = allocReg(0);
          const ms = allocReg(0);
          const prod = allocReg(0);
          const dst = allocReg(0);
          emit(OP_HYPOT, m1, r1.reg, x1.reg);
          emit(OP_HYPOT, m2, r2.reg, x2.reg);
          emit(OP_ADD, sr, r1.reg, r2.reg);
          emit(OP_ADD, sx, x1.reg, x2.reg);
          emit(OP_HYPOT, ms, sr, sx);
          emit(OP_MUL, prod, m1, m2);
          emit(OP_DIV, dst, prod, ms);
          return { reg: dst, absolute: false };
        }
        if ((fn === "dot2" || fn === "cross_z") && expr.args.length === 4) {
          const ax = subLower(expr.args[0]);
          const ay = subLower(expr.args[1]);
          const bx = subLower(expr.args[2]);
          const by = subLower(expr.args[3]);
          if (
            ax === null ||
            ay === null ||
            bx === null ||
            by === null ||
            ax.absolute ||
            ay.absolute ||
            bx.absolute ||
            by.absolute
          )
            return null;
          const p1 = allocReg(0);
          const p2 = allocReg(0);
          const dst = allocReg(0);
          if (fn === "dot2") {
            emit(OP_MUL, p1, ax.reg, bx.reg);
            emit(OP_MUL, p2, ay.reg, by.reg);
            emit(OP_ADD, dst, p1, p2);
          } else {
            emit(OP_MUL, p1, ax.reg, by.reg);
            emit(OP_MUL, p2, ay.reg, bx.reg);
            emit(OP_SUB, dst, p1, p2);
          }
          return { reg: dst, absolute: false };
        }
        if (fn === "dot3" && expr.args.length === 6) {
          const ax = subLower(expr.args[0]);
          const ay = subLower(expr.args[1]);
          const az = subLower(expr.args[2]);
          const bx = subLower(expr.args[3]);
          const by = subLower(expr.args[4]);
          const bz = subLower(expr.args[5]);
          if (
            ax === null ||
            ay === null ||
            az === null ||
            bx === null ||
            by === null ||
            bz === null ||
            ax.absolute ||
            ay.absolute ||
            az.absolute ||
            bx.absolute ||
            by.absolute ||
            bz.absolute
          )
            return null;
          const p1 = allocReg(0);
          const p2 = allocReg(0);
          const p3 = allocReg(0);
          const s1 = allocReg(0);
          const dst = allocReg(0);
          emit(OP_MUL, p1, ax.reg, bx.reg);
          emit(OP_MUL, p2, ay.reg, by.reg);
          emit(OP_MUL, p3, az.reg, bz.reg);
          emit(OP_ADD, s1, p1, p2);
          emit(OP_ADD, dst, s1, p3);
          return { reg: dst, absolute: false };
        }
        if (fn === "clamp" && expr.args.length === 3) {
          const x = subLower(expr.args[0]);
          const lo = subLower(expr.args[1]);
          const hi = subLower(expr.args[2]);
          if (
            x === null ||
            lo === null ||
            hi === null ||
            x.absolute ||
            lo.absolute ||
            hi.absolute
          )
            return null;
          const idx = clampTables.length;
          clampTables.push({ x: x.reg, lo: lo.reg, hi: hi.reg });
          const dst = allocReg(0);
          emit(OP_CLAMP, dst, idx, 0);
          return { reg: dst, absolute: false };
        }
        if (fn === "select" && expr.args.length === 3) {
          const cond = subLower(expr.args[0]);
          const a = subLower(expr.args[1]);
          const b = subLower(expr.args[2]);
          if (
            cond === null ||
            a === null ||
            b === null ||
            cond.absolute ||
            a.absolute !== b.absolute
          )
            return null;
          const idx = condTables.length;
          condTables.push({ x: cond.reg, y: 0, a: a.reg, b: b.reg });
          const dst = allocReg(0);
          emit(OP_SELECT, dst, idx, 0);
          return { reg: dst, absolute: a.absolute };
        }
        if (expr.args.length === 4 && Object.hasOwn(CALL_IF, fn)) {
          const x = subLower(expr.args[0]);
          const y = subLower(expr.args[1]);
          const a = subLower(expr.args[2]);
          const b = subLower(expr.args[3]);
          if (
            x === null ||
            y === null ||
            a === null ||
            b === null ||
            x.absolute !== y.absolute ||
            a.absolute !== b.absolute
          )
            return null;
          const idx = condTables.length;
          condTables.push({ x: x.reg, y: y.reg, a: a.reg, b: b.reg });
          const dst = allocReg(0);
          emit(CALL_IF[fn], dst, idx, 0);
          return { reg: dst, absolute: a.absolute };
        }
        if (fn === "smoothstep" && expr.args.length === 3) {
          const e0 = subLower(expr.args[0]);
          const e1 = subLower(expr.args[1]);
          const x = subLower(expr.args[2]);
          if (
            e0 === null ||
            e1 === null ||
            x === null ||
            e0.absolute !== e1.absolute ||
            e0.absolute !== x.absolute
          )
            return null;
          const idx = smoothstepTables.length;
          smoothstepTables.push({ e0: e0.reg, e1: e1.reg, x: x.reg });
          const dst = allocReg(0);
          emit(OP_SMOOTHSTEP, dst, idx, 0);
          return { reg: dst, absolute: false };
        }
        if (
          fn === "interp" &&
          expr.args.length >= 5 &&
          expr.args.length % 2 === 1
        ) {
          const x = subLower(expr.args[0]);
          if (x === null || x.absolute) return null;
          const nKnots = (expr.args.length - 1) / 2;
          const xs = new Int32Array(nKnots);
          const ys = new Int32Array(nKnots);
          for (let k = 0; k < nKnots; k++) {
            const xr = subLower(expr.args[1 + 2 * k]);
            const yr = subLower(expr.args[2 + 2 * k]);
            if (xr === null || yr === null || xr.absolute || yr.absolute)
              return null;
            xs[k] = xr.reg;
            ys[k] = yr.reg;
          }
          const tableIdx = interpTables.length;
          interpTables.push({ xs, ys });
          const dst = allocReg(0);
          emit(OP_INTERP, dst, x.reg, tableIdx);
          return { reg: dst, absolute: false };
        }
        // 1-arg juxtaposition fallback when callee is an ordinary variable (e.g. x(y+1))
        if (expr.args.length === 1) {
          const lhs =
            localScope?.get(expr.name) ??
            (fnDepId && regById.has(fnDepId)
              ? { reg: regById.get(fnDepId)!, absolute: !!absById.get(fnDepId) }
              : undefined);
          if (lhs && !lhs.absolute) {
            const rhs = subLower(expr.args[0]);
            if (rhs !== null && !rhs.absolute) {
              const dst = allocReg(0);
              emit(OP_MUL, dst, lhs.reg, rhs.reg);
              return { reg: dst, absolute: false };
            }
          }
        }
        return null;
      }
      default:
        return null;
    }
  };

  // Emit instructions only for equations (rows with dependencies) and dynamic constraint bounds
  const compiledReqs: CompiledRequirement[] = [];
  const reqSet = new Set(requirementIds);

  for (const id of ordered) {
    const stmt = p.statements.get(id)!;
    if (stmt.params) continue;
    const rowBindings = p.bindings[id] ?? {};
    const mv = (stmt.mathVersion ?? 1) as 1 | 2 | 3;
    const dst = regById.get(id)!;

    const live = p.live?.get(id);
    if (live) {
      const inputs = live.inputs.map((input) => regById.get(input));
      if (inputs.some((r) => r === undefined)) return null;
      emit(OP_LIVE, dst, liveTables.length);
      liveTables.push({ row: live, regs: inputs as number[] });
    } else if (stmt.relation === "=") {
      const hasDeps =
        !externalOutputs.has(id) && Object.keys(rowBindings).length > 0;
      if (!hasDeps) continue; // Leaf input quantity: already initialized in baseValues!
      const res = lowerExpr(stmt.expression, rowBindings, mv);
      if (res === null || res.absolute !== !!absById.get(id)) return null;
      if (res.reg !== dst) emit(OP_COPY, dst, res.reg, 0);
    } else if (reqSet.has(id)) {
      const subjectId = rowBindings[stmt.name];
      if (!subjectId) return null;
      const subjectReg = regById.get(subjectId);
      if (subjectReg === undefined) return null;
      const boundExpr = lowerExpr(stmt.expression, rowBindings, mv);
      if (boundExpr === null || boundExpr.absolute !== !!absById.get(subjectId))
        return null;
      if (boundExpr.reg !== dst) emit(OP_COPY, dst, boundExpr.reg, 0);
      const code = RELATION_CODE[stmt.relation];
      if (!code) return null;
      const checkQ = p.solved.constraints.get(id)?.bound;
      compiledReqs.push({
        id,
        subjectReg,
        boundReg: dst,
        relation: stmt.relation,
        relationCode: code,
        unit: checkQ ? baseUnit(checkQ) : "",
      });
    }
  }

  // Compile persistent closure loops into register descriptors
  const compiledLoops: CompiledLoop[] = [];
  for (const c of closures) {
    const inputReg = regById.get(c.loop.inputId);
    const targetReg = regById.get(c.loop.targetId);
    if (inputReg === undefined || targetReg === undefined) return null;
    compiledLoops.push({
      inputId: c.loop.inputId,
      targetId: c.loop.targetId,
      inputName: c.inputName,
      targetName: c.targetName,
      inputReg,
      targetReg,
      tolerance: c.tolerance,
      maxIterations: c.maxIterations,
      damping: c.damping,
      positiveOnly: c.initial.value > 0,
    });
  }

  const baseRegs = Float64Array.from(baseValues);
  const bytecode = Int32Array.from(ops);
  const regs = new Float64Array(baseRegs.length);
  const dregs = new Float64Array(baseRegs.length);
  const codeLen = bytecode.length;

  let liveFailure: string | undefined;
  const execOnce = () => {
    liveFailure = undefined;
    for (let pc = 0; pc < codeLen; pc += 4) {
      const op = bytecode[pc];
      const dst = bytecode[pc + 1];
      const a = bytecode[pc + 2];
      const b = bytecode[pc + 3];
      switch (op) {
        case OP_LIVE: {
          const { row, regs: from } = liveTables[a];
          const at = from.map((r) => regs[r]);
          try {
            regs[dst] = at.every(Number.isFinite)
              ? row.fn.call(row.port, at)
              : NaN;
          } catch (error) {
            regs[dst] = NaN;
            liveFailure = (error as Error).message;
          }
          break;
        }
        case OP_ADD:
          regs[dst] = regs[a] + regs[b];
          break;
        case OP_SUB:
          regs[dst] = regs[a] - regs[b];
          break;
        case OP_MUL:
          regs[dst] = regs[a] * regs[b];
          break;
        case OP_DIV:
          regs[dst] = regs[a] / regs[b];
          break;
        case OP_POW:
          regs[dst] = Math.pow(regs[a], regs[b]);
          break;
        case OP_NEG:
          regs[dst] = -regs[a];
          break;
        case OP_SQRT:
          regs[dst] = Math.sqrt(regs[a]);
          break;
        case OP_ABS:
          regs[dst] = Math.abs(regs[a]);
          break;
        case OP_MIN:
          regs[dst] = Math.min(regs[a], regs[b]);
          break;
        case OP_MAX:
          regs[dst] = Math.max(regs[a], regs[b]);
          break;
        case OP_SIN:
          regs[dst] = Math.sin(regs[a]);
          break;
        case OP_COS:
          regs[dst] = Math.cos(regs[a]);
          break;
        case OP_TAN:
          regs[dst] = Math.tan(regs[a]);
          break;
        case OP_ASIN:
          regs[dst] = Math.asin(regs[a]);
          break;
        case OP_ACOS:
          regs[dst] = Math.acos(regs[a]);
          break;
        case OP_ATAN:
          regs[dst] = Math.atan(regs[a]);
          break;
        case OP_EXP:
          regs[dst] = Math.exp(regs[a]);
          break;
        case OP_LN:
          regs[dst] = Math.log(regs[a]);
          break;
        case OP_LOG10:
          regs[dst] = Math.log10(regs[a]);
          break;
        case OP_FLOOR:
          regs[dst] = Math.floor(regs[a]);
          break;
        case OP_CEIL:
          regs[dst] = Math.ceil(regs[a]);
          break;
        case OP_ROUND:
          regs[dst] = Math.round(regs[a]);
          break;
        case OP_HYPOT:
          regs[dst] = Math.hypot(regs[a], regs[b]);
          break;
        case OP_COPY:
          regs[dst] = regs[a];
          break;
        case OP_SINH:
          regs[dst] = Math.sinh(regs[a]);
          break;
        case OP_COSH:
          regs[dst] = Math.cosh(regs[a]);
          break;
        case OP_TANH:
          regs[dst] = Math.tanh(regs[a]);
          break;
        case OP_CBRT:
          regs[dst] = Math.cbrt(regs[a]);
          break;
        case OP_ATAN2:
          regs[dst] =
            regs[a] === 0 && regs[b] === 0 ? NaN : Math.atan2(regs[a], regs[b]);
          break;
        case OP_STEP:
          regs[dst] = Number.isFinite(regs[a]) ? (regs[a] < 0 ? 0 : 1) : NaN;
          break;
        case OP_CLAMP: {
          const { x, lo, hi } = clampTables[a];
          const xv = regs[x];
          const lov = regs[lo];
          const hiv = regs[hi];
          regs[dst] =
            !Number.isFinite(xv) ||
            !Number.isFinite(lov) ||
            !Number.isFinite(hiv) ||
            lov > hiv
              ? NaN
              : xv < lov
                ? lov
                : xv > hiv
                  ? hiv
                  : xv;
          break;
        }
        case OP_SELECT: {
          const t = condTables[a];
          regs[dst] = !Number.isFinite(regs[t.x])
            ? NaN
            : regs[t.x] > 0
              ? regs[t.a]
              : regs[t.b];
          break;
        }
        case OP_IF_LT: {
          const t = condTables[a];
          regs[dst] =
            !Number.isFinite(regs[t.x]) || !Number.isFinite(regs[t.y])
              ? NaN
              : regs[t.x] < regs[t.y]
                ? regs[t.a]
                : regs[t.b];
          break;
        }
        case OP_IF_LE: {
          const t = condTables[a];
          regs[dst] =
            !Number.isFinite(regs[t.x]) || !Number.isFinite(regs[t.y])
              ? NaN
              : regs[t.x] <= regs[t.y]
                ? regs[t.a]
                : regs[t.b];
          break;
        }
        case OP_IF_GT: {
          const t = condTables[a];
          regs[dst] =
            !Number.isFinite(regs[t.x]) || !Number.isFinite(regs[t.y])
              ? NaN
              : regs[t.x] > regs[t.y]
                ? regs[t.a]
                : regs[t.b];
          break;
        }
        case OP_IF_GE: {
          const t = condTables[a];
          regs[dst] =
            !Number.isFinite(regs[t.x]) || !Number.isFinite(regs[t.y])
              ? NaN
              : regs[t.x] >= regs[t.y]
                ? regs[t.a]
                : regs[t.b];
          break;
        }
        case OP_SMOOTHSTEP: {
          const { e0, e1, x } = smoothstepTables[a];
          const v0 = regs[e0];
          const v1 = regs[e1];
          const span = v1 - v0;
          if (span === 0) {
            regs[dst] = NaN;
          } else {
            const raw = (regs[x] - v0) / span;
            const u = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
            regs[dst] = u * u * (3 - 2 * u);
          }
          break;
        }
        case OP_INTERP: {
          const { xs, ys } = interpTables[b];
          const n = xs.length;
          const xv = regs[a];
          if (!Number.isFinite(xv)) {
            regs[dst] = NaN;
          } else if (xv <= regs[xs[0]]) {
            regs[dst] = regs[ys[0]];
          } else if (xv >= regs[xs[n - 1]]) {
            regs[dst] = regs[ys[n - 1]];
          } else {
            let out = regs[ys[n - 1]];
            for (let k = 0; k < n - 1; k++) {
              const x0 = regs[xs[k]];
              const x1 = regs[xs[k + 1]];
              if (x1 <= x0) {
                out = NaN;
                break;
              }
              if (xv <= x1) {
                const t = (xv - x0) / (x1 - x0);
                out = regs[ys[k]] + t * (regs[ys[k + 1]] - regs[ys[k]]);
                break;
              }
            }
            regs[dst] = out;
          }
          break;
        }
      }
    }
  };

  /** Forward-mode dual-number propagation assuming `regs` is already evaluated
   * at the target point and `dregs` is seeded at the chosen input register. */
  const execTangent = () => {
    for (let pc = 0; pc < codeLen; pc += 4) {
      const op = bytecode[pc];
      const dst = bytecode[pc + 1];
      const a = bytecode[pc + 2];
      const b = bytecode[pc + 3];
      const va = regs[a];
      const vb = regs[b];
      const da = dregs[a];
      const db = dregs[b];
      switch (op) {
        case OP_LIVE: {
          const { row, regs: from } = liveTables[a];
          try {
            dregs[dst] = liveSlope(
              row.fn,
              row.port,
              from.map((r) => regs[r]),
              from.map((r) => dregs[r]),
            );
          } catch {
            dregs[dst] = NaN;
          }
          break;
        }
        case OP_ADD:
          dregs[dst] = da + db;
          break;
        case OP_SUB:
          dregs[dst] = da - db;
          break;
        case OP_MUL:
          dregs[dst] = da * vb + va * db;
          break;
        case OP_DIV:
          dregs[dst] = (da * vb - va * db) / (vb * vb);
          break;
        case OP_POW: {
          const v = regs[dst];
          const term1 = da !== 0 ? vb * Math.pow(va, vb - 1) * da : 0;
          const term2 = db !== 0 && va > 0 ? v * Math.log(va) * db : 0;
          dregs[dst] = term1 + term2;
          break;
        }
        case OP_NEG:
          dregs[dst] = -da;
          break;
        case OP_SQRT:
          dregs[dst] = da === 0 ? 0 : da / (2 * regs[dst]);
          break;
        case OP_ABS:
          dregs[dst] = va >= 0 ? da : -da;
          break;
        case OP_MIN:
          dregs[dst] = va <= vb ? da : db;
          break;
        case OP_MAX:
          dregs[dst] = va >= vb ? da : db;
          break;
        case OP_SIN:
          dregs[dst] = Math.cos(va) * da;
          break;
        case OP_COS:
          dregs[dst] = -Math.sin(va) * da;
          break;
        case OP_TAN: {
          const c = Math.cos(va);
          dregs[dst] = da === 0 ? 0 : da / (c * c);
          break;
        }
        case OP_ASIN:
          dregs[dst] = da === 0 ? 0 : da / Math.sqrt(1 - va * va);
          break;
        case OP_ACOS:
          dregs[dst] = da === 0 ? 0 : -da / Math.sqrt(1 - va * va);
          break;
        case OP_ATAN:
          dregs[dst] = da / (1 + va * va);
          break;
        case OP_EXP:
          dregs[dst] = regs[dst] * da;
          break;
        case OP_LN:
          dregs[dst] = da === 0 ? 0 : da / va;
          break;
        case OP_LOG10:
          dregs[dst] = da === 0 ? 0 : da / (va * Math.LN10);
          break;
        case OP_FLOOR:
        case OP_CEIL:
        case OP_ROUND:
          dregs[dst] = 0;
          break;
        case OP_HYPOT: {
          const h = regs[dst];
          dregs[dst] = h > 0 ? (va * da + vb * db) / h : 0;
          break;
        }
        case OP_COPY:
          dregs[dst] = da;
          break;
        case OP_SINH:
          dregs[dst] = Math.cosh(va) * da;
          break;
        case OP_COSH:
          dregs[dst] = Math.sinh(va) * da;
          break;
        case OP_TANH: {
          const t = regs[dst];
          dregs[dst] = (1 - t * t) * da;
          break;
        }
        case OP_CBRT: {
          const c = regs[dst];
          dregs[dst] = c !== 0 ? da / (3 * c * c) : da === 0 ? 0 : Infinity;
          break;
        }
        case OP_ATAN2: {
          const r2 = va * va + vb * vb;
          dregs[dst] = r2 > 0 ? (vb * da - va * db) / r2 : NaN;
          break;
        }
        case OP_STEP:
          dregs[dst] = 0;
          break;
        case OP_CLAMP: {
          const { x, lo, hi } = clampTables[a];
          const xv = regs[x];
          const lov = regs[lo];
          const hiv = regs[hi];
          dregs[dst] =
            lov > hiv
              ? NaN
              : xv < lov
                ? dregs[lo]
                : xv > hiv
                  ? dregs[hi]
                  : dregs[x];
          break;
        }
        case OP_SELECT: {
          const t = condTables[a];
          dregs[dst] = regs[t.x] > 0 ? dregs[t.a] : dregs[t.b];
          break;
        }
        case OP_IF_LT: {
          const t = condTables[a];
          dregs[dst] = regs[t.x] < regs[t.y] ? dregs[t.a] : dregs[t.b];
          break;
        }
        case OP_IF_LE: {
          const t = condTables[a];
          dregs[dst] = regs[t.x] <= regs[t.y] ? dregs[t.a] : dregs[t.b];
          break;
        }
        case OP_IF_GT: {
          const t = condTables[a];
          dregs[dst] = regs[t.x] > regs[t.y] ? dregs[t.a] : dregs[t.b];
          break;
        }
        case OP_IF_GE: {
          const t = condTables[a];
          dregs[dst] = regs[t.x] >= regs[t.y] ? dregs[t.a] : dregs[t.b];
          break;
        }
        case OP_SMOOTHSTEP: {
          const { e0, e1, x } = smoothstepTables[a];
          const v0 = regs[e0];
          const v1 = regs[e1];
          const span = v1 - v0;
          if (span === 0) {
            dregs[dst] = NaN;
          } else {
            const raw = (regs[x] - v0) / span;
            if (raw <= 0 || raw >= 1) {
              dregs[dst] = 0;
            } else {
              const du =
                (dregs[x] - dregs[e0] - raw * (dregs[e1] - dregs[e0])) / span;
              dregs[dst] = 6 * raw * (1 - raw) * du;
            }
          }
          break;
        }
        case OP_INTERP: {
          const { xs, ys } = interpTables[b];
          const n = xs.length;
          const xv = va;
          if (!Number.isFinite(xv)) {
            dregs[dst] = NaN;
          } else if (xv <= regs[xs[0]]) {
            dregs[dst] = dregs[ys[0]];
          } else if (xv >= regs[xs[n - 1]]) {
            dregs[dst] = dregs[ys[n - 1]];
          } else {
            let dout = dregs[ys[n - 1]];
            for (let k = 0; k < n - 1; k++) {
              const x0r = xs[k];
              const x1r = xs[k + 1];
              const x0 = regs[x0r];
              const x1 = regs[x1r];
              const dx = x1 - x0;
              if (dx <= 0) {
                dout = NaN;
                break;
              }
              if (xv <= x1) {
                const y0r = ys[k];
                const y1r = ys[k + 1];
                const t = (xv - x0) / dx;
                const slope = (regs[y1r] - regs[y0r]) / dx;
                dout =
                  dregs[y0r] * (1 - t) +
                  dregs[y1r] * t +
                  slope * (da - dregs[x0r] * (1 - t) - dregs[x1r] * t);
                break;
              }
            }
            dregs[dst] = dout;
          }
          break;
        }
      }
    }
  };

  // Present values of everything an external result was computed from.
  const externalNominals = new Map<string, number | undefined>();
  for (const node of p.external?.nodes ?? [])
    if (node.outputs.some((id) => regById.has(id)))
      for (const id of node.upstream)
        externalNominals.set(id, responseQuantity(p, id)?.value);

  // A closure solves its own input, which may also feed an external tool.
  const externalLoops = compiledLoops.filter((c) =>
    [...externalNominals.keys()].some((id) => regById.get(id) === c.inputReg),
  );
  const evaluate = (overrides: Record<string, number>): CompiledKernelEval => {
    const result = evaluateRegisters(overrides);
    if (liveFailure)
      return {
        diverged: true,
        divergedLabel: liveFailure,
        external: true,
        regs,
      };
    const moved = externalLoops.some(
      (c) =>
        Math.abs(regs[c.inputReg] - baseRegs[c.inputReg]) >
        c.tolerance * Math.max(1, Math.abs(baseRegs[c.inputReg])),
    );
    return moved && !result.diverged
      ? { diverged: true, divergedLabel: EXTERNAL_RESULT_MISSING, regs }
      : result;
  };
  const evaluateRegisters = (
    overrides: Record<string, number>,
  ): CompiledKernelEval => {
    regs.set(baseRegs);
    liveFailure = undefined;
    if (externalNominals.size > 0) {
      const moved = Object.keys(overrides).filter(
        (id) =>
          externalNominals.has(id) &&
          overrides[id] !== externalNominals.get(id),
      );
      if (
        moved.length > 0 &&
        [...invalidatedExternalOutputs(p.external, moved)].some((id) =>
          regById.has(id),
        )
      )
        return {
          diverged: true,
          divergedLabel: EXTERNAL_RESULT_MISSING,
          regs,
        };
    }
    for (const id in overrides) {
      const reg = regById.get(id);
      if (reg !== undefined) regs[reg] = overrides[id];
    }

    if (compiledLoops.length === 0) {
      execOnce();
      return { diverged: false, regs };
    }

    // Specialized fast single-loop secant + damped fixed-point solver
    if (compiledLoops.length === 1) {
      const c = compiledLoops[0];
      let x = regs[c.inputReg];
      let prevX = NaN;
      let prevR = NaN;

      for (let i = 0; i < c.maxIterations; i++) {
        regs[c.inputReg] = x;
        execOnce();
        const out = regs[c.targetReg];
        if (
          !Number.isFinite(out) ||
          Math.abs(out) > 1e12 ||
          (c.positiveOnly && out < 0)
        ) {
          return {
            diverged: true,
            divergedLabel: `${c.targetName} ↔ ${c.inputName}`,
            regs,
          };
        }
        const r = out - x;
        const scale = Math.max(1, Math.abs(x), Math.abs(out));
        if (Math.abs(r) <= c.tolerance * scale) {
          regs[c.inputReg] = out;
          execOnce();
          return { diverged: false, regs };
        }

        let nextX: number;
        if (Number.isFinite(prevX) && Math.abs(r - prevR) > 1e-12) {
          const secant = x - (r * (x - prevX)) / (r - prevR);
          const maxJump = Math.max(Math.abs(r) * 3, Math.abs(x) * 0.6, 1);
          nextX =
            Number.isFinite(secant) && Math.abs(secant - x) <= maxJump
              ? secant
              : x + c.damping * r;
        } else {
          nextX = x + c.damping * r;
        }
        if (c.positiveOnly && nextX <= 0) nextX = Math.max(1e-6, x * 0.25);
        if (!Number.isFinite(nextX) || Math.abs(nextX) > 1e12) {
          return {
            diverged: true,
            divergedLabel: `${c.targetName} ↔ ${c.inputName}`,
            regs,
          };
        }
        prevX = x;
        prevR = r;
        x = nextX;
      }

      regs[c.inputReg] = x;
      execOnce();
      const finalOut = regs[c.targetReg];
      const valid =
        Number.isFinite(finalOut) &&
        Math.abs(finalOut) <= 1e12 &&
        !(c.positiveOnly && finalOut < 0);
      const rel = valid
        ? Math.abs(finalOut - x) / Math.max(1, Math.abs(x), Math.abs(finalOut))
        : Infinity;
      const ok = rel <= Math.max(c.tolerance * 20, 1e-2);
      return {
        diverged: !ok,
        ...(!ok && { divergedLabel: `${c.targetName} ↔ ${c.inputName}` }),
        regs,
      };
    }

    // Multi-loop lockstep damped fixed-point
    const maxIter = Math.max(...compiledLoops.map((c) => c.maxIterations));
    for (let i = 0; i < maxIter; i++) {
      execOnce();
      let allDone = true;
      for (const c of compiledLoops) {
        const cur = regs[c.inputReg];
        const out = regs[c.targetReg];
        if (!Number.isFinite(out) || Math.abs(out) > 1e12) {
          return {
            diverged: true,
            divergedLabel: `${c.targetName} ↔ ${c.inputName}`,
            regs,
          };
        }
        const r = out - cur;
        const scale = Math.max(1, Math.abs(cur), Math.abs(out));
        if (Math.abs(r) > c.tolerance * scale) {
          allDone = false;
          let nextX = cur + c.damping * r;
          if (c.positiveOnly && nextX <= 0) nextX = Math.max(1e-6, cur * 0.25);
          regs[c.inputReg] = nextX;
        }
      }
      if (allDone) return { diverged: false, regs };
    }
    return {
      diverged: true,
      divergedLabel: compiledLoops
        .map((c) => `${c.targetName} ↔ ${c.inputName}`)
        .join(", "),
      regs,
    };
  };

  const gradient = (
    overrides: Record<string, number>,
    outputId: string,
    inputIds: readonly string[],
  ) => {
    const res = evaluate(overrides);
    const outReg = regById.get(outputId);
    const value = outReg !== undefined ? regs[outReg] : NaN;
    const partials: Record<string, number> = {};
    if (res.diverged || outReg === undefined || !Number.isFinite(value)) {
      for (const id of inputIds) partials[id] = NaN;
      return { value, partials, diverged: res.diverged };
    }

    // If a single closure loop x* = g(x*, p) is active, compute ∂g/∂x* and ∂f/∂x*
    // once so we can apply the exact Implicit Function Theorem:
    //   dx*/dp = (∂g/∂p) / (1 - ∂g/∂x*)
    //   df/dp  = ∂f/∂p + (∂f/∂x*) * dx*/dp
    let loopDgDx = 0;
    let loopDfDx = 0;
    const loop = compiledLoops.length === 1 ? compiledLoops[0] : undefined;
    if (loop) {
      dregs.fill(0);
      dregs[loop.inputReg] = 1;
      execTangent();
      loopDgDx = dregs[loop.targetReg];
      loopDfDx = dregs[outReg];
    }

    for (const id of inputIds) {
      // The tool's own sensitivity is unknown, so neither is the total.
      if (
        externalNominals.has(id) &&
        [...invalidatedExternalOutputs(p.external, [id])].some((out) =>
          regById.has(out),
        )
      ) {
        partials[id] = NaN;
        continue;
      }
      const inReg = regById.get(id);
      if (inReg === undefined) {
        partials[id] = 0;
        continue;
      }
      dregs.fill(0);
      dregs[inReg] = 1;
      execTangent();
      let dfdp = dregs[outReg];
      if (loop && Math.abs(1 - loopDgDx) > 1e-12) {
        const dgdp = dregs[loop.targetReg];
        dfdp += loopDfDx * (dgdp / (1 - loopDgDx));
      }
      partials[id] = dfdp;
    }
    return { value, partials, diverged: false };
  };

  // Sanity-check compiled baseline parity against reference projection before accepting
  regs.set(baseRegs);
  execOnce();
  for (const id of targetIds) {
    const reg = regById.get(id);
    const ref = responseQuantity(p, id);
    if (reg === undefined || !ref) return null;
    const diff = Math.abs(regs[reg] - ref.value);
    const tol = Math.max(1e-9, Math.abs(ref.value) * 1e-9);
    if (!Number.isFinite(regs[reg]) || diff > tol) return null;
  }
  for (const req of compiledReqs) {
    const refBound = p.solved.constraints.get(req.id)?.bound;
    const stmt = p.statements.get(req.id);
    const refSubj = stmt ? p.solved.values.get(stmt.name) : undefined;
    if (!refBound || !refSubj) return null;
    const bDiff = Math.abs(regs[req.boundReg] - refBound.value);
    const sDiff = Math.abs(regs[req.subjectReg] - refSubj.value);
    const bTol = Math.max(1e-9, Math.abs(refBound.value) * 1e-9);
    const sTol = Math.max(1e-9, Math.abs(refSubj.value) * 1e-9);
    if (
      !Number.isFinite(regs[req.boundReg]) ||
      !Number.isFinite(regs[req.subjectReg]) ||
      bDiff > bTol ||
      sDiff > sTol
    )
      return null;
  }

  return {
    registerCount: baseRegs.length,
    instructionCount: codeLen / 4,
    regById,
    requirements: compiledReqs,
    closureCount: compiledLoops.length,
    evaluate,
    valueOf: (id: string) => {
      const reg = regById.get(id);
      return reg !== undefined ? regs[reg] : undefined;
    },
    gradient,
  };
}
