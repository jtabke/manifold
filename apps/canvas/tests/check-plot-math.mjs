import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import {
  RegionSession,
  project,
  semanticKey,
} from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { plotMath } from "../src/regions/plotMath.ts";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
assistant.begin("math", "direct-edits");
const call = (tool, args = {}) => assistant.tool("math", tool, args);
const edit = (...edits) =>
  call("prepare_edit", {
    explanation: "Arrange the worksheet around its live response.",
    batch: { expectedDocumentId: session.document.id, edits },
  });
const fold = (plot, folded = true) => ({
  operation: "setPlotMathFolded",
  plot,
  folded,
});
try {
  const capabilities = call("capabilities");
  assert.ok(
    capabilities.editSchema.properties.edits.items.oneOf.some(
      (s) =>
        s.properties.operation.const === "setPlotMathFolded" &&
        s.properties.folded.type === "boolean",
    ),
  );
  const lines = [
    "x = 3 m",
    "a = 2*x",
    "b = a + x",
    "c = 4*x",
    "other = x^2",
    "b <= 12 m",
  ];
  const ids = lines.map((line) => {
    const id = session.create();
    assert.ok(session.write(id, line).ok);
    return id;
  });
  const [x, a, b, c] = ids;
  const before = session.state;
  assert.equal(
    edit(
      {
        operation: "createPlot",
        input: x,
        output: b,
        extraOutputs: [c],
        as: "response",
      },
      fold("$response"),
    ).status,
    "applied",
  );
  const id = call("inspect_canvas").plots[0].id;
  const inspect = () => call("inspect_plot", { id }).math;
  assert.deepEqual(inspect(), {
    folded: true,
    equationIds: [b, a, c],
    hiddenIds: [b, a, c],
  });
  const saved = session.state;
  assert.deepEqual(saved.regions, before.regions);
  assert.equal(project(saved).solved.values.get("b").value, 9);
  assert.deepEqual(
    (await decodeWorkspace(archive(session.native()))).page.plots,
    saved.plots,
  );
  session.undo();
  assert.deepEqual(session.state, before);
  session.redo();
  const key = semanticKey(session.state);
  assert.throws(() => edit(fold(id, "no")), /true or false/);
  assert.throws(
    () => edit(fold(id, false), fold(a)),
    /existing worksheet plot/,
  );
  assert.equal(inspect().folded, true);
  edit(fold(id, false));
  assert.equal(semanticKey(session.state), key);
  assert.deepEqual(inspect().hiddenIds, []);
  session.undo();
  const shared = session.addPlot(a, x);
  assert.deepEqual(inspect().hiddenIds, [b, c]);
  session.setPlotOutputs(id, []);
  assert.deepEqual(inspect().hiddenIds, [b]);
  session.deletePlot(shared);
  assert.deepEqual(inspect().hiddenIds, [b, a]);
  const scene = {
    ...session.scene,
    groups: [{ id: "g", name: "Manual group", members: [a, x], layout: "row" }],
  };
  assert.deepEqual([...plotMath(session.state, scene).folded], [b]);
  assert.ok(session.write(a, "a = missing*x").ok);
  assert.deepEqual(inspect().hiddenIds, []);
  session.deletePlot(id);
  assert.equal(plotMath(session.state, session.scene).folded.size, 0);
  console.log(
    "Plot math: agent discovery, atomic folding, shared dependencies, invalidation, Undo and native files pass.",
  );
} finally {
  assistant.end("math");
  assistant.close();
  session.dispose();
}
