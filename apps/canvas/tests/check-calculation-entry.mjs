import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { arrangeCalculation } from "../src/regions/calculationGroup.ts";
import {
  calculationTabTarget,
  continueCalculation,
} from "../src/regions/calculationEntry.ts";

const session = new RegionSession();
const agent = createCanvasAssistant(session);
try {
  const add = (text) => {
    const id = session.create();
    assert(session.write(id, text).ok);
    return id;
  };
  const a = add("a = 12"),
    b = add("b = 7"),
    c = add("c = a*b"),
    extra = add("extra = a*3");
  arrangeCalculation(session, [a, b, c]);
  const [group] = session.scene.groups;
  const p = project(session.state);
  const tab = (backward, visible = () => true) =>
    calculationTabTarget(
      group,
      p,
      a,
      "a = 12",
      { start: 4, end: 6 },
      backward,
      visible,
    );
  assert.deepEqual(tab(false), { id: b, span: { start: 4, end: 5 } });
  assert.deepEqual(tab(true), tab(false));
  assert.equal(tab(false, (id) => id !== b).id, a);
  const original = session.document;
  const cursor = session.atomic((staged) => continueCalculation(staged, a));
  assert(cursor);
  assert.equal(session.document, original);
  assert(session.write(cursor, "").ok);
  assert.equal(session.document, original);
  agent.begin("test");
  const tool = (name, args = {}) => agent.tool("test", name, args);
  const caps = tool("capabilities");
  assert.match(caps.canvas.calculationEntry, /insertCalculationRow/);
  assert(
    caps.editSchema.properties.edits.items.oneOf.some(
      (e) => e.properties.operation.const === "insertCalculationRow",
    ),
  );
  const insert = (after, region) => ({
    operation: "insertCalculationRow",
    after,
    region,
  });
  const prepare = (...edits) =>
    tool("prepare_edit", {
      explanation: "Insert a second input after a.",
      batch: { expectedDocumentId: session.document.id, edits },
    });
  const create = {
    operation: "createEquation",
    text: "scale = 5",
    as: "scaleRow",
  };
  for (const edit of [
    insert(a, b),
    insert(extra, a),
    insert(a, "missing"),
    insert("missing", "$scaleRow"),
    insert(a, "$missing"),
  ]) {
    assert.throws(() => prepare(create, edit));
    assert.equal(session.document, original);
  }
  const proposal = prepare(create, insert(a, "$scaleRow"));
  assert.equal(session.document, original);
  agent.apply(proposal.id);
  const [updated] = tool("inspect_canvas").scene.groups;
  const added = session.state.regions.find((r) => r.text === "scale = 5").id;
  assert.deepEqual(updated.members, [a, added, b, c]);
  assert(session.state.layout[added].y > session.state.layout[a].y);
  assert(session.state.layout[added].y < session.state.layout[b].y);
  assert.deepEqual(updated.calculation.sections[0].members, [a, added, b]);
  assert.deepEqual(
    updated.calculation.sections[1],
    group.calculation.sections[1],
  );
  const values = prepare(
    { operation: "updateEquation", region: updated.members[0], text: "a = 3" },
    { operation: "updateEquation", region: updated.members[2], text: "b = 4" },
  );
  agent.apply(values.id);
  assert.equal(project(session.state).solved.values.get("c").value, 12);
  assert.deepEqual(tool("inspect_canvas").scene.groups, [updated]);
  session.undo();
  assert.equal(project(session.state).solved.values.get("c").value, 84);
  session.undo();
  assert.deepEqual(session.scene.groups, [group]);
  assert(!session.state.regions.some((r) => r.id === added));
} finally {
  agent.end("test");
  session.dispose();
}
