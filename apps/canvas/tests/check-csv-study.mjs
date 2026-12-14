import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { RegionSession, semanticKey } from "../src/regions/document.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import {
  csvStudySchema,
  defaultCsvStudy,
  inspectCsvStudy,
  validateCsvStudy,
} from "../src/regions/csvStudy.ts";
const data = {
  name: "temperatures.csv",
  csv:
    "Trial,Time [s],Measured [K],Expected [K],Power [W]\nA,0,270,272,1\nB,1,280,283,2\nB,2,,290,3\nD,3,290,299,\n" +
    "E".repeat(199) +
    ",4,300,299,4",
};
const view = {
  id: "readings",
  kind: "scatter",
  xColumn: 1,
  yColumn: 2,
  colorColumn: 4,
  sizeColumn: 4,
  title: "Run vs prediction",
  layers: [3],
};
const bins = { id: "distribution", kind: "histogram", xColumn: 2, bins: 3 };
const study = {
  views: [view, bins],
  selectedRows: [1, 2, 3],
  annotations: [{ row: 2, text: "Inspect calibration" }],
};
const record = { id: "trials", kind: "bar", xColumn: 0, yColumn: 4 };
for (const sample of [
  data,
  { ...data, csv: "Name,Category\nA,X\nB,Y" },
  { ...data, csv: "x\n2" },
  { ...data, csv: "name,x\nA,1" },
  { ...data, csv: "x,y\n1,\n,2" },
]) {
  validateCsvStudy(sample, defaultCsvStudy(sample));
}
validateCsvStudy(data, { views: [record] });
for (const kind of ["line", "area", "step"])
  validateCsvStudy(data, {
    views: [{ id: "a", kind, xColumn: 1, yColumn: 2, layers: [3] }],
  });
const many = {
  ...data,
  csv: ["label,x", ...Array.from({ length: 10000 }, (_, i) => "A," + i)].join(
    "\n",
  ),
};
const dense = { ...defaultCsvStudy(many), selectedRows: [1, 10000] };
validateCsvStudy(many, dense);
assert.deepEqual(inspectCsvStudy(many, dense, 9999, 1).rows.items[0].cells, [
  "A",
  "9999",
]);
const session = new RegionSession();
const assistant = createCanvasAssistant(session);
try {
  const source = session.importData(data.name, data.csv, { x: 40, y: 60 });
  session.setCsvView(source, { kind: "step", xColumn: 1, yColumn: 2 });
  const before = session.state;
  assistant.begin("study");
  const call = (name, args = {}) => assistant.tool("study", name, args);
  const inspect = (options = {}) =>
    call("inspect_canvas", { investigation: source, ...options }).investigation;
  const request = (value) =>
    call("prepare_edit", {
      explanation: "Investigate a subset of records.",
      batch: {
        expectedDocumentId: session.document.id,
        edits: [{ operation: "setInvestigation", source, study: value }],
      },
    });
  const caps = call("capabilities");
  assert.match(caps.canvas.investigations.csv, /selectedRows/);
  const schema = caps.editSchema.properties.edits.items.oneOf.find(
    (op) => op.properties.operation.const === "setInvestigation",
  );
  assert.ok(
    schema.properties.study.anyOf.some(
      (s) =>
        s.properties?.views &&
        s.properties.views.items.oneOf.length ===
          csvStudySchema.properties.views.items.oneOf.length,
    ),
  );
  assert.deepEqual(inspect().suggested.views, [
    { id: "original", kind: "step", xColumn: 1, yColumn: 2 },
    ...defaultCsvStudy(data).views,
  ]);
  assert.equal(inspect().study, null);
  for (const invalid of [
    ...[[1, 1], [0], [-1], [1.2], [7], "1"].map((selectedRows) => ({
      ...study,
      selectedRows,
    })),
    { views: [view, view] },
    { ...study, annotations: [{ row: 0, text: "bad" }] },
    { ...study, annotations: [...study.annotations, ...study.annotations] },
    { ...study, annotations: [{ row: 1, text: "  " }] },
    { views: [null] },
    { views: [{ ...bins, bins: 0 }] },
    { views: [{ ...bins, yColumn: 1 }] },
    { views: [{ ...record, layers: [1] }] },
    ...[
      { id: " " },
      { kind: "script" },
      { run: "code" },
      { yColumn: 5 },
      { colorColumn: 0 },
      { sizeColumn: -1 },
      { layers: [2] },
      { layers: [3, 3] },
      { layers: [0] },
      { layers: [4.2] },
    ].map((patch) => ({ views: [{ ...view, ...patch }] })),
  ]) {
    assert.throws(() => request(invalid));
    assert.equal(session.state, before);
  }
  const proposal = request(study);
  assert.equal(session.state, before);
  assert.match(assistantReviewChanges(proposal)[0].after, /Run vs prediction/);
  assistant.apply(proposal.id);
  const state = inspect({ limit: 2 });
  assert.deepEqual(state.study, study);
  assert.equal(state.csv.totalRows, 5);
  assert.equal(state.csv.selected.items[1].annotation, "Inspect calibration");
  assert.equal(state.csv.selectedCount, 3);
  assert.deepEqual(
    state.csv.views[0].series.map((s) => [s.selected, s.shown, s.skipped]),
    [
      [2, 4, 1],
      [3, 5, 0],
    ],
  );
  assert.deepEqual(
    state.csv.views[1].bins.items.map((b) => [b.y, b.selected]),
    [
      [1, 1],
      [1, 1],
    ],
  );
  assert.equal(state.csv.selected.pagination.hasMore, true);
  assert.equal(inspect({ offset: 2 }).csv.selected.items[0].row, 3);
  assert.deepEqual(inspect({ offset: 4 }).csv.rows.items[0].truncatedColumns, [
    0,
  ]);
  assert.equal(semanticKey(session.state), semanticKey(before));
  const saved = (await decodeWorkspace(archive(session.native()))).page;
  assert.deepEqual(saved.regions[0], { ...before.regions[0], csvStudy: study });
  const bad = structuredClone(saved);
  bad.regions[0].csvStudy.views[0].layers = [-1];
  assert.throws(() => validateWorkspaceData(bad, []));
  session.undo();
  assert.deepEqual(session.state, before);
  session.redo();
  assert.deepEqual(inspect().study, study);
  assistant.apply(request(null).id);
  assert.deepEqual(session.state.regions, before.regions);
} finally {
  session.dispose();
}
console.log(
  "CSV investigation layers, selection intersections, original row inspection, native persistence, agent validation and Undo pass.",
);
