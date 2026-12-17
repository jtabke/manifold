import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  branchInputs,
  branchName,
  branchStudy,
  branchValue,
} from "../src/regions/branchAssumptions.ts";
import { createLiveSolver } from "../src/regions/liveDesign.ts";
import { initialLiveRequest } from "../src/regions/liveDesignInitial.ts";
import { planEngineeringProblemEdit } from "../src/regions/engineeringProblems.ts";

const session = new RegionSession();
const [speed, draw, hotel, limit, spare, score, check] = [
  "speed=30 cm",
  "draw=1 kW",
  "hotel=50 W",
  "limit=5 kW",
  "spare=0.2 kW",
  "score=limit-(draw+hotel+spare)*speed/(30 cm)",
  "score>0 W",
].map((text) => {
  const id = session.create();
  assert.ok(session.write(id, text).ok, text);
  return id;
});
const draft = {
  name: "Battery",
  space: {
    objective: { id: score, mode: "max" },
    variables: [
      { id: speed, low: 0.1, high: 0.5, steps: 3, samples: [0.1, 0.2, 0.5] },
    ],
    requirements: [check],
    constants: [limit],
    selected: 1,
    cases: [
      { name: "Large", inputs: { [draw]: 1800 } },
      { name: "Combined", inputs: { [draw]: 1800 } },
    ],
    uncertainty: {
      ranges: [{ id: draw, low: 1000, high: 1900 }],
      samples: 8,
      seed: 1,
    },
  },
  stress: {
    ranges: [{ input: draw, low: -0.1, high: 0.1 }],
    samples: 4,
    seed: 11,
    corners: true,
  },
};
const initial = planEngineeringProblemEdit(session.state, { save: draft });
const problem = initial.problems[0];
const page = { ...session.state, problems: initial.problems };
const request = {
  ...initialLiveRequest(page, problem),
  limits: { [score]: 1700 },
};
const before = structuredClone({ problem, request });
const name = branchName(page, problem);
assert.equal(name, "Battery · Branch");
assert.equal(
  branchName(
    { ...page, problems: [problem, { ...problem, name: name.toUpperCase() }] },
    problem,
  ),
  name + " 2",
);
const all = branchInputs(page, problem);
const power = all.find((a) => a.id === draw);
assert.equal(power.unit, "kW");
assert.deepEqual(power.cases, [0, 1]);
assert.equal(power.grid.low, 1000);
assert.equal(branchValue(power, 1800), "1.8");
assert.deepEqual(power.goals, ["score"]);
assert.deepEqual(power.checks, ["score>0 W"]);
assert.equal(power.proposal, undefined);
assert.equal(all.find((a) => a.id === limit).fixed, true);
assert.ok(all.find((a) => a.id === spare).proposal);
const build = (edits, names = {}, pin) =>
  branchStudy(page, problem, request, name, edits, names, pin);
const { settings, live } = build(
  {
    [draw]: { overrides: { 0: "2", 1: "2.1" } },
    [speed]: { high: "75" },
    [spare]: { include: true, high: "0.25" },
    [hotel]: { include: true },
  },
  { 0: "Double draw" },
);
assert.deepEqual({ problem, request }, before);
assert.deepEqual(settings.space.cases, [
  { name: "Double draw", inputs: { [draw]: 2000 } },
  { name: "Combined", inputs: { [draw]: 2100 } },
]);
assert.deepEqual(settings.space.uncertainty, problem.space.uncertainty);
assert.deepEqual(settings.stress, problem.stress);
assert.deepEqual(settings.limits, request.limits);
assert.equal(settings.space.variables[0].high, 0.75);
assert.equal(settings.space.variables[0].samples, undefined);
assert.equal(settings.space.variables[1].high, 250);
assert.equal(settings.space.selected, undefined);
assert.deepEqual(live.inputs, { [speed]: 0.3, [spare]: 200, [hotel]: 50 });
assert.equal(live.stress, true);
const update = planEngineeringProblemEdit(page, { save: settings });
const saved = update.problems.at(-1);
assert.equal(saved.space.dimensions[hotel], saved.space.dimensions[draw]);
const run = (p, r) => createLiveSolver(page, p, true)(r).point.scores[0];
assert.equal(run(problem, request), 2850);
assert.equal(run(saved, live), 2550);
assert.deepEqual(
  build({ [speed]: { low: "10" } }).settings.space,
  problem.space,
);
assert.equal(
  build({ [draw]: { overrides: { 1: "2" } } }).settings.space.cases[0].inputs[
    draw
  ],
  1800,
);
const released = build({ [draw]: { release: true }, [speed]: { high: "80" } });
assert.equal(released.settings.space.cases.length, 0);
assert.equal(released.settings.space.uncertainty, undefined);
assert.equal(released.live.inputs[draw], 1000);
assert.equal(released.settings.space.variables.at(-1).high, 1900);
assert.deepEqual(released.settings.stress, problem.stress);
assert.deepEqual({ problem, request }, before);
assert.throws(() => build({ [limit]: { release: true } }));
assert.throws(() =>
  build({ [draw]: { release: true, overrides: { 0: "2" } } }),
);
assert.throws(() => build({ [draw]: { include: true } }), /cannot be changed/);
assert.throws(() => build({ [limit]: { include: true } }), /cannot be changed/);
assert.throws(
  () => build({ [draw]: { overrides: { 2: "150" } } }),
  /existing override/,
);
assert.throws(
  () => build({ [draw]: { overrides: { 0: "" } } }),
  /finite value/,
);
assert.throws(
  () => build({ [draw]: { overrides: { 1: "Infinity" } } }),
  /finite value/,
);
assert.throws(() => build({ [speed]: { high: "1" } }), /increasing bounds/);
assert.throws(
  () => build({ [speed]: { high: "40" } }, {}, { [speed]: 0.45 }),
  /pinned/,
);
assert.throws(() => build({}, { 1: "Large" }), /unique name/);
assert.throws(
  () => build({ [spare]: { include: true, low: ".22" } }),
  /increasing bounds/,
);
assert.deepEqual({ problem, request }, before);
console.log(
  "Branch assumptions preserve live cases, checks, units, and search intent.",
);
