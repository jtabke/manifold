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
const view = {
  title: "Power comparison",
  width: 840,
  height: 560,
  columns: 2,
  panels: [
    { id: "reading", kind: "value", source: power },
    { id: "response", kind: "plot", source: plot },
    { id: "values", kind: "table", query },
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
  const cap = await request("capabilities");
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
    { id, panel: "values", row: 0 },
    { id, panel: "values", row: 5 },
    { id, row: 1 },
    { id, script: "run" },
  ])
    await assert.rejects(inspect(bad));
  const set = (view) => ({ operation: "setLiveView", id, view });
  const valid = set({ ...view, title: "Other title" });
  const accepted = s.state;
  for (const invalid of [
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
    assert.equal(s.state, accepted);
  }
  const stale = propose(valid);
  await apply(set({ ...view, selection: [{ id: dataset, row: 4 }] }));
  assert.throws(() => a.apply(stale.id));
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
  const wide = s.importData(
    "wide.csv",
    [
      Array.from({ length: 14 }, (_, i) => "Col" + i).join(","),
      ...Array.from({ length: 11001 }, (_, i) => ",".repeat(13) + (i + 1)),
    ].join("\n"),
    { x: 705, y: 1900 },
  );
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
  "Live view discovery, review, permissions, aliases, linked rows, recomputation, atomic rejection and Undo pass.",
);
