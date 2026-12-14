import assert from "node:assert/strict";
import {
  evaluateIndexedAnalysis,
  scanColumns,
} from "../src/regions/indexedAnalysisEngine.ts";
import { analysisPages } from "../src/regions/indexedAnalysisPages.ts";
import {
  selectionPredicate,
  validateIndexedSelection,
} from "../src/regions/indexedSelection.ts";

const rows = [
  // time, batch, voltage, channel, watts, size
  ["0", "A", "2", "7", "100", "1"],
  ["1", "A", "2", "7", "10", "1"],
  ["2", "B", "3", "7", "20", "1"],
  ["3", "A", "4", "7", "30", "1"],
  ["4", "C", "3", "", "40", "1"],
  ["5", "A", "2", "", "50", ""],
  ["5", "A", "", "", "60", "2"],
  ["5", "A", "txt", "", "70", "2"],
  ["5", "A", "3", "", "80", "1"],
];
const source = Object.freeze({
  name: "lab.csv",
  key: crypto.randomUUID(),
  digest: "a".repeat(64),
  bytes: 240,
  rows: rows.length,
  headers: Object.freeze([
    "Time [s]",
    "Batch",
    "Voltage [V]",
    "Channel",
    "Power [W]",
    "Size",
  ]),
});
const chart = {
  columns: [2, 0, 5, 3, 1],
  derive: [{ name: "Double", formula: "c0 * 2" }],
  filters: [{ column: 1, op: ">", value: 0 }],
  visual: { layers: [{ mark: "point", x: 1, y: 5, sizeBy: 2 }] },
};
const brush = { x: 1, y: 5, xRange: [0, 5], yRange: [4, 8] };
const linked = { analysis: chart, selection: brush };
const peer = {
  columns: [1, 4],
  derive: [{ name: "Scaled", formula: "c1 * 2" }],
  filters: [{ column: 2, op: ">=", value: 30 }],
  group: { by: [0], column: 2, op: "sum" },
  visual: { layers: [{ mark: "bar", x: 0, y: 1 }] },
};
const page = { offset: 0, limit: 10 };
function run(analysis, request) {
  async function* stream() {
    const columns = scanColumns(analysis, request);
    for (let i = 0; i < rows.length; i += 3) {
      const batch = rows.slice(i, i + 3);
      yield {
        first: i + 1,
        columns: columns.map((c) => batch.map((r) => r[c])),
      };
    }
  }
  return evaluateIndexedAnalysis(stream(), source, analysis, request);
}
function records(analysis, selection) {
  return run(
    { columns: [4] },
    { ...page, linked: { analysis, selection } },
  ).then((r) => r.items.map((item) => item.sourceRow));
}

// Inclusive numeric brush. Skip nonnumeric anchors, hidden records and gaps,
// even when the extra size channel is absent from the peer's projection.
assert.deepEqual(scanColumns(peer, { ...page, linked }), [1, 4, 2, 0, 5, 3]);
assert.deepEqual(await records(chart, brush), [2, 3, 4, 5, 9]);
const grouped = await run(peer, { ...page, linked, buckets: 1 });
assert.equal(grouped.matched, 4);
assert.deepEqual(
  grouped.items.map((r) => r.values),
  [
    ["B", 40],
    ["A", 220],
    ["C", 80],
  ],
);
assert.deepEqual(grouped.marks[1], {
  row: 2,
  values: ["A", 220],
  memberCount: 2,
});
const members = await run(peer, {
  ...page,
  linked,
  membersOf: 2,
  offset: 1,
  limit: 1,
});
assert.equal(members.total, 2);
assert.deepEqual(members.items, [
  { row: 2, sourceRow: 9, values: ["A", 80, 160], memberCount: 1 },
]);
assert.deepEqual(await records(chart, { row: 1 }), []);
assert.deepEqual(await records(chart, { row: 3 }), [3]);

