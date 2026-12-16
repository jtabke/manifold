import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { bindLiveWorkspace } from "../src/headless.ts";
import { placePowerSystem } from "./architecture-fixture.mjs";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import {
  combinationOptions,
  findCombinations,
} from "../src/regions/designCombinations.ts";
import { designPointEvaluator } from "../src/regions/designSpace.ts";

const s = new RegionSession();
const [left, right, extra, difference, total, limit, reciprocal] = [
  "left = 5 mm",
  "right = 5 mm",
  "spare = 5 mm",
  "difference = left - right",
  "total = left + right + spare",
  "total <= 19 mm",
  "inverse = 1 / left",
].map((text, i) => {
  const id = s.create({ x: 40, y: 60 * i });
  assert.ok(s.write(id, text).ok, text);
  return id;
});
const variables = [left, right, extra].map((id) => ({
  id,
  low: 0,
  high: 0.01,
  steps: 3,
}));
function study(
  name,
  objective,
  threshold,
  axes = variables,
  requirements = [limit],
) {
  return saveEngineeringProblem(s, {
    name,
    space: { variables: axes, objective, requirements, cases: [] },
    limits: { [objective.id]: threshold },
  });
}
const coupled = study(
  "Opposite endpoints",
  { id: difference, mode: "target", target: 0.01 },
  0,
);
const plan = { budget: 200 };
const inspect = (problem, opts = {}) =>
  findCombinations(s.state, problem, { ...plan, ...opts });
const original = s.document;
const options = combinationOptions(s.state, coupled);
assert.equal(options.variables[0].value, 0.005);
assert.equal(options.variables[0].scale, 0.001);
assert.throws(() => inspect(coupled, { stress: true }));
const one = inspect(coupled, { inputs: [left] });
assert.equal(one.matched, 0);
assert.match(one.closest.issues.join(" "), /difference error/);
const result = inspect(coupled);
assert.deepEqual(inspect(coupled), result);
assert.ok(result.tested <= plan.budget && result.matched > 0);
const best = result.alternatives[0];
assert.deepEqual(best.point.inputs, {
  [left]: 0.01,
  [right]: 0,
  [extra]: 0.005,
});
assert.equal(best.distance, 1);
assert.equal(best.changes.length, 2);
assert.ok(
  best.changes.every((c) =>
    c.without?.some((m) => m.includes("difference error")),
  ),
);
assert.equal(s.document, original);
assert.ok(inspect(coupled, { budget: 1 }).tested <= 1);
const locked = inspect(coupled, { inputs: [right, left] });
assert.deepEqual(locked.alternatives[0].point.inputs, best.point.inputs);
s.saveArchitecture({
  name: "Opposite",
  problem: coupled,
  inputs: best.point.inputs,
  routes: [],
});
const kept = inspect(coupled);
assert.equal(kept.tested, 0);
assert.deepEqual(kept.baselineIssues, []);
assert.deepEqual(kept.baseline.cases, best.point.cases);
s.undo();
assert.deepEqual(inspect(coupled), result);

// Several inputs independently suffice. Redundant supersets must not hang
// the drop tests. Replaying each available reset must give the stated verdict.
const several = study("Any one", { id: total, mode: "max" }, 0.017);
const report = inspect(several, { budget: 512 });
const solve = designPointEvaluator(
  s.state,
  s.state.problems.find((p) => p.id === several).space,
);
const choices = report.alternatives;
assert.equal(choices.filter((c) => c.changes.length === 1).length, 3);
assert.equal(
  new Set(choices.map((c) => c.changes.map((d) => d.input).join())).size,
  choices.length,
);
for (const [i, c] of choices.entries()) {
  assert.ok(c.point.pass && c.point.score >= 0.017);
  if (i) {
    const prev = choices[i - 1];
    assert.ok(
      prev.changes.length < c.changes.length ||
        (prev.changes.length === c.changes.length &&
          prev.distance <= c.distance),
    );
  }
  for (const change of c.changes) {
    if (!change.without) continue;
    const replay = solve(
      { ...c.point.inputs, [change.input]: change.before },
      0,
    );
    assert.equal(!change.without.length, replay.pass && replay.score >= 0.017);
  }
}
const narrowed = study("Outside", { id: total, mode: "min" }, 0.019, [
  { ...variables[0], low: 0.006 },
  ...variables.slice(1),
]);
assert.throws(
  () => inspect(narrowed, { inputs: [right, extra] }),
  /Unlock left/,
);
const required = inspect(narrowed).alternatives[0];
assert.equal(required.changes.length, 1);
assert.match(required.changes[0].without[0], /bounds/);
const broken = study(
  "Singularity",
  { id: reciprocal, mode: "min" },
  0,
  [variables[0]],
  [],
);
const miss = inspect(broken);
assert.ok(miss.unresolved > 0);
assert.equal(miss.matched, 0);
assert.notEqual(miss.closest.point.score, null);
s.dispose();

// A conditional variable is unlocked only for a component driving the study.
const active = new RegionSession(),
  w = bindLiveWorkspace(active);
const { original: load, backup, battery } = placePowerSystem(w);
const studyID = saveEngineeringProblem(active, {
  name: "Conditional",
  space: {
    variables: [{ id: load.inputs.speed, low: 1, high: 3, steps: 3 }],
    cases: [],
    requirements: [],
    objective: { id: battery.outputs.output, mode: "max" },
  },
  limits: { [battery.outputs.output]: 240 },
});
w.setSystemGraph(
  studyID,
  {
    relations: [],
    portTypes: [],
    variables: [load, backup].map((m) => ({
      model: m.id,
      input: m.inputs.force,
      low: 2,
      high: 9,
    })),
  },
  w.read().id,
);
const pick = findCombinations(active.state, studyID, plan).alternatives[0];
assert.deepEqual(
  new Set(Object.keys(pick.point.inputs)),
  new Set([load.inputs.speed, load.inputs.force]),
);
assert.ok(pick.point.score >= 240);
active.saveArchitecture({
  name: "New load",
  problem: studyID,
  inputs: pick.point.inputs,
  routes: [],
});
assert.deepEqual(
  findCombinations(active.state, studyID, plan).baseline.scores,
  pick.point.scores,
);
w.dispose();
active.dispose();
console.log(
  "Mixed endpoints, target error, reset evidence, locked ranges, unresolved points and conditional variables passed.",
);
