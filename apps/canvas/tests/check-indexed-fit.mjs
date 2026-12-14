import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import {
  fitParameters,
  fitColumns,
  previewIndexedFit,
} from "../src/regions/indexedFit.ts";
import { analysisPages } from "../src/regions/indexedAnalysisPages.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "../src/regions/indexedAnalysisEngine.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";

const s = new RegionSession();
const data = new Map();
function source(name, headers, rows) {
  const key = crypto.randomUUID();
  data.set(key, rows);
  return {
    name,
    headers,
    rows: rows.length,
    bytes: rows.length * 20,
    key,
    digest: "c".repeat(64),
  };
}
async function* read(snapshot, columns) {
  const raw = data.get(snapshot.key);
  for (let i = 0; i < raw.length; i += 128) {
    const block = raw.slice(i, i + 128);
    yield {
      first: i + 1,
      columns: columns.map((c) => block.map((row) => String(row[c]))),
    };
  }
}
let scans = 0;
const query = analysisPages(({ source, analysis, request }) => {
  scans++;
  return evaluateIndexedAnalysis(
    read(source, scanColumns(analysis, request)),
    source,
    analysis,
    request,
    read,
  );
});
const write = (text) => {
  const id = s.create();
  assert.ok(s.write(id, text).ok);
  return id;
};
const near = (value, expected, tolerance = 1e-7) =>
  assert.ok(
    Math.abs(value - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    value + " != " + expected,
  );
const value = (name) => project(s.state).solved.values.get(name)?.value;
const preview = (id, spec, signal) =>
  previewIndexedFit(s.state, id, spec, signal, query);
try {
  const strain = write("strain = 0.001");
  const modulus = write("modulus = 100 GPa");
  const bias = write("bias = 1 MPa");
  const stress = write("stress = modulus * strain + bias");
  const rows = [
    [0, 0, "A"],
    [1, 0.001, "A"],
    [2, 0.002, "A"],
    [3, 0.003, "A"],
    [4, 0.004, "B"],
    [5, 0.005, "A"],
  ];
  const primary = source("test.csv", ["time [s]", "strain", "batch"], rows);
  const forces = [
    [0, 2],
    [1000, 202],
    [2000, 402],
    [3000, 602],
    [4000, 700],
  ];
  const observed = source(
    "stress.csv",
    ["time [ms]", "observed [MPa]"],
    forces,
  );
  const id = s.importIndexedCsv(primary, { x: 0, y: 0 });
  const lookup = s.importIndexedCsv(observed, { x: 600, y: 0 });
  const analysis = {
    columns: [1, 0],
    join: { source: lookup, left: 1, right: 0, columns: [1], method: "exact" },
    model: { column: 0, input: strain, output: stress },
    group: { op: "mean", by: [], column: 2 },
  };
  s.setIndexedAnalysis(id, analysis);
  const peer = s.addLinkedAnalysis(id, {
    columns: [2, 0],
    group: { op: "count", by: [0], column: 1 },
  });
  s.setIndexedSelection(peer, { keys: ["A"] });
  const spec = { observed: 2, parameters: [modulus, bias] };
  const before = s.document;
  assert.deepEqual(fitColumns(s.state, id), [
    "strain",
    "time [s]",
    "observed [MPa]",
  ]);
  assert.deepEqual(
    fitParameters(s.state, analysis).map((p) => p.name),
    ["modulus", "bias"],
  );
  const fit = await preview(id, spec);
  assert.equal(fit.result.count, 4);
  assert.equal(fit.result.skipped, 1);
  assert.equal(fit.result.yUnit, "Pa");
  assert.equal(fit.result.parameters[0].unit, "GPa");
  near(fit.result.parameters[0].value, 200);
  near(fit.result.parameters[1].value, 2);
  assert.deepEqual(
    fit.result.points.map((p) => p.row),
    [1, 2, 3, 4],
  );
  near(fit.result.points[1].predicted, 202e6);
  assert.equal(s.document, before);
  const token = s.rememberIndexedFit(fit);
  assert.throws(() => s.rememberIndexedFit(structuredClone(fit)));
  const fixed = await preview(id, { ...spec, parameters: [modulus] });
  assert.equal(fixed.result.parameters.length, 1);
  near(fixed.result.parameters[0].value, 200 + 6 / 14);
  await preview(id, spec);
  assert.equal(scans, 2);
  const alt = s.branch();
  assert.throws(() => s.applyIndexedFit(id, token), /stale/);
  const candidate = await preview(id, spec);
  s.applyIndexedFit(id, s.rememberIndexedFit(candidate));
  near(value("modulus"), 200e9);
  near(value("bias"), 2e6);
  near(value("stress"), 202e6);
  assert.match(project(s.state).texts[modulus], /GPa/);
  assert.equal(s.state.active, alt);
  assert.equal(
    project(s.state, "original").solved.values.get("modulus").value,
    100e9,
  );
  s.undo();
  assert.equal(value("modulus"), 100e9);
  assert.equal(value("bias"), 1e6);
  s.switchContext("original");
  const original = s.rememberIndexedFit(await preview(id, spec));
  const replacement = source("stress.csv", observed.headers, forces);
  s.refreshIndexedCsv(lookup, observed.key, replacement);
  assert.throws(() => s.applyIndexedFit(id, original), /stale/);
  const current = s.rememberIndexedFit(await preview(id, spec));
  assert.ok(s.write(bias, "bias = 3 MPa").ok);
  assert.throws(() => s.applyIndexedFit(id, current), /stale/);
  assert.equal(value("modulus"), 100e9);
  const cold = await decodeWorkspace(archive(s.native()));
  assert.ok(!JSON.stringify(cold.page).includes(current));
  // Nonlinear worksheet response with an unlabeled observation unit.
  const time = write("elapsed = 1 s");
  const amplitude = write("amplitude = 4 V");
  const tau = write("tau = 2 s");
  const decay = write("decay = amplitude * exp(-elapsed / tau)");
  const dense = Array.from({ length: 1024 }, (_, i) => [
    i / 128,
    6 * Math.exp(-i / 128 / 3),
  ]);
  const denseId = s.importIndexedCsv(
    source("decay.csv", ["time [s]", "observed"], dense),
    { x: 0, y: 700 },
  );
  const nonlinear = {
    columns: [0, 1],
    model: { column: 0, input: time, output: decay },
  };
  s.setIndexedAnalysis(denseId, nonlinear);
  const mapping = { observed: 1, parameters: [amplitude, tau] };
  await assert.rejects(preview(denseId, mapping), /units/);
  const recovered = await preview(denseId, { ...mapping, unit: "V" });
  assert.equal(recovered.result.count, 1024);
  assert.ok(recovered.result.points.length <= 360);
  assert.equal(recovered.result.points[0].row, 1);
  assert.equal(recovered.result.points.at(-1).row, 1024);
  near(recovered.result.parameters[0].value, 6);
  near(recovered.result.parameters[1].value, 3);
  near(recovered.result.r2, 1);
  // The model curve must follow the nonlinear equation between samples.
  const midpoint = recovered.result.curve[80];
  near(midpoint.predicted, 6 * Math.exp(-midpoint.x / 3));
  assert.equal(
    recovered.result.points.some((p) => p.x === midpoint.x),
    false,
  );
  const x = write("coordinate = 1"),
    gain = write("scaleFactor = 1");
  const root = write("rootResponse = scaleFactor * sqrt(coordinate^2 - 1)");
  const gapId = s.importIndexedCsv(
    source(
      "domain.csv",
      ["coordinate", "measurement"],
      [
        [-2, 3],
        [-1, 0],
        [1, 0],
        [2, 3],
      ],
    ),
    { x: 0, y: 1100 },
  );
  s.setIndexedAnalysis(gapId, {
    columns: [0, 1],
    model: { column: 0, input: x, output: root },
  });
  const gap = await preview(gapId, { observed: 1, parameters: [gain] });
  assert.equal(gap.result.count, 4);
  assert.equal(gap.result.curve[80].predicted, null);
  assert.equal(gap.result.curve[80].lower, null);
  near(gap.result.curve[0].predicted, 3);
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(
    preview(denseId, { ...mapping, unit: "V" }, cancelled.signal),
    /abort/i,
  );
  await assert.rejects(
    preview(denseId, { ...mapping, unit: "V", parameters: [time] }),
  );
} finally {
  s.dispose();
}
console.log(
  "Worksheet fit preserves joined units, linked group selection, cache identity, active scenarios, stale rejection, nonlinear predictions and full samples.",
);
