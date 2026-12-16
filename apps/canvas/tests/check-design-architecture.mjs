import assert from "node:assert/strict";
import {
  RegionSession,
  project,
  semanticKey,
  curve,
} from "../src/regions/document.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { keepProblemDesign } from "../src/regions/designSpaceEdits.ts";
import { modelBoundary } from "../src/regions/models.ts";
import { archive } from "../src/regions/artifacts.ts";
import { stageWorkspaceFile } from "../src/regions/app/workspaceFiles.ts";
import { evaluateProblemBaseline } from "../src/regions/designSpace.ts";
import { evaluateAdaptiveDesign } from "../src/regions/adaptiveDesign.ts";
import {
  publishModel,
  instantiateModel,
  modelReference,
  inspectModel,
} from "../src/regions/modelCommands.ts";
import {
  architectureOptions,
  architectureRoutes,
  compareArchitecture,
  compareSavedArchitecture,
} from "../src/regions/designArchitecture.ts";

const s = new RegionSession();
const write = (text, id = s.create()) => {
  const result = s.write(id, text);
  assert.ok(result.ok, result.error);
  return id;
};
function drive(prefix, multiplier) {
  const source = {
    rows: [
      { id: "speed", text: "speed = 2 m/s" },
      { id: "load", text: "load = 20 N" },
      { id: "power", text: "power = load * speed * " + multiplier },
      { id: "heat", text: "heat = power - load * speed" },
    ],
    inputs: ["speed", "load"],
    outputs: ["power", "heat"],
  };
  const def = publishModel(s, prefix, source);
  const instance = instantiateModel(s, modelReference(s.document, def), {
    x: 0,
    y: 0,
  });
  return s.insertWorksheetComponent({
    instance,
    prefix,
    revision: inspectModel(s, instance).revision.id,
  });
}
const first = drive("first", 1.5),
  second = drive("second", 1.25);
const { speed, load } = first.inputs;
const { power, heat } = first.outputs;
const duration = write("duration = 3 s");
const energy = write("energy = first_power * duration");
const check = write("first_heat <= 25 W");
const plot = s.addPlot(energy, speed);
const space = {
  variables: [{ id: speed, low: 1, high: 4, steps: 4 }],
  cases: [{ name: "Heavy", inputs: { [load]: 30 } }],
  objective: { id: energy, mode: "min" },
  objectives: [{ id: heat, mode: "min" }],
  requirements: [check],
};
const problem = saveEngineeringProblem(s, { name: "Duty", space });
const multi = saveEngineeringProblem(s, {
  name: "Duty envelope",
  space: {
    ...space,
    cases: [],
    variables: [
      ...space.variables,
      { id: load, low: 10, high: 30, steps: 3, samples: [10, 12, 30] },
      { id: duration, low: 2, high: 3, steps: 2 },
    ],
  },
});
const initial = s.document,
  original = semanticKey(s.state),
  options = architectureOptions(s.state, problem);
