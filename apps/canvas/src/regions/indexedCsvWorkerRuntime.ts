import { scanCsv } from "./indexedCsvDatabase.ts";
import type { IndexedCsv } from "./indexedCsv.ts";

// Wait for a new scheduler slot before consuming more of the stream.
export function pause(bytes?: number) {
  return new Promise<void>((resolve) => {
    self.onmessage = () => resolve();
    self.postMessage({ bytes });
  });
}

export async function* scheduledBlocks(
  source: IndexedCsv,
  start: number,
  end: number,
  columns: number[],
) {
  let last = performance.now();
  for await (const block of scanCsv(source, start, end, columns)) {
    yield block;
    if (performance.now() - last > 30_000) {
      await pause();
      last = performance.now();
    }
  }
}

export function serveCsvJob<T>(run: (job: T) => Promise<unknown>) {
  self.onmessage = async ({ data }: MessageEvent<T>) => {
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
}
