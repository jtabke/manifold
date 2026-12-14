/** The same left join semantics apply to embedded tables and streamed CSVs.
 * Retain only the selected lookup columns and a key → source row index.
 * A lookup never needs to retain any of the left-hand observations. */
import { same, type Quantity } from "../notebook/math.ts";
import { measurementUnit } from "./dataSources.ts";
import { finiteValue, toBase, type Value } from "./liveValues.ts";
import type { LiveQuery } from "./querySchema.ts";

export function lookupUnits(leftUnit: string, rightUnit: string) {
  const left = measurementUnit(leftUnit),
    right = measurementUnit(rightUnit);
  if (
    !same(left.dimension, right.dimension) ||
    !!left.absolute !== !!right.absolute
  )
    throw Error("Use matching units on both join keys.");
  return { left, right, labeled: !!leftUnit || !!rightUnit };
}
export type LookupUnits = ReturnType<typeof lookupUnits>;

export function createLookup(
  method: NonNullable<LiveQuery["join"]>["method"],
  { left, right, labeled }: LookupUnits,
  width: number,
) {
  function key(v: Value, unit: Quantity) {
    if (typeof v === "number") {
      const normalized = toBase(unit, v);
      if (!Number.isFinite(normalized))
        throw Error("A join key is outside the numeric range.");
      return normalized;
    }
    if (v !== null && (method === "linear" || labeled))
      throw Error(
        "Use numeric values for interpolation and unit-bearing join keys.",
      );
    return v;
  }

  const lookup = new Map<string | number, number>();
  const columns = Array.from({ length: width }, (): Value[] => []);
  function add(raw: Value, row: number, values: Value[]) {
    const k = key(raw, right);
    if (k === null) return;
    if (lookup.has(k))
      throw Error("The lookup CSV must have unique join keys.");
    lookup.set(k, row);
    for (let i = 0; i < width; i++) columns[i][row - 1] = values[i];
  }
  function finish() {
    const keys: number[] = [];
    if (method === "linear") {
      for (const k of lookup.keys()) if (typeof k === "number") keys.push(k);
      keys.sort((a, b) => a - b);
    }
    // Exact matches retain text. Between samples only paired numeric
    // measurements are meaningful, and nothing is extrapolated.
    return function append(
      values: Value[],
      index: number,
    ): number[] | undefined {
      const k = key(values[index], left);
      const row = k === null ? undefined : lookup.get(k);
      if (row !== undefined) {
        for (const column of columns) values.push(column[row - 1]);
        return [row];
      }
      if (typeof k === "number" && keys.length) {
        let lo = 0,
          hi = keys.length;
        while (lo < hi) {
          const mid = Math.floor((lo + hi) / 2);
          if (keys[mid] < k) lo = mid + 1;
          else hi = mid;
        }
        if (lo > 0 && lo < keys.length) {
          const x = keys[lo - 1],
            y = keys[lo];
          const t = (k - x) / (y - x);
          if (Number.isFinite(t) && Number.isFinite(y - x)) {
            const l = lookup.get(x)!,
              r = lookup.get(y)!;
            for (const column of columns) {
              const v = column[l - 1],
                w = column[r - 1];
              values.push(
                typeof v === "number" && typeof w === "number"
                  ? finiteValue((1 - t) * v + t * w)
                  : null,
              );
            }
            return [l, r];
          }
        }
      }
      for (let i = 0; i < width; i++) values.push(null);
    };
  }
  return { add, finish };
}
