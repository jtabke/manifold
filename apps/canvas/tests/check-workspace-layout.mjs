import assert from "node:assert/strict";
import {
  RegionSession,
  positions,
  semanticKey,
} from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { planWorkspace } from "../src/regions/workspaceLayout.ts";

const session = new RegionSession();
const add = (text, at) => {
  const id = session.create(at);
  assert.ok(session.write(id, text).ok);
  return id;
};
const fixed = add("Manual note", { x: 30, y: 20 });
const input = add("x = 3 m");
const step = add("a = 2*x");
const output = add("b = a + x");
const check = add("b <= 12 m");
const plot = session.addPlot(output, input);
const before = session.state;
const plan = () => planWorkspace(session, { width: 1600 });
const { items, placements } = plan();
const role = (id) => items.find((item) => item.id === id).role;
assert.equal(role(input), "input");
assert.equal(role(step), "detail");
assert.equal(role(output), "result");
assert.equal(role(check), "check");
assert.equal(role(plot), "response");
assert.ok(items.find((item) => item.id === fixed).fixed);
assert.equal(placements[fixed], undefined);
for (const id of [fixed, "unknown"]) {
  assert.throws(
    () =>
      session.applyWorkspaceLayout({ ...placements, [id]: { x: 10, y: 20 } }),
    /fixed/,
  );
  assert.deepEqual(session.state, before);
}
session.applyWorkspaceLayout(placements);
const after = session.state;
const at = positions(after);
assert.ok(at[input].x < at[plot].x && at[plot].x < at[output].x);
assert.ok(at[step].y > at[plot].y);
assert.deepEqual(at[fixed], before.layout[fixed]);
assert.equal(semanticKey(before), semanticKey(after));
assert.deepEqual(after.regions, before.regions);
assert.deepEqual(plan().placements, {});
const saved = await decodeWorkspace(archive(session.native()));
assert.deepEqual(saved.page.autoLayout, after.autoLayout);
assert.deepEqual(positions(saved.page), at);
session.applyWorkspaceLayout({});
session.undo();
assert.deepEqual(session.state, before);
session.redo();
assert.deepEqual(session.state, after);
session.move(plot, { x: 310, y: 40 });
assert.ok(plan().items.find((item) => item.id === plot).fixed);
assert.ok(!session.state.autoLayout?.includes(plot));
session.undo();
session.setPlotMathFolded(plot, true);
const foldedPlan = planWorkspace(session, { width: 320 });
assert.deepEqual(
  foldedPlan.items.filter((i) => i.folded).map((i) => i.id),
  [step, output],
);
session.applyWorkspaceLayout(foldedPlan.placements);
session.setPlotMathFolded(plot, false);
const expanded = positions(session.state);
assert.ok(
  expanded[step].y > expanded[check].y && expanded[output].y > expanded[step].y,
);
session.undo();
session.undo();
assert.ok(plan().items.some((i) => i.id === check));
session.undo();
const column = Object.fromEntries(
  before.regions.map((r, i) => [r.id, { x: 60, y: 110 + i * 120 }]),
);
session.arrange(column);
for (const id of Object.keys(column)) {
  assert.ok(plan().items.find((item) => item.id === id).fixed);
  assert.deepEqual(positions(session.state)[id], column[id]);
}
session.stack();
assert.ok(plan().items.every((item) => !item.fixed));
assert.throws(
  () => planWorkspace(session, { scope: input }),
  /existing worksheet/,
);
console.log(
  "Workspace layout, placement protection, persistence and Undo passed",
);
