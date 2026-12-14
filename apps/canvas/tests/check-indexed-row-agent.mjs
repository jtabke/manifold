import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { analysisPages } from "../src/regions/indexedAnalysisPages.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "../src/regions/indexedAnalysisEngine.ts";

const s = new RegionSession();
const data = new Map();
function snapshot(name, headers, rows) {
  const key = crypto.randomUUID();
  data.set(key, rows);
  return {
    key,
    name,
    headers,
    rows: rows.length,
    bytes: 100,
    digest: String(data.size).repeat(64),
  };
}
const a = snapshot(
  "runs.csv",
  ["time [s]", "observed [W]"],
  [
    [0, 7],
    [1, 10],
    [2, 13],
    [3, 18],
  ],
);
const b = snapshot(
  "supply.csv",
  ["time [ms]", "supply [V]"],
  [
    [0, 2],
    [2000, 4],
  ],
);
const dataset = s.importIndexedCsv(a, { x: 0, y: 0 });
const lookup = s.importIndexedCsv(b, { x: 600, y: 0 });
async function* read(source, columns) {
  yield {
    first: 1,
    columns: columns.map((c) => data.get(source.key).map((r) => String(r[c]))),
  };
}
let scans = 0;
const queryIndexedCsv = analysisPages(({ source, analysis, request }) => {
  scans++;
  return evaluateIndexedAnalysis(
    read(source, scanColumns(analysis, request)),
    source,
    analysis,
    request,
    read,
  );
});
const reads = { queryIndexedCsv };
const stop = s.watchIndexedBindings(queryIndexedCsv);
const assistant = createCanvasAssistant(s, undefined, reads);
const m = createMcpCanvas(
  s,
  { read: () => ({ editing: false }) },
  { inspect: () => ({}) },
  { scope: "edit", indexedReads: reads },
);
const call = (name, args = {}) => m.call(crypto.randomUUID(), name, args);
const batch = (...edits) => ({ expectedDocumentId: s.document.id, edits });
const change = (...edits) =>
  call("edit_canvas", {
    operationId: crypto.randomUUID(),
    expectedSessionId: m.state().sessionId,
    batch: batch(...edits),
  });
const inspect = async (analysis, more = {}) =>
  (await call("inspect_canvas", { indexedCsv: { dataset, analysis, ...more } }))
    .indexedCsv;
