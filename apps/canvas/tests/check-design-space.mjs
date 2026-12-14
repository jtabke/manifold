import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { proposeValue } from "../src/regions/exploration.ts";
import { calculate } from "../src/notebook/math.ts";
import {
  designSpaceOptions,
  designSpaceDimensions,
  designCheckAt,
  evaluateDesignSpace,
  validateDesignSpace,
} from "../src/regions/designSpace.ts";

function add(s, text) {
  const id = s.create();
  assert.ok(s.write(id, text).ok);
  return id;
}
const axis = (id, low, high, steps) => ({ id, low, high, steps });

{
  const s = new RegionSession();
  const [x, y, offset, objective, limit, strict, floor, cap] = [
    "x = 2",
    "y = 1",
    "offset = 1",
    "response = 2*x + 4*y + offset",
    "limit = 13",
    "x < 3",
    "response >= 8",
    "response <= limit",
  ].map((t) => add(s, t));
  const space = {
    variables: [axis(x, 1, 3, 3), axis(y, 1, 2, 2)],
    requirements: [strict, floor, cap],
    objective: { id: objective, mode: "max" },
    cases: [
      { name: "Lower", inputs: { [offset]: 0 } },
      { name: "Higher", inputs: { [offset]: 3 } },
    ],
  };
  const original = s.state;
  const search = (patch) =>
    evaluateDesignSpace(s.state, { ...space, ...patch });
  const grid = search();
  assert.equal(grid, search({ selected: 1 }));
  assert.equal(grid, search({ focus: { view: "map", check: cap } }));
  assert.equal(designCheckAt(grid.points[4], 0, cap).margin, 0);
  assert.equal(designCheckAt(grid.points[4], -1, cap).margin, -2);
  assert.equal(designCheckAt(grid.points[2], -1, strict).pass, false);
  assert.equal(designCheckAt(grid.points[4], -1, "missing"), undefined);
  for (const focus of [
    { view: "linked" },
    { view: "map", check: x },
    { view: "overview", check: cap },
  ])
    assert.throws(() => search({ focus }), /chart/);
  assert.equal(s.state, original);
  assert.throws(() => {
    grid.points[0].inputs[x] = 100;
  });
  assert.deepEqual(
    grid.points.map((p) => p.value),
    [7, 9, 11, 11, 13, 15],
  );
  assert.deepEqual(
    grid.points.map((p) => p.pass),
    [false, true, false, true, false, false],
  );
  assert.deepEqual(grid.ranked, [3, 1]);
  assert.equal(grid.points[3].score, 10);
  assert.equal(grid.points[3].worstCase, 1);
  assert.equal(grid.points[2].cases[0].checks[0].margin, 0);
  assert.equal(grid.points[2].cases[0].checks[0].pass, false);
  assert.equal(grid.points[4].cases[0].checks[2].pass, true);
  assert.equal(grid.points[4].cases[2].checks[2].margin, -2);
  assert.deepEqual(
    grid.cases.map((c) => [c.name, c.passed, c.failed, c.unresolved]),
    [
      ["Nominal", 3, 3, 0],
      ["Lower", 3, 3, 0],
      ["Higher", 3, 3, 0],
    ],
  );
  assert.deepEqual(
    grid.failures.map((f) => [f.id, f.failed]),
    [
      [strict, 2],
      [floor, 1],
      [cap, 2],
    ],
  );
  assert.deepEqual(grid.sensitivity, [
    { id: x, span: 4, switches: 3, pairs: 4 },
    { id: y, span: 4, switches: 2, pairs: 3 },
  ]);
  // Changing a trial leaves earlier observations intact but must invalidate
  // ratings, counts and the changed case itself.
  const trial = search({
    cases: [space.cases[0], { name: "Test", inputs: { [offset]: 100 } }],
  });
  assert.equal(trial.points[1].cases[0], grid.points[1].cases[0]);
  assert.equal(trial.points[1].cases[1], grid.points[1].cases[1]);
  assert.notEqual(trial.points[1].cases[2], grid.points[1].cases[2]);
  assert.equal(trial.cases[2].passed, 0);
  assert.equal(trial.ranked.length, 0);
  assert.deepEqual(search(), grid);
  const min = search({ objective: { id: objective, mode: "min" } });
  assert.deepEqual(min.ranked, [1, 3]);
  assert.equal(min.points[1].score, 11);
  assert.equal(min.points[1].worstCase, 2);
  const target = search({
    objective: { id: objective, mode: "target", target: 11.5 },
  });
  assert.deepEqual(target.ranked, [3, 1]);
  assert.equal(target.points[3].score, 1.5);
  assert.deepEqual(
    search({ objective: { id: x, mode: "max" } }).ranked,
    [1, 3],
  );
  assert.deepEqual(search({ requirements: [] }).ranked, [5, 4, 2, 3, 1, 0]);
  const variant = search({
    cases: [{ name: "Stricter", inputs: { [offset]: 0, [limit]: 9 } }],
  });
  assert.deepEqual(variant.ranked, [1]);
  assert.equal(variant.points[3].cases[1].checks[2].bound, 9);

  const volume = search({
    variables: [...space.variables, axis(offset, 0, 3, 4)],
    cases: [],
  });
  assert.equal(volume.points.length, 24);
  assert.equal(volume.sensitivity[2].span, 3);
  for (const [i, point] of volume.points.entries()) {
    const u = 1 + (i % 3),
      v = 1 + (Math.floor(i / 3) % 2),
      w = Math.floor(i / 6),
      z = 2 * u + 4 * v + w;
    assert.equal(point.value, z);
    assert.equal(point.pass, u < 3 && z >= 8 && z <= 13);
  }
  const exposed = designSpaceOptions(original);
  assert.deepEqual(
    exposed.inputs.map((v) => v.id),
    [x, y, offset, limit],
  );
  assert.deepEqual(
    exposed.requirements.map((v) => v.id),
    space.requirements,
  );
  for (const invalid of [
    { variables: [] },
    { variables: [axis(x, 0, 1, 2), axis(x, 0, 2, 3)] },
    { variables: [axis(objective, 0, 1, 2)] },
    { variables: [axis(x, 1, 1 + Number.EPSILON, 3)] },
    { variables: [axis(x, 1, 2, 2.5)] },
    { variables: [axis(x, 1, 2, 4000)] },
    { variables: [axis(x, -Infinity, 2, 2)] },
    { requirements: [floor, floor] },
    { requirements: [objective] },
    { objective: { id: floor, mode: "max" } },
    { objective: { id: objective, mode: "target" } },
    { objective: { id: objective, mode: "min", target: 0 } },
    { objective: { id: objective, mode: "other" } },
    { cases: [{ name: "nominal", inputs: { [offset]: 1 } }] },
    { cases: [...space.cases, { name: " Lower ", inputs: { [offset]: 2 } }] },
    { cases: [{ name: "Bad", inputs: { [x]: 1 } }] },
    { cases: [{ name: "Bad", inputs: { [offset]: NaN } }] },
    { cases: [{ name: "Bad", inputs: {} }] },
    { cases: [{ name: "Bad", inputs: { [objective]: 0 } }] },
    { dimensions: { [x]: "kg" } },
    { selected: 6 },
    { selected: -1 },
    { selected: 0.5 },
    { script: "unsupported" },
    { objective: { id: objective, mode: "min", script: 1 } },
  ])
    assert.throws(() => search(invalid));
  const tooMany = Array.from({ length: 11 }, () => add(s, "x >= 0"));
  assert.throws(
    () =>
      search({
        cases: [],
        variables: [axis(x, 0, 1, 10000)],
        requirements: tooMany,
      }),
    /checks/,
  );
  s.branch();
  assert.ok(s.write(limit, "limit = 10").ok);
  assert.deepEqual(search().ranked, []);
  s.dispose();
}

