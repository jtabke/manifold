import assert from "node:assert/strict";
import {
  candidateCrossover,
  crossoverOptions,
  crossoverPoint,
  crossoverSampleLimit,
  prepareCrossover,
} from "../src/regions/candidateCrossover.ts";
import { RegionSession, project } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { previewValues } from "../src/regions/exploration.ts";

function fixture(...rows) {
  const session = new RegionSession();
  const ids = rows.map((text) => {
    const id = session.create();
    assert.equal(session.write(id, text).ok, true, text);
    return id;
  });
  return [session, ...ids];
}
const close = (actual, expected) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

{
  const [s, width, gain, bias, ceiling, unrelated, score, check] = fixture(
    "width=1 cm",
    "gain=1",
    "bias=4 cm",
    "ceiling=65 mm",
    "extra=8",
    "score=width*gain+bias",
    "score<=ceiling",
  );
  s.setResultDisplayUnit(score, "mm");
  const plot = s.addPlot(score, width);
  setDesignSpace(s, plot, {
    variables: [{ id: width, low: 0, high: 0.04, steps: 3 }],
    objective: { id: score, mode: "max" },
    requirements: [check],
    constants: [bias],
    cases: [{ name: "Gain fixed", inputs: { [gain]: 1.5 } }],
  });
  const second = s.saveScenario("Steep", [
    { region: gain, text: "gain=2" },
    { region: width, text: "width=18 mm" },
    { region: bias, text: "bias=2 cm" },
  ]);
  const page = s.state;
  const ids = [page.active, second];
  const trial = previewValues(page, [
    { input: gain, value: 3 },
    { input: bias, value: 0.02 },
  ]);
  const req = {
    plot,
    caseIndex: 0,
    pair: ids,
    output: score,
    mode: "max",
    input: width,
    low: 0,
    high: 4,
    unit: "cm",
    target: 70,
    samples: 3,
  };
  const before = structuredClone(req);
  const run = (patch = {}) =>
    candidateCrossover(page, ids, { ...req, ...patch }, trial);
  const options = crossoverOptions(page, plot, score);
  assert.deepEqual(
    options.inputs.map((v) => v.input),
    [width, gain, ceiling],
  );
  assert.deepEqual(options.inputs[0], {
    input: width,
    label: "width",
    unit: "cm",
    low: 0,
    high: 4,
    current: 1,
  });
  assert.equal(options.output.unit, "mm");
  const plan = prepareCrossover(page, ids, req);
  assert.equal(plan.output.unit, "mm");
  const result = run();
  assert.deepEqual(run({ outputUnit: "mm" }), result);
  assert.deepEqual(req, before);
  assert.equal(s.state, page);
  assert.throws(() => {
    result.points[0].readings[0].pass = false;
  });
  assert.deepEqual(
    result.designs.map((h) => h.id),
    ids,
  );
  assert.ok(result.points.length > 3);
  assert.equal(result.evaluations, result.points.length * 2);
  assert.equal(result.points[0].leader, 0);
  assert.equal(result.points.at(-1).leader, 1);
  assert.equal(result.points.at(-1).readings[1].pass, false);
  assert.match(result.points.at(-1).readings[1].issue, /ceiling/);
  for (const point of result.points) {
    close(point.readings[0].value, 10 * point.value + 40);
    close(point.readings[1].value, 20 * point.value + 20);
  }
  const lead = result.events.filter((e) => e.kind === "lead");
  assert.equal(lead.length, 1);
  const [{ left, right }] = lead;
  assert.equal(result.points[left].leader, 0);
  assert.equal(result.points[left + 1].leader, null);
  assert.equal(result.points[right].leader, 1);
  assert.ok(result.points[right].value - result.points[left].value < 0.02);
  for (const kind of ["target", "check"]) {
    const events = result.events.filter((e) => e.kind === kind);
    assert.equal(events.length, 2);
    for (const e of events) {
      const a = result.points[e.left].readings[e.design];
      const b = result.points[e.right].readings[e.design];
      if (kind === "check") assert.ok(a.pass && !b.pass);
      else assert.ok(a.value < 70 && b.value >= 70);
    }
  }
  const opposite = run({ mode: "min" });
  assert.equal(opposite.points[0].leader, 1);
  assert.equal(opposite.points.at(-1).leader, 0);
  assert.equal(opposite.events.filter((e) => e.kind === "target").length, 2);
  const all = run({ caseIndex: "all" });
  assert.equal(all.evaluations, all.points.length * 4);
  assert.equal(all.points.at(-1).readings[1].caseName, "Gain fixed");
  close(all.points.at(-1).readings[1].value, 80);
  const overridden = run({ input: gain, unit: "", caseIndex: 1 });
  assert.deepEqual(overridden.overrides, ["Gain fixed"]);
  assert.deepEqual(overridden.events, []);
  assert.deepEqual(
    overridden.points[0].readings,
    overridden.points.at(-1).readings,
  );
  const switching = run({ input: gain, unit: "", caseIndex: "all" });
  assert.equal(switching.events.filter((e) => e.kind === "case").length, 2);
  const live = { ...req, pair: ["trial", page.active] };
  const livePoints = run(live).points;
  assert.equal(livePoints[0].leader, 1);
  assert.equal(livePoints.at(-1).leader, 0);
  assert.deepEqual(crossoverPoint(page, "trial", live, 2, trial), {
    [gain]: 3,
    [bias]: 0.02,
    [width]: 0.02,
  });
  const values = crossoverPoint(page, second, { ...req, caseIndex: 1 }, 3);
  assert.deepEqual(values, { [gain]: 2, [bias]: 0.02, [width]: 0.03 });
  const next = project(
    previewValues(
      page,
      Object.entries(values).map(([input, value]) => ({ input, value })),
    ),
  );
  close(next.solved.values.get("score").value, 0.08);
  assert.throws(() => crossoverPoint(page, "trial", live, 1));
  assert.throws(() => crossoverPoint(page, second, req, 4.01));
  assert.throws(() => crossoverPoint(page, second, live, 1, trial));
  const limit = crossoverSampleLimit(2, 1);
  for (const patch of [
    { pair: [] },
    { pair: [second, second] },
    { pair: [second, "gone"] },
    { mode: "target" },
    { samples: 1 },
    { samples: 2.5 },
    { caseIndex: "all", samples: limit + 1 },
    { input: bias },
    { input: unrelated },
    { plot: "invalid" },
    { output: check },
    { caseIndex: 2 },
    { unit: "mm" },
    { outputUnit: "cm" },
    { target: Infinity },
    { low: 4 },
    { high: NaN },
    { extra: 0 },
  ])
    assert.throws(() => run(patch));
  assert.throws(() => candidateCrossover(page, [page.active], req));
  assert.throws(() => prepareCrossover(page, ids, { ...req, unit: undefined }));
  assert.throws(() =>
    prepareCrossover(page, ids, { ...req, low: 1, high: 1 + Number.EPSILON }),
  );
  s.dispose();
}

// A discontinuity with a sampled hole cannot establish a crossover. Even
// when the coarse grid skips zero, the first refinement finds the gap.
{
  const [s, x, sign, score] = fixture("x=1", "factor=1", "score=factor/x");
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [{ id: x, low: -1, high: 1, steps: 2 }],
    objective: { id: score, mode: "max" },
    cases: [],
    requirements: [],
  });
  const page = s.state;
  const trial = previewValues(page, [{ input: sign, value: -1 }]);
  const request = {
    plot,
    pair: [page.active, "trial"],
    output: score,
    input: x,
    unit: "",
    low: -1,
    high: 1,
    mode: "max",
    caseIndex: "all",
    samples: 2,
    target: 0,
  };
  const { points, events } = candidateCrossover(
    page,
    [page.active],
    request,
    trial,
  );
  assert.equal(points.length, 3);
  assert.equal(points[1].value, 0);
  assert.equal(points[1].leader, null);
  assert.equal(points[1].readings[0].value, null);
  assert.ok(points[1].readings[0].issue);
  assert.deepEqual(events, []);
  s.dispose();
}
console.log(
  "Candidate crossover: paired designs and trials, tied reversals, display units, limiting cases, checks, thresholds, gaps and exact replay pass.",
);
