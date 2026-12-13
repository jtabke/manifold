import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { RegionSession } from "../src/regions/document.ts";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
assistant.begin("views", "direct-edits");
const call = (tool, args = {}) => assistant.tool("views", tool, args);
const edit = (...edits) =>
  call("prepare_edit", {
    explanation: "Revise the plotted worksheet sources.",
    batch: { expectedDocumentId: session.document.id, edits },
  });
try {
  const capabilities = call("capabilities");
  assert.match(capabilities.canvas.plots, /sourceIds.*checkIds/);
  const tool = mcpTools.find((tool) => tool.name === "inspect_plot");
  assert.match(tool.description, /sourceIds.*checkIds/);
  const [x, a, b, c, limitA, limitB, limitC] = [
    "x = 3 m",
    "a = 2*x",
    "b = a + x",
    "c = 3*x",
    "a <= 9 m",
    "b <= 12 m",
    "c <= b",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const id = session.addPlot(b, x);
  session.setPlotMathFolded(id, true);
  const before = session.document;
  const plot = () => call("inspect_plot", { id });
  const rows = () => call("inspect_workspace").worksheet.regions;
  assert.deepEqual(plot().sourceIds, [x, a, b]);
  assert.deepEqual(plot().checkIds, [limitB]);
  assert.equal(plot().series[0].points[40].y, 9);
  assert.equal(rows().find((r) => r.id === limitB).constraint.pass, true);
  assert.throws(() => call("inspect_plot", { id: x }), /Unknown plot/);
  assert.throws(() => call("inspect_plot", { id, tab: "Other" }));
  assert.throws(() =>
    edit({ operation: "updateEquation", region: id, text: "b = x" }),
  );
  assert.equal(session.document, before);
  edit({ operation: "updateEquation", region: a, text: "a = 4*x" });
  assert.equal(plot().math.folded, true);
  assert.equal(plot().series[0].points[40].y, 15);
  assert.equal(rows().find((r) => r.id === limitB).constraint.pass, false);
  edit({ operation: "updateEquation", region: limitB, text: "b <= 18 m" });
  assert.equal(rows().find((r) => r.id === limitB).constraint.pass, true);
  session.undo();
  assert.equal(rows().find((r) => r.id === limitB).constraint.pass, false);
  session.undo();
  session.setPlotOutputs(id, [a, c]);
  assert.deepEqual(plot().sourceIds, [x, a, b, c]);
  assert.deepEqual(plot().checkIds, [limitA, limitB, limitC]);
  assert.equal(plot().series.length, 3);
  console.log(
    "Plot tabs share sources, output checks, samples, guarded edits and Undo with agents.",
  );
} finally {
  assistant.end("views");
  assistant.close();
  session.dispose();
}
