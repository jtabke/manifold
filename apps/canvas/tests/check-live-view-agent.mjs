import assert from "node:assert/strict";
import { heater } from "./visualization-fixture.mjs";
import { canvasTools } from "../../assistant/src/canvas-tools.mjs";
import { mcpTools } from "../../assistant/src/mcp-tools.mjs";
import { createMcpCanvas } from "../src/regions/mcp.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import {
  assistantFocusObjects,
  assistantFocusStarters,
} from "../src/regions/assistantFocus.ts";

const { session: s, id: plot, dataset, power, resistance } = heater();
const supply = s.state.plots[0].input;
const a = createCanvasAssistant(s);
const owner = (scope) =>
  createMcpCanvas(
    s,
    { read: () => ({}), settle: async () => {}, finish: () => true },
    { inspect: () => ({}) },
    { scope },
  );
const m = owner("edit");
const request = (tool, args = {}) => m.call(crypto.randomUUID(), tool, args);
const batch = (...edits) => ({ expectedDocumentId: s.document.id, edits });
const apply = (...edits) =>
  request("edit_canvas", {
    operationId: crypto.randomUUID(),
    expectedSessionId: m.state().sessionId,
    batch: batch(...edits),
  });
const inspect = async (liveView, page = {}) =>
  (await request("inspect_canvas", { liveView, ...page })).liveView;
const query = {
  source: dataset,
  model: { column: 0, input: supply, output: power },
  derive: [{ name: "Residual", formula: "c1-c2" }],
};
const custom = {
  id: "comparison",
  kind: "custom",
  query,
  visual: {
    layers: [
      { mark: "line", x: 0, y: 2, name: "Predicted" },
      { mark: "point", x: 0, y: 1, color: "#37af99", name: "Measured" },
    ],
  },
};
const goalEdit = { operation: "applyGoal", plot, target: 32, near: 16 };
const goal = async (goal, page = {}) =>
  (await request("inspect_canvas", { goal, ...page })).goal;
