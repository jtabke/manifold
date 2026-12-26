import { fitObservations } from "./indexedFitEngine.ts";
/** Block-wise evaluation. Keep the requested page, chart sample, projected lookup
 * columns, sequence windows and one accumulator per distinct group. */
import { CSV_WORK_SLOTS } from "./csvCapacity.ts";
import { visualDatum, type CustomVisualSpec } from "./customVisual.ts";
import {
  planIndexedAnalysis,
  validateAnalysisRequest,
  type IndexedAnalysis,
  type AnalysisRequest,
  type AnalysisResult,
  type AnalysisItem,
} from "./indexedAnalysis.ts";
import {
  indexedRows,
  type ReadLookup,
  type PreparedRows,
} from "./indexedRowEngine.ts";
import { createMetric } from "./indexedMetrics.ts";
import type { IndexedCsv } from "./indexedCsv.ts";
import type { CsvBlock } from "./indexedCsvEngine.ts";
import { selectionPredicate, type IndexedFilter } from "./indexedSelection.ts";
import {
  cell,
  matches,
  Summary,
  summaryColumns,
  type Value,
} from "./liveValues.ts";

type Sample = { item: AnalysisItem; gaps: number[] };
type Layer = {
  first?: Sample;
  last?: Sample;
  low: (Sample | undefined)[];
  high: (Sample | undefined)[];
};

function retained(bucket: Layer[]) {
  const points = new Set<Sample>();
  for (const layer of bucket) {
    if (!layer.first) continue;
    points.add(layer.first);
    points.add(layer.last!);
    for (const p of layer.low) if (p) points.add(p);
    for (const p of layer.high) if (p) points.add(p);
  }
  return [...points].sort((a, b) => a.item.row - b.item.row);
}

/** The filtered result length is unknown until the scan ends. Start with
 * individual records and combine adjacent spans when the viewport fills.
 * Endpoints and per-channel extrema survive every merge. */
function visualSample(
  spec: CustomVisualSpec,
  buckets: number,
  columns: number,
) {
  const channels = spec.layers.map(({ x, y, x2, y2, colorBy, sizeBy }) => [
    ...new Set(
      [x, y, x2, y2, colorBy, sizeBy].filter(
        (c): c is number => c !== undefined,
      ),
    ),
  ]);
  const perBucket = channels.reduce((n, cols) => n + 2 + 2 * cols.length, 0);
  const slots = perBucket * (columns + 4 + spec.layers.length);
  const capacity = Math.max(
    1,
    Math.min(buckets, Math.floor(CSV_WORK_SLOTS / slots)),
  );
  const bins: Layer[][] = [];
  let width = 1;
  let gaps: number[] = [];
  function addTo(bin: Layer[], sample: Sample, scanning: boolean) {
    const { row, values } = sample.item;
    for (let i = 0; i < bin.length; i++) {
      const layer = spec.layers[i];
      if (!visualDatum(values, spec, layer, row)) {
        if (scanning && (layer.mark === "line" || layer.mark === "area")) {
          // A gap can be absent from the final sample. Keep its position
          // so only the affected layer breaks at the next retained point.
          if (gaps === sample.gaps) gaps = gaps.slice();
          gaps[i] = row;
        }
        continue;
      }
      const current = bin[i];
      current.first ??= sample;
      current.last = sample;
      const cols = channels[i];
      for (let j = 0; j < cols.length; j++) {
        const c = cols[j],
          v = values[c];
        if (typeof v !== "number") continue;
        const min = current.low[j],
          max = current.high[j];
        if (!min || v < (min.item.values[c] as number)) current.low[j] = sample;
        if (!max || v > (max.item.values[c] as number))
          current.high[j] = sample;
      }
    }
  }
  return {
    add(item: AnalysisItem) {
      if (item.row > width * capacity) {
        width *= 2;
        for (let i = 0; i < bins.length; i += 2) {
          const left = bins[i],
            right = bins[i + 1];
          if (right)
            for (const sample of retained(right)) addTo(left, sample, false);
          bins[i / 2] = left;
        }
        bins.length = Math.ceil(bins.length / 2);
      }
      const index = Math.floor((item.row - 1) / width);
      const bin = (bins[index] ??= channels.map(() => ({ low: [], high: [] })));
      addTo(bin, { item, gaps }, true);
    },
    finish() {
      const marks: AnalysisItem[] = [];
      const previous = spec.layers.map(() => 0);
      for (const bin of bins)
        for (const { item, gaps } of retained(bin)) {
          const breakBefore: number[] = [];
          spec.layers.forEach((layer, i) => {
            if (!visualDatum(item.values, spec, layer, item.row)) return;
            if (previous[i] && gaps[i] > previous[i]) breakBefore.push(i);
            previous[i] = item.row;
          });
          marks.push(breakBefore.length ? { ...item, breakBefore } : item);
        }
      return marks;
    },
  };
}

/** Each column is fetched once, retaining the target's projection as a prefix. */
export function scanColumns(
  analysis: IndexedAnalysis,
  request: AnalysisRequest,
) {
  return request.linked
    ? [...new Set([...analysis.columns, ...request.linked.analysis.columns])]
    : analysis.columns;
}

