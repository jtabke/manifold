import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { candidateRobustness } from "../src/regions/candidateRobustness.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import {
  stressCapacity,
  stressPointEvaluator,
  validateDesignStress,
} from "../src/regions/designStress.ts";

const close = (a, b) => {
  assert.equal(typeof a, "number");
  assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`);
};
function fixture(...expressions) {
  const s = new RegionSession();
  const ids = expressions.map((text) => {
    const id = s.create();
    assert.ok(s.write(id, text).ok);
    return id;
  });
  return [s, ...ids];
}

{
  const [s, x, bias, cap, total, difference, doubled, limit] = fixture(
    "width = 50 cm",
    "bias = 10 cm",
    "cap = 95 cm",
    "total = width + bias",
    "difference = width - bias",
    "doubled = 2 * bias",
    "total <= cap",
  );
  s.setResultDisplayUnit(total, "m");
  const space = {
    variables: [{ id: x, low: 0.25, high: 1, steps: 4 }],
    objective: { id: total, mode: "max" },
    objectives: [
      { id: difference, mode: "min" },
      { id: doubled, mode: "target", target: 0.4 },
    ],
    requirements: [limit],
    cases: [{ name: "High bias", inputs: { [bias]: 0.4 } }],
    constants: [cap],
  };
  const width = { input: x, low: -5, high: 6 };
  const offset = { input: bias, low: -2, high: 3 };
  const stress = {
    ranges: [width, offset],
    samples: 16,
    seed: 2027,
    corners: true,
  };
  const id = saveEngineeringProblem(s, { name: "Tolerances", space, stress });
  const page = s.state;
  const evaluate = stressPointEvaluator(page, space, stress);
  const inputs = Object.freeze({ [x]: 0.5 });
  const point = evaluate(inputs, 12);
  assert.equal(point.index, 12);
  // Both the candidate center and a prescribed case center take deviations.
  assert.equal(point.stress.baselinePass, true);
  assert.equal(point.pass, false);
  assert.equal(evaluate({ [x]: 0.4 }, 1).pass, true);
  assert.deepEqual(point, evaluate(inputs, 12));
  [0.6, 0.4, 0.4].forEach((v, k) => close(point.stress.baselineScores[k], v));
  [0.53, 0.48, 0.46].forEach((v, k) => close(point.scores[k], v));
  assert.deepEqual(point.stress.limiting, [
    { kind: "corner", index: 1, caseIndex: 0 },
    { kind: "corner", index: 2, caseIndex: 0 },
    { kind: "corner", index: 3, caseIndex: 1 },
  ]);
  close(point.cases[1].values[2], 0.86);
  const check = point.cases[1].checks[0];
  close(check.margin, -0.04);
  close(check.actual, 0.99);
  assert.equal(check.pass, false);
  assert.deepEqual(check.variation, { kind: "corner", index: 4 });
  assert.deepEqual(point.stress.corners, {
    passed: 3,
    failed: 1,
    unresolved: 0,
  });

  // The candidate shelf replays the same seeded experiment on the exact
  // design, including the same worst draw without the endpoint tests.
  for (const corners of [true, false]) {
    const settings = { ...stress, corners };
    const p = stressPointEvaluator(page, space, settings)(inputs, 0);
    const {
      rows: [row],
    } = candidateRobustness(page, [page.active], {
      plot: id,
      caseIndex: "all",
      ...settings,
    });
    for (const key of ["passed", "failed", "unresolved"]) {
      assert.equal(p.stress.draws[key], row[key]);
      assert.equal(p.stress.corners[key], row.corners?.[key] ?? 0);
    }
    assert.equal(p.pass, row.overall.pass);
    close(p.score, row.overall.worst);
    if (!corners) assert.equal(p.stress.limiting[0].index, row.worst.draw);
  }
  assert.equal(stressCapacity(space, stress), Math.floor(100000 / (2 * 21)));
  assert.equal(
    stressCapacity({ ...space, requirements: Array(20).fill(limit) }, stress),
    Math.floor(50000 / (2 * 21)),
  );
  assert.equal(
    stressCapacity(space, { ...stress, ranges: Array(1000), corners: true }),
    0,
  );
  const badDrafts = [
    { seed: -1 },
    { seed: 2 ** 32 },
    { seed: "0" },
    { samples: 1 },
    { samples: 2.5 },
    { samples: 50000 },
    { corners: "true" },
    { wrong: 0 },
    { ranges: [] },
    { ranges: [null] },
    { ranges: [width, width] },
    ...[
      { input: cap },
      { high: NaN },
      { low: 1 },
      { low: "-1" },
      { extra: 2 },
    ].map((r) => ({ ranges: [{ ...width, ...r }] })),
  ];
  for (const patch of badDrafts)
    assert.equal(stressCapacity(space, { ...stress, ...patch }), 0);
  for (const patch of [
    ...badDrafts,
    ...[{ input: total }, { input: "missing" }, { unit: "m" }].map((r) => ({
      ranges: [{ ...width, ...r }],
    })),
  ])
    assert.throws(() =>
      validateDesignStress(page, space, { ...stress, ...patch }),
    );
  s.dispose();
}

{
  const [s, x, inv, check] = fixture(
    "x = 1",
    "inverse = 1 / x",
    "inverse <= 100",
  );
  const space = {
    variables: [{ id: x, low: 0.25, high: 2, steps: 3 }],
    objective: { id: inv, mode: "max" },
    requirements: [check],
    cases: [],
  };
  const evaluate = stressPointEvaluator(s.state, space, {
    ranges: [{ input: x, low: -1, high: 0 }],
    samples: 2,
    seed: 17,
    corners: true,
  });
  const point = evaluate({ [x]: 1 }, 0);
  assert.equal(point.pass, null);
  assert.equal(point.score, null);
  assert.deepEqual(point.stress.limiting, [null]);
  assert.equal(point.stress.corners.unresolved, 1);
  assert.equal(point.cases[0].checks[0].pass, null);
  assert.equal(point.cases[0].checks[0].margin, null);
  const safe = evaluate({ [x]: 2 }, 1);
  assert.deepEqual(safe.stress.limiting, [
    { kind: "baseline", index: 0, caseIndex: 0 },
  ]);
  // An unresolved endpoint must not hide a known failure of a strict
  // requirement. Nor can we claim a numerical worst margin for it.
  assert.ok(s.write(check, "inverse < 1").ok);
  const failed = stressPointEvaluator(s.state, space, {
    ranges: [{ input: x, low: -1, high: 0 }],
    samples: 2,
    seed: 17,
    corners: true,
  })({ [x]: 1 }, 0);
  assert.equal(failed.pass, false);
  assert.equal(failed.stress.baselinePass, false);
  assert.equal(failed.stress.corners.unresolved, 1);
  assert.equal(failed.stress.corners.failed, 1);
  assert.equal(failed.cases[0].checks[0].pass, false);
  assert.equal(failed.cases[0].checks[0].margin, null);
  s.dispose();
}
console.log(
  "Design stress matches candidate draws, endpoint checks, worst goals, units and unresolved cases.",
);
