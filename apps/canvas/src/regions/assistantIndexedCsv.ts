import { fitColumns, fitParameters, previewIndexedFit } from "./indexedFit.ts";
import type { IndexedFitSpec } from "./indexedFitSchema.ts";
import { scanInputs } from "./indexedInputs.ts";
import { freeze } from "@manifold/foundation";
import type { IndexedMetric } from "./indexedMetricSchema.ts";
import { indexedLinks } from "./indexedLinks.ts";
import type { RegionSession } from "./document.ts";
import type { CsvData } from "./dataSources.ts";
import { validateIndexedCsvView, type IndexedCsvView } from "./indexedCsv.ts";
import { extractIndexedCsv } from "./indexedCsvExtract.ts";
import {
  readIndexedRows,
  plotIndexedCsv,
  queryIndexedCsv,
} from "./indexedCsvStore.ts";
import {
  planIndexedAnalysis,
  validateAnalysisRequest,
  type IndexedAnalysis,
  type AnalysisItem,
} from "./indexedAnalysis.ts";

const localReads = { readIndexedRows, plotIndexedCsv };
export type IndexedCsvReads = typeof localReads & {
  queryIndexedCsv?: typeof queryIndexedCsv;
};
export type PreparedExtracts = ReadonlyMap<object, CsvData>;

function sourceFor(session: RegionSession, dataset: unknown) {
  const source = session.state.regions.find(
    (r) => r.id === dataset,
  )?.indexedCsv;
  if (!source) throw Error("Choose an indexed CSV dataset on this canvas.");
  return source;
}

function selectColumns(value: unknown, width: number): number[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > 100 ||
    new Set(value).size !== value.length ||
    value.some((c) => !Number.isSafeInteger(c) || c < 0 || c >= width)
  )
    throw Error(
      "Request 1–100 distinct zero-based columns from the indexed CSV at a time.",
    );
  return value;
}

function resultColumns(raw: unknown, width: number) {
  return raw === undefined
    ? Array.from({ length: Math.min(100, width) }, (_, i) => i)
    : selectColumns(raw, width);
}
function checkValueOffset(raw: unknown, columns: number[], limit: number) {
  const n = raw === undefined ? 0 : raw;
  if (
    typeof n !== "number" ||
    !Number.isSafeInteger(n) ||
    n < 0 ||
    (n > 0 && (columns.length !== 1 || limit !== 1))
  )
    throw Error(
      "Use a nonnegative valueOffset with one selected column and limit 1.",
    );
  return n;
}
function checkBuckets(raw: unknown) {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 100)
    throw Error("Use 1–100 sample buckets for an indexed CSV plot.");
  return raw;
}

// Leave room for the canvas summary, escaping and UTF-8 within both tool
// transports. Shorten a page before splitting an oversized record.
function boundedPage(
  rows: Pick<AnalysisItem, "row" | "values">[],
  columns: number[],
  valueOffset: number,
  offset: number,
  limit: number,
  total: number,
) {
  let remaining = 128_000;
  const items = [];
  for (const row of rows) {
    const { values } = row;
    if (
      valueOffset &&
      (typeof values[0] !== "string" || valueOffset > values[0].length)
    )
      throw Error("The requested valueOffset exceeds the cell length.");
    const size = values.reduce<number>(
      (n, v) => n + (typeof v === "string" ? v.length - valueOffset : 24),
      0,
    );
    if (items.length && size > remaining) break;
    const end = valueOffset + Math.floor(remaining / columns.length);
    const truncated =
      size > remaining
        ? values.flatMap((v, j) =>
            typeof v === "string" && v.length > end
              ? [{ column: columns[j], nextValueOffset: end, length: v.length }]
              : [],
          )
        : [];
    items.push({
      ...row,
      values:
        truncated.length || valueOffset
          ? values.map((v) =>
              typeof v === "string" ? v.slice(valueOffset, end) : v,
            )
          : values,
      ...(truncated.length ? { truncated } : {}),
    });
    remaining -= size;
    if (remaining <= 0) break;
  }
  const nextOffset = offset + items.length;
  return {
    items,
    pagination: {
      offset,
      limit,
      total,
      nextOffset,
      hasMore: nextOffset < total,
    },
  };
}

