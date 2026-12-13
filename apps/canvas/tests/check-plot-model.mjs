import assert from "node:assert/strict";
import {
  RegionSession,
  positions,
  project,
  semanticKey,
} from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { modelChecks, modelParent } from "../src/regions/models.ts";

const s = new RegionSession();
const create = (text) => {
  const id = s.create();
  assert.ok(s.write(id, text).ok);
  return id;
};
const group = (...members) =>
  s.setScene((scene) => ({
    ...scene,
    groups: [{ id: "group-review", name: "Review", members, layout: "row" }],
  }));
try {
  const [x, factor, intermediate, y, z, check, downstream, other] = [
    "x = 3 m",
    "factor = 2",
    "a = factor*x",
    "y = 2*a",
    "z = 5*x",
    "y <= 10 m",
    "downstream = y + z",
    "other = 4 m",
  ].map(create);
  const plot = s.addPlot(y, x, [z]);
  s.move(plot, { x: 340, y: 210 });
  const before = s.state;
  const document = s.document;
  const plan = s.planModelFromPlot(plot);
  assert.equal(s.document, document);
  assert.equal(plan.scope, null);
  assert.equal(plan.name, "y vs x");
  assert.deepEqual(plan.members, [x, factor, intermediate, y, z, check, plot]);
  assert.deepEqual(plan.equations, [intermediate, y, z]);
  assert.deepEqual(plan.checks, [check]);
  assert.deepEqual(plan.inputs, [x, factor]);
  assert.deepEqual(plan.outputs, [y, z]);
  assert.deepEqual(plan.requiredInputs, [x]);
  assert.deepEqual(plan.requiredOutputs, [y, z]);
  assert.ok(plan.availableOutputs.includes(intermediate));
  assert.deepEqual(plan.shared, []);
  assert.throws(() => s.planModelFromPlot(other), /existing worksheet plot/);
  for (const options of [
    { id: x },
    { name: " " },
    { name: "n".repeat(81) },
    { inputs: [factor] },
    { inputs: [x, other] },
    { outputs: [z] },
    { outputs: [y] },
    { outputs: [y, z, z] },
    { outputs: [y, z, other] },
    { at: { x: Infinity, y: 10 } },
  ]) {
    assert.throws(() => s.createModelFromPlot(plot, options));
    assert.equal(s.document, document);
  }
  const model = s.createModelFromPlot(plot, {
    name: "  Travel  ",
    inputs: [x],
    outputs: [y, z, intermediate],
  });
  const card = s.state.models[0];
  assert.equal(model, card.id);
  assert.equal(card.name, "Travel");
  assert.deepEqual(card.members, plan.members);
  assert.deepEqual(card.inputs, [x]);
  assert.deepEqual(card.outputs, [y, z, intermediate]);
  assert.deepEqual(card.presentation, {
    folded: true,
    primaryOutput: y,
    exploreInput: x,
    exterior: { kind: "response", source: plot },
  });
  assert.deepEqual(s.state.layout[model], positions(before)[plot]);
  assert.deepEqual(positions(s.state), positions(before));
  assert.equal(semanticKey(s.state), semanticKey(before));
  assert.equal(project(s.state).solved.values.get("downstream").value, 27);
  assert.deepEqual(modelChecks(s.state, card), [{ id: check, pass: false }]);
  assert.deepEqual((await decodeWorkspace(archive(s.native()))).page.models, [
    card,
  ]);
  assert.ok(s.write(x, "x = 2 m").ok);
  assert.deepEqual(modelChecks(s.state, card), [{ id: check, pass: true }]);
  assert.equal(project(s.state).solved.values.get("downstream").value, 18);
  s.undo();
  s.undo();
  assert.deepEqual(s.state, before);
  s.redo();
  assert.deepEqual(s.state.models, [card]);
  s.undo();

  // A limit can have its own inputs. Keep private ones with the response,
  // and continue showing checks even when their bound is unresolved.
  const limit = create("limit = 11 m");
  assert.ok(s.write(check, "y <= limit").ok);
  assert.ok(s.planModelFromPlot(plot).inputs.includes(limit));
  assert.ok(s.write(check, "y <= unknown").ok);
  s.createModelFromPlot(plot);
  assert.deepEqual(modelChecks(s.state, s.state.models[0]), [
    { id: check, pass: null },
  ]);
  s.undo();
  s.undo();
  s.undo();

  // A second response keeps its calculation, including its exclusive ancestors.
  const second = s.addPlot(intermediate, x);
  const shared = s.planModelFromPlot(plot);
  assert.deepEqual(shared.shared, [x, factor, intermediate]);
  assert.deepEqual(shared.requiredInputs, [x, intermediate]);
  assert.deepEqual(shared.members, [y, z, check, plot]);
  assert.throws(() => s.createModelFromPlot(plot, { inputs: [x] }));
  const at = { x: 60, y: 80 };
  const wrapped = s.createModelFromPlot(plot, { at });
  assert.deepEqual(s.state.layout[wrapped], at);
  assert.equal(modelParent(s.state, downstream), undefined);
  assert.equal(modelParent(s.state, second), undefined);
  assert.equal(modelParent(s.state, intermediate), undefined);
  s.undo();
  s.undo();

  // Leave partial upstream groups in place. Groups containing a plotted
  // endpoint must fit as a whole, and complete groups move without edits.
  group(intermediate, other);
  assert.deepEqual(s.planModelFromPlot(plot).shared, [x, factor, intermediate]);
  s.undo();
  group(plot, other);
  const grouped = s.document;
  assert.throws(() => s.planModelFromPlot(plot), /Ungroup/);
  assert.throws(() => s.createModelFromPlot(plot), /Ungroup/);
  assert.equal(s.document, grouped);
  s.undo();
  group(x, factor);
  const scene = s.scene;
  s.createModelFromPlot(plot);
  assert.deepEqual(s.scene, scene);
  s.undo();
  s.undo();

  s.createWorksheetModel({
    id: "model-parent",
    name: "Assembly",
    members: [intermediate, y, z, plot, check],
    inputs: [x, factor],
    outputs: [y, z],
  });
  assert.equal(s.planModelFromPlot(plot).scope, "model-parent");
  const inner = s.createModelFromPlot(plot);
  assert.equal(modelParent(s.state, inner), "model-parent");
  assert.equal(modelParent(s.state, x), undefined);
  assert.equal(modelParent(s.state, plot), inner);
  assert.deepEqual(s.state.models[0].members, [inner]);
  s.undo();
  s.undo();

  s.createWorksheetModel({
    id: "model-split",
    name: "Separate",
    members: [y],
    inputs: [intermediate],
    outputs: [y],
  });
  assert.throws(() => s.planModelFromPlot(plot), /same model scope/);
  s.undo();
  assert.ok(s.write(y, "y = missing*x").ok);
  assert.throws(() => s.createModelFromPlot(plot), /Resolve/);
  assert.equal(s.state.models, undefined);
  console.log(
    "Plot model review, crossing ports, groups, checks, nested ownership, serialization and one-step Undo passed.",
  );
} finally {
  s.dispose();
}
