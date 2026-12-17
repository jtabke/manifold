import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { branchReplay, branchField } from "../src/regions/branchComparison.ts";
import { initialLiveRequest } from "../src/regions/liveDesignInitial.ts";
import { solveLiveDesign } from "../src/regions/liveDesign.ts";

const session = new RegionSession();
const [a, b, c, load, output] = [
  "a=50 cm",
  "b=40 cm",
  "c=2 cm",
  "load=10 cm",
  "total=a+b+c-load",
].map((text) => {
  const id = session.create();
  assert.ok(session.write(id, text).ok);
  return id;
});
const axis = (id) => ({ id, low: 0.25, high: 1, steps: 5 });
const original = {
  id: "base",
  name: "Heavy",
  space: {
    objective: { id: output, mode: "max" },
    variables: [axis(a), axis(b)],
    cases: [{ name: "Heavy", inputs: { [load]: 0.4 } }],
    requirements: [],
  },
  limits: { [output]: 1.25 },
  stress: {
    samples: 4,
    seed: 4,
    corners: true,
    ranges: [{ input: load, unit: "cm", low: -1, high: 1 }],
  },
};
const branch = structuredClone(original);
branch.id = "branch";
branch.space.cases[0].inputs[load] = 0.15;
branch.space.variables[0].low = 0.1;
branch.space.variables.push({ id: c, low: 0, high: 0.05, steps: 2 });
const page = { ...session.state, problems: [original, branch] };
const parent = {
  problem: original.id,
  live: initialLiveRequest(page, original),
};
const request = {
  ...initialLiveRequest(page, branch),
  free: [b],
  limits: { [output]: 1.3 },
  stress: false,
};
request.inputs[a] = 0.6;
const before = structuredClone({ parent, request, original, branch });
const retry = (override = {}) =>
  branchReplay(page, branch, { ...request, ...override }, parent);
const replay = retry();
assert.equal(replay.original, original);
assert.deepEqual(replay.request, {
  ...parent.live,
  free: [b],
  inputs: { [a]: 0.6, [b]: 0.4 },
});
assert.equal(solveLiveDesign(page, branch, request).match, true);
const result = solveLiveDesign(page, original, replay.request);
assert.equal(result.match, false);
assert.equal(result.point.inputs[b], 1);
assert.ok(Math.abs(result.point.scores[0] - 1.21) < 1e-10);

// A branch-only variable must still be held at its reference value.
// No silently ignoring an Auto input or clamping an out-of-range trial.
assert.match(retry({ free: [c] }).issue, /c is fixed/);
assert.match(
  retry({ inputs: { ...request.inputs, [c]: 0.03 } }).issue,
  /c is fixed/,
);
assert.match(retry({ objective: load }).issue, /reference goal/);
assert.match(
  branchReplay(session.state, branch, request, parent).issue,
  /unavailable/,
);
assert.match(
  branchReplay(page, branch, request, { ...parent, entry: "discovery-deleted" })
    .issue,
  /discovery unavailable/,
);
assert.match(
  branchReplay(page, branch, request, {
    ...parent,
    live: { ...parent.live, budget: 0 },
  }).issue,
  /no longer/,
);
const outside = {
  ...request,
  inputs: { ...request.inputs, [a]: 0.2 },
  free: [],
};
assert.match(retry(outside).issue, /a is outside/);

// Even when the point is out of bounds, test a partial overlay where
// the two axes intersect. Do not change the branch or the parent as a side effect.
const field = {
  size: 5,
  axes: [
    { id: a, low: 0.1, high: 0.8 },
    { id: b, low: 0.35, high: 0.6 },
  ],
};
const overlay = branchField(page, branch, outside, parent, field);
assert.ok(overlay.partial);
assert.deepEqual(overlay.field, {
  size: 5,
  axes: [
    { id: a, low: 0.25, high: 0.8 },
    { id: b, low: 0.35, high: 0.6 },
  ],
});
assert.deepEqual(overlay.request.inputs, { [a]: 0.25, [b]: 0.35 });
assert.equal(overlay.request.limits[output], 1.25);
assert.equal(overlay.request.stress, true);
assert.equal(
  branchField(page, branch, outside, parent, overlay.field).partial,
  false,
);
assert.match(
  branchField(page, branch, outside, parent, {
    ...field,
    axes: [{ id: a, low: 0.1, high: 0.2 }, field.axes[1]],
  }).issue,
  /overlap/,
);
assert.match(
  branchField(page, branch, outside, parent, {
    ...field,
    axes: [field.axes[0], { id: c, low: 0, high: 0.05 }],
  }).issue,
  /shared/,
);
assert.deepEqual({ parent, request, original, branch }, before);
