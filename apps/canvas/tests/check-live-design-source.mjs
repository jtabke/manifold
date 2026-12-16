import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { keepProblemDesign } from "../src/regions/designSpaceEdits.ts";
import { solveLiveDesign } from "../src/regions/liveDesign.ts";
import { initialLiveRequest } from "../src/regions/liveDesignInitial.ts";
import { liveDesignSource } from "../src/regions/liveDesignSource.ts";

const session = new RegionSession();
function row(text) {
  const id = session.create();
  assert.ok(session.write(id, text).ok, text);
  return id;
}
const [gap, width, load, span, clearance, check, guard, other] = [
  "gap=5 cm",
  "width=50 cm",
  "load=0 cm",
  "span=width-gap",
  "clearance=span-load",
  "clearance>=30 cm",
  "width<=65 cm",
  "unrelated=3",
  "unrelated>10",
].map(row);

const page = session.state;
const trial = liveDesignSource(page, clearance);
assert.equal(trial.id, clearance);
assert.equal(trial.name, "clearance");
assert.deepEqual(trial.space.objective, { id: clearance, mode: "max" });
assert.equal(trial.space.objectives, undefined);
assert.deepEqual(trial.space.requirements, [check, guard]);
assert.deepEqual(
  trial.space.variables.map(({ id }) => id),
  [gap, width, load],
);
assert.deepEqual(trial.space.variables[2], {
  id: load,
  low: -0.01,
  high: 0.01,
  steps: 21,
});
const fromInput = liveDesignSource(page, width);
assert.equal(fromInput.space.objective.id, clearance);
assert.deepEqual(fromInput.space.variables[0], {
  id: width,
  low: 0.25,
  high: 0.75,
  steps: 21,
});
assert.equal(liveDesignSource(page, other).space.objective.id, other);
const request = initialLiveRequest(page, trial);
assert.deepEqual(request.free, []);
assert.deepEqual(request.inputs, { [width]: 0.5, [gap]: 0.05, [load]: 0 });
const fixed = solveLiveDesign(page, trial, request);
assert.ok(fixed.match && fixed.point.pass);
assert.equal(fixed.evaluations, 1);
const answer = solveLiveDesign(page, trial, { ...request, free: [width] });
assert.ok(
  answer.match &&
    answer.point.inputs[width] > 0.5 &&
    answer.point.inputs[width] <= 0.65,
);
assert.equal(answer.point.inputs[gap], request.inputs[gap]);
assert.equal(session.state, page);

// Guard the exact trial values and keep the source worksheet active. Failures
// discard the staged problem as well as the alternative.
function retain(inputs) {
  return session.atomic((staged) => {
    const id = saveEngineeringProblem(staged, {
      name: trial.name,
      space: trial.space,
    });
    return keepProblemDesign(staged, id, inputs, "Candidate");
  });
}
assert.throws(
  () => retain({ ...answer.point.inputs, [width]: 0.75 }),
  /passes/,
);
assert.throws(() => retain({ ...answer.point.inputs, [width]: 1 }), /exact/);
assert.equal(session.state, page);
const alternative = retain(answer.point.inputs);
assert.equal(session.state.active, page.active);
assert.notEqual(session.state.problems[0].id, trial.id);
assert.equal(
  project(session.state, alternative).solved.values.get("width").value,
  answer.point.inputs[width],
);
session.undo();
assert.deepEqual(session.state, page);

const plot = session.addPlot(clearance, width, [span]);
const raw = liveDesignSource(session.state, plot);
assert.deepEqual(raw.space.objectives, [{ id: span, mode: "max" }]);
assert.equal(raw.space.variables[0].low, session.state.plots[0].low);
assert.equal(raw.space.variables[0].high, session.state.plots[0].high);
session.setInvestigation(plot, {
  surface: {
    input: gap,
    xRange: [0.2, 0.8],
    yRange: [0.01, 0.1],
    resolution: 25,
    contours: true,
    requirements: [check],
  },
});
const surface = liveDesignSource(session.state, plot);
assert.deepEqual(surface.space.requirements, [check]);
assert.deepEqual(
  surface.space.variables
    .slice(0, 2)
    .map(({ id, low, high }) => [id, low, high]),
  [
    [width, 0.2, 0.8],
    [gap, 0.01, 0.1],
  ],
);

