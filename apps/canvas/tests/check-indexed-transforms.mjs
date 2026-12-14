import assert from "node:assert/strict";
import { planIndexedAnalysis } from "../src/regions/indexedAnalysis.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "../src/regions/indexedAnalysisEngine.ts";
import { liveTable } from "../src/regions/liveTable.ts";

const labels = ["Time [ms]", "Load [kW]"];
const derived = (...formulas) =>
  formulas.map((formula, i) => ({ name: "Result " + i, formula }));
async function run(
  rows,
  derive,
  { analysis = {}, request = {}, headers = labels, blockSize = 2 } = {},
) {
  const spec = { columns: [0, 1], derive, ...analysis };
  const page = { offset: 0, limit: rows.length, ...request };
  const indices = scanColumns(spec, page);
  async function* blocks() {
    for (let i = 0; i < rows.length; i += blockSize) {
      const batch = rows.slice(i, i + blockSize);
      yield {
        first: i + 1,
        columns: indices.map((c) => batch.map((r) => String(r[c]))),
      };
    }
  }
  return evaluateIndexedAnalysis(
    blocks(),
    { rows: rows.length, headers },
    spec,
    page,
  );
}
function close(a, b) {
  if (b === null) return assert.equal(a, null);
  assert.ok(
    typeof a === "number" &&
      Math.abs(a - b) <= 1e-11 * Math.max(1, Math.abs(b)),
    a + " ≠ " + b,
  );
}

const transform = derived(
  "rollingMean(c1, 2)",
  "rollingStdev(c1, 2)",
  "derivative(c1, c0)",
  "cumulativeIntegral(c1, c0)",
  "c2 * 2",
  "derivative(c6,c0)",
  "rollingMean(c5,2)",
);
const rows = [
  [0, 1],
  [1, 3],
  [2, 5],
  [2, 9],
  [3, ""],
  [4, 8],
  [6, 10],
  [5, 6],
  [6, "text"],
  [7, 1],
];
const result = await run(rows, transform);
assert.deepEqual(result.units, [
  "ms",
  "kW",
  "kW",
  "kW",
  "kg·m^2·s^-4",
  "J",
  "W",
  "kg·m^2·s^-4",
  "J",
]);
const expected = [
  [null, null, null, 0, null, null, null],
  [2, Math.sqrt(2), 2e6, 2, 4000, null, 1],
  [4, Math.sqrt(2), 2e6, 6, 8000, 4e6, 4],
  [7, Math.sqrt(8), null, 6, 14000, null, 6],
  [null, null, null, null, null, null, null],
  [null, null, null, 0, null, null, null],
  [9, Math.sqrt(2), 1e6, 18, 18000, null, 9],
  [8, Math.sqrt(8), 4e6, 10, 16000, 2e6, 14],
  [null, null, null, null, null, null, null],
  [null, null, null, 0, null, null, null],
];
result.items.forEach(({ values }, i) =>
  expected[i].forEach((value, c) => close(values[c + 2], value)),
);
assert.deepEqual(
  await run(rows, transform, { blockSize: rows.length }),
  result,
);
assert.deepEqual(await run(rows, transform, { blockSize: 1 }), result);

// A filter or link must not shift window boundaries or turn a selected
// point into the start of its own cumulative calculation.
const summary = await run(rows, transform, {
  analysis: {
    filters: [{ column: 2, op: ">=", value: 4 }],
    group: { by: [], column: 6, op: "max" },
  },
  request: {
    metrics: [
      { column: 2, op: "mean" },
      { column: 5, op: "sum" },
    ],
  },
});
assert.deepEqual(summary.items[0].values, [18000]);
assert.deepEqual(summary.metrics, [
  { value: 7, unit: "kW", count: 4 },
  { value: 40, unit: "J", count: 4 },
]);
const linked = await run(rows, transform, {
  request: {
    linked: {
      analysis: {
        columns: [1, 0],
        derive: derived("rollingMean(c0,2)"),
        visual: { layers: [{ mark: "point", x: 1, y: 2 }] },
      },
      selection: { x: 1, y: 2, xRange: [2, 2], yRange: [3, 5] },
    },
    metrics: [{ op: "max", column: 5 }],
  },
});
assert.equal(linked.total, 1);
assert.equal(linked.items[0].sourceRow, 3);
assert.deepEqual(linked.items[0].values, result.items[2].values);
assert.deepEqual(linked.metrics[0], { value: 6, unit: "J", count: 1 });

