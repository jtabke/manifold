import { analysisPages } from "../src/regions/indexedAnalysisPages.ts";
import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import {
  describeIndexedAnalysis,
  planIndexedAnalysis,
  validateAnalysisRequest,
} from "../src/regions/indexedAnalysis.ts";
import { queryIndexedCsv } from "../src/regions/indexedCsvStore.ts";

const source = {
  name: "series.csv",
  key: crypto.randomUUID(),
  digest: "a".repeat(64),
  rows: 1000000,
  headers: ["channel", "voltage [V]", "time [s]", "current [A]"],
  bytes: 25000000,
};
const spec = {
  columns: [3, 1, 0],
  derive: [
    { name: "power", formula: "c0 * c1" },
    { name: "double", formula: "c3 * 2" },
  ],
  filters: [
    { column: 3, op: ">=", value: 5 },
    { column: 2, op: "!=", value: "lab" },
  ],
  group: { by: [2], column: 4, op: "mean" },
  visual: {
    layers: [
      { mark: "bar", x: 0, y: 1 },
      { mark: "point", x: 0, y: 1, size: 5 },
    ],
  },
};
const plan = planIndexedAnalysis(source, spec);
assert.deepEqual(plan.headers, [
  "current",
  "voltage",
  "channel",
  "power",
  "double",
]);
assert.deepEqual(plan.units, ["A", "V", "", "", ""]);
assert.deepEqual(
  plan.expressions.map((e) => e.columns),
  [[0, 1], [3]],
);
assert.deepEqual(describeIndexedAnalysis(source, spec).headers, [
  "channel",
  "mean(double)",
]);
const request = { offset: 0, limit: 10 };
validateAnalysisRequest(spec, { ...request, buckets: 12 });
validateAnalysisRequest(spec, { ...request, membersOf: 1 });
await assert.rejects(
  queryIndexedCsv(source, spec, request, AbortSignal.abort()),
  { name: "AbortError" },
);
for (const patch of [
  { limit: 0 },
  { offset: -1 },
  { limit: 0.5 },
  { offset: Number.MAX_SAFE_INTEGER },
  { offset: null },
  { membersOf: 0 },
  { buckets: 0 },
  { buckets: 10, membersOf: 1 },
  { hidden: true },
]) {
  await assert.rejects(
    queryIndexedCsv(source, spec, { ...request, ...patch }),
    /Choose|Use/,
  );
}
assert.throws(() =>
  validateAnalysisRequest({ columns: [0] }, { ...request, membersOf: 1 }),
);
assert.throws(() =>
  validateAnalysisRequest({ columns: [0] }, { ...request, buckets: 10 }),
);

