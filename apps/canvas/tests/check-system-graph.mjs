import {
  keepProblemPoint,
  keepProblemDesign,
} from "../src/regions/designSpaceEdits.ts";
import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { bindLiveWorkspace } from "../src/headless.ts";
import { placePowerSystem } from "./architecture-fixture.mjs";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import {
  architectureOptions,
  compareArchitecture,
  compareSavedArchitecture,
} from "../src/regions/designArchitecture.ts";
import { systemGraph } from "../src/regions/systemGraph.ts";
import {
  searchArchitectures,
  architectureSearchOptions,
} from "../src/regions/architectureSearch.ts";
import { archive } from "../src/regions/artifacts.ts";
import { stageWorkspaceFile } from "../src/regions/app/workspaceFiles.ts";
import { studyReferences } from "../src/regions/investigations.ts";
import { evaluateProblemBaseline } from "../src/regions/designSpace.ts";
const s = new RegionSession(),
  w = bindLiveWorkspace(s);
const { original, backup, battery, controller } = placePowerSystem(w);
const power = original.outputs.power,
  spare = backup.outputs.power;
const { speed } = original.inputs,
  load = backup.inputs.force;
const space = {
  objective: { id: power, mode: "max" },
  objectives: [{ id: battery.outputs.output, mode: "min" }],
  variables: [{ id: speed, low: 1, high: 4, steps: 3 }],
  cases: [],
  requirements: [],
};
const problem = saveEngineeringProblem(s, {
  name: "Power",
  space,
  stress: {
    samples: 4,
    corners: true,
    seed: 9,
    ranges: [{ input: speed, low: -0.05, high: 0.05 }],
  },
});
const other = saveEngineeringProblem(s, { name: "Different study", space });
const graph = () => systemGraph(s.state, problem);
const set = (spec) => s.editEngineeringProblem({ system: { problem, spec } });
const empty = { portTypes: [], relations: [], variables: [] };
const requires = { model: backup.id, other: controller.id, kind: "requires" };
const allow = { model: original.id, other: backup.id, kind: "alternative" };
const variable = { model: backup.id, input: load, low: 5, high: 7 };
const spec = {
  portTypes: [
    { port: power, type: "Power" },
    { port: spare, type: "Power" },
    { port: controller.outputs.output, type: "Draw" },
  ],
  relations: [requires, allow],
  variables: [variable],
};
const initial = s.document;
for (const bad of [
  { ...spec, extra: true },
  { ...spec, variables: [{ ...variable, low: 7 }] },
  { ...spec, variables: [{ ...variable, model: original.id }] },
  { ...spec, variables: [{ ...variable, input: speed, model: original.id }] },
  { ...spec, relations: [allow, allow] },
  { ...spec, relations: [{ ...allow, kind: "unknown" }] },
  { ...spec, portTypes: [{ port: power, type: " " }] },
  { ...spec, portTypes: [{ port: power, type: "Type" }, ...spec.portTypes] },
]) {
  assert.throws(() => set(bad));
  assert.equal(s.document, initial);
}
set(spec);
assert.deepEqual(graph().spec, spec);
assert.deepEqual(systemGraph(s.state, other).spec, empty);
assert.deepEqual(
  graph()
    .models.filter((m) => m.active)
    .map((m) => m.id),
  [original.id, battery.id],
);
assert.ok(
  graph().edges.some(
    (e) => e.from === original.id && e.to === battery.id && e.active,
  ),
);
assert.ok(
  graph().edges.some(
    (e) => e.from === original.id && e.to === controller.id && !e.active,
  ),
);
const search = (extra = {}) =>
  searchArchitectures(s.state, problem, {
    budget: 24,
    maxArchitectures: 12,
    ...extra,
  });