const temp = await run(
  [
    [0, 20],
    [2, 24],
  ],
  derived(
    "rollingMean(c1,2)",
    "rollingStdev(c1,2)",
    "derivative(c1, c0)",
    "c2 - c1",
  ),
  { headers: ["Time [s]", "T [°C]"] },
);
assert.deepEqual(temp.units, ["s", "°C", "°C", "K", "s^-1·K", "K"]);
assert.equal(temp.items[1].values[2], 22);
assert.equal(temp.items[1].values[4], 2);
assert.equal(temp.items[1].values[5], -2);
await assert.rejects(
  run(
    [
      [0, 20],
      [2, 24],
    ],
    derived("cumulativeIntegral(c1,c0)"),
    { headers: ["Time [s]", "T [°C]"] },
  ),
  /temperature/,
);

// Compare against independent, direct window recalculation across many
// buffer turnovers and block sizes, including gaps and a large offset.
const series = Array.from({ length: 250 }, (_, i) => [
  i,
  i % 73 === 0 ? "" : 99_000_000_000 + ((i * 17) % 13),
]);
for (const width of [2, 3, 5, 13, 28]) {
  const sample = await run(
    series,
    derived("rollingMean(c1," + width + ")", "rollingStdev(c1," + width + ")"),
    { blockSize: 7 },
  );
  sample.items.forEach(({ values }, i) => {
    const window = series
      .slice(Math.max(i - width + 1, 0), i + 1)
      .map((r) => r[1]);
    if (window.length < width || window.includes(""))
      return assert.deepEqual(values.slice(2), [null, null]);
    const shifted = window.map((v) => v - 99_000_000_000);
    const mean = shifted.reduce((s, v) => s + v, 0) / width;
    const stdev = Math.sqrt(
      shifted.reduce((s, v) => s + (v - mean) ** 2, 0) / (width - 1),
    );
    assert.ok(Math.abs(values[2] - (mean + 99_000_000_000)) < 0.00003);
    close(values[3], stdev);
  });
}
const huge = await run(
  [
    [0, 1],
    [1, 2],
  ],
  derived(" rollingMean ( c1 , 9007199254740991 ) ", "rollingMean(c1,1)"),
);
assert.deepEqual(
  huge.items.map((r) => r.values.slice(2)),
  [
    [null, 1],
    [null, 2],
  ],
);
for (const formula of [
  "rollingMean(c1,0)",
  "rollingMean(c2,1)",
  "rollingMean(c1,-1)",
  "rollingMean(c1,1.5)",
  "rollingMean(c1,9007199254740992)",
  "rollingStdev(c1,1)",
  "derivative(c1,c2)",
  "derivative(c01,c0)",
  "cumulativeIntegral(c1,c0,c1)",
  "rollingMean(c1+2,3)",
  "rollingMean(c1,3)+1",
  "2*derivative(c1,c0)",
  "derivative(c1,2)",
]) {
  assert.throws(
    () =>
      planIndexedAnalysis(
        { headers: labels },
        { columns: [0, 1], derive: derived(formula) },
      ),
    /formula|column|window/i,
  );
}
assert.throws(() =>
  liveTable(
    { regions: [{ id: "csv", data: { name: "t.csv", csv: "x,y\n1,2\n3,4" } }] },
    { source: "csv", derive: derived("rollingMean(c1,2)") },
  ),
);
console.log(
  "Indexed ordered transformations, rolling windows, gradients, cumulative integrals, gaps, units, linked filters and metric composition pass.",
);