const save = (analysis) => ({
  operation: "setIndexedAnalysis",
  dataset,
  analysis,
});
const row = (id) => s.state.regions.find((r) => r.id === id);
const tick = () => new Promise((resolve) => setImmediate(resolve));
const value = () => project(s.state).solved.values.get("avgError")?.value;
try {
  const caps = await call("capabilities");
  assert.match(caps.canvas.indexedAnalysis, /lookupRows/);
  const spec = caps.editSchema.properties.edits.items.oneOf.find(
    (e) => e.properties.operation.const === "setIndexedAnalysis",
  ).properties.analysis.anyOf[1].properties;
  assert.ok(spec.join.required.includes("columns"));
  assert.deepEqual(spec.join.properties.method.enum, ["exact", "linear"]);
  assert.ok(spec.model.required.includes("output"));
  const join = {
    source: lookup,
    left: 0,
    right: 0,
    method: "linear",
    columns: [1],
  };
  const model = { column: 2, input: "$supply", output: "$power" };
  const analysis = {
    columns: [0, 1],
    join,
    model,
    derive: [{ name: "Residual", formula: "c1 - c3" }],
  };
  const equation = (as, text) => ({ operation: "createEquation", as, text });
  const response = await change(
    equation("supply", "supply = 2 V"),
    equation("current", "current = 3 A"),
    equation("power", "power = supply * current"),
    save(analysis),
  );
  const { supply, current, power } = response.result.aliases;
  const saved = {
    ...analysis,
    model: { ...model, input: supply, output: power },
  };
  assert.deepEqual(row(dataset).indexedAnalysis, saved);
  const result = await inspect(true);
  assert.equal(result.lookupDataset, lookup);
  assert.equal(result.lookupDigest, b.digest);
  assert.ok(result.modelDependencies.includes(current));
  assert.deepEqual(result.items[1].lookupRows, [1, 2]);
  assert.deepEqual(result.items[1].values, [1, 10, 3, 9, 1]);
  assert.deepEqual(result.items[3].values, [3, 18, null, null, null]);
  assert.equal(JSON.stringify(result).includes(b.key), false);
  const deps = await call("inspect_dependencies", { id: dataset, depth: 3 });
  for (const id of [lookup, supply, current, power])
    assert.ok(deps.nodes.some((n) => n.id === id));
  const before = s.document;
  for (const patch of [
    { join: { ...join, source: b.key } },
    { join: { ...join, right: 1 } },
    { join: { ...join, columns: [1, 1] } },
    { join: { ...join, method: "nearest" } },
    { join: { ...join, columns: [42] } },
    { model: { ...saved.model, input: current } },
    { model: { ...saved.model, output: lookup } },
    { model: { ...saved.model, unit: "V" } },
    { inputs: { lookup: b } },
    { model: { ...saved.model, definitions: [] } },
  ]) {
    const invalid = { ...saved, ...patch };
    await assert.rejects(inspect(invalid));
    await assert.rejects(change(save(invalid)));
    assert.equal(s.document, before);
  }
  for (const id of [lookup, power, supply])
    assert.throws(() => s.deleteRegions([id]), /depend/);
  const exact = { ...saved, join: { ...join, method: "exact" } };
  assistant.begin("review", "reviewed-edits");
  const preview = await assistant.tool("review", "inspect_canvas", {
    indexedCsv: { dataset, analysis: exact },
  });
  assert.deepEqual(preview.indexedCsv.items[1].values, [
    1,
    10,
    null,
    null,
    null,
  ]);
  const proposal = await assistant.tool("review", "prepare_edit", {
    batch: batch(save(exact)),
    explanation: "Keep only measured supply readings",
  });
  const review = assistantReviewChanges(proposal).find((c) => c.id === dataset);
  assert.match(review.after, /exact join.*Predict/);
  assert.equal(s.document, before);
  assistant.apply(proposal.id);
  assistant.end("review");
  assert.deepEqual(row(dataset).indexedAnalysis, exact);
  s.undo();
  assert.deepEqual(row(dataset).indexedAnalysis, saved);
  const bound = s.bindIndexedQuantity(dataset, "avgError", {
    op: "mean",
    column: 4,
  });
  await tick();
  assert.equal(value(), 1);
  const n = scans;
  const alt = s.branch();
  assert.ok(s.write(current, "current = 2 A").ok);
  assert.equal(value(), undefined);
  await tick();
  assert.equal(value(), 4);
  assert.ok(scans > n);
  s.switchContext("original");
  await tick();
  assert.equal(value(), 1);
  s.switchContext(alt);
  await tick();
  assert.equal(value(), 4);
  s.switchContext("original");
  assert.ok(s.write(power, "power = supply * missing").ok);
  await tick();
  assert.equal(value(), undefined);
  await assert.rejects(inspect(true));
  s.undo();
  await tick();
  assert.equal(value(), 1);
  s.switchContext("original");
  const peer = s.addLinkedAnalysis(dataset);
  assert.deepEqual(row(peer).indexedAnalysis, saved);
  s.setIndexedSelection(peer, { row: 2 });
  const changed = snapshot(
    "supply.csv",
    ["supply [V]", "time [ms]"],
    [
      [3, 0],
      [5, 2000],
    ],
  );
  const incompatible = snapshot("supply.csv", ["supply [V]"], [[2]]);
  const revision = s.document;
  assert.throws(
    () => s.refreshIndexedCsv(lookup, b.key, incompatible),
    /missing/,
  );
  assert.equal(s.document, revision);
  s.refreshIndexedCsv(lookup, b.key, changed);
  for (const id of [dataset, peer]) {
    assert.deepEqual(row(id).indexedAnalysis.join, {
      ...join,
      right: 1,
      columns: [0],
    });
    assert.equal(row(id).indexedSelection, undefined);
  }
  await tick();
  assert.equal(value(), -2);
  assert.deepEqual((await inspect(true)).items[1].values, [1, 10, 4, 12, -2]);
  s.undo();
  assert.equal(row(peer).indexedSelection.row, 2);
  await tick();
  assert.equal(value(), 1);
  const copy = s.duplicateRegions([dataset, lookup], {});
  assert.equal(row(copy[0]).indexedAnalysis.join.source, copy[1]);
  const restored = await decodeWorkspace(archive(s.native()));
  for (const mutate of [
    (x) => (x.join.source = "unknown"),
    (x) => (x.model.output = "unknown"),
    (x) => (x.join.columns = [100]),
    (x) => (x.model.definitions = []),
  ]) {
    const page = structuredClone(restored.page);
    mutate(page.regions.find((r) => r.id === dataset).indexedAnalysis);
    assert.throws(() => validateWorkspaceData(page, []));
  }
  const predicted = s.bindIndexedQuantity(dataset, "predicted", {
    op: "mean",
    column: 3,
  });
  const voltage = s.bindIndexedQuantity(dataset, "voltage", {
    op: "mean",
    column: 2,
  });
  s.setIndexedAnalysis(dataset, {
    ...saved,
    join: { ...join, columns: [0, 1] },
    model: { ...saved.model, column: 3 },
    derive: [{ name: "Residual", formula: "c1 - c4" }],
  });
  assert.equal(row(bound).indexedBinding.metric.column, 5);
  assert.equal(row(predicted).indexedBinding.metric.column, 4);
  assert.equal(row(voltage).indexedBinding.metric.column, 3);
  assert.throws(() => s.setIndexedAnalysis(dataset, { columns: [0, 1] }));
} finally {
  stop();
  m.close();
  assistant.close();
  s.dispose();
}
console.log(
  "Joined worksheet models pass agent discovery, aliases, preview, review, dependency inspection, scenarios, refresh, recovery, invalid edits and Undo.",
);