function prepareLinkedFilter(
  scan: number[],
  { analysis, selection }: IndexedFilter,
  rows: PreparedRows,
) {
  const indices = new Map(scan.map((column, i) => [column, i]));
  const projection = analysis.columns.map((column) => indices.get(column)!);
  const filters = analysis.filters ?? [];
  const selected = selectionPredicate(analysis, selection, "source");
  return {
    accepts(block: CsvBlock, i: number, row: number) {
      const values: Value[] = [];
      for (const index of projection)
        values.push(cell(block.columns[index][i]));
      rows.append(values);
      for (const filter of filters) if (!matches(values, filter)) return false;
      return selected(values, row);
    },
    finish: rows.finish,
  };
}

export async function evaluateIndexedAnalysis(
  blocks: AsyncIterable<CsvBlock>,
  source: IndexedCsv,
  analysis: IndexedAnalysis,
  request: AnalysisRequest,
  readLookup?: ReadLookup,
  checkpoint?: () => Promise<void>,
): Promise<AnalysisResult> {
  const plan = planIndexedAnalysis(source, analysis, request.inputs);
  const { headers, units } = plan;
  const driver = validateAnalysisRequest(analysis, request, source);
  const scan = scanColumns(analysis, request);
  const prepare = indexedRows(readLookup);
  const rows = await prepare(analysis, plan, request.inputs);
  const linked =
    driver &&
    prepareLinkedFilter(
      scan,
      request.linked!,
      await prepare(request.linked!.analysis, driver, request.linkedInputs),
    );
  const { columns, filters = [], group, visual } = analysis;
  const { offset, limit, membersOf, buckets } = request;
  const sample =
    visual && buckets
      ? visualSample(
          visual,
          buckets,
          group ? group.by.length + 1 : headers.length,
        )
      : undefined;
  const fitting =
    request.fit &&
    fitObservations(
      request.inputs!.model!,
      analysis.model!.column,
      units,
      request.fit,
    );
  const metrics = request.metrics?.map(createMetric);
  const items: AnalysisItem[] = [];
  let matched = 0,
    total = 0,
    seen = 0;
  function emit(
    values: Value[],
    memberCount: number,
    sourceRow?: number,
    lookupRows?: number[],
  ) {
    const row = ++total;
    const onPage = row > offset && row <= offset + limit;
    if (!onPage && !sample) return;
    const item: AnalysisItem = { row, values, memberCount };
    if (sourceRow !== undefined) item.sourceRow = sourceRow;
    if (lookupRows) item.lookupRows = lookupRows;
    if (onPage) items.push(item);
    sample?.add(item);
  }

  // Scalar keys can stay native, including null. Only composite keys need
  // serialization. Insertion order defines stable summary row positions.
  const groups = new Map<Value, Summary>();
  if (group && !group.by.length) groups.set("[]", new Summary());
  // On a drill-down, discard the lookup as soon as the requested key is
  // known. Only that group's one-based contributor positions matter.
  const keys = new Set<Value>();
  let target: Value | undefined =
    membersOf === 1 && !group?.by.length ? "[]" : undefined;
  for await (const block of blocks) {
    const n = block.columns[0]?.length;
    if (
      block.first !== seen + 1 ||
      block.columns.length !== scan.length ||
      !n ||
      block.columns.some((c) => c.length !== n)
    )
      throw Error(
        "The indexed CSV has an incomplete block. Refresh the source.",
      );
    const count = Math.min(n, source.rows - seen);
    records: for (let i = 0; i < count; i++) {
      const sourceRow = ++seen;
      const values: Value[] = [];
      for (let j = 0; j < columns.length; j++)
        values.push(cell(block.columns[j][i]));
      // Evaluate each sequence in source order, before either view's
      // filters. A brush changes membership without changing the values
      // that made a record eligible for that brush.
      const lookupRows = rows.append(values);
      if (linked && !linked.accepts(block, i, sourceRow)) continue;
      for (const filter of filters)
        if (!matches(values, filter)) continue records;
      matched++;
      fitting?.add(values, sourceRow);
      if (metrics) for (const metric of metrics) metric.add(values);
      if (!group) {
        emit(values, 1, sourceRow, lookupRows);
        continue;
      }
      const key =
        group.by.length === 1
          ? values[group.by[0]]
          : group.by.length
            ? JSON.stringify(group.by.map((c) => values[c]))
            : "[]";
      if (membersOf !== undefined) {
        if (target === undefined) {
          keys.add(key);
          if (keys.size === membersOf) {
            target = key;
            keys.clear();
          }
        }
        if (target === key) emit(values, 1, sourceRow, lookupRows);
        continue;
      }
      let acc = groups.get(key);
      if (!acc) groups.set(key, (acc = new Summary()));
      acc.add(group.op, values[group.column]);
    }
  }
  if (seen !== source.rows)
    throw Error("The indexed CSV is incomplete. Refresh the source.");
  linked?.finish();
  rows.finish();
  if (membersOf !== undefined && target === undefined)
    throw Error("Choose an existing summary row to inspect its contributors.");
  let result = { headers, units };
  if (group && membersOf === undefined) {
    result = summaryColumns(result, group);
    for (const [key, summary] of groups) {
      if (!sample && total >= offset + limit) {
        total = groups.size;
        break;
      }
      const values: Value[] =
        group.by.length === 1 ? [key] : JSON.parse(key as string);
      values.push(summary.result(group.op));
      emit(values, summary.memberCount);
    }
  }
  return {
    ...result,
    matched,
    total,
    items,
    marks: sample?.finish() ?? [],
    ...(fitting && { fit: await fitting.finish(matched, checkpoint) }),
    ...(metrics && { metrics: metrics.map((metric) => metric.finish(units)) }),
  };
}
