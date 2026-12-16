import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { arrangeCalculation } from "../src/regions/calculationGroup.ts";
import { calculationHighlights } from "../src/regions/calculationSummary.ts";
import {
  calculationForMembers,
  duplicateCalculations,
} from "../src/regions/canvasScene.ts";

const session = new RegionSession();
const add = (text) => {
  const id = session.create();
  assert.ok(session.write(id, text).ok);
  return id;
};
const a = add("a = 3"),
  b = add("b = 2"),
  c = add("c = a*b"),
  d = add("d = c*2"),
  pass = add("d >= 12"),
  fail = add("c < 5");
arrangeCalculation(session, [a, b, c, d, pass, fail]);
const [group] = session.scene.groups;
assert.deepEqual(calculationHighlights(group, project(session.state)), {
  inputs: [a, b],
  outputs: [d],
});
const agent = createCanvasAssistant(session);
agent.begin("test");
try {
  const tool = (name, args = {}) => agent.tool("test", name, args);
  const caps = tool("capabilities");
  assert.match(caps.canvas.calculationGroups, /calculationSummaries/);
  const op = caps.editSchema.properties.edits.items.oneOf.find(
    (item) => item.properties.operation.const === "setCalculationGroup",
  );
  assert.equal(
    op.properties.calculation.properties.important.uniqueItems,
    true,
  );
  assert.equal(op.properties.collapsed.type, "boolean");
  const configure = (important, collapsed = true) =>
    tool("prepare_edit", {
      explanation: "Summarize selected rows.",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [
          {
            operation: "setCalculationGroup",
            group: group.id,
            collapsed,
            calculation: {
              ...group.calculation,
              ...(important !== undefined && { important }),
            },
          },
        ],
      },
    });
  for (const invalid of [[a, a], [pass], ["unknown"], null, 42])
    assert.throws(() => configure(invalid));
  assert.throws(() => configure([a], 1));
  assert.equal(session.scene.groups[0].collapsed, undefined);
  agent.apply(configure([b, c]).id);
  const summary = () => tool("inspect_canvas").calculationSummaries[0];
  assert.equal(summary().group, group.id);
  assert.equal(session.scene.groups[0].collapsed, true);
  assert.deepEqual(
    summary().inputs.map((r) => r.id),
    [b],
  );
  assert.deepEqual(
    summary().outputs.map((r) => r.id),
    [c],
  );
  assert.equal(summary().outputs[0].text, "6");
  assert.deepEqual(summary().checks, { passed: 1, failed: 1, unavailable: 0 });
  assert.ok(session.write(a, "a = 2").ok);
  assert.equal(summary().outputs[0].text, "4");
  const [updated] = session.scene.groups;
  assert.deepEqual(calculationForMembers([a, b], [updated]).important, [b]);
  assert.deepEqual(
    duplicateCalculations(
      [updated],
      new Map([
        [a, "copy-a"],
        [c, "copy-c"],
      ]),
    )[0].calculation.important,
    ["copy-c"],
  );
  agent.apply(configure(undefined, false).id);
  assert.equal(session.scene.groups[0].collapsed, false);
  assert.deepEqual(session.scene.groups[0].calculation.important, [b, c]);
  agent.apply(configure([]).id);
  assert.equal(summary().outputs[0].id, d);
  session.undo();
  assert.equal(summary().outputs[0].id, c);
} finally {
  agent.end("test");
}
