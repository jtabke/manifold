/** Evaluate a prepared live table against immutable CSV observations and the active worksheet. */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import { measurementUnit } from "./dataSources.ts";
import {
  project,
  ancestors,
  worksheetProjection,
} from "./worksheetProjection.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import type { LiveQuery, LiveTable, LivePlan, LiveRow } from "./liveTable.ts";

import {
  canonical,
  cell,
  finiteValue,
  matches,
  prepareDerivedValues,
  shown,
  Summary,
  summaryColumns,
  toBase,
  type Value,
} from "./liveValues.ts";
export { summaryColumns };

function records(
  { source, join }: LiveQuery,
  { left, right, units }: LivePlan,
): LiveRow[] {
  const rows = left.rows.map((r, i) => ({
    values: r.map(cell),
    sources: [{ id: source, row: i + 1 }],
  }));
  if (!join || !right) return rows;
  const a = measurementUnit(units[join.left]);
  const b = measurementUnit(units[left.headers.length + join.right]);
  if (!sameResponseUnits(a, b))
    throw Error("Use matching units on both join keys.");
  const key = (v: Value, unit: Quantity) => {
    if (typeof v === "number") {
      const normalized = toBase(unit, v);
      if (!Number.isFinite(normalized))
        throw Error("A join key is outside the numeric range.");
      return normalized;
    }
    if (
      v !== null &&
      (join.method === "linear" ||
        units[join.left] ||
        units[left.headers.length + join.right])
    )
      throw Error(
        "Use numeric values for interpolation and unit-bearing join keys.",
      );
    return v;
  };
  const lookup = new Map<string | number, LiveRow>();
  right.rows.forEach((r, i) => {
    const values = r.map(cell),
      k = key(values[join.right], b);
    if (k === null) return;
    if (lookup.has(k))
      throw Error("The lookup CSV must have unique join keys.");
    lookup.set(k, { values, sources: [{ id: join.source, row: i + 1 }] });
  });
  const keys =
    join.method === "linear"
      ? [...lookup.keys()]
          .filter((v): v is number => typeof v === "number")
          .sort((a, b) => a - b)
      : [];
  function interpolate(k: number): LiveRow | undefined {
    let lo = 0,
      hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (keys[mid] < k) lo = mid + 1;
      else hi = mid;
    }
    if (lo === 0 || lo === keys.length) return;
    const x = keys[lo - 1],
      y = keys[lo],
      l = lookup.get(x)!,
      r = lookup.get(y)!;
    const t = (k - x) / (y - x);
    if (!Number.isFinite(t) || !Number.isFinite(y - x)) return;
    return {
      values: l.values.map((v, i) => {
        const w = r.values[i];
        return typeof v === "number" && typeof w === "number"
          ? finiteValue((1 - t) * v + t * w)
          : null;
      }),
      sources: [...l.sources, ...r.sources],
    };
  }
  for (const row of rows) {
    const k = key(row.values[join.left], a);
    const other =
      k === null
        ? undefined
        : (lookup.get(k) ??
          (typeof k === "number" ? interpolate(k) : undefined));
    if (other) {
      row.values.push(...other.values);
      for (const item of other.sources) {
        if (item.id !== source || item.row !== row.sources[0].row)
          row.sources.push(item);
      }
    } else for (let i = 0; i < right.headers.length; i++) row.values.push(null);
  }
  return rows;
}

