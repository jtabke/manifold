/** Pure streaming CSV operations, independent of workers and browser persistence. */
import { fitsCsvTable } from "./csvCapacity.ts";
import type { CsvData } from "./dataSources.ts";
import { numericCell } from "./csvNumber.ts";
import type { IndexedCsv, IndexedCsvView } from "./indexedCsv.ts";

export type CsvBlock = { first: number; columns: string[][] };
type Point = { row: number; x: number; y: number };
export type IndexedPlot = { points: Point[]; skipped: number };
export type CsvJob =
  | { kind: "import"; key: string; file: File; auto: boolean }
  | { kind: "plot"; source: IndexedCsv; view: IndexedCsvView; buckets: number };

// The v1 file fingerprint chains SHA-256(previous || block), starting with
// 32 zero bytes. Fixed 1 MiB blocks make it independent of File.stream splits.
const BLOCK_BYTES = 1024 * 1024;
async function* blocks(file: File) {
  const reader = file.stream().getReader();
  const buffer = new Uint8Array(32 + BLOCK_BYTES);
  let offset = 32;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (let from = 0; from < value.length; ) {
        const n = Math.min(buffer.length - offset, value.length - from);
        buffer.set(value.subarray(from, from + n), offset);
        from += n;
        offset += n;
        if (offset === buffer.length) {
          yield buffer;
          offset = 32;
        }
      }
    }
    if (offset > 32) yield buffer.subarray(0, offset);
  } finally {
    await reader.cancel();
  }
}

// Retain a partial field and a partial record across decoder boundaries.
// An escaped pair of quotes can itself straddle two chunks.
class RecordReader {
  private quoted = false;
  private closed = false;
  private cr = false;
  private field = "";
  private row: string[] = [];

  *push(chunk: string): Generator<string[]> {
    if (!chunk) return;
    if (this.cr && chunk.startsWith("\n")) chunk = chunk.slice(1);
    this.cr = chunk.endsWith("\r");
    const text = chunk.replace(/\r\n?/g, "\n");
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (this.quoted) {
          this.quoted = false;
          this.closed = true;
        } else if (this.closed || (i === start && !this.field)) {
          this.quoted = true;
          this.closed = false;
        } else throw Error("Quote a whole CSV cell.");
      } else if (!this.quoted) {
        if (c === "," || c === "\n") {
          const raw = this.field + text.slice(start, i);
          this.row.push(
            this.closed ? raw.slice(1, -1).replaceAll('""', '"') : raw,
          );
          start = i + 1;
          this.field = "";
          this.closed = false;
          if (c === "\n") {
            yield this.row;
            this.row = [];
          }
        } else if (this.closed)
          throw Error("Unexpected text after a quoted CSV cell.");
      }
    }
    this.field += text.slice(start);
  }

  *finish() {
    if (this.quoted) throw Error("A CSV quote is not closed.");
    if (this.field || this.row.length) yield* this.push("\n");
  }
}

const shapeError = () =>
  Error(
    "Use distinct headers and one or more rows with matching column counts.",
  );

