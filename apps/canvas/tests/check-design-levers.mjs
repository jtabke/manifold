import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { expandLever, findDesignLevers } from "../src/regions/designLevers.ts";
import {
  evaluateAdaptiveDesign,
  adaptiveCapacity,
} from "../src/regions/adaptiveDesign.ts";
import { stressPointEvaluator } from "../src/regions/designStress.ts";
import {
  designSpaceDimensions,
  designPointEvaluator,
} from "../src/regions/designSpace.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { keepProblemDesign } from "../src/regions/designSpaceEdits.ts";

const session = new RegionSession();
const add = (t) => {
  const id = session.create();
  assert.ok(session.write(id, t).ok, t);
  return id;
};
const [x, y, z, locked, load, unused, score, sum, check] = [
  "width=50 cm",
  "clearance=10 cm",
  "trim=0 cm",
  "limit=1 m",
  "load=0 cm",
  "unused=100 cm",
  "score=min(width-clearance-load,limit-width)",
  "combined=width+trim",
  "combined<=70 cm",
].map(add);
const space = {
  variables: [{ id: x, low: 0.2, high: 0.8, steps: 5 }],
  constants: [locked],
  objective: { id: score, mode: "max" },
  requirements: [check],
  cases: [{ name: "Loaded", inputs: { [load]: 0.01 } }],
  selected: 1,
  selection: [1, 2],
  reference: 0,
  focus: { view: "map", caseIndex: 0 },
};
const page = session.state;
space.dimensions = designSpaceDimensions(page, space);
const stress = {
  ranges: [{ input: y, low: -0.2, high: 0.5, unit: "cm" }],
  samples: 24,
  seed: 23,
  corners: true,
};
const result = evaluateAdaptiveDesign(page, space, 96, stress);
const limits = { [score]: 0.445 };
const run = (options = true) =>
  findDesignLevers(page, space, result, limits, stress, options);
const before = structuredClone({ space, stress, limits });
const scan = run();
assert.deepEqual(scan, run());
assert.equal(scan.baselineMatches, 0);
assert.equal(scan.rows.length, 2);
assert.equal(scan.evaluations, scan.designs * 54);
assert.equal(
  scan.designs,
  scan.rows.reduce((n, r) => n + r.tested + Number(!!r.reset), 0),
);
const [row, trim] = scan.rows;
assert.equal(row.input, y);
assert.equal(trim.input, z);
assert.equal(trim.low, -0.001);
assert.equal(trim.high, 0.001);
assert.ok(row.best.match && row.nearest.match);
assert.ok(!row.reset.match);
assert.ok(row.nearest.inputs[y] > row.best.inputs[y]);
const expanded = expandLever(space, row);
assert.equal(expanded.variables.length, 2);
for (const k of ["dimensions", "selected", "selection", "reference", "focus"])
  assert.equal(k in expanded, false);
assert.ok(scan.designs <= adaptiveCapacity(expanded, stress));
for (const point of [row.best, row.nearest, row.reset]) {
  const evalPoint = stressPointEvaluator(
    page,
    point === row.reset ? space : expanded,
    stress,
  )(point.inputs, 0);
  assert.deepEqual(point.scores, evalPoint.scores);
  assert.deepEqual(point.limiting, evalPoint.stress.limiting);
}
assert.equal(row.reset.inputs[x], row.best.inputs[x]);
assert.deepEqual({ space, stress, limits }, before);
assert.equal(session.state, page);
for (const option of [
  null,
  false,
  { inputs: [] },
  { inputs: [y, y] },
  { fraction: 0 },
  { fraction: Infinity },
  { extra: true },
  { ranges: [{ input: y, low: 0.11, high: 0.12 }] },
  { inputs: [z], ranges: [{ input: y, low: 0.05, high: 0.15 }] },
  ...[x, locked, load, unused, score, check, "bad"].map((v) => ({
    inputs: [v],
  })),
])
  assert.throws(() => run(option));
assert.throws(() => findDesignLevers(page, space, result, {}, stress));
assert.equal(
  run({ inputs: [y], ranges: [{ input: y, low: 0.08, high: 0.1 }] }).rows
    .length,
  1,
);
const study = saveEngineeringProblem(session, {
  name: "Unlocked",
  space: expanded,
  limits,
  stress,
});
keepProblemDesign(session, study, row.best.inputs, "Matched", true);
assert.equal(session.state.contexts.length, 2);
assert.equal(session.state.active, page.active);
session.dispose();

// A feasible design can improve further. Test minimum and target-error limits,
// where a smaller score is the better outcome, under nominal conditions.
const s = new RegionSession();
const [driver, offset, total] = [
  "driver=2",
  "offset=1",
  "total=driver+offset",
].map((t) => {
  const key = s.create();
  s.write(key, t);
  return key;
});
for (const objective of [
  { id: total, mode: "min" },
  { id: total, mode: "target", target: 1.5 },
]) {
  const problem = {
    variables: [{ id: driver, low: 1, high: 3, steps: 3 }],
    objective,
    requirements: [],
    cases: [],
  };
  const r = evaluateAdaptiveDesign(s.state, problem, 10);
  const report = findDesignLevers(
    s.state,
    problem,
    r,
    { [total]: 3 },
    undefined,
  );
  assert.ok(report.baselineMatches > 0);
  const best = report.rows[0].best;
  assert.ok(best.match);
  assert.ok(best.scores[0] < report.baseline.scores[0]);
  assert.deepEqual(
    best.scores,
    designPointEvaluator(s.state, problem)(best.inputs, 0).scores,
  );
}
s.dispose();
console.log(
  "Additional design inputs preserve stress, case and unit semantics, objective direction, exact replay and locked inputs.",
);

// A narrow ridge needs small steps before any improvement is visible.
// An unused polishing reserve must not prevent the first improving probe.
const ridge = new RegionSession();
const [position, loss, margin] = [
  "position=0.5",
  "loss=0.01",
  "margin=min(position,1.01-position-loss)",
].map((text) => {
  const key = ridge.create();
  assert.ok(ridge.write(key, text).ok);
  return key;
});
const narrow = {
  variables: [{ id: position, low: 0, high: 1, steps: 3 }],
  objective: { id: margin, mode: "max" },
  requirements: [],
  cases: [],
};
const deviations = {
  ranges: [{ input: loss, low: -0.00001, high: 0.00001 }],
  samples: 3200,
  seed: 7,
  corners: true,
};
const center = stressPointEvaluator(
  ridge.state,
  narrow,
  deviations,
)({ [position]: 0.5 }, 0);
const narrowScan = findDesignLevers(
  ridge.state,
  narrow,
  { points: [center] },
  { [margin]: 0.5004 },
  deviations,
);
assert.equal(narrowScan.baselineMatches, 0);
assert.ok(narrowScan.rows[0].best.match);
assert.ok(narrowScan.designs <= adaptiveCapacity(narrow, deviations));
ridge.dispose();
