import assert from "node:assert/strict";
import {
  candidateRobustness,
  robustnessInputs,
  robustnessSampleLimit,
} from "../src/regions/candidateRobustness.ts";
import { RegionSession } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { previewValues } from "../src/regions/exploration.ts";

function fixture(...expressions) {
  const session = new RegionSession();
  const ids = expressions.map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  return [session, ...ids];
}
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, `${a} != ${b}`);
const settings = { caseIndex: "all", samples: 16, seed: 2027 };
{
  const [s, x, y, fixed, score, difference, limit] = fixture(
    "width=10 cm",
    "length=50 mm",
    "fixed=1 cm",
    "score=width+length",
    "difference=width-length",
    "width<=10 cm",
  );
  s.setResultDisplayUnit(score, "mm");
  s.setResultDisplayUnit(difference, "cm");
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 0.05, high: 0.2, steps: 2 }],
    objective: { id: score, mode: "max" },
    objectives: [{ id: difference, mode: "target", target: 0.04 }],
    requirements: [limit],
    constants: [fixed],
    cases: [{ name: "Long", inputs: { [y]: 0.1 } }],
  });
  const other = s.saveScenario("Smaller", [{ region: x, text: "width=80 mm" }]);
  const page = s.state;
  const ids = [page.active, other];
  const trial = previewValues(page, [{ input: x, value: 0.12 }]);
  const { inputs, outputs, objective } = robustnessInputs(page, plot);
  assert.deepEqual(
    inputs.map((d) => [d.input, d.unit, d.current]),
    [
      [x, "cm", 10],
      [y, "mm", 50],
    ],
  );
  assert.deepEqual(
    outputs.find((m) => m.output === difference),
    { output: difference, label: "difference", unit: "cm" },
  );
  assert.equal(objective.output, score);
  assert.equal(objective.unit, "mm");
  close(objective.current, 150);
  const saved = robustnessInputs(page, plot, difference).objective;
  assert.equal(saved.mode, "target");
  close(saved.target, 4);
  assert.throws(() => robustnessInputs(page, plot, limit));
  const width = { input: x, unit: "cm", low: -2, high: 2 };
  const length = { input: y, unit: "mm", low: -10, high: 10 };
  const base = { ...settings, plot, ranges: [width] };
  const original = structuredClone(base);
  const run = (patch = {}, selected = ids) =>
    candidateRobustness(page, selected, { ...base, ...patch }, trial);
  const result = run();
  assert.deepEqual(result, run());
  assert.deepEqual(original, base);
  assert.equal(result.evaluations, 3 * 2 * (1 + 16));
  // A saved copy and its trial still fit the same budget together.
  const samples = robustnessSampleLimit(2, 2, 1, 1);
  const same = candidateRobustness(
    page,
    ids,
    { ...base, samples },
    {
      ...page,
      active: other,
    },
  );
  assert.equal(same.evaluations, 2 * 2 * (1 + samples));
  assert.equal(same.rows.length, 3);
  assert.equal(same.rows[0].id, "trial");
  assert.equal(same.rows[2].id, other);
  assert.deepEqual(same.rows[0].baseline, same.rows[2].baseline);
  assert.throws(() => run({ samples }), /whole draws/);
  assert.deepEqual(
    result.rows.map((d) => d.id),
    ["trial", ...ids],
  );
  const [live, regular, smaller] = result.rows;
  assert.ok(live.trial);
  assert.equal(live.passed, 0);
  assert.equal(live.failed, 16);
  assert.equal(regular.passed, 8);
  assert.equal(smaller.passed, 16);
  assert.equal(regular.baseline.pass, true);
  assert.equal(regular.baseline.caseIndex, 0);
  close(regular.baseline.value, 150);
  assert.equal(regular.resolved, 16);
  assert.equal(regular.cases[0].limiting, 16);
  assert.equal(regular.cases[1].limiting, 0);
  assert.equal(regular.worst.caseIndex, 0);
  assert.ok(regular.worst.draw >= 1 && regular.worst.draw <= 16);
  close(regular.worst.value, 150 + 10 * regular.worst.deviations[0].value);
  assert.deepEqual(regular.drivers, [
    { input: x, flips: 8, rescued: 8, lost: 0, unresolved: 0 },
  ]);
  for (const k of ["p05", "p50", "p95"]) {
    close(regular[k] - smaller[k], 20);
    close(live[k] - regular[k], 20);
  }
  assert.ok(regular.p05 < regular.p50 && regular.p50 < regular.p95);
  assert.notEqual(regular.p50, run({ seed: 0 }).rows[1].p50);
  assert.deepEqual(run({}, [other]).rows[1], smaller);
  assert.throws(() => {
    smaller.worst.value = 42;
  });

  // The named case fixes length at 100 mm. The deviations must be
  // applied to that override, with exactly the same draws as nominal.
  const cap = { value: 200, mode: "atMost", unit: "mm" };
  const stress = run({ ranges: [length], target: cap }).rows[1];
  assert.equal(stress.baseline.caseIndex, 1);
  close(stress.baseline.value, 200);
  assert.equal(stress.passed, 8);
  assert.equal(stress.failed, 8);
  assert.equal(stress.cases[0].passed, 16);
  assert.equal(stress.cases[1].passed, 8);
  assert.equal(stress.cases[1].limiting, 16);
  assert.equal(stress.worst.pass, false);
  assert.equal(stress.worst.name, "Long");
  close(stress.worst.value, 200 + stress.worst.deviations[0].value);
  const nominal = run({ ranges: [length], caseIndex: 0, target: cap }).rows[1];
  close(stress.p50 - nominal.p50, 50);
  const only = run({ ranges: [length], caseIndex: 1, target: cap }).rows[1];
  assert.deepEqual(only.cases, [stress.cases[1]]);
  assert.deepEqual(only.worst, stress.worst);
  const nearest = run({ ranges: [length], output: difference }).rows[1];
  assert.equal(nearest.worst.caseIndex, 1);
  assert.equal(nearest.passed, 16);

  // Only width matters to the saved constraint. Removing the entire
  // width deviation from a failed draw always restores feasibility.
  const paired = run({ ranges: [length, width] });
  assert.equal(paired.evaluations, 3 * 2 * (1 + 16 * 3));
  assert.equal(paired.rows[1].passed, 8);
  assert.deepEqual(paired.rows[1].drivers, [
    { input: x, flips: 8, rescued: 8, lost: 0, unresolved: 0 },
    { input: y, flips: 0, rescued: 0, lost: 0, unresolved: 0 },
  ]);
  // A positive change in width can also recover a design that was too
  // small. The paired test must count this separately from a rescue.
  const recovered = run({
    output: x,
    target: { value: 9, mode: "atLeast", unit: "cm" },
  }).rows[2];
  assert.equal(recovered.baseline.pass, false);
  assert.equal(recovered.passed, 4);
  assert.deepEqual(recovered.drivers, [
    { input: x, flips: 4, rescued: 0, lost: 4, unresolved: 0 },
  ]);
  // All draws satisfy the threshold for the smaller design. Only the
  // all-high corner fails, in the named case where length is overridden.
  const near = { ranges: [width, length], target: { ...cap, value: 209.99 } };
  const sample = run(near);
  const endpoints = run({ ...near, corners: true });
  assert.deepEqual(run({ ...near, corners: false }), sample);
  assert.equal(endpoints.evaluations, sample.evaluations + 3 * 2 * 4);
  for (const [i, { corners, overall, ...draws }] of endpoints.rows.entries()) {
    const { overall: sampled, ...comparison } = sample.rows[i];
    assert.deepEqual(draws, comparison);
    if (i === 2) {
      assert.equal(sampled.pass, true);
      assert.equal(overall.pass, false);
      assert.equal(overall.caseName, "Long");
      close(overall.worst, 210);
    }
    assert.equal(corners.passed + corners.failed + corners.unresolved, 4);
  }
  const edge = endpoints.rows[2];
  assert.equal(edge.passed, 16);
  assert.equal(edge.corners.passed, 3);
  assert.equal(edge.corners.failed, 1);
  assert.equal(edge.corners.worst.index, 4);
  assert.equal(edge.corners.worst.caseIndex, 1);
  assert.equal(edge.corners.worst.name, "Long");
  assert.equal(edge.corners.worst.pass, false);
  close(edge.corners.worst.value, 210);
  assert.deepEqual(edge.corners.worst.deviations, [
    { input: x, value: 2 },
    { input: y, value: 10 },
  ]);
  assert.deepEqual(
    run({ ...near, corners: true, seed: 0, samples: 20 }).rows[2].corners,
    edge.corners,
  );
  const adverse = run({
    ranges: [width, length],
    output: difference,
    target: { value: 0, mode: "atLeast" },
    corners: true,
  }).rows[1].corners;
  assert.equal(adverse.worst.index, 3);
  close(adverse.worst.value, -3);
  assert.deepEqual(adverse.worst.deviations, [
    { input: x, value: -2 },
    { input: y, value: 10 },
  ]);
  assert.equal(robustnessSampleLimit(3, 2, 2, 1, true), 553);
  assert.equal(robustnessSampleLimit(1, 1, 1, 0, true), 9997);
  assert.equal(robustnessSampleLimit(1, 1, 14, 0, true), 0);
  assert.throws(
    () => run({ corners: true, ranges: Array(14).fill(width) }),
    /endpoint combinations/,
  );
  assert.equal(robustnessSampleLimit(3, 2, 2, 1), 555);
  assert.equal(robustnessSampleLimit(1, 1, 1, 20), 4999);
  assert.equal(robustnessSampleLimit(1, 1, 1, 0), 9999);
  for (const patch of [
    { plot: x },
    { output: limit },
    { caseIndex: -1 },
    { caseIndex: 2 },
    { caseIndex: "1" },
    { ranges: [] },
    { ranges: null },
    { ranges: [null] },
    { ranges: [width, width] },
    { ranges: [{ ...width, input: fixed }] },
    { ranges: [{ ...width, input: score }] },
    { ranges: [{ ...width, unit: "mm" }] },
    { ranges: [{ ...width, low: 1 }] },
    { ranges: [{ ...width, high: -1 }] },
    { ranges: [{ ...width, high: Infinity }] },
    { ranges: [{ ...width, low: 0, high: 0 }] },
    { ranges: [{ ...width, extra: true }] },
    { ranges: [width, length], samples: 556 },
    { ranges: [width, length], samples: 554, corners: true },
    { corners: 1 },
    { corners: null },
    { seed: -1 },
    { seed: 1.5 },
    { seed: 2 ** 32 },
    { samples: 1 },
    { samples: 2.5 },
    { target: { ...cap, unit: "cm" } },
    { target: null },
    { target: { ...cap, value: NaN } },
    { target: { ...cap, mode: "equal" } },
    { target: { ...cap, unknown: 1 } },
    { apply: true },
  ])
    assert.throws(() => run(patch), JSON.stringify(patch));
  assert.throws(() => run({}, []));
  assert.throws(() => run({}, [other, other]));
  assert.throws(() => run({}, ["missing"]));
  assert.equal(page, s.state);
  s.dispose();
}
{
  // Missing readings never fill the percentile distribution. Pairs with
  // an unresolved verdict don't count as flips in either direction.
  const [s, x, root] = fixture("x=1", "root=sqrt(x)");
  const plot = s.addPlot(root, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 0, high: 2, steps: 2 }],
    objective: { id: root, mode: "min" },
    requirements: [],
    cases: [],
  });
  const run = (low) =>
    candidateRobustness(s.state, [s.state.active], {
      ...settings,
      plot,
      ranges: [{ input: x, low, high: 0 }],
      corners: true,
    }).rows[0];
  const row = run(-2);
  assert.equal(row.corners.unresolved, 1);
  assert.equal(row.corners.passed, 1);
  assert.equal(row.corners.worst.index, 2);
  assert.equal(row.unresolved, 8);
  assert.equal(row.resolved, 8);
  assert.equal(row.passed, 8);
  assert.equal(row.drivers[0].unresolved, 8);
  assert.equal(row.drivers[0].flips, 0);
  assert.ok(row.p95 <= 1 && row.p05 >= 0);
  assert.ok(row.worst.value >= row.p95);
  s.dispose();
}
{
  // Celsius deviations are intervals. Applying the 273.15 offset twice
  // would put every draw above the nominal threshold.
  const [s, temp, offset, result] = fixture(
    "temp=20 degC",
    "offset=1 K",
    "result=temp+offset",
  );
  const plot = s.addPlot(result, temp);
  setDesignSpace(s, plot, {
    variables: [{ id: temp, low: 290, high: 300, steps: 2 }],
    objective: { id: result, mode: "min" },
    requirements: [],
    cases: [],
  });
  const row = candidateRobustness(s.state, [s.state.active], {
    ...settings,
    plot,
    ranges: [{ input: temp, unit: "°C", low: -1, high: 1 }],
    target: { mode: "atMost", value: 21 },
  }).rows[0];
  assert.equal(row.passed, 8);
  close(row.baseline.value, 21);
  assert.ok(row.worst.value > 21 && row.worst.value < 22);
  assert.ok(
    robustnessInputs(s.state, plot).inputs.some((a) => a.input === offset),
  );
  s.dispose();
}
console.log(
  "Candidate robustness, paired deviations, deterministic case overrides, unit conversions, budgets, trials and unresolved observations passed.",
);
