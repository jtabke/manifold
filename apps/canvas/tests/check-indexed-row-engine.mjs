import assert from "node:assert/strict";
import { heater } from "./visualization-fixture.mjs";
import { compileIndexedModel } from "../src/regions/indexedModelCompiler.ts";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "../src/regions/indexedAnalysisEngine.ts";

const snapshot = (name, headers, rows) => ({
  name,
  headers,
  rows,
  bytes: 20 * rows,
  key: crypto.randomUUID(),
  digest: "a".repeat(64),
});
const sourceRows = [
  [0, 8.1, "B"],
  [1, 18.5, "A"],
  [2, 31.5, "B"],
  [3, 28, "C"],
  ["", 7, "A"],
];
// Deliberately unsorted, across blocks, with a missing key.
const calibration = [
  ["x", "high", 16, 2000],
  ["y", "missing", 13, ""],
  ["z", "low", 8, 0],
];
const source = snapshot(
  "runs.csv",
  ["time [s]", "measured [W]", "run"],
  sourceRows.length,
);
const lookup = snapshot(
  "calibration.csv",
  ["unused", "tag", "supply [V]", "time [ms]"],
  calibration.length,
);
const join = {
  source: "calibration",
  left: 1,
  right: 3,
  method: "linear",
  columns: [2, 1],
};
const { session, power } = heater();
const model = { column: 2, input: session.state.plots[0].input, output: power };
const compiled = compileIndexedModel(session.state, model);
session.dispose();
const inputs = { lookup, model: structuredClone(compiled) };
const analysis = {
  columns: [1, 0],
  join,
  model,
  derive: [
    { name: "Residual", formula: "c0-c4" },
    { name: "Smoothed", formula: "rollingMean(c4,2)" },
  ],
  visual: { layers: [{ mark: "point", x: 1, y: 4 }] },
};
async function* blocks(rows, columns, size = 2) {
  for (let i = 0; i < rows.length; i += size) {
    const batch = rows.slice(i, i + size);
    yield {
      first: i + 1,
      columns: columns.map((c) => batch.map((row) => String(row[c]))),
    };
  }
}
const reads = [];
function readLookup(source, columns) {
  reads.push([source.key, columns]);
  return blocks(calibration, columns, 1);
}
const run = (a = analysis, patch = {}, read = readLookup) => {
  const request = { offset: 0, limit: 5, inputs, ...patch };
  return evaluateIndexedAnalysis(
    blocks(sourceRows, scanColumns(a, request)),
    source,
    a,
    request,
    read,
  );
};

const result = await run(analysis, {
  buckets: 5,
  metrics: [{ op: "mean", column: 4 }],
});
assert.deepEqual(reads, [[lookup.key, [3, 2, 1]]]);
assert.deepEqual(result.units, ["W", "s", "V", "", "W", "W", "W"]);
assert.deepEqual(
  result.items.map((r) => r.lookupRows),
  [[3], [3, 1], [1], undefined, undefined],
);
assert.deepEqual(
  result.items.map((r) => r.sourceRow),
  [1, 2, 3, 4, 5],
);
assert.deepEqual(
  result.items.map((r) => r.values.slice(2, 5)),
  [
    [8, "low", 8],
    [12, null, 18],
    [16, "high", 32],
    [null, null, null],
    [null, null, null],
  ],
);
assert.deepEqual(
  result.items.map((r) => r.values[6]),
  [null, 13, 25, null, null],
);
assert.deepEqual(result.items[1].values.slice(5), [0.5, 13]);
assert.deepEqual(result.metrics, [{ value: 58 / 3, unit: "W", count: 3 }]);
assert.deepEqual(
  result.marks.find((m) => m.sourceRow === 2).lookupRows,
  [3, 1],
);

// The driver and target keep their own projections. Selection on a
// computed mark must not change the prior row used by a rolling window.
const linked = {
  analysis,
  selection: { x: 1, y: 4, xRange: [0, 2], yRange: [17, 19] },
};
reads.length = 0;
const selected = await run(
  {
    ...analysis,
    columns: [2, 0],
    derive: [{ name: "Smoothed", formula: "rollingMean(c4,2)" }],
  },
  { linked, linkedInputs: structuredClone(inputs) },
);
assert.equal(reads.length, 1);
assert.deepEqual(
  selected.items.map((r) => r.values),
  [["A", 1, 12, null, 18, 13]],
);
const driverOnly = await run(
  { columns: [2] },
  { inputs: undefined, linked, linkedInputs: inputs },
);
assert.deepEqual(
  driverOnly.items.map((r) => r.sourceRow),
  [2],
);

