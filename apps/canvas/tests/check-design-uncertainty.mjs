import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  designSpaceDimensions,
  evaluateDesignSpace,
} from "../src/regions/designSpace.ts";
import { evaluateDesignUncertainty } from "../src/regions/designUncertainty.ts";

const session = new RegionSession();
function add(text) {
  const id = session.create();
  assert.ok(session.write(id, text).ok);
  return id;
}

const [x, y, z, response, root, limit, positive, missing] = [
  "x = 1",
  "y = 2",
  "z = 2",
  "response = x + y",
  "root = sqrt(y)",
  "response <= 9",
  "root >= 0",
  "x <= unavailable",
].map(add);
const thresholds = Array.from({ length: 15 }, (_, i) => add("y < " + (i + 1)));
const half = add("z <= 8");
const band = add("band = floor(y)");
const range = { id: y, low: 0, high: 16 };
const config = { ranges: [range], samples: 16, seed: 0 };
const space = {
  variables: [{ id: x, low: 1, high: 9, steps: 2 }],
  objective: { id: response, mode: "max" },
  objectives: [{ id: y, mode: "target", target: 1000 }],
  requirements: [limit],
  cases: [{ name: "Extreme", inputs: { [y]: 100 } }],
  uncertainty: config,
};
const page = session.state;
const grid = evaluateDesignSpace(page, space);
const sample = (patch = {}, index = 0) =>
  evaluateDesignUncertainty(page, { ...space, ...patch }, grid.points[index]);

// The deterministic stress case disqualifies both designs. The separate
// experiment uses nominal inputs and includes all resolved objective readings.
assert.deepEqual(grid.ranked, []);
assert.equal(sample({ uncertainty: undefined }), null);
const first = sample();
assert.deepEqual(first, sample());
assert.equal(first.index, 0);
assert.equal(first.passed, 8);
assert.equal(first.failed, 8);
assert.equal(first.unresolved, 0);
assert.deepEqual(first.requirements, [{ id: limit, failed: 8, unresolved: 0 }]);
assert.throws(() => {
  first.objectives[0].p50 = 0;
});
const second = sample({}, 1);
assert.equal(second.index, 1);
assert.equal(second.passed, 0);
assert.equal(second.failed, 16);
assert.deepEqual(second.objectives[1], first.objectives[1]);
assert.equal(first.objectives[1].resolved, 16);
for (const [key, low] of [
  ["p05", 0.75],
  ["p50", 7.5],
  ["p95", 14.25],
]) {
  const reading = first.objectives[1][key];
  assert.ok(reading >= low && reading < low + 1);
  assert.ok(Math.abs(first.objectives[0][key] - reading - 1) < 1e-12);
  assert.ok(Math.abs(second.objectives[0][key] - reading - 9) < 1e-12);
}
assert.notEqual(
  first.objectives[0].p50,
  sample({ uncertainty: { ...config, seed: 4294967295 } }).objectives[0].p50,
);
assert.deepEqual(
  sample({ requirements: thresholds }).requirements.map((c) => c.failed),
  thresholds.map((_, i) => 15 - i),
);
// floor(y) visits each integer 0–15 once, regardless of the seed.
assert.deepEqual(
  sample({ objectives: [{ id: band, mode: "min" }] }).objectives[1],
  { id: band, resolved: 16, p05: 0.75, p50: 7.5, p95: 14.25 },
);

// Independent permutations. Each input qualifies exactly half the time.
// Identical and reversed orderings would give 8 and 0 joint passes.
const joint = sample({
  uncertainty: { ...config, ranges: [range, { ...range, id: z }] },
  requirements: [limit, half],
});
assert.deepEqual(
  joint.requirements.map((c) => c.failed),
  [8, 8],
);
assert.ok(joint.passed > 0 && joint.passed < 8);

// An unavailable response stays missing even when other readings resolve.
for (const [high, unresolved] of [
  [8, 8],
  [0, 16],
]) {
  const report = sample({
    uncertainty: { ...config, ranges: [{ id: y, low: -8, high }] },
    objectives: [{ id: root, mode: "min" }],
    requirements: [positive],
  });
  assert.equal(report.passed, 16 - unresolved);
  assert.equal(report.failed, 0);
  assert.equal(report.unresolved, unresolved);
  assert.equal(report.requirements[0].unresolved, unresolved);
  assert.equal(report.objectives[0].resolved, 16);
  assert.equal(report.objectives[1].resolved, 16 - unresolved);
  assert.equal(report.objectives[1].p50 === null, unresolved === 16);
}
assert.equal(sample({ requirements: [missing] }).unresolved, 16);
assert.equal(sample({ requirements: [] }).passed, 16);

for (const patch of [
  { samples: 1 },
  { samples: 10001 },
  { samples: 1.2 },
  { seed: -1 },
  { seed: 2 ** 32 },
  { seed: NaN },
  { ranges: [] },
  { ranges: [range, range] },
  { ranges: [{ ...range, id: x }] },
  { ranges: [{ ...range, id: response }] },
  { ranges: [{ ...range, high: 0 }] },
  { ranges: [{ ...range, high: Infinity }] },
  { ranges: [{ ...range, extra: true }] },
])
  assert.throws(() => sample({ uncertainty: { ...config, ...patch } }));
assert.throws(() =>
  sample({
    requirements: thresholds,
    uncertainty: { ...config, samples: 10000 },
  }),
);
assert.throws(() => sample({ cases: [], constants: [y] }));
assert.equal(session.state, page);
const extra = {
  ...space,
  uncertainty: { ...config, ranges: [{ ...range, id: z }] },
};
const dimensions = designSpaceDimensions(page, extra);
assert.ok(Object.hasOwn(dimensions, z));
assert.ok(session.write(z, "z = 2 m").ok);
assert.throws(
  () =>
    evaluateDesignUncertainty(
      session.state,
      { ...extra, dimensions },
      grid.points[0],
    ),
  /dimensions/,
);
session.dispose();
console.log(
  "Selected design uncertainty, stratification, quantiles, unresolved draws and unit guards passed.",
);
