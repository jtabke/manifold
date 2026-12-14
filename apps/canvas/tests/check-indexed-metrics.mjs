import assert from "node:assert/strict";
import { calculate } from "../src/notebook/math.ts";
import { measurementText } from "../src/regions/dataSources.ts";
import {
  indexedMetricOps,
  indexedMetricText,
  validateIndexedMetric,
} from "../src/regions/indexedMetrics.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "../src/regions/indexedAnalysisEngine.ts";
import { analysisPages } from "../src/regions/indexedAnalysisPages.ts";

const page = { offset: 0, limit: 1 };
const mean = { op: "mean", column: 1 };
const pair = (op) => ({ op, column: 1, x: 0 });
const at = (target) => ({ ...pair("interpolate"), at: target });
const single = (op) => ({ op, column: 1 });
const close = (actual, expected) => {
  assert.ok(
    typeof actual === "number" &&
      Math.abs(expected - actual) <= 1e-12 * Math.max(Math.abs(expected), 1),
    String(actual) + " ≠ " + expected,
  );
};
const source = (headers, rows) =>
  Object.freeze({
    name: "trial.csv",
    key: crypto.randomUUID(),
    bytes: rows * 32,
    digest: "a".repeat(64),
    headers: Object.freeze(headers),
    rows,
  });
async function query(
  rows,
  metrics,
  headers = ["X", "Y"],
  analysis = { columns: [0, 1] },
  extra = {},
) {
  const request = { ...page, metrics, ...extra };
  async function* stream() {
    let first = 1;
    for (const row of rows)
      yield {
        first: first++,
        columns: scanColumns(analysis, request).map((c) => [String(row[c])]),
      };
  }
  return evaluateIndexedAnalysis(
    stream(),
    source(headers, rows.length),
    analysis,
    request,
  );
}
const rows = [
  [0, 3],
  [1, 5],
  [2, 7],
  [3, 9],
];
const metrics = [
  ...["sum", "mean", "min", "max", "count", "stdev", "rms"].map(single),
  ...["slope", "intercept", "r2", "integral"].map(pair),
  at(1.25),
];
assert.deepEqual(new Set(metrics.map((m) => m.op)), new Set(indexedMetricOps));
const expected = [
  24,
  6,
  3,
  9,
  4,
  Math.sqrt(20 / 3),
  Math.sqrt(41),
  2,
  3,
  1,
  18,
  5.5,
];
const all = await query(rows, metrics);
assert.equal(all.items.length, 1);
assert.equal(all.metrics.length, expected.length);
for (const [i, result] of all.metrics.entries()) {
  assert.equal(result.count, 4);
  assert.equal(result.unit, "");
  close(result.value, expected[i]);
}

// Projection, linked group membership, ordinary filters and derived units all
// precede metric reduction. A paged group does not restrict the calculation.
const filtered = await query(
  [
    [0, 0, "A"],
    [1, 2, "A"],
    [2, 1, "B"],
    [3, 4, "A"],
    [4, 8, "A"],
  ],
  [
    { op: "mean", column: 2 },
    { op: "integral", column: 2, x: 1 },
    { op: "slope", column: 2, x: 1 },
  ],
  ["Time [ms]", "Load [kW]", "Mode"],
  {
    columns: [1, 0],
    derive: [{ name: "Double", formula: "c0 * 2" }],
    filters: [{ column: 0, op: ">", value: 0 }],
    group: { by: [0], column: 1, op: "count" },
  },
  {
    linked: {
      analysis: { columns: [2], group: { by: [0], op: "count", column: 0 } },
      selection: { keys: ["A"] },
    },
    membersOf: 1,
  },
);
assert.equal(filtered.matched, 3);
assert.equal(filtered.total, 1);
assert.deepEqual(
  filtered.metrics.map((m) => m.count),
  [3, 3, 3],
);
assert.deepEqual(
  filtered.metrics.map((m) => m.unit),
  ["W", "J", "kg·m^2·s^-4"],
);
close(filtered.metrics[0].value, 28000 / 3);
close(filtered.metrics[1].value, 24);
close(filtered.metrics[2].value, 26000000 / 7);

