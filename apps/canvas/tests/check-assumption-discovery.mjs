import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { previewValues } from "../src/regions/exploration.ts";
import { candidateRobustness } from "../src/regions/candidateRobustness.ts";
import {
  discoverAssumptions,
  robustSearch,
  robustTrial,
} from "../src/regions/robustSearch.ts";

function fixture(...expressions) {
  const session = new RegionSession();
  const ids = expressions.map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok, text);
    return id;
  });
  return [session, ...ids];
}
const close = (a, b, tol = 0.001) =>
  assert.ok(Math.abs(a - b) < tol, a + " vs " + b);
const settings = { samples: 16, seed: 2027, corners: true, caseIndex: "all" };
{
  // Only the short case limits the output. Keep an extra saved assignment
  // while finding a narrow feasible interval beyond the nominal width cap.
  const [s, x, y, z, score, limit] = fixture(
    "width=7 cm",
    "length=10 mm",
    "extra=2 mm",
    "score=width+length+extra",
    "width<=12.07 cm",
  );
  s.setResultDisplayUnit(score, "mm");
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 0.05, high: 0.11, steps: 4 }],
    objective: { id: score, mode: "max" },
    requirements: [limit],
    cases: [{ name: "Short", inputs: { [y]: 0.002 } }],
  });
  const saved = s.saveScenario("Added", [
    { region: z, text: "extra=3 mm" },
    { region: x, text: "width=98 mm" },
  ]);
  const page = s.state,
    document = s.document;
  const test = {
    ...settings,
    plot,
    ranges: [{ input: x, low: -2, high: 2, unit: "cm" }],
    target: { mode: "atLeast", value: 85, unit: "mm" },
  };
  const axis = { input: x, low: 5, high: 9.8, unit: "cm" };
  const request = { ...test, from: saved, inputs: [axis], expansion: 0.1 };
  const before = structuredClone(request);
  const result = discoverAssumptions(page, request);
  assert.deepEqual(result, discoverAssumptions(page, request));
  assert.deepEqual(before, request);
  assert.equal(result.partial, false);
  assert.equal(result.reference.matched, false);
  close(result.reference.worst, 83);
  assert.equal(result.alternatives.length, 1);
  const [proposal] = result.alternatives;
  assert.equal(proposal.input, x);
  assert.equal(proposal.side, "high");
  assert.equal(proposal.before, axis.high);
  assert.ok(proposal.after >= 10 && proposal.after <= 10.07);
  close(proposal.after, 10, 0.0001);
  assert.equal(proposal.after, proposal.values[0].value);
  assert.equal(proposal.matched, true);
  assert.equal(proposal.limiting.name, "Short");
  assert.equal(proposal.passed, test.samples);
  assert.equal(proposal.corners.passed, 2);
  assert.equal(result.evaluations, result.designs * 2 * (1 + test.samples + 2));
  assert.ok(result.designs <= 512);
  for (const scenario of [proposal, result.reference]) {
    const trial = previewValues(page, robustTrial(page, request, scenario));
    assert.equal(project(trial).texts[z], "extra := 3 mm");
    const row = candidateRobustness(page, [saved], test, trial).rows[0];
    assert.equal(row.corners.worst.value, scenario.worst);
  }
  const [narrow] = result.measurements;
  close(narrow.scale, 0.9);
  assert.equal(narrow.input, x);
  assert.equal(narrow.matched, true);
  const replay = previewValues(
    page,
    robustTrial(page, request, result.reference),
  );
  const changed = {
    ...test,
    ranges: [{ input: x, low: narrow.low, high: narrow.high }],
  };
  const checked = candidateRobustness(page, [saved], changed, replay).rows[0];
  assert.equal(checked.corners.passed, 2);
  assert.equal(checked.corners.worst.value, narrow.worst);
  assert.equal(
    discoverAssumptions(page, { ...request, expansion: 0.01 }).alternatives
      .length,
    0,
  );
  const trial = previewValues(page, [{ input: z, value: 0.004 }]);
  const live = { ...request, from: "trial" };
  const option = discoverAssumptions(page, live, trial).alternatives[0];
  close(option.after, 9.9);
  const assigned = robustTrial(page, live, option, trial);
  assert.equal(assigned.find((a) => a.input === z).value, 0.004);
  for (const patch of [
    ...[0, -1, null, Infinity, "0.1", NaN, undefined].map((expansion) => ({
      expansion,
    })),
    { apply: true },
    { from: "trial" },
    { from: "absent" },
    { ranges: [] },
    { inputs: [axis, axis] },
    { inputs: [{ ...axis, unit: "mm" }] },
    { target: { ...test.target, unit: "cm" } },
  ])
    assert.throws(() => discoverAssumptions(page, { ...request, ...patch }));
  assert.equal(s.document, document);
  s.dispose();
}

