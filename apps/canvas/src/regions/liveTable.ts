import { CSV_WORK_SLOTS } from "./csvCapacity.ts";
/** An authored query stores source IDs and transformations, never a copy of its results. */
import { immutable } from "../notebook/immutable.ts";
import { project, type Projection } from "./worksheetProjection.ts";
import { parse, references } from "../notebook/math.ts";
import { readCsv } from "./dataSources.ts";
import type { Page } from "./document.ts";
import { evaluateLiveRows, summaryColumns } from "./liveRows.ts";

const comparisons = ["<", "<=", "=", "!=", ">=", ">"] as const;
const summaries = ["mean", "sum", "min", "max", "count"] as const;
const normalizations = ["minmax", "zscore"] as const;
const joins = ["exact", "linear"] as const;
export type LiveQuery = {
  source: string;
  join?: {
    source: string;
    left: number;
    right: number;
    method: (typeof joins)[number];
  };
  model?: { column: number; input: string; output: string; unit?: string };
  derive?: { name: string; formula: string }[];
  normalize?: { column: number; method: (typeof normalizations)[number] };
  filter?: {
    column: number;
    op: (typeof comparisons)[number];
    value: number | string;
  };
  group?: { by: number[]; column: number; op: (typeof summaries)[number] };
  sort?: { column: number; descending?: boolean };
};

export type LiveRow = {
  values: (number | string | null)[];
  sources: { id: string; row: number }[];
};
export type LiveTable = {
  headers: string[];
  units: string[];
  rows: LiveRow[];
};

const column = { type: "integer", minimum: 0 };
const label = { type: "string", pattern: "\\S" };
const record = <T extends Record<string, unknown>>(
  properties: T,
  required = Object.keys(properties),
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
export const liveQuerySchema = record(
  {
    source: label,
    join: record({
      source: label,
      left: column,
      right: column,
      method: { type: "string", enum: joins },
    }),
    model: record({ column, input: label, output: label, unit: label }, [
      "column",
      "input",
      "output",
    ]),
    derive: { type: "array", items: record({ name: label, formula: label }) },
    normalize: record({
      column,
      method: { type: "string", enum: normalizations },
    }),
    filter: record({
      column,
      op: { type: "string", enum: comparisons },
      value: { oneOf: [{ type: "number" }, { type: "string" }] },
    }),
    group: record({
      by: { type: "array", items: column, uniqueItems: true },
      column,
      op: { type: "string", enum: summaries },
    }),
    sort: record({ column, descending: { type: "boolean" } }, ["column"]),
  },
  ["source"],
);
export const liveQueryHelp =
  "Use source:CSV region ID. Columns are zero-based throughout. Optional join appends all columns of another CSV by unique right keys (exact or linear without extrapolation). Bracketed header units convert automatically. model appends the worksheet output evaluated with its assigned input set from column; supply model.unit only for a header lacking units. derive appends named worksheet expressions in order using c0, c1, etc. Example: (c1-c2)/c2*100. Model and derived columns use canonical units. normalize appends minmax or population zscore before filtering. filter compares numeric or text values in displayed column units. group returns by columns then aggregate (by:[] for one total, count counts present values). sort uses final columns. Missing results are null. Sources identify original CSV IDs and one-based data rows.";

export function queryReferences(q: LiveQuery): string[] {
  return [
    ...new Set([
      q.source,
      ...(q.join ? [q.join.source] : []),
      ...(q.model ? [q.model.input, q.model.output] : []),
    ]),
  ];
}

const text = (s: unknown) => typeof s === "string" && !!s.trim();
function fields(value: unknown, properties: object) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !Object.hasOwn(properties, k))
  )
    throw Error("Use only supported live table fields.");
}
function checkColumn(index: number, count: number) {
  if (!Number.isInteger(index) || index < 0 || index >= count)
    throw Error("Choose an available live table column.");
}

function tableSource(page: Page, source: string) {
  const data = text(source) && page.regions.find((r) => r.id === source)?.data;
  if (!data) throw Error("Choose an imported CSV for this live table.");
  return readCsv(data);
}

function splitHeaders(headers: string[]) {
  const names: string[] = [],
    units: string[] = [];
  for (const header of headers) {
    const match = /^([^\[\]]+)\[([^\[\]]+)\]\s*$/.exec(header);
    names.push(match?.[1].trim() || header);
    units.push(match?.[2].trim() || "");
  }
  return { headers: names, units };
}

