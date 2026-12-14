import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readCsv } from "../src/regions/dataSources.ts";
import { indexCsv, sampleCsv } from "../src/regions/indexedCsvEngine.ts";
import {
  importIndexedCsv,
  readIndexedRows,
  plotIndexedCsv,
} from "../src/regions/indexedCsvStore.ts";

const key = crypto.randomUUID();
const mib = 1024 * 1024;
const filename = "source.csv";
async function ingest(text, auto = false) {
  const file = new File([text], filename);
  const blocks = [],
    progress = [];
  const source = await indexCsv(
    file,
    key,
    async (block) => blocks.push(block),
    (bytes) => progress.push(bytes),
    auto,
  );
  assert.equal(progress.at(-1), file.size);
  for (let i = 1; i < progress.length; i++)
    assert.ok(progress[i] > progress[i - 1]);
  return { source, blocks };
}
const table = ({ source, blocks }) => ({
  headers: source.headers,
  rows: blocks
    .flatMap(({ columns }) =>
      columns[0].map((_, i) => columns.map((c) => c[i])),
    )
    .slice(0, source.rows),
});
const ordinary =
  '\uFEFFtime,label,x\r\n1,"abc""def,ghi",2\r\n,,\r3,"x\ny",4\n,,\n\n';
assert.deepEqual(
  table(await ingest(ordinary)),
  readCsv({ name: filename, csv: ordinary }),
);
assert.deepEqual(await ingest(ordinary, true), {
  source: { name: filename, csv: ordinary.slice(1) },
  blocks: [],
});
for (const bad of [
  "a,a\n1,2",
  "a,b\n1",
  "a,b\n1,2\n\n3,4",
  "a\n  ",
  'a\n"xx',
  'a\n"xx"y',
  'a\nx"y',
  "a,b\n1,2,3",
]) {
  await assert.rejects(ingest(bad));
}
await assert.rejects(
  ingest(new Uint8Array([97, 10, 255])),
  /encoding|encoded/i,
);

// Split a multibyte code point, an escaped quote and a CRLF on exact block boundaries.
for (const middle of ["µ", '""', "\r\n"]) {
  const prefix = 'a,b\n"';
  const text =
    prefix + "t".repeat(mib - prefix.length - 1) + middle + 'xyz",2\n';
  const expected = readCsv({ name: filename, csv: text });
  const indexed = await ingest(text);
  assert.deepEqual(table(indexed), expected);
  const bytes = Buffer.from(text);
  let digest = Buffer.alloc(32);
  for (let i = 0; i < bytes.length; i += mib)
    digest = createHash("sha256")
      .update(digest)
      .update(bytes.subarray(i, i + mib))
      .digest();
  assert.equal(indexed.source.digest, digest.toString("hex"));
}
// A low row count still benefits from independent storage for lengthy text.
const wide = await ingest("notes\n" + "x".repeat(8 * mib), true);
assert.equal(wide.source.rows, 1);
assert.equal(wide.blocks[0].columns[0][0].length, 8 * mib);
const count = 41653;
const full = "a,b\n" + "1,2\n".repeat(count);
assert.equal((await ingest(full, true)).source.csv, full);
const promoted = await ingest(full + "4,5", true);
assert.equal(promoted.source.rows, count + 1);
assert.equal(table(promoted).rows.length, count + 1);
assert.deepEqual(table(promoted).rows.at(-1), ["4", "5"]);

// One million rows cross many column blocks. Only retain block bounds here.
let next = 1;
const huge = new File(["x,y\n", "1234,5\n".repeat(1_000_000)], filename);
const indexed = await indexCsv(
  huge,
  key,
  async ({ first, columns }) => {
    assert.equal(first, next);
    assert.ok(columns[0].length <= 8192);
    assert.equal(columns[1].length, columns[0].length);
    next += columns[0].length;
  },
  () => {},
  true,
);
assert.equal(indexed.rows, 1_000_000);
assert.equal(next, 1_000_001);

// A viewport can bisect a block, and a bucket can span block boundaries.
const view = { start: 2, end: 9, x: 0, y: 1 };
async function* series() {
  yield {
    first: 1,
    columns: [
      ["999", "5", "1", "3", "4"],
      ["999", "10", "5", "20", ""],
    ],
  };
  yield {
    first: 6,
    columns: [
      ["4", "7", "2", "3", "999"],
      ["0", "12", "bad", "4", "999"],
    ],
  };
}
const sampled = await sampleCsv(series(), view, 1);
assert.equal(sampled.skipped, 2);
assert.deepEqual(
  sampled.points.map((p) => p.row),
  [2, 3, 4, 6, 7, 9],
);
assert.equal(sampled.points[3].y, 0);
await assert.rejects(sampleCsv(series(), view, 0), /positive/);
await assert.rejects(readIndexedRows(indexed, 1, 0), /positive/);
await assert.rejects(readIndexedRows(indexed, 0, 1), /range/);
await assert.rejects(readIndexedRows(indexed, 1, 1, [2]), /columns/);
await assert.rejects(readIndexedRows(indexed, 1, 1), /Relink/);
const signal = AbortSignal.abort();
await assert.rejects(
  importIndexedCsv(huge, signal, () => {}),
  { name: "AbortError" },
);
await assert.rejects(plotIndexedCsv(indexed, view, 10, signal), {
  name: "AbortError",
});
console.log(
  "Indexed CSV stream parsing, storage routing, digest, million-row column chunks, chart extrema, range errors and cancellation pass.",
);
