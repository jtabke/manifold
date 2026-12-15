import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { evaluationWork, resetEvaluationWork } from "../src/notebook/math.ts";
import {
  candidateComparison,
  candidatePoint,
  candidateQuantity,
} from "../src/regions/candidateDesigns.ts";
import {
  candidateMetrics,
  candidateTradeSpace,
  tradeStudies,
} from "../src/regions/candidateTradeSpace.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import {
  archive,
  decodeWorkspace,
  makeArtifact,
} from "../src/regions/artifacts.ts";
import {
  applyTrial,
  canVaryInput,
  previewValues,
  proposeValue,
  previewPage,
  variationRange,
  boundedValue,
  worksheetScrub,
} from "../src/regions/exploration.ts";

const session = new RegionSession();
const add = (text) => {
  const id = session.create();
  assert.equal(session.write(id, text).ok, true);
  return id;
};
const power = add("P = F*v");
const force = add("F = 20 N");
const speed = add("v = 3 m/s");
const limit = add("P <= 75 W");
const original = session.state;

// The shelf is an alternate view of scenarios. Recall a point relative to
// the working design, independently of which inputs its author overrode.
const shelf = new RegionSession(original);
try {
  const fine = shelf.saveScenario("Fine", [
    { region: force, text: "F = 20.000001 N" },
  ]);
  const fast = shelf.saveScenario("Fast", [
    { region: speed, text: "v = 5000 mm/s" },
  ]);
  const equal = shelf.saveScenario("Same in mm", [
    { region: speed, text: "v = 3000 mm/s" },
  ]);
  const page = shelf.state;
  assert.deepEqual(candidatePoint(page, "original"), []);
  assert.deepEqual(candidatePoint(page, equal), []);
  assert.deepEqual(candidatePoint(page, fast), [{ input: speed, value: 5 }]);
  const trial = previewValues(page, [{ input: force, value: 10 }]);
  const { columns, rows } = candidateComparison(
    page,
    [fast, "original", fine],
    trial,
  );
  assert.deepEqual(
    columns.map((c) => c.id),
    ["trial", fast, "original", fine],
  );
  assert.equal(columns[0].trial, true);
  assert.deepEqual(
    columns.filter((c) => c.active).map((c) => c.id),
    ["original"],
  );
  const cells = (id) => rows.find((r) => r.id === id).cells;
  assert.deepEqual(
    cells(limit).map((c) => c.pass),
    [true, false, true, true],
  );
  assert.equal(cells(limit)[1].margin, "25 W over");
  assert.equal(cells(power)[0].value, "30 W");
  assert.equal(cells(power)[1].value, "100 W");
  assert.notEqual(cells(power)[2].value, cells(power)[3].value);
  assert.equal(cells(force)[3].value, "20.000001 N");
  assert.deepEqual(
    candidateComparison(page, ["original"]).rows.map((r) => r.id),
    [limit],
  );
  assert.throws(() => candidatePoint(page, "unknown"), /Unknown/);
  for (const ids of [[], [fast, fast], [fast, "unknown"]])
    assert.throws(() => candidateComparison(page, ids));
  assert.equal(shelf.state, page);

  shelf.switchContext(fast);
  assert.deepEqual(candidatePoint(shelf.state, fine), [
    { input: force, value: 20.000001 },
    { input: speed, value: 3 },
  ]);
  assert.deepEqual(candidatePoint(shelf.state, "original"), [
    { input: speed, value: 3 },
  ]);

  const altered = (overrides) => ({
    ...page,
    contexts: page.contexts.map((c) =>
      c.id === fine ? { ...c, overrides } : c,
    ),
  });
  for (const patch of [
    { missing: "mass = 3 kg" },
    { [force]: "newF = 22 N" },
    { [force]: "F = 20 s" },
    { [force]: "F = 22 N / 0" },
    { [force]: "F = v * 3" },
  ])
    assert.throws(() => candidatePoint(altered(patch), fine));
  const broken = altered({ [force]: "F = 22 N / 0" });
  assert.throws(
    () => candidatePoint({ ...broken, active: fine }, fine),
    /Resolve/,
  );
  const brokenRows = candidateComparison(broken, ["original", fine]).rows;
  assert.ok(brokenRows.find((r) => r.id === force).cells[1].error);
  assert.ok(brokenRows.find((r) => r.id === limit).cells[1].error);
  const goals = { x: force, y: power, xMode: "min", yMode: "max" };
  const unresolved = candidateTradeSpace(broken, [fine], goals);
  assert.deepEqual(unresolved.frontier, []);
  assert.equal(unresolved.points[0].status, "unresolved");
  assert.ok(unresolved.points[0].xError);
  assert.ok(unresolved.points[0].yError);
  assert.ok(unresolved.points[0].checks[0].error);
  const units = candidateTradeSpace(
    altered({ [force]: "F = 20 s" }),
    [fine],
    goals,
  );
  assert.equal(units.points[0].x, undefined);
  assert.match(units.points[0].xError, /units/);
  // A changed shared equation can invalidate a previously valid candidate.
  shelf.switchContext("original");
  const singular = shelf.create();
  assert.ok(shelf.write(singular, "inv = 1 / (v - 5 m/s)").ok);
  assert.throws(() => candidatePoint(shelf.state, fast), /affected/);
  const temp = shelf.create();
  assert.ok(shelf.write(temp, "ambient = 20 degC").ok);
  const warm = shelf.saveScenario("Warm", [
    { region: temp, text: "ambient = 26 degC" },
  ]);
  assert.deepEqual(candidatePoint(shelf.state, warm), [
    { input: temp, value: 299.15 },
  ]);
  assert.ok(shelf.write(temp, "ambient = 25 K").ok);
  assert.throws(() => candidatePoint(shelf.state, warm), /units/);

  // More saved columns than the worksheet solve cache can hold must not
  // force re-evaluation when only the live trial changes.
  const ids = Array.from({ length: 9 }, (_, i) =>
    shelf.saveScenario("Point " + i, [
      { region: force, text: "F = " + (30 + i) + " N" },
    ]),
  );
  candidateComparison(shelf.state, ids);
  candidateTradeSpace(shelf.state, ids, goals);
  const nextTrial = previewValues(shelf.state, [{ input: force, value: 18 }]);
  project(nextTrial);
  resetEvaluationWork();
  const after = candidateComparison(shelf.state, ids, nextTrial);
  assert.equal(after.rows.find((r) => r.id === power).cells[0].value, "54 W");
  assert.equal(candidateQuantity(shelf.state, ids[0], power).value, 90);
  assert.deepEqual(
    candidateTradeSpace(shelf.state, ids, goals, nextTrial).frontier,
    ["trial"],
  );
  assert.equal(evaluationWork().assignments, 0);
} finally {
  shelf.dispose();
}