// Stable OLS with an offset much larger than the observed span.
const origin = 999999999000;
const fit = await query(
  [
    [origin, 5],
    [origin + 1, 8],
    [origin + 2, 11],
    [origin + 3, 14],
  ],
  [pair("slope"), pair("intercept"), pair("r2"), single("stdev")],
);
close(fit.metrics[0].value, 3);
close(fit.metrics[1].value, 5 - 3 * origin);
close(fit.metrics[2].value, 1);
close(fit.metrics[3].value, Math.sqrt(15));

// Squaring an extremely small (but finite) value would underflow without
// scaling. Results here must retain both their variation and their slope.
const tiny = await query(
  [
    [0, 0],
    [1e-240, 3e-240],
    [2e-240, 6e-240],
  ],
  [pair("slope"), pair("r2"), single("stdev"), single("rms")],
);
close(tiny.metrics[0].value, 3);
close(tiny.metrics[1].value, 1);
close(tiny.metrics[2].value / 1e-240, 3);
close(tiny.metrics[3].value / 1e-240, Math.sqrt(15));

const elasticity = await query(
  [
    [0, 2],
    [0.001, 202],
    [0.002, 402],
  ],
  [pair("slope"), pair("intercept"), at(0.0015)],
  ["Strain", "Stress [MPa]"],
);
assert.deepEqual(
  elasticity.metrics.map((m) => m.unit),
  ["Pa", "MPa", "MPa"],
);
const equations = elasticity.metrics.map((m, i) => ({
  id: String(i),
  text: indexedMetricText(["modulus", "preload", "midpoint"][i], m),
  mathVersion: 3,
}));
equations.push({
  id: "4",
  text: "predicted := preload + modulus * 0.0015",
  mathVersion: 3,
});
const solved = calculate(equations);
assert.equal(solved.errors.size, 0);
close(solved.values.get("modulus").value, 200e9);
close(solved.values.get("predicted").value, 302e6);
close(solved.values.get("midpoint").value, 302e6);
const huge = await query(
  [
    [0, 1e12],
    [1, 1e12],
  ],
  [single("sum")],
);
assert.equal(
  indexedMetricText("total", huge.metrics[0]),
  "total := 2000000000000",
);
assert.throws(() => measurementText("raw", "2000000000000", "1"));

const gaps = await query(
  [
    [0, 0],
    [1, 2],
    [2, ""],
    [3, 6],
    [4, 8],
    [5, "bad"],
  ],
  [pair("integral"), at(0.5), at(2), at(3), at(9), mean, single("count")],
);
assert.deepEqual(
  gaps.metrics.map((m) => m.value),
  [8, 1, null, 6, null, 4, 5],
);
assert.deepEqual(
  gaps.metrics.map((m) => m.count),
  [4, 4, 4, 4, 4, 4, 5],
);
assert.match(gaps.metrics[2].error, /gap/);
assert.throws(() => indexedMetricText("partial", gaps.metrics[4]));
const turning = await query(
  [
    [2, 5],
    [0, 1],
    [2, 9],
  ],
  [at(0), at(1), at(2), pair("integral")],
);
assert.deepEqual(
  turning.metrics.map((m) => m.value),
  [1, null, null, 4],
);
assert.match(turning.metrics[1].error, /Several/);
const retraced = await query(
  [
    [0, 0],
    [10, 1],
    [0, 0],
  ],
  [at(1)],
);
assert.equal(retraced.metrics[0].value, 0.1);
const descending = await query(
  [
    [3, 5],
    [1, 1],
  ],
  [at(2), pair("integral")],
);
assert.deepEqual(
  descending.metrics.map((m) => m.value),
  [3, -6],
);
const degenerate = await query(
  [
    [2, 1],
    [2, 3],
  ],
  [pair("slope"), pair("r2"), pair("intercept"), mean],
);
assert.deepEqual(
  degenerate.metrics.map((m) => m.value),
  [null, null, null, 2],
);
assert.match(degenerate.metrics[0].error, /distinct/);
const constant = await query(
  [
    [1, 5],
    [2, 5],
  ],
  [pair("r2"), pair("slope")],
);
assert.deepEqual(
  constant.metrics.map((m) => m.value),
  [null, 0],
);
const empty = await query([[1, ""]], metrics);
for (const [i, m] of empty.metrics.entries()) {
  assert.equal(m.count, 0);
  if (metrics[i].op === "count") assert.equal(m.value, 0);
  else {
    assert.equal(m.value, null);
    assert.ok(m.error);
  }
}
const temperature = await query(
  [
    [1, 5],
    [2, 7],
  ],
  [
    mean,
    single("stdev"),
    pair("slope"),
    single("sum"),
    single("rms"),
    pair("integral"),
  ],
  ["t [s]", "T [°C]"],
);
assert.deepEqual(
  temperature.metrics.map((m) => m.value),
  [6, Math.sqrt(2), 2, null, null, null],
);
assert.deepEqual(
  temperature.metrics.slice(0, 3).map((m) => m.unit),
  ["°C", "K", "s^-1·K"],
);
for (const [i, m] of temperature.metrics.slice(0, 3).entries())
  assert.ok(indexedMetricText("temp" + i, m));
