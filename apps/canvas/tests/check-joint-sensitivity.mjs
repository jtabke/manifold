import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import {
  applyTrial,
  previewValues,
  proposeValue,
} from "../src/regions/exploration.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { jointPoints, jointTarget } from "../src/regions/jointTarget.ts";
import {
  jointSensitivity,
  sensitivityRow,
  sortSensitivity,
  validateSensitivityGroups,
} from "../src/regions/jointSensitivity.ts";

function fixture(...expressions) {
  const session = new RegionSession();
  const ids = expressions.map((text) => {
    const id = session.create();
    assert.equal(session.write(id, text).ok, true);
    return id;
  });
  return [session, ...ids];
}

const axis = (input, low, high, unit) => ({ input, low, high, unit });

{
  const [s, base, first, second, common, left, right] = fixture(
    "base=0.4",
    "first=0",
    "second=0",
    "common=0",
    "left=base+first+common",
    "right=base+second+common",
  );
  const original = s.state;
  const trial = previewValues(original, [{ input: base, value: 0.75 }]);
  const request = {
    inputs: [axis(base, 0, 1)],
    goals: [left, right].map((output) => ({
      output,
      mode: "atLeast",
      target: 2,
    })),
  };
  const a = axis(first, 0, 2),
    b = axis(second, 0, 2),
    c = axis(common, 0, 4);
  const groups = [[a], [b], [a, b], [c]];
  const before = structuredClone({ request, groups });
  const initial = jointTarget(trial, request);
  const result = jointSensitivity(trial, request, groups);
  assert.deepEqual(result.baseline, initial.solutions[0]);
  assert.equal(result.baseline.matched, false);
  assert.deepEqual(result, jointSensitivity(trial, request, groups, initial));
  const steps = groups.map((group) =>
    sensitivityRow(trial, request, group, initial),
  );
  assert.deepEqual(
    result.rows,
    sortSensitivity(
      steps.map((s) => s.row),
      initial.goals,
    ),
  );
  assert.equal(
    result.evaluations,
    initial.evaluations + steps.reduce((n, s) => n + s.evaluations, 0),
  );
  const [single, pair, ...misses] = result.rows;
  assert.deepEqual(
    single.axes.map((a) => a.input),
    [common],
  );
  assert.deepEqual(
    pair.axes.map((a) => a.input),
    [first, second],
  );
  assert.equal(single.solution.matched, true);
  assert.equal(pair.solution.matched, true);
  assert.equal(pair.probes, undefined);
  assert.ok(single.movement < pair.movement);
  assert.ok(misses.every((row) => !row.solution.matched));
  for (const row of result.rows) {
    const expanded = jointTarget(trial, {
      ...request,
      inputs: [...request.inputs, ...row.axes],
    });
    assert.deepEqual(row.solution, expanded.solutions[0]);
    assert.equal(
      row.movement,
      Math.hypot(
        ...row.axes.map(
          (a) =>
            (row.solution.values.find((v) => v.input === a.input).value -
              a.current) /
            (a.high - a.low),
        ),
      ),
    );
    const replay = project(
      previewValues(trial, jointPoints(trial, row.solution)),
    );
    for (const { input, text } of row.solution.values)
      assert.equal(replay.texts[input], text);
    for (const { output, achieved } of row.solution.results)
      assert.equal(
        replay.solved.values.get(replay.statements.get(output).name).value,
        achieved,
      );
  }
  assert.deepEqual({ request, groups }, before);
  assert.equal(project(trial).solved.values.get("base").value, 0.75);
  assert.equal(s.state, original);

  // The original trial can already meet the goals with the assumptions held.
  const passing = jointSensitivity(
    trial,
    {
      ...request,
      goals: request.goals.map((g) => ({ ...g, target: 0.5 })),
    },
    groups,
  );
  assert.ok(passing.baseline.matched);
  assert.ok(passing.rows.every((r) => r.solution.matched && r.movement === 0));
  assert.deepEqual(
    passing.rows.map((r) => r.axes.map((a) => a.input)),
    groups.map((g) => g.map((a) => a.input)),
  );

  for (const invalid of [
    null,
    [],
    {},
    [null],
    [[]],
    [[null]],
    [[a, a]],
    [
      [a, b],
      [b, a],
    ],
    [[a], [{ ...a, high: 8 }]],
    [[request.inputs[0]]],
    [[axis("unknown", 0, 1)]],
    [[a], [axis(left, 0, 1)]],
    [[a], [{ ...b, low: 2 }]],
    [[a], [{ ...b, high: Infinity }]],
    [[a], [{ ...b, unit: "m" }]],
  ]) {
    assert.throws(() => validateSensitivityGroups(trial, request, invalid));
    assert.throws(() => jointSensitivity(trial, request, invalid));
  }
  assert.throws(() =>
    jointSensitivity(trial, { ...request, inputs: [] }, groups),
  );
  assert.throws(() => sensitivityRow(trial, request, [], initial));
  assert.equal(s.state, original);
  s.dispose();
}