session.setInvestigation(plot, {
  space: {
    variables: [
      {
        id: width,
        low: 0.25,
        high: 0.75,
        samples: [0.25, 0.45, 0.75],
        steps: 3,
      },
    ],
    objective: { id: clearance, mode: "target", target: 0.5 },
    objectives: [{ id: span, mode: "min" }],
    cases: [{ name: "Heavy", inputs: { [load]: 0.01 } }],
    requirements: [check],
    selected: 1,
    reference: 0,
    selection: [2],
  },
});
const authored = session.state.plots[0].study.space;
assert.deepEqual(liveDesignSource(session.state, plot).space, authored);
const range = { id: width, low: 0.6, high: 0.7 };
const mode = { id: clearance, mode: "min" };
const changed = liveDesignSource(session.state, plot, {
  ranges: [range],
  modes: [mode],
});
assert.deepEqual(changed.space.variables, [{ ...range, steps: 3 }]);
assert.deepEqual(changed.space.objective, mode);
assert.equal(changed.space.selected, undefined);
assert.equal(changed.space.selection, undefined);
assert.equal(changed.space.reference, undefined);
assert.deepEqual(changed.space.cases, authored.cases);
assert.equal(initialLiveRequest(session.state, changed).inputs[width], 0.6);
assert.equal(authored.objective.mode, "target");
assert.deepEqual(authored.variables[0].samples, [0.25, 0.45, 0.75]);
for (const options of [
  null,
  [],
  new Date(),
  { extra: [] },
  { ranges: {} },
  { modes: null },
  { ranges: [null] },
  { modes: [null] },
  { ranges: [range, range] },
  { ranges: [{ ...range, id: gap }] },
  { ranges: [{ ...range, high: NaN }] },
  { ranges: [{ ...range, high: range.low }] },
  { ranges: [{ ...range, samples: [] }] },
  { modes: [mode, mode] },
  { modes: [{ ...mode, id: width }] },
  { modes: [{ ...mode, mode: "target" }] },
  { modes: [{ ...mode, target: 1 }] },
])
  assert.throws(() => liveDesignSource(session.state, plot, options));
for (const source of ["missing", check, row("A note"), row("1+1")])
  assert.throws(() => liveDesignSource(session.state, source));

const ambient = row("ambient=20 °C");
const temp = liveDesignSource(session.state, ambient);
assert.equal(temp.space.variables[0].low, 283.15);
assert.equal(temp.space.variables[0].high, 303.15);
const anonymous = row("width+gap=");
assert.equal(
  liveDesignSource(session.state, anonymous).space.objective.id,
  anonymous,
);

const [a, b, c, d] = [
  "base=5",
  "height=10",
  "area=base*height",
  "perimeter=2*(base+height)",
].map(row);
const model = "model-" + crypto.randomUUID();
session.createWorksheetModel(
  {
    id: model,
    name: "Panel",
    members: [a, b, c, d],
    inputs: [a, b],
    outputs: [c, d],
    presentation: { folded: true, primaryOutput: d, exploreInput: b },
  },
  { x: 70, y: 70 },
);
const panel = liveDesignSource(session.state, model);
assert.equal(panel.name, "Panel");
assert.equal(panel.space.objective.id, d);
assert.deepEqual(panel.space.objectives, [{ id: c, mode: "max" }]);
assert.deepEqual(
  panel.space.variables.map(({ id }) => id),
  [b, a],
);
assert.deepEqual(panel.space.requirements, []);