// Trade axes share the working design's units. Rank the unrounded values,
// retain every exact tie, and keep excluded designs available for inspection.
const trade = new RegionSession(original);
try {
  trade.write(speed, "v = 3000 mm/s");
  trade.setResultDisplayUnit(power, "kW");
  const equal = trade.saveScenario("Equal", [
    { region: speed, text: "v = 3 m/s" },
  ]);
  const lower = trade.saveScenario("Lower", [
    { region: force, text: "F = 19.999999 N" },
  ]);
  const edge = trade.saveScenario("Edge", [
    { region: speed, text: "v = 3.75 m/s" },
  ]);
  const over = trade.saveScenario("Over", [
    { region: speed, text: "v = 4 m/s" },
  ]);
  const page = trade.state;
  const ids = [lower, "original", equal, edge, over];
  const goals = { x: speed, y: power, xMode: "min", yMode: "max" };
  assert.deepEqual(candidateMetrics(page), [
    { id: power, label: "P", unit: "kW", kind: "equation" },
    { id: force, label: "F", unit: "N", kind: "quantity" },
    { id: speed, label: "v", unit: "mm/s", kind: "quantity" },
  ]);
  const { points, frontier } = candidateTradeSpace(page, ids, goals);
  assert.deepEqual(frontier, ["original", equal, edge]);
  assert.equal(points[0].status, "dominated");
  assert.ok(["original", equal].includes(points[0].dominatedBy));
  assert.equal(points[1].active, true);
  assert.equal(points[2].x, 3000);
  assert.equal(points[3].y, 0.075);
  assert.equal(points[3].checks[0].binding, true);
  assert.equal(points[4].status, "failed");
  assert.equal(points[4].checks[0].margin, "5 W over");
  assert.equal(points[4].checks[0].binding, false);
  const reverse = candidateTradeSpace(page, ids, {
    ...goals,
    xMode: "max",
    yMode: "min",
  });
  assert.deepEqual(reverse.frontier, [edge, lower]);
  const trial = previewValues(page, [{ input: force, value: 25 }]);
  const live = candidateTradeSpace(page, ids, goals, trial);
  assert.deepEqual(live.frontier, ["trial"]);
  assert.equal(live.points[0].trial, true);
  assert.equal(live.points[4].dominatedBy, "trial");
  assert.equal(trade.state, page);
  for (const patch of [
    { x: limit },
    { x: power },
    { y: "missing" },
    { yMode: "target" },
  ])
    assert.throws(() => candidateTradeSpace(page, ids, { ...goals, ...patch }));
  for (const invalid of [[], [edge, edge], ["missing"]])
    assert.throws(() => candidateTradeSpace(page, invalid, goals));

  trade.write(limit, "P < 75 W");
  const strict = candidateTradeSpace(trade.state, [edge], goals);
  assert.deepEqual(strict.frontier, []);
  assert.equal(strict.points[0].checks[0].margin, "At excluded boundary");
  assert.equal(strict.points[0].checks[0].binding, true);
  const check = trade.create();
  trade.write(check, "P > missing");
  const missing = candidateTradeSpace(trade.state, ["original"], goals);
  assert.deepEqual(missing.frontier, []);
  assert.equal(missing.points[0].status, "unresolved");
  assert.ok(missing.points[0].checks[1].error);
} finally {
  trade.dispose();
}

