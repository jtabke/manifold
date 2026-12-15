import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { previewValues } from "../src/regions/exploration.ts";
import { candidateRobustness } from "../src/regions/candidateRobustness.ts";
import { robustSearch, robustTrial } from "../src/regions/robustSearch.ts";

function fixture(...expressions) {
  const session = new RegionSession();
  const ids = expressions.map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  return [session, ...ids];
}
const close = (a, b, tol = 2e-5) =>
  assert.ok(Math.abs(a - b) < tol, a + " vs " + b);
const test = { samples: 16, seed: 2027, corners: true, caseIndex: "all" };

{
  // One design must respect the upper bound in the long case, and still
  // reach the minimum in the short case after the most adverse offset.
  const [s, x, y, fixed, extra, score, limit] = fixture(
    "width=10 cm",
    "length=10 mm",
    "fixed=3 mm",
    "extra=2 mm",
    "score=width+length+extra+fixed",
    "width<=14 cm",
  );
  s.setResultDisplayUnit(score, "mm");
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 0.05, high: 0.16, steps: 3 }],
    objective: { id: score, mode: "max" },
    requirements: [limit],
    constants: [fixed],
    cases: [{ name: "Short", inputs: { [y]: 0.006 } }],
  });
  const saved = s.saveScenario("Alternate units", [
    { region: x, text: "width=80 mm" },
    { region: extra, text: "extra=1 mm" },
  ]);
  const page = s.state;
  const original = s.document;
  const settings = {
    ...test,
    plot,
    ranges: [{ input: x, low: -1, high: 1, unit: "cm" }],
    target: { value: 110, mode: "atLeast", unit: "mm" },
  };
  const axis = { input: x, low: 5, high: 16, unit: "cm" };
  const request = { ...settings, from: saved, inputs: [axis] };
  const result = robustSearch(page, request);
  assert.deepEqual(result, robustSearch(page, request));
  assert.equal(s.document, original);
  assert.equal(result.evaluations, result.designs * 2 * (1 + 16 + 2));
  close(result.inputs[0].current, 8);
  close(result.baseline.worst, 80);
  close(result.baseline.shortfall, 30);
  assert.equal(result.baseline.matched, false);
  assert.ok(result.options.length >= 2);
  const best = result.options[0];
  close(best.values[0].value, 13);
  close(best.worst, 130);
  assert.equal(best.shortfall, 0);
  assert.equal(best.limiting.kind, "corner");
  assert.equal(best.limiting.caseIndex, 1);
  assert.equal(best.limiting.deviations[0].value, -1);
  assert.deepEqual(
    best.contributions.map((c) => c.input),
    [x],
  );
  close(best.contributions[0].worst, result.baseline.worst);
  assert.equal(best.contributions[0].matched, false);
  for (const [i, option] of result.options.entries()) {
    assert.equal(option.matched, true);
    if (i) {
      assert.ok(option.movement < result.options[i - 1].movement);
      assert.ok(option.worst < result.options[i - 1].worst);
    }
    const values = robustTrial(page, request, option);
    assert.equal(values.length, 2);
    close(values.find((a) => a.input === extra).value, 0.001);
    const opened = previewValues(page, values);
    assert.equal(project(opened).texts[x], option.values[0].text);
    const replay = candidateRobustness(page, [saved], settings, opened).rows[0];
    assert.equal(option.worst, replay.corners.worst.value);
    assert.equal(option.passed, replay.passed);
    assert.equal(option.corners.passed, 2);
  }
  const trial = previewValues(page, [
    { input: x, value: 0.095 },
    { input: extra, value: 0.004 },
  ]);
  const live = { ...request, from: "trial" };
  const answer = robustSearch(page, live, trial);
  close(answer.inputs[0].current, 9.5);
  close(answer.options[0].worst, 133);
  const opened = robustTrial(page, live, answer.options[0], trial);
  close(opened.find((a) => a.input === extra).value, 0.004);
  const miss = robustSearch(page, {
    ...request,
    target: { value: 200, mode: "atLeast" },
  });
  assert.equal(miss.options[0].matched, false);
  close(miss.options[0].shortfall, 70);
  const impossible = robustSearch(page, {
    ...request,
    inputs: [{ ...axis, low: 14, high: 16 }],
  });
  assert.ok(impossible.options.length);
  assert.ok(impossible.options.every((o) => !o.matched));
  const outside = robustSearch(page, {
    ...request,
    inputs: [{ ...axis, low: 5, high: 6 }],
  });
  close(outside.options[0].values[0].value, 6);
  assert.ok(outside.options.every((o) => o.values[0].value <= 6));
  close(outside.options[0].contributions[0].worst, outside.baseline.worst);
  const edited = structuredClone(best);
  edited.values[0].text = "width=1 cm";
  assert.throws(() => robustTrial(page, request, edited));
  for (const patch of [
    { from: "trial" },
    { from: "missing" },
    { inputs: [] },
    { inputs: null },
    { inputs: [axis, axis] },
    { inputs: [{ ...axis, low: Infinity }] },
    { inputs: [{ ...axis, unit: "mm" }] },
    { inputs: [{ ...axis, high: axis.low }] },
    { inputs: [{ ...axis, input: fixed }] },
    { inputs: [{ ...axis, input: score }] },
    { inputs: [{ ...axis, more: true }] },
    { ranges: [] },
    { apply: true },
    { caseIndex: 2 },
    { samples: 1 },
    { corners: 1 },
    { seed: -1 },
  ])
    assert.throws(() => robustSearch(page, { ...request, ...patch }));
  assert.equal(s.document, original);
  s.dispose();
}

