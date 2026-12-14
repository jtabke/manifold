import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { evaluateDesignSpace } from "../src/regions/designSpace.ts";
import { refinement } from "../src/regions/designRefinement.ts";

const s = new RegionSession();
const [x, y, z, f, check, tight] = [
  "x = 4",
  "y = 2",
  "z = 1",
  "f = x + y + z",
  "x <= 4.5",
  "x >= 9",
].map((t) => {
  const id = s.create();
  assert.ok(s.write(id, t).ok);
  return id;
});
const base = {
  variables: [{ id: x, low: 0, high: 8, steps: 9 }],
  cases: [],
  objective: { id: f, mode: "max" },
  requirements: [check],
  selected: 8,
};
const run = (space) => evaluateDesignSpace(s.state, space);
const original = run(base);
const refined = refinement(base, original);
assert.deepEqual(refined, refinement(base, original));
assert.ok(refined.variables[0].samples.includes(4.5));
assert.ok(refined.total < 17);
const withProposal = (space, { variables, selected }) => ({
  ...space,
  variables,
  selected,
});
const result = run(withProposal(base, refined));
assert.equal(result.points[result.ranked[0]].inputs[x], 4.5);
assert.equal(result.points[refined.selected].inputs[x], 8);
const empty = { ...base, requirements: [tight] };
assert.equal(run(empty).ranked.length, 0);
assert.ok(refinement(empty, run(empty)).variables[0].samples.includes(7.5));

const zeroBound = s.create();
s.write(zeroBound, "x >= 0");
const short = {
  ...base,
  variables: [{ id: x, low: -9, high: -1, steps: 9 }],
  requirements: [zeroBound],
};
const mids = refinement(short, run(short)).variables[0].samples;
assert.ok(mids.includes(-1.5));
assert.ok(!mids.includes(-8.5));
let space = {
  ...base,
  variables: [
    ...base.variables,
    { id: y, low: 1, high: 3, steps: 3 },
    { id: z, low: 1, high: 4, steps: 4 },
  ],
  selected: 41,
};
for (const local of [true, false, true]) {
  const before = run(space);
  const proposal = refinement(space, before, local);
  const next = withProposal(space, proposal);
  const after = run(next);
  assert.equal(after.points.length, proposal.total);
  assert.deepEqual(
    after.points[next.selected].inputs,
    before.points[space.selected].inputs,
  );
  const all = new Set(
    after.points.map((p) => JSON.stringify([p.inputs, p.value, p.pass])),
  );
  assert.ok(
    before.points.every((p) =>
      all.has(JSON.stringify([p.inputs, p.value, p.pass])),
    ),
  );
  space = next;
}
for (const samples of [
  null,
  {},
  [0, 1, 3],
  [0, 1, 1, 3],
  [0, 1, 2, 2],
  [0, 1, Infinity, 3],
  [0, 2, 1, 3],
  [0, null, 1, 3],
]) {
  assert.throws(() =>
    run({
      ...base,
      variables: [{ id: x, low: 0, high: 3, steps: 4, samples }],
      selected: 0,
    }),
  );
}
const repeated = Array.from({ length: 99 }, (_, i) => ({
  name: "Case " + i,
  inputs: { [z]: i },
}));
const full = {
  ...base,
  cases: repeated,
  variables: [{ id: x, low: 0, high: 8, steps: 99 }],
};
const last = refinement(full, run(full));
assert.equal(last.total, 100);
const max = withProposal(full, last);
assert.equal(refinement(max, run(max)), null);
assert.equal(refinement(max, run(max), true), null);
s.dispose();
console.log(
  "Adaptive, local and infeasible refinement preserve selections, original coordinates, bounds and budgets.",
);