const swap = options.swaps.find(
  (x) => x.from === first.id && x.to === second.id,
);
assert.ok(swap);
const { routes } = swap;
assert.deepEqual(routes, [
  { target: power, source: second.outputs.power },
  { target: heat, source: second.outputs.heat },
  { target: second.inputs.speed, source: speed },
  { target: second.inputs.load, source: load },
]);
const { summary: preview } = compareArchitecture(s.state, problem, routes);
assert.equal(preview.before.baseline.pass, false);
assert.equal(preview.after.baseline.pass, true);
assert.deepEqual(preview.before.baseline.scores, [270, 30]);
assert.deepEqual(preview.after.baseline.scores, [225, 15]);
assert.equal(preview.before.grid.passed, 1);
assert.equal(preview.after.grid.passed, 3);
assert.equal(preview.changes.states, "=++.");
assert.equal(preview.changes.gained, 2);
assert.equal(preview.changes.lost, 0);
assert.equal(preview.changes.retained, 1);
assert.equal(preview.changes.neither, 1);
assert.deepEqual(preview.disconnected, []);
const envelope = compareArchitecture(s.state, multi, routes);
const map = envelope.summary.changes;
assert.deepEqual(
  map.axes.map((a) => a.stride),
  [1, 4, 12],
);
assert.equal(map.states.length, 24);
for (let i = 0; i < map.states.length; i++) {
  const pair = envelope.point(i);
  for (const axis of map.axes) {
    const value = axis.values[Math.floor(i / axis.stride) % axis.values.length];
    assert.equal(value, pair.before.inputs[axis.id]);
    assert.equal(value, pair.after.inputs[axis.id]);
  }
}
assert.equal(map.states[21], "+");
assert.equal(envelope.point(21).after.cases[0].checks[0].margin, 10);
assert.equal(s.document, initial);
const proposed = { name: "More efficient", problem, routes };
const reject = (patch, reason) => {
  const before = s.document;
  assert.throws(() => s.saveArchitecture({ ...proposed, ...patch }), reason);
  assert.equal(s.document, before);
};
reject({ problem: "missing" }, /problem/);
reject({ name: " Original " }, /name/);
reject({ routes: [] }, /port/);
reject({ routes: [routes[0], routes[0]] }, /single/);
reject({ routes: [{ target: power, source: duration }] }, /units/);
reject({ routes: [{ target: load, source: second.inputs.load }] }, /variables/);
reject(
  { routes: [{ target: speed, source: second.inputs.speed }] },
  /variables/,
);
reject({ routes: [{ target: energy, source: power }] }, /port/);
reject({ routes: [{ target: power, source: heat }] }, /cycle/);
reject(
  { routes: [routes[0], { target: second.outputs.power, source: power }] },
  /cycle/,
);
const staged = s.prepare((draft) => draft.saveArchitecture(proposed));
assert.equal(s.document, initial);
assert.ok(staged.commands.length);
const previousCurve = curve(s.state, s.state.plots[0]);
const alternative = s.saveArchitecture(proposed);
assert.equal(s.state.active, alternative);
assert.throws(() => s.promoteScenario(alternative), /connections/);
assert.deepEqual(architectureRoutes(s.state, alternative), routes);
assert.equal(semanticKey(s.state, "original"), original);
assert.equal(s.state.plots[0].id, plot);
assert.notDeepEqual(curve(s.state, s.state.plots[0]), previousCurve);
const { summary: reverted } = compareSavedArchitecture(
  s.state,
  problem,
  "original",
);
assert.deepEqual(reverted.after, preview.before);
assert.equal(reverted.changes.states, "=--.");
assert.equal(reverted.changes.lost, 2);
assert.equal(
  architectureOptions(s.state, problem).swaps.some(
    (x) => x.from === second.id && x.to === first.id,
  ),
  false,
);
assert.deepEqual(reverted.before, preview.after);
assert.throws(() => s.promoteScenario(alternative));
s.undo();
assert.equal(semanticKey(s.state), original);
assert.equal(s.state.contexts.length, 1);
s.redo();
assert.equal(s.state.active, alternative);
for (const model of s.state.models) {
  const b = modelBoundary(s.state, model.members);
  assert.deepEqual(
    b.requiredInputs.filter((i) => !model.inputs.includes(i)),
    [],
  );
  assert.deepEqual(
    b.requiredOutputs.filter((i) => !model.outputs.includes(i)),
    [],
  );
}
const picked = keepProblemDesign(s, problem, { [speed]: 3 }, "Faster");
assert.equal(s.state.active, alternative);
s.switchContext(picked);
assert.deepEqual(architectureRoutes(s.state, picked), routes);
assert.deepEqual(evaluateProblemBaseline(s.state, space).scores, [337.5, 22.5]);
const adaptive = evaluateAdaptiveDesign(s.state, space, 20);
assert.ok(
  adaptive.points.every(
    (p) => Math.abs(p.scores[0] - 112.5 * p.inputs[speed]) < 1e-7,
  ),
);
const fixedLoad = write("constantLoad = 25 N");
const { summary: other } = compareArchitecture(s.state, problem, [
  { target: second.inputs.load, source: fixedLoad },
]);
assert.ok(other.disconnected.some((d) => d.id === load));
const big = saveEngineeringProblem(s, {
  name: "Fine",
  space: { ...space, variables: [{ ...space.variables[0], steps: 50001 }] },
});
const { summary: exact } = compareSavedArchitecture(s.state, big, "original");
assert.ok(exact.gridIssue);
assert.equal(exact.before.grid, undefined);
assert.deepEqual(exact.before.baseline.scores, [337.5, 22.5]);
s.switchContext("original");
write("revised = second_load * second_speed * 1.2", second.outputs.power);
assert.equal(
  project(s.state, alternative).texts[power],
  "first_power = revised",
);
const opened = await stageWorkspaceFile(archive(s.native()));
assert.deepEqual(architectureRoutes(opened.state, picked), routes);
assert.equal(
  project(opened.state, "original").solved.values.get("first_power").value,
  60,
);
assert.equal(
  project(opened.state, picked).solved.values.get("first_power").value,
  72,
);
assert.equal(
  project(opened.state, alternative).solved.values.get("first_power").value,
  48,
);
opened.dispose();
const uncertain = write("uncertain = 20 W / (first_speed / (1 m/s) - 3)");
const singular = compareArchitecture(s.state, problem, [
  { target: power, source: uncertain },
]);
assert.equal(singular.summary.changes.states[2], "?");
assert.equal(singular.summary.changes.unresolved, 1);
assert.equal(singular.point(2).after.pass, null);
s.dispose();
console.log(
  "Architecture swaps, linked operating cases, driver discovery, grid and adaptive comparisons, branch, rename, Undo and reopen passed.",
);
