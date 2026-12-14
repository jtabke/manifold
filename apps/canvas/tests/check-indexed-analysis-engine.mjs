import assert from "node:assert/strict";
import { evaluateIndexedAnalysis } from "../src/regions/indexedAnalysisEngine.ts";
import { visualData } from "../src/regions/customVisual.ts";
import { liveTable } from "../src/regions/liveTable.ts";

const page = { offset: 0, limit: 20 };
const source = (headers, rows) => ({
  headers,
  rows,
  name: "measurements.csv",
  key: crypto.randomUUID(),
  bytes: rows * 16,
  digest: "a".repeat(64),
});
function query(headers, rows, analysis, request = page, blockSize = 2) {
  async function* stream() {
    for (let offset = 0; offset < rows.length; offset += blockSize) {
      const batch = rows.slice(offset, offset + blockSize);
      yield {
        first: offset + 1,
        columns: analysis.columns.map((i) => batch.map((row) => row[i])),
      };
    }
  }
  return evaluateIndexedAnalysis(
    stream(),
    source(headers, rows.length),
    analysis,
    request,
  );
}

const count = 1_000_000;
const large = source(["time", "value"], count);
async function* million() {
  for (let first = 1; first <= count; first += 8192) {
    const n = Math.min(count - first + 1, 8192);
    const columns = [
      Array.from({ length: n }, (_, i) => String(first + i)),
      Array(n).fill("2"),
    ];
    if (first + n > count) {
      columns[1][n - 3] = "12345";
      columns[1][n - 2] = "";
    }
    yield { first, columns };
  }
}
const line = { mark: "line", x: 0, y: 2 };
const full = {
  columns: [0, 1],
  derive: [{ name: "Double", formula: "c1*2" }],
  visual: { layers: [line] },
};
const result = await evaluateIndexedAnalysis(million(), large, full, {
  offset: count - 3,
  limit: 3,
  buckets: 32,
});
assert.equal(result.matched, count);
assert.equal(result.total, count);
assert.deepEqual(
  result.items.map((item) => item.values[2]),
  [24690, null, 4],
);
assert.ok(result.marks.length <= 32 * 6);
assert.equal(result.marks[0].sourceRow, 1);
assert.equal(result.marks.at(-1).sourceRow, count);
assert.deepEqual(result.marks.at(-1).breakBefore, [0]);
assert.ok(
  result.marks.some((p) => p.sourceRow === count - 2 && p.values[2] === 24690),
);
const total = await evaluateIndexedAnalysis(
  million(),
  large,
  { columns: [0, 1], group: { by: [], column: 1, op: "sum" } },
  page,
);
assert.deepEqual(total.items, [
  { row: 1, memberCount: count, values: [2 * (count - 2) + 12345] },
]);
assert.deepEqual(total.marks, []);

const headers = ["Run", "Time [s]", "Distance [mm]", "Kind"];
const rows = [
  ["A", "0", "1000", "test"],
  ["B", "", "1200", "test"],
  ["A", "2", "3000", "test"],
  ["B", "4", "4000", "test"],
  ["A", "3", "9000", "test"],
  ["C", "1", "4000", "calibration"],
  ["B", "1", "txt", "test"],
];
const derive = [
  { name: "Speed", formula: "c1/c0" },
  { name: "Squared", formula: "c4^2" },
];
const projected = { columns: [1, 2, 0, 3], derive };
const all = await query(headers, rows, projected);
assert.deepEqual(
  all.items.map((r) => r.values[4]),
  [null, null, 1.5, 1, 3, 4, null],
);
assert.deepEqual(
  all.items.map((r) => r.values[5]),
  [null, null, 2.25, 1, 9, 16, null],
);
// The same formulas must give identical units and values in embedded tables.
const reordered = [headers, ...rows]
  .map((r) => projected.columns.map((i) => r[i]).join(","))
  .join("\n");
const embedded = liveTable(
  { regions: [{ id: "t", data: { name: "embedded.csv", csv: reordered } }] },
  { source: "t", derive },
);
assert.deepEqual(all.units, embedded.units);
assert.deepEqual(all.headers, embedded.headers);
assert.deepEqual(
  all.items.map((item) => item.values),
  embedded.rows.map((r) => r.values),
);

