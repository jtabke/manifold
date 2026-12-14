import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { indexedLinks, linkedPosition } from "../src/regions/indexedLinks.ts";

const source = {
  name: "trial.csv",
  key: crypto.randomUUID(),
  digest: "a".repeat(64),
  rows: 1000000,
  headers: ["batch", "time [s]", "load [N]"],
  bytes: 18000000,
};
const spec = {
  columns: [0, 2],
  derive: [{ name: "scaled", formula: "c1 * 2" }],
  filters: [{ column: 1, op: ">", value: 0 }],
  group: { by: [0], column: 2, op: "mean" },
  visual: { layers: [{ mark: "bar", x: 0, y: 1 }] },
};
const scatter = {
  columns: [1, 2],
  visual: { layers: [{ mark: "point", x: 0, y: 1 }] },
};
const brush = { x: 0, y: 1, xRange: [6, 20], yRange: [3, 11] };
const s = new RegionSession();
const region = (id) => s.state.regions.find((r) => r.id === id);
const links = (id) => indexedLinks(s.state.regions, id);
try {
  const a = s.importIndexedCsv(source, { x: 30, y: 40 });
  assert.throws(() => s.addLinkedAnalysis(a));
  s.setIndexedAnalysis(a, spec);
  const standalone = s.state;
  // Narrow viewports stack the cards with room for the selection toolbar.
  const stacked = linkedPosition(
    s.state,
    a,
    [{ id: a, x: 30, y: 40, width: 565, height: 500 }],
    { left: 0, right: 800 },
  );
  assert.equal(stacked.x, 30);
  assert.ok(stacked.y > 600);
  assert.throws(() => s.setIndexedSelection(a, { keys: ["A"] }));
  assert.throws(() => s.unlinkIndexedAnalysis(a));
  assert.throws(() => s.addLinkedAnalysis(a, { columns: [4] }));
  assert.throws(() => s.addLinkedAnalysis(a, scatter, { x: Infinity, y: 3 }));
  assert.equal(s.state, standalone);
  const b = s.addLinkedAnalysis(a);
  assert.deepEqual(region(b).indexedAnalysis, {
    columns: spec.columns,
    derive: spec.derive,
    filters: spec.filters,
  });
  assert.deepEqual(links(a).ids, [a, b]);
  s.undo();
  assert.deepEqual(s.state, standalone);
  s.redo();
  s.setIndexedSelection(a, { keys: ["A"] });
  const c = s.addLinkedAnalysis(b, scatter, { x: 600, y: 820 });
  assert.equal(links(c).driver, a);
  assert.deepEqual(s.state.layout[c], { x: 600, y: 820 });
  const before = s.document;
  s.setIndexedSelection(a, { keys: ["A"] });
  assert.throws(() => s.setIndexedSelection(b, brush));
  assert.throws(() => s.setIndexedSelection(c, { row: 0 }));
  assert.throws(() => s.setIndexedSelection(a, { keys: ["A", 1] }));
  assert.equal(s.document, before);

  s.setIndexedSelection(c, brush);
  assert.equal(region(a).indexedSelection, undefined);
  assert.deepEqual(links(b).active, { analysis: scatter, selection: brush });
  const reopened = await decodeWorkspace(archive(s.native()));
  assert.deepEqual(indexedLinks(reopened.page.regions, a), links(a));
  for (const change of [
    (r) => (r.indexedLink = 42),
    (r) => (r.indexedSelection = { keys: ["A"] }),
    (r) => (r.indexedCsv = { ...r.indexedCsv, key: crypto.randomUUID() }),
    (r) => delete r.indexedAnalysis,
    (r) => (r.indexedLink = crypto.randomUUID()),
    (_, driver) => delete driver.indexedLink,
    (_, driver) => (driver.indexedSelection = { ...brush, xRange: [20, 1] }),
  ]) {
    const page = structuredClone(reopened.page);
    const find = (id) => page.regions.find((r) => r.id === id);
    change(find(a), find(c));
    assert.throws(() => validateWorkspaceData(page, []));
  }
  const [copy] = s.duplicateRegions([c], {});
  assert.equal(region(copy).indexedLink, undefined);
  assert.equal(region(copy).indexedSelection, undefined);
  assert.equal(links(a).driver, c);
  s.setIndexedSelection(b, null);
  assert.equal(links(c).active, undefined);
  s.undo();
  s.setIndexedAnalysis(b, { columns: [2] });
  assert.equal(links(b).driver, c);
  s.setIndexedAnalysis(c, { columns: [2] });
  assert.equal(links(a).active, undefined);
  s.undo();
  s.unlinkIndexedAnalysis(b);
  assert.deepEqual(links(a).ids, [a, c]);
  assert.equal(links(a).driver, c);
  assert.equal(region(b).indexedLink, undefined);
  s.deleteRegions([a]);
  assert.equal(region(c).indexedLink, undefined);
  assert.equal(region(c).indexedSelection, undefined);
  s.undo();
  s.setIndexedAnalysis(c, null);
  assert.equal(region(a).indexedLink, undefined);
  assert.equal(region(c).indexedLink, undefined);
  s.undo();
  const next = {
    ...source,
    key: crypto.randomUUID(),
    headers: ["time [s]", "load [N]", "batch"],
  };
  const prior = s.document;
  assert.throws(
    () =>
      s.refreshIndexedCsv(a, source.key, {
        ...next,
        headers: next.headers.slice(1),
      }),
    /missing/,
  );
  assert.equal(s.document, prior);
  s.refreshIndexedCsv(a, source.key, next);
  assert.deepEqual(region(a).indexedAnalysis.columns, [2, 1]);
  assert.deepEqual(region(c).indexedAnalysis.columns, [0, 1]);
  assert.equal(region(c).indexedCsv.key, next.key);
  assert.equal(region(copy).indexedCsv.key, source.key);
  assert.equal(region(b).indexedCsv.key, source.key);
  assert.equal(links(a).active, undefined);
  s.undo();
  assert.equal(links(a).driver, c);
  assert.deepEqual(region(c).indexedCsv, source);
} finally {
  s.dispose();
}
console.log(
  "Linked view selection, isolation, duplication, validation, recovery, atomic refresh and Undo pass.",
);
