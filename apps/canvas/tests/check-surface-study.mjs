import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import assert from "node:assert/strict";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { RegionSession, semanticKey } from "../src/regions/document.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import {
  defaultSurfaceStudy,
  inspectSurfaceStudy,
  surfaceGrid,
  surfaceStudyOptions,
} from "../src/regions/surfaceStudy.ts";
import { isolines } from "../src/regions/renderers/surfaceGeometry.ts";
import { heater } from "./visualization-fixture.mjs";

const { session: s, id, resistance, power } = heater();
try {
  const plot = () => s.state.plots[0];
  const a = createCanvasAssistant(s);
  a.begin("study");
  const call = (name, args = {}) => a.tool("study", name, args);
  const inspect = (args = {}) =>
    call("inspect_canvas", { investigation: id, ...args }).investigation;
  const propose = (surface) =>
    call("prepare_edit", {
      explanation: "Explore heating power by supply and resistance.",
      batch: {
        expectedDocumentId: s.document.id,
        edits: [
          { operation: "setInvestigation", source: id, study: { surface } },
        ],
      },
    });
  const caps = call("capabilities");
  assert.match(caps.canvas.investigations.surface, /point/);
  const d = inspect();
  assert.deepEqual(
    d.options.map((o) => o.id),
    [resistance],
  );
  const surface = { ...d.suggested.surface, resolution: 5, point: [16, 8] };
  assert.deepEqual(surface, {
    input: resistance,
    xRange: [8, 20],
    yRange: [4, 12],
    resolution: 5,
    contours: true,
    point: [16, 8],
  });
  const old = s.state;
  for (const invalid of [
    { input: plot().input },
    { input: power },
    { input: "deleted" },
    { resolution: 1 },
    { resolution: 1000 },
    { resolution: 4.5 },
    { contours: 0 },
    { levels: [2, 2] },
    { levels: [] },
    { levels: ["watts"] },
    { point: [12, 13] },
    { point: [12] },
    { xRange: [20, 20] },
    { yRange: [2, 2 + Number.EPSILON * 2] },
    { script: "x" },
  ])
    assert.throws(() => propose({ ...surface, ...invalid }));
  assert.equal(s.state, old);
  const edit = propose(surface);
  assert.equal(s.state, old);
  a.apply(edit.id);
  assert.equal(semanticKey(s.state), semanticKey(old));
  const after = s.state;
  const read = inspect({ offset: 5, limit: 2 }).surface;
  assert.deepEqual(read.pagination, {
    offset: 5,
    limit: 2,
    total: 25,
    hasMore: true,
  });
  assert.deepEqual(
    read.items.map((p) => p.x),
    [8, 11],
  );
  assert.equal(read.items[0].value, 64 / 6);
  // Exact off-grid selection, independent of contour interpolation.
  assert.deepEqual(read.selected, { x: 16, y: 8, value: 32, pass: false });
  const grid = surfaceGrid(s.state, plot(), surface);
  assert.equal(
    grid,
    surfaceGrid(s.state, plot(), {
      ...surface,
      point: [15, 8],
      contours: false,
    }),
  );
  for (const { x, y, value, pass } of grid.items) {
    assert.ok(Math.abs(value - (x * x) / y) < 1e-10);
    assert.equal(pass, value <= 24);
  }
  assert.equal(read.summary.passed + read.summary.failed, 25);
  assert.match(isolines(grid, 24), /^M/);
  const reopened = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(reopened.plots[0].study, { surface });
  const broken = structuredClone(reopened);
  broken.plots[0].study.surface.input = "not-a-region";
  assert.throws(() => validateWorkspaceData(broken, []));
  s.undo();
  assert.deepEqual(s.state, old);
  s.redo();
  assert.deepEqual(s.state, after);
  assert.ok(s.write(power, "power = supply * current * 0.5").ok);
  assert.deepEqual(inspect().surface.selected, {
    x: 16,
    y: 8,
    value: 16,
    pass: true,
  });
  const custom = propose({ ...surface, levels: [12, 24] });
  assert.match(assistantReviewChanges(custom)[0].after, /contours 12, 24/);
  a.apply(custom.id);
  assert.deepEqual(inspect().surface.contourLevels, [12, 24]);
  s.setResultDisplayUnit(power, "kW");
  assert.deepEqual(inspect().surface.contourLevels, [0.012, 0.024]);
  assert.equal(inspect().surface.selected.value, 0.016);
  assert.equal(inspect().surface.output.unit, "kW");
  s.setInvestigation(id, null);
  assert.equal(plot().study, undefined);
} finally {
  s.dispose();
}

const units = new RegionSession();
try {
  const [x, y, z, out] = [
    "width = 500 mm",
    "height = 250 mm",
    "spare = 25 mm",
    "area = width * height",
  ].map((text) => {
    const id = units.create();
    assert.ok(units.write(id, text).ok);
    return id;
  });
  units.addPlot(out, x);
  const page = units.state,
    plot = page.plots[0];
  const study = defaultSurfaceStudy(page, plot);
  assert.deepEqual(
    surfaceStudyOptions(page, plot).map((o) => o.id),
    [y],
  );
  const read = inspectSurfaceStudy(page, plot, study);
  assert.equal(read.x.scale, 0.001);
  assert.equal(read.y.unit, "mm");
  assert.equal(read.selected.value, 0.125);
  assert.equal(read.selected.pass, null);
  assert.throws(() => inspectSurfaceStudy(page, plot, { ...study, input: z }));
} finally {
  units.dispose();
}

const gap = new RegionSession();
try {
  const [x, , out] = ["u = 1", "v = 3", "ratio = u / v"].map((text) => {
    const id = gap.create();
    assert.ok(gap.write(id, text).ok);
    return id;
  });
  gap.addPlot(out, x);
  const page = gap.state,
    plot = page.plots[0];
  const study = {
    ...defaultSurfaceStudy(page, plot),
    xRange: [1, 3],
    yRange: [-1, 1],
    resolution: 3,
    point: [2, 0],
  };
  const grid = surfaceGrid(page, plot, study);
  assert.equal(grid.summary.unavailable, 3);
  assert.equal(inspectSurfaceStudy(page, plot, study).selected.value, null);
  assert.equal(isolines(grid, 0), "");
} finally {
  gap.dispose();
}
console.log(
  "Two-input design maps, off-grid probes, source units, missing cells, checks, review, Undo and portable recovery pass.",
);