const filtered = {
  ...projected,
  filters: [
    { column: 3, op: "=", value: "test" },
    { column: 4, op: ">=", value: 1 },
  ],
};
const sparse = await query(headers, rows, filtered, { offset: 1, limit: 1 });
assert.equal(sparse.matched, 3);
assert.equal(sparse.total, 3);
assert.deepEqual(
  sparse.items.map((i) => [i.row, i.sourceRow]),
  [[2, 4]],
);
for (const [op, expected] of [
  ["count", 2],
  ["mean", 2.25],
  ["min", 1.5],
  ["max", 3],
  ["sum", 4.5],
]) {
  const group = { by: [2, 3], column: 4, op };
  const grouped = await query(headers, rows, { ...filtered, group });
  assert.equal(grouped.matched, 3);
  assert.equal(grouped.total, 2);
  assert.deepEqual(grouped.items[0], {
    row: 1,
    values: ["A", "test", expected],
    memberCount: 2,
  });
  assert.equal(grouped.units.at(-1), op === "count" ? "" : all.units[4]);
}
const grouped = {
  ...filtered,
  group: { by: [2], column: 4, op: "mean" },
  visual: { layers: [{ mark: "bar", x: 0, y: 1 }] },
};
const groupedPage = await query(headers, rows, grouped, {
  offset: 1,
  limit: 1,
  buckets: 1,
});
assert.equal(groupedPage.items[0].row, 2);
assert.deepEqual(
  groupedPage.marks.map((m) => m.values),
  [
    ["A", 2.25],
    ["B", 1],
  ],
);
const members = await query(headers, rows, grouped, {
  offset: 1,
  limit: 1,
  membersOf: 1,
});
assert.deepEqual(members.items, [{ ...all.items[4], row: 2 }]);
assert.equal(members.total, 2);
assert.equal(members.matched, 3);
assert.deepEqual(members.units, all.units);
assert.deepEqual(members.marks, []);
await assert.rejects(
  query(headers, rows, grouped, { ...page, membersOf: 3 }),
  /summary row/,
);
const empty = {
  columns: [0],
  filters: [{ column: 0, value: "absent", op: "=" }],
  group: { by: [], column: 0, op: "count" },
};
assert.deepEqual((await query(headers, rows, empty)).items, [
  { row: 1, values: [0], memberCount: 0 },
]);
assert.equal(
  (await query(headers, rows, empty, { ...page, membersOf: 1 })).total,
  0,
);
await assert.rejects(
  query(headers, rows, {
    columns: [1, 2],
    derive: [{ name: "bad", formula: "c0+c1" }],
  }),
  /units/i,
);
await assert.rejects(
  query(["T [°C]"], [["1"]], {
    columns: [0],
    group: { by: [], column: 0, op: "sum" },
  }),
  /temperature/,
);
await assert.rejects(
  query(["v"], [["0"], ["0"]], {
    columns: [0],
    derive: [{ name: "bad", formula: "1/c0" }],
  }),
  /zero/,
);
const unstable = [["1000000000000"], ["0.000001"], ["-1000000000000"]];
assert.equal(
  (
    await query(["v"], unstable, {
      columns: [0],
      group: { by: [], column: 0, op: "sum" },
    })
  ).items[0].values[0],
  1e-6,
);
const huge = await query(["v"], [["1"], ["1"], ["1"]], {
  columns: [0],
  derive: [{ name: "large", formula: "c0*1e308" }],
  group: { by: [], column: 1, op: "mean" },
});
assert.equal(huge.items[0].values[0], 1e308);

// Native scalar keys keep empty, numeric and text groups separate. Sparse
// result windows and drill-down windows must not change the total.
const keys = [
  ["", "2"],
  ["null", "abc"],
  ["", ""],
  ["01", "4"],
  ["1", "8"],
  ["[]", "7"],
];
const groupedKeys = {
  columns: [0, 1],
  group: { by: [0], column: 1, op: "count" },
};
const keyPage = await query(["key", "value"], keys, groupedKeys, {
  offset: 0,
  limit: 3,
});
assert.equal(keyPage.total, 4);
assert.deepEqual(
  keyPage.items.map((item) => item.values),
  [
    [null, 1],
    ["null", 1],
    [1, 2],
  ],
);
assert.equal(keyPage.items[0].memberCount, 2);
assert.deepEqual(
  (
    await query(["key", "value"], keys, groupedKeys, { ...page, membersOf: 1 })
  ).items.map((i) => i.sourceRow),
  [1, 3],
);
assert.deepEqual(
  (
    await query(["key", "value"], keys, groupedKeys, { ...page, membersOf: 4 })
  ).items.map((i) => i.sourceRow),
  [6],
);

// Independent layers have distinct gaps. A skipped record must never bridge a line.
const layers = [
  { mark: "area", x: 0, y: 1 },
  { mark: "line", x: 0, y: 2 },
  { mark: "point", x: 0, y: 3, sizeBy: 4 },
];
const matrix = Array.from({ length: 500 }, (_, i) => [
  String(i),
  i === 100 ? "" : String(i),
  i === 300 ? "" : String(2 * i),
  String(i),
  i === 200 ? "5000" : "1",
]);
const options = { columns: [0, 1, 2, 3, 4], visual: { layers } };
const marks = await query(["x", "y", "z", "a", "b"], matrix, options, {
  ...page,
  buckets: 1,
});
assert.deepEqual(
  marks.marks.map((p) => [p.row, p.breakBefore]),
  [
    [1, undefined],
    [201, [0]],
    [500, [1]],
  ],
);
const data = visualData({ ...marks, rows: marks.marks }, options.visual);
assert.equal(data[0].data[1].breakBefore, true);
assert.equal(data[1].data[1].breakBefore, undefined);
assert.equal(data[1].data[2].breakBefore, true);
assert.deepEqual(
  await query(
    ["x", "y", "z", "a", "b"],
    matrix,
    options,
    { ...page, buckets: 1 },
    105,
  ),
  marks,
);
async function* truncated() {
  yield { first: 1, columns: [["1"], ["2"]] };
}
await assert.rejects(
  evaluateIndexedAnalysis(truncated(), large, full, page),
  /incomplete/,
);
console.log(
  "Full-source analysis: million-row formula, extrema, gaps, summaries, provenance, paged members and embedded table parity pass.",
);
