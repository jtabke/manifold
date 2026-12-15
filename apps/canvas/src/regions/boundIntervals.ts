import { evaluate, type Expression } from "../notebook/math.ts";
import { responseQuantity } from "./responsePlot.ts";
import type { Projection } from "./worksheetProjection.ts";

export type Interval = { low: number; high: number };
type Term = Interval & {
  id: number;
  input?: string;
  lowPath?: string[];
  highPath?: string[];
};
type Operation = { op: string; args: Term[]; value: Term; source: string };

// Enclose both the floating-point operation and its rounded operands during
// reverse evaluation. An overflow, a pole or an unsupported expression stops
// this derivation. Inverting a product across zero gives no useful hull.
const pad = (v: number) =>
  Math.abs(v) * (4 * Number.EPSILON) + Number.MIN_VALUE;
export const down = (v: number) => v - pad(v);
export const up = (v: number) => v + pad(v);
export function outer(low: number, high: number) {
  const box = { low: down(low), high: up(high) };
  if (
    !Number.isFinite(box.low) ||
    !Number.isFinite(box.high) ||
    box.low > box.high
  )
    throw unsupported;
  return box;
}
const unsupported = Symbol();
const excludesZero = (b: Interval) => b.low > 0 || b.high < 0;
const plus = (a: Interval, b: Interval) =>
  outer(a.low + b.low, a.high + b.high);
const minus = (a: Interval, b: Interval) =>
  outer(a.low - b.high, a.high - b.low);
function product(a: Interval, b: Interval, divide = false) {
  if (divide && !excludesZero(b)) throw unsupported;
  const f = (x: number, y: number) => (divide ? x / y : x * y);
  const corners = [
    f(a.low, b.low),
    f(a.low, b.high),
    f(a.high, b.low),
    f(a.high, b.high),
  ];
  return outer(Math.min(...corners), Math.max(...corners));
}
function forward(op: string, args: Term[]): Interval {
  const [a, b] = args;
  switch (op) {
    case "+":
      return plus(a, b);
    case "-":
      return minus(a, b);
    case "*":
      return product(a, b);
    case "/":
      return product(a, b, true);
    case "min":
    case "max": {
      const fn = op === "min" ? Math.min : Math.max;
      return {
        low: fn(...args.map((t) => t.low)),
        high: fn(...args.map((t) => t.high)),
      };
    }
    default:
      throw unsupported;
  }
}
type Restrict = (t: Term, b: Interval, reverse?: boolean) => void;
function backward({ op, args, value }: Operation, restrict: Restrict) {
  const [a, b] = args;
  const out = outer(value.low, value.high);
  switch (op) {
    case "+":
      restrict(a, minus(out, b));
      restrict(b, minus(out, a));
      break;
    case "-":
      restrict(a, plus(out, b));
      restrict(b, minus(a, out), true);
      break;
    case "*":
      if (excludesZero(b)) restrict(a, product(out, b, true), b.high < 0);
      if (excludesZero(a)) restrict(b, product(out, a, true), a.high < 0);
      break;
    case "/":
      restrict(a, product(out, b), b.high < 0);
      if (excludesZero(out)) restrict(b, product(a, out, true), a.low >= 0);
      break;
    case "min":
    case "max":
      for (const t of args) {
        // An upper bound on min(a,b) alone doesn't bound a. Only infer
        // that direction when a is the sole possible limiting argument.
        const only = args.every(
          (x) =>
            x === t || (op === "min" ? x.low > out.high : x.high < out.low),
        );
        restrict(t, {
          low: op === "min" || only ? out.low : t.low,
          high: op === "max" || only ? out.high : t.high,
        });
      }
  }
}
type Problem = {
  p: Projection;
  source: string;
  inputs: Map<string, Interval>;
  fixed: Record<string, number>;
  required: Interval;
  spend: (n: number) => void;
};

/** Contract one rule on a private expression graph. Equal subexpressions
 * share a term, including terms spelled out again in a different row.
 * This preserves e.g. the common product on both sides of (a*b-c)/(a*b).
 * Only the root output and the input intervals cross the graph boundary. */