// Typed composite keys include null and use derived values and driver filters.
const summary = {
  columns: chart.columns,
  derive: chart.derive,
  filters: chart.filters,
  group: { by: [3, 4], column: 0, op: "mean" },
};
assert.deepEqual(await records(summary, { keys: [7, "A"] }), [2, 4]);
assert.deepEqual(await records(summary, { keys: ["7", "A"] }), []);
assert.deepEqual(await records(summary, { keys: [null, "A"] }), [6, 7, 8, 9]);
const selectedGroup = selectionPredicate(
  summary,
  { keys: [null, "A"] },
  "result",
);
assert.deepEqual(
  (await run(summary, page)).items
    .filter((r) => selectedGroup(r.values))
    .map((r) => r.memberCount),
  [4],
);
const by = (columns) => ({
  ...summary,
  group: { ...summary.group, by: columns },
});
assert.deepEqual(await records(by([5]), { keys: [6] }), [3, 5, 9]);
assert.deepEqual(await records(by([]), { keys: [] }), [2, 3, 4, 5, 6, 7, 8, 9]);

// A brush's interior contains observations absent from the display sample.
const partial = await run(chart, { ...page, buckets: 1 });
const selectedRow = selectionPredicate(chart, brush, "result");
assert.deepEqual(
  partial.items
    .filter((r) => selectedRow(r.values, r.sourceRow))
    .map((r) => r.sourceRow),
  [2, 3, 4, 5, 9],
);
const interior = partial.items.find(
  (item) =>
    item.sourceRow === 5 &&
    !partial.marks.some((mark) => mark.row === item.row),
);
assert.ok(interior);
assert.deepEqual(await records(chart, { ...brush, xRange: [4, 4] }), [5]);

for (const selection of [
  null,
  [],
  {},
  { row: 0 },
  { row: 1.1 },
  { row: 10 },
  { row: 1, keys: [] },
  { keys: [] },
  { ...brush, x: 0 },
  { ...brush, y: 4 },
  { ...brush, other: 1 },
  { ...brush, xRange: [3, 1] },
  { ...brush, yRange: [NaN, 3] },
  { ...brush, xRange: [0, Infinity] },
  { ...brush, xRange: [0] },
  { ...brush, yRange: ["0", 3] },
  { ...brush, yRange: {} },
])
  assert.throws(() => validateIndexedSelection(source, chart, selection));
for (const selection of [
  { row: 1 },
  brush,
  { keys: [] },
  { keys: [1] },
  { keys: [true, "A"] },
  { keys: [1, {}] },
  { keys: [null, Infinity] },
  { keys: Array(2) },
])
  assert.throws(() => validateIndexedSelection(source, summary, selection));
assert.throws(() =>
  validateIndexedSelection(
    source,
    { ...chart, visual: { ...chart.visual, xLog: true } },
    brush,
  ),
);

// Pages retain the driver, filters and exact selection in the scan identity.
let scans = 0;
const fetch = analysisPages(async ({ analysis, request }) => {
  scans++;
  return run(analysis, request);
});
const first = { ...page, linked: structuredClone(linked), limit: 1 };
const pending = fetch(source, peer, first);
first.linked.selection.xRange[0] = 4;
assert.deepEqual((await pending).items[0].values, ["B", 40]);
assert.deepEqual(
  (await fetch(source, peer, { ...page, linked, offset: 1 })).items[0].values,
  ["A", 220],
);
assert.equal(scans, 1);
assert.deepEqual((await fetch(source, peer, first)).items[0].values, ["C", 80]);
first.linked.analysis.filters = [{ column: 1, op: "=", value: 5 }];
assert.deepEqual((await fetch(source, peer, first)).items[0].values, [
  "A",
  160,
]);
assert.equal(scans, 3);
for (const invalid of [
  null,
  {},
  { ...linked, extra: true },
  { ...linked, selection: { row: -1 } },
  { ...linked, analysis: { ...chart, columns: [10] } },
])
  await assert.rejects(fetch(source, peer, { ...page, linked: invalid }));
assert.equal(scans, 3);
console.log(
  "Linked CSV selections preserve exact records, derived brushes, typed group keys, result pages and cache identity.",
);
