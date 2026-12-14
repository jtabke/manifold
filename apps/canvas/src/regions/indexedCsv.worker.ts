import { type CsvJob, indexCsv, sampleCsv } from "./indexedCsvEngine.ts";
import {
  pause,
  scheduledBlocks,
  serveCsvJob,
} from "./indexedCsvWorkerRuntime.ts";
import { csvWriter } from "./indexedCsvDatabase.ts";

async function run(job: CsvJob) {
  if (job.kind === "plot") {
    const { source, view, buckets } = job;
    return sampleCsv(
      scheduledBlocks(source, view.start, view.end, [view.x, view.y]),
      view,
      buckets,
    );
  }
  let writer: Awaited<ReturnType<typeof csvWriter>> | undefined;
  try {
    const result = await indexCsv(
      job.file,
      job.key,
      async (block) => {
        writer ??= await csvWriter(job.key);
        await writer.append(block);
      },
      pause,
      job.auto,
    );
    if ("key" in result) await writer!.publish(result);
    return result;
  } finally {
    writer?.close();
  }
}

serveCsvJob(run);
