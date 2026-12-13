import assert from "node:assert/strict";
import { RegionSession, semanticKey } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { worksheetDeletionReferences } from "../src/regions/deletionReferences.ts";
import { plotSettings } from "../src/regions/plotView.ts";
import { createResponseView } from "../src/regions/comparisonResponse.ts";
import { scaledResponsePlot } from "../src/regions/responsePlot.ts";
const s = new RegionSession();
try {
  const [input, current, power, other] = [
    "length = 12000 mm",
    "current = 2 * length",
    "power = length * current",
    "unrelated = 7 s",
  ].map((text) => {
    const id = s.create();
    assert.ok(s.write(id, text).ok);
    return id;
  });
  const dataset = s.importData(
    "run.csv",
    "length [m],area [m^2]\n12,18\n16,31",
    { x: 10, y: 10 },
  );
  const id = s.addPlot(power, input);
  const plot = () => s.state.plots.find((p) => p.id === id);
  const original = s.state,
    settings = {
      extraOutputs: [current],
      low: 1000,
      high: 100000,
      view: {
        layout: "stacked",
        xScale: "log",
        measurements: { dataset, xColumn: 0, yColumn: 1 },
      },
    };
  assert.equal(plotSettings(original, plot()).view, null);
  const apply = (v) => s.configurePlot(id, v);
  for (const patch of [
    { low: 0 },
    { low: Infinity },
    { high: 50 },
    { extraOutputs: [other] },
    { extraOutputs: [current, current] },
    { extraOutputs: [power] },
    { view: {} },
    { view: { xScale: "bad" } },
    { view: { layout: "stacked", yRange: [1, 2] } },
    {
      view: {
        layout: "stacked",
        measurements: { dataset, xColumn: 1, yColumn: 0 },
      },
    },
    { view: { layout: "stacked", bogus: 1 } },
  ])
    assert.throws(() => apply({ ...settings, ...patch }));
  assert.equal(s.state, original);
  apply(settings);
  assert.equal(plot().low, 1);
  assert.equal(plot().high, 100);
  assert.deepEqual(plotSettings(s.state, plot()), settings);
  assert.equal(semanticKey(s.state), semanticKey(original));
  assert.equal(
    scaledResponsePlot(s.state, plot(), ["original"], [150]).high,
    100,
  );
  const read = createResponseView();
  const midpoint = (plot) =>
    read(s.state, plot, ["original"]).series[0].points[40].x;
  assert.ok(Math.abs(midpoint(plot()) - 10) < 1e-9);
  assert.equal(midpoint({ ...plot(), view: {} }), 50.5);
  assert.ok(Math.abs(midpoint(plot()) - 10) < 1e-9);
  const saved = s.state;
  assert.deepEqual(
    (await decodeWorkspace(archive(s.native()))).page.plots,
    saved.plots,
  );
  for (const view of [
    null,
    { xScale: "natural" },
    { measurements: { dataset, xColumn: 0, yColumn: 4 } },
    { yRange: [0, 1], yScale: "log" },
  ]) {
    const invalid = structuredClone(saved);
    invalid.plots[0].view = view;
    assert.throws(() => validateWorkspaceData(invalid, []));
  }
  assert.ok(
    worksheetDeletionReferences(saved, [], new Set([dataset])).some(
      (b) => b.id === id,
    ),
  );
  s.undo();
  assert.deepEqual(s.state, original);
  s.redo();
  assert.deepEqual(s.state, saved);
  const model = s.createModelFromPlot(id);
  assert.ok(
    s.state.models.find((m) => m.id === model).outputs.includes(current),
  );
  s.undo();
  apply({ ...settings, view: null, extraOutputs: [] });
  assert.equal(plot().view, undefined);
  assert.equal(
    scaledResponsePlot(s.state, plot(), ["original"], [150]).high > 150,
    true,
  );
} finally {
  s.dispose();
}
console.log(
  "Validated plot configuration, native persistence, model folding, sample spacing, unit conversion and Undo.",
);
