import { freeze } from "@manifold/foundation";
import type { RegionSession } from "./document.ts";
import type { CsvData } from "./dataSources.ts";
import { validateIndexedCsvView, type IndexedCsvView } from "./indexedCsv.ts";
import { extractIndexedCsv } from "./indexedCsvExtract.ts";
import { readIndexedRows, plotIndexedCsv } from "./indexedCsvStore.ts";

const localReads = { readIndexedRows, plotIndexedCsv };
export type IndexedCsvReads = typeof localReads;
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

/** Only resolve a source through a region in the current workspace. No paths or storage keys. */
export async function inspectIndexedCsv(
  session: RegionSession,
  raw: unknown,
  offset: number,
  limit: number,
  reads: IndexedCsvReads = localReads,
  signal?: AbortSignal,
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Expected an indexed CSV request.");
  const request = raw as Record<string, unknown>;
  const { dataset } = request;
  const source = sourceFor(session, dataset);
  const plot = Object.hasOwn(request, "view");
  const allowed = plot
    ? ["dataset", "view", "buckets"]
    : ["dataset", "columns", "valueOffset"];
  if (Object.keys(request).some((k) => !allowed.includes(k)))
    throw Error("Choose either indexed CSV columns or a plot range.");
  const info = {
    dataset,
    digest: source.digest,
    rowCount: source.rows,
    columnCount: source.headers.length,
  };
  if (plot) {
    const view = request.view as IndexedCsvView;
    validateIndexedCsvView(source, view);
    const buckets = request.buckets === undefined ? limit : request.buckets;
    if (
      typeof buckets !== "number" ||
      !Number.isInteger(buckets) ||
      buckets < 1 ||
      buckets > 100
    )
      throw Error("Use 1–100 sample buckets for an indexed CSV plot.");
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
  const columns =
    request.columns === undefined
      ? source.headers.slice(0, 100).map((_, i) => i)
      : selectColumns(request.columns, source.headers.length);
  if (offset >= source.rows)
    throw Error("Choose an offset within the indexed CSV.");
  const valueOffset =
    request.valueOffset === undefined ? 0 : request.valueOffset;
  if (
    typeof valueOffset !== "number" ||
    !Number.isSafeInteger(valueOffset) ||
    valueOffset < 0 ||
    (valueOffset > 0 && (columns.length !== 1 || limit !== 1))
  )
    throw Error(
      "Use a nonnegative valueOffset with one selected column and limit 1.",
    );
  const rows = await reads.readIndexedRows(
    source,
    offset + 1,
    Math.min(source.rows - offset, limit),
    columns,
  );
  // Leave room for the canvas summary, escaping and UTF-8 within both tool
  // transports. Shorten a page before splitting an oversized record.
  let remaining = 128_000;
  const items = [];
  for (const values of rows) {
    const size = values.reduce((n, v) => n + v.length - valueOffset, 0);
    if (items.length && size > remaining) break;
    if (size < 0)
      throw Error("The requested valueOffset exceeds the cell length.");
    const end = valueOffset + Math.floor(remaining / columns.length);
    const truncated =
      size > remaining
        ? values.flatMap((v, j) =>
            v.length > end
              ? [{ column: columns[j], nextValueOffset: end, length: v.length }]
              : [],
          )
        : [];
    items.push({
      row: offset + items.length + 1,
      values:
        truncated.length || valueOffset
          ? values.map((v) => v.slice(valueOffset, end))
          : values,
      ...(truncated.length ? { truncated } : {}),
    });
    remaining -= size;
    if (remaining <= 0) break;
  }
  return freeze({
    ...info,
    columns,
    columnsOmitted: source.headers.length - columns.length,
    headers: columns.map((i) => source.headers[i]),
    ...(valueOffset ? { valueOffset } : {}),
    items,
    pagination: {
      offset,
      limit,
      total: source.rows,
      nextOffset: offset + items.length,
      hasMore: offset + items.length < source.rows,
    },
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
