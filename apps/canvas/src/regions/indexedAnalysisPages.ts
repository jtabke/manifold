import { freeze } from "@manifold/foundation";
import { CSV_WORK_SLOTS } from "./csvCapacity.ts";
import type { IndexedCsv } from "./indexedCsv.ts";
import {
  planIndexedAnalysis,
  validateAnalysisRequest,
  type AnalysisJob,
  type AnalysisResult,
  type AnalysisRequest,
  type IndexedAnalysis,
} from "./indexedAnalysis.ts";

type Window = {
  source: IndexedCsv;
  query: string;
  offset: number;
  result: AnalysisResult;
};

// Styling edits can reuse a sample. Mark eligibility, ordering, logarithmic
// axes and data channels can change which observations are retained.
function scanKey(analysis: IndexedAnalysis, request: AnalysisRequest) {
  const { columns, derive, filters, group, visual } = analysis;
  const { membersOf, buckets } = request;
  return JSON.stringify([
    columns,
    analysis.join,
    analysis.model,
    request.inputs,
    request.linkedInputs,
    derive,
    filters,
    group,
    membersOf,
    buckets,
    request.linked,
    request.metrics,
    request.fit,
    buckets &&
      visual && [
        visual.xLog,
        visual.yLog,
        visual.layers.map(({ mark, x, y, x2, y2, text, colorBy, sizeBy }) => [
          mark,
          x,
          y,
          x2,
          y2,
          text,
          colorBy,
          sizeBy,
        ]),
      ],
  ]);
}

// Avoid retaining windows of large text fields after a card closes.
function cacheable(result: AnalysisResult) {
  let slots = CSV_WORK_SLOTS;
  for (const rows of [result.items, result.marks])
    for (const { values } of rows) {
      slots -= 4 + values.length;
      for (const v of values)
        if (typeof v === "string") slots -= Math.ceil(v.length / 4);
      if (slots < 0) return false;
    }
  return true;
}

/** Use a small read-ahead window for neighboring pages. Only a frozen source
 * object can reuse a result. Refresh publishes a different source identity. */
export function analysisPages(
  scan: (job: AnalysisJob, signal?: AbortSignal) => Promise<AnalysisResult>,
) {
  const recent: Window[] = [];
  return async (
    source: IndexedCsv,
    analysis: IndexedAnalysis,
    request: AnalysisRequest,
    signal?: AbortSignal,
  ): Promise<AnalysisResult> => {
    signal?.throwIfAborted();
    const plan = planIndexedAnalysis(source, analysis, request.inputs);
    validateAnalysisRequest(analysis, request, source);
    const { offset, limit } = request;
    const query = scanKey(analysis, request);
    const hit = recent.find(
      (w) =>
        w.source === source &&
        w.query === query &&
        offset >= w.offset &&
        Math.min(offset + limit, w.result.total) <=
          w.offset + w.result.items.length,
    );
    if (hit) {
      const index = offset - hit.offset;
      return {
        ...hit.result,
        items: hit.result.items.slice(index, index + limit),
      };
    }

    // Prefetch at most a few table pages, reducing that for wide or wordy rows.
    const bytesPerRow = Math.max(
      source.bytes / source.rows,
      plan.headers.length * 8,
    );
    const size = Math.max(
      limit,
      Math.min(128, Math.floor(65536 / bytesPerRow)),
    );
    const result = await scan(
      {
        kind: "analysis",
        source,
        analysis: structuredClone(analysis),
        request: { ...structuredClone(request), limit: size },
      },
      signal,
    );
    signal?.throwIfAborted();
    if (
      Object.isFrozen(source) &&
      Object.isFrozen(source.headers) &&
      cacheable(result)
    ) {
      recent.unshift({ source, query, offset, result: freeze(result) });
      if (recent.length > 3) recent.pop();
    }
    return { ...result, items: result.items.slice(0, limit) };
  };
}
