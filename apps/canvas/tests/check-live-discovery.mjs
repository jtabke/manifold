import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { adaptiveCapacity } from "../src/regions/adaptiveSampling.ts";
import { initialLiveRequest } from "../src/regions/liveDesignInitial.ts";
import { createLiveSolver } from "../src/regions/liveDesign.ts";
import {
  discoverLive,
  solveAndDiscoverLive,
} from "../src/regions/liveDiscovery.ts";
import { liveDesignSource } from "../src/regions/liveDesignSource.ts";

const session = new RegionSession();
function row(text) {
  const id = session.create();
  assert.ok(session.write(id, text).ok, text);
  return id;
}
const [a, b, c, load, score, cost, check, hidden, spread, division] = [
  "a=50 cm",
  "b=50 cm",
  "c=50 cm",
  "load=1 cm",
  "score=min(a+b-load,2 m-a)",
  "cost=a+c",
  "a<=80 cm",
  "hidden=min(a,min(b,c))",
  "spread=a-b",
  "division=1 m/(a-25 cm)",
].map(row);
const page = session.state;
const axis = (id) => ({ id, low: 0.25, high: 1, steps: 3 });
const study = {
  id: "demo",
  name: "Test",
  space: {
    variables: [a, b, c].map(axis),
    objective: { id: cost, mode: "min" },
    objectives: [
      { id: score, mode: "max" },
      { id: spread, mode: "target", target: 0.1 },
    ],
    cases: [{ name: "Heavy", inputs: { [load]: 0.03 } }],
    requirements: [check],
  },
  limits: { [score]: 0.9 },
  stress: {
    ranges: [{ input: load, low: -0.5, high: 0.5, unit: "cm" }],
    samples: 4,
    seed: 12,
    corners: true,
  },
};
const request = initialLiveRequest(page, study);
const before = structuredClone({ request, study });
const { live, discovery: d } = solveAndDiscoverLive(page, study, request);
const solve = createLiveSolver(page, study, true);
assert.deepEqual(live, solve(request));
assert.deepEqual(d, discoverLive(page, study, request));
assert.deepEqual({ request, study }, before);
assert.equal(session.state, page);
assert(!Object.isFrozen(request));
assert(Object.isFrozen(d.risks));
assert.equal(d.current.match, true);
assert.equal(d.current.score, 0.965);
assert.equal(d.current.caseIndex, 1);
assert.equal(d.current.variation.kind, "corner");
assert.deepEqual(d.untested, []);
assert.deepEqual(new Set(d.tested), new Set([a, b, c]));
assert(d.evaluations <= d.budget);
assert(d.evaluations > d.currentEvaluations);
assert(d.improvements.length > 0 && d.improvements.length <= 6);
assert(d.improvements.every((p) => p.match && p.score > d.current.score));
assert(d.improvements[0].scores[0] > d.current.scores[0]); // visible cost tradeoff
assert.equal(d.risks.length, 2);
assert(!d.risks.some((r) => r.id === c));
for (const risk of d.risks) {
  assert(risk.inside.match);
  assert(!risk.outside.match);
  assert.deepEqual(risk.outside.missed, [score]);
  assert.deepEqual(risk.outside.changed, [risk.id]);
  assert(risk.inside.inputs[risk.id] >= 0.435 - 1e-12);
  assert(risk.outside.inputs[risk.id] < 0.435);
  assert(Math.abs(risk.distance - 0.065 / 0.75) < 1e-5);
}
function replay(result, run, request) {
  for (const p of [
    result.current,
    ...result.improvements,
    ...result.risks.flatMap((r) => [
      r.inside,
      r.outside,
      ...(r.rebalanced ? [r.rebalanced] : []),
    ]),
  ]) {
    const replay = run({ ...request, inputs: p.inputs, free: [] });
    assert.deepEqual(replay.point.inputs, p.inputs);
    assert.deepEqual(replay.point.scores, p.scores);
    assert.equal(replay.point.pass, p.pass);
    assert.equal(replay.match, p.match);
  }
}
replay(d, solve, request);
// Other met limits stay met when improving one score.
const cheapest = { ...request, objective: cost };
const lower = discoverLive(page, study, cheapest);
assert(lower.improvements[0].score < lower.current.score);
assert(lower.improvements.every((p) => p.match && p.scores[1] >= 0.9));
const fit = discoverLive(page, study, {
  ...request,
  objective: spread,
  limits: { [spread]: 0.15 },
});
assert(fit.improvements[0].score < fit.current.score);
assert(fit.risks.some((r) => r.outside.missed.includes(spread)));
const noLimits = discoverLive(page, study, { ...request, limits: {} });
assert.deepEqual(noLimits.risks[0].outside.failed, [check]);
assert.equal(noLimits.risks[0].outside.pass, false);
assert(noLimits.risks[0].outside.inputs[a] > 0.8);

// Three complementary changes are required. No single endpoint improves
// a minimum if both other inputs stay at the original value.
const joint = liveDesignSource(page, hidden);
const needed = {
  ...initialLiveRequest(page, joint),
  limits: { [hidden]: 0.7 },
};
const recovery = discoverLive(page, joint, needed);
assert(!recovery.current.match);
assert.equal(recovery.risks.length, 0);
assert(recovery.improvements[0].match);
assert.deepEqual(recovery.improvements[0].changed, [a, b, c]);

// The held design crosses a constraint, but adjusting the Auto variable
// can recover at the same adverse setting.
const repair = liveDesignSource(page, spread);
const auto = {
  ...initialLiveRequest(page, repair),
  free: [a],
  objective: spread,
  limits: { [spread]: 0.05 },
};
repair.space.objective = { id: spread, mode: "target", target: 0 };
const moving = discoverLive(page, repair, auto);
assert.equal(moving.current.inputs[a], 0.5);
assert.equal(moving.current.match, true);
const repaired = moving.risks.find((r) => r.id === b);
assert(repaired.rebalanced.match);
assert.equal(repaired.rebalanced.inputs[b], repaired.outside.inputs[b]);
assert.notEqual(repaired.rebalanced.inputs[a], repaired.outside.inputs[a]);
replay(moving, createLiveSolver(page, repair, false), auto);

// Unresolved calculations must not be presented as threshold crossings.
const singular = liveDesignSource(page, division);
singular.space.requirements = [];
const invalid = discoverLive(
  page,
  singular,
  initialLiveRequest(page, singular),
);
assert(invalid.unresolved >= 1);
assert.deepEqual(invalid.risks, []);
assert(invalid.improvements.every((p) => p.pass));
for (const patch of [
  { free: [a, a] },
  { budget: 0 },
  { inputs: {} },
  { stress: 1 },
  { unknown: true },
]) {
  assert.throws(() => discoverLive(page, study, { ...request, ...patch }));
}
// Capacity is shared across all additional evaluations, even line searches.
const tight = {
  ...study,
  stress: { ...study.stress, samples: 46000, corners: false },
};
const limited = discoverLive(page, tight, initialLiveRequest(page, tight));
assert.equal(
  limited.budget - limited.currentEvaluations,
  adaptiveCapacity(tight.space, tight.stress),
);
assert(limited.evaluations <= limited.budget);
assert(limited.untested.length);
session.dispose();
console.log(
  "Live discovery replays exact scores, stress, thresholds, combinations, recovery and bounded coverage.",
);
