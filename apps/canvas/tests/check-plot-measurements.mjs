import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  measurementOptions,
  measurementSeries,
} from "../src/regions/plotMeasurements.ts";

const session = new RegionSession();
function add(text) {
  const id = session.create();
  assert.ok(session.write(id, text).ok, text);
  return id;
}
function plot(input, output) {
  const id = session.addPlot(output, input);
  return session.state.plots.find((item) => item.id === id);
}
const dataset = (name, csv) => session.importData(name, csv, { x: 0, y: 0 });
const overlay = (plot, dataset, xColumn = 0, yColumn = 1) => ({
  ...plot,
  view: { measurements: { dataset, xColumn, yColumn } },
});
try {
  const input = add("width = 2 cm"),
    output = add("area = width^2");
  const response = plot(input, output);
  const csv =
    "width [mm],area [cm^2],text [mm],other [s]\n10,1,bad,42\n,2,bad,12\n15,NaN,bad,15\n1e20,9,bad,21\n20,4,bad,11";
  const data = dataset("test.csv", csv);
  const unlabelled = dataset("raw.csv", "width,area\n1,5");
  const badUnits = dataset("unknown.csv", "width [other],area [s+2]\n1,5");
  const empty = dataset("unpaired.csv", "width [mm],area [cm^2]\n,2\n1,");
  const current = session.document;
  assert.equal(measurementSeries(session.state, response), undefined);
  const options = measurementOptions(session.state, response);
  assert.deepEqual(options[0], {
    dataset: data,
    label: "test.csv",
    x: [{ index: 0, label: "width [mm]" }],
    y: [{ index: 1, label: "area [cm^2]" }],
  });
  assert.ok(
    !options.some(({ dataset }) =>
      [unlabelled, badUnits, empty].includes(dataset),
    ),
  );
  const projected = measurementSeries(session.state, overlay(response, data));
  assert.match(projected.label, /test\.csv/);
  assert.deepEqual(projected.points, [
    { x: 0.01, y: 0.0001, row: 1 },
    { x: 0.02, y: 0.0004, row: 5 },
  ]);
  assert.equal(projected.skipped, 3);
  assert.equal(projected.invalid, 3);
  assert.equal(projected.thinned, 0);
  assert.equal(session.document, current);
  assert.match(
    measurementSeries(session.state, overlay(response, empty)).error,
    /No rows/,
  );
  for (const [source, x, y] of [
    [unlabelled],
    [badUnits],
    ["missing"],
    [input],
    [data, 0, 0],
    [data, 0, 3],
    [data, 2, 1],
    [data, 1, 0],
    [data, 1.5, 1],
    [data, "0", 1],
    [data, 0, -1],
    [data, 0, 4],
  ]) {
    const rejected = measurementSeries(
      session.state,
      overlay(response, source, x, y),
    );
    assert.ok(rejected.error, JSON.stringify({ source, x, y }));
    assert.deepEqual(rejected.points, []);
  }
  const damaged = {
    ...session.state,
    regions: session.state.regions.map((r) =>
      r.id === data ? { ...r, data: { name: "bad.csv", csv: "x,y\n1" } } : r,
    ),
  };
  assert.ok(measurementSeries(damaged, overlay(response, data)).error);
  assert.ok(
    !measurementOptions(damaged, response).some((o) => o.dataset === data),
  );
  const duplicate = dataset("another.csv", csv);
  assert.match(
    measurementSeries(session.state, overlay(response, duplicate)).label,
    /another\.csv/,
  );
  assert.ok(session.write(output, "area = width*2").ok);
  assert.match(
    measurementSeries(session.state, overlay(response, data)).error,
    /compatible/,
  );
  session.undo();
  assert.deepEqual(
    measurementSeries(session.state, overlay(response, data)).points,
    projected.points,
  );

  const temp = plot(add("ambient = 20 °C"), add("body = ambient + 10 K"));
  const thermal = dataset(
    "thermal.csv",
    "ambient [°C],body [degC],rise [K]\n-10,0,10\n25,35,10",
  );
  assert.deepEqual(
    measurementSeries(session.state, overlay(temp, thermal)).points,
    [
      { x: 263.15, y: 0, row: 1 },
      { x: 298.15, y: 35, row: 2 },
    ],
  );
  assert.ok(
    measurementSeries(session.state, overlay(temp, thermal, 0, 2)).error,
  );
  const ratio = plot(add("gain = 1"), add("sq = gain^2"));
  const large = dataset(
    "many.csv",
    "gain [1],sq [1]\n" +
      Array.from({ length: 10_000 }, (_, i) =>
        i === 723
          ? "-100,1"
          : i === 987
            ? "100,2"
            : i === 6789
              ? "0,-100"
              : i === 8912
                ? "0,100"
                : "0,0",
      ).join("\n"),
  );
  const sample = measurementSeries(session.state, overlay(ratio, large));
  assert.equal(sample.points.length, 512);
  assert.equal(sample.invalid, 0);
  assert.equal(sample.thinned, 9488);
  assert.equal(sample.skipped, 9488);
  const rows = sample.points.map((p) => p.row);
  assert.deepEqual(
    rows,
    Array.from(new Set(rows)).sort((a, b) => a - b),
  );
  for (const row of [1, 724, 988, 6790, 8913, 10000])
    assert.ok(rows.includes(row));
} finally {
  session.dispose();
}
console.log(
  "Measured plot overlays preserve source rows, units, compatible axes and extrema with explicit omission counts.",
);
