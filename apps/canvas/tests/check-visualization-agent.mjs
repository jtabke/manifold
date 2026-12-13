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
  const [supply, resistance, current, power, ...heat] = [
    "supply = 12 V",
    "resistance = 8 ohm",
    "current = supply / resistance",
    "power = supply * current",
    "a = power * 2",
    "b = power * 3",
    "c = power * 4",
    "d = power * 5",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  assert.ok(session.write(session.create(), "power <= 24 W").ok);
  const dataset = session.importData(
    "run.csv",
    "Label,Supply [V],Power [W]\nA,10,13\nB,12,18\nC,16,32\n" +
      "z".repeat(1000) +
      ",20,50\nE,,",
    { x: 50, y: 550 },
  );
  const id = session.addPlot(power, supply);
  session.saveScenario("High", [{ region: supply, text: "supply = 16 V" }]);
  assistant.begin("viz");
  const call = (name, args = {}) => assistant.tool("viz", name, args);
  const inspect = (options = {}) => call("inspect_plot", { id, ...options });
  const canvas = (options = {}) => call("inspect_canvas", options);
  const chart = (options = {}) =>
    canvas({ csvChart: dataset, ...options }).csvChart;
  const propose = (...edits) =>
    call("prepare_edit", {
      explanation: "Compare designs and source measurements.",
      batch: { expectedDocumentId: session.document.id, edits },
    });
  const caps = call("capabilities");
  const schema = (operation) =>
    caps.editSchema.properties.edits.items.oneOf.find(
      (e) => e.properties.operation.const === operation,
    ).properties;
  const types = (source) =>
    caps.canvas.visualizations[source].map((v) => v.kind).sort();
  assert.deepEqual(types("csv"), [
    "area",
    "bar",
    "histogram",
    "line",
    "scatter",
    "step",
  ]);
  assert.deepEqual(types("worksheet"), [
    "area",
    "designs",
    "line",
    "scatter",
    "step",
  ]);
  assert.match(caps.canvas.csvViews, /setCsvView.*csvChart.*csvBin/);
  assert.match(caps.canvas.plotSettings, /marks.*designs.*scenarioSeries/);
  assert.equal(schema("setCsvView").view.anyOf.length, 3);
  for (const operation of ["configurePlot", "setPlotOutputs", "createPlot"])
    assert.equal(schema(operation).extraOutputs.maxItems, undefined);
  const viewSchema = schema("configurePlot").view.anyOf.find(
    (v) => v.type === "object",
  ).properties;
  assert.equal(viewSchema.designs.const, true);
  assert.deepEqual(
    viewSchema.marks.additionalProperties.enum,
    viewSchema.mark.enum,
  );
  const tool = mcpTools.find((t) => t.name === "inspect_canvas");
  assert.deepEqual(
    tool.inputSchema,
    canvasTools(() => {}).find((t) => t.name === "inspect_canvas").parameters,
  );
  assert.equal(tool.inputSchema.properties.csvBin.minimum, 0);
  assert.equal(tool.inputSchema.properties.csvChart.type, "string");

  const [source] = canvas().datasets;
  assert.equal(source.id, dataset);
  assert.deepEqual(source.headers, ["Label", "Supply [V]", "Power [W]"]);
  assert.equal(source.csvView, null);
  const set = (view) => ({ operation: "setCsvView", dataset, view });
  const bars = set({ kind: "bar", xColumn: 0, yColumn: 2 });
  const histogram = set({ kind: "histogram", xColumn: 1, bins: 2 });
  const original = session.state;
  assert.throws(() => chart());
  assert.throws(() => canvas({ csvBin: 1 }));
  assert.throws(() => canvas({ csvChart: "missing" }));
  assert.throws(() => propose({ ...bars, dataset: power }));
  for (const invalid of [
    { kind: "scatter", xColumn: 0, yColumn: 2 },
    { kind: "line", xColumn: 1, yColumn: 3 },
    { kind: "area", xColumn: 1 },
    { kind: "bar", xColumn: 1, yColumn: 2, bins: 4 },
    { kind: "histogram", xColumn: 2, yColumn: 2 },
    { kind: "histogram", xColumn: 2, bins: 0 },
    { kind: "histogram", xColumn: 2, bins: 10001 },
    { kind: "histogram", xColumn: 1, script: "run" },
    { kind: "unknown", xColumn: 1, yColumn: 2 },
  ])
    assert.throws(() => propose(bars, set(invalid)));
  assert.equal(session.state, original);
  const preview = propose(bars);
  const [review] = assistantReviewChanges(preview);
  assert.equal(review.before, "Table");
  assert.match(review.after, /Bar.*Power.*Label/);
  assert.ok(!JSON.stringify(preview.diff).includes("z".repeat(100)));
  assert.equal(session.state, original);
  assistant.apply(preview.id);
  assert.deepEqual(canvas().datasets[0].csvView, bars.view);
  assert.throws(() => chart({ csvBin: 0 }));
  assert.equal(chart().skipped, 1);
  assert.deepEqual(chart({ limit: 1, offset: 1 }).items, [
    { x: "B", y: 18, row: 2 },
  ]);
  assert.equal(chart().items.at(-1).labelTruncated, true);
  assert.equal(chart().items.at(-1).x.length, 160);
  session.undo();
  assert.deepEqual(session.state, original);
  session.redo();
  for (const kind of ["line", "scatter", "area", "step"]) {
    assistant.apply(propose(set({ kind, xColumn: 1, yColumn: 2 })).id);
    assert.equal(chart().kind, kind);
    assert.deepEqual(chart().items[0], { x: 10, y: 13, row: 1 });
  }
  const hist = propose(histogram);
  assert.match(
    assistantReviewChanges(hist)[0].after,
    /Histogram.*2 bins.*Supply/,
  );
  assistant.apply(hist.id);
  assert.deepEqual(chart().items, [
    { x: 10, end: 15, y: 2 },
    { x: 15, end: 20, y: 2 },
  ]);
  const page = chart({ csvBin: 0, limit: 1 });
  assert.equal(page.pagination.hasMore, true);
  assert.deepEqual(page.binRows.items, [1]);
  assert.equal(page.binRows.pagination.hasMore, true);
  assert.deepEqual(chart({ csvBin: 0, offset: 1, limit: 1 }).binRows.items, [
    2,
  ]);
  assert.deepEqual(chart({ csvBin: 1 }).binRows.items, [3, 4]);
  for (const csvBin of [-1, 0.5, 2, "0", null])
    assert.throws(() => chart({ csvBin }));
  assistant.apply(propose(set(null)).id);
  assert.equal(canvas().datasets[0].csvView, null);
  assert.throws(() => chart());

  const configure = {
    operation: "configurePlot",
    plot: id,
    extraOutputs: [current, ...heat],
    low: 8,
    high: 24,
    view: {
      designs: true,
      mark: "scatter",
      marks: { [power]: "area", [current]: "step" },
    },
  };
  const before = session.state;
  for (const patch of [
    { mark: "bar" },
    { marks: { [resistance]: "line" } },
    { marks: { [current]: "table" } },
    { marks: { $future: "area" } },
    { marks: [] },
    { designs: false },
  ])
    assert.throws(() =>
      propose({ ...configure, view: { ...configure.view, ...patch } }),
    );
  assert.equal(session.state, before);
  const designs = propose(configure);
  assert.match(
    assistantReviewChanges(designs)[0].after,
    /Designs.*Scatter.*Area.*Step/,
  );
  assistant.apply(designs.id);
  const read = inspect({ limit: 1 });
  assert.equal(read.display, "designs");
  assert.deepEqual(read.settings.view, configure.view);
  assert.equal(read.series.length, 1);
  assert.equal(read.series[0].mark, "area");
  assert.equal(read.seriesPagination.total, 6);
  assert.equal(read.scenarioSeries.pagination.hasMore, true);
  assert.deepEqual(
    read.scenarioSeries.items[0].values.map((v) => [v.value, v.pass]),
    [
      [18, true],
      [32, false],
    ],
  );
  const second = inspect({ offset: 1, limit: 1 });
  assert.equal(second.series[0].mark, "step");
  assert.equal(second.scenarioSeries.items[0].unit, "A");
  assert.equal(inspect().series.at(-1).mark, "scatter");
  assert.match(inspect().series.at(-1).color, /^#/);
  session.undo();
  assert.deepEqual(session.state, before);
  const alias = propose(
    { operation: "createEquation", as: "loss", text: "loss = power * 0.1" },
    {
      operation: "createPlot",
      input: supply,
      output: power,
      extraOutputs: heat,
      as: "curve",
    },
    {
      ...configure,
      plot: "$curve",
      extraOutputs: [...heat, "$loss"],
      view: { marks: { $loss: "area" } },
    },
  );
  const created = alias.diff.canvas.plots[0].after;
  assert.equal(created.view.marks[created.extraOutputs.at(-1)], "area");
  assistant.dismiss(alias.id);
  assistant.apply(
    propose({ operation: "setPlotOutputs", plot: id, extraOutputs: heat }).id,
  );
  assert.equal(inspect().series.length, 5);
  assistant.apply(
    propose({ ...configure, extraOutputs: [...heat].reverse(), view: null }).id,
  );
  assert.equal(inspect().series.length, 5);
  assert.equal(inspect().display, "response");
  assistant.end("viz");

  const mcp = createMcpCanvas(
    session,
    { read: () => ({}), settle: async () => {}, finish: () => true },
    { inspect: () => ({}) },
    { scope: "edit" },
  );
  const mcpCall = (name, args) => mcp.call(crypto.randomUUID(), name, args);
  const edit = (...edits) =>
    mcpCall("edit_canvas", {
      operationId: crypto.randomUUID(),
      expectedSessionId: mcp.state().sessionId,
      batch: { expectedDocumentId: session.document.id, edits },
    });
  try {
    await assert.rejects(
      edit(configure, set({ kind: "histogram", xColumn: -1 })),
    );
    assert.equal((await mcpCall("inspect_plot", { id })).display, "response");
    await edit(histogram, configure);
    assert.deepEqual(
      (await mcpCall("inspect_canvas", { csvChart: dataset, csvBin: 1 }))
        .csvChart.binRows.items,
      [3, 4],
    );
    assert.equal(
      (await mcpCall("inspect_plot", { id })).series[1].mark,
      "step",
    );
    session.undo();
    assert.equal(
      (await mcpCall("inspect_canvas", {})).datasets[0].csvView,
      null,
    );
    assert.equal((await mcpCall("inspect_plot", { id })).display, "response");
  } finally {
    mcp.close();
  }
} finally {
  assistant.close();
  session.dispose();
}
console.log(
  "Agent and MCP visualization discovery, edits, source rows, scenario comparisons, review, rollback and Undo verified.",
);