{
  const s = new RegionSession();
  const [x, output, check, unresolved, other] = [
    "x = 1",
    "inverse = 1/x",
    "inverse >= 0",
    "x <= missing",
    "x >= 0",
  ].map((t) => add(s, t));
  const run = (requirements) =>
    evaluateDesignSpace(s.state, {
      variables: [axis(x, -1, 1, 3)],
      requirements,
      objective: { id: output, mode: "min" },
      cases: [],
    });
  const grid = run([check]);
  assert.deepEqual(
    grid.points.map((p) => p.pass),
    [false, null, true],
  );
  assert.deepEqual(grid.ranked, [2]);
  assert.equal(grid.points[1].score, null);
  assert.equal(grid.points[1].cases[0].checks[0].actual, null);
  assert.ok(grid.points[1].cases[0].error);
  assert.ok(grid.points[1].cases[0].checks[0].error);
  assert.equal(grid.sensitivity[0].pairs, 0);
  const unknown = run([unresolved, other]);
  assert.deepEqual(unknown.ranked, []);
  assert.deepEqual(
    unknown.points.map((p) => p.pass),
    [false, null, null],
  );
  assert.equal(unknown.failures[0].unresolved, 3);
  assert.equal(designCheckAt(unknown.points[0], -1, unresolved).pass, null);
  assert.equal(designCheckAt(unknown.points[0], -1, unresolved).margin, null);
  s.dispose();
}

{
  const s = new RegionSession();
  const [width, temp, area, derived] = [
    "width = 12 in",
    "temp = 20 °C",
    "area = width^2",
    "factor = 3 + 2",
  ].map((t) => add(s, t));
  const options = designSpaceOptions(s.state);
  assert.ok(!options.inputs.some((v) => v.id === derived));
  assert.equal(options.inputs.find((v) => v.id === temp).offset, 273.15);
  assert.equal(options.outputs.find((v) => v.id === temp).unit, "K");
  const spec = {
    variables: [axis(width, 0.10667999999999994, 0.50292, 25)],
    objective: { id: area, mode: "min" },
    requirements: [],
    cases: [{ name: "Warmer", inputs: { [temp]: 300 } }],
  };
  const space = { ...spec, dimensions: designSpaceDimensions(s.state, spec) };
  const grid = evaluateDesignSpace(s.state, space);
  assert.equal(grid.points.length, 25);
  for (const point of grid.points) {
    const x = point.inputs[width];
    const { text } = proposeValue(s.state, width, x);
    const actual = calculate([
      { id: width, text, x: 0, y: 0, mathVersion: 3 },
    ]).values.get("width").value;
    assert.equal(actual, x);
    assert.equal(point.value, x * x);
    assert.ok(x >= spec.variables[0].low && x <= spec.variables[0].high);
  }
  assert.ok(s.write(width, "width = 300 mm").ok);
  validateDesignSpace(s.state, space);
  assert.ok(s.write(temp, "temp = 20 K").ok);
  assert.throws(() => validateDesignSpace(s.state, space), /dimensions/);
  validateDesignSpace(s.state, space, true);
  assert.throws(() =>
    validateDesignSpace(s.state, { ...space, selected: -1 }, true),
  );
  s.dispose();
}

console.log(
  "Design space constrained search, adverse cases, sensitivity, precision, stale units and missing results pass.",
);
