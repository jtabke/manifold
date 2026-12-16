import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import {
  applyTrial,
  previewValues,
  proposeValue,
} from "../src/regions/exploration.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import {
  jointPoints,
  jointTarget,
  jointTargetInputs,
} from "../src/regions/jointTarget.ts";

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
  assert.equal(match.checks[0].margin, "500 mW over");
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
{
  const [
    s,
    drive,
    load,
    factor,
    width,
    limit,
    amps,
    power,
    powerCheck,
    widthCheck,
  ] = fixture(
    "drive=9 V",
    "resistance=10 ohm",
    "factor=1",
    "width=0.5 mm",
    "limit=20 W",
    "amps=drive/resistance*factor",
    "power=amps*drive",
    "power<=limit",
    "width>2 mm",
  );
  s.setResultDisplayUnit(power, "kW");
  const plot = s.addPlot(amps, drive);
  setDesignSpace(s, plot, {
    variables: [{ id: drive, low: 8, high: 16, steps: 2 }],
    objective: { id: amps, mode: "max" },
    constants: [factor],
    requirements: [powerCheck, widthCheck],
    cases: [
      { name: "Cold", inputs: { [load]: 12 } },
      { name: "Hot", inputs: { [load]: 8 } },
      { name: "Zero", inputs: { [load]: 0 } },
      { name: "Reduced power", inputs: { [limit]: 8 } },
    ],
  });
  const original = s.state;
  const study = { plot, cases: [0, 1, 2] };
  const inputs = [
    { input: drive, low: 8, high: 16, unit: "V" },
    { input: width, low: 0.5, high: 4, unit: "mm" },
  ];
  const goals = [
    { output: amps, mode: "atLeast", target: 1, unit: "A" },
    { output: power, mode: "atMost", target: 0.019, unit: "kW" },
  ];
  const solve = (fields = {}) =>
    jointTarget(original, { study, inputs, goals, ...fields });
  const plain = solve({ study: undefined, inputs: inputs.slice(0, 1) });
  assert.ok(plain.solutions[0].matched);
  assert.ok(Math.abs(plain.solutions[0].values[0].value - 10) < 1e-6);
  assert.equal(plain.solutions[0].cases, undefined);
  assert.deepEqual(
    jointTargetInputs(original, [amps], plot).map((x) => x.input),
    [drive, load, width, limit],
  );
  assert.deepEqual(
    jointTargetInputs(original, [amps]).map((x) => x.input),
    [drive, load, factor],
  );
  const result = solve();
  assert.deepEqual(result, solve());
  assert.deepEqual(result.study, study);
  for (const [index, s] of result.solutions.entries()) {
    for (const prior of result.solutions.slice(0, index))
      assert.ok(
        s.values.some(
          (v, i) =>
            Math.abs(v.value - prior.values[i].value) >
            (inputs[i].high - inputs[i].low) * 1e-4,
        ),
      );
  }
  assert.ok(result.evaluations > 0 && result.evaluations <= 10000);
  assert.deepEqual(
    result.goals.map((g) => g.mode),
    ["atLeast", "atMost"],
  );
  const [best] = result.solutions;
  assert.ok(best.matched);
  assert.ok(
    best.values[0].value >= 12 && best.values[0].value <= Math.sqrt(152),
  );
  assert.ok(best.values[1].value > 2);
  assert.deepEqual(
    best.cases.map((c) => c.caseIndex),
    study.cases,
  );
  assert.deepEqual(
    best.cases.map((c) => c.name),
    ["Nominal", "Cold", "Hot"],
  );
  const page = replay(original, best);
  const actual = project(page).solved.values.get("drive").value;
  for (const [i, c] of best.cases.entries()) {
    const divisor = [10, 12, 8][i];
    assert.ok(
      c.pass && c.results.every((g) => g.met) && c.checks.every((v) => v.pass),
    );
    assert.equal(c.results[0].achieved, actual / divisor);
    assert.ok(
      Math.abs(c.results[1].achieved - ((actual / divisor) * actual) / 1000) <
        1e-12,
    );
    assert.ok(c.checks[0].margin.includes("margin"));
  }
  // The trial can pass every requested target while a saved check fails.
  const frozen = solve({ inputs: inputs.slice(0, 1) }).solutions[0];
  assert.ok(
    !frozen.matched &&
      frozen.cases.every((c) => !c.pass && c.checks[1].pass === false),
  );
  const boundary = solve({ inputs: [inputs[0], { ...inputs[1], high: 2 }] })
    .solutions[0];
  assert.equal(boundary.matched, false);
  assert.ok(boundary.cases.every((c) => !c.pass));
  const impossible = solve({ study: { plot, cases: [1, 4] } }).solutions[0];
  assert.equal(impossible.matched, false);
  assert.ok(impossible.cases.some((c) => !c.pass));
  const missing = solve({ study: { plot, cases: [3] } }).solutions[0];
  assert.equal(missing.matched, false);
  assert.equal(missing.cases[0].results[0].achieved, null);
  assert.equal(missing.cases[0].checks[0].pass, undefined);
  assert.ok(missing.cases[0].error);
  // Case overrides always take precedence over the free input and cannot
  // leak into the proposed worksheet assignment or another selected case.
  const overridden = solve({
    study: { plot, cases: [1] },
    goals: [{ output: amps, target: 1.25 }],
    inputs: [...inputs, { input: load, low: 4, high: 6 }],
  }).solutions[0];
  assert.equal(overridden.matched, true);
  assert.ok(overridden.values[2].value <= 6);
  assert.equal(overridden.results[0].met, false);
  assert.ok(Math.abs(overridden.cases[0].results[0].achieved - 1.25) < 2e-6);
  assert.equal(s.state, original);
  for (const bad of [
    ...[
      null,
      {},
      { plot: "missing", cases: [0] },
      ...[[], [-1], [5], [1, 1], [1.5], ["1"], [null], null].map((cases) => ({
        plot,
        cases,
      })),
    ].map((study) => ({ study })),
    { inputs: [{ input: factor, low: 1, high: 2 }] },
    { goals: [{ ...goals[0], mode: "min" }] },
    { goals: [{ ...goals[0], mode: null }] },
    { goals: [{ ...goals[0], tolerance: 0.01 }] },
  ])
    assert.throws(() => solve(bad));
  const points = jointPoints(original, best);
  applyTrial(
    s,
    points.map(({ input, value }) => proposeValue(original, input, value)),
    false,
  );
  assert.equal(project(s.state).solved.values.get("drive").value, actual);
  assert.equal(project(s.state).solved.values.get("resistance").value, 10);
  s.undo();
  assert.deepEqual(s.state, original);
  s.dispose();
}
console.log(
  "Joint targets, robust cases, directional bounds, held inputs, scaled and offset units, feasible bands, branches, invalid requests, precision, exact checks and atomic Undo passed.",
);
