import type { FitRequest, IndexedFitResult } from "./indexedFitSchema.ts";
import { lookupUnits, type LookupUnits } from "./lookup.ts";
import type { IndexedInputs } from "./indexedInputs.ts";
import { modelColumns } from "./indexedModel.ts";
import { joins } from "./querySchema.ts";
import { text } from "./queryColumns.ts";
import { indexedTransform } from "./indexedTransforms.ts";
import { validateCustomVisual } from "./customVisual.ts";
import {
  validateIndexedMetric,
  type IndexedMetric,
  type IndexedMetricResult,
} from "./indexedMetrics.ts";
import { summaryColumns } from "./liveValues.ts";
import {
  appendDerivedColumns,
  checkColumn,
  checkFilter,
  checkGroup,
  fields,
  splitHeaders,
} from "./queryColumns.ts";
import {
  indexedAnalysisSchema,
  type IndexedAnalysis,
} from "./indexedAnalysisSchema.ts";
import type { IndexedCsv } from "./indexedCsv.ts";
import {
  validateIndexedSelection,
  type IndexedFilter,
} from "./indexedSelection.ts";
export {
  indexedAnalysisSchema,
  indexedAnalysisHelp,
  type IndexedAnalysis,
} from "./indexedAnalysisSchema.ts";

export type AnalysisRequest = {
  /** Resolved by the host, never accepted as part of a saved analysis. */
  inputs?: IndexedInputs;
  linkedInputs?: IndexedInputs;
  offset: number;
  limit: number;
  buckets?: number;
  /** One-based summary row whose individual contributors should be returned. */
  membersOf?: number;
  /** Recompute the driver's selection over the snapshot before this query. */
  linked?: IndexedFilter;
  /** Full matching records before grouping, independent of page and marks. */
  metrics?: IndexedMetric[];
  fit?: FitRequest;
};
export type AnalysisJob = {
  kind: "analysis";
  source: IndexedCsv;
  analysis: IndexedAnalysis;
  request: AnalysisRequest;
};
export type AnalysisItem = {
  row: number;
  values: (string | number | null)[];
  sourceRow?: number;
  lookupRows?: number[];
  memberCount: number;
  breakBefore?: number[];
};
export type AnalysisResult = {
  headers: string[];
  units: string[];
  matched: number;
  total: number;
  items: AnalysisItem[];
  marks: AnalysisItem[];
  metrics?: IndexedMetricResult[];
  fit?: IndexedFitResult;
};

export function projectionWidth(a: IndexedAnalysis) {
  return a.columns.length + (a.join?.columns.length ?? 0) + (a.model ? 1 : 0);
}

export function planIndexedAnalysis(
  source: IndexedCsv,
  analysis: IndexedAnalysis,
  inputs?: IndexedInputs,
  // A saved worksheet may have unfinished equations. Validate its shape
  // without executing the model when recovering or editing a document.
  structural = false,
) {
  fields(analysis, indexedAnalysisSchema.properties);
  const { columns, derive, filters, group, visual } = analysis;
  if (
    !Array.isArray(columns) ||
    !columns.length ||
    columns.length > source.headers.length ||
    new Set(columns).size !== columns.length
  )
    throw Error("Choose one or more distinct CSV columns.");
  for (const index of columns) checkColumn(index, source.headers.length);
  const { headers, units } = splitHeaders(
    columns.map((i) => source.headers[i]),
  );
  const { join, model } = analysis;
  if (join !== undefined) {
    fields(join, indexedAnalysisSchema.properties.join.properties);
    const lookup = inputs?.lookup;
    if (!text(join.source) || !lookup)
      throw Error("Choose an indexed lookup CSV on this canvas.");
    checkColumn(join.left, columns.length);
    checkColumn(join.right, lookup.headers.length);
    if (
      !joins.includes(join.method) ||
      !Array.isArray(join.columns) ||
      !join.columns.length ||
      new Set(join.columns).size !== join.columns.length
    )
      throw Error(
        "Choose exact or linear matching and distinct lookup columns.",
      );
    for (const c of join.columns) {
      checkColumn(c, lookup.headers.length);
      const entry = splitHeaders([lookup.headers[c]]);
      headers.push(entry.headers[0]);
      units.push(entry.units[0]);
    }
  }
  if (model !== undefined) {
    fields(model, indexedAnalysisSchema.properties.model.properties);
    checkColumn(model.column, headers.length);
    if (
      !text(model.input) ||
      !text(model.output) ||
      model.input === model.output
    )
      throw Error("Choose a worksheet input and a dependent output.");
    if (model.unit !== undefined) {
      if (!text(model.unit) || units[model.column])
        throw Error("Supply an input unit only for a column without one.");
      units[model.column] = model.unit.trim();
    }
    if (!structural && !inputs?.model)
      throw Error("Resolve the worksheet model before running this analysis.");
    const prediction = inputs?.model
      ? modelColumns(inputs.model, units[model.column])
      : { header: "Model", unit: "" };
    headers.push(prediction.header);
    units.push(prediction.unit);
  }
  // A model can supply the missing unit of either key. Resolve both only
  // after applying it, using the raw header when the key is hidden.
  let keys: LookupUnits | undefined;
  if (join) {
    const projected = join.columns.indexOf(join.right);
    const right =
      projected < 0
        ? splitHeaders([inputs!.lookup!.headers[join.right]]).units[0]
        : units[columns.length + projected];
    keys = lookupUnits(units[join.left], right);
  }
  const expressions = appendDerivedColumns(
    headers,
    units,
    derive,
    indexedTransform,
  );
  if (filters !== undefined) {
    if (!Array.isArray(filters)) throw Error("Use a list of filters.");
    for (const filter of filters) checkFilter(filter, headers.length);
  }
  if (group !== undefined) checkGroup(group, headers.length);
  if (visual !== undefined)
    validateCustomVisual(visual, group ? group.by.length + 1 : headers.length);
  return { headers, units, expressions, keys };
}
export function describeIndexedAnalysis(
  source: IndexedCsv,
  analysis: IndexedAnalysis,
  inputs?: IndexedInputs,
) {
  const { headers, units } = planIndexedAnalysis(source, analysis, inputs);
  return analysis.group
    ? summaryColumns({ headers, units }, analysis.group)
    : { headers, units };
}

