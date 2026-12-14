import assert from "node:assert/strict";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { RegionSession } from "../src/regions/document.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "../src/regions/indexedAnalysisEngine.ts";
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
          columns: scanColumns(spec, request).map((i) =>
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
  for (const name of ["bindIndexedQuantity", "setIndexedMetric"]) {
    assert.ok(capabilities.canvas.indexedBindings.includes(name));
    const shape = capabilities.editSchema.properties.edits.items.oneOf.find(
      (e) => e.properties.operation.const === name,
    );
    assert.equal(shape.additionalProperties, false);
    assert.deepEqual(
      shape.properties.metric,
      schema.properties.indexedCsv.properties.metrics.items,
    );
    assert.ok(shape.required.includes("metric"));
    assert.ok(
      shape.required.includes(
        name === "bindIndexedQuantity" ? "dataset" : "region",
      ),
    );
  }
  for (const name of [
    "addLinkedAnalysis",
    "setIndexedSelection",
    "unlinkIndexedAnalysis",
  ]) {
    assert.ok(capabilities.canvas.indexedLinks.includes(name));
    const shape = capabilities.editSchema.properties.edits.items.oneOf.find(
      (e) => e.properties.operation.const === name,
    );
    assert.equal(shape.additionalProperties, false);
    assert.ok(shape.required.includes("dataset"));
    if (name === "setIndexedSelection") {
      assert.ok(shape.required.includes("selection"));
      assert.equal(shape.properties.selection.anyOf[1].oneOf.length, 3);
    }
    if (name === "addLinkedAnalysis")
      assert.deepEqual(
        shape.properties.analysis,
        command.properties.analysis.anyOf[1],
      );
  }
  await assert.rejects(query({ analysis: true }));
  for (const invalid of [
    { metrics: [] },
    { metrics: null },
    { metrics: [{ op: "sum", column: 4 }] },
    { metrics: [{ op: "mean", column: 1, x: 2 }] },
    { metrics: [{ op: "integral", column: 1 }] },
    { metrics: [{ op: "interpolate", column: 1, x: 2, at: "3" }] },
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
  assert.match(capabilities.canvas.indexedAnalysis, /rollingMean/);
  const sequence = await query({
    analysis: {
      columns: [0, 1],
      derive: [
        { name: "moving", formula: "rollingMean(c1, 2)" },
        { name: "change", formula: "derivative(c2, c0)" },
        { name: "twice", formula: "c3 * 2" },
      ],
    },
    metrics: [{ op: "max", column: 4 }],
  });
  assert.deepEqual(
    sequence.items.map((r) => r.values[4]),
    [null, null, 3, 4],
  );
  assert.equal(sequence.metrics[0].value, 4);
  await assert.rejects(
    query({
      analysis: {
        columns: [0, 1],
        derive: [{ name: "bad", formula: "rollingMean(c1, 0)" }],
      },
    }),
  );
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
  const link = { operation: "addLinkedAnalysis", dataset };
  const detail = { ...link, as: "detail" };
  const select = (dataset, selection) => ({
    operation: "setIndexedSelection",
    dataset,
    selection,
  });
  const unlink = (dataset) => ({ operation: "unlinkIndexedAnalysis", dataset });
  const saved = s.state;
  await assert.rejects(change(select(dataset, { keys: ["A"] })));
  await assert.rejects(change(unlink(dataset)));
  for (const invalid of [
    { ...link, analysis: null },
    { ...link, analysis: { columns: [0, 0] } },
    { ...link, at: { x: 1, y: "25" } },
    { ...link, indexedLink: crypto.randomUUID() },
    select(dataset, { keys: [] }),
    select(dataset, { keys: [false] }),
    select(dataset, { row: 1 }),
    select("$detail", { row: 5 }),
    select("$detail", { row: 1, keys: [] }),
    select("$detail", { x: 0, y: 1, xRange: [1, 2], yRange: [3, 4] }),
    select("$detail", { keys: ["A"] }),
    select("unknown", null),
    unlink("unknown"),
  ]) {
    await assert.rejects(change(detail, invalid));
    assert.deepEqual(s.state, saved);
  }
  assistant.begin("links", "reviewed-edits");
  const group = { keys: ["B"] };
  const pendingLink = await assistant.tool("links", "prepare_edit", {
    batch: batch(detail, select(dataset, group)),
    explanation: "Show matching records in a linked table",
  });
  assert.equal(pendingLink.status, "pending");
  const linkRows = assistantReviewChanges(pendingLink);
  assert.match(
    linkRows.find((row) => row.id === dataset).after,
    /Group \["B"\]/,
  );
  assert.ok(
    linkRows.some(
      (row) =>
        !row.before &&
        /Filtered by linked selection.*Results table/.test(row.after),
    ),
  );
  assert.ok(!JSON.stringify(pendingLink).includes(source.key));
  assert.deepEqual(s.state, saved);
  assistant.apply(pendingLink.id);
  const [driver, table] = (await call("inspect_canvas")).indexedDatasets;
  const ids = [dataset, table.id];
  assert.deepEqual(driver.links, { ids, driver: dataset, selection: group });
  assert.deepEqual(table.links, { ids, driver: dataset });
  const { columns, derive, filters } = analysis;
  assert.deepEqual(table.analysis, { columns, derive, filters });
  const selected = await assistant.tool("links", "inspect_canvas", {
    indexedCsv: { dataset: table.id, analysis: true },
  });
  assert.equal(selected.indexedCsv.filteredBy, dataset);
  assert.deepEqual(
    selected.indexedCsv.items.map((i) => i.sourceRow),
    [2, 4],
  );
  assert.equal((await query({ analysis: true })).filteredBy, undefined);
  assert.equal((await query({ analysis: true })).total, 2);
  // On the driver, a metric preview follows the selection while the ordinary
  // chart stays in context. Here B has power [4,8] at trials [2,4].
  const fit = await query({
    analysis: true,
    metrics: [
      { op: "slope", x: 2, column: 1 },
      { op: "interpolate", x: 2, column: 1, at: 3 },
      { op: "max", column: 3 },
    ],
  });
  assert.equal(fit.filteredBy, dataset);
  assert.equal(fit.matched, 2);
  assert.deepEqual(
    fit.metrics.map((m) => m.value),
    [2, 6, 16],
  );
  assert.deepEqual(
    fit.metrics.map((m) => m.count),
    [2, 2, 2],
  );
  assert.equal(fit.metrics[1].unit, "W");
  const projected = await query({
    dataset: table.id,
    analysis: { columns: [0] },
  });
  assert.deepEqual(
    projected.items.map((i) => i.values),
    [[2], [4]],
  );
  await assert.rejects(query({ dataset: table.id, linked: null }));
  assistant.end("links");
  const brush = { x: 0, y: 1, xRange: [3, 4], yRange: [5, 9] };
  const scatter = {
    columns: [0, 1],
    visual: { layers: [{ mark: "point", x: 0, y: 1 }] },
  };
  const added = await change(
    { ...detail, analysis: scatter, as: "chart", at: { x: 800, y: 45 } },
    select("$chart", brush),
  );
  const chart = added.result.aliases.chart;
  const linked = (await call("inspect_canvas")).indexedDatasets;
  assert.deepEqual(linked.find((d) => d.id === chart).links, {
    ids: [...ids, chart],
    driver: chart,
    selection: brush,
  });
  const summary = await query({ analysis: true });
  assert.equal(summary.filteredBy, chart);
  assert.deepEqual(
    summary.items.map((i) => i.values),
    [
      ["A", 12],
      ["B", 16],
    ],
  );
  assert.deepEqual(
    (await query({ analysis: true, membersOf: 1 })).items.map(
      (i) => i.sourceRow,
    ),
    [3],
  );
  assert.deepEqual(
    (await query({ analysis: true, buckets: 1 })).marks.map((i) => i.values),
    [
      ["A", 12],
      ["B", 16],
    ],
  );
  await assert.rejects(change(select(chart, { ...brush, xRange: [4, 3] })));
  await assert.rejects(change(select(chart, { ...brush, y: 0 })));
  await change(select(table.id, { row: 4 }));
  assert.deepEqual(
    (await query({ analysis: true })).items.map((i) => i.values),
    [["B", 16]],
  );
  await change(select(dataset, null));
  assert.equal((await query({ analysis: true })).matched, 3);
  await change(unlink(chart));
  const detached = (await call("inspect_canvas")).indexedDatasets;
  assert.equal(detached.find((d) => d.id === chart).links, undefined);
  assert.deepEqual(detached[0].links, { ids });
  s.undo(); // Reattach.
  s.undo(); // Restore the table's selection.
  assert.equal((await query({ analysis: true })).filteredBy, table.id);
  s.undo(); // Restore the brush.
  s.undo(); // Remove the chart and brush together.
  assert.deepEqual(
    (await call("inspect_canvas")).indexedDatasets[0].links,
    driver.links,
  );
  s.undo();
  assert.deepEqual(s.state, saved);
  // Live quantities remain ordinary equation inputs after each asynchronous
  // scan. The stored worksheet region records intent, never a cached answer.
  const unwatch = s.watchIndexedBindings(reads.queryIndexedCsv);
  const bind = {
    operation: "bindIndexedQuantity",
    dataset,
    name: "peakPower",
    metric: { op: "max", column: 3 },
    as: "peak",
  };
  const revise = (region, metric) => ({
    operation: "setIndexedMetric",
    region,
    metric,
  });
  for (const bad of [
    { ...bind, name: "bad name" },
    { ...bind, metric: { op: "min", column: -1 } },
    { ...bind, metric: { op: "slope", column: 1 } },
    { ...bind, result: { value: 2 } },
    { ...bind, dataset: "missing" },
    revise(dataset, { op: "count", column: 0 }),
  ]) {
    await assert.rejects(change(bad));
    assert.deepEqual(s.state, saved);
  }
  await assert.rejects(change(bind, { ...bind, as: "duplicate" }));
  await assert.rejects(
    change(bind, revise("$peak", { op: "bogus", column: 0 })),
  );
  assert.deepEqual(s.state, saved);
  assistant.begin("binding", "reviewed-edits");
  const proposalBinding = await assistant.tool("binding", "prepare_edit", {
    batch: batch(bind),
    explanation: "Use peak power as a worksheet quantity",
  });
  assert.equal(proposalBinding.status, "pending");
  const bindingChange = assistantReviewChanges(proposalBinding).find(
    (row) => row.kind === "Live CSV quantity",
  );
  assert.equal(bindingChange.label, "peakPower");
  assert.match(bindingChange.after, /max\(c3\).*lab.csv/);
  assert.equal(bindingChange.before, null);
  assert.ok(!JSON.stringify(proposalBinding).includes(source.key));
  assert.deepEqual(s.state, saved);
  assistant.apply(proposalBinding.id);
  assistant.end("binding");
  const bound = async () =>
    (await call("inspect_canvas")).indexedDatasets[0].bindings?.[0];
  const settled = async () => {
    for (let i = 0; i < 100; i++) {
      const view = await bound();
      if (view?.status !== "pending") return view;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw Error("The live worksheet binding did not settle.");
  };
  const initialBinding = await settled();
  const peak = initialBinding.id;
  assert.equal(peak, bindingChange.id);
  assert.equal(initialBinding.status, "ready");
  assert.deepEqual(initialBinding.metric, bind.metric);
  assert.equal(initialBinding.result.value, 16);
  const beforeNote = scans;
  assistant.begin("note", "reviewed-edits");
  const note = await assistant.tool("note", "prepare_edit", {
    batch: batch({ operation: "createNote", text: "Bench reading" }),
    explanation: "Keep the measurement visible",
  });
  assert.ok(!note.diff.regions.some((r) => r.id === peak));
  assert.ok(!note.validation.issues.some((issue) => issue.target === peak));
  assert.equal(scans, beforeNote);
  assistant.end("note");
  const equation = await call("inspect_equation", { id: peak });
  assert.equal(equation.region.quantity.value, 16);
  assert.equal(equation.region.editable, false);
  await assert.rejects(
    change({
      operation: "updateEquation",
      region: peak,
      text: "peakPower = 0",
    }),
  );
  const dependent = await change({
    operation: "createEquation",
    text: "halfPeak = peakPower / 2",
    as: "half",
  });
  const half = dependent.result.aliases.half;
  const answer = async () =>
    (await call("inspect_equation", { id: half })).region.quantity?.value;
  assert.equal(await answer(), 8);
  const dependencies = await call("inspect_dependencies", { id: half });
  assert.ok(dependencies.nodes.some((node) => node.id === dataset));
  await assert.rejects(change({ operation: "deleteObjects", ids: [peak] }));
  await assert.rejects(change({ operation: "deleteObjects", ids: [dataset] }));
  let finishScan;
  delay = new Promise((resolve) => {
    finishScan = resolve;
  });
  await change(select(dataset, { keys: ["A"] }));
  const pendingReading = await bound();
  assert.equal(pendingReading.status, "pending");
  assert.equal(pendingReading.result, undefined);
  assert.equal(await answer(), undefined);
  finishScan();
  delay = undefined;
  assert.equal((await settled()).result.value, 12);
  assert.equal(await answer(), 6);
  await change(revise(peak, { op: "slope", column: 1, x: 2 }));
  assert.equal((await settled()).status, "error");
  assert.equal(await answer(), undefined);
  await change(select(dataset, null));
  assert.equal((await settled()).result.value, 2);
  assert.equal(await answer(), 1);
  await change({ operation: "deleteObjects", ids: [half, peak] });
  assert.equal(await bound(), undefined);
  s.undo();
  assert.equal((await settled()).id, peak);
  assert.equal(await answer(), 1);
  for (let i = 0; i < 5; i++) s.undo();
  unwatch();
  assert.deepEqual(s.state, saved);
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
  "Indexed analysis agent schema, full-source reads, sampled marks, member paging, linked views, live quantities, review, Undo and cancellation pass.",
);