// Stress candidates without snapping to the saved search grid. Named cases
// override the same assumption independently for each design and trial.
{
  const study = new RegionSession(original);
  try {
    study.write(speed, "v = 3000 mm/s");
    study.write(limit, "P < 75 W");
    study.setResultDisplayUnit(power, "kW");
    const ignored = study.create();
    assert.ok(study.write(ignored, "P > 200 W").ok);
    const plot = study.addPlot(power, speed);
    const alternate = study.saveScenario("Lower force", [
      { region: force, text: "F = 18 N" },
      { region: speed, text: "v = 2.5 m/s" },
    ]);
    const ids = ["original", alternate];
    const goals = { x: speed, y: power, xMode: "min", yMode: "max" };
    const settings = {
      variables: [{ id: speed, low: 2, high: 4, steps: 2 }],
      requirements: [limit],
      objective: { id: power, mode: "max" },
      cases: [
        { name: "High", inputs: { [force]: 25 } },
        { name: "Low", inputs: { [force]: 15 } },
      ],
    };
    assert.deepEqual(tradeStudies(study.state), []);
    setDesignSpace(study, plot, settings);
    const page = study.state;
    assert.deepEqual(tradeStudies(page), [
      {
        plot,
        label: "P vs v",
        requirements: [limit],
        cases: [
          { caseIndex: 0, name: "Nominal", inputs: {} },
          { caseIndex: 1, ...settings.cases[0] },
          { caseIndex: 2, ...settings.cases[1] },
        ],
      },
    ]);
    const trial = previewValues(page, [
      { input: speed, value: 2.875 },
      { input: force, value: 23 },
    ]);
    const run = (caseIndex, axes = goals) =>
      candidateTradeSpace(page, ids, axes, trial, { plot, caseIndex });
    const worksheet = candidateTradeSpace(page, ids, goals, trial);
    assert.deepEqual(worksheet.frontier, []);
    assert.equal(worksheet.points[0].checks.length, 2);
    assert.equal(worksheet.cases, undefined);
    const all = run("all");
    assert.deepEqual(all.scope, { plot, caseIndex: "all" });
    assert.deepEqual(
      all.cases.map((c) => [
        c.caseIndex,
        c.name,
        c.passed,
        c.failed,
        c.unresolved,
      ]),
      [
        [0, "Nominal", 3, 0, 0],
        [1, "High", 2, 1, 0],
        [2, "Low", 3, 0, 0],
      ],
    );
    assert.deepEqual(all.frontier, [alternate, "trial"]);
    assert.deepEqual(
      all.points.map((p) => p.x),
      [2875, 3000, 2500],
    );
    assert.deepEqual(
      all.points.map((p) => p.y),
      [0.043125, 0.045, 0.0375],
    );
    assert.equal(all.points[0].yCase, 2);
    assert.deepEqual(
      all.points[0].cases.map((c) => c.y),
      [0.066125, 0.071875, 0.043125],
    );
    assert.deepEqual(
      all.points[2].cases.map((c) => c.y),
      [0.045, 0.0625, 0.0375],
    );
    assert.equal(all.points[1].checks.length, 1);
    const strict = all.points[1].checks[0];
    assert.equal(strict.binding, true);
    assert.equal(strict.caseIndex, 1);
    assert.equal(strict.pass, false);
    assert.equal(strict.margin, "At excluded boundary");
    assert.equal(strict.marginValue, 0);
    assert.equal(strict.unit, "W");
    assert.equal(all.points[0].checks[0].marginValue, 3.125);
    assert.equal(all.points[0].checks[0].caseIndex, 1);
    assert.equal(all.points[1].status, "failed");
    assert.deepEqual(run(0).frontier, [alternate, "trial"]);
    assert.equal(run(0).points[1].dominatedBy, "trial");
    assert.equal(run(1).points[0].y, 0.071875);
    assert.equal(run("all", { ...goals, x: force }).points[0].xCase, 1);
    assert.equal(run("all", { ...goals, yMode: "min" }).points[0].yCase, 1);
    // An exact coordinate can sit outside the sampled grid, too.
    const low = previewValues(page, [{ input: speed, value: 1.75 }]);
    const single = candidateTradeSpace(page, ids, goals, low, {
      plot,
      caseIndex: 1,
    });
    assert.equal(single.points[0].x, 1750);
    assert.equal(single.points[0].y, 0.04375);
    // Changing only the displayed case does not solve all saved designs again.
    resetEvaluationWork();
    const repeat = candidateTradeSpace(page, ids, goals, undefined, {
      plot,
      caseIndex: 0,
    });
    assert.equal(evaluationWork().assignments, 0);
    assert.equal(repeat.points[1].checks[0].marginValue, 30);
    assert.equal(repeat.cases[1].passed, 1);
    assert.equal(repeat.cases[1].failed, 1);
    for (const invalid of [
      null,
      {},
      { plot: "gone", caseIndex: 0 },
      ...[undefined, "0", -1, 0.25, 3].map((caseIndex) => ({
        plot,
        caseIndex,
      })),
    ])
      assert.throws(
        () => candidateTradeSpace(page, ids, goals, trial, invalid),
        /plot|case/i,
      );
    assert.equal(study.state, page);
    const changed = {
      ...page,
      plots: page.plots.map((p) => ({
        ...p,
        study: {
          ...p.study,
          space: {
            ...p.study.space,
            dimensions: { ...p.study.space.dimensions, [force]: "wrong" },
          },
        },
      })),
    };
    assert.throws(
      () =>
        candidateTradeSpace(changed, ids, goals, undefined, {
          plot,
          caseIndex: 1,
        }),
      /dimensions/,
    );
    // Reuse Design Space budgets for exact candidates, independently of
    // the original sample count.
    const many = {
      ...page,
      active: "0",
      contexts: Array.from({ length: 3334 }, (_, i) => ({
        ...page.contexts[0],
        id: String(i),
      })),
    };
    assert.throws(
      () =>
        candidateTradeSpace(
          many,
          many.contexts.map((c) => c.id),
          goals,
          undefined,
          { plot, caseIndex: 0 },
        ),
      /budget/i,
    );
    const bad = study.saveScenario("Singular", [
      { region: force, text: "F = 25 N" },
    ]);
    const inverse = study.create();
    assert.ok(study.write(inverse, "inv = 1 / (F - 25 N)").ok);
    const divide = study.create();
    assert.ok(study.write(divide, "inv < 0 / N").ok);
    setDesignSpace(study, plot, { ...settings, requirements: [divide, limit] });
    const partial = candidateTradeSpace(
      study.state,
      ids,
      { ...goals, y: inverse },
      undefined,
      { plot, caseIndex: "all" },
    );
    assert.deepEqual(partial.frontier, []);
    assert.deepEqual(
      partial.points.map((p) => p.status),
      ["failed", "unresolved"],
    );
    assert.equal(partial.cases[1].unresolved, 1);
    assert.equal(partial.points[1].y, undefined);
    assert.match(partial.points[1].yError, /High/);
    assert.equal(partial.points[1].checks[0].caseIndex, 1);
    assert.ok(partial.points[1].checks[0].error);
    assert.equal(partial.points[1].checks[0].pass, undefined);
    // A singular saved design may resolve under a named case.
    const restored = candidateTradeSpace(
      study.state,
      [bad],
      { ...goals, y: inverse },
      undefined,
      { plot, caseIndex: 2 },
    );
    assert.deepEqual(restored.frontier, [bad]);
    assert.equal(restored.points[0].cases[0].y, undefined);
    assert.equal(restored.points[0].cases[2].pass, true);
    assert.equal(restored.points[0].y, -0.1);
  } finally {
    study.dispose();
  }
}

