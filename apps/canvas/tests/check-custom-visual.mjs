import assert from "node:assert/strict";
import {
  customVisualSchema,
  defaultCustomVisual,
  validateCustomVisual,
  visualData,
  visualMarks,
} from "../src/regions/customVisual.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { liveTable } from "../src/regions/liveTable.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { heater } from "./visualization-fixture.mjs";

const point = { mark: "point", x: 0, y: 1 };
assert.deepEqual(defaultCustomVisual(2), { layers: [point] });
validateCustomVisual(defaultCustomVisual(1), 1);
assert.deepEqual(
  customVisualSchema.properties.layers.items.oneOf.map(
    (v) => v.properties.mark.const,
  ),
  visualMarks,
);

const layers = [
  { ...point, name: "Measured", color: "#41c8a8", sizeBy: 2, colorBy: 3 },
  { mark: "line", x: 0, y: 2, name: "Predicted" },
  { mark: "bar", x: 0, y: 1, y2: 2, size: 12, opacity: 0.5 },
  { mark: "area", x: 0, y: 2 },
  { mark: "rule", x: 0, y: 2, y2: 1 },
  { mark: "rect", x: 0, y: 1, x2: 2, y2: 3 },
  { mark: "text", x: 0, y: 1, text: 3 },
];
const visual = {
  layers,
  grid: false,
  legend: true,
  xLabel: "Supply",
  yLabel: "Power",
};
validateCustomVisual(visual, 4);
for (const bad of [
  null,
  [],
  {},
  { layers: [] },
  { layers: ["line"] },
  { ...visual, xLog: "false" },
  { ...visual, offset: 1 },
  { ...visual, yLabel: " " },
  { ...visual, yLog: true },
  ...[
    { mark: "script" },
    { color: "url(https://example.org)" },
    { color: "#123456\n" },
    { x: 0.5 },
    { y: -1 },
    { size: Infinity },
    { opacity: NaN },
    { opacity: 1.1 },
    { opacity: -0.1 },
    { size: 0 },
    { name: "bad\u0000name" },
    { name: "x".repeat(161) },
    { sizeBy: 4 },
    { mark: "line", y2: 1 },
    { mark: "area", sizeBy: 2 },
    { mark: "rect", x2: 1 },
    { mark: "rule" },
    { mark: "text" },
    { mark: "bar", x2: 2 },
    { text: 3 },
    { onClick: "code" },
    { className: "injected" },
  ].map((change) => ({ layers: [{ ...point, ...change }] })),
])
  assert.throws(() => validateCustomVisual(bad, 4));

const { session: s, id, dataset, power, resistance } = heater();
try {
  const query = {
    source: dataset,
    model: {
      input: s.state.plots.find((p) => p.id === id).input,
      output: power,
      column: 0,
    },
    derive: [{ name: "Error", formula: "c1 - c2" }],
  };
  const table = () => liveTable(s.state, query);
  const projected = visualData(table(), visual);
  assert.deepEqual(
    projected.map((l) => l.data.length),
    [3, 4, 3, 4, 3, 3, 3],
  );
  assert.deepEqual(
    projected[0].data.map((d) => d.row),
    [0, 1, 3],
  );
  assert.equal(projected[0].data.at(-1).x, 16);
  assert.equal(projected[0].data.at(-1).y, 31.8);
  assert.equal(projected[0].data.at(-1).sizeValue, 32);
  assert.ok(Math.abs(projected[0].data.at(-1).colorValue + 0.2) < 1e-10);
  assert.equal(projected[2].data[0].y2, 10.125);
  assert.equal(projected[3].data[0].y2, 0);
  assert.equal(projected[4].data[0].x2, 9);
  assert.equal(projected[5].data[0].x2, 10.125);
  assert.equal(projected[6].data[0].label, -0.125);
  const panel = { kind: "custom", id: "overlay", query, visual };
  const view = {
    title: "Experiment",
    columns: 1,
    width: 520,
    height: 420,
    panels: [panel],
    selection: [{ id: dataset, row: 4 }],
  };
  const card = s.createLiveView(view);
  const doc = s.document;
  assert.throws(() =>
    s.setLiveView(card, {
      ...view,
      panels: [{ ...panel, query: { source: dataset } }],
    }),
  );
  assert.equal(s.document, doc);
  const restored = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(restored.regions.find((r) => r.id === card).liveView, view);
  const malformed = structuredClone(restored);
  malformed.regions.find(
    (r) => r.id === card,
  ).liveView.panels[0].visual.layers[0].color = "url(other.svg)";
  assert.throws(() => validateWorkspaceData(malformed, []));
  assert.ok(s.write(resistance, "resistance = 16 ohm").ok);
  assert.equal(visualData(table(), visual)[1].data.at(-1).y, 16);
  s.undo();
  assert.equal(visualData(table(), visual)[1].data.at(-1).y, 32);
  const [copy, viewCopy] = s.duplicateRegions([dataset, card], {});
  const duplicate = s.state.regions.find((r) => r.id === viewCopy).liveView;
  assert.equal(duplicate.panels[0].query.source, copy);
  assert.equal(duplicate.selection[0].id, copy);
  assert.deepEqual(duplicate.panels[0].visual, visual);
} finally {
  s.dispose();
}

const data = {
  headers: ["Trial", "Score", "Group"],
  units: ["", "", ""],
  rows: [
    ["A", 0, "x"],
    ["B", 4, "x"],
    ["A", 3, "y"],
    ["C", null, "z"],
  ].map((values, row) => ({
    values,
    sources: [{ id: "observations", row: row + 1 }],
  })),
};
const categories = visualData(data, {
  layers: [{ ...point, colorBy: 2 }],
  yLog: true,
});
assert.deepEqual(
  categories[0].data.map((p) => [p.x, p.row, p.colorValue]),
  [
    ["B", 1, "x"],
    ["A", 2, "y"],
  ],
);
assert.equal(
  visualData(data, { layers: [{ ...point, sizeBy: 2 }] })[0].data.length,
  0,
);
assert.throws(
  () =>
    visualData(
      { ...data, rows: new Array(40000) },
      { layers: Array(26).fill(point) },
    ),
  /million/,
);
console.log(
  "Custom visuals: layer channels, schema, source-row gaps, recalculation, invalid edits, Undo, portable recovery and duplication pass.",
);