export function validateAnalysisRequest(
  analysis: IndexedAnalysis,
  request: AnalysisRequest,
  source?: IndexedCsv,
) {
  fields(request, {
    inputs: true,
    linkedInputs: true,
    offset: true,
    limit: true,
    buckets: true,
    membersOf: true,
    linked: true,
    metrics: true,
    fit: true,
  });
  const { offset, limit, buckets, membersOf } = request;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    !Number.isSafeInteger(offset + limit)
  )
    throw Error("Choose a nonnegative offset and a positive page size.");
  if (
    membersOf !== undefined &&
    (!analysis.group || !Number.isSafeInteger(membersOf) || membersOf < 1)
  )
    throw Error("Choose a one-based summary row to inspect its contributors.");
  if (
    buckets !== undefined &&
    (!analysis.visual ||
      membersOf !== undefined ||
      !Number.isSafeInteger(buckets) ||
      buckets < 1)
  )
    throw Error(
      "Choose a positive bucket count for a visual on the analysis result.",
    );
  if (request.fit !== undefined) {
    if (
      !analysis.model ||
      !request.inputs?.model ||
      !request.fit?.parameters?.length
    )
      throw Error("Choose a worksheet model and parameters to fit.");
    checkColumn(request.fit.observed, projectionWidth(analysis) - 1);
  }
  if (request.metrics !== undefined) {
    if (!Array.isArray(request.metrics) || !request.metrics.length)
      throw Error("Choose one or more analysis metrics.");
    const width = projectionWidth(analysis) + (analysis.derive?.length ?? 0);
    for (const metric of request.metrics) validateIndexedMetric(metric, width);
  }
  if (request.linked !== undefined) {
    if (!source) throw Error("Choose a source for the linked analysis.");
    fields(request.linked, { analysis: true, selection: true });
    const { analysis: driver, selection } = request.linked;
    const plan = planIndexedAnalysis(source, driver, request.linkedInputs);
    validateIndexedSelection(source, driver, selection);
    return plan;
  }
}

export function remapAnalysis(
  analysis: IndexedAnalysis,
  previous: IndexedCsv,
  next: IndexedCsv,
): IndexedAnalysis {
  return {
    ...analysis,
    columns: remapColumns(analysis.columns, previous, next),
  };
}
export function remapColumns(
  columns: number[],
  previous: IndexedCsv,
  next: IndexedCsv,
) {
  const indices = new Map(next.headers.map((name, index) => [name, index]));
  return columns.map((index) => {
    const name = previous.headers[index];
    const remapped = indices.get(name);
    if (remapped === undefined)
      throw Error(
        "The updated CSV is missing “" +
          name +
          "”. Edit the analysis columns or choose a matching file.",
      );
    return remapped;
  });
}
