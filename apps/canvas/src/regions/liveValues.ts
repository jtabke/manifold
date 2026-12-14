import { scaleUnitValue } from "../notebook/scientific.ts";
/** Common row arithmetic for embedded tables and streamed CSV blocks. */
import {
  evaluate,
  same,
  unitLabel,
  type Expression,
  type Quantity,
} from "../notebook/math.ts";
import { measurementUnit, numericCell } from "./dataSources.ts";
import type { LiveQuery, LiveRow, LiveTable } from "./liveTable.ts";

export type Value = LiveRow["values"][number];
type Group = NonNullable<LiveQuery["group"]>;

export function cell(s: string): Value {
  return !s.trim() ? null : numericCell(s) ? Number(s) : s;
}
export function finiteValue(n: number) {
  return Number.isFinite(n) ? n : null;
}
export function toBase(one: Quantity, value: number) {
  return one.absolute
    ? value + (one.value - 1)
    : scaleUnitValue(value, one.value);
}
export function shown(q: Quantity) {
  return finiteValue(q.absolute ? q.value - 273.15 : q.value);
}
export function canonical(q: Quantity) {
  return { ...q, value: q.absolute ? 273.15 + 1 : 1 };
}

/** An optional trusted sequence step, compiled from a validated formula.
 * Each evaluation gets fresh state and publishes its unit before its first value. */
export type DerivedTransform = {
  columns: number[];
  prepare: (
    units: string[],
    index: number,
  ) => {
    compute: (values: Value[]) => Value;
    finish?: () => void;
  };
};

/** Units and domain errors survive block boundaries. A valid later observation
 * can establish a column's units even when its entire first block is missing. */
export function prepareDerivedValues(
  units: string[],
  first: number,
  expressions: (
    | { expression: Expression; columns: number[] }
    | DerivedTransform
  )[],
  quantities = new Map<number, Quantity>(),
) {
  function unit(index: number) {
    let one = quantities.get(index);
    if (!one) quantities.set(index, (one = measurementUnit(units[index])));
    return one;
  }
  const formulas = expressions.map((step, i) => {
    const index = first + i;
    for (const c of step.columns) if (c < first) unit(c);
    if ("prepare" in step) return step.prepare(units, index);
    const { expression, columns } = step;
    let result: Quantity | undefined, firstError: unknown;
    function compute(values: Value[]) {
      for (const c of columns) if (typeof values[c] !== "number") return null;
      let q: Quantity;
      try {
        q = evaluate(
          expression,
          (name) => {
            const c = Number(name.slice(1)),
              one = unit(c);
            const value = toBase(one, values[c] as number);
            if (!Number.isFinite(value))
              throw Error("The converted value is outside the numeric range.");
            return { ...one, value };
          },
          3,
        );
      } catch (e) {
        firstError ??= e;
        return null;
      }
      if (!result) {
        result = q;
        units[index] = unitLabel(q);
        quantities.set(index, canonical(q));
      } else if (
        !same(result.dimension, q.dimension) ||
        !!result.absolute !== !!q.absolute
      )
        throw Error("A derived column must keep the same units across rows.");
      return shown(q);
    }
    function finish() {
      if (!result && firstError) throw firstError;
    }
    return { compute, finish };
  });
  return {
    append(values: Value[]) {
      for (const formula of formulas) values.push(formula.compute(values));
    },
    finish(group?: Group) {
      for (const formula of formulas) formula.finish?.();
      if (group?.op === "sum" && unit(group.column).absolute)
        throw Error(
          "Use a temperature difference in K or select mean for absolute temperatures.",
        );
    },
  };
}

export function matches(
  values: Value[],
  { column, op, value }: NonNullable<LiveQuery["filter"]>,
) {
  const v = values[column];
  if (v === null || typeof v !== typeof value) return false;
  switch (op) {
    case "<":
      return v < value;
    case "<=":
      return v <= value;
    case "=":
      return v === value;
    case "!=":
      return v !== value;
    case ">=":
      return v >= value;
    case ">":
      return v > value;
  }
}

export function summaryColumns(
  table: Pick<LiveTable, "headers" | "units">,
  group: Group,
) {
  const { by, op, column } = group;
  return {
    headers: [
      ...by.map((c) => table.headers[c]),
      op + "(" + table.headers[column] + ")",
    ],
    units: [
      ...by.map((c) => table.units[c]),
      op === "count" ? "" : table.units[column],
    ],
  };
}

/** Constant state per group. Count includes text. Other operations use
 * numeric observations only. Compensate the sum for cancellation. */
export class Summary {
  memberCount = 0;
  private n = 0;
  private aggregate = 0;
  private correction = 0;
  private scale = 1;

  add(op: Group["op"], v: Value) {
    this.memberCount++;
    if (v === null) return;
    if (op === "count") {
      this.n++;
      return;
    }
    if (typeof v !== "number") return;
    if (++this.n === 1) this.aggregate = v;
    else if (op === "max") this.aggregate = Math.max(this.aggregate, v);
    else if (op === "min") this.aggregate = Math.min(this.aggregate, v);
    else {
      let a = this.aggregate,
        b = v / this.scale,
        sum = a + b;
      // A mean can be representable even when the unscaled sum overflows.
      if (!Number.isFinite(sum)) {
        this.scale *= 2;
        this.correction /= 2;
        a /= 2;
        b /= 2;
        sum = a + b;
      }
      this.correction += Math.abs(a) >= Math.abs(b) ? a - sum + b : b - sum + a;
      this.aggregate = sum;
    }
  }
  result(op: Group["op"]) {
    if (op === "count") return this.n;
    if (!this.n) return null;
    const divisor = op === "mean" ? this.n : 1;
    return finiteValue(
      (this.aggregate / divisor + this.correction / divisor) * this.scale,
    );
  }
}
