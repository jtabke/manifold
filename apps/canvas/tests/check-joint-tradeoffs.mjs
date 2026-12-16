import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { previewValues } from "../src/regions/exploration.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { jointPoints, jointTarget } from "../src/regions/jointTarget.ts";
import { jointTradeoffs } from "../src/regions/jointTradeoffs.ts";

function fixture(...expressions) {
  const session = new RegionSession();
  const ids = expressions.map((text) => {
    const id = session.create();
    assert.equal(session.write(id, text).ok, true);
    return id;
  });
  return [session, ...ids];
}

function replay(page, request, { output, goal, solution }) {
  assert.equal(goal.output, output);
  const goals = request.goals.map((g) => (g.output === output ? goal : g));
  const revised = jointTarget(page, { ...request, goals });
  assert.deepEqual(solution, revised.solutions[0]);
  assert.equal(solution.matched, true);
  const trial = project(previewValues(page, jointPoints(page, solution)));
  for (const { input, text } of solution.values)
    assert.equal(trial.texts[input], text);
}

{
  const [s, u, first, second] = fixture("u=1", "first=u*1", "second=u*1");
  const request = {
    inputs: [{ input: u, low: 0, high: 10 }],
    goals: [
      { output: first, mode: "atLeast", target: 8 },
      { output: second, mode: "atMost", target: 2 },
    ],
  };
  const before = structuredClone(request);
  const original = s.state;
  const baseline = jointTarget(original, request);
  assert.equal(baseline.solutions[0].matched, false);
  const progress = [];
  const result = jointTradeoffs(original, request, baseline, (done, total) =>
    progress.push([done, total]),
  );
  assert.deepEqual(progress, [
    [1, 2],
    [2, 2],
  ]);
  assert.deepEqual(result, jointTradeoffs(original, request));
  assert.ok(result.evaluations > baseline.evaluations);
  assert.deepEqual(
    result.rows.map((r) => r.output),
    [first, second],
  );
  assert.deepEqual(
    result.rows.map((r) => r.goal.mode),
    ["atLeast", "atMost"],
  );
  assert.ok(Math.abs(result.rows[0].goal.target - 2) < 0.01);
  assert.ok(Math.abs(result.rows[1].goal.target - 8) < 0.01);
  for (const row of result.rows) {
    assert.ok(!("tolerance" in row.goal));
    replay(original, request, row);
  }
  assert.deepEqual(request, before);
  assert.equal(s.state, original);
  for (const goals of [
    [],
    [request.goals[0]],
    [request.goals[0], request.goals[0]],
    [request.goals[0], { output: second, target: NaN }],
    [request.goals[0], { output: second, target: 10, unit: "m" }],
  ])
    assert.throws(() => jointTradeoffs(original, { ...request, goals }));
  s.dispose();
}

{
  // Retain the input unique to the changed outcome. Both exact targets
  // widen about their original centers in their respective display units.
  const [s, x, y, total, span, other] = fixture(
    "width=5 mm",
    "height=1 cm",
    "total=width+height",
    "span=width*1",
    "other=width*2",
  );
  s.setResultDisplayUnit(total, "cm");
  s.setResultDisplayUnit(span, "mm");
  const request = {
    inputs: [
      { input: y, low: 0, high: 1 },
      { input: x, low: 0, high: 10 },
    ],
    goals: [
      { output: total, target: 1.8, tolerance: 0.05, unit: "cm" },
      { output: span, target: 2, unit: "mm" },
    ],
  };
  const { rows } = jointTradeoffs(s.state, request);
  assert.equal(rows.length, 2);
  for (const [i, row] of rows.entries()) {
    const goal = request.goals[i];
    assert.equal(row.goal.target, goal.target);
    assert.equal(row.goal.mode, "target");
    assert.equal(row.goal.unit, goal.unit);
    assert.ok(row.goal.tolerance > (goal.tolerance ?? 0));
    assert.deepEqual(
      row.solution.values.map((v) => v.input),
      [y, x],
    );
    replay(s.state, request, row);
  }
  const conflict = {
    ...request,
    goals: [...request.goals, { output: other, target: 10, unit: "mm" }],
  };
  s.setResultDisplayUnit(other, "mm");
  assert.deepEqual(jointTradeoffs(s.state, conflict).rows, []);
  s.dispose();
}

{
  const [s, drive, load, amps, power, check] = fixture(
    "drive=9 V",
    "resistance=10 ohm",
    "amps=drive/resistance",
    "power=drive*amps",
    "power<=16 W",
  );
  s.setResultDisplayUnit(power, "kW");
  const plot = s.addPlot(amps, drive);
  setDesignSpace(s, plot, {
    variables: [{ id: drive, low: 8, high: 16, steps: 2 }],
    objective: { id: amps, mode: "max" },
    requirements: [check],
    cases: [
      { name: "Cold", inputs: { [load]: 12 } },
      { name: "Hot", inputs: { [load]: 8 } },
      { name: "Zero", inputs: { [load]: 0 } },
    ],
  });
  const original = s.state;
  const request = {
    study: { plot, cases: [0, 1, 2] },
    inputs: [{ input: drive, low: 8, high: 16 }],
    goals: [
      { output: amps, mode: "atLeast", target: 1 },
      { output: power, mode: "atMost", target: 0.012 },
    ],
  };
  // Keeping 1 A in Cold requires 12 V and thus 18 W in Hot, over
  // the saved requirement even if we completely relax the power goal.
  const { rows } = jointTradeoffs(original, request);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].output, amps);
  assert.ok(
    rows[0].goal.target > 0.8 && rows[0].goal.target <= Math.sqrt(96) / 12,
  );
  assert.ok(rows[0].solution.cases.every((c) => c.pass && c.checks[0].pass));
  replay(original, request, rows[0]);
  const nominal = { ...request, study: { plot, cases: [0] } };
  const matched = jointTarget(original, nominal);
  assert.equal(matched.solutions[0].matched, true);
  assert.deepEqual(jointTradeoffs(original, nominal), {
    rows: [],
    evaluations: matched.evaluations,
  });
  assert.deepEqual(
    jointTradeoffs(original, { ...request, study: { plot, cases: [3] } }).rows,
    [],
  );
  assert.equal(s.state, original);
  s.dispose();
}

console.log(
  "Single-goal tradeoffs replayed with display units, selected cases, unchanged requirements and held inputs.",
);
