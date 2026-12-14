import type { AnalysisJob, AnalysisResult } from "./indexedAnalysis.ts";
import { analysisPages } from "./indexedAnalysisPages.ts";
import { createTaskScheduler } from "@manifold/foundation";
import type { IndexedCsv, IndexedCsvView } from "./indexedCsv.ts";
import type { CsvData } from "./dataSources.ts";
import type { CsvJob, IndexedPlot } from "./indexedCsvEngine.ts";
import { scanCsv, deleteCsvBlocks } from "./indexedCsvDatabase.ts";

// Admit one streaming step at a time so the scheduler deadline applies to
// stalled work. A progressing import or plot can run for as long as needed.
const scheduler = createTaskScheduler({
  concurrency: 2,
  maxQueued: 256,
  deadlineMs: 300_000,
});
async function schedule<T>(
  job: CsvJob | AnalysisJob,
  signal?: AbortSignal,
  progress?: (bytes: number) => void,
): Promise<T> {
  signal?.throwIfAborted();
  let worker: Worker | undefined;
  type Step = { value: T } | { bytes?: number };
  const advance = (controller: AbortSignal) =>
    new Promise<Step>((resolve, reject) => {
      const request = worker ? null : job;
      worker ??=
        job.kind === "analysis"
          ? new Worker(
              new URL("./indexedAnalysis.worker.ts", import.meta.url),
              { type: "module" },
            )
          : new Worker(new URL("./indexedCsv.worker.ts", import.meta.url), {
              type: "module",
            });
      const abort = () => reject(controller.reason);
      controller.addEventListener("abort", abort, { once: true });
      worker.onerror = worker.onmessageerror = () =>
        reject("The CSV worker could not return a result.");
      worker.onmessage = ({ data }) => {
        controller.removeEventListener("abort", abort);
        if ("error" in data) reject(data.error);
        else resolve(data);
      };
      worker.postMessage(request);
    });
  let complete = false;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const task = scheduler.submit(advance);
      signal?.addEventListener("abort", task.cancel, { once: true });
      const outcome = await task.completion;
      signal?.removeEventListener("abort", task.cancel);
      signal?.throwIfAborted();
      if (outcome.status !== "success") throw Error(outcome.reason);
      const step = outcome.value;
      if ("value" in step) {
        complete = true;
        return step.value;
      }
      if (step.bytes !== undefined) progress?.(step.bytes);
    }
  } finally {
    worker?.terminate();
    if (!complete && worker && job.kind === "import")
      await deleteCsvBlocks(job.key).catch(() => {
        /* Preserve the original storage or parse error. */
      });
  }
}

export function autoImportCsv(
  file: File,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  return schedule<IndexedCsv | CsvData>(
    { kind: "import", file, key: crypto.randomUUID(), auto: true },
    signal,
    progress,
  );
}
export function importIndexedCsv(
  file: File,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  return schedule<IndexedCsv>(
    { kind: "import", file, key: crypto.randomUUID(), auto: false },
    signal,
    progress,
  );
}
export function removeIndexedCsv(source: IndexedCsv) {
  return deleteCsvBlocks(source.key);
}
export async function readIndexedRows(
  source: IndexedCsv,
  start: number,
  count: number,
  columns: number[] = source.headers.map((_, i) => i),
  remainingCharacters = Infinity,
) {
  if (!Number.isSafeInteger(count) || count < 1)
    throw Error("Choose a positive number of CSV rows.");
  const end = Math.min(start + count - 1, source.rows);
  const rows: string[][] = [];
  for await (const block of scanCsv(source, start, end, columns)) {
    const stop = Math.min(end + 1, block.first + block.columns[0].length);
    for (let i = Math.max(start, block.first); i < stop; i++) {
      const row = block.columns.map((column) => column[i - block.first]);
      for (const cell of row) remainingCharacters -= cell.length + 1;
      if (remainingCharacters < 0)
        throw Error(
          "These values alone exceed the workspace recovery budget. Choose a smaller range.",
        );
      rows.push(row);
    }
  }
  return rows;
}
export function plotIndexedCsv(
  source: IndexedCsv,
  view: IndexedCsvView,
  buckets: number,
  signal?: AbortSignal,
) {
  return schedule<IndexedPlot>({ kind: "plot", source, view, buckets }, signal);
}

/** Keep the worksheet math runtime out of the import and basic scatter worker. */
export const queryIndexedCsv = analysisPages((job, signal) =>
  schedule<AnalysisResult>(job, signal),
);
