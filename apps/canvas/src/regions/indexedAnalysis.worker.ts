import type { AnalysisJob } from "./indexedAnalysis.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "./indexedAnalysisEngine.ts";
import { scheduledBlocks, serveCsvJob } from "./indexedCsvWorkerRuntime.ts";

serveCsvJob<AnalysisJob>(async ({ source, analysis, request }) => {
  const blocks = scheduledBlocks(
    source,
    1,
    source.rows,
    scanColumns(analysis, request),
  );
  return evaluateIndexedAnalysis(
    blocks,
    source,
    analysis,
    request,
    (lookup, columns) => scheduledBlocks(lookup, 1, lookup.rows, columns),
  );
});