{
  // A saved target objective minimizes the largest absolute deviation.
  const [s, x, y, score] = fixture("width=2", "delta=1", "score=width+delta");
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 1, high: 10, steps: 4 }],
    objective: { id: score, mode: "target", target: 8 },
    requirements: [],
    cases: [{ name: "Higher", inputs: { [y]: 3 } }],
  });
  const request = {
    ...test,
    plot,
    from: s.state.active,
    ranges: [{ input: y, low: -1, high: 1 }],
    inputs: [{ input: x, low: 1, high: 10 }],
  };
  const answer = robustSearch(s.state, request);
  close(answer.options[0].values[0].value, 6);
  close(Math.abs(answer.options[0].worst - 8), 2);
  assert.equal(answer.options[0].shortfall, null);
  const least = robustSearch(s.state, {
    ...request,
    target: { mode: "atMost", value: 6 },
  });
  close(least.options[0].values[0].value, 1);
  close(least.options[0].worst, 5);
  assert.equal(least.options[0].matched, true);
  const frozen = robustSearch(s.state, {
    ...request,
    caseIndex: 1,
    inputs: [{ input: y, low: 0, high: 10 }],
  });
  assert.deepEqual(frozen.options, []);
  s.dispose();
}

{
  // Reverting an irrelevant input must simplify the design before the
  // frontier is presented, including for the intermediate compromises.
  const [s, x, y, score, limit] = fixture(
    "width=4 mm",
    "voltage=11 V",
    "score=voltage*2",
    "voltage<=13.3 V",
  );
  const plot = s.addPlot(score, y);
  setDesignSpace(s, plot, {
    variables: [{ id: y, low: 10, high: 14, steps: 4 }],
    objective: { id: score, mode: "max" },
    requirements: [limit],
    cases: [],
  });
  const result = robustSearch(s.state, {
    ...test,
    from: s.state.active,
    plot,
    ranges: [{ input: y, low: -0.1, high: 0.1 }],
    inputs: [
      { input: x, low: 3, high: 5 },
      { input: y, low: 10, high: 14 },
    ],
    target: { mode: "atLeast", value: 24 },
  });
  assert.ok(result.options.length >= 2);
  assert.ok(result.designs <= 256);
  for (const option of result.options) {
    assert.equal(option.values[0].value, 4);
    assert.deepEqual(
      option.contributions.map((c) => c.input),
      [y],
    );
    assert.ok(option.contributions[0].worst < option.worst);
  }
  s.dispose();
}

{
  // The unperturbed reading is required even if all nonzero deviations
  // are harmless. Unresolved draws must never be mistaken for a pass.
  const [s, x, score] = fixture("width=1", "score=sqrt(width)");
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 1, high: 4, steps: 3 }],
    objective: { id: score, mode: "max" },
    requirements: [],
    cases: [],
  });
  const request = {
    ...test,
    plot,
    from: s.state.active,
    inputs: [{ input: x, low: 1, high: 4 }],
    ranges: [{ input: x, low: -2, high: 0 }],
  };
  const answer = robustSearch(s.state, request);
  assert.equal(answer.baseline.matched, false);
  assert.equal(answer.baseline.worst, null);
  assert.equal(answer.baseline.unresolved, 8);
  assert.equal(answer.options[0].matched, true);
  close(answer.options[0].worst, Math.sqrt(2));
  const atOptimum = previewValues(s.state, [{ input: x, value: 4 }]);
  assert.deepEqual(
    robustSearch(s.state, { ...request, from: "trial" }, atOptimum).options,
    [],
  );
  s.dispose();
}
console.log(
  "Robust design search, fixed case overrides, worst thresholds, endpoint protection, movement alternatives, reversion tests, units, live replay and rejection passed.",
);