{
  // The original scenario already passes but it is outside the requested
  // bounds. Decreasing the minimum is the only useful release.
  const [s, x, y, score] = fixture("width=1", "offset=1", "score=width+offset");
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 2, high: 10, steps: 3 }],
    objective: { id: score, mode: "min" },
    requirements: [],
    cases: [],
  });
  const request = {
    ...settings,
    from: s.state.active,
    plot,
    expansion: 0.5,
    inputs: [{ input: x, low: 2, high: 10 }],
    ranges: [{ input: y, low: 0, high: 0.5 }],
    target: { mode: "atMost", value: 3 },
  };
  const result = discoverAssumptions(s.state, request);
  assert.equal(result.reference.values[0].value, 2);
  assert.equal(result.reference.matched, false);
  assert.equal(result.alternatives.length, 1);
  const [lower] = result.alternatives;
  assert.equal(lower.side, "low");
  close(lower.after, 1.5);
  assert.ok(lower.worst <= 3);
  assert.equal(result.measurements[0].scale, null);
  assert.equal(result.measurements[0].matched, false);
  // A large draw matrix leaves little room for boundary refinement.
  // Never hide that the follow-up was truncated or exceed two searches.
  const limited = discoverAssumptions(s.state, { ...request, samples: 9997 });
  assert.equal(limited.partial, true);
  assert.ok(limited.evaluations <= 200000);
  s.dispose();
}

{
  // A failed solve at twice the range cannot imply a failed check. A
  // known failing midpoint can still yield a verified change in decision.
  const [s, x, score] = fixture("width=1.75", "score=sqrt(width)");
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 1, high: 2, steps: 4 }],
    objective: { id: score, mode: "max" },
    requirements: [],
    cases: [],
  });
  const request = {
    ...settings,
    from: s.state.active,
    plot,
    expansion: 0.1,
    inputs: [{ input: x, low: 1, high: 1.75 }],
    ranges: [{ input: x, low: -1, high: 0 }],
  };
  const unknown = discoverAssumptions(s.state, request);
  assert.equal(unknown.reference.matched, true);
  assert.equal(unknown.measurements[0].scale, null);
  assert.equal(unknown.measurements[0].worst, null);
  const bounded = discoverAssumptions(s.state, {
    ...request,
    target: { value: 0.6, mode: "atLeast" },
  });
  assert.deepEqual(bounded.alternatives, []);
  const [flip] = bounded.measurements;
  close(flip.scale, 1.75 - 0.6 ** 2);
  assert.equal(flip.matched, false);
  assert.ok(flip.worst !== null && flip.worst < 0.6);
  s.dispose();
}

{
  // A retuned value can pass even at the original boundary. Do not
  // recommend opening up another input if a passing in-box point was found.
  const [s, x, y, score] = fixture(
    "offset=0.3",
    "width=0.2",
    "score=max(0,1-10000*(width-0.0625)^2)",
  );
  const plot = s.addPlot(score, y);
  setDesignSpace(s, plot, {
    variables: [{ id: y, low: 0, high: 1, steps: 4 }],
    objective: { id: score, mode: "max" },
    requirements: [],
    cases: [],
  });
  const base = {
    ...settings,
    from: s.state.active,
    plot,
    inputs: [x, y].map((input) => ({ input, low: 0, high: 1 })),
    ranges: [{ input: x, low: 0, high: 0.1 }],
    target: { mode: "atLeast", value: 0.9 },
  };
  assert.deepEqual(robustSearch(s.state, base).options, []);
  const result = discoverAssumptions(s.state, { ...base, expansion: 0.1 });
  assert.equal(result.reference.matched, true);
  assert.ok(result.reference.values.every((v) => v.value >= 0 && v.value <= 1));
  assert.deepEqual(result.alternatives, []);
  assert.equal(result.measurements[0].high, 0.2);
  s.dispose();
}

{
  // One input with a small widening causes the first failure. Input order
  // and raw magnitude of the deviations do not determine this ranking.
  const [s, x, y, z, score] = fixture(
    "width=10",
    "delta=5",
    "other=1",
    "score=width+delta",
  );
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: 8, high: 10, steps: 3 }],
    objective: { id: score, mode: "max" },
    requirements: [],
    cases: [],
  });
  const request = {
    ...settings,
    from: s.state.active,
    plot,
    expansion: 0.1,
    inputs: [{ input: x, low: 8, high: 10 }],
    ranges: [
      { input: z, low: -5, high: 5 },
      { input: y, low: -1, high: 0.5 },
      { input: x, low: -2, high: 0 },
    ],
    target: { mode: "atLeast", value: 11.5 },
  };
  const result = discoverAssumptions(s.state, request);
  assert.equal(result.reference.matched, true);
  assert.deepEqual(
    result.measurements.map((m) => m.input),
    [x, y, z],
  );
  close(result.measurements[0].scale, 1.25);
  close(result.measurements[1].scale, 1.5);
  assert.equal(result.measurements[2].scale, null);
  assert.equal(result.measurements[2].matched, true);
  s.dispose();
}
console.log(
  "Assumption discovery checks fixed requirements, preserved assignments, reversible bounds, tested offsets and in-box recovery.",
);
