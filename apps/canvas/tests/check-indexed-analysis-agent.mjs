import assert from "node:assert/strict";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { RegionSession } from "../src/regions/document.ts";
import { evaluateIndexedAnalysis } from "../src/regions/indexedAnalysisEngine.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";

const s = new RegionSession();
const source = {
  name: "lab.csv",
  headers: [
    "trial",
    "power [W]",
    "run",
    "note",
    ...Array.from({ length: 100 }, (_, i) => "sample" + i),
  ],
  bytes: 3_000_000,
  rows: 4,
  key: crypto.randomUUID(),
  digest: "e".repeat(64),
};
const dataset = s.importIndexedCsv(source, { x: 25, y: 45 });
const original = s.state;
const rows = [
  ["1", "3", "A", "one"],
  ["2", "4", "B", "α".repeat(500_000) + "tail"],
  ["3", "6", "A", "three"],
  ["4", "8", "B", "four"],
];
const analysis = {
  columns: [2, 1, 0],
  derive: [{ name: "twice", formula: "c1 * 2" }],
  filters: [
    { column: 3, op: ">=", value: 8 },
    { column: 0, op: "!=", value: "C" },
  ],
  group: { by: [0], column: 3, op: "mean" },
  visual: {
    layers: [
      { mark: "bar", x: 0, y: 1 },
      { mark: "point", x: 0, y: 1 },
    ],
  },
};
let scans = 0,
  delay,
  lastSignal;
const reads = {
  readIndexedRows() {
    throw Error("Analysis must stream through the query worker.");
  },
  plotIndexedCsv() {
    throw Error("Use the analysis sampler.");
  },
  async queryIndexedCsv(snapshot, spec, request, signal) {
    scans++;
    assert.deepEqual(snapshot, source);
    lastSignal = signal;
    await delay;
    async function* chunks() {
      for (const first of [1, 3])
        yield {
          first,
          columns: spec.columns.map((i) =>
            rows.slice(first - 1, first + 1).map((r) => r[i] ?? String(i)),
          ),
        };
    }
    return evaluateIndexedAnalysis(chunks(), snapshot, spec, request);
  },
};
const assistant = createCanvasAssistant(s, undefined, reads);
const m = createMcpCanvas(
  s,
  { read: () => ({ editing: false }) },
  { inspect: () => ({}) },
  { scope: "edit", indexedReads: reads },
);
const call = (name, args = {}) => m.call(crypto.randomUUID(), name, args);
const query = (extra = {}, page = {}) =>
  call("inspect_canvas", {
    indexedCsv: { dataset, analysis, ...extra },
    ...page,
  }).then((r) => r.indexedCsv);
const edit = { operation: "setIndexedAnalysis", dataset, analysis };
const batch = (...edits) => ({ expectedDocumentId: s.document.id, edits });
const change = (...edits) =>
  call("edit_canvas", {
    operationId: crypto.randomUUID(),
    expectedSessionId: m.state().sessionId,
    batch: batch(...edits),
  });
