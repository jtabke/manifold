import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import {
  RegionSession,
  project,
  semanticKey,
  positions,
} from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { defaultFoldedOutputs, validateModels } from "../src/regions/models.ts";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
assistant.begin("fold");
const call = (name, args = {}) => assistant.tool("fold", name, args);
const inspect = () => call("inspect_canvas").worksheetModels;
const propose = (...edits) =>
  call("prepare_edit", {
    explanation: "Keep the calculation together with its original definitions.",
    batch: { expectedDocumentId: session.document.id, edits },
  });
const toggle = (model, folded) => ({
  operation: "setWorksheetModelFolded",
  model,
  folded,
});
try {
  const capabilities = call("capabilities");
  const schema = capabilities.editSchema.properties.edits.items.oneOf;
  for (const op of ["createWorksheetModel", "setWorksheetModelFolded"]) {
    assert.ok(
      schema.some(
        (s) =>
          s.properties.operation.const === op &&
          s.properties.folded.type === "boolean",
      ),
    );
  }
  assert.match(capabilities.canvas.worksheetModels, /inspect_canvas/);
  const [force, speed, power, limit] = [
    "force = 24 N",
    "speed = 3 m/s",
    "power = force*speed",
    "power <= 75 W",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  assert.deepEqual(
    defaultFoldedOutputs(session.state, [force, speed, power, limit]),
    [power],
  );
  const create = {
    operation: "createWorksheetModel",
    name: "Drive power",
    members: [speed, power],
    inputs: [force, speed],
    outputs: [power],
    at: { x: 240, y: 180 },
    folded: true,
    as: "drive",
  };
  const before = session.state;
  const originalDocument = session.document;
  // Incoming force and the power used by the external check must stay exposed.
  for (const invalid of [
    { inputs: [speed] },
    { outputs: [] },
    { outputs: [power, force] },
    { inputs: [force, limit] },
    { members: [speed, power, power] },
    { members: [] },
    { members: "all" },
    { folded: "yes" },
    { name: " " },
    { name: "x".repeat(81) },
    { members: ["$forward"] },
    { unsafe: true },
  ]) {
    assert.throws(
      () => propose({ ...create, ...invalid }),
      Error,
      JSON.stringify(invalid),
    );
    assert.equal(session.document, originalDocument);
  }
  assert.throws(() =>
    propose(
      {
        operation: "groupObjects",
        name: "Read together",
        members: [speed, limit],
        layout: "row",
      },
      create,
    ),
  );
  assert.equal(session.document, originalDocument);
  const pending = propose(create);
  assert.equal(pending.status, "pending");
  assert.equal(session.state, before);
  assert.deepEqual(inspect(), []);
  const change = pending.diff.canvas.worksheetModels[0];
  assert.equal(change.before, null);
  assert.equal(change.after.folded, true);
  assistant.apply(pending.id);
  const [model] = inspect();
  const id = model.id;
  assert.equal(change.id, id);
  assert.equal(model.parent, null);
  assert.equal(model.folded, true);
  assert.equal(model.primaryOutput, power);
  assert.deepEqual(model.members, create.members);
  assert.deepEqual(model.inputs, create.inputs);
  assert.deepEqual(model.outputs, create.outputs);
  assert.deepEqual(model.requiredInputs, [force]);
  assert.deepEqual(model.requiredOutputs, [power]);
  assert.deepEqual(model.unresolvedIds, []);
  assert.deepEqual(model.checks, [{ id: limit, pass: true }]);
  const snapshot = call("inspect_canvas");
  assert.deepEqual(snapshot.objects.find((o) => o.id === id).at, create.at);
  assert.equal(snapshot.references.find((o) => o.id === id).label, create.name);
  assert.equal(semanticKey(session.state), semanticKey(before));
  assert.deepEqual(positions(session.state), positions(before));
  assert.deepEqual(session.state.regions, before.regions);
  const saved = (await decodeWorkspace(archive(session.native()))).page;
  assert.deepEqual(saved.models, session.state.models);
  const invalid = structuredClone(saved);
  invalid.models[0].presentation.folded = "yes";
  assert.throws(() => validateModels(invalid));
  session.undo();
  assert.deepEqual(session.state, before);
  session.redo();
  assert.deepEqual(inspect(), [model]);
  assert.ok(session.write(limit, "power <= missing").ok);
  assert.deepEqual(inspect()[0].checks, [{ id: limit, pass: null }]);
  session.undo();
  const stale = propose(toggle(id, false));
  assert.deepEqual(
    stale.diff.canvas.worksheetModels.map((change) => change.id),
    [id],
  );
  assert.equal(stale.diff.canvas.worksheetModels[0].after.folded, false);
  assert.ok(session.write(speed, "speed = 4 m/s").ok);
  assert.throws(() => assistant.apply(stale.id), /stale/);
  assert.equal(project(session.state).solved.values.get("power").value, 96);
  assert.deepEqual(inspect()[0].checks, [{ id: limit, pass: false }]);
  assistant.end("fold");
  assistant.begin("fold", "direct-edits");
  const editSpeed = {
    operation: "updateEquation",
    region: speed,
    text: "speed = 3 m/s",
  };
  assert.equal(propose(editSpeed).status, "applied");
  assert.equal(project(session.state).solved.values.get("power").value, 72);
  assert.equal(inspect()[0].folded, true);
  assert.deepEqual(inspect()[0].checks, [{ id: limit, pass: true }]);
  session.undo();
  assert.deepEqual(inspect()[0].checks, [{ id: limit, pass: false }]);
  const foldedDocument = session.document;
  assert.throws(
    () =>
      propose({
        operation: "groupObjects",
        members: [id, speed],
        name: "Invalid parent and child",
        layout: "row",
      }),
    /one working scope/,
  );
  assert.equal(session.document, foldedDocument);
  assert.throws(() => propose(toggle(id, "false")), /true or false/);
  assert.throws(() => propose(toggle(id, false), toggle(speed, true)));
  assert.equal(session.document, foldedDocument);
  assert.equal(inspect()[0].folded, true);
  const key = semanticKey(session.state);
  assert.equal(propose(toggle(id, false)).status, "applied");
  assert.equal(inspect()[0].folded, false);
  assert.equal(semanticKey(session.state), key);
  session.undo();
  assert.equal(inspect()[0].folded, true);
  const outer = propose(
    {
      ...create,
      name: "Drive assembly",
      members: [id, force],
      folded: false,
      as: "assembly",
    },
    toggle("$assembly", true),
  );
  assert.equal(outer.status, "applied");
  const [child, parent] = inspect();
  assert.equal(child.parent, parent.id);
  assert.equal(parent.folded, true);
  assert.throws(() => propose({ ...create, members: [speed, limit] }));
  session.undo();
  assert.deepEqual(
    inspect().map((m) => m.id),
    [id],
  );
  assert.equal(inspect()[0].parent, null);
  const make = (text, as) => ({ operation: "createEquation", text, as });
  assert.equal(
    propose(
      make("length = 3 m", "length"),
      make("area = length^2", "area"),
      {
        ...create,
        name: "Square",
        members: ["$length", "$area"],
        inputs: ["$length"],
        outputs: ["$area"],
        as: "square",
      },
      toggle("$square", false),
    ).status,
    "applied",
  );
  const square = inspect()[1];
  assert.equal(square.folded, false);
  assert.deepEqual(square.members, [...square.inputs, ...square.outputs]);
  session.undo();
  assert.equal(inspect().length, 1);
  assert.equal(project(session.state).solved.values.has("area"), false);
  console.log(
    "Worksheet model folding: capability discovery, reviewed boundaries, live checks, nesting, aliases, stale proposals, invalid batches, native files and Undo pass.",
  );
} finally {
  assistant.end("fold");
  assistant.close();
  session.dispose();
}