function appendModel(
  page: Page,
  table: LiveTable,
  model: NonNullable<LiveQuery["model"]>,
  unit: Quantity,
) {
  const p = project(page),
    input = p.statements.get(model.input),
    output = p.statements.get(model.output);
  const axis = responseQuantity(p, model.input),
    result = responseQuantity(p, model.output);
  if (
    !input ||
    !output ||
    !axis ||
    !result ||
    p.kinds[model.input] !== "quantity" ||
    p.sources[input.name]?.length !== 1 ||
    p.kinds[model.output] !== "equation" ||
    !ancestors(p, model.output).includes(model.input)
  )
    throw Error(
      "Resolve an assigned input and an equation that depends on it.",
    );
  if (!sameResponseUnits(axis, unit))
    throw Error(
      "The column units must match the worksheet input. Supply a unit for unlabeled measurements.",
    );
  const solve = worksheetProjection.studySolver(page, [model.output]);
  const col = table.rows[0].values.length;
  table.headers[col] =
    "Model · " + (output.anonymous ? p.texts[model.output] : output.name);
  table.units[col] = unitLabel(result);
  for (const row of table.rows) {
    const raw = row.values[model.column];
    const value =
      typeof raw === "number" ? finiteValue(toBase(unit, raw)) : null;
    if (value === null) {
      row.values.push(null);
      continue;
    }
    const answer = solve({ [input.name]: { ...axis, value } });
    const q = answer.values.get(output.name);
    row.values.push(
      q && !answer.errors.has(model.output) && sameResponseUnits(result, q)
        ? shown(q)
        : null,
    );
  }
  return canonical(result);
}

function normalizeRows(
  rows: LiveRow[],
  { column, method }: NonNullable<LiveQuery["normalize"]>,
) {
  let min = Infinity,
    max = -Infinity,
    n = 0,
    mean = 0,
    variance = 0;
  for (const row of rows) {
    const v = row.values[column];
    if (typeof v !== "number") continue;
    min = Math.min(min, v);
    max = Math.max(max, v);
    const delta = v - mean;
    mean += delta / ++n;
    variance += delta * (v - mean);
  }
  const start = method === "minmax" ? min : mean;
  const scale = method === "minmax" ? max - min : Math.sqrt(variance / n);
  for (const row of rows) {
    const v = row.values[column];
    row.values.push(
      typeof v === "number" && Number.isFinite(scale) && scale > 0
        ? finiteValue((v - start) / scale)
        : null,
    );
  }
}

function groupRows(table: LiveTable, group: NonNullable<LiveQuery["group"]>) {
  const { by, op, column } = group;
  const groups = new Map<string, LiveRow[]>();
  if (!by.length) groups.set("[]", []);
  for (const row of table.rows) {
    const key = JSON.stringify(by.map((i) => row.values[i]));
    let members = groups.get(key);
    if (!members) groups.set(key, (members = []));
    members.push(row);
  }
  const rows: LiveRow[] = [];
  for (const members of groups.values()) {
    const sources = new Map<string, LiveRow["sources"][number]>();
    const summary = new Summary();
    for (const member of members) {
      for (const s of member.sources)
        sources.set(JSON.stringify([s.id, s.row]), s);
      summary.add(op, member.values[column]);
    }
    rows.push({
      values: [...by.map((c) => members[0].values[c]), summary.result(op)],
      sources: [...sources.values()],
    });
  }
  return { ...summaryColumns(table, group), rows };
}
export function evaluateLiveRows(
  page: Page,
  q: LiveQuery,
  plan: LivePlan,
): LiveTable {
  const { headers, units, expressions } = plan;
  let table: LiveTable = { headers, units, rows: records(q, plan) };
  const quantities = new Map<number, Quantity>();
  if (q.model) {
    const col = table.rows[0].values.length;
    quantities.set(
      col,
      appendModel(page, table, q.model, measurementUnit(units[q.model.column])),
    );
  }
  const derived = prepareDerivedValues(
    units,
    table.rows[0].values.length,
    expressions,
    quantities,
  );
  if (expressions.length)
    for (const row of table.rows) derived.append(row.values);
  derived.finish(q.group);
  if (q.normalize) normalizeRows(table.rows, q.normalize);
  const { filter, group, sort } = q;
  if (filter) table.rows = table.rows.filter((r) => matches(r.values, filter));
  if (group) table = groupRows(table, group);
  if (sort)
    table.rows.sort((a, b) => {
      const x = a.values[sort.column],
        y = b.values[sort.column];
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      const less = typeof x === typeof y ? x < y : typeof x === "number";
      return less !== !!sort.descending ? -1 : 1;
    });
  return table;
}