export async function indexCsv(
  file: File,
  key: string,
  write: (block: CsvBlock) => Promise<void>,
  progress: (bytes: number) => void | Promise<void>,
  auto = false,
): Promise<IndexedCsv | CsvData> {
  if (!file.name.trim() || file.name.length > 160)
    throw Error("Use a CSV file name of 160 characters or fewer.");
  const reader = new RecordReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let digest = new Uint8Array(32);
  let bytes = 0,
    rows = 0,
    seen = 0,
    first = 1,
    characters = 0;
  let headers: string[] | undefined;
  let columns: string[][] = [];
  let unmatchedBlank = false;
  // This threshold only chooses storage. Keep ordinary tables portable and
  // avoid opening IndexedDB for them, including in a storage-disabled tab.
  let inline = auto && file.size <= 8 * BLOCK_BYTES;
  let csv = "";
  const pending: CsvBlock[] = [];
  async function stage(block: CsvBlock) {
    if (inline) {
      if (fitsCsvTable(seen, block.columns.length)) {
        pending.push(block);
        return;
      }
      csv = "";
      inline = false;
      for (const prior of pending) await write(prior);
      pending.length = 0;
    }
    await write(block);
  }
  function* decode(text: string): Generator<CsvBlock> {
    if (inline) csv += text;
    yield* records(reader.push(text));
  }
  function* records(batch: Iterable<string[]>) {
    for (const row of batch) {
      if (!headers) {
        if (
          row.some((h) => !h.trim() || h.length > 100) ||
          new Set(row).size !== row.length
        )
          throw shapeError();
        headers = row;
        columns = headers.map(() => []);
        continue;
      }
      // As with readCsv, only blank *trailing* records may have a different width.
      const blank = row.every((value) => !value.trim());
      if (row.length !== headers.length || unmatchedBlank) {
        if (!blank) throw shapeError();
        unmatchedBlank = true;
        continue;
      }
      seen++;
      if (!blank) rows = seen;
      for (let i = 0; i < row.length; i++) {
        columns[i].push(row[i]);
        characters += row[i].length;
      }
      // Limit working memory for long text, broad tables and tall numeric data.
      if (
        characters >= BLOCK_BYTES ||
        columns[0].length >= 8192 ||
        columns[0].length * columns.length >= 65536
      ) {
        yield { first, columns };
        first = seen + 1;
        columns = headers.map(() => []);
        characters = 0;
      }
    }
  }
  for await (const block of blocks(file)) {
    block.set(digest);
    digest = new Uint8Array(await crypto.subtle.digest("SHA-256", block));
    const data = block.subarray(32);
    for (const batch of decode(decoder.decode(data, { stream: true })))
      await stage(batch);
    bytes += data.length;
    await progress(bytes);
  }
  for (const batch of decode(decoder.decode())) await stage(batch);
  for (const batch of records(reader.finish())) await stage(batch);
  if (!headers || !rows) throw shapeError();
  if (bytes !== file.size)
    throw Error("The CSV changed while it was being read.");
  if (inline && fitsCsvTable(rows, headers.length))
    return { name: file.name, csv };
  if (first <= rows) await stage({ first, columns });
  return {
    key,
    bytes,
    name: file.name,
    headers,
    rows,
    digest: Array.from(digest, (v) => v.toString(16).padStart(2, "0")).join(""),
  };
}

// Buckets are contiguous source-row spans. Retain original axis extrema and
// endpoints, never averages. Only one bucket and the output need to be kept.
export async function sampleCsv(
  blocks: AsyncIterable<CsvBlock>,
  { start, end }: IndexedCsvView,
  buckets: number,
): Promise<IndexedPlot> {
  if (!Number.isSafeInteger(buckets) || buckets < 1)
    throw Error("Choose a positive number of plot buckets.");
  const width = (end - start + 1) / Math.min(end - start + 1, buckets);
  const points: Point[] = [];
  let active = -1,
    skipped = 0;
  let first: Point,
    last: Point,
    minX: Point,
    maxX: Point,
    minY: Point,
    maxY: Point;
  function flush() {
    if (active < 0) return;
    const retained = new Set([first, last, minX, maxX, minY, maxY]);
    points.push(...[...retained].sort((a, b) => a.row - b.row));
  }
  for await (const {
    first: base,
    columns: [xs, ys],
  } of blocks) {
    for (
      let row = Math.max(start, base);
      row <= end && row < base + xs.length;
      row++
    ) {
      const x = xs[row - base],
        y = ys[row - base];
      if (!numericCell(x) || !numericCell(y)) {
        skipped++;
        continue;
      }
      const point = { row, x: Number(x), y: Number(y) };
      const bucket = Math.floor((row - start) / width);
      if (bucket !== active) {
        flush();
        active = bucket;
        first = minX = maxX = minY = maxY = point;
      } else {
        if (point.x < minX!.x) minX = point;
        if (point.x > maxX!.x) maxX = point;
        if (point.y < minY!.y) minY = point;
        if (point.y > maxY!.y) maxY = point;
      }
      last = point;
    }
  }
  flush();
  return { points, skipped };
}
