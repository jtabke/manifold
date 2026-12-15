import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import {
  applyTrial,
  previewValues,
  proposeValue,
} from "../src/regions/exploration.ts";
import { jointPoints, jointTarget } from "../src/regions/jointTarget.ts";
import { jointBoundary } from "../src/regions/jointBoundary.ts";

function fixture(...expressions) {
  const session = new RegionSession();
  const ids = expressions.map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  return [session, ...ids];
}
const axis = (input, low, high, unit) => ({ input, low, high, unit });
function replay(page, request, point) {
  const { value, solution } = point;
  const trial = previewValues(page, jointPoints(page, solution));
  const actual = project(trial);
  assert.deepEqual(
    solution.values.map((v) => v.input),
    request.inputs.map((a) => a.input),
  );
  assert.equal(
    solution.values.find((v) => v.input === request.axis).value,
    value,
  );
  for (const entry of solution.values)
    assert.equal(entry.text, actual.texts[entry.input]);
  return actual;
}
{
  // The two narrow branches are separated by a band with no match. Search
  // edges on either side without assuming a single monotone threshold.
  const [s, x, y, f] = fixture("x=0.3", "y=0.5", "f=(x^2-1)^2+y^2");
  const request = {
    axis: x,
    inputs: [axis(x, -2, 2), axis(y, -1, 1)],
    goals: [{ output: f, mode: "atMost", target: 0.04 }],
  };
  const original = s.state,
    snapshot = structuredClone(request);
  const progress = [];
  const result = jointBoundary(original, request, (done, total) =>
    progress.push([done, total]),
  );
  const base = jointTarget(original, request);
  assert.deepEqual(jointBoundary(original, request, undefined, base), result);
  assert.deepEqual(request, snapshot);
  assert.equal(original, s.state);
  assert.equal(progress.at(-1)[0], progress.at(-1)[1]);
  assert.ok(
    progress.every(
      ([done, total], i) =>
        done <= total &&
        total === progress[0][1] &&
        done > (progress[i - 1]?.[0] ?? -1),
    ),
  );
  assert.ok(result.evaluations > base.evaluations);
  const { points } = result;
  assert.equal(points[0].value, -2);
  assert.equal(points.at(-1).value, 2);
  assert.ok(points.some((p) => p.value === 0.3));
  assert.ok(points.every((p, i) => !i || p.value > points[i - 1].value));
  const transitions = [];
  for (const [i, p] of points.entries()) {
    const q = replay(original, request, p).solved.values.get("f");
    assert.equal(p.solution.matched, q.value <= 0.04);
    if (i && points[i - 1].solution.matched !== p.solution.matched)
      transitions.push([points[i - 1].value, p.value]);
  }
  assert.equal(transitions.length, 4);
  for (const [i, b] of [
    -Math.sqrt(1.2),
    -Math.sqrt(0.8),
    Math.sqrt(0.8),
    Math.sqrt(1.2),
  ].entries()) {
    const [lo, hi] = transitions[i];
    assert.ok(lo <= b && b <= hi && hi - lo < 0.08);
  }
  for (const invalid of [
    { inputs: request.inputs.slice(0, 1) },
    { inputs: null },
    { axis: null },
    { axis: f },
    { axis: "missing" },
    { goals: [] },
    { inputs: [request.inputs[0], request.inputs[0]] },
    ...[0, 1, 1.5, 101, Infinity, NaN, null, "9"].map((samples) => ({
      samples,
    })),
  ])
    assert.throws(() => jointBoundary(original, { ...request, ...invalid }));
  s.dispose();
}
{
  // A verified assignment at almost exactly the same displayed coordinate
  // as a missed grid point must stay available for Try and exact Undo.
  const [s, width, height, total, diff] = fixture(
    "width=12 mm",
    "height=3 cm",
    "total=width+height",
    "diff=height-width",
  );
  s.setResultDisplayUnit(total, "mm");
  s.setResultDisplayUnit(diff, "mm");
  const request = {
    axis: width,
    samples: 3,
    inputs: [axis(height, 1, 5, "cm"), axis(width, 10, 30, "mm")],
    goals: [
      { output: total, target: 50.000001, tolerance: 1e-8 },
      { output: diff, target: 9.999999, tolerance: 1e-8 },
    ],
  };
  const original = s.state;
  const match = jointTarget(original, request).solutions[0];
  assert.ok(match.matched);
  const result = jointBoundary(original, request);
  assert.equal(result.axis.unit, "mm");
  assert.equal(
    result.points.find((p) => p.value === 20).solution.matched,
    false,
  );
  const seed = result.points.find((p) => p.value === match.values[1].value);
  assert.deepEqual(seed.solution, match);
  assert.equal(seed.value.toPrecision(7), (20).toPrecision(7));
  const actual = replay(original, request, seed);
  assert.equal(actual.solved.values.get("width").value, seed.value / 1000);
  applyTrial(
    s,
    jointPoints(original, match).map(({ input, value }) =>
      proposeValue(original, input, value),
    ),
    false,
  );
  assert.deepEqual(project(s.state).texts, actual.texts);
  s.undo();
  assert.deepEqual(s.state, original);
  s.dispose();
}
{
  // A repeated input gives loose interval bounds over the full domain.
  // Retest whole exterior ranges on both sides of a passing sample.
  const [s, x, y, f] = fixture("x=2.2", "y=0.2", "f=x*(x+y)");
  const request = {
    axis: x,
    inputs: [axis(x, 1, 4), axis(y, 0, 1)],
    goals: [{ output: f, target: 6, tolerance: 0.1 }],
  };
  const trace = jointBoundary(s.state, request);
  const low = (Math.sqrt(1 + 4 * 5.9) - 1) / 2;
  const high = Math.sqrt(6.1);
  const box = trace.necessary.bounds[0];
  assert.ok(box.low <= low && box.low > low - 0.0001);
  assert.ok(box.high >= high && box.high < high + 0.0001);
  const tests = trace.necessary.steps.filter((t) => t.excluded);
  assert.equal(tests.length, 2);
  assert.deepEqual(
    tests.map((t) => t.excluded),
    [
      { low: 1, high: box.low },
      { low: box.high, high: 4 },
    ],
  );
  for (const t of tests) {
    assert.equal(t.source, f);
    assert.equal(t.input, x);
  }
  assert.ok(trace.points.some((p) => p.solution?.matched));
  s.dispose();
}
{
  // Auto tolerance is computed once from the original target and worksheet.
  const [s, x, y, f] = fixture("x=1000000", "y=0", "f=x+y");
  const request = {
    axis: x,
    samples: 4,
    inputs: [axis(x, 0.2, 2), axis(y, 0, 0.1)],
    goals: [{ output: f, target: 0 }],
  };
  const result = jointBoundary(s.state, request);
  assert.equal(result.goals[0].tolerance, 1);
  assert.equal(result.points[0].solution.matched, true);
  assert.equal(result.points.at(-1).solution.matched, false);
  for (const { solution } of result.points)
    assert.equal(solution.matched, Math.abs(solution.results[0].achieved) <= 1);
  s.dispose();
}
{
  // Unresolved coordinates stay gaps and never count as passes.
  const [s, x, y, f] = fixture("x=1", "y=2", "f=y/x");
  const request = {
    axis: x,
    samples: 3,
    inputs: [axis(x, -1, 1), axis(y, 1, 2)],
    goals: [{ output: f, target: 0, mode: "atLeast" }],
  };
  const { points } = jointBoundary(s.state, request);
  assert.deepEqual(
    points.find((p) => p.value === 0),
    { value: 0 },
  );
  assert.equal(points[0].solution.matched, false);
  assert.equal(points.at(-1).solution.matched, true);
  s.dispose();
}
{
  const [s, drive, load, factor, amps, power, check] = fixture(
    "drive=12 V",
    "load=8 ohm",
    "factor=2",
    "amps=drive/load*factor",
    "power=drive*amps",
    "power<=18 W",
  );
  const plot = s.addPlot(amps, drive);
  setDesignSpace(s, plot, {
    variables: [{ id: drive, low: 8, high: 14, steps: 2 }],
    objective: { id: amps, mode: "max" },
    requirements: [check],
    cases: [{ name: "Heavy", inputs: { [load]: 12 } }],
  });
  const original = s.state;
  const trial = previewValues(original, [{ input: factor, value: 1 }]);
  const request = {
    axis: load,
    inputs: [axis(drive, 8, 14, "V"), axis(load, 6, 14, "ohm")],
    goals: [{ output: amps, target: 1, mode: "atLeast" }],
    study: { plot, cases: [0, 1] },
  };
  const result = jointBoundary(trial, request);
  assert.ok(result.points.some((p) => p.solution.matched));
  assert.equal(result.points[0].solution.matched, false);
  for (const p of result.points) {
    const replayed = replay(trial, request, p);
    assert.equal(replayed.solved.values.get("factor").value, 1);
    const v = replayed.solved.values.get("drive").value;
    const [nominal, heavy] = p.solution.cases;
    assert.equal(nominal.results[0].achieved, v / p.value);
    assert.equal(heavy.results[0].achieved, v / 12);
    assert.equal(
      p.solution.matched,
      v / p.value >= 1 &&
        v / 12 >= 1 &&
        v * (v / p.value) <= 18 &&
        v * (v / 12) <= 18,
    );
  }
  assert.equal(original, s.state);
  s.dispose();
}
{
  const [s, temp, delta, warm] = fixture(
    "temp=20 degC",
    "delta=2 K",
    "warm=temp+delta",
  );
  const request = {
    axis: temp,
    samples: 5,
    inputs: [axis(temp, -10, 30, "°C"), axis(delta, 0, 10, "K")],
    goals: [{ output: warm, target: 5, unit: "°C" }],
  };
  const result = jointBoundary(s.state, request);
  const point = result.points.find((p) => p.value === 0);
  assert.ok(point.solution.matched);
  assert.equal(
    replay(s.state, request, point).solved.values.get("temp").value,
    273.15,
  );
  s.dispose();
}
{
  // Round a legacy input to the authored value, deduplicating equivalent
  // samples while preserving a coordinate that cannot be written in-range.
  const [s, x, y, f] = fixture("x=10", "y=1", "f=x+y");
  const legacy = {
    ...s.state,
    regions: s.state.regions.map((r) => ({ ...r, mathVersion: 1 })),
  };
  const request = {
    axis: x,
    samples: 4,
    inputs: [axis(x, 1.0000001, 1.0000031), axis(y, 0, 1)],
    goals: [{ output: f, target: 2, mode: "atMost" }],
  };
  const result = jointBoundary(legacy, request);
  assert.deepEqual(result.points[0], { value: 1.0000001 });
  const p = result.points.find((p) => p.value === 1.000001);
  assert.equal(
    replay(legacy, request, p).solved.values.get("x").value,
    p.value,
  );
  s.dispose();
}
console.log(
  "Feasibility profiles retain exact witnesses, adaptive disconnected bands, unresolved gaps, target tolerances, units, held inputs, case overrides and atomic Undo.",
);