/** Only resolve a source through a region in the current workspace. No paths or storage keys. */
export async function inspectIndexedCsv(
  session: RegionSession,
  raw: unknown,
  offset: number,
  limit: number,
  reads: IndexedCsvReads = localReads,
  signal?: AbortSignal,
  checkCurrent?: () => void,
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Expected an indexed CSV request.");
  const request = raw as Record<string, unknown>;
  const { dataset } = request;
  const source = sourceFor(session, dataset);
  const plot = Object.hasOwn(request, "view");
  const query = Object.hasOwn(request, "analysis");
  const fitting = Object.hasOwn(request, "fit");
  const allowed = fitting
    ? ["dataset", "fit", "curve"]
    : query
      ? [
          "dataset",
          "analysis",
          "columns",
          "valueOffset",
          "membersOf",
          "buckets",
          "metrics",
        ]
      : plot
        ? ["dataset", "view", "buckets"]
        : ["dataset", "columns", "valueOffset"];
  if (Object.keys(request).some((k) => !allowed.includes(k)))
    throw Error(
      "Choose indexed CSV rows, a plot range, an analysis or a worksheet fit.",
    );
  const info = {
    dataset,
    digest: source.digest,
    rowCount: source.rows,
    columnCount: source.headers.length,
  };
  if (fitting) {
    if (
      request.curve !== undefined &&
      (request.curve !== true || request.fit === true)
    )
      throw Error(
        "Use curve:true with a fit preview to page fitted predictions.",
      );
    const page = session.state;
    const region = page.regions.find((r) => r.id === dataset);
    const analysis = region?.indexedAnalysis;
    if (!region || !analysis?.model)
      throw Error("Save a CSV analysis with a worksheet model before fitting.");
    const { driver } = indexedLinks(page.regions, region.id);
    const shared = {
      ...info,
      ...(driver && { filteredBy: driver }),
    };
    function pagination(total: number) {
      const nextOffset = Math.min(total, offset + limit);
      return { offset, limit, total, nextOffset, hasMore: nextOffset < total };
    }
    if (request.fit === true) {
      const columns = fitColumns(page, region.id);
      return freeze({
        ...shared,
        fit: {
          model: analysis.model,
          parameters: fitParameters(page, analysis),
          columns: columns
            .slice(offset, offset + limit)
            .map((label, i) => ({ column: offset + i, label })),
        },
        pagination: pagination(columns.length),
      });
    }
    const preview = await previewIndexedFit(
      page,
      region.id,
      request.fit as IndexedFitSpec,
      signal,
      reads.queryIndexedCsv,
    );
    signal?.throwIfAborted();
    checkCurrent?.();
    // Store the host's preview only while this read is still authorized.
    // The private key includes snapshot details and never goes over either transport.
    const previewId = session.rememberIndexedFit(preview);
    const { points, curve, ...summary } = preview.result;
    return freeze({
      ...shared,
      fit: {
        ...summary,
        previewId,
        ...(request.curve
          ? { curve: curve.slice(offset, offset + limit) }
          : { points: points.slice(offset, offset + limit) }),
      },
      pagination: pagination(request.curve ? curve.length : points.length),
    });
  }
  if (query) {
    const analysis =
      request.analysis === true
        ? session.state.regions.find((r) => r.id === dataset)?.indexedAnalysis
        : (request.analysis as IndexedAnalysis);
    if (!analysis)
      throw Error("Provide an analysis or save one on this indexed CSV first.");
    const buckets =
      request.buckets === undefined ? undefined : checkBuckets(request.buckets);
    const membersOf = request.membersOf as number | undefined;
    const { driver, active } = indexedLinks(
      session.state.regions,
      dataset as string,
    );
    // Unlike the selecting chart, a worksheet binding always follows the
    // selection. A metrics preview uses that same population for the rows.
    const metrics = request.metrics as IndexedMetric[] | undefined;
    const linked =
      metrics !== undefined || driver !== dataset ? active : undefined;
    const dependencies = scanInputs(session.state, analysis, linked);
    const plan = planIndexedAnalysis(source, analysis, dependencies.inputs);
    const range = {
      ...dependencies,
      ...(linked ? { linked } : {}),
      ...(metrics !== undefined ? { metrics } : {}),
      offset,
      limit,
      ...(buckets === undefined ? {} : { buckets }),
      ...(membersOf === undefined ? {} : { membersOf }),
    };
    validateAnalysisRequest(analysis, range, source);
    const width =
      analysis.group && !membersOf
        ? analysis.group.by.length + 1
        : plan.headers.length;
    const columns = resultColumns(request.columns, width);
    const valueOffset = checkValueOffset(request.valueOffset, columns, limit);
    const run = reads.queryIndexedCsv ?? queryIndexedCsv;
    const result = await run(source, analysis, range, signal);
    const rows = buckets
      ? result.marks.slice(offset, offset + limit)
      : result.items;
    const { items, pagination } = boundedPage(
      rows.map((r) => ({ ...r, values: columns.map((i) => r.values[i]) })),
      columns,
      valueOffset,
      offset,
      limit,
      buckets ? result.marks.length : result.total,
    );
    return freeze({
      ...info,
      ...(analysis.join && {
        lookupDataset: analysis.join.source,
        lookupDigest: dependencies.inputs!.lookup!.digest,
      }),
      ...(dependencies.inputs?.model && {
        modelDependencies: dependencies.inputs.model.dependencies,
      }),
      ...(linked ? { filteredBy: driver } : {}),
      ...(result.metrics ? { metrics: result.metrics } : {}),
      columns,
      columnsOmitted: width - columns.length,
      headers: columns.map((i) => result.headers[i]),
      units: columns.map((i) => result.units[i]),
      matched: result.matched,
      total: result.total,
      ...(membersOf ? { membersOf } : {}),
      ...(valueOffset ? { valueOffset } : {}),
      ...(buckets ? { buckets, marks: items } : { items }),
      pagination,
    });
  }
  if (plot) {
    const view = request.view as IndexedCsvView;
    validateIndexedCsvView(source, view);
    const buckets = checkBuckets(
      request.buckets === undefined ? limit : request.buckets,
    );
    const { points, skipped } = await reads.plotIndexedCsv(
      source,
      view,
      buckets,
      signal,
    );
    return freeze({
      ...info,
      view,
      buckets,
      skipped,
      points: points.slice(offset, offset + limit),
      pagination: {
        offset,
        limit,
        total: points.length,
        hasMore: offset + limit < points.length,
      },
    });
  }
  const columns = resultColumns(request.columns, source.headers.length);
  if (offset >= source.rows)
    throw Error("Choose an offset within the indexed CSV.");
  const valueOffset = checkValueOffset(request.valueOffset, columns, limit);
  const rows = await reads.readIndexedRows(
    source,
    offset + 1,
    Math.min(source.rows - offset, limit),
    columns,
  );
  return freeze({
    ...info,
    columns,
    columnsOmitted: source.headers.length - columns.length,
    headers: columns.map((i) => source.headers[i]),
    ...(valueOffset ? { valueOffset } : {}),
    ...boundedPage(
      rows.map((values, i) => ({ values, row: offset + i + 1 })),
      columns,
      valueOffset,
      offset,
      limit,
      source.rows,
    ),
  });
}

/** Read the exact snapshot before entering a synchronous transaction. Only the
 * originating edit may consume each prepared extract. */
export function prepareIndexedExtracts(
  session: RegionSession,
  batch: { expectedDocumentId?: unknown; edits?: unknown[] },
  check: () => void,
  reads: IndexedCsvReads = localReads,
): Promise<PreparedExtracts> | undefined {
  const requests = batch.edits?.filter(
    (edit): edit is Record<string, unknown> =>
      !!edit &&
      typeof edit === "object" &&
      "operation" in edit &&
      edit.operation === "extractIndexedCsv",
  );
  if (!requests?.length) return;
  const baseline = session.document;
  const guard = () => {
    check();
    if (
      baseline !== session.document ||
      baseline.id !== batch.expectedDocumentId
    )
      throw Error("Canvas changed. Inspect it again before extracting rows.");
  };
  return (async () => {
    const extracts = new Map<object, CsvData>();
    for (const request of requests) {
      guard();
      const source = sourceFor(session, request.dataset);
      extracts.set(
        request,
        await extractIndexedCsv(
          source,
          request.start as number,
          request.count as number,
          request.columns as number[],
          reads.readIndexedRows,
        ),
      );
    }
    guard();
    return extracts;
  })();
}
