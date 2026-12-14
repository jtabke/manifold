import { CSV_WORK_SLOTS } from "./csvCapacity.ts";
/** An authored query stores source IDs and transformations, never a copy of its results. */
import { immutable } from "../notebook/immutable.ts";
import { project, type Projection } from "./worksheetProjection.ts";
import {
  joins,
  normalizations,
  liveQuerySchema,
  type LiveQuery,
} from "./querySchema.ts";
export { liveQuerySchema, type LiveQuery } from "./querySchema.ts";
import {
  appendDerivedColumns,
  checkFilter,
  checkGroup,
  checkColumn,
  fields,
  splitHeaders,
  text,
} from "./queryColumns.ts";
import { readCsv } from "./dataSources.ts";
import type { Page } from "./document.ts";
import { evaluateLiveRows, summaryColumns } from "./liveRows.ts";

export type LiveRow = {
  /** Indices of connected layers with missing observations before this sample. */
  breakBefore?: number[];
  values: (number | string | null)[];
  sources: { id: string; row: number }[];
};
export type LiveTable = {
  headers: string[];
  units: string[];
  rows: LiveRow[];
};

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

function tableSource(page: Page, source: string) {
  const data = text(source) && page.regions.find((r) => r.id === source)?.data;
  if (!data) throw Error("Choose an imported CSV for this live table.");
  return readCsv(data);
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
            (r) =>
              r.id === id &&
              !r.data &&
              !r.indexedCsv &&
              !r.liveView &&
              !r.external,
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
  const expressions = appendDerivedColumns(headers, units, derive);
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
  if (filter !== undefined) checkFilter(filter, headers.length);
  if (group !== undefined) checkGroup(group, headers.length);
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
