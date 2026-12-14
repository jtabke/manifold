import type { AnalysisJob } from "./indexedAnalysis.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "./indexedAnalysisEngine.ts";
import {
  pause,
  scheduledBlocks,
  serveCsvJob,
} from "./indexedCsvWorkerRuntime.ts";

serveCsvJob<AnalysisJob>(async ({ source, analysis, request }) => {
  const blocks = scheduledBlocks(
    source,
    1,
    source.rows,
    scanColumns(analysis, request),
  );
  let last = performance.now();
  return evaluateIndexedAnalysis(
    blocks,
    source,
    analysis,
    request,
    (lookup, columns) => scheduledBlocks(lookup, 1, lookup.rows, columns),
    async () => {
      if (performance.now() - last < 5000) return;
      await pause();
      last = performance.now();
    },
  );
});