{
  const [s, drive, load, gain, width, fixed, amps, widthCheck] = fixture(
    "drive=9 V",
    "load=10 ohm",
    "gain=1",
    "width=1 mm",
    "fixed=1",
    "amps=drive/load*gain*fixed",
    "width>2 mm",
  );
  const plot = s.addPlot(amps, drive);
  setDesignSpace(s, plot, {
    variables: [{ id: drive, low: 8, high: 10, steps: 2 }],
    objective: { id: amps, mode: "max" },
    constants: [fixed],
    requirements: [widthCheck],
    cases: [{ name: "Heavy load", inputs: { [load]: 12 } }],
  });
  const original = s.state;
  const request = {
    study: { plot, cases: [0, 1] },
    goals: [{ output: amps, mode: "atLeast", target: 1, unit: "A" }],
    inputs: [axis(drive, 8, 10, "V")],
  };
  const w = axis(width, 0.5, 4, "mm");
  const g = axis(gain, 1, 2);
  const l = axis(load, 7, 9, "ohm");
  const groups = [[g], [w], [w, g], [l, w]];
  const result = jointSensitivity(original, request, groups);
  assert.equal(result.baseline.matched, false);
  const [match, ...others] = result.rows;
  assert.ok(match.solution.matched);
  assert.deepEqual(
    match.axes.map((a) => a.input),
    [width, gain],
  );
  assert.equal(match.axes[0].current, 1);
  assert.equal(match.axes[0].unit, "mm");
  assert.deepEqual(
    match.solution.cases.map((c) => c.pass),
    [true, true],
  );
  assert.ok(others.every((r) => !r.solution.matched));
  assert.deepEqual(
    others.map((r) => r.solution.cases.filter((c) => c.pass).length),
    [1, 1, 0],
  );
  const overridden = others.find((r) =>
    r.axes.some((a) => a.input === load),
  ).solution;
  assert.deepEqual(
    overridden.cases.map((c) => c.pass),
    [true, false],
  );
  assert.equal(
    overridden.cases[1].results[0].achieved,
    overridden.values[0].value / 12,
  );
  assert.equal(s.state, original);
  assert.throws(() =>
    validateSensitivityGroups(original, request, [[g], [axis(fixed, 1, 2)]]),
  );
  const assignments = jointPoints(original, match.solution).map(
    ({ input, value }) => proposeValue(original, input, value),
  );
  applyTrial(s, assignments, false);
  assert.equal(project(s.state).solved.values.get("load").value, 10);
  for (const { input, text } of match.solution.values)
    assert.equal(project(s.state).texts[input], text);
  s.undo();
  assert.deepEqual(s.state, original);
  s.dispose();
}

{
  // Equal counts of failed goals. Prefer progress toward the target over
  // an unmoved assumption with no effect.
  const [s, base, weak, strong, total] = fixture(
    "base=1",
    "weak=0",
    "strong=0",
    "total=base+weak*0+strong",
  );
  const { rows } = jointSensitivity(
    s.state,
    {
      inputs: [axis(base, 0, 1)],
      goals: [{ output: total, mode: "atLeast", target: 4 }],
    },
    [[axis(weak, 0, 1)], [axis(strong, 0, 2)]],
  );
  assert.ok(rows.every((r) => !r.solution.matched));
  assert.equal(rows[0].axes[0].input, strong);
  assert.ok(rows[0].movement > rows[1].movement);
  s.dispose();
}

{
  // A forced invalid domain provides no comparable reading or movement.
  const [s, base, extra, result] = fixture(
    "base=2",
    "extra=1",
    "result=base+sqrt(extra)",
  );
  const request = {
    inputs: [axis(base, 1, 3)],
    goals: [{ output: result, target: 5 }],
  };
  const {
    rows: [row],
  } = jointSensitivity(s.state, request, [[axis(extra, -2, -1)]]);
  assert.equal(row.solution, undefined);
  assert.equal(row.movement, null);
  s.dispose();
}
console.log(
  "Sensitivity groups: verified replay, ranking, held assumptions, strict checks, overrides, preflight validation, invalid domains and atomic Undo passed.",
);
