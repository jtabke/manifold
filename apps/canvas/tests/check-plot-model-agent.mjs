import assert from "node:assert/strict";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { RegionSession, project } from "../src/regions/document.ts";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
assistant.begin("curve");
const call = (name, args = {}) => assistant.tool("curve", name, args);
const batch = (...edits) => ({
  expectedDocumentId: session.document.id,
  edits,
});
const propose = (...edits) =>
  call("prepare_edit", {
    explanation: "Show the live response and preserve shared definitions.",
    batch: batch(...edits),
  });
const operation = "createModelFromPlot";
const inspect = (args = {}) => call("inspect_canvas", args);
try {
  const discovery = call("capabilities");
  assert.match(discovery.canvas.plotModel, /createModelFromPlot/);
  assert.match(discovery.canvas.modelControls, /updateEquation/);
  const schema = discovery.editSchema.properties.edits.items.oneOf.find(
    (s) => s.properties.operation.const === operation,
  );
  assert.deepEqual(schema.required, ["operation", "plot"]);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.name.maxLength, 80);
  const queries = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema
    .properties;
  assert.deepEqual(queries.plotModel.required, ["plot"]);
  assert.deepEqual(queries.modelControls.required, ["model"]);
  assert.equal(queries.plotModel.additionalProperties, false);
  assert.equal(queries.modelControls.additionalProperties, false);
  const [width, gap, span, check, other] = [
    "width = 30 mm",
    "gap = 4 mm",
    "span = 2*width + gap",
    "span <= 65 mm",
    "other = 4*gap",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const plot = session.addPlot(span, width);
  const initial = session.document,
    page = session.state;
  const preview = { plotModel: { plot } };
  const plan = inspect(preview).plotModel;
  assert.equal(plan.plot, plot);
  assert.ok(plan.members.includes(plot));
  assert.ok(plan.equations.includes(span));
  assert.ok(plan.checks.includes(check));
  assert.ok(plan.shared.includes(gap));
  assert.ok(!plan.members.includes(gap));
  assert.ok(!plan.members.includes(other));
  assert.equal(plan.exploreInput, width);
  assert.equal(plan.primaryOutput, span);
  assert.ok(plan.requiredInputs.includes(width));
  assert.ok(plan.requiredOutputs.includes(span));
  assert.deepEqual(plan, session.planModelFromPlot(plot));
  for (const invalid of [
    { plotModel: null },
    { plotModel: {} },
    { plotModel: { plot: width } },
    { plotModel: { plot, apply: true } },
    { modelControls: null },
    { modelControls: { model: plot } },
  ])
    assert.throws(() => inspect(invalid));
  const at = { x: 91, y: 213 };
  const convert = {
    operation,
    plot,
    as: "scale",
    name: "Length",
    inputs: plan.inputs,
    outputs: plan.outputs,
    at,
  };
  const update = {
    operation: "updateEquation",
    region: width,
    text: "width = 32 mm",
  };
  for (const fields of [
    { plot: "$missing" },
    { plot: width },
    { name: " " },
    { name: 7 },
    { name: "a".repeat(81) },
    { at: { x: 0, y: 1e7 } },
    { inputs: null },
    { inputs: [] },
    { inputs: [width, width] },
    { outputs: [gap] },
    { outputs: [] },
    { members: plan.members },
    { folded: false },
  ])
    assert.throws(
      () => propose(update, { ...convert, ...fields }),
      Error,
      JSON.stringify(fields),
    );
  assert.equal(session.document, initial);
  const proposal = propose(convert);
  const stale = propose(convert);
  assert.equal(proposal.status, "pending");
  assert.equal(session.document, initial);
  const model = proposal.diff.canvas.worksheetModels[0].after;
  assert.equal(model.name, "Length");
  assert.equal(model.folded, true);
  assert.deepEqual(model.appearance.exterior, {
    kind: "response",
    source: plot,
  });
  assert.equal(model.appearance.exploreInput, width);
  assert.equal(model.primaryOutput, span);
  assert.deepEqual(model.members, plan.members);
  assistant.apply(proposal.id);
  assert.throws(() => assistant.apply(stale.id), /stale/);
  assert.deepEqual(inspect().objects.find((o) => o.id === model.id).at, at);
  assert.deepEqual(inspect().worksheetModels, [model]);
  assert.equal(project(session.state).bindings[other].gap, gap);
  const controls = { modelControls: { model: model.id } };
  const first = inspect({ ...controls, limit: 1 }).modelControls;
  assert.deepEqual(first.pagination, {
    offset: 0,
    limit: 1,
    total: 2,
    hasMore: true,
  });
  const input = first.items[0];
  assert.equal(input.input, width);
  assert.equal(input.source, "plot");
  assert.equal(input.unit, "mm");
  assert.equal(input.value, 30);
  assert.ok(input.low < input.high && input.step > 0);
  const second = inspect({ ...controls, limit: 1, offset: 1 }).modelControls;
  assert.equal(second.items[0].input, gap);
  assert.equal(second.items[0].source, "variation");
  assert.equal(second.pagination.hasMore, false);
  assert.throws(() =>
    inspect({ modelControls: { model: model.id, value: 999 } }),
  );
  const change = propose(update);
  assistant.apply(change.id);
  assert.equal(inspect(controls).modelControls.items[0].value, 32);
  assert.deepEqual(inspect().worksheetModels[0].checks, [
    { id: check, pass: false },
  ]);
  session.undo();
  assert.deepEqual(inspect().worksheetModels, [model]);
  session.undo();
  assert.deepEqual(session.state, page);
  assistant.end("curve");
  const mcp = createMcpCanvas(
    session,
    { read: () => ({}) },
    { inspect: () => ({}) },
    { scope: "edit" },
  );
  try {
    const read = (args) => mcp.call("read", "inspect_canvas", args);
    const edit = (operationId, ...edits) =>
      mcp.call("edit", "edit_canvas", {
        operationId,
        expectedSessionId: mcp.state().sessionId,
        batch: batch(...edits),
      });
    assert.deepEqual((await read(preview)).plotModel, plan);
    const before = session.document;
    await assert.rejects(
      edit("reject-ports", update, { ...convert, outputs: [width] }),
    );
    assert.equal(session.document, before);
    const row = (as, text) => ({ operation: "createEquation", as, text });
    const result = await edit(
      "wrap-plot",
      row("input", "length = 7 m"),
      row("output", "result = 3*length"),
      {
        operation: "createPlot",
        as: "curve",
        input: "$input",
        output: "$output",
      },
      {
        operation,
        plot: "$curve",
        as: "response",
        inputs: ["$input"],
        outputs: ["$output"],
      },
      {
        operation: "setWorksheetModelAppearance",
        model: "$response",
        icon: "scale",
      },
    );
    const ids = result.result.aliases;
    const accepted = await read({ modelControls: { model: ids.response } });
    assert.equal(accepted.worksheetModels[0].id, ids.response);
    assert.equal(accepted.worksheetModels[0].appearance.icon, "scale");
    assert.equal(
      accepted.worksheetModels[0].appearance.exterior.source,
      ids.curve,
    );
    assert.equal(accepted.modelControls.items[0].value, 7);
    assert.equal(accepted.modelControls.items[0].input, ids.input);
    const tuning = { modelControls: { model: ids.response } };
    await assert.rejects(
      read({ modelControls: { model: ids.response, value: 8 } }),
    );
    await edit("tune", {
      operation: "updateEquation",
      region: ids.input,
      text: "length = 8 m",
    });
    assert.equal((await read(tuning)).modelControls.items[0].value, 8);
    session.undo();
    assert.deepEqual(
      (await read(tuning)).modelControls,
      accepted.modelControls,
    );
    session.undo();
    assert.deepEqual(session.state, page);
  } finally {
    mcp.close();
  }
  console.log(
    "Plot model preview, reviewed creation, sliders, aliases, invalid edits, stale proposals, Undo and MCP passed.",
  );
} finally {
  assistant.close();
  session.dispose();
}
