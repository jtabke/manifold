import assert from "node:assert/strict";
import { placeDrivePair } from "./architecture-fixture.mjs";
import { RegionSession } from "../src/regions/document.ts";
import { bindLiveWorkspace } from "../src/headless.ts";
import {
  architectureSearchOptions,
  searchArchitectures,
} from "../src/regions/architectureSearch.ts";
import {
  architectureRoutes,
  trialPage,
} from "../src/regions/designArchitecture.ts";
import {
  designPointEvaluator,
  evaluateProblemBaseline,
} from "../src/regions/designSpace.ts";
import { stageWorkspaceFile } from "../src/regions/app/workspaceFiles.ts";
import { archive } from "../src/regions/artifacts.ts";

const s = new RegionSession(),
  w = bindLiveWorkspace(s);
const { original, backup } = placeDrivePair(w);
const { power } = original.outputs;
const { speed, force } = original.inputs;
function attach(prefix, expression) {
  const instance = w.transaction(w.read().id, (e) =>
    e.createReusableModel(
      prefix,
      {
        rows: [
          { id: "load", text: "load = 10 W" },
          { id: "output", mathVersion: 3, text: "result = " + expression },
        ],
        inputs: ["load"],
        outputs: ["output"],
      },
      { x: 100, y: 700 },
    ),
  );
  const revision = w
    .worksheetComponents()
    .items.find((m) => m.instance === instance).revision;
  return w.transaction(w.read().id, (e) =>
    e.insertWorksheetComponent({
      instance,
      revision,
      prefix,
      bindings: { load: power },
    }),
  );
}
const battery = attach("battery", "load * (10 s)");
const controller = attach("controller", "load * 0.9");
const energy = battery.outputs.output;
const check = w.transaction(w.read().id, (e) =>
  e.createEquation("main_power >= 8 W"),
);
const space = {
  objective: { id: power, mode: "max" },
  objectives: [
    { id: energy, mode: "min" },
    { id: speed, mode: "min" },
  ],
  variables: [{ id: speed, low: 1, high: 5, steps: 4 }],
  cases: [{ name: "Reduced", inputs: { [force]: 3 } }],
  requirements: [check],
};
const problem = w.transaction(w.read().id, (e) =>
  e.saveEngineeringProblem({ name: "Duty", space, limits: { [energy]: 370 } }),
);
const before = s.document;
const { moves } = architectureSearchOptions(s.state, problem);
const swap = moves.find((m) =>
  m.routes.some((r) => r.target === power && r.source === backup.outputs.power),
);
const insertion = moves.find((m) =>
  m.routes.some(
    (r) =>
      r.target === battery.inputs.load &&
      r.source === controller.outputs.output,
  ),
);
assert.ok(swap && insertion);
const search = { budget: 48, maxArchitectures: 12 };
const run = (patch = {}) =>
  searchArchitectures(s.state, problem, { ...search, ...patch });
const searchResult = run();
const { runs, frontier } = searchResult;
assert.equal(searchResult.truncated, false);
assert.equal(runs.length, 4);
assert.ok(runs.some((r) => r.replayed > 0));
assert.ok(
  runs.every(
    (r) =>
      !r.error &&
      r.evaluated - r.replayed === search.budget &&
      r.evaluated >= r.passed &&
      r.passed >= r.eligible,
  ),
);
assert.ok(frontier.length > 1);
assert.equal(
  runs.reduce((n, r) => n + r.frontierCount, 0),
  frontier.length,
);
assert.equal(s.document, before);
const evaluators = runs.map((r) =>
  designPointEvaluator(
    r.routes.length ? trialPage(s.state, problem, r.routes) : s.state,
    space,
  ),
);
for (const { run, point } of frontier) {
  assert.ok(point.pass && point.scores[1] <= 370);
  assert.deepEqual(evaluators[run](point.inputs, point.index), point);
  // At identical inputs the controller strictly improves energy. A locally
  // refined point on the unmodified system must not escape this comparison.
  assert.ok(
    runs[run].routes.some((r) => r.source === controller.outputs.output),
  );
  for (const evaluate of evaluators) {
    const other = evaluate(point.inputs, 0);
    if (!other.pass || other.scores[1] > 370) continue;
    const [a, b, c] = point.scores,
      [x, y, z] = other.scores;
    assert.ok(!(x >= a && y <= b && z <= c && (x > a || y < b || z < c)));
  }
}
const bounded = run({ maxArchitectures: 2 });
assert.ok(bounded.truncated);
assert.equal(bounded.runs.length, 2);
assert.equal(run({ moves: [] }).runs.length, 1);
assert.deepEqual(
  run({
    moves: [
      swap,
      insertion,
      swap,
      { name: "Both", routes: [...swap.routes, ...insertion.routes] },
    ],
  }).runs.length,
  4,
);
const conflicting = {
  name: "Other load",
  routes: [{ target: battery.inputs.load, source: backup.outputs.power }],
};
assert.equal(run({ moves: [insertion, conflicting] }).runs.length, 3);
const cycle = {
  name: "Loop",
  routes: [{ target: power, source: controller.outputs.output }],
};
assert.match(run({ moves: [cycle] }).runs[1].error, /cycle/);
for (const invalid of [
  { stress: true },
  { budget: 0 },
  { maxArchitectures: 1.5 },
  { moves: [{ ...swap, other: true }] },
  { foo: 42 },
  { moves: [{ name: "invalid", routes: [{ target: power, source: energy }] }] },
])
  assert.throws(() => run(invalid));
const pick = frontier.find(({ run }) => runs[run].routes.length > 1);
assert.ok(pick);
const request = {
  problem,
  name: "Combined",
  routes: runs[pick.run].routes,
  inputs: pick.point.inputs,
};
assert.throws(
  () => s.saveArchitecture({ ...request, inputs: { [speed]: 5 } }),
  /limits/,
);
assert.throws(
  () => s.saveArchitecture({ ...request, inputs: { [speed]: 1 } }),
  /requirements/,
);
assert.equal(s.document, before);
const id = s.saveArchitecture(request);
assert.deepEqual(
  evaluateProblemBaseline(s.state, space).scores,
  pick.point.scores,
);
assert.deepEqual(architectureRoutes(s.state, id), request.routes);
const reopened = await stageWorkspaceFile(archive(s.native()));
assert.deepEqual(
  evaluateProblemBaseline(reopened.state, space).scores,
  pick.point.scores,
);
reopened.dispose();
s.switchContext("original");
const after = run();
assert.equal(after.runs.length, 4);
assert.deepEqual(after.frontier, frontier);
assert.ok(
  architectureSearchOptions(s.state, problem).moves.some(
    (m) => m.routes.length === request.routes.length,
  ),
);
s.dispose();
console.log(
  "Automatic substitutions, insertions, grouped and conflicting routes, coverage, paired frontier checks and exact keep/reload passed.",
);
