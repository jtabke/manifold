import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { indexedBindingViews } from "../src/regions/indexedBindings.ts";
import { validateWorksheetReceipt } from "../src/regions/worksheetHistory.ts";
const s = new RegionSession();
const source = {
  name: "sweep.csv",
  headers: ["time [s]", "load [N]", "trial"],
  rows: 3,
  key: crypto.randomUUID(),
  digest: "b".repeat(64),
  bytes: 128,
};
const pending = [];
const watch = s.watchIndexedBindings(
  (snapshot, analysis, request, signal) =>
    new Promise((resolve, reject) =>
      pending.push({ snapshot, analysis, request, signal, resolve, reject }),
    ),
);
const settle = async (job, ...numbers) => {
  job.resolve({
    metrics: numbers.map((value) => ({ value, unit: "N", count: 3 })),
  });
  await new Promise((resolve) => setImmediate(resolve));
};
const metric = { op: "mean", column: 1 };
const spec = {
  columns: [0, 1, 2],
  derive: [{ name: "doubled", formula: "2*c1" }],
};
const dataset = s.importIndexedCsv(source, { x: 30, y: 80 });
const qty = (name) => project(s.state).solved.values.get(name)?.value;
const row = (id) => s.state.regions.find((r) => r.id === id);
const write = (text) => {
  const id = s.create();
  assert.ok(s.write(id, text).ok);
  return id;
};
const views = () => indexedBindingViews(s.state, dataset);
try {
  assert.throws(() => s.bindIndexedQuantity(dataset, "load", metric));
  s.setIndexedAnalysis(dataset, spec);
  const before = s.state;
  for (const name of ["1load", "constructor", "load = 1", "", null])
    assert.throws(() => s.bindIndexedQuantity(dataset, name, metric));
  assert.throws(() =>
    s.bindIndexedQuantity(dataset, "load", metric, { x: NaN, y: 0 }),
  );
  assert.equal(s.state, before);
  const load = s.bindIndexedQuantity(dataset, "load", metric);
  assert.throws(() => s.bindIndexedQuantity(dataset, "load", metric));
  const result = write("response = load * 2");
  write("__unfinished_value = 42");
  assert.equal(qty("response"), undefined);
  assert.equal(pending.length, 1);
  assert.equal(s.write(load, "load = 2").ok, false);
  assert.throws(() => s.setIndexedAnalysis(dataset, null));
  assert.throws(() => s.setIndexedAnalysis(dataset, { columns: [0] }));
  assert.throws(() => s.deleteRegions([dataset]));
  assert.throws(() => s.deleteRegions([load]));
  s.setIndexedSelection(dataset, { row: 1 });
  assert.ok(pending[0].signal.aborted);
  assert.equal(pending[1].request.linked.selection.row, 1);
  const accepted = s.document;
  await settle(pending[1], 5);
  assert.equal(qty("response"), 10);
  assert.equal(s.document, accepted);
  await settle(pending[0], 99);
  assert.equal(qty("response"), 10);
  validateWorksheetReceipt(s.currentCalculation());
  const kept = s.keepCurrentCalculation();
  assert.ok(kept);
  assert.equal(qty("load"), 5);
  const saved = await decodeWorkspace(archive(s.native()));
  assert.equal(saved.page.regions.find((r) => r.id === load).text, "load :=");
  assert.equal(project(saved.page).solved.values.get("response"), undefined);
  for (const change of [
    (r) => (r.indexedBinding.dataset = "missing"),
    (r) => (r.indexedBinding.metric.column = 70),
    (r) => (r.indexedBinding.result = 15),
    (r) => (r.text = "load := 999 N"),
    (r, p) => (p.contexts[0].overrides[r.id] = "load = 1"),
  ]) {
    const page = structuredClone(saved.page);
    change(
      page.regions.find((r) => r.id === load),
      page,
    );
    assert.throws(() => validateWorkspaceData(page, []));
  }
  const alternative = s.branch();
  assert.equal(qty("response"), 10);
  assert.equal(
    s.state.contexts.find((c) => c.id === alternative).base[load],
    undefined,
  );
  s.undo();
  assert.equal(pending.length, 2);
  s.setIndexedSelection(dataset, { row: 3 });
  assert.equal(qty("response"), undefined);
  pending.at(-1).reject(Error("Snapshot missing"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(qty("response"), undefined);
  assert.match(views()[0].error, /missing/);
  s.undo();
  await settle(pending.at(-1), 5);
  assert.equal(qty("response"), 10);
  const scaled = s.bindIndexedQuantity(dataset, "scaled", {
    op: "max",
    column: 3,
  });
  const batch = pending.at(-1);
  assert.equal(batch.request.metrics.length, 2);
  await settle(batch, 10, 25);
  assert.equal(qty("response"), 20);
  assert.equal(qty("scaled"), 25);
  s.setIndexedAnalysis(dataset, {
    columns: [1, 0],
    derive: [{ name: "doubled", formula: "2*c0" }],
  });
  assert.equal(row(load).indexedBinding.metric.column, 0);
  assert.equal(row(scaled).indexedBinding.metric.column, 2);
  assert.equal(qty("response"), undefined);
  assert.throws(() => s.setIndexedAnalysis(dataset, { columns: [1, 0] }));
  const next = {
    ...source,
    key: crypto.randomUUID(),
    headers: ["load [N]", "trial", "time [s]"],
  };
  s.refreshIndexedCsv(dataset, source.key, next);
  assert.deepEqual(pending.at(-1).analysis.columns, [0, 2]);
  await settle(pending.at(-1), 4, 12);
  assert.equal(qty("response"), 8);
  const [copy] = s.duplicateRegions([load], {});
  assert.equal(row(copy).indexedBinding.name, "load_copy");
  const [second] = s.duplicateRegions([load], {});
  assert.equal(row(second).indexedBinding.name, "load_copy2");
  s.deleteRegions([result, load, copy, second]);
  s.setIndexedSelection(dataset, { row: 1 });
  s.deleteRegions([scaled]);
  assert.equal(row(dataset).indexedSelection, undefined);
  assert.ok(pending.at(-1).signal.aborted);
} finally {
  watch();
  s.dispose();
}
console.log(
  "Live CSV quantities reject stale scans, survive scenarios, remap columns, preserve snapshots and cold recovery, and protect dependents.",
);