const { moves } = architectureSearchOptions(s.state, problem);
const swap = moves.find((m) => m.routes.some((r) => r.source === spare));
const insert = moves.find((m) =>
  m.routes.some((r) => r.source === controller.outputs.output),
);
assert.ok(swap && insert);
assert.ok(!swap.routes.some((r) => r.target === load));
const routes = [...swap.routes, ...insert.routes];
assert.throws(
  () => compareArchitecture(s.state, problem, swap.routes),
  /requires/,
);
assert.throws(
  () => s.saveArchitecture({ problem, name: "Missing", routes: swap.routes }),
  /requires/,
);
assert.equal(
  compareArchitecture(s.state, problem, routes).summary.after.baseline.pass,
  true,
);
const result = search({ stress: true });
assert.ok(
  result.runs.some((r) => r.error?.includes("requires") && !r.evaluated),
);
const both = result.runs.find((r) => r.routes.length === routes.length);
assert.deepEqual(both.variables, [speed, load]);
assert.deepEqual(result.runs[0].variables, [speed]);
assert.ok(both.best.inputs[load] >= 5 && both.best.inputs[load] <= 7);
assert.ok(both.best.stress);
assert.ok(!result.runs[0].replayed);
assert.throws(
  () =>
    s.saveArchitecture({
      problem,
      name: "Incomplete",
      routes,
      inputs: { [speed]: 2 },
    }),
  /one physical/,
);
assert.throws(
  () =>
    s.saveArchitecture({
      problem,
      name: "Outside",
      routes,
      inputs: { [speed]: 2, [load]: 8 },
    }),
  /bounds/,
);
const id = s.saveArchitecture({
  problem,
  name: "With controller",
  routes,
  inputs: both.best.inputs,
  stress: true,
});
assert.equal(graph().models.find((m) => m.id === original.id).active, false);
assert.deepEqual(graph().issues, []);
assert.deepEqual(
  evaluateProblemBaseline(s.state, space).scores,
  both.best.stress.baselineScores,
);
const opened = await stageWorkspaceFile(archive(s.native()));
assert.deepEqual(systemGraph(opened.state, problem), graph());
opened.dispose();
s.switchContext("original");
set({ ...spec, relations: [{ ...requires, kind: "excludes" }] });
assert.throws(
  () => compareSavedArchitecture(s.state, problem, id),
  /cannot be active/,
);
assert.throws(
  () => compareArchitecture(s.state, problem, routes),
  /cannot be active/,
);
set({ ...spec, relations: [{ ...requires, model: original.id }] });
assert.match(graph().issues[0], /requires/);
assert.throws(() => keepProblemPoint(s, problem, 2, "Conflict"), /requires/);
assert.throws(
  () => keepProblemDesign(s, problem, { [speed]: 3 }, "Conflict"),
  /requires/,
);
assert.ok(search().runs.some((r) => r.evaluated > 0));
set({ ...spec, relations: [{ ...allow, other: battery.id }] });
assert.throws(
  () => compareSavedArchitecture(s.state, problem, id),
  /allowed alternative/,
);
assert.ok(
  !architectureOptions(s.state, problem)
    .ports.find((p) => p.id === power)
    .choices.some((c) => c.id === spare),
);
const mismatch = {
  ...spec,
  relations: [],
  portTypes: [
    { port: power, type: "Mechanical" },
    { port: spare, type: "Electrical" },
  ],
};
set(mismatch);
assert.throws(() => compareSavedArchitecture(s.state, problem, id), /expects/);
assert.throws(
  () => compareArchitecture(s.state, problem, swap.routes),
  /compatible/,
);
set(spec);
const settings = s.state.problems.find((p) => p.id === problem);
assert.ok(studyReferences(settings).includes(load));
saveEngineeringProblem(s, { id: problem, name: "Updated", space });
assert.deepEqual(graph().spec, spec);
set(empty);
assert.deepEqual(graph().spec, empty);
s.undo();
assert.deepEqual(graph().spec, spec);
assert.ok(s.write(load, "spare_load = 3 s").ok);
assert.match(graph().issues.join(" "), /dimensions/);
const repaired = await stageWorkspaceFile(archive(s.native()));
assert.match(
  systemGraph(repaired.state, problem).issues.join(" "),
  /dimensions/,
);
repaired.dispose();
s.dispose();
console.log(
  "System activity, typed routing, exclusions, required components, substitution limits, conditional ranges, stress, exact retention and reopen passed.",
);
