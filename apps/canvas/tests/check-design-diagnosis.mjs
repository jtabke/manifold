import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { evaluateDesignSpace } from "../src/regions/designSpace.ts";
import { diagnoseDesign } from "../src/regions/designDiagnosis.ts";

const session = new RegionSession();
const [
  x,
  y,
  bias,
  output,
  strict,
  ceiling,
  floor,
  tautology,
  bad,
  undefinedCheck,
  missing,
  cap,
] = [
  "x = 2",
  "y = 10",
  "bias = 0",
  "output = 100 * x + y + bias",
  "x < 2",
  "output <= 150",
  "output >= 100",
  "output >= 0",
  "output < -1",
  "output < missing",
  "inv = 1 / (x - 1)",
  "x <= 1",
].map((text) => {
  const id = session.create();
  assert.ok(session.write(id, text).ok);
  return id;
});
const original = session.state;
const base = {
  variables: [{ id: x, low: 0, high: 3, steps: 4 }],
  objective: { id: output, mode: "max" },
  requirements: [strict],
  cases: [],
};
function diagnose(patch, index) {
  const space = { ...base, ...patch };
  const result = evaluateDesignSpace(session.state, space);
  return diagnoseDesign(space, result, index);
}
assert.throws(() => diagnose({}, 4));
assert.throws(() => diagnose({}, -1));
assert.throws(() => diagnose({}, 1.5));
const tied = diagnose({}, 2);
assert.equal(tied.blockers[0].shortfall, 0);
assert.equal(tied.blockers[0].strict, true);
assert.equal(tied.nearestPassing.index, 1);
assert.equal(tied.nearestPassing.distance, 1 / 3);
assert.deepEqual(tied.nearestPassing.changes, [
  { id: x, from: 2, to: 1, delta: -1 },
]);
assert.equal(tied.nearMiss, null);
assert.equal(tied.conflict, null);
assert.equal(diagnose({}, 1).nearestPassing.index, 0);
assert.equal(diagnose({ requirements: [cap] }, 2).blockers[0].strict, false);
assert.equal(diagnose({ requirements: [cap] }, 2).blockers[0].shortfall, 1);

// Normalize by physical range, including nonuniform grids. A move of 100
// on y is closer than a move of 1 on x in this grid.
const scaled = diagnose(
  {
    variables: [
      { id: x, low: 0, high: 1, steps: 2 },
      { id: y, low: 0, high: 1000, steps: 3, samples: [0, 100, 1000] },
    ],
    requirements: [floor],
  },
  0,
);
assert.equal(scaled.nearestPassing.index, 2);
assert.equal(scaled.nearestPassing.distance, 0.1);
assert.deepEqual(scaled.nearestPassing.changes, [
  { id: y, from: 0, to: 100, delta: 100 },
]);

// Each case admits a point in isolation. Combined, nominal needs x=1
// and the shifted case needs x=0. Discard redundant rows.
const stress = {
  requirements: [floor, ceiling, tautology],
  cases: [{ name: "High", inputs: { [bias]: 100 } }],
};
const d = diagnose(stress, 3);
assert.equal(d.nearestPassing, null);
assert.ok(d.nearMiss);
assert.ok(d.nearMiss.blockers.length);
assert.equal(d.conflict.rows.length, 2);
assert.equal(d.conflict.separation.id, x);
for (const [i, row] of d.conflict.rows.entries()) {
  const range = d.conflict.separation.ranges[i];
  if (row.id === floor) {
    assert.equal(row.caseIndex, 0);
    assert.deepEqual(range, { low: 1, high: 3 });
  } else {
    assert.equal(row.id, ceiling);
    assert.equal(row.caseIndex, 1);
    assert.deepEqual(range, { low: 0, high: 0 });
  }
}
assert.equal(diagnose(stress, 0).conflict, d.conflict);
assert.ok(Object.isFrozen(d.conflict.rows));
assert.deepEqual(diagnose({ requirements: [bad] }, 3).conflict.rows, [
  { caseIndex: 0, id: bad, failed: 4 },
]);
// A broad flag need not obscure the specific pair of checks behind it.
// Both bounds can be met between samples, so the claim stays on the grid.
const discrete = diagnose(
  {
    variables: [{ id: x, low: 0, high: 3, steps: 2 }],
    requirements: [bad, floor, ceiling],
  },
  0,
);
assert.deepEqual(
  new Set(discrete.conflict.rows.map((r) => r.id)),
  new Set([floor, ceiling]),
);
assert.equal(discrete.conflict.separation.id, x);
assert.equal(
  discrete.conflict.rows.every((r) => r.failed === 1),
  true,
);
const selected = diagnose({ requirements: [bad] }, 0);
assert.equal(selected.nearMiss.index, 0);
assert.equal(selected.nearMiss.distance, 0);
assert.equal(selected.nearMiss.blockers[0].shortfall, 11);

// A missing reading can block a verdict but cannot explain a conflict.
const unavailable = diagnose({ requirements: [undefinedCheck] }, 0);
assert.equal(unavailable.conflict, null);
assert.equal(unavailable.nearMiss, null);
assert.deepEqual(unavailable.unresolved[0].checks, [undefinedCheck]);
const partial = diagnose({ requirements: [bad, undefinedCheck] }, 0);
assert.equal(partial.conflict.rows[0].id, bad);
assert.equal(partial.nearMiss, null);
assert.equal(partial.blockers.length, 1);
assert.deepEqual(partial.unresolved[0].checks, [undefinedCheck]);
const absentObjective = diagnose(
  { objective: { id: missing, mode: "min" }, requirements: [] },
  1,
);
assert.match(absentObjective.unresolved[0].error, /inv/);
assert.equal(absentObjective.nearestPassing.index, 0);
assert.equal(session.state, original);
session.dispose();
console.log(
  "Sampled conflicts, missing checks, strict margins and nearest design changes passed.",
);
