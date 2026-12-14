import assert from "node:assert/strict";
import { heater } from "./visualization-fixture.mjs";
import {
  liveTable,
  describeLiveQuery,
  validateLiveQuery,
  queryReferences,
} from "../src/regions/liveTable.ts";

const { session: s, dataset: source, power, resistance } = heater();
try {
  const add = (csv) => s.importData("measurements.csv", csv, { x: 0, y: 0 });
  const lookup = add(
    "supply [V],mean [kW],run\n14,0.025,B\n10,0.013,A\n12,0.018,A\n,0.5,E",
  );
  const input = s.state.plots[0].input;
  const model = { input, output: power, column: 0 };
  const join = { source: lookup, left: 0, right: 0, method: "linear" };
  const query = {
    source,
    join,
    model,
    derive: [
      { name: "Error", formula: "c1-c5" },
      { name: "Correction", formula: "c3-c5" },
      { name: "Error (%)", formula: "100*c6/c5" },
    ],
  };
  const run = (q) => liveTable(s.state, q);
  const before = s.state;
  const table = run(query);
  assert.equal(s.state, before);
  assert.equal(table, run(structuredClone(query)));
  assert.throws(() => {
    table.rows[1].values[1] = 0;
  }, TypeError);
  const changed = {
    ...s.state,
    regions: s.state.regions.map((r) =>
      r.id === lookup
        ? {
            ...r,
            data: { ...r.data, csv: r.data.csv.replace("0.018", "0.019") },
          }
        : r,
    ),
  };
  assert.equal(liveTable(changed, query).rows[1].values[7], 1);
  assert.equal(run(query).rows[1].values[7], 0);
  assert.deepEqual(queryReferences(query), [source, lookup, input, power]);
  assert.deepEqual(table.units, ["V", "W", "V", "kW", "", "W", "W", "W", ""]);
  assert.equal(table.rows.length, 4);
  assert.deepEqual(
    table.rows.map((r) => r.values[5]),
    [10.125, 18, 21.125, 32],
  );
  assert.equal(table.rows[0].values[6], -0.125);
  assert.ok(Math.abs(table.rows[0].values[8] + 100 / 81) < 1e-10);
  assert.equal(table.rows[1].values[7], 0);
  assert.equal(table.rows[2].values[7], 0.375);
  assert.equal(table.rows[2].values[6], null);
  assert.equal(table.rows[2].values[8], null);
  assert.deepEqual(table.rows[2].values.slice(2, 5), [13, 0.0215, null]);
  assert.deepEqual(table.rows[2].sources, [
    { id: source, row: 3 },
    { id: lookup, row: 3 },
    { id: lookup, row: 1 },
  ]);
  assert.deepEqual(table.rows[1].sources, [
    { id: source, row: 2 },
    { id: lookup, row: 3 },
  ]);
  for (const i of [0, 3])
    assert.deepEqual(table.rows[i].values.slice(2, 5), [null, null, null]);
  assert.equal(
    run({ source, join: { ...join, method: "exact" } }).rows[2].values[2],
    null,
  );
  assert.equal(
    run({ source, join: { ...join, method: "exact" } }).rows[1].values[2],
    12,
  );
  const unlabeled = add("Supply,Run\n9,A\n12,A\n15,B\n,B");
  assert.throws(() => run({ source: unlabeled, model }), /units/);
  assert.deepEqual(
    run({ source: unlabeled, model: { ...model, unit: "V" } }).rows.map((r) =>
      r.values.at(-1),
    ),
    [10.125, 18, 28.125, null],
  );
  const textSource = add("run,trial\nB,two\nA,one");
  const grouped = {
    source: unlabeled,
    join: { source: textSource, left: 1, right: 0, method: "exact" },
    group: { by: [3], column: 0, op: "mean" },
    sort: { column: 1, descending: true },
  };
  assert.deepEqual(describeLiveQuery(s.state, grouped), {
    headers: ["trial", "mean(Supply)"],
    units: ["", ""],
  });
  const groupedRows = run(grouped).rows;
  assert.deepEqual(
    groupedRows.map((r) => r.values),
    [
      ["two", 15],
      ["one", 10.5],
    ],
  );
  assert.deepEqual(groupedRows[0].sources, [
    { id: unlabeled, row: 3 },
    { id: textSource, row: 1 },
    { id: unlabeled, row: 4 },
  ]);
  for (const [op, value] of [
    ["sum", 36],
    ["mean", 12],
    ["min", 9],
    ["max", 15],
    ["count", 3],
  ]) {
    const q = { source: unlabeled, group: { by: [], column: 0, op } };
    assert.deepEqual(run(q).rows[0].values, [value]);
  }
  assert.deepEqual(
    run({ ...grouped, filter: { column: 1, op: "=", value: "A" } }).rows.map(
      (r) => r.values,
    ),
    [["one", 10.5]],
  );
  assert.deepEqual(
    run({ source: unlabeled, sort: { column: 0, descending: true } }).rows.map(
      (r) => r.values[0],
    ),
    [15, 12, 9, null],
  );
  assert.deepEqual(
    run({
      source: unlabeled,
      normalize: { column: 0, method: "minmax" },
      filter: { column: 2, op: ">", value: 0 },
    }).rows.map((r) => r.values[2]),
    [0.5, 1],
  );
  assert.ok(
    Math.abs(
      run({ source: unlabeled, normalize: { column: 0, method: "zscore" } })
        .rows[2].values[2] - Math.sqrt(1.5),
    ) < 1e-10,
  );

  const temp = add("hot [°C],cold [°C],factor\n20,15,0\n50,26,2");
  assert.deepEqual(
    run({
      source: temp,
      derive: [
        { name: "delta", formula: "c0-c1" },
        { name: "quotient", formula: "c3/c2" },
      ],
    }).rows.map((r) => r.values[4]),
    [null, 12],
  );
  assert.throws(
    () => run({ source: temp, group: { by: [], column: 0, op: "sum" } }),
    /temperature/,
  );
  assert.deepEqual(
    run({ source, join: { source, left: 0, right: 0, method: "exact" } })
      .rows[1].sources,
    [{ id: source, row: 2 }],
  );
  const distance = add("distance [m],duration [s]\n1,2\n2,3");
  const lookupMM = add("position [mm],label\n2000,end\n1000,start");
  assert.deepEqual(
    run({
      source: distance,
      join: { source: lookupMM, left: 0, right: 0, method: "exact" },
    }).rows.map((r) => r.values[3]),
    ["start", "end"],
  );
  const duplicate = add("supply [V],id\n12,A\n12,B");
  for (const method of ["exact", "linear"])
    assert.throws(
      () => run({ source, join: { ...join, source: duplicate, method } }),
      /unique/,
    );
  for (const invalid of [
    { source: power },
    { source: "gone" },
    { source, arbitrary: true },
    { source, join: null },
    { source, join: { ...join, left: 3 } },
    { source, join: { ...join, right: 2 } },
    { source, join: { ...join, method: "script" } },
    { source, model: { ...model, unit: "kW" } },
    { source, model: { ...model, output: resistance } },
    { source, model: { ...model, column: 1 } },
    { source, normalize: { column: 1, method: "bogus" } },
    { source, sort: { column: 2 } },
    { source, filter: { column: 0, op: "=", value: NaN } },
    { source, group: { by: [1, 1], op: "max", column: 0 } },
    { source, group: { by: [], column: 0, op: "max" }, sort: { column: 1 } },
    ...["c1+c0", "c2", "c0+input", "window.alert(1)", "c1=9"].map(
      (formula) => ({ source, derive: [{ name: "X", formula }] }),
    ),
  ])
    assert.throws(() => validateLiveQuery(s.state, invalid));
  assert.ok(s.write(resistance, "resistance = 4 ohm").ok);
  assert.equal(run(query).rows[1].values[5], 36);
  assert.equal(table.rows[1].values[5], 18);
  s.switchContext(s.state.contexts.find((c) => c.label === "Economy").id);
  assert.equal(run(query).rows[1].values[5], 18);
  s.switchContext("original");
  assert.equal(run(query).rows[1].values[5], 36);
  const unresolved = {
    ...s.state,
    regions: s.state.regions.map((r) =>
      r.id === power ? { ...r, text: "power = pending" } : r,
    ),
  };
  assert.doesNotThrow(() => validateLiveQuery(unresolved, query, true));
  assert.throws(() => validateLiveQuery(unresolved, query), /Resolve/);
  assert.throws(() =>
    validateLiveQuery(
      unresolved,
      { ...query, model: { ...model, output: "gone" } },
      true,
    ),
  );
  console.log(
    "Live table joins, interpolation, worksheet predictions, unit-aware formulas, normalization, grouping and source rows pass.",
  );
} finally {
  s.dispose();
}