const s = new RegionSession();
try {
  const id = s.importIndexedCsv(source, { x: 120, y: 140 });
  const current = () => s.state.regions.find((r) => r.id === id);
  const chart = { x: 2, y: 1, start: 5, end: source.rows };
  s.setIndexedCsvView(id, chart);
  const before = s.state;
  for (const patch of [
    { columns: [] },
    { columns: [2, 2] },
    { columns: [-1] },
    { columns: [4] },
    { columns: [0.1] },
    { derived: [] },
    { derive: [{ name: "bad", formula: "c3+1" }] },
    { derive: [{ name: "outside", formula: "temperature" }] },
    { filters: {} },
    { filters: [null] },
    { filters: [{ column: 0, op: "=", value: Infinity }] },
    { filters: [{ column: 0, op: "contains", value: "xy" }] },
    { filters: [{ column: 5, op: "<", value: 1 }] },
    { group: { by: [1, 1], column: 0, op: "mean" } },
    { group: { by: [], column: 0, op: "code" } },
    { visual: { layers: [{ mark: "bar", x: 0, y: 2 }] } },
    { visual: { layers: [{ mark: "line", x: 0, y: 1, html: "x" }] } },
    { results: [10] },
    { query: "select *" },
  ]) {
    assert.throws(() => s.setIndexedAnalysis(id, { ...spec, ...patch }));
    assert.equal(s.state, before);
  }
  assert.throws(() => s.setIndexedAnalysis("missing", spec));
  s.setIndexedAnalysis(id, spec);
  assert.deepEqual(current().indexedView, chart);
  const v = s.document;
  s.setIndexedAnalysis(id, structuredClone(spec));
  assert.equal(s.document, v);
  assert.ok(Object.isFrozen(current().indexedAnalysis.visual.layers));
  const raw = archive(s.native());
  assert.ok(raw.length < 100000);
  const reopened = await decodeWorkspace(raw);
  assert.deepEqual(reopened.page.regions, s.state.regions);
  for (const mutate of [
    (r) => {
      delete r.indexedView;
      delete r.indexedCsv;
    },
    (r) => (r.indexedAnalysis.visual.layers[0].y = 2),
    (r) => (r.indexedAnalysis.derive[0].formula = "c4 * c2"),
    (r) => (r.indexedAnalysis.items = []),
  ]) {
    const page = structuredClone(reopened.page);
    mutate(page.regions.find((r) => r.id === id));
    assert.throws(() => validateWorkspaceData(page, []));
  }
  const next = {
    ...source,
    key: crypto.randomUUID(),
    headers: ["current [A]", "time [s]", "channel", "voltage [V]"],
    digest: "b".repeat(64),
  };
  assert.throws(
    () =>
      s.refreshIndexedCsv(id, source.key, {
        ...next,
        headers: next.headers.slice(1),
      }),
    /missing/,
  );
  assert.equal(s.document, v);
  s.refreshIndexedCsv(id, source.key, next);
  assert.deepEqual(current().indexedAnalysis, { ...spec, columns: [0, 3, 2] });
  assert.deepEqual(current().indexedView, { ...chart, x: 1, y: 3 });
  s.undo();
  assert.deepEqual(current().indexedAnalysis, spec);
  s.undo();
  assert.deepEqual(s.state, before);
  s.redo();
  s.setIndexedAnalysis(id, null);
  assert.deepEqual(s.state, before);
  s.undo();
  assert.deepEqual(current().indexedAnalysis, spec);
} finally {
  s.dispose();
}
console.log(
  "Indexed analysis projection, strict validation, refresh remapping, portable state and independent chart Undo pass.",
);

// Paging, saving and changing visual style reuse the same scan. Result data,
// missing-field rules, source identity and the contributor key invalidate it.
let scans = 0;
const fetchPage = analysisPages(async ({ request }) => {
  scans++;
  const { offset, limit } = request;
  return {
    headers: ["n"],
    units: [""],
    matched: 1000,
    total: 1000,
    marks: [],
    items: Array.from({ length: Math.min(limit, 1000 - offset) }, (_, i) => ({
      row: i + 1 + offset,
      memberCount: 1,
      values: [i + offset],
    })),
  };
});
const snapshot = Object.freeze({
  ...source,
  headers: Object.freeze([...source.headers]),
});
const opt = { offset: 0, limit: 8, buckets: 10 };
const firstPage = await fetchPage(snapshot, spec, opt);
assert.equal(firstPage.items.length, 8);
assert.throws(() => (firstPage.items[0].values[0] = 999));
const styled = structuredClone(spec);
styled.visual.layers[0].color = "#abc123";
const secondPage = await fetchPage(snapshot, styled, { ...opt, offset: 8 });
assert.equal(secondPage.items[0].row, 9);
assert.equal(scans, 1);
await assert.rejects(fetchPage(snapshot, spec, opt, AbortSignal.abort()), {
  name: "AbortError",
});
await fetchPage(
  snapshot,
  { ...spec, visual: { ...spec.visual, xLog: true } },
  opt,
);
await fetchPage(snapshot, spec, { ...opt, offset: 560 });
await fetchPage(snapshot, spec, { offset: 0, limit: 8, membersOf: 1 });
await fetchPage(snapshot, spec, { offset: 0, limit: 8, membersOf: 2 });
await fetchPage(
  Object.freeze({ ...snapshot, key: crypto.randomUUID() }),
  spec,
  { offset: 0, limit: 8, membersOf: 2 },
);
assert.equal(scans, 6);
console.log(
  "Analysis read-ahead, frozen pages, style reuse and invalidation pass.",
);
