import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import {
  applyTrial,
  previewValues,
  proposeValue,
} from "../src/regions/exploration.ts";
import { jointPoints, jointTarget } from "../src/regions/jointTarget.ts";

function fixture(...expressions) {
  const session = new RegionSession();
  const ids = expressions.map((text) => {
    const id = session.create();
    assert.equal(session.write(id, text).ok, true);
    return id;
  });
  return [session, ...ids];
}

function replay(page, solution) {
  const points = jointPoints(page, solution);
  const trial = previewValues(page, points);
  for (const { input, text } of solution.values)
    assert.equal(project(trial).texts[input], text);
  return trial;
}

{
  const [s, supply, resistance, factor, current, power, check] = fixture(
    "supply = 12 V",
    "resistance = 8 ohm",
    "factor = 2",
    "amps = supply / resistance",
    "power = supply * amps * factor",
    "power <= 22 W",
  );
  s.setResultDisplayUnit(power, "kW");
  const original = s.state;
  const trial = previewValues(original, [{ input: factor, value: 1 }]);
  const inputs = [
    { input: supply, unit: "V", low: 10, high: 20 },
    { input: resistance, unit: "ohm", low: 5, high: 15 },
  ];
  const goals = [
    { output: current, target: 1.5, unit: "A" },
    { output: power, target: 0.0225, unit: "kW" },
  ];
  const search = (request = {}) =>
    jointTarget(trial, { inputs, goals, ...request });
  const result = search();
  assert.deepEqual(result, search());
  assert.equal(result.solutions.length, 1);
  assert.ok(result.evaluations > 0 && result.evaluations < 1100);
  assert.equal(result.goals[1].current, 0.018);
  assert.equal(result.goals[1].tolerance, 1e-6 * 0.0225);
  assert.equal(result.inputs[0].current, 12);
  const [match] = result.solutions;
  assert.ok(match.matched);
  assert.deepEqual(
    match.values.map((v) => v.value),
    [15, 10],
  );
  assert.deepEqual(
    match.results,
    goals.map((g) => ({ output: g.output, achieved: g.target, met: true })),
  );
  assert.equal(match.checks[0].id, check);
  assert.equal(match.checks[0].pass, false);
  assert.equal(match.checks[0].margin, "0.5 W over");
  const working = replay(trial, match);
  assert.equal(project(working).solved.values.get("factor").value, 1);
  const [near] = search({ inputs: inputs.slice(0, 1) }).solutions;
  assert.equal(near.matched, false);
  assert.ok(near.results.some((r) => !r.met));
  assert.deepEqual(
    near.values.map((v) => v.input),
    [supply],
  );
  assert.equal(
    project(replay(trial, near)).solved.values.get("resistance").value,
    8,
  );
  assert.equal(s.state, original);
  // A solution fits the existing atomic trial and Undo path.
  const points = [...jointPoints(trial, match), { input: factor, value: 1 }];
  applyTrial(
    s,
    points.map(({ input, value }) => proposeValue(original, input, value)),
    false,
  );
  assert.equal(project(s.state).solved.values.get("power").value, 22.5);
  s.undo();
  assert.deepEqual(s.state, original);

  for (const invalid of [
    { inputs: [] },
    { goals: [] },
    { inputs: null },
    { goals: null },
    { inputs: [null] },
    { goals: [null] },
    { inputs: [...inputs, inputs[0]] },
    { goals: [...goals, goals[0]] },
    ...[supply, check, "absent"].map((output) => ({
      goals: [{ ...goals[0], output }],
    })),
    ...[power, check, "absent"].map((input) => ({
      inputs: [{ ...inputs[0], input }],
    })),
    ...[
      { target: null },
      { target: NaN },
      { target: Infinity },
      { unit: "W" },
      { tolerance: "2" },
      { tolerance: 0 },
      { tolerance: -1 },
      { tolerance: Infinity },
      { tolerance: null },
    ].map((change) => ({ goals: [{ ...goals[0], ...change }] })),
    ...[
      { unit: "mV" },
      { high: 1 },
      { low: Infinity },
      { low: 20 },
      { low: "10" },
    ].map((change) => ({ inputs: [{ ...inputs[0], ...change }] })),
    { inputs: [{ ...inputs[0], input: factor, unit: "" }], goals: [goals[0]] },
  ])
    assert.throws(() => search(invalid));
  s.dispose();
}
{
  // The second branch passes the requirement despite being further away.
  const [s, u, v, sum, product] = fixture(
    "u=2",
    "v=4",
    "total=u+v",
    "product=u*v",
    "u>=4",
  );
  const inputs = [u, v].map((input) => ({ input, low: 0, high: 10 }));
  const { solutions } = jointTarget(s.state, {
    inputs,
    goals: [
      { output: sum, target: 7 },
      { output: product, target: 12 },
    ],
  });
  assert.deepEqual(
    solutions.map((x) => x.values.map((v) => v.value)),
    [
      [4, 3],
      [3, 4],
    ],
  );
  assert.deepEqual(
    solutions.map((x) => x.checks[0].pass),
    [true, false],
  );
  for (const solution of solutions) replay(s.state, solution);
  s.dispose();
}
{
  const [s, width, height, total, diff] = fixture(
    "width=12 mm",
    "height=3 cm",
    "total=width+height",
    "diff=height-width",
  );
  s.setResultDisplayUnit(total, "mm");
  s.setResultDisplayUnit(diff, "cm");
  const {
    solutions: [solution],
  } = jointTarget(s.state, {
    inputs: [
      { input: width, low: 0, high: 100, unit: "mm" },
      { input: height, low: 0, high: 10, unit: "cm" },
    ],
    goals: [
      { output: total, target: 52, unit: "mm" },
      { output: diff, target: 1.2, unit: "cm" },
    ],
  });
  assert.deepEqual(
    solution.values.map((v) => v.value),
    [20, 3.2],
  );
  assert.deepEqual(
    solution.results.map((r) => r.achieved),
    [52, 1.2],
  );
  assert.deepEqual(
    jointPoints(s.state, solution).map((v) => v.value),
    [0.02, 0.032],
  );
  replay(s.state, solution);
  s.dispose();
}
{
  const [s, temp, delta, warm, cool] = fixture(
    "temp=20 degC",
    "delta=2 K",
    "warm=temp+delta",
    "cool=temp-delta",
  );
  const {
    solutions: [solution],
  } = jointTarget(s.state, {
    goals: [
      { output: warm, target: 21, unit: "°C" },
      { output: cool, target: -1, unit: "°C" },
    ],
    inputs: [
      { input: temp, low: -20, high: 40, unit: "°C" },
      { input: delta, low: 0, high: 20, unit: "K" },
    ],
  });
  assert.deepEqual(
    solution.values.map((v) => v.value),
    [10, 11],
  );
  assert.deepEqual(
    solution.results.map((r) => r.achieved),
    [21, -1],
  );
  assert.equal(
    project(replay(s.state, solution)).solved.values.get("temp").value,
    283.15,
  );
  s.dispose();
}
{
  // The tolerance bands intersect but their weighted least-squares center
  // is outside their intersection.
  const [s, u, a, b] = fixture("u=4", "first=u*1", "second=u*1");
  const inputs = [{ input: u, low: -2, high: 5 }];
  const {
    solutions: [match],
  } = jointTarget(s.state, {
    inputs,
    goals: [
      { output: a, target: 0, tolerance: 1 },
      { output: b, target: 2.9, tolerance: 2 },
    ],
  });
  assert.ok(
    match.matched && match.values[0].value >= 0.9 && match.values[0].value <= 1,
  );
  s.write(a, "first=1/u");
  const discontinuity = jointTarget(s.state, {
    inputs,
    goals: [{ output: a, target: 0 }],
  });
  assert.equal(discontinuity.solutions[0].matched, false);
  s.write(a, "first=sqrt(u)");
  const gap = jointTarget(s.state, {
    inputs: [{ input: u, low: -2, high: -1 }],
    goals: [{ output: a, target: 0 }],
  });
  assert.deepEqual(gap.solutions, []);
  s.write(a, "first=u^2");
  const legacy = {
    ...s.state,
    regions: s.state.regions.map((r) => ({ ...r, mathVersion: 1 })),
  };
  const {
    solutions: [near],
  } = jointTarget(legacy, {
    inputs,
    goals: [{ output: a, target: 2, tolerance: 1e-12 }],
  });
  assert.equal(near.matched, false);
  assert.equal(
    project(replay(legacy, near)).solved.values.get("first").value,
    near.results[0].achieved,
  );
  s.dispose();
}
console.log(
  "Joint targets, held inputs, scaled and offset units, feasible bands, branches, invalid requests, precision, exact checks and atomic Undo passed.",
);
