import assert from "node:assert/strict";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "../src/regions/indexedAnalysisEngine.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";

const s = new RegionSession();
const write = (text) => {
  const id = s.create();
  assert.ok(s.write(id, text).ok);
  return id;
};
const input = write("supply = 1 V");
const current = write("current = 1 A");
const base = write("baseline = 0.5 W");
const output = write("power = supply * current + baseline");
const extra = write("unrelated = 2 W");
const rows = [
  [0, 1.2],
  [1, 2.6],
  [2, 5.2],
  [3, 7],
  [4, 9],
  [5, 31],
];
const source = {
  name: "meter.csv",
  headers: ["supply [V]", "observed [W]", "raw"],
  key: crypto.randomUUID(),
  digest: "7".repeat(64),
  bytes: 135,
  rows: rows.length,
};
const dataset = s.importIndexedCsv(source, { x: 200, y: 30 });
const model = { column: 0, input, output };
const analysis = {
  columns: [0, 1, 2],
  model,
  visual: { layers: [{ mark: "point", x: 0, y: 1 }] },
};
const request = { observed: 1, parameters: [current, base] };
const range = { x: 0, y: 1, xRange: [0, 4], yRange: [0, 10] };
let deferred,
  lastSignal,
  scans = 0;
const reads = {
  async queryIndexedCsv(snapshot, spec, options, signal) {
    scans++;
    lastSignal = signal;
    await deferred;
    async function* read() {
      yield {
        first: 1,
        columns: scanColumns(spec, options).map((c) =>
          rows.map((row) => String(row[c === 2 ? 1 : c])),
        ),
      };
    }
    return evaluateIndexedAnalysis(read(), snapshot, spec, options);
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
const inspect = async (fit, options = {}, page = {}) =>
  (
    await call("inspect_canvas", {
      indexedCsv: { dataset, fit, ...options },
      ...page,
    })
  ).indexedCsv;
const batch = (...edits) => ({ expectedDocumentId: s.document.id, edits });
const change = (...edits) =>
  call("edit_canvas", {
    operationId: crypto.randomUUID(),
    expectedSessionId: m.state().sessionId,
    batch: batch(...edits),
  });
const apply = (previewId) => ({
  operation: "applyIndexedFit",
  dataset,
  previewId,
});
const selection = (choice) => ({
  operation: "setIndexedSelection",
  dataset,
  selection: choice,
});
const value = (name) => project(s.state).solved.values.get(name)?.value;
const near = (actual, expected) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-6,
    `${actual} differs from ${expected}`,
  );
try {
  const schema = mcpTools.find(
    (tool) => tool.name === "inspect_canvas",
  ).inputSchema;
  assert.deepEqual(
    schema,
    canvasTools(() => {}).find((tool) => tool.name === "inspect_canvas")
      .parameters,
  );
  const fitSchema = schema.properties.indexedCsv.properties.fit.anyOf[1];
  assert.equal(fitSchema.additionalProperties, false);
  assert.deepEqual([...fitSchema.required].sort(), ["observed", "parameters"]);
  const caps = await call("capabilities");
  assert.match(caps.canvas.indexedFit, /applyIndexedFit/);
  assert.match(caps.canvas.indexedLinks, /standalone/);
  const op = caps.editSchema.properties.edits.items.oneOf.find(
    (item) => item.properties.operation.const === "applyIndexedFit",
  );
  assert.equal(op.additionalProperties, false);
  assert.deepEqual([...op.required].sort(), [
    "dataset",
    "operation",
    "previewId",
  ]);
  await assert.rejects(inspect(true));
  s.setIndexedAnalysis(dataset, { columns: [0, 1] });
  await assert.rejects(inspect(request));
  s.setIndexedAnalysis(dataset, analysis);
  const discovery = await inspect(true, {}, { offset: 1, limit: 1 });
  assert.deepEqual(discovery.fit.model, model);
  assert.deepEqual(discovery.fit.columns, [
    { column: 1, label: "observed [W]" },
  ]);
  assert.equal(discovery.pagination.nextOffset, 2);
  assert.deepEqual(
    new Set(discovery.fit.parameters.map((p) => p.id)),
    new Set([current, base]),
  );
  assert.equal(scans, 0);
  for (const invalid of [
    null,
    false,
    {},
    { ...request, observed: 123 },
    { ...request, observed: -1 },
    { ...request, unit: "V" },
    { ...request, parameters: [] },
    { ...request, parameters: [input] },
    { ...request, parameters: [output] },
    { ...request, parameters: [extra] },
    { ...request, parameters: [base, base] },
    { ...request, parameters: ["absent"] },
    { ...request, values: [17, 42] },
  ])
    await assert.rejects(inspect(invalid));
  for (const bad of [
    { analysis: true },
    { columns: [0] },
    { metrics: [] },
    { view: {} },
    { buckets: 5 },
    { key: source.key },
    { membersOf: 1 },
  ])
    await assert.rejects(inspect(request, bad));
  await change(selection(range));
  const before = s.document;
  // First five rows have orthogonal errors [0.2,-0.4,0.2,0,0], so
  // least squares must recover slope 2 A, intercept 1 W and SSE 0.24.
  const preview = await inspect(request, {}, { offset: 1, limit: 2 });
  const fit = preview.fit;
  assert.equal(preview.filteredBy, dataset);
  assert.equal(fit.count, 5);
  assert.equal(fit.skipped, 0);
  assert.equal(fit.xUnit, "V");
  assert.equal(fit.yUnit, "W");
  near(fit.rmse, Math.sqrt(0.24 / 5));
  near(fit.r2, 1 - 0.24 / 40.24);
  assert.equal(typeof fit.previewId, "string");
  assert.equal(preview.pagination.total, 5);
  assert.equal(preview.pagination.nextOffset, 3);
  assert.deepEqual(
    fit.points.map((p) => p.row),
    [2, 3],
  );
  const grid = await inspect(
    request,
    { curve: true },
    { offset: 20, limit: 1 },
  );
  assert.equal(grid.pagination.total, 161);
  assert.equal(grid.fit.points, undefined);
  assert.equal(grid.fit.previewId, fit.previewId);
  const [interpolated] = grid.fit.curve;
  near(interpolated.x, 0.5);
  near(interpolated.predicted, 2);
  assert.ok(interpolated.lower < 2 && interpolated.upper > 2);
  await assert.rejects(inspect(true, { curve: true }));
  await assert.rejects(inspect(request, { curve: "true" }));
  near(fit.points[0].predicted, 3);
  near(fit.points[0].residual, -0.4);
  assert.ok(fit.points[0].lower < 3 && fit.points[0].upper > 3);
  for (const [id, initial, fitted] of [
    [current, 1, 2],
    [base, 0.5, 1],
  ]) {
    const parameter = fit.parameters.find((p) => p.id === id);
    near(parameter.initial, initial);
    near(parameter.value, fitted);
    assert.ok(parameter.standardError > 0);
    assert.ok(parameter.lower < fitted && parameter.upper > fitted);
  }
  assert.ok(!JSON.stringify(preview).includes(source.key));
  assert.equal(Object.hasOwn(fit, "key"), false);
  assert.equal(s.document, before);
  const fromRaw = await inspect({ ...request, observed: 2, unit: "W" });
  near(fromRaw.fit.rmse, fit.rmse);
  assistant.begin("read", "read-only");
  const read = await assistant.tool("read", "inspect_canvas", {
    indexedCsv: { dataset, fit: request },
  });
  near(read.indexedCsv.fit.rmse, fit.rmse);
  const proposalArgs = {
    explanation: "Fit current and baseline using five measurements",
    batch: batch(apply(read.indexedCsv.fit.previewId)),
  };
  assert.throws(
    () => assistant.tool("read", "prepare_edit", proposalArgs),
    /Read-only/,
  );
  assistant.end("read");
  assistant.begin("review", "reviewed-edits");
  const proposal = await assistant.tool("review", "prepare_edit", proposalArgs);
  assert.equal(proposal.status, "pending");
  assert.equal(proposal.canSaveScenario, true);
  const changes = assistantReviewChanges(proposal);
  for (const id of [current, base]) {
    const row = changes.find((r) => r.id === id);
    assert.equal(row.kind, "input");
    assert.notEqual(row.before, row.after);
  }
  assert.equal(value("current"), 1);
  assert.equal(value("baseline"), 0.5);
  assert.equal(s.document, before);
  assistant.apply(proposal.id);
  assistant.end("review");
  near(value("current"), 2);
  near(value("baseline"), 1);
  near(value("power"), 3);
  s.undo();
  near(value("current"), 1);
  near(value("baseline"), 0.5);
  const fresh = (await inspect(request)).fit.previewId;
  const edit = apply(fresh);
  const doc = s.document;
  for (const invalid of [
    { ...edit, values: [0, 0] },
    { ...edit, result: fit },
    { ...edit, dataset: input },
    apply("fabricated"),
    apply(12),
    { operation: "applyIndexedFit", dataset },
  ])
    await assert.rejects(change(invalid));
  await assert.rejects(change(selection(null), edit));
  assert.equal(s.document, doc);
  assistant.begin("stale", "reviewed-edits");
  const stale = await assistant.tool("stale", "prepare_edit", {
    ...proposalArgs,
    batch: batch(edit),
  });
  await change(selection(null));
  assert.throws(() => assistant.apply(stale.id), /stale/);
  assistant.end("stale");
  await assert.rejects(change(edit));
  near(value("current"), 1);
  const all = await inspect(request);
  assert.equal(all.fit.count, 6);
  assert.ok(all.fit.rmse > 1);
  await change(selection(range));
  const latest = await inspect(request);
  await change(apply(latest.fit.previewId));
  near(value("current"), 2);
  near(value("baseline"), 1);
  s.undo();
  near(value("current"), 1);
  near(value("baseline"), 0.5);
  for (const event of ["cancel", "stale"]) {
    let release;
    deferred = new Promise((resolve) => {
      release = resolve;
    });
    const pending = m.call(event, "inspect_canvas", {
      indexedCsv: { dataset, fit: request },
    });
    if (event === "cancel") {
      m.cancel(event);
      assert.equal(lastSignal.aborted, true);
    } else s.setIndexedSelection(dataset, null);
    release();
    await assert.rejects(pending);
    deferred = undefined;
  }
} finally {
  assistant.close();
  m.close();
  s.dispose();
}
console.log(
  "Worksheet fit discovery, selection, confidence intervals, residuals, review, guarded apply, validation, cancellation and Undo pass through chat and MCP.",
);