const grouped = {
  ...analysis,
  group: { by: [], op: "mean", column: 4 },
  visual: undefined,
};
assert.equal((await run(grouped)).items[0].values[0], 58 / 3);
assert.deepEqual(
  (await run(grouped, { membersOf: 1, offset: 1, limit: 1 })).items[0]
    .lookupRows,
  [3, 1],
);
const exact = await run({ ...analysis, join: { ...join, method: "exact" } });
assert.deepEqual(
  exact.items.map((r) => r.values[4]),
  [8, null, 32, null, null],
);
const codes = snapshot("codes.csv", ["run", "replace"], 2);
const coded = {
  columns: [2],
  join: {
    source: "codes",
    left: 0,
    right: 0,
    method: "exact",
    columns: [1, 0],
  },
};
const mapped = await run(coded, { inputs: { lookup: codes } }, (_, columns) => {
  assert.deepEqual(columns, [0, 1]);
  return blocks(
    [
      ["A", "first"],
      ["B", "second"],
    ],
    columns,
  );
});
assert.deepEqual(
  mapped.items.map((r) => r.values[1]),
  ["second", "first", "second", null, "first"],
);

await assert.rejects(
  run(coded, { inputs: { lookup: codes } }, (_, columns) =>
    blocks(
      [
        ["A", 1],
        ["A", 2],
      ],
      columns,
      1,
    ),
  ),
  /unique/,
);
await assert.rejects(
  run(
    { ...coded, join: { ...coded.join, method: "linear" } },
    { inputs: { lookup: codes } },
    (_, columns) =>
      blocks(
        [
          ["A", 1],
          ["B", 2],
        ],
        columns,
      ),
  ),
  /numeric/,
);
await assert.rejects(run({ ...analysis, join: { ...join, left: 0 } }), /units/);
await assert.rejects(
  run({ ...analysis, model: { ...model, column: 1 } }),
  /units/,
);
await assert.rejects(
  run(analysis, {}, (_, columns) => blocks(calibration.slice(0, 2), columns)),
  /incomplete/,
);
await assert.rejects(run(analysis, { inputs: { lookup } }), /model/);
await assert.rejects(run(analysis, { inputs: { model: compiled } }), /lookup/);

// The unit supplied for an unlabeled lookup key is also its join unit.
const keys = await evaluateIndexedAnalysis(
  blocks([[8], [12]], [0]),
  snapshot("voltage.csv", ["supply [V]"], 2),
  {
    columns: [0],
    join: { source: "codes", left: 0, right: 0, method: "exact", columns: [0] },
    model: { ...model, column: 1, unit: "V" },
  },
  { offset: 0, limit: 2, inputs: { lookup: codes, model: compiled } },
  (_, columns) => blocks([[12], [8]], columns),
);
assert.deepEqual(
  keys.items.map((r) => r.values),
  [
    [8, 8, 8],
    [12, 12, 18],
  ],
);

// Stream a million primary rows. Only the final page and statistics are
// requested, but every prediction contributes to the result.
const n = 1_000_000;
async function* large() {
  const time = Array.from({ length: 10000 }, (_, i) => String(i % 2));
  for (let first = 1; first <= n; first += time.length)
    yield { first, columns: [time] };
}
const many = await evaluateIndexedAnalysis(
  large(),
  { ...source, rows: n, bytes: n * 20 },
  {
    columns: [0],
    join: { ...join, left: 0, columns: [2] },
    model: { ...model, column: 1 },
  },
  { offset: n - 1, limit: 1, inputs, metrics: [{ op: "mean", column: 2 }] },
  readLookup,
);
assert.equal(many.total, n);
assert.deepEqual(
  many.items.map((r) => r.values),
  [[1, 12, 18]],
);
assert.deepEqual(many.metrics, [{ value: 13, unit: "W", count: n }]);
console.log(
  "Indexed exact and interpolated joins, units, row lineage, linked model selections, grouped drill-down and a million worksheet predictions pass.",
);
