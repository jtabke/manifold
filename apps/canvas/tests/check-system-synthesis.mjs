import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { bindLiveWorkspace } from "../src/headless.ts";
import { placePowerSystem } from "./architecture-fixture.mjs";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { searchArchitectures } from "../src/regions/architectureSearch.ts";
import {
  synthesizeSystems,
  synthesisOptions,
  defaultSynthesisPlan,
} from "../src/regions/systemSynthesis.ts";

const session = new RegionSession(),
  w = bindLiveWorkspace(session);
const { original, backup, battery } = placePowerSystem(w);
function stage(prefix, formula) {
  const instance = w.transaction(w.read().id, (e) =>
    e.createReusableModel(
      prefix,
      {
        rows: [
          { id: "in", text: "load = 100 W" },
          { id: "out", text: "draw = " + formula, mathVersion: 3 },
        ],
        inputs: ["in"],
        outputs: ["out"],
      },
      { x: 1400, y: 200 },
    ),
  );
  const revision = w
    .worksheetComponents()
    .items.find((m) => m.instance === instance).revision;
  return w.transaction(w.read().id, (e) =>
    e.insertWorksheetComponent({ instance, revision, prefix }),
  );
}
const regulator = stage("regulator", "load + 1 W"),
  line = stage("line", "load / 0.8");
const meter = stage("meter", "load + 2 W");
const problem = saveEngineeringProblem(session, {
  name: "Power system",
  space: {
    objective: { id: battery.outputs.output, mode: "min" },
    objectives: [{ id: meter.outputs.out, mode: "min" }],
    variables: [{ id: original.inputs.speed, low: 2, high: 4, steps: 3 }],
    cases: [],
    requirements: [],
  },
});
const source = original.outputs.power,
  target = battery.inputs.load;
const supply = [source, target, regulator.inputs.in, line.outputs.out];
const portTypes = [
  ...supply.map((port) => ({ port, type: "Supply" })),
  ...[regulator.outputs.out, line.inputs.in].map((port) => ({
    port,
    type: "Bus",
  })),
  { port: backup.outputs.power, type: "Other" },
];
const set = (relations = [], types = portTypes) =>
  w.setSystemGraph(
    problem,
    { portTypes: types, relations, variables: [] },
    w.read().id,
  );
set();
const defaults = defaultSynthesisPlan(synthesisOptions(session.state, problem));
assert.deepEqual(defaults.targets, [target]);
assert.equal(defaults.typedOnly, true);
const baseline = session.document;
const generate = (settings = {}) =>
  synthesizeSystems(session.state, problem, { budget: 256, ...settings });
const early = generate({ budget: 1 });
assert.equal(early.truncated, true);
assert.equal(early.examined, 1);
assert.deepEqual(early.candidates, []);
const report = generate();
assert.deepEqual(generate({ budget: report.examined }), report);
assert.equal(report.truncated, false);
assert.equal(report.candidates.length, 1);
const [candidate] = report.candidates;
assert.deepEqual(candidate.paths, [
  { source, target, via: [regulator.id, line.id] },
]);
assert.deepEqual(candidate.routes, [
  { source, target: regulator.inputs.in },
  { source: regulator.outputs.out, target: line.inputs.in },
  { source: line.outputs.out, target },
]);
assert.equal(candidate.untyped, 0);
assert.deepEqual(candidate.swaps, []);
const search = searchArchitectures(session.state, problem, {
  independent: true,
  moves: [{ name: candidate.name, routes: candidate.routes }],
  maxArchitectures: 2,
  budget: 8,
});
assert.equal(search.runs.length, 2);
assert.ok(search.runs[1].eligible > 0);
assert.equal(session.document, baseline);
assert.deepEqual(generate({ required: [backup.id] }).candidates, []);
assert.throws(() => generate({ targets: [original.inputs.speed] }), /targets/);
const literal = meter.inputs.in;
assert.deepEqual(generate({ targets: [literal] }).candidates, []);
const broad = generate({ targets: [literal], typedOnly: false });
assert.ok(
  broad.candidates.some((c) => c.untyped === 1 && c.paths[0].source === source),
);
assert.equal(session.document, baseline);
set([{ model: line.id, kind: "excludes", other: regulator.id }]);
const excluded = generate();
assert.deepEqual(excluded.candidates, []);
assert.match(excluded.rejected[0].reason, /cannot be active together/);

// The controller must drive the meter too. Both paths can share its source.
// The meter alone cannot satisfy the requirement to include the line.
set([], [...portTypes, { port: literal, type: "Bus" }]);
const combined = generate({ required: [line.id] }).candidates.find(
  (c) => c.paths.length === 2 && c.routes.length === 4,
);
assert.ok(combined);
assert.ok(
  combined.routes.some(
    (r) => r.target === literal && r.source === regulator.outputs.out,
  ),
);
assert.deepEqual(
  combined.routes.filter((r) => r.target === regulator.inputs.in),
  [{ source, target: regulator.inputs.in }],
);
w.dispose();
session.dispose();
console.log(
  "Unwired multi-stage synthesis, shared paths, labels, exclusions and budget passed.",
);
