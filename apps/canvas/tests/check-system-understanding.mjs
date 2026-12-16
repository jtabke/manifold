import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { bindLiveWorkspace } from "../src/headless.ts";
import { placePowerSystem } from "./architecture-fixture.mjs";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { understandSystem } from "../src/regions/systemUnderstanding.ts";
import { evaluateProblemBaseline } from "../src/regions/designSpace.ts";
import { drivers } from "../src/regions/systemGraph.ts";

// Three branches compete. Their shared input improves two margins and hurts
// the other. Keep a fixed requirement on its own path through the graph.
const s = new RegionSession();
const [
  size,
  base,
  eff,
  limit,
  maxMass,
  mass,
  capacity,
  usable,
  power,
  reserve,
  peak,
  mixed,
  check,
  bound,
  extra,
] = [
  "size = 3 kg",
  "base = 2 kg",
  "eff = 0.75",
  "budget = 10 kg",
  "massLimit = 6 kg",
  "mass = budget - base - size",
  "capacity = size * 2",
  "usable = capacity * eff",
  "power = size + base",
  "reserve = min(mass,min(usable,power))",
  "peak = max(power,mass)",
  "mixed = min(power, mass + size)",
  "reserve >= 4 kg",
  "size <= massLimit",
  "extra = 21 kg",
].map((text, i) => {
  const id = s.create({ x: 50, y: 70 * i });
  assert.ok(s.write(id, text).ok, text);
  return id;
});
const space = {
  objective: { id: reserve, mode: "max" },
  objectives: [
    { id: peak, mode: "min" },
    { id: mixed, mode: "target", target: 5 },
  ],
  variables: [{ id: size, low: 2, high: 4, steps: 5 }],
  requirements: [check, bound],
  constants: [limit],
  cases: [
    { name: "Less efficient", inputs: { [eff]: 0.5 } },
    { name: "Heavy base", inputs: { [base]: 4 } },
  ],
};
const problem = saveEngineeringProblem(s, {
  name: "Margins",
  space,
  stress: {
    samples: 4,
    seed: 9,
    corners: true,
    ranges: [{ input: eff, low: -0.05, high: 0.05 }],
  },
});
const inspect = (request = true) => understandSystem(s.state, problem, request);
const before = s.document;
const map = inspect();
const node = (id, result = map) => result.nodes.find((n) => n.id === id);
const controls = (result, id) =>
  result.selectors.find((t) => t.id === id)?.cases;
assert.deepEqual(map.baseline, evaluateProblemBaseline(s.state, space));
assert.deepEqual(new Set(map.nodes.map((n) => n.id)), drivers(s.state, space));
assert.ok(map.nodes.every((n) => !n.model));
assert.equal(node(extra), undefined);
assert.deepEqual(node(maxMass).impact, [bound]);
assert.equal(node(limit).axis, undefined);
assert.deepEqual(
  new Set(node(eff).roles),
  new Set(["assumption", "case", "stress"]),
);
assert.deepEqual(node(capacity).consumers, [usable]);
assert.deepEqual(node(size).impact, [reserve, peak, mixed, check, bound]);
assert.equal(map.groups[0].output, reserve);
const energy = map.groups.find((g) => g.id === usable);
assert.deepEqual(energy.members, [usable, capacity]);
assert.deepEqual(new Set(energy.inputs), new Set([size, eff]));
const members = map.groups.flatMap((g) => g.members);
assert.equal(members.length, new Set(members).size);
assert.deepEqual(controls(map, reserve), [[usable], [usable], [mass]]);
assert.deepEqual(controls(map, peak), [[power, mass], [power, mass], [power]]);
assert.equal(controls(map, mixed), undefined);
const trial = inspect({ input: size, value: 4 });
assert.deepEqual(controls(trial.probe, reserve), [
  [mass],
  [mass, usable],
  [mass],
]);
assert.equal(node(size, trial).preview, "4 kg");
assert.equal(node(capacity, trial).preview, "8 kg");
assert.equal(node(base, trial).preview, undefined);
assert.deepEqual(trial.probe.after.scores, [2, 8, 1]);
const weak = inspect({ input: eff, value: 0.25 });
assert.deepEqual(weak.probe.overriddenCases, ["Less efficient"]);
assert.equal(node(check, weak).preview, "Fail");
assert.deepEqual(weak.probe.after.cases[1], map.baseline.cases[1]);
assert.deepEqual(inspect({ input: size, value: 7 }).probe.after.outsideBounds, [
  size,
]);
assert.ok(
  inspect({ input: size, value: 3 }).nodes.every(
    (n) => n.preview === undefined,
  ),
);
for (const request of [
  null,
  false,
  {},
  { input: extra, value: 3 },
  { input: size, value: NaN },
  { input: limit, value: 8 },
  { input: reserve, value: 2 },
  { input: size, value: 3, write: true },
])
  assert.throws(() => inspect(request));
assert.equal(s.document, before);

// Recompute against the effective scenario. A temporarily unresolved branch
// cannot be credited as a controlling term or a successful case.
assert.ok(s.write(capacity, "capacity = 6 kg * size / size").ok);
const unresolved = inspect({ input: size, value: 0 });
assert.equal(unresolved.probe.after.cases[0].pass, null);
assert.deepEqual(controls(unresolved.probe, reserve)[0], []);
assert.equal(node(capacity, unresolved).preview, "—");
s.dispose();

const modelSession = new RegionSession();
const w = bindLiveWorkspace(modelSession);
const { original, battery, controller } = placePowerSystem(w);
const saved = saveEngineeringProblem(modelSession, {
  name: "Battery",
  space: {
    objective: { id: battery.outputs.output, mode: "min" },
    variables: [{ id: original.inputs.speed, low: 1, high: 4, steps: 3 }],
    requirements: [],
    cases: [],
  },
});
const current = () => understandSystem(modelSession.state, saved, true);
const initial = current();
assert.ok(!initial.nodes.some((n) => n.model?.id === controller.id));
modelSession.saveArchitecture({
  problem: saved,
  name: "Controller",
  routes: [{ target: battery.inputs.load, source: controller.outputs.output }],
});
const routed = current();
assert.deepEqual(node(battery.inputs.load, routed).inputs, [
  controller.outputs.output,
]);
assert.equal(node(controller.outputs.output, routed).model.id, controller.id);
assert.ok(
  routed.groups.every(
    (g) =>
      new Set(g.members.map((id) => node(id, routed).model?.id)).size === 1,
  ),
);
modelSession.undo();
assert.deepEqual(current(), initial);
w.dispose();
modelSession.dispose();
console.log(
  "Automatic worksheet branches, active model routes, controlling terms, unit-aware probes and case overrides passed.",
);