const unknown = await query(
  rows,
  [mean, single("count")],
  ["t", "bad [notAUnit]"],
);
assert.equal(unknown.metrics[0].value, null);
assert.equal(unknown.metrics[1].value, 4);

for (const metric of [
  null,
  {},
  [],
  { op: "median", column: 0 },
  { op: "mean", column: 2 },
  { op: "min", column: 0, x: 1 },
  single("slope"),
  { ...pair("slope"), x: -1 },
  pair("interpolate"),
  at(NaN),
  at(Infinity),
  { ...at(1), extra: true },
]) {
  assert.throws(() => validateIndexedMetric(metric, 2));
}
for (const list of [null, [], {}, [single("slope")]])
  await assert.rejects(query(rows, list));

// A tiny visual sample and a late page must have no effect on any metric.
const n = 1_000_000;
async function* ramp() {
  for (let first = 1; first <= n; first += 8192) {
    const size = Math.min(n - first + 1, 8192);
    const x = Array.from({ length: size }, (_, i) => String(first + i));
    yield { first, columns: [x, x.map((t) => String(2 * Number(t) + 1))] };
  }
}
const full = await evaluateIndexedAnalysis(
  ramp(),
  source(["t", "y"], n),
  { columns: [0, 1], visual: { layers: [{ mark: "point", x: 0, y: 1 }] } },
  {
    offset: n - 1,
    limit: 1,
    buckets: 2,
    metrics: [mean, pair("slope"), pair("integral"), at(100000.5)],
  },
);
assert.ok(full.marks.length < 20);
assert.equal(full.items[0].sourceRow, n);
assert.equal(full.metrics[0].count, n);
close(full.metrics[0].value, n + 2);
close(full.metrics[1].value, 2);
close(full.metrics[2].value, (n - 1) * (n + 2));
close(full.metrics[3].value, 200002);

let scans = 0;
const input = source(["t", "y"], rows.length);
const pages = analysisPages(({ analysis, request }) => {
  scans++;
  return query(rows, request.metrics, input.headers, analysis, request);
});
const read = (metrics) =>
  pages(input, { columns: [0, 1] }, { ...page, metrics });
const first = await read([at(1)]);
assert.equal(first.metrics[0].value, 5);
assert.ok(Object.isFrozen(first.metrics));
await read([at(1)]);
assert.equal(scans, 1);
assert.equal((await read([at(2)])).metrics[0].value, 7);
assert.equal((await read([mean])).metrics[0].value, 6);
assert.equal(scans, 3);

console.log(
  "Indexed CSV metrics: multiple reductions, stable regression, derived units, integration, interpolation, selection, worksheet round-trip and cache identity pass.",
);
