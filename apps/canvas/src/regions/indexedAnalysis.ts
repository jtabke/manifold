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
  offset: number;
  limit: number;
  buckets?: number;
  /** One-based summary row whose individual contributors should be returned. */
  membersOf?: number;
  /** Recompute the driver's selection over the snapshot before this query. */
  linked?: IndexedFilter;
  /** Full matching records before grouping, independent of page and marks. */
  metrics?: IndexedMetric[];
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
};

export function planIndexedAnalysis(
  source: IndexedCsv,
  analysis: IndexedAnalysis,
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
  return { headers, units, expressions };
}
export function describeIndexedAnalysis(
  source: IndexedCsv,
  analysis: IndexedAnalysis,
) {
  const { headers, units } = planIndexedAnalysis(source, analysis);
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
    offset: true,
    limit: true,
    buckets: true,
    membersOf: true,
    linked: true,
    metrics: true,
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
  if (request.metrics !== undefined) {
    if (!Array.isArray(request.metrics) || !request.metrics.length)
      throw Error("Choose one or more analysis metrics.");
    const width = analysis.columns.length + (analysis.derive?.length ?? 0);
    for (const metric of request.metrics) validateIndexedMetric(metric, width);
  }
  if (request.linked !== undefined) {
    if (!source) throw Error("Choose a source for the linked analysis.");
    fields(request.linked, { analysis: true, selection: true });
    const { analysis: driver, selection } = request.linked;
    const plan = planIndexedAnalysis(source, driver);
    validateIndexedSelection(source, driver, selection);
    return plan;
  }
}

export function remapAnalysis(
  analysis: IndexedAnalysis,
  previous: IndexedCsv,
  next: IndexedCsv,
): IndexedAnalysis {
  const indices = new Map(next.headers.map((name, index) => [name, index]));
  const columns = analysis.columns.map((index) => {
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
  return { ...analysis, columns };
}