// Trial edits are atomic even if an earlier edit alone would not solve.
const trial = new RegionSession(original);
try {
  const inverse = trial.create();
  assert.equal(trial.write(inverse, "factor := 1 / (v - 4 m/s)").ok, true);
  const diff = trial.create();
  assert.equal(trial.write(diff, "ratio := 1 / (P - 90 W)").ok, true);
  trial.setArtifacts([
    makeArtifact(trial.state, power, "Plot P versus F from 5 to 50"),
    makeArtifact(trial.state, inverse, "Plot factor versus v from 1 to 3"),
  ]);
  const baseline = trial.state;
  const before = trial.capture();
  const changes = [
    proposeValue(baseline, force, 30),
    proposeValue(baseline, speed, 5),
  ];
  const [first, second] = changes;
  assert.equal(previewValues(baseline, []), baseline);
  assert.ok(project(previewValues(baseline, [first])).errors.has(diff));
  const joint = project(previewValues(baseline, changes));
  assert.equal(joint.solved.values.get("P").value, 150);
  assert.equal(joint.errors.size, 0);
  assert.equal(joint.solved.constraints.get(limit).pass, false);
  assert.equal(trial.state, baseline);
  assert.equal(trial.document, before.document);
  assert.throws(() => previewValues(baseline, [first, first]), /distinct/);
  assert.throws(
    () => previewValues(baseline, [{ input: power, value: 2 }]),
    /editable/,
  );
  assert.throws(
    () => previewValues(baseline, [{ input: force, value: Infinity }]),
    /resolved/,
  );

  const publications = [];
  trial.subscribe(() => publications.push(trial.state));
  applyTrial(
    trial,
    [proposeValue(baseline, force, 20), proposeValue(baseline, speed, 3)],
    false,
  );
  assert.equal(
    trial.document,
    before.document,
    "accepting the current point is a no-op",
  );
  for (const keep of [true, false]) {
    for (const [proposals, error] of [
      [[], /input/],
      [[first, first], /distinct/],
      [[first, { ...second, text: "v := 4 m/s" }], /match/],
      [[first, { ...second, key: "stale" }], /changed/],
      [[first, proposeValue(baseline, speed, 4)], /affected/],
    ]) {
      assert.throws(() => applyTrial(trial, proposals, keep), error);
      assert.equal(trial.document, before.document);
      assert.equal(trial.state, baseline);
      assert.equal(trial.artifacts, before.artifacts);
    }
  }
  assert.equal(publications.length, 0);
  assert.equal(applyTrial(trial, changes, false), undefined);
  assert.equal(publications.length, 1);
  assert.equal(project(trial.state).solved.values.get("P").value, 150);
  assert.equal(trial.state.active, "original");
  assert.throws(() => applyTrial(trial, changes, true), /changed/);
  trial.undo();
  assert.deepEqual(trial.state, baseline);
  trial.redo();
  assert.equal(project(trial.state).solved.values.get("P").value, 150);
  trial.undo();
  publications.length = 0;
  const branch = applyTrial(trial, changes, true);
  assert.equal(publications.length, 1);
  assert.equal(trial.state.active, branch);
  assert.equal(project(trial.state).solved.values.get("P").value, 150);
  assert.equal(
    project(trial.state, "original").solved.values.get("P").value,
    60,
  );
  for (const item of trial.artifacts) {
    assert.equal(item.compareContext, "original");
    assert.equal(item.comparing, true);
  }
  const kept = trial.state;
  assert.throws(() => applyTrial(trial, changes, false), /changed/);
  trial.undo();
  assert.deepEqual(trial.state, baseline);
  assert.deepEqual(trial.artifacts, before.artifacts);
  trial.redo();
  assert.deepEqual(trial.state, kept);
  const next = [proposeValue(kept, force, 10), proposeValue(kept, speed, 7)];
  applyTrial(trial, next, false);
  assert.equal(project(trial.state).solved.values.get("P").value, 70);
  assert.equal(
    project(trial.state, "original").solved.values.get("P").value,
    60,
  );
  trial.undo();
  assert.deepEqual(trial.state, kept);
  const nested = applyTrial(trial, next, true);
  assert.notEqual(nested, branch);
  assert.equal(project(trial.state, branch).solved.values.get("P").value, 150);
  assert.equal(project(trial.state, nested).solved.values.get("P").value, 70);
  assert.ok(trial.artifacts.every((item) => item.compareContext === branch));
  trial.undo();
  assert.deepEqual(trial.state, kept);
} finally {
  trial.dispose();
}
const proposal = proposeValue(original, force, 30);
assert.equal(
  proposeValue(original, force, 20).text,
  "F = 20 N",
  "opening Vary preserves the accepted definition exactly",
);
const preview = previewPage(original, proposal);
assert.equal(project(original).solved.values.get("P").value, 60);
assert.equal(project(preview).solved.values.get("P").value, 90);
assert.equal(project(original).solved.constraints.get(limit).pass, true);
assert.equal(project(preview).solved.constraints.get(limit).pass, false);
assert.equal(session.state, original);
const moved = new RegionSession(original);
moved.move(force, { x: 400, y: -250 });
assert.equal(
  project(previewPage(moved.state, proposal)).solved.values.get("P").value,
  90,
  "moving a representation preserves the same engineering proposal",
);
assert.deepEqual(moved.state.contexts, original.contexts);
moved.dispose();

