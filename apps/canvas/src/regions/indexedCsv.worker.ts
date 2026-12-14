import { type CsvJob, indexCsv, sampleCsv } from "./indexedCsvEngine.ts";
import { csvWriter, scanCsv } from "./indexedCsvDatabase.ts";

// Wait for a new scheduler slot before consuming more of the stream.
function pause(bytes?: number) {
  return new Promise<void>((resolve) => {
    self.onmessage = () => resolve();
    self.postMessage({ bytes });
  });
}
async function run(job: CsvJob) {
  if (job.kind === "plot") {
    const { source, view, buckets } = job;
    async function* chunks() {
      let last = performance.now();
      for await (const block of scanCsv(source, view.start, view.end, [
        view.x,
        view.y,
      ])) {
        yield block;
        if (performance.now() - last > 30_000) {
          await pause();
          last = performance.now();
        }
      }
    }
    return sampleCsv(chunks(), view, buckets);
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

self.onmessage = async ({ data }: MessageEvent<CsvJob>) => {
  try {
    self.postMessage({ value: await run(data) });
  } catch (error) {
    const message =
      error instanceof DOMException && error.name === "QuotaExceededError"
        ? "There is not enough browser storage for this CSV."
        : error instanceof Error
          ? error.message
          : String(error);
    self.postMessage({ error: message });
  }
};