/** Validate file structure without solving worksheet equations or evaluating data rows. */
function plan(page: Page, q: LiveQuery) {
  const schema = liveQuerySchema.properties;
  fields(q, schema);
  const left = tableSource(page, q.source);
  const { headers, units } = splitHeaders(left.headers);
  const { join, model, derive, normalize, filter, group, sort } = q;
  let right: typeof left | undefined;
  if (join !== undefined) {
    fields(join, schema.join.properties);
    right = tableSource(page, join.source);
    checkColumn(join.left, headers.length);
    checkColumn(join.right, right.headers.length);
    if (!joins.includes(join.method))
      throw Error("Choose exact keys or linear interpolation.");
    const other = splitHeaders(right.headers);
    headers.push(...other.headers);
    units.push(...other.units);
  }
  if (model !== undefined) {
    fields(model, schema.model.properties);
    checkColumn(model.column, headers.length);
    if (
      ![model.input, model.output].every(
        (id) =>
          text(id) &&
          page.regions.some(
            (r) => r.id === id && !r.data && !r.liveView && !r.external,
          ),
      ) ||
      model.input === model.output
    )
      throw Error("Choose a worksheet input and a different output.");
    if (model.unit !== undefined) {
      if (!text(model.unit) || units[model.column])
        throw Error("Supply an input unit only for a column without one.");
      units[model.column] = model.unit.trim();
    }
    headers.push("Model");
    units.push("");
  }
  if (derive !== undefined && !Array.isArray(derive))
    throw Error("Use a list of derived columns.");
  const expressions = (derive ?? []).map((d) => {
    fields(d, schema.derive.items.properties);
    if (!text(d.name) || !text(d.formula))
      throw Error("Enter a column name and formula.");
    const expression = parse("result = " + d.formula, undefined, 3).expression;
    const columns = references(expression).map((name) => {
      if (!/^c(0|[1-9]\d*)$/.test(name))
        throw Error("Use column references c0, c1 and so on in formulas.");
      const index = Number(name.slice(1));
      checkColumn(index, headers.length);
      return index;
    });
    headers.push(d.name);
    units.push("");
    return { expression, columns };
  });
  if (normalize !== undefined) {
    fields(normalize, schema.normalize.properties);
    checkColumn(normalize.column, headers.length);
    if (!normalizations.includes(normalize.method))
      throw Error("Choose minmax or zscore normalization.");
    headers.push(normalize.method + "(" + headers[normalize.column] + ")");
    units.push("");
  }
  // A very wide lookup can multiply a narrow source many times over.
  // Reject the expansion before allocating rows, even if a later group is tiny.
  if (left.rows.length * headers.length > CSV_WORK_SLOTS * 4)
    throw Error(
      "This query would materialize over a million cells. Reduce the source or lookup before joining.",
    );
  if (filter !== undefined) {
    fields(filter, schema.filter.properties);
    checkColumn(filter.column, headers.length);
    if (
      !comparisons.includes(filter.op) ||
      !(typeof filter.value === "string" || Number.isFinite(filter.value))
    )
      throw Error("Choose a comparison and a finite number or text.");
  }
  if (group !== undefined) {
    fields(group, schema.group.properties);
    checkColumn(group.column, headers.length);
    if (
      !Array.isArray(group.by) ||
      new Set(group.by).size !== group.by.length ||
      !summaries.includes(group.op)
    )
      throw Error("Choose distinct grouping columns and a summary.");
    for (const c of group.by) checkColumn(c, headers.length);
  }
  if (sort !== undefined) {
    fields(sort, schema.sort.properties);
    checkColumn(sort.column, group ? group.by.length + 1 : headers.length);
    if (sort.descending !== undefined && typeof sort.descending !== "boolean")
      throw Error("Choose ascending or descending order.");
  }
  return { headers, units, left, right, expressions };
}

export type LivePlan = ReturnType<typeof plan>;
/** Lightweight chooser metadata. Generated units and actual output name resolve at evaluation. */
export function describeLiveQuery(page: Page, q: LiveQuery) {
  const { headers, units } = plan(page, q);
  return q.group
    ? summaryColumns({ headers, units }, q.group)
    : { headers, units };
}

export function validateLiveQuery(
  page: Page,
  q: LiveQuery,
  structuralOnly = false,
): void {
  if (structuralOnly) plan(page, q);
  else liveTable(page, q);
}

// Share a result across a chart and its table during selection and layout edits.
// Frozen CSV identity includes every source cell. A changed formula, assignment
// or scenario resolves to a different worksheet projection. Keep one result per
// parsed left table and release it when that table leaves the CSV reader cache.
const recent = new WeakMap<
  LivePlan["left"],
  {
    right: LivePlan["right"];
    projection: Projection | undefined;
    key: string;
    table: LiveTable;
  }
>();
export function liveTable(page: Page, q: LiveQuery): LiveTable {
  const prepared = plan(page, q);
  const { left, right } = prepared;
  const projection = q.model ? project(page) : undefined;
  const key = JSON.stringify(q);
  const cached = recent.get(left);
  if (
    cached &&
    cached.right === right &&
    cached.projection === projection &&
    cached.key === key
  )
    return cached.table;
  const table = immutable(evaluateLiveRows(page, q, prepared));
  recent.set(left, { right, projection, key, table });
  return table;
}
