import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import {
  RegionSession,
  positions,
  semanticKey,
} from "../src/regions/document.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";

const session = new RegionSession();
let viewportWidth = 1800;
const attention = () => ({
  viewport: {
    width: viewportWidth,
    height: 850,
    zoom: 1,
    scroll: { x: 0, y: 0 },
  },
  frames: [],
});
const assistant = createCanvasAssistant(session, attention);
assistant.begin("arrange");
const call = (name, args = {}) => assistant.tool("arrange", name, args);
const organize = (options = {}) => ({
  operation: "organizeWorkspace",
  ...options,
});
const prepare = (...edits) =>
  call("prepare_edit", {
    explanation: "Arrange the calculation, preserving manual placements.",
    batch: { expectedDocumentId: session.document.id, edits },
  });
const preview = (layout = {}, options = {}) =>
  call("inspect_canvas", { layout, ...options }).layout;
const equation = (text, as) => ({ operation: "createEquation", text, as });
try {
  const capabilities = call("capabilities");
  const schema = capabilities.editSchema.properties.edits.items.oneOf;
  const operation = schema.find(
    (s) => s.properties.operation.const === "organizeWorkspace",
  );
  assert.deepEqual(operation.required, ["operation"]);
  assert.match(capabilities.canvas.layout, /organizeWorkspace/);
  const inspect = mcpTools.find((tool) => tool.name === "inspect_canvas");
  assert.deepEqual(
    inspect.inputSchema.properties.layout.properties.width,
    operation.properties.width,
  );
  assert.equal(
    inspect.inputSchema.properties.layout.additionalProperties,
    false,
  );
  const add = (text, at) => {
    const id = session.create(at);
    assert.ok(session.write(id, text).ok);
    return id;
  };
  const input = add("force = 24 N");
  const speed = add("speed = 3 m/s");
  const result = add("power = force*speed");
  const check = add("power <= 75 W");
  const plot = session.addPlot(result, speed);
  const fixed = add("Manual note", { x: -600, y: 110 });
  const before = session.state;
  const root = session.document;
  const plan = preview();
  assert.equal(session.document, root);
  assert.equal(plan.scope, null);
  assert.ok(plan.moveCount > 0);
  const item = (id) => plan.items.find((item) => item.id === id);
  assert.equal(item(input).role, "input");
  assert.equal(item(check).role, "check");
  assert.equal(item(plot).role, "response");
  assert.equal(item(fixed).fixed, true);
  assert.equal(item(fixed).proposed, null);
  assert.equal(preview({ width: 1200 }).width, 1200);
  const paged = preview({}, { offset: 0, limit: 1 });
  assert.deepEqual(paged.items, [item(input)]);
  assert.equal(paged.moveCount, plan.moveCount);
  for (const options of [
    { width: 319 },
    { width: 5001 },
    { width: "900" },
    { scope: result },
    { scope: null },
    { context: attention() },
    { placements: [] },
  ]) {
    assert.throws(() => preview(options));
    assert.throws(() => prepare(organize(options)));
    assert.equal(session.document, root);
  }
  assert.throws(() => prepare(organize(), organize({ scope: "$unknown" })));
  assert.equal(session.document, root);
  const proposal = prepare(organize());
  assert.equal(proposal.status, "pending");
  assert.equal(session.document, root);
  // A reviewed proposal publishes the exact geometry, even after a viewport resize.
  viewportWidth = 440;
  assert.ok(preview().width < plan.width);
  assistant.apply(proposal.id);
  const committed = positions(session.state);
  for (const { id, proposed } of plan.items) {
    if (proposed) {
      assert.deepEqual(committed[id], proposed);
      assert.deepEqual(
        proposal.diff.canvas.objects.find((c) => c.id === id).after.at,
        proposed,
      );
    }
  }
  assert.deepEqual(committed[fixed], positions(before)[fixed]);
  assert.equal(semanticKey(session.state), semanticKey(before));
  session.undo();
  assert.deepEqual(session.state, before);
  const stale = prepare(organize());
  session.move(fixed, { x: -500, y: 20 });
  assert.throws(() => assistant.apply(stale.id), /stale/);
  session.undo();
  assistant.end("arrange");

  // The live MCP mutation path uses the same viewport as the read-only plan.
  const mcp = createMcpCanvas(
    session,
    { read: () => ({}) },
    { inspect: attention },
    { scope: "edit" },
  );
  try {
    const read = await mcp.call("read", "inspect_canvas", { layout: {} });
    const next = await mcp.call("edit", "edit_canvas", {
      expectedSessionId: mcp.state().sessionId,
      operationId: "arrange-narrow",
      batch: { expectedDocumentId: read.documentId, edits: [organize()] },
    });
    assert.equal(next.documentId, session.document.id);
    for (const { id, proposed } of read.layout.items) {
      if (proposed) assert.deepEqual(positions(session.state)[id], proposed);
    }
    session.undo();
    assert.deepEqual(session.state, before);
  } finally {
    mcp.close();
  }

  assistant.begin("arrange", "direct-edits");
  const created = prepare(
    equation("x = 2 m", "x"),
    equation("distance = 2*x", "distance"),
    {
      operation: "createWorksheetModel",
      name: "Distance",
      members: ["$x", "$distance"],
      inputs: ["$x"],
      outputs: ["$distance"],
      folded: true,
      as: "model",
    },
    organize({ scope: "$model" }),
    organize(),
  );
  assert.equal(created.status, "applied");
  const model = session.state.models[0];
  assert.equal(
    preview().items.find((item) => item.id === model.id).fixed,
    false,
  );
  const inside = preview({ scope: model.id });
  assert.equal(inside.scope, model.id);
  assert.deepEqual(
    inside.items.map((item) => item.id).sort(),
    [...model.members].sort(),
  );
  session.undo();
  assert.deepEqual(session.state, before);
  prepare(
    equation("d = 4 m", "d"),
    equation("z = d*2", "z"),
    { operation: "createPlot", input: "$d", output: "$z", as: "chart" },
    { operation: "setPlotMathFolded", plot: "$chart", folded: true },
    {
      operation: "createDrawing",
      at: { x: 100, y: 120 },
      mark: {
        kind: "rectangle",
        color: "#8b5cf6",
        width: 2,
        points: [
          { x: 0, y: 0, pressure: 1 },
          { x: 100, y: 60, pressure: 1 },
        ],
        text: "",
        start: null,
        end: null,
      },
    },
    organize({ width: 1800 }),
  );
  const chart = session.state.plots.at(-1);
  assert.equal(chart.mathFolded, true);
  const snapshot = call("inspect_canvas", { layout: { width: 1800 } });
  assert.equal(
    snapshot.layout.items.find((item) => item.id === chart.output).folded,
    true,
  );
  const drawing = snapshot.drawings[0];
  const obstacle = snapshot.layout.items.find((item) => item.id === drawing.id);
  assert.equal(obstacle.view, drawing.view);
  assert.equal(obstacle.role, "obstacle");
  assert.equal(obstacle.fixed, true);
  assert.equal(obstacle.proposed, null);
  session.undo();
  assert.deepEqual(session.state, before);
  console.log(
    "Organize workspace: agent schemas, paged plans, exact approval, guarded MCP, aliases, atomicity and Undo pass.",
  );
} finally {
  assistant.end("arrange");
  assistant.close();
  session.dispose();
}
