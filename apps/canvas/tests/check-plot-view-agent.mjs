import assert from "node:assert/strict";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { RegionSession } from "../src/regions/document.ts";
import { createMcpCanvas } from "../src/regions/mcp.ts";

const session = new RegionSession();
const assistant = createCanvasAssistant(session);
try {
  const [supply, resistance, current, power, heat, check] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "heat = 0.9 * power",
    "power <= 24 W",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const dataset = session.importData(
    "heater.csv",
    "Supply [V],Power [W],Current [A]\n12,17.9,1.5\n14,24.6,1.7\n16,32.2,2",
    { x: 600, y: 100 },
  );
  const id = session.addPlot(power, supply);
  assistant.begin("plot");
  const call = (name, args = {}) => assistant.tool("plot", name, args);
  const inspect = (options = {}) => call("inspect_plot", { id, ...options });
  const propose = (...edits) =>
    call("prepare_edit", {
      explanation: "Review the measured and calculated responses.",
      batch: { expectedDocumentId: session.document.id, edits },
    });
  const caps = call("capabilities");
  assert.match(
    caps.canvas.plotSettings,
    /configurePlot.*stacked.*measurements/,
  );
  const schema = caps.editSchema.properties.edits.items.oneOf.find(
    (e) => e.properties.operation.const === "configurePlot",
  );
  assert.deepEqual(schema.required, [
    "operation",
    "plot",
    "extraOutputs",
    "low",
    "high",
    "view",
  ]);
  const viewSchema = schema.properties.view.anyOf.find(
    (v) => v.type === "object",
  );
  assert.equal(viewSchema.additionalProperties, false);
  assert.equal(viewSchema.properties.measurements.additionalProperties, false);
  const tool = mcpTools.find((t) => t.name === "inspect_plot");
  assert.deepEqual(
    tool.inputSchema,
    canvasTools(() => {}).find((t) => t.name === "inspect_plot").parameters,
  );
  assert.equal(tool.inputSchema.properties.limit.maximum, 100);

  assert.equal(
    tool.inputSchema.properties.compareSamples.properties.to.maximum,
    80,
  );
  assert.match(caps.canvas.plotSettings, /compareSamples/);
  const original = session.state;
  const discovered = inspect();
  assert.equal(discovered.settings.view, null);
  assert.equal(discovered.inputUnit, "V");
  assert.equal(discovered.outputUnit, "W");
  assert.deepEqual(
    discovered.outputOptions.items.map((c) => [c.id, c.sharedAxis]),
    [
      [current, false],
      [heat, true],
    ],
  );
  const source = discovered.measurementOptions.items[0];
  assert.equal(source.dataset, dataset);
  assert.equal(source.x[0].index, 0);
  assert.equal(source.y[0].index, 1);
  const measurements = { dataset, xColumn: 0, yColumn: 1 };
  const view = { layout: "stacked", xScale: "log", measurements };
  const configure = {
    operation: "configurePlot",
    plot: id,
    extraOutputs: [current],
    low: 8,
    high: 32,
    view,
  };
  for (const options of [
    { limit: 0 },
    { limit: 101 },
    { offset: -1 },
    { offset: 0.5 },
    { apply: true },
  ]) {
    assert.throws(() => inspect(options));
  }
  for (const patch of [
    { plot: "missing" },
    { plot: "$future" },
    { extraOutputs: [resistance] },
    { extraOutputs: [power] },
    { extraOutputs: [current, current] },
    { low: 0 },
    { low: "8" },
    { high: 1 },
    { extra: true },
    { view: {} },
    { view: null },
    { view: { ...view, xScale: "linear" } },
    { view: { ...view, yRange: [1, 3] } },
    { view: { ...view, script: "run" } },
    { view: { ...view, measurements: { ...measurements, yColumn: 2 } } },
    { view: { ...view, measurements: { ...measurements, xColumn: 1 } } },
    { view: { ...view, measurements: { ...measurements, xColumn: 0.1 } } },
    { view: { ...view, measurements: { ...measurements, extra: 1 } } },
    {
      view: { ...view, measurements: { ...measurements, dataset: "$future" } },
    },
  ])
    assert.throws(() => propose({ ...configure, ...patch }));
  assert.throws(
    () =>
      propose({
        operation: "setPlotOutputs",
        plot: id,
        extraOutputs: [current],
      }),
    /compatible/,
  );
  assert.throws(() => propose(configure, { ...configure, plot: "missing" }));
  assert.equal(session.state, original);

  const preview = propose(configure);
  const [change] = assistantReviewChanges(preview);
  assert.match(change.before, /Auto-fit/);
  assert.match(change.after, /Stacked.*8–32 V.*Log x.*heater.csv/);
  assert.equal(session.state, original);
  assistant.apply(preview.id);
  const accepted = session.document;
  const interval = inspect({ compareSamples: { from: 0, to: 80 } }).interval;
  assert.deepEqual(interval.input, { a: 8, b: 32, delta: 24, unit: "V" });
  assert.deepEqual(
    interval.outputs.map((r) => [r.a, r.b, r.delta, r.slope]),
    [
      [8, 128, 120, 5],
      [1, 4, 3, 0.125],
    ],
  );
  for (const compareSamples of [
    { from: -1, to: 2 },
    { from: 1, to: 81 },
    { from: 0, to: 1.5 },
    { from: 0, to: 0 },
    { from: 0, to: 2, extra: true },
    null,
  ])
    assert.throws(() => inspect({ compareSamples }));
  assert.equal(session.document, accepted);
  const read = inspect({ limit: 1 });
  assert.deepEqual(read.settings, {
    low: 8,
    high: 32,
    extraOutputs: [current],
    view,
  });
  assert.equal(read.fixedRange, true);
  assert.deepEqual(read.settings, call("inspect_canvas").plots[0].settings);
  assert.deepEqual(
    read.series.map((s) => [s.panel, s.visible, s.sampleUnit, s.axisUnit]),
    [
      [0, true, "W", "W"],
      [1, true, "A", "A"],
    ],
  );
  assert.deepEqual(read.checkIds, [check]);
  assert.equal(read.series[0].points.length, 81);
  assert.ok(Math.abs(read.series[1].points[40].x - 16) < 1e-8);
  assert.equal(read.series[0].points[40].pass, false);
  assert.deepEqual(read.measurements.points, [{ row: 1, x: 12, y: 17.9 }]);
  assert.ok(read.measurements.pagination.hasMore);
  assert.ok(read.outputOptions.pagination.hasMore);
  const page = inspect({ offset: 1, limit: 1 });
  assert.equal(page.outputOptions.items[0].id, heat);
  assert.deepEqual(page.measurements.points, [{ row: 2, x: 14, y: 24.6 }]);
  assert.equal(
    call("inspect_canvas", { measurement: { dataset, row: 2 } }).measurement
      .cells[1].raw,
    "24.6",
  );
  session.undo();
  assert.deepEqual(session.state, original);
  session.redo();
  const reset = propose({
    operation: "configurePlot",
    plot: id,
    ...discovered.settings,
  });
  assert.match(assistantReviewChanges(reset)[0].after, /Auto-fit/);
  assistant.apply(reset.id);
  assert.deepEqual(inspect().settings, discovered.settings);
  assert.equal(inspect().measurements, undefined);

  const alias = propose(
    { operation: "createPlot", input: supply, output: power, as: "curve" },
    { ...configure, plot: "$curve" },
  );
  assert.deepEqual(alias.diff.canvas.plots[0].after.view, view);
  assistant.dismiss(alias.id);
  const stale = propose(configure);
  session.setResultDisplayUnit(power, "kW");
  assert.throws(() => assistant.apply(stale.id), /stale/);
  assistant.end("plot");

  const mcp = createMcpCanvas(
    session,
    { read: () => ({}), settle: async () => {}, finish: () => true },
    { inspect: () => ({}) },
    { scope: "edit" },
  );
  const mcpCall = (name, args) => mcp.call(crypto.randomUUID(), name, args);
  const edit = (patch) =>
    mcpCall("edit_canvas", {
      operationId: crypto.randomUUID(),
      expectedSessionId: mcp.state().sessionId,
      batch: {
        expectedDocumentId: session.document.id,
        edits: [{ ...configure, extraOutputs: [heat], ...patch }],
      },
    });
  try {
    await assert.rejects(edit({ view: { yRange: [1, 0] } }));
    await edit({ view: { yRange: [0.001, 0.2], yScale: "log" } });
    const saved = await mcpCall("inspect_plot", { id });
    assert.equal(saved.series[0].sampleUnit, "W");
    assert.equal(saved.series[0].axisUnit, "kW");
    assert.equal(saved.series[1].axisUnit, "kW");
    assert.deepEqual(saved.settings.view.yRange, [0.001, 0.2]);
    assert.equal(saved.series[1].panel, 0);
    const compared = await mcpCall("inspect_plot", {
      id,
      compareSamples: { from: 0, to: 80 },
    });
    assert.equal(compared.interval.outputs[0].unit, "kW");
    assert.equal(compared.interval.outputs[0].delta, 0.12);
    session.setResultDisplayUnit(power, "W");
    assert.deepEqual(inspectViaSession().view.yRange, [1, 200]);
    session.setEquationDisplay(power, { unit: "kW" });
    assert.deepEqual(inspectViaSession().view.yRange, [0.001, 0.2]);
    const wide = session.importData(
      "wide.csv",
      Array.from({ length: 12 }, (_, i) => "col" + i).join(",") +
        ",Supply [V],Power [W]\n" +
        ",".repeat(12) +
        "12,18",
      { x: 600, y: 420 },
    );
    const columns = { dataset: wide, xColumn: 12, yColumn: 13 };
    await edit({ view: { measurements: columns } });
    assert.deepEqual(
      (await mcpCall("inspect_plot", { id })).settings.view.measurements,
      columns,
    );
    await assert.rejects(
      edit({ view: { measurements: { ...columns, yColumn: 14 } } }),
    );
    assert.deepEqual(inspectViaSession().view.measurements, columns);
    function inspectViaSession() {
      return session.state.plots.find((p) => p.id === id);
    }
  } finally {
    mcp.close();
  }
} finally {
  assistant.close();
  session.dispose();
}
console.log(
  "Plot agent discovery, linked mixed units, log samples, measured points, paged reads, validation, review, aliases, Undo and MCP edits passed.",
);
