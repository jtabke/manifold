import assert from "node:assert/strict";
import {
  archive,
  decodeWorkspace,
  makeArtifact,
} from "../src/regions/artifacts.ts";
import {
  RegionSession,
  project,
  semanticKey,
} from "../src/regions/document.ts";
import {
  createResponseView,
  responsePath,
} from "../src/regions/comparisonResponse.ts";
import {
  createWorksheetProjection,
  worksheetProjection,
} from "../src/regions/worksheetProjection.ts";
import {
  plotOutputs,
  scaledResponsePlot,
} from "../src/regions/responsePlot.ts";
import { displayWorksheetValue } from "../src/regions/worksheetDisplayUnit.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";

const session = new RegionSession();
function write(text) {
  const id = session.create();
  assert.ok(session.write(id, text).ok);
  return id;
}
const input = write("length = 20 mm");
const first = write("span = 2*length");
const second = write("reach = 3*length");
const incompatible = write("area = length^2");
const unitless = write("span_in_mm = (2*length)/(1 mm)");
assert.equal(
  displayWorksheetValue(project(session.state).solved.values.get("span_in_mm")),
  "40",
);
assert.throws(
  () => session.setEquationDisplay(unitless, { unit: "mm" }),
  /unitless/,
);
for (const invalid of [
  null,
  { mode: "fixed", digits: 16 },
  { mode: "float", digits: 2 },
]) {
  const broken = structuredClone(session.state);
  broken.numberFormat = invalid;
  assert.throws(() => validateWorkspaceData(broken, []), /archive/);
  delete broken.numberFormat;
  broken.regions[0].numberFormat = invalid;
  assert.throws(() => validateWorkspaceData(broken, []), /archive/);
}
const key = semanticKey(session.state);
const value = project(session.state).solved.values.get("span");
assert.equal(displayWorksheetValue(value), "40 mm");
assert.equal(displayWorksheetValue(value, "µm"), "40000 µm");
const pressure = { value: 6894.757293168361, dimension: [1, -1, -2, 0] };
assert.equal(displayWorksheetValue(pressure, "psi"), "1 psi");
assert.equal(displayWorksheetValue(pressure, "kPa"), "6.895 kPa");
assert.equal(
  displayWorksheetValue({ value: 0.000001, dimension: [1, 0, 0, 0] }, "mg"),
  "1 mg",
);
assert.throws(() => session.setResultDisplayUnit(first, "s"), /compatible/);
assert.throws(
  () => session.setResultDisplayUnit(first, "length"),
  /supported units/,
);
session.setResultDisplayUnit(first, "mm");
assert.equal(displayWorksheetValue(value, "mm"), "40 mm");
assert.equal(
  displayWorksheetValue(value, "s"),
  "40 mm",
  "an old incompatible preference falls back",
);
assert.equal(semanticKey(session.state), key);
assert.equal(project(session.state).solved.values.get("span"), value);
assert.equal(
  session.state.regions.find((r) => r.id === first).text,
  "span = 2*length",
);

const plotId = session.addPlot(first, input);
assert.throws(
  () => session.setPlotOutputs(plotId, [incompatible]),
  /compatible/,
);
assert.throws(
  () => session.setPlotOutputs(plotId, [second, second]),
  /distinct/,
);
session.setPlotOutputs(plotId, [second]);
assert.throws(
  () => session.deleteRegions([second]),
  (failure) =>
    failure.name === "DeletionBlocked" &&
    failure.blockers.some(
      (blocker) =>
        blocker.id === plotId && blocker.kind === "Live response plot",
    ),
);
const original = session.state;
const plot = session.state.plots[0];
assert.equal(scaledResponsePlot(session.state, plot), plot);
assert.ok(session.write(input, "length = 200 mm").ok);
const domain = scaledResponsePlot(session.state, plot);
assert.equal(domain.low, plot.low);
assert.ok(domain.high > 0.2);
assert.deepEqual(
  session.state.plots[0],
  plot,
  "autoscale does not change the saved range",
);
const worksheet = createWorksheetProjection();
const lines = worksheet.sweep(session.state, {
  ...domain,
  outputs: plotOutputs(plot),
});
assert.equal(lines.length, 2);
assert.equal(lines[0].points.length, 81);
assert.equal(lines[1].points[80].y, 3 * domain.high);
assert.equal(
  worksheet.diagnostics().curveSamples,
  81,
  "outputs share a single sweep",
);

