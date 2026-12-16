import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { adaptiveCapacity } from "../src/regions/adaptiveSampling.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { keepProblemDesign } from "../src/regions/designSpaceEdits.ts";
import {
  createLiveSolver,
  solveLiveDesign,
} from "../src/regions/liveDesign.ts";
import { stressPointEvaluator } from "../src/regions/designStress.ts";

const session = new RegionSession();
const [width, gap, load, clearance, cost, span, check] = [
  "width=50 cm",
  "gap=5 cm",
  "load=0 cm",
  "clearance=min(width-gap-load,1 m-width)",
  "cost=width+gap",
  "span=width-gap",
  "width<=65 cm",
].map((text) => {
  const id = session.create();
  assert.ok(session.write(id, text).ok, text);
  return id;
});
const problemId = saveEngineeringProblem(session, {
  name: "Trolley fit",
  space: {
    variables: [
      { id: width, low: 0.2, high: 0.8, steps: 4 },
      { id: gap, low: 0.03, high: 0.1, steps: 5 },
    ],
    objective: { id: cost, mode: "min" },
    objectives: [
      { id: clearance, mode: "max" },
      { id: span, mode: "target", target: 0.5 },
    ],
    cases: [{ name: "Expansion", inputs: { [load]: 0.01 } }],
    requirements: [check],
  },
  limits: { [clearance]: 0.4674999 },
  stress: {
    ranges: [{ input: load, unit: "cm", low: -0.5, high: 0.5 }],
    samples: 12,
    seed: 73,
    corners: true,
  },
});
const page = session.state,
  problem = page.problems[0];
const request = {
  inputs: { [width]: 0.5, [gap]: 0.05 },
  free: [width],
  objective: clearance,
  limits: problem.limits,
  stress: true,
  budget: 48,
};
const before = structuredClone(request);
const solve = createLiveSolver(page, problem, true);
const fixed = solve({ ...request, free: [] });
assert.equal(fixed.evaluations, 1);
assert.ok(!fixed.match && fixed.point.pass);
assert.deepEqual(fixed, solve({ ...request, budget: 1 }));
assert.deepEqual(fixed.point.inputs, request.inputs);
const answer = solve(request);
assert.ok(answer.match);
// The UI can classify an entire field immediately as its selected limit moves.
const tighter = solve({
  ...request,
  limits: { ...request.limits, [clearance]: 0.48 },
});
assert.equal(tighter.match, false);
assert.deepEqual(tighter.point, answer.point);
assert.ok(answer.evaluations <= request.budget);
assert.equal(answer.point.inputs[gap], 0.05);
assert.ok(Math.abs(answer.point.inputs[width] - 0.5325) < 1e-8);
assert.ok(Math.abs(answer.point.scores[1] - 0.4675) < 1e-8);
assert.equal(answer.point.worstCases[1], 1);
assert.deepEqual(
  answer.point,
  stressPointEvaluator(
    page,
    problem.space,
    problem.stress,
  )(answer.point.inputs, answer.point.index),
);
assert.deepEqual(answer, solveLiveDesign(page, problem, request));
assert.deepEqual(solve(request), answer);
assert.deepEqual(request, before);
assert.equal(page, session.state);
assert.ok(Object.isFrozen(answer.point.inputs));
assert.ok(!Object.isFrozen(request.inputs));

// Raising a target above the available margin must report the strongest
// sampled design honestly. Dropping deviations only changes this request.
const high = { ...request, limits: { [clearance]: 0.469 } };
const missed = solve(high);
assert.equal(missed.match, false);
assert.deepEqual(missed.point, answer.point);
const nominal = solveLiveDesign(page, problem, { ...high, stress: false });
assert.ok(nominal.match);
assert.ok(Math.abs(nominal.point.inputs[width] - 0.53) < 1e-8);
assert.equal(nominal.point.stress, undefined);

// Minimize cost at a clearance floor, then limit the absolute span error.
// The solver must keep limits in base units even though width is in cm.
const cheapest = solve({
  ...request,
  objective: cost,
  limits: { [clearance]: 0.42 },
});
assert.ok(cheapest.match && cheapest.point.inputs[width] >= 0.485 - 1e-12);
assert.ok(cheapest.point.inputs[width] < 0.48501);
const spanGoal = solve({
  ...request,
  objective: span,
  limits: { [span]: 0.00001 },
});
assert.ok(spanGoal.match);
assert.ok(Math.abs(spanGoal.point.inputs[width] - 0.55) < 0.00001);
const both = solve({
  ...request,
  free: [width, gap],
  objective: cost,
  limits: {},
});
assert.ok(both.match);
assert.deepEqual(both.point.inputs, { [width]: 0.2, [gap]: 0.03 });
assert.equal(both.point.scores[0], 0.23);
const coupled = solve({
  ...request,
  free: [gap, width],
  budget: 80,
  limits: { [clearance]: 0.4774 },
});
assert.ok(coupled.match);
assert.equal(coupled.point.inputs[gap], 0.03);
assert.ok(Math.abs(coupled.point.inputs[width] - 0.5225) < 0.0001);
const outside = solve({
  ...request,
  free: [],
  inputs: { [width]: 0.72, [gap]: 0.05 },
  limits: {},
});
assert.equal(outside.point.pass, false);
assert.equal(outside.match, false);

for (const invalid of [
  { inputs: {} },
  { inputs: { ...request.inputs, [load]: 0.01 } },
  { inputs: { ...request.inputs, [width]: 0.199 } },
  { inputs: { ...request.inputs, [gap]: NaN } },
  { inputs: { ...request.inputs, [width]: "0.4" } },
  { free: [width, width] },
  { free: [load] },
  { free: "all" },
  { limits: { [span]: -1 } },
  { limits: { [cost]: Infinity } },
  { limits: { [width]: 0.1 } },
  { stress: 1 },
  { objective: width },
  { objective: "bad" },
  { budget: 0 },
  { budget: 1.5 },
  { budget: adaptiveCapacity(problem.space, problem.stress) + 1 },
  { other: 1 },
])
  assert.throws(() => solve({ ...request, ...invalid }));
for (const key of Object.keys(request)) {
  const incomplete = { ...request };
  delete incomplete[key];
  assert.throws(() => solve(incomplete));
}
assert.throws(() => solve({ ...request, stress: false }));
assert.throws(() =>
  createLiveSolver(page, { ...problem, stress: undefined }, true),
);
assert.throws(() =>
  keepProblemDesign(session, problemId, outside.point.inputs, "Bad", true),
);
assert.equal(page, session.state);
keepProblemDesign(session, problemId, answer.point.inputs, "Fitted", true);
assert.equal(session.state.active, page.active);
assert.equal(session.state.contexts.at(-1).label, "Fitted");
session.dispose();
console.log(
  "Live design holds, rebalancing, all-case checks, mixed objectives, stress, input validation and exact retention passed.",
);