assert.deepEqual(
  session.receipts
    .map((r) => r.values.P?.value)
    .filter(Boolean)
    .at(-1),
  60,
);
const id = session.branchValue(force, proposal.text);
assert.equal(session.state.active, id);
assert.equal(project(session.state).solved.values.get("P").value, 90);
assert.equal(
  project({ ...session.state, active: "original" }).solved.values.get("P")
    .value,
  60,
);
assert.equal(session.state.regions.find((r) => r.id === power).text, "P = F*v");
session.undo();
assert.deepEqual(
  session.state,
  original,
  "one Undo removes the alternative and restores the baseline",
);
assert.throws(() => session.branchValue(force, "F = 1 m"), /dimension/);
assert.equal(
  session.state,
  original,
  "invalid alternative publishes no partial context",
);

const reciprocal = add("R = 1/F");
const beforeInvalid = session.state;
assert.throws(
  () => session.branchValue(force, "F = 0 N"),
  /affected calculation/,
);
assert.equal(session.state, beforeInvalid);
assert.ok(project(session.state).solved.values.get("R"));
assert.equal(
  previewPage(session.state, proposal),
  session.state,
  "stale previews cannot apply after a model edit",
);
assert.equal(
  previewPage({ ...original, active: "other" }, proposal).active,
  "other",
);