// Compare a proposed worksheet without changing the accepted page or its plot.
const readResponse = createResponseView();
const compare = (proposal) =>
  readResponse(original, plot, [original.active], proposal);
const movedInput = compare(session.state);
assert.equal(movedInput.domain.high, domain.high);
assert.equal(movedInput.overlays.length, 2);
assert.equal(movedInput.overlays[0].x, 0.2);
assert.equal(movedInput.overlays[0].y, 0.4);
assert.deepEqual(movedInput.overlays[0].points, movedInput.series[0].points);
const changed = (id, text) => ({
  ...original,
  regions: original.regions.map((r) => (r.id === id ? { ...r, text } : r)),
});
const larger = changed(first, "span = 12*length");
const shifted = compare(larger);
assert.deepEqual(
  shifted.overlays.map((l) => l.id),
  [first],
);
assert.equal(shifted.overlays[0].points[80].y, 12 * plot.high);
assert.equal(Math.max(...shifted.values), 12 * plot.high);
assert.equal(shifted.series[0].points[80].y, 2 * plot.high);
const samples = worksheetProjection.diagnostics().curveSamples;
compare(larger);
assert.equal(worksheetProjection.diagnostics().curveSamples, samples);
assert.deepEqual(compare(original).overlays, []);
assert.deepEqual(
  compare(changed(incompatible, "area = 2*length^2")).overlays,
  [],
);
assert.deepEqual(compare(changed(first, "span = length^2")).overlays, []);
assert.deepEqual(compare(changed(input, "length = 30 s")).overlays, []);
assert.deepEqual(compare({ ...larger, plots: [] }).overlays, []);
assert.deepEqual(compare(undefined).domain, plot);
assert.equal(
  responsePath(
    [{ x: 0, y: 1 }, { x: 1 }, { x: 2, y: 3 }],
    "y",
    (x) => x,
    (y) => y,
  ),
  "M0,1  M2,3",
);
const decoded = await decodeWorkspace(archive(session.native()));
assert.equal(
  decoded.page.regions.find((r) => r.id === first).displayUnit,
  "mm",
);
assert.deepEqual(decoded.page.plots[0].extraOutputs, [second]);
session.setPlotOutputs(plotId, []);
assert.equal(session.state.plots[0].extraOutputs, undefined);
session.undo();
assert.deepEqual(session.state.plots[0].extraOutputs, [second]);
session.setResultDisplayUnit(first, "");
assert.equal(
  session.state.regions.find((r) => r.id === first).displayUnit,
  undefined,
);
session.setPlotOutputs(plotId, []);
const redundant = session.addPlot(second, input);
session.arrange({
  [plotId]: { x: 600, y: 200 },
  [redundant]: { x: 1200, y: 200 },
});
const group = {
  id: "group-plot-pair",
  name: "Responses",
  members: [plotId, redundant, input],
  layout: "row",
};
const tool = {
  id: "tool-plot-detail",
  object: redundant,
  editor: "response",
  at: { x: 400, y: 300 },
  width: 400,
  height: 300,
};
session.setScene((scene) => ({
  ...scene,
  groups: [group],
  tools: [tool],
  viewpoints: [
    {
      id: "viewpoint-plot-pair",
      name: "Both plots",
      camera: { x: 0, y: 0, zoom: 1 },
      positions: {
        [plotId]: { x: 600, y: 200 },
        [redundant]: { x: 1200, y: 200 },
      },
      groups: [group],
      tools: [tool],
    },
  ],
}));
const assistant = createCanvasAssistant(session);
const batch = (edits) => ({
  explanation: "Consolidate the response plots without changing equations.",
  batch: { expectedDocumentId: session.document.id, edits },
});
try {
  const before = session.state;
  const beforeScene = session.scene;
  assistant.begin("plot-review");
  const call = (name, args) => assistant.tool("plot-review", name, args);
  const schema = call("capabilities", {}).editSchema.properties.edits.items
    .oneOf;
  for (const operation of [
    "updateEquation",
    "createPlot",
    "setPlotOutputs",
    "setPlotLineColor",
    "deletePlot",
    "deleteObjects",
    "setResultDisplayUnit",
    "setEquationDisplay",
  ])
    assert.ok(
      schema.some((edit) => edit.properties.operation.const === operation),
    );
  assert.throws(
    () =>
      call(
        "prepare_edit",
        batch([
          {
            operation: "setPlotOutputs",
            plot: plotId,
            extraOutputs: [incompatible],
          },
          { operation: "deletePlot", plot: redundant },
        ]),
      ),
    /compatible/,
  );
  assert.throws(
    () =>
      call(
        "prepare_edit",
        batch([
          { operation: "setPlotOutputs", plot: plotId, extraOutputs: [second] },
          { operation: "deletePlot", plot: input },
        ]),
      ),
    /existing worksheet plot/,
  );
  for (const [output, color, message] of [
    [input, "#ffaaee", /output on this plot/],
    [first, "var(--canvas-bg)", /six-digit hex/],
  ])
    assert.throws(
      () =>
        call(
          "prepare_edit",
          batch([
            { operation: "setPlotLineColor", plot: plotId, output, color },
          ]),
        ),
      message,
    );
  const displaySchema = schema.find(
    (edit) => edit.properties.operation.const === "setEquationDisplay",
  ).properties;
  assert.ok(displaySchema.numberFormat && displaySchema.worksheetFormat);
  assert.ok(displaySchema.mode.enum.includes("expanded"));
  assert.ok(displaySchema.mode.enum.includes("formula"));
  const numberFormat = { mode: "fixed", digits: 0 };
  const worksheetFormat = { mode: "engineering", digits: 6 };
  for (const [region, fields, message] of [
    [first, { numberFormat: { mode: "fixed", digits: -1 } }, /number format/],
    [first, { numberFormat: { mode: "fixed", digits: 1.5 } }, /number format/],
    [
      first,
      { worksheetFormat: { mode: "scientific", digits: 0 } },
      /number format/,
    ],
    [
      first,
      { worksheetFormat: { mode: "significant", digits: 16 } },
      /number format/,
    ],
    [
      first,
      { numberFormat: { ...numberFormat, extra: true } },
      /number format/,
    ],
    [first, { width: 119 }, /width/],
    [first, { mode: "hidden" }, /display mode/],
    [unitless, { unit: "mm", width: 720 }, /unitless/],
    [first, {}, /Specify an equation display change/],
  ]) {
    assert.throws(
      () =>
        call(
          "prepare_edit",
          batch([{ operation: "setEquationDisplay", region, ...fields }]),
        ),
      message,
    );
  }
  assert.deepEqual(session.state, before);
  const proposal = call(
    "prepare_edit",
    batch([
      { operation: "setPlotOutputs", plot: plotId, extraOutputs: [second] },
      {
        operation: "setEquationDisplay",
        region: first,
        mode: "name-value",
        numberFormat,
        worksheetFormat,
        width: 720,
        unit: "mm",
      },
      { operation: "setEquationDisplay", region: second, mode: "expanded" },
      { operation: "setEquationDisplay", region: unitless, mode: "formula" },
      {
        operation: "setPlotLineColor",
        plot: plotId,
        output: second,
        color: "#EA719E",
      },
      { operation: "deletePlot", plot: redundant },
    ]),
  );
  assert.equal(proposal.status, "pending");
  assert.equal(
    proposal.diff.regions.find((change) => change.id === first).after
      .displayUnit,
    "mm",
  );
  assert.deepEqual(
    proposal.diff.canvas.plots.find((change) => change.id === plotId).after
      .extraOutputs,
    [second],
  );
  assert.equal(
    proposal.diff.canvas.plots.find((change) => change.id === redundant).after,
    null,
  );
  assert.deepEqual(session.state, before);
  assistant.apply(proposal.id);
  const inspected = call("inspect_workspace", {}).worksheet.regions.find(
    (r) => r.id === first,
  );
  assert.deepEqual(proposal.diff.worksheetFormat, {
    before: null,
    after: worksheetFormat,
  });
  assert.deepEqual(
    call("inspect_workspace", {}).worksheet.numberFormat,
    worksheetFormat,
  );
  assert.deepEqual(inspected.numberFormat, numberFormat);
  const viewOf = (id) =>
    call("inspect_workspace", {}).worksheet.regions.find((r) => r.id === id)
      .equationDisplay;
  assert.equal(viewOf(second), "expanded");
  assert.equal(viewOf(unitless), "formula");
  assert.equal(inspected.equationDisplay, "name-value");
  assert.equal(inspected.equationWidth, 720);
  assert.equal(inspected.displayUnit, "mm");
  assert.deepEqual(
    session.state.plots.map((p) => p.id),
    [plotId],
  );
  assert.deepEqual(session.state.plots[0].at, before.plots[0].at);
  assert.equal(semanticKey(session.state), semanticKey(before));
  assert.deepEqual(session.scene.groups[0].members, [plotId, input]);
  assert.deepEqual(session.scene.viewpoints[0].groups[0].members, [
    plotId,
    input,
  ]);
  assert.equal(
    session.scene.tools.length + session.scene.viewpoints[0].tools.length,
    0,
  );
  assert.equal(session.scene.viewpoints[0].positions[redundant], undefined);
  const inspection = call("inspect_plot", { id: plotId });
  assert.equal(inspection.status, "derived-not-checked");
  assert.equal(inspection.contextId, session.state.active);
  assert.deepEqual(
    inspection.series.map((s) => s.outputId),
    [first, second],
  );
  assert.ok(inspection.series.every((s) => s.visible));
  assert.equal(inspection.series[0].output.displayUnit, "mm");
  assert.equal(inspection.series[1].colorOverride, "#ea719e");
  const savedColor = await decodeWorkspace(archive(session.native()));
  assert.deepEqual(savedColor.page.numberFormat, worksheetFormat);
  assert.deepEqual(
    savedColor.page.regions.find((r) => r.id === first).numberFormat,
    numberFormat,
  );
  assert.deepEqual(savedColor.page.plots[0].lineColors, {
    [second]: "#ea719e",
  });
  assert.ok(inspection.range.high > 0.2);
  assert.equal(inspection.series[1].points.at(-1).y, 3 * inspection.range.high);
  // Agents can review the same what-if change without manipulating a UI slider.
  assert.equal(inspection.input.id, input);
  assert.equal(inspection.input.editable, true);
  const vary = (region) =>
    call("prepare_edit", {
      explanation: "Preview length at 250 mm.",
      batch: {
        expectedDocumentId: inspection.documentId,
        edits: [
          { operation: "updateEquation", region, text: "length := 250 mm" },
        ],
      },
    });
  assert.throws(() => vary(plotId), /region|equation/i);
  const trial = vary(inspection.input.id);
  assert.equal(trial.status, "pending");
  assert.equal(
    trial.diff.regions.find((change) => change.id === first).after.quantity
      .value,
    0.5,
  );
  assert.equal(call("inspect_plot", { id: plotId }).input.quantity.value, 0.2);
  assistant.dismiss(trial.id);
  const defaultOnly = call(
    "prepare_edit",
    batch([
      {
        operation: "setEquationDisplay",
        region: first,
        worksheetFormat: null,
      },
    ]),
  );
  assert.deepEqual(defaultOnly.diff.regions, []);
  assert.deepEqual(defaultOnly.review.changedIds, ["canvas"]);
  assert.deepEqual(defaultOnly.diff.worksheetFormat, {
    before: worksheetFormat,
    after: null,
  });
  assistant.dismiss(defaultOnly.id);
  const reset = call(
    "prepare_edit",
    batch([
      {
        operation: "setEquationDisplay",
        region: first,
        numberFormat: null,
        worksheetFormat: null,
      },
    ]),
  );
  assistant.apply(reset.id);
  const restored = call("inspect_workspace", {}).worksheet;
  assert.equal(restored.numberFormat, undefined);
  assert.equal(
    restored.regions.find((r) => r.id === first).numberFormat,
    undefined,
  );
  session.undo();
  assert.deepEqual(session.state.numberFormat, worksheetFormat);
  assert.deepEqual(
    session.state.regions.find((r) => r.id === first).numberFormat,
    numberFormat,
  );
  assistant.end("plot-review");
  session.undo();
  assert.deepEqual(session.state, before);
  assert.deepEqual(session.scene, beforeScene);

  assistant.begin("plot-direct", "direct-edits");
  const applied = assistant.tool(
    "plot-direct",
    "prepare_edit",
    batch([
      {
        operation: "createPlot",
        input,
        output: first,
        extraOutputs: [second],
        as: "combined",
      },
      {
        operation: "placeObjects",
        placements: [{ id: "$combined", at: { x: 700, y: 330 } }],
      },
      {
        operation: "setPlotLineColor",
        plot: "$combined",
        output: second,
        color: "#ffffff",
      },
    ]),
  );
  assert.equal(applied.status, "applied");
  assert.deepEqual(session.state.plots.at(-1).extraOutputs, [second]);
  const combined = session.state.plots.at(-1);
  assert.deepEqual(combined.at, { x: 700, y: 330 });
  assert.deepEqual(combined.lineColors, { [second]: "#ffffff" });
  assert.equal(
    assistant.tool(
      "plot-direct",
      "prepare_edit",
      batch([
        {
          operation: "setPlotLineColor",
          plot: combined.id,
          output: second,
          color: null,
        },
      ]),
    ).status,
    "applied",
  );
  assert.equal(session.state.plots.at(-1).lineColors, undefined);
  session.undo();
  assert.deepEqual(session.state.plots.at(-1).lineColors, {
    [second]: "#ffffff",
  });
  session.setPlotOutputs(combined.id, []);
  assert.equal(session.state.plots.at(-1).lineColors, undefined);
  session.undo();
  session.undo();
  assert.deepEqual(session.state, before);

  const check = (ids) =>
    assistant.tool("plot-direct", "inspect_canvas", {
      limit: 1,
      deletionIds: ids,
    });
  const artifact = makeArtifact(
    session.state,
    first,
    "plot span vs length from 1 to 30 mm",
  );
  session.setArtifacts([artifact]);
  const withComputed = check([first]);
  assert.equal(withComputed.deletion.canDelete, false);
  const blockers = withComputed.deletion.blockers;
  assert.deepEqual(
    blockers.map(({ id, kind, selectable }) => ({ id, kind, selectable })),
    [
      { id: plotId, kind: "Live response plot", selectable: true },
      { id: artifact.id, kind: "Computed result", selectable: false },
    ],
  );
  assert.deepEqual(blockers[0].sources, [{ id: first, label: "span" }]);
  assert.ok(
    withComputed.references.some(({ label }) => label === blockers[1].label),
  );
  assert.equal(check([first, plotId]).deletion.blockers.length, 1);
  assert.throws(() => check([]), /1–128/);
  session.undo();
  assert.equal(check([first, plotId]).deletion.canDelete, true);

  const board = session.state;
  const apply = (edits) =>
    assistant.tool("plot-direct", "prepare_edit", batch(edits));
  assert.throws(
    () => apply([{ operation: "deleteObjects", ids: [input, plotId] }]),
    /depend/,
  );
  assert.deepEqual(
    session.state,
    board,
    "blocked mixed deletions leave the selected plot intact",
  );
  assert.equal(
    apply([{ operation: "deleteObjects", ids: [plotId, first] }]).status,
    "applied",
  );
  assert.ok(!session.state.regions.some((r) => r.id === first));
  assert.ok(!session.state.plots.some((p) => p.id === plotId));
  session.undo();
  assert.deepEqual(session.state, board);

  const modelInput = write("model_setting = 2 m");
  const modelOutput = write("model_summary = 3 m");
  const model = "deletion-guard-model";
  session.makeModel(
    {
      id: model,
      name: "Deletion guard model",
      members: [modelInput, modelOutput],
      inputs: [modelInput],
      outputs: [modelOutput],
      presentation: { primaryOutput: modelOutput, exploreInput: modelInput },
    },
    { x: 0, y: 0 },
  );
  for (const [id, field] of [
    [modelInput, "Explore input"],
    [modelOutput, "Primary output"],
  ]) {
    const deletion = check([id]).deletion;
    assert.equal(deletion.canDelete, false);
    assert.equal(deletion.blockers[0].id, model);
    assert.equal(deletion.blockers[0].selectable, false);
    assert.ok(deletion.blockers[0].remedy.includes(field));
    assert.throws(
      () => session.deleteRegions([id]),
      (error) =>
        error.name === "DeletionBlocked" && error.blockers[0].id === model,
    );
  }
  session.exposeModel(model, [], []);
  assert.equal(check([modelInput, modelOutput]).deletion.canDelete, true);
} finally {
  assistant.close();
  session.dispose();
}
console.log(
  "Unit preferences, multi-line plot authoring and agent discovery, guarded consolidation, direct and reviewed edits, shared sampling, automatic axes and Undo pass.",
);