try {
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema;
  assert.deepEqual(
    schema,
    canvasTools(() => {}).find((t) => t.name === "inspect_canvas").parameters,
  );
  const capabilities = await call("capabilities");
  assert.match(capabilities.canvas.indexedAnalysis, /setIndexedAnalysis/);
  const command = capabilities.editSchema.properties.edits.items.oneOf.find(
    (e) => e.properties.operation.const === "setIndexedAnalysis",
  );
  assert.deepEqual([...command.required].sort(), [
    "analysis",
    "dataset",
    "operation",
  ]);
  assert.deepEqual(
    schema.properties.indexedCsv.properties.analysis.anyOf[1],
    command.properties.analysis.anyOf[1],
  );
  assert.equal(schema.properties.indexedCsv.properties.membersOf.minimum, 1);
  await assert.rejects(query({ analysis: true }));
  for (const invalid of [
    { analysis: false },
    { analysis: null },
    { analysis: { ...analysis, columns: [7, 7] } },
    {
      analysis: { ...analysis, derive: [{ name: "bad", formula: "c19 * 2" }] },
    },
    {
      analysis: {
        ...analysis,
        visual: { layers: [{ mark: "point", x: 0, y: 2 }] },
      },
    },
    { membersOf: 0 },
    { membersOf: 1, buckets: 3 },
    { membersOf: 1, analysis: { columns: [0] } },
    { buckets: 101 },
    { buckets: 1, analysis: { columns: [0] } },
    { columns: [2] },
    { view: { x: 1, y: 0, start: 1, end: 2 } },
    { valueOffset: 4 },
    { key: source.key },
  ])
    await assert.rejects(query(invalid));
  assert.equal(scans, 0);
  const page = await query({}, { limit: 1 });
  assert.equal(page.matched, 3);
  assert.equal(page.total, 2);
  assert.deepEqual(page.items[0].values, ["B", 12]);
  assert.equal(page.items[0].memberCount, 2);
  assert.equal(page.items[0].sourceRow, undefined);
  assert.equal(page.pagination.nextOffset, 1);
  assert.equal(page.pagination.hasMore, true);
  assert.equal(JSON.stringify(page).includes(source.key), false);
  const tail = await query({ columns: [1] }, { limit: 1, offset: 1 });
  assert.deepEqual(tail.items[0].values, [12]);
  assert.equal(tail.pagination.hasMore, false);
  const member = await query(
    { membersOf: 1, columns: [2, 3] },
    { limit: 1, offset: 1 },
  );
  assert.deepEqual(member.items[0].values, [4, 16]);
  assert.equal(member.items[0].sourceRow, 4);
  assert.equal(member.total, 2);
  await assert.rejects(query({ membersOf: 3 }));
  const marks = await query({ buckets: 1 }, { limit: 1, offset: 1 });
  assert.equal(marks.marks[0].row, 2);
  assert.equal(marks.pagination.total, 2);
  assert.equal(marks.items, undefined);
  const wide = await query({
    analysis: { columns: source.headers.map((_, i) => i) },
  });
  assert.equal(wide.columnsOmitted, 4);
  assert.equal(wide.pagination.nextOffset, 1);
  const wideRow = await query(
    { analysis: { columns: [3, 102] }, columns: [0] },
    { offset: 1, limit: 1 },
  );
  assert.equal(wideRow.items[0].truncated[0].length, 500004);
  const cell = await query(
    { analysis: { columns: [3] }, columns: [0], valueOffset: 500000 },
    { offset: 1, limit: 1 },
  );
  assert.deepEqual(cell.items[0].values, ["tail"]);
  assert.equal(s.state, original);
  assistant.begin("read", "read-only");
  const preview = await assistant.tool("read", "inspect_canvas", {
    indexedCsv: { dataset, analysis },
  });
  assert.deepEqual(preview.indexedCsv.items[1].values, ["A", 12]);
  assert.throws(
    () =>
      assistant.tool("read", "prepare_edit", {
        batch: batch(edit),
        explanation: "Change aggregation",
      }),
    /Read-only/,
  );
  assistant.end("read");
  assistant.begin("review", "reviewed-edits");
  const proposal = await assistant.tool("review", "prepare_edit", {
    batch: batch(edit),
    explanation: "Compare runs",
  });
  assert.equal(proposal.status, "pending");
  const reviewed = assistantReviewChanges(proposal).find(
    (r) => r.id === dataset,
  );
  assert.equal(reviewed.before, "No analysis");
  assert.match(reviewed.after, /bar \+ point.*mean/);
  assert.ok(!JSON.stringify(proposal).includes(source.key));
  assert.equal(s.state, original);
  assistant.apply(proposal.id);
  assert.deepEqual(
    (await call("inspect_canvas")).indexedDatasets[0].analysis,
    analysis,
  );
  assert.deepEqual(
    (await query({ analysis: true })).items,
    preview.indexedCsv.items,
  );
  assistant.end("review");
  await change({ ...edit, analysis: null });
  await assert.rejects(query({ analysis: true }));
  s.undo();
  assert.deepEqual(s.state.regions.at(-1).indexedAnalysis, analysis);
  s.undo();
  assert.deepEqual(s.state, original);
  for (const invalid of [
    { ...edit, analysis: { ...analysis, columns: [-1] } },
    { ...edit, dataset: "other" },
    { ...edit, path: "forbidden" },
  ]) {
    await assert.rejects(change(edit, invalid));
    assert.deepEqual(s.state, original);
  }
  for (const event of ["cancel", "stale"]) {
    let release;
    delay = new Promise((resolve) => {
      release = resolve;
    });
    const pending = m.call(event, "inspect_canvas", {
      indexedCsv: { dataset, analysis },
    });
    if (event === "cancel") {
      m.cancel(event);
      assert.equal(lastSignal.aborted, true);
    } else s.setIndexedAnalysis(dataset, analysis);
    release();
    await assert.rejects(pending);
    if (event === "stale") s.undo();
  }
} finally {
  m.close();
  assistant.close();
  s.dispose();
}
console.log(
  "Indexed analysis agent schema, full-source reads, sampled marks, member paging, review, Undo and cancellation pass.",
);
