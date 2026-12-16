import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { readScene } from "../src/regions/sceneRecords.ts";
import {
  arrangeCalculation,
  setCalculationGroup,
  defaultCalculation,
} from "../src/regions/calculationGroup.ts";
import {
  detachMember,
  planDetach,
  dockObjects,
  planDock,
  restoreScene,
} from "../src/regions/canvasScene.ts";
import {
  duplicateSelection,
  deleteSelection,
} from "../src/regions/selectionOperations.ts";

const s = new RegionSession();
try {
  const add = (text) => {
    const id = s.create();
    assert(s.write(id, text).ok);
    return id;
  };
  const a = add("a = 5"),
    b = add("b = 2"),
    c = add("c = a*3"),
    d = add("c < 20");
  const members = [a, b, c, d];
  arrangeCalculation(s, [...members].reverse());
  const current = () => s.scene.groups[0];
  const group = current();
  assert.deepEqual(group.members, members);
  assert.deepEqual(group.calculation, defaultCalculation(s.state, members));
  assert.deepEqual(
    group.calculation.sections.map((x) => x.name),
    ["Inputs", "Calculations", "Checks"],
  );
  const first = {
    id: "loads",
    name: "Loads",
    members: [a, b],
    collapsed: true,
  };
  const last = { id: "results", name: "Results", members: [c, d] };
  const metadata = {
    sections: [first, last],
    descriptions: { [a]: "Factor", [b]: "Optional load", [d]: "Limit" },
  };
  const set = (value) => setCalculationGroup(s, group.id, value);
  const before = s.document;
  assert.throws(() => setCalculationGroup(s, "missing", metadata));
  for (const invalid of [
    undefined,
    null,
    {},
    { ...metadata, extra: true },
    ...[
      null,
      [],
      [last, first],
      [first],
      [{ ...first, members: [] }, last],
      ...[
        { name: " " },
        { name: "a".repeat(81) },
        { name: "bad\nname" },
        { id: "constructor" },
        { id: "0" },
        { id: last.id },
        { collapsed: 1 },
        { extra: true },
        { members: [a, a] },
        { members: [b, a] },
        { members: [a, "missing"] },
      ].map((fields) => [{ ...first, ...fields }, last]),
    ].map((sections) => ({ ...metadata, sections })),
    ...[
      null,
      [],
      { missing: "wrong" },
      { [a]: false },
      { [b]: "\t" },
      { [c]: "x".repeat(241) },
    ].map((descriptions) => ({ ...metadata, descriptions })),
  ]) {
    assert.throws(() => set(invalid));
    assert.equal(s.document, before);
  }
  const page = s.state;
  set(metadata);
  assert.deepEqual(current().calculation, metadata);
  assert.equal(s.state, page);
  s.undo();
  assert.deepEqual(current(), group);
  s.redo();
  assert.deepEqual(current().calculation, metadata);
  arrangeCalculation(s, members);
  assert.deepEqual(current().calculation, metadata);
  const view = {
    id: "viewpoint-saved",
    name: "Saved",
    camera: { x: 0, y: 0, zoom: 1 },
    positions: s.state.layout,
    groups: s.scene.groups,
    tools: [],
  };
  s.setScene({ ...s.scene, viewpoints: [view] });
  assert.deepEqual(restoreScene(JSON.stringify(s.scene)), s.scene);
  const decoded = await decodeWorkspace(archive(s.native()));
  assert.deepEqual(readScene(decoded.document), s.scene);
  const invalid = structuredClone(s.scene);
  invalid.viewpoints[0].groups[0].calculation.sections[0].members.reverse();
  assert.throws(() => restoreScene(JSON.stringify(invalid)));
  const remaining = {
    sections: [{ ...first, members: [a] }, last],
    descriptions: { [a]: "Factor", [d]: "Limit" },
  };
  assert.deepEqual(detachMember(s.scene.groups, b)[0].calculation, remaining);
  const frames = members.map((id, i) => ({
    id,
    x: 0,
    y: i * 100,
    width: 200,
    height: 90,
  }));
  assert.deepEqual(
    planDetach(s.scene.groups, [b], frames).groups[0].calculation,
    remaining,
  );
  const [a2, c2] = s.duplicateRegions([a, c], {});
  const partial = s.scene.groups[1];
  assert.deepEqual(partial.calculation.descriptions, { [a2]: "Factor" });
  assert.deepEqual(
    partial.calculation.sections.map((section) => section.members),
    [[a2], [c2]],
  );
  const regrouped = planDock(s.scene.groups, b, c2, "stack", [
    ...frames,
    { ...frames[0], id: a2 },
    { ...frames[2], id: c2 },
  ]);
  assert.deepEqual(regrouped.groups[0].calculation, remaining);
  assert.equal(
    regrouped.groups[1].calculation.descriptions[b],
    "Optional load",
  );
  s.undo();
  const copies = duplicateSelection(s, members, {});
  const copy = s.scene.groups[1];
  assert.notEqual(copy.id, group.id);
  assert.deepEqual(copy.members, copies);
  assert.deepEqual(copy.calculation.sections[0], {
    ...first,
    members: copies.slice(0, 2),
  });
  assert.equal(copy.calculation.descriptions[copies[1]], "Optional load");
  const merged = dockObjects(s.scene.groups, copy.id, group.id, "stack")[0];
  assert.deepEqual(
    merged.calculation.sections.flatMap((section) => section.members),
    merged.members,
  );
  assert.equal(
    new Set(merged.calculation.sections.map((section) => section.id)).size,
    4,
  );
  s.undo();
  assert.equal(s.scene.groups.length, 1);
  assert(!s.state.regions.some((r) => copies.includes(r.id)));
  set(group.calculation);
  assert.deepEqual(s.scene.viewpoints[0].groups[0].calculation, metadata);
  deleteSelection(s, [b]);
  assert.deepEqual(current().members, [a, c, d]);
  assert.deepEqual(s.scene.viewpoints[0].groups[0].calculation, remaining);
  assert(!Object.hasOwn(s.scene.viewpoints[0].positions, b));
  s.undo();
  assert.deepEqual(s.scene.viewpoints[0], view);
  s.deleteRegions([c, d]);
  assert.deepEqual(s.scene.viewpoints[0].groups[0].calculation.sections, [
    first,
  ]);
  s.deleteRegions([b]);
  assert.deepEqual(s.scene.viewpoints[0].groups, []);
  assert.deepEqual(s.scene.groups, []);
  s.undo();
  s.undo();
  assert(s.write(b, "Optional load").ok);
  set(metadata);
  assert.deepEqual(current().calculation, metadata);
  assert(s.write(b, "").ok);
  assert.deepEqual(current().calculation, remaining);
  s.undo();
  const alternative = s.branch();
  s.switchContext("original");
  s.switchContext(alternative);
  set({ ...metadata, sections: [{ ...first, collapsed: false }, last] });
  assert.equal(current().calculation.sections[0].collapsed, false);
  const { calculation, ...plain } = current();
  s.setScene({ ...s.scene, groups: [plain] });
  assert.throws(() => set(metadata));
} finally {
  s.dispose();
}