const initial = project(original);
const range = variationRange(
  initial.statements.get(force),
  initial.solved.values.get("F"),
);
assert.equal(range.step, 0.2);
assert.equal(boundedValue(1000, range), range.high);
assert.equal(boundedValue(-1000, range), range.low);
for (const bad of [
  { ...range, step: 0 },
  { ...range, low: range.high },
  { ...range, high: Infinity },
])
  assert.throws(() => boundedValue(20, bad));
assert.throws(() => boundedValue(NaN, range));
const temperature = add("T = 20 degC");
const thermal = project(session.state);
const temperatureQ = thermal.solved.values.get("T");
assert.ok(temperatureQ?.absolute);
const warmer = proposeValue(session.state, temperature, temperatureQ.value + 5);
assert.equal(
  project(previewPage(session.state, warmer)).solved.values.get("T").value,
  298.15,
);
assert.equal(
  variationRange(thermal.statements.get(temperature), temperatureQ).step,
  0.2,
);

for (const [source, fine, expected, inBase] of [
  ["(250 mm)", false, "252 mm", 0.252],
  ["((250) mm) * s", true, "250.2 mm * s", 0.2502],
  ["-20 °C", false, "-19.8 °C", 273.15 - 19.8],
  ["0 °C", true, "0.001 °C", 273.15 + 0.001],
  ["0.0000001 m", false, "1.01e-7 m", 1.01e-7],
  ["1e308 m", false, "1.01e+308 m", 1.01e308],
]) {
  const input = add(`nudge := ${source}`);
  const baseline = session.state;
  const p = project(baseline);
  const q = p.solved.values.get("nudge");
  const scrub = worksheetScrub(p.statements.get(input), q);
  const value = scrub.nudge(q.value, scrub.step, 1, fine);
  const proposal = proposeValue(baseline, input, value);
  assert.equal(proposal.text, `nudge := ${expected}`);
  assert.equal(
    project(previewPage(baseline, proposal)).solved.values.get("nudge").value,
    inBase,
  );
  session.undo();
}
console.log(
  "Exploration: combined trials, affected comparisons, atomic Accept/Keep and Undo, invalid and stale recovery, finite bounds and affine units pass.",
);

