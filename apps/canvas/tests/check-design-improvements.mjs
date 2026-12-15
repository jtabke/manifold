import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  adaptiveCapacity,
  evaluateAdaptiveDesign,
  inspectAdaptiveDesign,
} from "../src/regions/adaptiveDesign.ts";
import {
  applyDesignChange,
  findDesignImprovements,
} from "../src/regions/designImprovements.ts";
import { keepProblemDesign } from "../src/regions/designSpaceEdits.ts";
import { saveEngineeringProblem } from "../src/regions/engineeringProblems.ts";
import { scenarioPage } from "../src/regions/designScenarios.ts";
import { evaluateProblemBaseline } from "../src/regions/designSpace.ts";
import { stressPointEvaluator } from "../src/regions/designStress.ts";

const s = new RegionSession();
try {
  const [x, bias, cost, total, cap, loss, floor, reciprocal] = [
    "width = 40 cm",
    "bias = 0 cm",
    "cost = 2 * width",
    "total = width + bias",
    "total <= 55 cm",
    "loss = (width - 80 cm)^2",
    "width > 79 cm",
    "inverse = 1 / (1 m - width)",
  ].map((text) => {
    const id = s.create();
    assert(s.write(id, text).ok);
    return id;
  });
  const space = {
    variables: [
      { id: x, low: 0.25, high: 0.75, steps: 3, samples: [0.25, 0.4, 0.75] },
    ],
    objective: { id: x, mode: "max" },
    objectives: [
      { id: cost, mode: "min" },
      { id: total, mode: "target", target: 0.5 },
    ],
    cases: [{ name: "Shift", inputs: { [bias]: 0.02 } }],
    requirements: [cap],
    selected: 1,
    reference: 0,
    selection: [1, 2],
  };
  const stress = {
    ranges: [{ input: bias, low: -4, high: 4, unit: "cm" }],
    samples: 4,
    corners: true,
    seed: 123,
  };
  // Width >= 0.5 and cost <= 1 pin width to 0.5 m. The target allows
  // 4.5 cm error, leaving 2.5 cm after the +2 cm case override.
  const limits = { [x]: 0.5, [cost]: 1, [total]: 0.045 };
  const original = saveEngineeringProblem(s, {
    name: "Source",
    space,
    stress,
    limits,
  });
  const page = s.state;
  const budget = 16;
  const settings = { inputs: [bias], expansion: 0 };
  const snapshot = structuredClone({ space, stress, limits, settings });
  const preview = { budget, stress, improvements: settings };
  const view = inspectAdaptiveDesign(page, space, preview, {
    limits,
    caseIndex: 0,
  });
  assert.equal(view.summary.matched, 1);
  const report = view.improvements;
  assert.equal(report.baselineMatches, 0);
  assert.equal(report.evaluations, 2 * (1 + 4 + 2) * report.designs);
  assert(report.designs <= adaptiveCapacity(space, stress));
  const result = evaluateAdaptiveDesign(page, space, budget, stress);
  assert.deepEqual(
    report,
    findDesignImprovements(page, space, result, limits, stress, settings),
  );
  const row = (kind) => report.rows.find((r) => r.kind === kind);
  assert(report.rows.every((r) => r.input === bias));
  assert.equal(row("low").witness, null);
  for (const r of [row("high"), row("both")]) {
    assert.equal(r.matched, 1);
    assert(r.matched <= r.tested);
    assert.equal(r.unresolved, 0);
    assert.deepEqual(r.before, { low: -4, high: 4 });
    assert(r.fraction >= 0.375 && r.fraction < 0.39);
    assert.equal(r.after.high, 4 * (1 - r.fraction));
    assert.equal(r.after.low, r.kind === "both" ? -r.after.high : -4);
    const { index, inputs, scores } = r.witness;
    assert.equal(inputs[x], 0.5);
    assert.equal(result.points[index].inputs[x], inputs[x]);
    assert.deepEqual(scores.slice(0, 2), [0.5, 1]);
    assert(Math.abs(scores[2] - (0.02 + r.after.high / 100)) < 1e-12);
  }
  const relaxed = inspectAdaptiveDesign(page, space, preview, {
    limits: {},
  }).improvements;
  assert(relaxed.baselineMatches > 0);
  assert.deepEqual(relaxed.rows, []);
  assert.equal(relaxed.designs, 0);

  // Replaying the same design with the old stress plan still fails the cap.
  const change = row("high");
  const revised = applyDesignChange(space, stress, change);
  const { inputs, scores } = change.witness;
  assert.deepEqual({ space, stress, limits, settings }, snapshot);
  assert.deepEqual(revised.space.cases, space.cases);
  assert.deepEqual(revised.space.requirements, space.requirements);
  assert.throws(() => keepProblemDesign(s, original, inputs, "Unsafe", true));
  const scenario = s.atomic((staged) => {
    const id = saveEngineeringProblem(staged, {
      name: "Copy",
      ...revised,
      limits,
    });
    return keepProblemDesign(staged, id, inputs, "Adjusted", true);
  });
  assert.deepEqual(s.state.problems[0], page.problems[0]);
  const saved = s.state.problems[1];
  assert.deepEqual(saved.limits, limits);
  const actual = evaluateProblemBaseline(
    scenarioPage(s.state, scenario),
    saved.space,
  );
  const verified = stressPointEvaluator(
    s.state,
    saved.space,
    saved.stress,
  )(actual.inputs, 0);
  assert.equal(verified.pass, true);
  assert.deepEqual(verified.scores, scores);
  s.undo();
  assert.deepEqual(s.state, page);

  // The outer expansion to 85 cm fails. A midpoint passes. The strict
  // worksheet bound requires >79 cm even though the loss allows 78 cm.
  const bowl = {
    ...space,
    objective: { id: loss, mode: "min" },
    objectives: [],
    requirements: [floor],
    cases: [],
  };
  const probe = (improvements) =>
    inspectAdaptiveDesign(
      page,
      bowl,
      { budget, improvements },
      { limits: { [loss]: 0.02 ** 2 } },
    ).improvements;
  const options = { expansion: 0.2, inputs: [x] };
  const expansion = probe(options);
  const upper = expansion.rows.find((r) => r.kind === "upperBound");
  assert(upper.fraction > 0.08 && upper.fraction < 0.09);
  assert.equal(upper.before.high, 0.75);
  assert.equal(upper.after.high, 0.75 + 0.5 * upper.fraction);
  const width = upper.witness.inputs[x];
  assert(width > 0.79 && width <= upper.after.high);
  assert(Math.abs(upper.witness.scores[0] - (width - 0.8) ** 2) < 1e-12);
  const revisedBounds = applyDesignChange(bowl, undefined, upper);
  const revisedAxis = revisedBounds.space.variables[0];
  assert.deepEqual(revisedAxis, { id: x, ...upper.after, steps: 3 });
  for (const key of ["selected", "selection", "reference"])
    assert.equal(revisedBounds.space[key], undefined);
  assert.deepEqual(bowl.variables, snapshot.space.variables);
  assert.deepEqual(probe(options), expansion);
  for (const bad of [
    false,
    null,
    [],
    "true",
    { wrong: true },
    { expansion: 0 },
    { expansion: -1 },
    { expansion: Infinity },
    { expansion: "0.1" },
    { inputs: [] },
    { inputs: [bias] },
    { inputs: [x, x] },
  ])
    assert.throws(() => probe(bad));

  // The 100 cm probe has a pole, so it cannot be a passing witness.
  const singular = inspectAdaptiveDesign(
    page,
    { ...bowl, objective: { id: reciprocal, mode: "min" }, requirements: [] },
    { budget, improvements: { expansion: 0.5 } },
    { limits: { [reciprocal]: -1 } },
  ).improvements;
  const pole = singular.rows.find((r) => r.kind === "upperBound");
  assert(singular.partial);
  assert.equal(pole.witness, null);
  assert.equal(pole.unresolved, 1);

  // A full variation plan can leave capacity for only one retest.
  const costly = { ...stress, samples: 25000 };
  assert.equal(adaptiveCapacity(space, costly), 1);
  const limited = inspectAdaptiveDesign(
    page,
    space,
    { budget: 1, stress: costly, improvements: true },
    { limits },
  ).improvements;
  assert(limited.partial);
  assert(limited.designs <= 1 && limited.evaluations <= 100000);
  assert.throws(() => evaluateAdaptiveDesign(page, space, 2, costly));
} finally {
  s.dispose();
}
console.log(
  "Design improvements: all-case thresholds, bounded probes, nonlinear search, exact replay and Undo passed.",
);
