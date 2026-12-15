import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  adaptiveCapacity,
  evaluateAdaptiveDesign,
  inspectAdaptiveDesign,
} from "../src/regions/adaptiveDesign.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { keepProblemDesign } from "../src/regions/designSpaceEdits.ts";
import { scenarioPage } from "../src/regions/designScenarios.ts";
import { evaluateProblemBaseline } from "../src/regions/designSpace.ts";

const s = new RegionSession();
try {
  const [width, load, area, cost, check, min, max] = [
    "width = 70 cm",
    "load = 1",
    "area = width^2 * load",
    "cost = 3 * width",
    "area <= 1 m^2",
    "width >= 31.7 cm",
    "width <= 31.8 cm",
  ].map((t) => {
    const id = s.create();
    assert.ok(s.write(id, t).ok);
    return id;
  });
  const space = {
    variables: [{ id: width, low: 0, high: 1, steps: 1_000_000_000 }],
    requirements: [check],
    objective: { id: area, mode: "max" },
    objectives: [{ id: cost, mode: "target", target: 1.5 }],
    cases: [{ name: "Large load", inputs: { [load]: 2 } }],
    selected: 950000,
    reference: 33,
    selection: [12220, 900],
  };
  const problem = saveEngineeringProblem(s, { name: "Two loads", space });
  const run = (n, study = space) => evaluateAdaptiveDesign(s.state, study, n);
  const short = run(32);
  const long = run(256);
  const { points, adaptive } = long;
  assert.deepEqual(points.slice(0, 32), short.points);
  assert.deepEqual(adaptive.origins.slice(0, 32), short.adaptive.origins);
  assert.deepEqual(run(32), short);
  assert.equal(adaptive.maximum, 5000);
  assert.equal(adaptive.evaluations, 512);
  assert.equal(new Set(points.map((p) => p.inputs[width])).size, 256);
  assert.ok(
    adaptive.refined > 0 && adaptive.boundary > 0 && adaptive.global > 0,
  );
  for (const p of points) {
    const w = p.inputs[width];
    assert(w >= 0 && w <= 1);
    assert.equal(p.pass, 2 * w * w <= 1);
    assert.equal(p.cases[0].pass, true);
    assert(Math.abs(p.scores[0] - w * w) < 1e-14);
    assert(Math.abs(p.scores[1] - Math.abs(3 * w - 1.5)) < 1e-14);
  }
  const best = points[long.ranked[0]];
  assert(Math.abs(best.inputs[width] - Math.SQRT1_2) < 0.005);
  assert(adaptive.coverage[0].gap.high - adaptive.coverage[0].gap.low < 0.04);
  const view = inspectAdaptiveDesign(
    s.state,
    space,
    { budget: 32, selected: 0 },
    { caseIndex: 0 },
    2,
    3,
  );
  assert.equal(view.reference, null);
  assert.equal(view.group.pagination.total, 0);
  assert.equal(view.summary.passed, 32);
  assert.equal(view.samples.items.length, 3);
  assert.equal(view.samples.items[0].index, 2);
  assert(view.summary.passesAll < view.summary.passed);
  assert.equal(view.boundary.pagination.total, short.adaptive.boundary);
  assert(view.boundary.items.every((r) => r.origin === "boundary"));
  const altered = {
    ...space,
    cases: [{ name: "Larger load", inputs: { [load]: 4 } }],
  };
  assert.equal(run(32, altered).points[1].cases[1].name, "Larger load");
  // A cold run with a different grid must reproduce the whole sequence.
  assert.deepEqual(
    run(256, {
      ...space,
      selected: 0,
      reference: 1,
      selection: [],
      variables: [{ id: width, low: 0, high: 1, steps: 2, samples: [0, 1] }],
    }),
    long,
  );

  const narrow = run(128, {
    ...space,
    requirements: [min, max],
    cases: [],
    objectives: [],
  });
  assert(narrow.ranked.length > 0);
  assert(
    narrow.ranked.every(
      (i) =>
        narrow.points[i].inputs[width] >= 0.317 &&
        narrow.points[i].inputs[width] <= 0.318,
    ),
  );
  const adjacent = run(64, {
    ...space,
    variables: [{ id: width, low: 1, high: 1 + Number.EPSILON, steps: 2 }],
    selected: 0,
    reference: 1,
    selection: [],
  });
  assert(adjacent.adaptive.exhausted);
  assert(adjacent.points.length <= 2);
  assert.equal(adjacent.adaptive.evaluations, adjacent.points.length * 2);
  assert.equal(
    adaptiveCapacity({ ...space, requirements: Array(40).fill(check) }),
    1250,
  );
  for (const budget of [0, -1, 0.1, 5001, Infinity, NaN])
    assert.throws(() => run(budget));
  for (const invalid of [
    { [width]: 0.9 },
    { [width]: -1 },
    { [width]: 0.2, [load]: 0 },
    {},
  ])
    assert.throws(() => keepProblemDesign(s, problem, invalid, "Rejected"));
  const before = s.state;
  const id = keepProblemDesign(s, problem, best.inputs, "Off grid");
  const kept = evaluateProblemBaseline(scenarioPage(s.state, id), space);
  assert.equal(kept.inputs[width], best.inputs[width]);
  assert.deepEqual(kept.scores, best.scores);
  s.undo();
  assert.deepEqual(s.state, before);
} finally {
  s.dispose();
}
console.log(
  "Adaptive design: deterministic extension, case scores, boundary, narrow feasibility, units, budgets, scenario recheck and Undo passed.",
);