// Vary preserves authored suffixes, including scaled inputs, in proposals without changing base-unit evaluation.
for (const [name, unit, base] of [
  ["voltage", "V", 1],
  ["distance", "mm", 0.001],
  ["rate", "kW", 1000],
]) {
  const input = add(`${name} := 12 ${unit}`);
  const next = proposeValue(session.state, input, 14 * base);
  assert.equal(next.text, `${name} := 14 ${unit}`);
  assert.equal(
    project(previewPage(session.state, next)).solved.values.get(name).value,
    14 * base,
  );
  assert.equal(project(session.state).solved.values.get(name).value, 12 * base);
}

// Compound labels must retain
// explicit unit meaning, including a symbol also used by a worksheet variable.
for (const unit of ["A*ohm", "1/(V*A)", "rad/s", "A*s", "min", "V*A", "°C"]) {
  const imported = new RegionSession();
  try {
    const area = imported.create();
    imported.write(area, "A := 50 m^2");
    const output = imported.create();
    imported.write(output, "result := measured");
    const data = imported.importData("vary.csv", "reading\n2", { x: 0, y: 0 });
    const input = imported.quantityFromCell(data, 0, 0, "measured", unit, {
      x: 0,
      y: 100,
    });
    const baseline = imported.state,
      original = project(baseline).solved.values.get("measured"),
      value = original.value + 1;
    assert.equal(
      canVaryInput(baseline, project(baseline), input, "standalone"),
      true,
    );
    assert.equal(canVaryInput(baseline, project(baseline), input), false);
    assert.throws(
      () => previewValues(baseline, [{ input, value }]),
      /editable/,
    );
    assert.equal(
      proposeValue(baseline, input, original.value).text,
      baseline.regions.find((r) => r.id === input).text,
    );
    const proposal = proposeValue(baseline, input, value),
      preview = project(previewPage(baseline, proposal));
    assert.equal(preview.errors.size, 0, unit);
    assert.equal(preview.kinds[input], "quantity", unit);
    for (const name of ["measured", "result"]) {
      const actual = preview.solved.values.get(name);
      assert.ok(Math.abs(actual.value - value) < 1e-12, unit);
      assert.deepEqual(actual.dimension, original.dimension, unit);
      assert.equal(!!actual.absolute, !!original.absolute, unit);
    }
    assert.equal(imported.state, baseline, "preview cannot publish");
    imported.branchValue(input, proposal.text);
    assert.ok(
      Math.abs(
        project(imported.state).solved.values.get("result").value - value,
      ) < 1e-12,
      unit,
    );
    assert.equal(
      project({ ...imported.state, active: "original" }).solved.values.get(
        "result",
      ).value,
      original.value,
      unit,
    );
    imported.undo();
    assert.deepEqual(imported.state, baseline, unit);
    imported.redo();
    assert.ok(
      Math.abs(
        project(imported.state).solved.values.get("result").value - value,
      ) < 1e-12,
      unit,
    );
    const decoded = await decodeWorkspace(archive(imported.native()));
    const reopened = new RegionSession(decoded.page);
    try {
      assert.ok(
        Math.abs(
          project(reopened.state).solved.values.get("result").value - value,
        ) < 1e-12,
        unit,
      );
      assert.equal(
        project({ ...reopened.state, active: "original" }).solved.values.get(
          "result",
        ).value,
        original.value,
        unit,
      );
    } finally {
      reopened.dispose();
    }
  } finally {
    imported.dispose();
  }
}