const view = {
  title: "Power comparison",
  width: 840,
  height: 560,
  columns: 2,
  panels: [
    { id: "reading", kind: "value", source: power },
    { id: "response", kind: "plot", source: plot },
    { id: "values", kind: "table", query },
    custom,
    { id: "inverse", kind: "goal", source: plot },
    { id: "residuals", kind: "scatter", query, x: 0, y: 3 },
    {
      id: "average",
      kind: "table",
      query: { ...query, group: { by: [], op: "mean", column: 2 } },
    },
  ],
  selection: [{ id: dataset, row: 2 }],
};
const create = {
  operation: "createLiveView",
  view,
  as: "card",
  at: { x: 1240, y: 77 },
};
try {
  const schema = mcpTools.find((t) => t.name === "inspect_canvas").inputSchema;
  assert.deepEqual(
    schema,
    canvasTools(() => {}).find((t) => t.name === "inspect_canvas").parameters,
  );
  assert.deepEqual(schema.properties.liveView.required, ["id"]);
  const coordinatesSchema = schema.properties.liveView.properties.coordinates;
  assert.equal(coordinatesSchema.additionalProperties.type, "number");
  assert.equal(coordinatesSchema.maxProperties, 2);
  assert.deepEqual(schema.properties.goal.required, ["plot"]);
  assert.equal(schema.properties.goal.additionalProperties, false);
  assert.equal(schema.properties.goal.properties.near.type, "number");
  const cap = await request("capabilities");
  assert.match(cap.canvas.goal, /applyGoal/);
  assert.match(cap.canvas.liveViews.custom, /layers/);
  assert.match(cap.canvas.liveViews.workflow, /createLiveView.*setLiveView/);
  assert.match(cap.canvas.liveViews.query, /join/);
  assert.match(
    cap.canvas.liveViews.workflow,
    /preserveSelection.*selectLiveRow/,
  );
  const operation = (name) =>
    cap.editSchema.properties.edits.items.oneOf.find(
      (e) => e.properties.operation.const === name,
    );
  assert.deepEqual(operation("createLiveView").required, ["operation", "view"]);
  assert.deepEqual(operation("applyGoal").required, [
    "operation",
    "plot",
    "target",
    "near",
  ]);
  const panels =
    operation("createLiveView").properties.view.properties.panels.items.oneOf;
  assert.ok(panels.some((p) => p.properties.kind.enum.includes("goal")));
  assert.match(cap.canvas.liveViews.search, /designExplorer/);
  assert.match(cap.canvas.liveViews.search, /coordinates/);
  assert.match(cap.canvas.liveViews.search, /sharedInputs/);
  assert.match(cap.canvas.liveViews.search, /levers/);
  assert.match(cap.canvas.liveViews.search, /deltas/);
  assert.equal(
    schema.properties.liveView.properties.sharedInputs.additionalProperties
      .type,
    "number",
  );
  assert.equal(schema.properties.liveView.properties.levers.type, "boolean");
  assert(
    panels.some(
      (p) => p.properties.kind.enum.includes("search") && p.properties.entry,
    ),
  );
  assert.match(
    cap.canvas.investigations.designExplorer,
    /attention.liveDesign.adjusting/,
  );
  const check = s.state.regions.find((r) => r.text === "power <= 24 W").id;
  const live = {
    inputs: { [supply]: 12, [resistance]: 8 },
    free: [],
    objective: power,
    limits: {},
    stress: false,
    budget: 16,
  };
  const auto = { ...live, free: [resistance] };
  const created = await apply(
    {
      operation: "saveEngineeringProblem",
      as: "study",
      name: "Heater",
      space: {
        variables: [
          { id: supply, low: 8, high: 20, steps: 4 },
          { id: resistance, low: 6, high: 10, steps: 3 },
        ],
        objective: { id: power, mode: "max" },
        requirements: [check],
        cases: [],
      },
    },
    {
      operation: "saveDiscovery",
      as: "origin",
      name: "12 V",
      problem: "$study",
      live: auto,
    },
    {
      operation: "saveDiscovery",
      as: "trial",
      name: "10 V",
      problem: "$study",
      live: { ...live, inputs: { [supply]: 10, [resistance]: 8 } },
      view: {
        order: [resistance, supply],
        focus: { [supply]: { low: 9, high: 15 } },
        parent: { problem: "$study", entry: "$origin", live: auto },
      },
    },
    {
      ...create,
      view: {
        title: "Compare",
        width: 674,
        height: 454,
        columns: 1,
        panels: [
          { id: "trial", kind: "search", source: "$study", entry: "$trial" },
          { id: "auto", kind: "search", source: "$study", entry: "$origin" },
        ],
      },
    },
  );
  const ids = created.result.aliases;
  assert.equal(schema.properties.relatedTo.type, "string");
  assert.match(cap.canvas.relatedTo, /dependents/);
  const trace = async (relatedTo, extra = {}) =>
    (await request("inspect_canvas", { relatedTo, ...extra })).relations;
  const sources = (await trace(ids.card)).items;
  assert(sources.some((row) => row.id === supply && row.role === "source"));
  assert(sources.some((row) => row.id === plot && row.role === "peer"));
  assert(
    (await trace(supply)).items.some(
      (row) => row.id === ids.card && row.role === "dependent",
    ),
  );
  assert.deepEqual(
    (await trace(ids.card, { offset: 1, limit: 1 })).items,
    sources.slice(1, 2),
  );
  await assert.rejects(trace("missing-region"));
  await assert.rejects(trace({ id: plot }));
  const savedSearch = await inspect({ id: ids.card, panel: "trial" });
  assert.equal(savedSearch.search.entry.view.parent.entry, ids.origin);
  assert.equal(savedSearch.search.entry.id, ids.trial);
  const replay = await request(
    savedSearch.inspect.tool,
    savedSearch.inspect.args,
  );
  assert.equal(replay.designExplorer.live.point.scores[0], 12.5);
  assert.equal(
    replay.designExplorer.live.point.cases[0].checks[0].margin,
    11.5,
  );
  const originalState = s.state;
  assert.deepEqual(savedSearch.search.coordinates, {
    [resistance]: 8,
    [supply]: 10,
  });
  const probe = {
    id: ids.card,
    panel: "trial",
    coordinates: { [supply]: 12, [resistance]: 8 },
  };
  const autoProbe = await inspect({
    id: ids.card,
    panel: "auto",
    coordinates: { [supply]: 14 },
  });
  assert.deepEqual(autoProbe.search.coordinates, { [supply]: 14 });
  assert.deepEqual(autoProbe.inspect.args.designExplorer.live, {
    ...auto,
    inputs: { ...auto.inputs, [supply]: 14 },
  });
  await assert.rejects(inspect({ ...probe, panel: "auto" }));
  const linked = await inspect(probe);
  assert.deepEqual(linked.search.coordinates, probe.coordinates);
  assert.deepEqual(linked.search.sharedInputs, probe.coordinates);
  assert.deepEqual(linked.search.entry, savedSearch.search.entry);
  assert.deepEqual(linked.inspect.args.designExplorer.live, live);
  // Cross-axis sharedInputs projects onto the Auto panel even when the source
  // includes resistance (which is Auto on panel "auto").
  const crossLinked = await inspect({
    id: ids.card,
    panel: "auto",
    sharedInputs: linked.search.sharedInputs,
  });
  assert.deepEqual(crossLinked.search.sharedMatch, {
    matchedIds: [supply],
    displayedIds: [supply],
    partial: false,
  });
  assert.equal(crossLinked.inspect.args.designExplorer.live.inputs[supply], 12);
  // Branch deltas and evaluated inverse levers are inspectable on search panels.
  const branched = await apply({
    operation: "branchSearch",
    id: ids.card,
    panel: "trial",
    name: "Wider supply",
    space: {
      variables: [
        { id: supply, low: 8, high: 24, steps: 4 },
        { id: resistance, low: 6, high: 10, steps: 3 },
      ],
      objective: { id: power, mode: "max" },
      requirements: [check],
      cases: [],
    },
    live: {
      ...live,
      inputs: { [supply]: 10, [resistance]: 8 },
      limits: { [power]: 20 },
    },
    as: "widerView",
  });
  const widerId = branched.result.aliases.widerView;
  const widerPanel = s.state.regions.find((r) => r.id === widerId).liveView
    .panels[0].id;
  const widerInspect = await inspect({
    id: widerId,
    panel: widerPanel,
    levers: true,
  });
  assert.ok(
    widerInspect.search.deltas.some(
      (d) => d.kind === "range" && d.inputId === supply,
    ),
  );
  assert.ok(
    widerInspect.search.levers.some(
      (l) => l.match && l.kind === "variable" && l.id === supply,
    ),
  );
  // Reject invalid combinations for sharedInputs and levers.
  await assert.rejects(
    inspect({
      id: ids.card,
      panel: "trial",
      coordinates: probe.coordinates,
      sharedInputs: probe.coordinates,
    }),
  );
  await assert.rejects(
    inspect({ id: ids.card, panel: "trial", sharedInputs: { [supply]: 999 } }),
  );
  await assert.rejects(
    inspect({ id: ids.card, panel: "trial", levers: "yes" }),
  );
  s.undo();
  const linkedReplay = await request(linked.inspect.tool, linked.inspect.args);
  assert.equal(linkedReplay.designExplorer.live.point.scores[0], 18);
  assert.equal(
    linkedReplay.designExplorer.live.point.cases[0].checks[0].margin,
    6,
  );
  const adjust = (limits) =>
    request("inspect_canvas", {
      designExplorer: {
        problem: ids.study,
        live: { ...live, limits },
      },
    });
  const limited = await adjust({ [power]: 19 });
  assert.equal(limited.designExplorer.live.match, false);
  assert.equal(limited.designExplorer.live.point.pass, true);
  await assert.rejects(adjust({ [check]: 0 }));
  for (const coordinates of [
    {},
    null,
    [],
    { [supply]: "11", [resistance]: 8 },
    { [supply]: 16, [resistance]: 8 },
    { [supply]: 7, [resistance]: 8 },
    { [supply]: 12, [power]: 8 },
    { [resistance]: 8 },
  ])
    await assert.rejects(inspect({ ...probe, coordinates }));
  await assert.rejects(inspect({ ...probe, row: 1 }));
  await assert.rejects(
    inspect({ id: ids.card, coordinates: probe.coordinates }),
  );
  assert.equal(s.state, originalState);
  assert.deepEqual(
    await inspect({ id: ids.card, panel: "trial" }),
    savedSearch,
  );
  s.undo();
  const customPanel = panels.find((p) =>
    p.properties.kind.enum.includes("custom"),
  );
  assert.deepEqual(customPanel.required, ["id", "kind", "query", "visual"]);
  assert.equal(customPanel.properties.visual.additionalProperties, false);
  assert.ok(
    customPanel.properties.visual.properties.layers.items.oneOf.some(
      (l) => l.properties.mark.const === "rule",
    ),
  );
  assert.deepEqual(operation("setLiveView").required, [
    "operation",
    "id",
    "view",
  ]);
  assert.equal(
    operation("setLiveView").properties.view.additionalProperties,
    false,
  );
  const initial = s.state;
  a.begin("readonly", "read-only");
  assert.throws(
    () =>
      a.tool("readonly", "prepare_edit", {
        explanation: "Create.",
        batch: batch(create),
      }),
    /Read-only/,
  );
  a.end("readonly");
  const reader = owner("read-only");
  try {
    const preview = await reader.call(crypto.randomUUID(), "inspect_canvas", {
      goal: { plot, target: 32 },
    });
    assert.ok(Math.abs(preview.goal.solutions[0].x - 16) < 1e-8);
    await assert.rejects(
      reader.call(crypto.randomUUID(), "edit_canvas", {
        operationId: crypto.randomUUID(),
        expectedSessionId: reader.state().sessionId,
        batch: batch(goalEdit),
      }),
      { code: "PERMISSION_DENIED" },
    );
    await assert.rejects(
      reader.call(crypto.randomUUID(), "edit_canvas", {
        operationId: crypto.randomUUID(),
        expectedSessionId: reader.state().sessionId,
        batch: batch(create),
      }),
      { code: "PERMISSION_DENIED" },
    );
  } finally {
    reader.close();
  }
  a.begin("review", "reviewed-edits");
  const propose = (...edits) =>
    a.tool("review", "prepare_edit", {
      explanation: "Compare power with observed tests.",
      batch: batch(...edits),
    });
  const proposal = propose(create);
  assert.equal(s.state, initial);
  const review = assistantReviewChanges(proposal).find(
    (c) => c.kind === "live view",
  );
  assert.equal(review.label, view.title);
  assert.match(review.after, /table/);
  assert.match(review.after, /custom.*line.*point/);
  assert.equal(review.before, null);
  a.apply(proposal.id);
  const { id } = (await request("inspect_canvas")).liveViews[0];
  assert.equal(id, review.id);
  const meta = await inspect({ id });
  assert.deepEqual({ ...meta.view, selection: meta.selection.items }, view);
  assert.deepEqual(
    new Set(meta.sourceIds),
    new Set([supply, power, dataset, plot]),
  );
  assert.equal(meta.selectedCount, 1);
  assert.equal(
    (await request("inspect_selection", { ids: [id] })).objects[0].liveView.id,
    id,
  );
  const focus = assistantFocusObjects(s).find((item) => item.id === id);
  assert.equal(focus.label, view.title);
  assert.equal(
    assistantFocusStarters(focus, true)[0].label,
    "Explain this view",
  );
  assert.equal((await inspect({ id, panel: "reading" })).value.value, "18 W");
  assert.equal(
    (await inspect({ id, panel: "response" })).inspect.args.id,
    plot,
  );
  assert.deepEqual((await inspect({ id, panel: "inverse" })).inspect, {
    tool: "inspect_canvas",
    args: { goal: { plot } },
  });
  const projected = await inspect({ id, panel: custom.id });
  assert.deepEqual(
    projected.view.panels.find((p) => p.id === custom.id),
    custom,
  );
  assert.equal(projected.items[1].selected, true);
  assert.equal(projected.items[2].values[1], null);
  assert.equal(projected.items[2].values[2], 21.125);
  assert.deepEqual(projected.items[3].sources, [{ id: dataset, row: 4 }]);
  assert.deepEqual(projected.visual.layers, [
    { mark: "line", includedRows: 4, skippedRows: 0 },
    { mark: "point", includedRows: 3, skippedRows: 1 },
  ]);
  const gap = await inspect({ id, panel: custom.id, row: 3 });
  assert.equal(gap.visual.layers[0].includesRow, true);
  assert.equal(gap.visual.layers[1].includesRow, false);
  const data = await inspect({ id, panel: "values" }, { offset: 1, limit: 2 });
  assert.equal(data.pagination.total, 4);
  assert.equal(data.pagination.hasMore, true);
  assert.equal(data.items[0].selected, true);
  assert.equal(data.items[1].selected, false);
  assert.deepEqual(data.items[0].sources, view.selection);
  assert.ok(Math.abs(data.items[0].values[3] - 0.1) < 1e-10);
  assert.equal(data.items[1].values[3], null);
  assert.equal(data.units[3], "W");
  const group = await inspect({ id, panel: "average" }, { limit: 1 });
  assert.equal(group.items[0].sourceCount, 4);
  assert.equal(group.items[0].sources.length, 1);
  assert.equal(group.items[0].selected, true);
  const lineage = await inspect(
    { id, panel: "average", row: 1 },
    { offset: 3, limit: 1 },
  );
  assert.deepEqual(lineage.sources, [{ id: dataset, row: 4 }]);
  assert.equal(lineage.pagination.hasMore, false);
  for (const bad of [
    { id: power },
    { id, panel: "missing" },
    { id, panel: "reading", row: 1 },
    { id, panel: "reading", coordinates: probe.coordinates },
    { id, panel: "values", coordinates: probe.coordinates },
    { id, panel: "values", row: 0 },
    { id, panel: "values", row: 5 },
    { id, row: 1 },
    { id, script: "run" },
  ])
    await assert.rejects(inspect(bad));
  const set = (view) => ({ operation: "setLiveView", id, view });
  const valid = set({ ...view, title: "Other title" });
  const accepted = s.state;
  const axes = await goal({ plot }, { limit: 2 });
  assert.equal(axes.input, supply);
  assert.equal(axes.output, power);
  assert.equal(axes.currentX, 12);
  assert.equal(axes.currentY, 18);
  assert.equal(axes.inputUnit, "V");
  assert.equal(axes.outputUnit, "W");
  assert.equal(axes.outputScale, 1);
  assert.equal(axes.outputOffset, 0);
  assert.deepEqual([axes.low, axes.high], [8, 20]);
  assert.equal(axes.samples.length, 2);
  assert.ok(axes.pagination.hasMore);
  assert.equal(axes.samples[0].x, 8);
  assert.equal(axes.samples[0].y, 8);
  const preview = await goal({ plot, target: 32 });
  assert.equal(preview.solutions.length, 1);
  assert.equal(preview.currentChecks[0].pass, true);
  assert.equal(preview.previewChecks[0].pass, false);
  assert.equal(preview.previewChecks[0].id, preview.currentChecks[0].id);
  assert.match(preview.solutions[0].text, /supply.*V/);
  assert.ok(Math.abs(preview.solutions[0].y - 32) < 1e-8);
  assert.deepEqual(preview.suggestedEdit, {
    ...goalEdit,
    near: preview.solutions[0].x,
  });
  const outside = await goal({ plot, target: 80 });
  assert.deepEqual(outside.solutions, []);
  assert.equal(outside.suggestedEdit, null);
  assert.equal(outside.previewChecks, null);
  for (const bad of [
    { plot: supply },
    { plot, target: "32" },
    { plot, near: 16 },
    { plot, target: 32, near: null },
    { plot, target: 32, script: "run" },
  ])
    await assert.rejects(goal(bad));
  const plan = propose(preview.suggestedEdit);
  assert.equal(plan.status, "pending");
  assert.ok(plan.canSaveScenario);
  assert.ok(assistantReviewChanges(plan).some((change) => change.failedCheck));
  assert.equal(s.state, accepted);
  a.apply(plan.id);
  assert.equal((await inspect({ id, panel: "reading" })).value.value, "32 W");
  assert.ok(Math.abs((await goal({ plot })).currentX - 16) < 1e-8);
  s.undo();
  assert.deepEqual(s.state, accepted);

  // A newly created plot can target a different branch in the same batch.
  // Its preferred display unit must not change the physical target.
  const pair = await apply(
    { operation: "createPlot", input: supply, output: power, as: "both" },
    {
      operation: "configurePlot",
      plot: "$both",
      low: -20,
      high: 20,
      extraOutputs: [],
      view: {},
    },
    { operation: "setResultDisplayUnit", region: power, unit: "kW" },
    { ...goalEdit, plot: "$both", near: -16 },
  );
  const branch = { plot: pair.result.aliases.both, target: 32 };
  const negative = await goal(branch, { limit: 1 });
  assert.equal(negative.currentX, -16);
  assert.equal(negative.outputScale, 1000);
  assert.equal(negative.outputUnit, "kW");
  assert.equal(negative.pagination.total, 2);
  assert.equal(negative.pagination.hasMore, true);
  assert.equal(negative.solutions[0].x, -16);
  const other = await goal(branch, { offset: 1, limit: 1 });
  assert.equal(other.solutions[0].x, 16);
  assert.equal(other.pagination.hasMore, false);
  const positive = await goal({ ...branch, near: 12 });
  assert.equal(positive.solutions[0].x, 16);
  s.undo();
  assert.deepEqual(s.state, accepted);
  const untouched = s.state;
  await assert.rejects(apply(goalEdit, { ...goalEdit, target: 80 }));
  assert.equal(s.state, untouched);

  const changed = {
    ...custom,
    visual: { ...custom.visual, layers: [...custom.visual.layers].reverse() },
  };
  await apply(
    set({
      ...view,
      panels: view.panels.map((p) => (p === custom ? changed : p)),
    }),
    { operation: "selectLiveRow", id, panel: custom.id, row: 4 },
  );
  assert.equal(
    (await inspect({ id, panel: "values" })).items[3].selected,
    true,
  );
  assert.deepEqual(
    (await inspect({ id })).view.panels.find((p) => p.id === custom.id),
    changed,
  );
  s.undo();
  assert.deepEqual(s.state, accepted);
  const beforeInvalid = s.state;
  for (const invalid of [
    { ...goalEdit, target: 80 },
    { ...goalEdit, plot: dataset },
    { ...goalEdit, near: "16" },
    { ...goalEdit, text: "supply = 1 V" },
    { operation: "applyGoal", plot, target: 32 },
    set({
      ...view,
      panels: [custom, { id: "bad", kind: "goal", source: power }],
    }),
    ...[
      { layers: [] },
      { layers: [{ mark: "line", x: 0, y: 7 }] },
      { layers: [{ mark: "rule", x: 0, y: 1 }] },
      { layers: [{ mark: "point", x: 0, y: 1, color: "url(unsafe)" }] },
      { ...custom.visual, script: "run" },
    ].map((visual) => set({ ...view, panels: [{ ...custom, visual }] })),
    { ...valid, id: power },
    { ...valid, preserveSelection: true },
    { ...valid, preserveSelection: "no" },
    { operation: "selectLiveRow", id, panel: "reading", row: 1 },
    { operation: "selectLiveRow", id, panel: "values", row: 0 },
    { operation: "selectLiveRow", id, panel: "values", row: 5 },
    { operation: "selectLiveRow", id, panel: "values", row: null },
    { operation: "selectLiveRow", id, row: 1 },
    { ...create, scope: power },
    { ...create, extra: true },
    set(null),
    set({ ...view, panels: [null] }),
    set({ ...view, panels: [{ id: "bad", kind: "map", source: plot }] }),
    set({
      ...view,
      panels: [{ id: "bad", kind: "instruments", source: "missing" }],
    }),
    set({
      ...view,
      panels: [
        { id: "bad", kind: "table", query: { source: dataset, script: "run" } },
      ],
    }),
    set({ ...view, script: "run" }),
    set({ ...view, selection: [{ id: dataset, row: 5 }] }),
    set({ ...view, panels: [view.panels[0], view.panels[0]] }),
    set({
      ...view,
      panels: [
        {
          id: "bad",
          kind: "table",
          query: { ...query, model: { ...query.model, output: "$missing" } },
        },
      ],
    }),
    set({
      ...view,
      panels: [
        {
          id: "bad",
          kind: "table",
          query: { ...query, derive: [{ name: "Err", formula: "c0-c1" }] },
        },
      ],
    }),
    set({
      ...view,
      panels: [{ id: "bad", kind: "scatter", query, x: 0, y: 4 }],
    }),
    { operation: "deleteObjects", ids: [dataset] },
  ]) {
    await assert.rejects(apply(valid, invalid));
    assert.equal(s.state, beforeInvalid);
  }
  const stale = propose(valid);
  const staleGoal = propose(goalEdit);
  await apply(set({ ...view, selection: [{ id: dataset, row: 4 }] }));
  assert.throws(() => a.apply(stale.id));
  assert.throws(() => a.apply(staleGoal.id));
  assert.equal(
    (await inspect({ id, panel: "residuals" })).items[3].selected,
    true,
  );
  await apply({
    operation: "updateEquation",
    region: resistance,
    text: "resistance = 4 ohm",
  });
  assert.equal((await inspect({ id, panel: "values" })).items[1].values[2], 36);
  s.undo();
  s.undo();
  assert.deepEqual(s.state, accepted);
  await apply({ operation: "deleteObjects", ids: [id] });
  assert.equal((await request("inspect_canvas")).liveViews.length, 0);
  assert.ok(s.state.regions.some((r) => r.id === power));
  s.undo();
  assert.deepEqual(await inspect({ id }), meta);
  const aliased = { ...query, model: { ...query.model, output: "$half" } };
  const extra = {
    ...view,
    title: "$half",
    panels: [
      { kind: "value", id: "$half", source: "$half" },
      { kind: "table", id: "data", query: aliased },
    ],
  };
  const result = await apply(
    { operation: "createEquation", text: "halfPower = power / 2", as: "half" },
    { ...create, view: { ...view, panels: [], selection: [] } },
    { operation: "setLiveView", id: "$card", view: extra },
  );
  const copy = await inspect({ id: result.result.aliases.card, panel: "data" });
  assert.equal(copy.view.title, "$half");
  assert.equal(copy.view.panels[0].id, "$half");
  assert.equal(copy.view.panels[0].source, result.result.aliases.half);
  assert.equal(copy.items[1].values[2], 9);
  s.undo();
  assert.deepEqual(s.state, accepted);

  const scoped = await apply(
    { operation: "createEquation", text: "distance = 7 m", as: "start" },
    {
      operation: "createEquation",
      text: "doubleDistance = 2 * distance",
      as: "end",
    },
    {
      operation: "createWorksheetModel",
      name: "Motion",
      as: "motion",
      members: ["$start", "$end"],
      inputs: ["$start"],
      outputs: ["$end"],
    },
    {
      ...create,
      scope: "$motion",
      view: {
        ...meta.view,
        panels: [{ id: "result", kind: "value", source: "$end" }],
      },
    },
  );
  const aliases = scoped.result.aliases;
  const model = (await request("inspect_canvas")).worksheetModels.find(
    (v) => v.id === aliases.motion,
  );
  assert.ok(model.members.includes(aliases.card));
  assert.equal(
    (await inspect({ id: aliases.card, panel: "result" })).value.value,
    "14 m",
  );
  s.undo();
  assert.deepEqual(s.state, accepted);

  // An aggregate can exceed the MCP request budget if copied into a batch.
  // Select the projected result row and inspect contributors without resending them.
  const n = 2000;
  const many = s.importData(
    "samples.csv",
    "time [s],power [W]\n" +
      Array.from({ length: n }, (_, i) => i + ",2").join("\n"),
    { x: 100, y: 1100 },
  );
  const grouped = {
    ...meta.view,
    panels: [
      {
        kind: "table",
        id: "summary",
        query: { source: many, group: { by: [], column: 1, op: "sum" } },
      },
    ],
  };
  const groupResult = await apply(
    { ...create, view: grouped },
    { operation: "selectLiveRow", id: "$card", panel: "summary", row: 1 },
  );
  const groupedId = groupResult.result.aliases.card;
  const clearing = propose({
    operation: "selectLiveRow",
    id: groupedId,
    row: null,
  });
  assert.match(assistantReviewChanges(clearing)[0].before, /2000 total/);
  assert.ok(JSON.stringify(clearing).length < 100_000);
  const page = await inspect({ id: groupedId }, { offset: 1998, limit: 2 });
  assert.equal(page.selection.pagination.total, n);
  assert.equal(page.selection.pagination.hasMore, false);
  assert.deepEqual(page.selection.items, [
    { id: many, row: 1999 },
    { id: many, row: 2000 },
  ]);
  assert.equal(Object.hasOwn(page.view, "selection"), false);
  assert.ok(JSON.stringify(page).length < 100_000);
  await apply({
    operation: "setLiveView",
    id: groupedId,
    view: { ...page.view, title: "Total" },
    preserveSelection: true,
  });
  assert.equal((await inspect({ id: groupedId })).selectedCount, n);
  await apply({ operation: "selectLiveRow", id: groupedId, row: null });
  assert.equal((await inspect({ id: groupedId })).selectedCount, 0);
  s.undo();
  assert.equal((await inspect({ id: groupedId })).selectedCount, n);
  const wideCsv = [
    Array.from({ length: 14 }, (_, i) => "Col" + i).join(","),
    ...Array.from(
      { length: 11000 },
      (_, i) => (i.toFixed(6) + ",").repeat(13) + (i + 1),
    ),
    ",".repeat(13) + "11001",
  ].join("\n");
  assert.ok(wideCsv.length > 1_000_000);
  const wide = s.importData("wide.csv", wideCsv, { x: 705, y: 1900 });
  const measurement = { dataset: wide, row: 11001 };
  assert.deepEqual(
    (await request("inspect_canvas", { measurement })).measurement.cells,
    [{ column: "Col13", raw: "11001" }],
  );
  await apply({
    operation: "defineMeasurement",
    ...measurement,
    column: "Col13",
    unit: "W",
    name: "extracted",
    at: { x: 50, y: 1900 },
  });
  assert.equal(s.state.regions.at(-1).source.column, 13);
  assert.equal(s.state.regions.at(-1).source.row, 11000);
  await assert.rejects(
    request("inspect_canvas", { measurement: { ...measurement, row: 11002 } }),
  );
  const { archive, decodeWorkspace } = await import(
    "../src/regions/artifacts.ts"
  );
  const loaded = await decodeWorkspace(archive(s.native()));
  assert.equal(loaded.page.regions.at(-1).source.raw, "11001");
} finally {
  a.close();
  m.close();
  s.dispose();
}
console.log(
  "Agent discovery, reviewed goal solving, inverse branches, layered visuals, linked rows, permissions, atomic rejection and Undo pass.",
);
