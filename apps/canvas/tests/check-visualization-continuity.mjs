import assert from "node:assert/strict";
import { heater } from "./visualization-fixture.mjs";
import { semanticKey } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { scenarioSeries } from "../src/regions/scenarioSeries.ts";
import { csvBinRows, csvChart } from "../src/regions/csvVisualization.ts";
import { plotSettings } from "../src/regions/plotView.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";

const {
  session: s,
  dataset,
  id,
  resistance,
  current,
  power,
  settings,
} = heater();
const assistant = createCanvasAssistant(s);
try {
  const before = s.state;
  const csv = (page) => page.regions.find((r) => r.id === dataset);
  const results = (page) => scenarioSeries(page, page.plots[0]);
  const values = (page) =>
    results(page).map((o) => o.values.map((v) => [v.value, v.pass]));
  assistant.begin("handoff");
  const histogram = { kind: "histogram", xColumn: 1, bins: 2 };
  const designs = { ...settings, view: { ...settings.view, designs: true } };
  const edit = assistant.tool("handoff", "prepare_edit", {
    explanation:
      "Compare design results alongside the measured power distribution.",
    batch: {
      expectedDocumentId: s.document.id,
      edits: [
        { operation: "configurePlot", plot: id, ...designs },
        { operation: "setCsvView", dataset, view: histogram },
      ],
    },
  });
  assert.equal(s.state, before);
  assistant.apply(edit.id);
  const compared = s.state;
  assert.equal(semanticKey(compared), semanticKey(before));
  assert.deepEqual(
    results(compared).map((r) => [r.id, r.unit]),
    [
      [power, "W"],
      [current, "A"],
    ],
  );
  assert.deepEqual(values(compared), [
    [
      [18, true],
      [10.125, true],
      [32, false],
    ],
    [
      [1.5, null],
      [1.125, null],
      [2, null],
    ],
  ]);
  assert.deepEqual(csvBinRows(csv(compared).data, histogram, 0), [1, 2]);
  assert.equal(csvChart(csv(compared).data, histogram).skipped, 1);
  s.undo();
  assert.deepEqual(s.state, before);
  s.redo();
  assert.deepEqual(s.state, compared);
  assert.ok(s.write(power, "power = supply * current * 0.5").ok);
  s.undo();
  assert.deepEqual(values(s.state), values(compared));
  s.redo();
  const reopened = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(values(reopened)[0], [
    [9, true],
    [5.0625, true],
    [16, true],
  ]);
  assert.deepEqual(csv(reopened), csv(compared));
  assert.deepEqual(plotSettings(reopened, reopened.plots[0]), designs);
  s.configurePlot(id, settings);
  s.setCsvView(dataset, null);
  assert.deepEqual(s.state.plots, before.plots);
  assert.deepEqual(csv(s.state), csv(before));
  assert.deepEqual(values(s.state), values(reopened));
  // The equation is shared, but a load change in Original leaves kept inputs alone.
  assert.ok(s.write(resistance, "resistance = 4 ohm").ok);
  assert.deepEqual(values(s.state), [
    [
      [18, true],
      [5.0625, true],
      [16, true],
    ],
    [
      [3, null],
      [1.125, null],
      [2, null],
    ],
  ]);
  for (const mutate of [
    (p) => (p.plots[0].view.marks[dataset] = "line"),
    (p) => (p.plots[0].view.marks[current] = "unknown"),
    (p) => (p.plots[0].view.designs = "true"),
    (p) => (csv(p).csvView.xColumn = 9),
    (p) => (p.regions.find((r) => r.id === power).csvView = histogram),
  ]) {
    const invalid = structuredClone(reopened);
    mutate(invalid);
    assert.throws(() => validateWorkspaceData(invalid, []));
  }
} finally {
  s.dispose();
}
console.log(
  "Agent handoff, manual recalculation, saved checks, source rows, Undo and native round-trip pass.",
);