export function contract(problem: Problem) {
  try {
    return propagate(problem);
  } catch (e) {
    if (e !== unsupported) throw e;
  }
}
function propagate({ p, source, inputs, fixed, required, spend }: Problem) {
  let id = 0;
  const leaf = (v: number): Term => {
    if (!Number.isFinite(v)) throw unsupported;
    return { low: v, high: v, id: id++ };
  };
  const rows = new Map<string, Term>();
  const intern = new Map<string, Term>();
  const ops: Operation[] = [];
  const variables: Term[] = [];
  function operation(source: string, op: string, args: Term[]): Term {
    const key = op + ":" + args.map((a) => a.id).join(",");
    const same = intern.get(key);
    if (same) return same;
    const value = { ...forward(op, args), id: id++ };
    intern.set(key, value);
    ops.push({ op, args, value, source });
    return value;
  }
  function row(source: string): Term {
    const known = rows.get(source);
    if (known) return known;
    const q = responseQuantity(p, source);
    if (!q) throw unsupported;
    const bound = inputs.get(source);
    let t: Term;
    if (Object.hasOwn(fixed, source)) t = leaf(fixed[source]);
    else if (bound) {
      t = { ...bound, id: id++, input: source };
      variables.push(t);
    } else if (p.kinds[source] === "quantity") t = leaf(q.value);
    else t = expression(source, p.statements.get(source)!.expression);
    rows.set(source, t);
    return t;
  }
  function expression(source: string, e: Expression): Term {
    spend(1);
    if (e.kind === "name" && Object.hasOwn(p.bindings[source], e.name))
      return row(p.bindings[source][e.name]);
    if (e.kind === "call" && (e.name === "min" || e.name === "max"))
      return operation(
        source,
        e.name,
        e.args.map((a) => expression(source, a)),
      );
    if (e.kind === "unary")
      return operation(source, "-", [
        leaf(0),
        expression(source, e.expression),
      ]);
    if (e.kind === "binary" && ["+", "-", "*", "/"].includes(e.op)) {
      // Celsius offsets and decimal-pound literals have special conversion
      // semantics. Evaluate those as constants via the worksheet instead.
      const special =
        e.op === "*" &&
        (e.right.kind === "unit" || e.right.kind === "name") &&
        ["degC", "lb"].includes(e.right.name);
      if (!special)
        return operation(source, e.op, [
          expression(source, e.left),
          expression(source, e.right),
        ]);
    }
    // Constant factors (including compound units) use the exact versioned
    // evaluator. Never substitute a current value for an unsupported formula.
    try {
      return leaf(
        evaluate(
          e,
          () => {
            throw unsupported;
          },
          p.statements.get(source)!.mathVersion,
        ).value,
      );
    } catch {
      throw unsupported;
    }
  }
  const s = p.statements.get(source);
  if (!s || p.errors.has(source)) throw unsupported;
  const root =
    s.relation === "="
      ? row(source)
      : operation(source, "-", [
          row(p.bindings[source][s.name]),
          expression(source, s.expression),
        ]);
  const original = { low: root.low, high: root.high };
  let changed = false;
  let incompatible = false;
  function narrow(t: Term, b: Interval, lower?: string[], upper?: string[]) {
    const low = Math.max(t.low, b.low),
      high = Math.min(t.high, b.high);
    if (low > high) {
      incompatible = true;
      return;
    }
    if (low === t.low && high === t.high) return;
    changed = true;
    // The two endpoints can come from different branches of a goal.
    if (low !== t.low) t.lowPath = lower;
    if (high !== t.high) t.highPath = upper;
    t.low = low;
    t.high = high;
  }
  narrow(root, required, [source], [source]);
  function path(from: string[] | undefined, through: string) {
    const ids = from ?? [source];
    if (ids.at(-1) === through) return ids;
    spend(ids.length);
    return [...ids, through];
  }
  for (let n = 0; n < 24 && changed && !incompatible; n++) {
    changed = false;
    spend(ops.length * 2);
    for (let j = ops.length - 1; j >= 0 && !incompatible; j--) {
      const op = ops[j];
      const lower = path(op.value.lowPath, op.source),
        upper = path(op.value.highPath, op.source);
      backward(op, (t, b, reverse) =>
        reverse ? narrow(t, b, upper, lower) : narrow(t, b, lower, upper),
      );
    }
    for (const op of ops) {
      if (incompatible) break;
      narrow(op.value, forward(op.op, op.args));
    }
  }
  return { original, variables, incompatible };
}
