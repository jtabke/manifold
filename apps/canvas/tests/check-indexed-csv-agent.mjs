import assert from "node:assert/strict";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { RegionSession } from "../src/regions/document.ts";
import { sampleCsv } from "../src/regions/indexedCsvEngine.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";

const source = {
  name: "sensor.csv",
  rows: 1_000_000,
  headers: ["time", "reading", "description"],
  bytes: 30_000_000,
  key: crypto.randomUUID(),
  digest: "a".repeat(64),
};
const s = new RegionSession();
const dataset = s.importIndexedCsv(source, { x: 20, y: 20 });
const initial = s.state;
let waitForRead;
let countReads = 0;
const reads = {
  async readIndexedRows(snapshot, start, count, columns) {
    assert.deepEqual(snapshot, source);
    countReads++;
    await waitForRead;
    return Array.from({ length: count }, (_, i) => {
      const row = start + i;
      const all = [
        String(row),
        row === 999999 ? "-42" : String(row * 2),
        row === 2 ? "µ".repeat(2_000_000) + "end" : 'sample, "index" ' + row,
      ];
      return columns.map((c) => all[c]);
    });
  },
  async plotIndexedCsv(snapshot, view, buckets) {
    assert.deepEqual(snapshot, source);
    const rows = await reads.readIndexedRows(
      snapshot,
      view.start,
      view.end - view.start + 1,
      [view.x, view.y],
    );
    async function* scan() {
      yield {
        first: view.start,
        columns: [rows.map((r) => r[0]), rows.map((r) => r[1])],
      };
    }
    return sampleCsv(scan(), view, buckets);
  },
};
const a = createCanvasAssistant(s, undefined, reads);
let editing = false;
const m = createMcpCanvas(
  s,
  { read: () => ({ editing }) },
  { inspect: () => ({}) },
  { scope: "edit", indexedReads: reads },
);
const request = (name, args = {}) => m.call(crypto.randomUUID(), name, args);
const batch = (...edits) => ({ expectedDocumentId: s.document.id, edits });
const mutate = (...edits) => ({
  operationId: crypto.randomUUID(),
  expectedSessionId: m.state().sessionId,
  batch: batch(...edits),
});
const inspect = (args) => request("inspect_canvas", args);
const view = { x: 0, y: 1, start: 999990, end: 1_000_000 };
const plot = { operation: "setIndexedCsvView", dataset, view };
const extract = {
  operation: "extractIndexedCsv",
  dataset,
  start: 999999,
  count: 2,
  columns: [2, 1],
  at: { x: 500, y: 20 },
  as: "slice",
};
const makeEdit = (...edits) => ({
  explanation: "Inspect the dip",
  batch: batch(...edits),
});
try {
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema;
  assert.deepEqual(
    schema,
    canvasTools(() => {}).find((t) => t.name === "inspect_canvas").parameters,
  );
  assert.equal(schema.properties.indexedCsv.additionalProperties, false);
  assert.deepEqual(schema.properties.indexedCsv.required, ["dataset"]);
  const cap = await request("capabilities");
  assert.match(cap.canvas.indexedCsv, /extractIndexedCsv/);
  for (const edit of [plot, extract]) {
    const def = cap.editSchema.properties.edits.items.oneOf.find(
      (e) => e.properties.operation.const === edit.operation,
    );
    assert.ok(def.required.includes("dataset"));
    assert.equal(def.additionalProperties, false);
  }
  const found = await inspect({});
  assert.deepEqual(found.indexedDatasets, [
    {
      id: dataset,
      name: source.name,
      headers: source.headers,
      headersTruncated: false,
      rowCount: source.rows,
      columnCount: source.headers.length,
      bytes: source.bytes,
      digest: source.digest,
      view: null,
    },
  ]);
  assert.ok(!JSON.stringify(found).includes(source.key));
  assert.equal(countReads, 0);
  const page = (
    await inspect({
      indexedCsv: { dataset, columns: [1, 0] },
      offset: 999998,
      limit: 1,
    })
  ).indexedCsv;
  assert.deepEqual(page.items, [{ row: 999999, values: ["-42", "999999"] }]);
  assert.deepEqual(page.headers, ["reading", "time"]);
  assert.equal(page.pagination.hasMore, true);
  const sampled = (
    await inspect({
      indexedCsv: { dataset, view, buckets: 1 },
      offset: 1,
      limit: 1,
    })
  ).indexedCsv;
  assert.equal(sampled.points[0].row, 999999);
  assert.equal(sampled.points[0].y, -42);
  assert.equal(sampled.pagination.hasMore, true);
  for (const indexedCsv of [
    { dataset: "unknown" },
    { dataset, key: source.key },
    { dataset, columns: [1, 1] },
    { dataset, columns: [3] },
    { dataset, buckets: 1 },
    { dataset, columns: [1], view },
    { dataset, view, buckets: 0 },
    { dataset, view: { ...view, start: 0 } },
  ])
    await assert.rejects(inspect({ indexedCsv }));
  await assert.rejects(
    inspect({ indexedCsv: { dataset }, offset: source.rows }),
  );
  assert.equal(countReads, 2);
  const first = (
    await inspect({ indexedCsv: { dataset, columns: [2] }, limit: 2 })
  ).indexedCsv;
  assert.equal(first.pagination.nextOffset, 1);
  const large = (
    await inspect({
      indexedCsv: { dataset, columns: [2] },
      offset: 1,
      limit: 1,
    })
  ).indexedCsv;
  assert.equal(large.columnsOmitted, 2);
  const [partial] = large.items[0].truncated;
  assert.equal(partial.column, 2);
  assert.equal(partial.length, 2_000_003);
  assert.equal(partial.nextValueOffset, large.items[0].values[0].length);
  assert.ok(JSON.stringify(large).length < 150_000);
  const tail = (
    await inspect({
      indexedCsv: { dataset, columns: [2], valueOffset: 2_000_000 },
      offset: 1,
      limit: 1,
    })
  ).indexedCsv;
  assert.deepEqual(tail.items[0].values, ["end"]);
  await assert.rejects(inspect({ indexedCsv: { dataset, valueOffset: 1 } }));

  a.begin("read", "read-only");
  const last = await a.tool("read", "inspect_canvas", {
    indexedCsv: { dataset },
    offset: 999999,
  });
  assert.equal(last.indexedCsv.items[0].row, source.rows);
  assert.equal(last.indexedCsv.pagination.hasMore, false);
  assert.throws(
    () => a.tool("read", "prepare_edit", makeEdit(extract)),
    /Read-only/,
  );
  a.end("read");
  a.begin("review", "reviewed-edits");
  const proposal = await a.tool(
    "review",
    "prepare_edit",
    makeEdit(plot, extract),
  );
  assert.equal(proposal.status, "pending");
  assert.ok(!JSON.stringify(proposal).includes(source.key));
  assert.equal(
    assistantReviewChanges(proposal).find((r) => r.id === dataset).after,
    "reading vs time · Rows 999990–1000000",
  );
  assert.equal(s.state, initial);
  a.apply(proposal.id);
  assert.deepEqual((await inspect({})).indexedDatasets[0].view, view);
  const [slice] = (await inspect({})).datasets;
  assert.deepEqual(slice.origin, {
    name: source.name,
    digest: source.digest,
    start: 999999,
    columns: [2, 1],
  });
  assert.equal(slice.rowCount, 2);
  assert.deepEqual(slice.headers, ["description", "reading"]);
  s.undo();
  assert.deepEqual(s.state, initial);
  a.end("review");

  const args = mutate(extract, {
    operation: "defineMeasurement",
    dataset: "$slice",
    column: "reading",
    row: 1,
    unit: "W",
    name: "minimum",
    at: { x: 600, y: 320 },
  });
  const result = await request("edit_canvas", args);
  assert.equal(
    s.state.regions.at(-1).source.dataset,
    result.result.aliases.slice,
  );
  assert.equal(s.state.regions.at(-1).source.raw, "-42");
  const calls = countReads;
  assert.deepEqual(await request("edit_canvas", args), result);
  assert.equal(countReads, calls);
  s.undo();
  for (const invalid of [
    { ...extract, columns: [3] },
    { ...extract, start: 0 },
    { ...extract, columns: [1, 1] },
    { ...extract, csv: "a,b\n1,2" },
    { ...plot, view: { ...view, y: 5 } },
  ]) {
    await assert.rejects(request("edit_canvas", mutate(plot, invalid)));
    assert.deepEqual(s.state, initial);
  }

  // Losing authority, a human draft, or a concurrent edit prevents publication after a read.
  for (const event of ["cancel", "draft", "stale"]) {
    let release;
    waitForRead = new Promise((resolve) => {
      release = resolve;
    });
    const pending = m.call(event, "edit_canvas", mutate(extract));
    if (event === "cancel") m.cancel(event);
    if (event === "draft") editing = true;
    if (event === "stale") s.setIndexedCsvView(dataset, view);
    release();
    await assert.rejects(pending);
    editing = false;
    if (event === "stale") s.undo();
    assert.deepEqual(s.state, initial);
  }
  a.begin("direct", "direct-edits");
  const pending = a.tool("direct", "prepare_edit", makeEdit(extract));
  a.end("direct");
  await assert.rejects(pending);
  assert.deepEqual(s.state, initial);
} finally {
  m.close();
  a.close();
  s.dispose();
}
console.log(
  "Indexed CSV agent discovery, ranged inspection, extraction, measurement aliases, review, Undo, replay and concurrent read guards pass.",
);
