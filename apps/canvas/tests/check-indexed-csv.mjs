import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { extractIndexedCsv } from "../src/regions/indexedCsvExtract.ts";
import { readCsv } from "../src/regions/dataSources.ts";

const s = new RegionSession();
const first = {
  name: "run.csv",
  key: crypto.randomUUID(),
  bytes: 100_000_000,
  headers: ["time", "label", "value"],
  rows: 5_000_000,
  digest: "a".repeat(64),
};
const at = { x: 300, y: 240 };
try {
  const id = s.importIndexedCsv(first, at);
  const source = () => s.state.regions.find((r) => r.id === id);
  assert.equal(project(s.state).statements.has(id), false);
  assert.equal(s.write(id, "a := 1").ok, false);
  const view = { x: 0, y: 2, start: 50, end: first.rows };
  s.setIndexedCsvView(id, view);
  const before = s.state;
  for (const bad of [
    { x: -1 },
    { y: 3 },
    { start: 0 },
    { start: 1.1 },
    { end: first.rows + 1 },
    { end: 9 },
    { extra: "bad" },
  ]) {
    assert.throws(() => s.setIndexedCsvView(id, { ...view, ...bad }));
  }
  const second = {
    ...first,
    headers: ["label", "value", "time"],
    rows: 600,
    key: crypto.randomUUID(),
    digest: "b".repeat(64),
  };
  assert.throws(() => s.refreshIndexedCsv(id, second.key, second));
  assert.equal(s.state, before);
  s.refreshIndexedCsv(id, first.key, second);
  assert.deepEqual(source().indexedView, { x: 2, y: 1, start: 50, end: 600 });
  assert.equal(source().indexedCsv.key, second.key);
  s.undo();
  assert.deepEqual(source().indexedView, view);
  assert.deepEqual(source().indexedCsv, first);
  s.redo();
  assert.equal(source().indexedCsv.key, second.key);
  const raw = archive(s.native());
  assert.ok(raw.length < 100_000);
  const portable = await decodeWorkspace(raw);
  assert.deepEqual(portable.page.regions, s.state.regions);
  const malformed = (change) => {
    const page = structuredClone(portable.page);
    change(page.regions.find((r) => r.id === id));
    assert.throws(() => validateWorkspaceData(page, []));
  };
  malformed((r) => (r.indexedCsv.key = "invalid"));
  malformed((r) => (r.indexedCsv.headers = ["x", "x"]));
  malformed((r) => (r.indexedCsv.digest = "invalid"));
  malformed((r) => (r.indexedView.start = 0));
  malformed((r) => (r.data = { name: "other", csv: "a\n1" }));
  malformed((r) => delete r.indexedCsv);
  malformed((r) => (r.indexedCsv.handle = "/tmp/untrusted"));
  const read = async (ref, start, count, columns) => {
    assert.deepEqual([ref, start, count, columns], [first, 4999999, 2, [2, 1]]);
    return [
      ["20", 'x,"quoted"'],
      ["30", "multi\nline"],
    ];
  };
  const copy = await extractIndexedCsv(first, 4999999, 2, [2, 1], read);
  assert.deepEqual(readCsv(copy).rows, await read(first, 4999999, 2, [2, 1]));
  for (const args of [
    [1, 2, [2, 2]],
    [0, 2, [1]],
    [1, 1, [3]],
    [1, 1000000, [1]],
    [first.rows, 2, [1]],
  ])
    await assert.rejects(
      extractIndexedCsv(first, ...args, async () =>
        assert.fail("unexpected source read"),
      ),
      /Select/,
    );
  const child = s.importData(copy.name, copy.csv, at, undefined, copy.origin);
  const scalar = s.quantityFromCell(child, 1, 0, "measured", "m", at);
  assert.equal(project(s.state).solved.values.get("measured").value, 30);
  const restored = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(
    restored.regions.find((r) => r.id === child).data.origin,
    copy.origin,
  );
  assert.equal(restored.regions.find((r) => r.id === scalar).source.raw, "30");
} finally {
  s.dispose();
}
console.log(
  "Indexed CSV manifest validation, atomic refresh, column remap, Undo/Redo, exact portable extracts and measurement provenance pass.",
);