// Hold common conversion factors by default. Each is still a genuine,
// selectable worksheet driver, including when opened as the source itself.
const [pound, gravity, mile, count, energy, force] = [
  "pound=0.45 kg",
  "gravity=9.81 m/s^2",
  "mileNM=1852 m",
  "count=3",
  "energy=pound*gravity*mileNM*count",
  "force=pound*gravity",
].map(row);
const implied = liveDesignSource(session.state, energy);
const axes = (problem) => problem.space.variables.map(({ id }) => id);
assert.deepEqual(implied.space.constants, [pound, gravity, mile]);
assert.deepEqual(axes(implied), [count]);
const inferredRequest = initialLiveRequest(session.state, implied);
assert.deepEqual(inferredRequest.inputs, { [count]: 3 });
assert.ok(solveLiveDesign(session.state, implied, inferredRequest).match);
assert.deepEqual(axes(liveDesignSource(session.state, force)), [pound]);
assert.deepEqual(axes(liveDesignSource(session.state, gravity)), [
  gravity,
  count,
]);
const release = liveDesignSource(session.state, energy, { fixed: [] });
assert.deepEqual(axes(release), [count, pound, gravity, mile]);
assert.equal(release.space.constants, undefined);
const held = liveDesignSource(session.state, energy, { fixed: [mile, count] });
assert.deepEqual(axes(held), [pound, gravity]);
assert.deepEqual(held.space.constants, [mile, count]);
for (const options of [
  { fixed: null },
  { fixed: count },
  { fixed: [other] },
  { fixed: [energy] },
  { fixed: [mile, mile] },
  { fixed: [pound, gravity, mile, count] },
  { fixed: [count], ranges: [{ id: count, low: 2, high: 5 }] },
  { ranges: [{ id: gravity, low: 9, high: 10 }] },
])
  assert.throws(() => liveDesignSource(session.state, energy, options));

const energyPlot = session.addPlot(energy, gravity);
session.setInvestigation(energyPlot, {
  instruments: {
    width: 240,
    height: 140,
    marks: [{ kind: "text", source: pound, x: 20, y: 20, color: "#ffffff" }],
    sliders: [{ source: pound, low: 0.4, high: 0.5 }],
  },
});
assert.deepEqual(axes(liveDesignSource(session.state, energyPlot)), [
  gravity,
  count,
  pound,
]);
session.setInvestigation(energyPlot, {
  space: {
    variables: [
      { id: gravity, low: 9, high: 10, steps: 3 },
      { id: count, low: 1, high: 4, steps: 2 },
    ],
    constants: [pound],
    objective: { id: energy, mode: "max" },
    requirements: [],
    cases: [],
    selected: 5,
    reference: 4,
    selection: [1, 5],
  },
});
const study = session.state.plots.find(({ id }) => id === energyPlot).study
  .space;
const saved = structuredClone(study);
assert.deepEqual(liveDesignSource(session.state, energyPlot).space, saved);
assert.deepEqual(
  liveDesignSource(session.state, energyPlot, { fixed: [] }).space,
  saved,
);
const reduced = liveDesignSource(session.state, energyPlot, {
  fixed: [gravity],
});
assert.deepEqual(axes(reduced), [count]);
assert.deepEqual(reduced.space.constants, [pound, gravity]);
assert.equal(reduced.space.dimensions[gravity], undefined);
assert.equal(reduced.space.selected, undefined);
assert.equal(reduced.space.reference, undefined);
assert.equal(reduced.space.selection, undefined);
assert.ok(
  solveLiveDesign(
    session.state,
    reduced,
    initialLiveRequest(session.state, reduced),
  ).match,
);
assert.throws(() =>
  liveDesignSource(session.state, energyPlot, { fixed: [pound] }),
);
assert.throws(() =>
  liveDesignSource(session.state, energyPlot, { fixed: [gravity, count] }),
);
assert.deepEqual(study, saved);

// A later dimensional edit must not reinterpret numeric bounds on a stale trial.
assert.ok(session.write(ambient, "ambient=20 kg").ok);
assert.throws(() => initialLiveRequest(session.state, temp), /dimensions/);
const stale = structuredClone(session.state);
stale.plots[0].study.space.dimensions[width] = "stale";
assert.throws(
  () => liveDesignSource(stale, plot, { ranges: [range] }),
  /dimensions/,
);
session.dispose();
console.log(
  "Worksheet Live design sources, trial overrides and exact retention passed.",
);
