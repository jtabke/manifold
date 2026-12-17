import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { createCanvasAssistant } from "../src/regions/assistant.ts";
import { assistantReviewChanges } from "../src/regions/assistantReview.ts";
import { archive, decodeWorkspace } from "../src/regions/artifacts.ts";
import { validateWorkspaceData } from "../src/regions/workspaceValidation.ts";
import { heater } from "./visualization-fixture.mjs";

const { session: s, id, power, current } = heater();
try {
  const currentCheck = s.create();
  s.write(currentCheck, "current <= 1.2 A");
  const ceiling = s.create();
  s.write(ceiling, "ceiling = 24 W");
  const powerCheck = s.state.regions.find((r) => r.text === "power <= 24 W").id;
  s.write(powerCheck, "power <= ceiling");
  const a = createCanvasAssistant(s);
  a.begin("space");
  const call = (name, args = {}) => a.tool("space", name, args);
  const inspect = (args = {}) =>
    call("inspect_canvas", { investigation: id, ...args }).investigation;
  const prepare = (...edits) =>
    call("prepare_edit", {
      explanation: "Review constrained operating points.",
      batch: { expectedDocumentId: s.document.id, edits },
    });
  const caps = call("capabilities");
  assert.match(caps.canvas.investigations.designSpace, /keepDesignPoint/);
  assert.match(caps.canvas.investigations.designSpace, /probe\.vsHeld/);
  assert.match(caps.canvas.investigations.designExplorer, /limits/);
  assert.match(caps.canvas.investigations.designExplorer, /passesAll/);
  for (const name of ["setDesignSpace", "keepDesignPoint", "createPlot"])
    assert.equal(
      caps.editSchema.properties.edits.items.oneOf.filter(
        (d) => d.properties.operation.const === name,
      ).length,
      1,
    );
  const d = inspect();
  assert.equal(d.designOptions.inputs.find((i) => i.id === ceiling).unit, "W");
  const surface = { ...d.suggested.surface, resolution: 5 };
  const setMap = (surface) =>
    prepare({ operation: "setInvestigation", source: id, study: { surface } });
  a.apply(setMap(surface).id);
  assert.equal(inspect().surface.summary.passed, 11);
  assert.deepEqual(inspect().surface.coverage, { included: 1, total: 2 });
  assert.throws(() => setMap({ ...surface, requirements: [power] }));
  a.apply(setMap({ ...surface, requirements: [powerCheck, currentCheck] }).id);
  assert.equal(inspect().surface.summary.passed, 6);
  assert.equal(inspect().surface.selected.pass, false);
  assert.equal(
    inspect().surface.selectedChecks.find((c) => c.id === currentCheck).pass,
    false,
  );
  a.apply(setMap({ ...surface, xRange: [16, 20] }).id);
  assert.match(inspect().keepInputs[0].text, /16 V/);
  const { dimensions, ...defaults } = d.suggested.space;
  const space = {
    ...defaults,
    variables: defaults.variables.map((v) => ({ ...v, steps: 5 })),
    cases: [{ name: "Reduced supply budget", inputs: { [ceiling]: 10 } }],
  };
  const edit = { operation: "setDesignSpace", plot: id, space };
  const before = s.state;
  const preview = call("inspect_canvas", {
    designSpace: { space, index: 4 },
    limit: 1,
  }).designSpace;
  assert.equal(preview.selected.pass, false);
  assert.equal(preview.best.value, 8);
  assert.equal(preview.items.length, 1);
  assert.throws(() =>
    call("inspect_canvas", { designSpace: { space, index: -1 } }),
  );
  assert.equal(s.state, before);
  for (const invalid of [
    { requirements: [power] },
    { constants: [ceiling] },
    { constants: [space.variables[0].id] },
    { selected: 25 },
    { objective: { id: power, mode: "target" } },
    { cases: [{ name: "case", inputs: { [space.variables[0].id]: 1 } }] },
    { script: "invalid" },
  ])
    assert.throws(() => prepare({ ...edit, space: { ...space, ...invalid } }));
  assert.match(caps.canvas.investigations.designSpace, /caseFrontiers/);
  assert.match(caps.canvas.investigations.designSpace, /diagnosis/);
  const schema = caps.editSchema.properties.edits.items.oneOf.find(
    (d) => d.properties.operation.const === "setDesignSpace",
  ).properties.space.anyOf[0].properties;
  for (const key of ["focus", "selection", "reference"]) assert.ok(schema[key]);
  assert(schema.focus.properties.view.enum.includes("linked"));
  assert(schema.focus.properties.check);
  assert.throws(() =>
    prepare({ ...edit, space: { ...space, focus: { view: "linked" } } }),
  );
  assert.equal(preview.diagnosis.index, 4);
  assert.ok(preview.diagnosis.blockers.length);
  assert.equal(preview.diagnosis.conflict, null);
  assert.ok(preview.diagnosis.nearestPassing.changes.length);
  const testTrial = call("inspect_canvas", {
    designSpace: {
      space: {
        ...space,
        cases: [
          ...space.cases,
          { name: "Try ceiling", inputs: { [ceiling]: 1 } },
        ],
        focus: { view: "map", caseIndex: 2 },
      },
    },
  }).designSpace;
  assert.equal(testTrial.cases[2].passed, 0);
  assert.ok(testTrial.diagnosis.conflict.rows.length > 0);
  assert.equal(testTrial.diagnosis.nearestPassing, null);
  assert.ok(testTrial.diagnosis.nearMiss);
  assert.equal(s.state, before);
  const uncertainty = {
    ranges: [{ id: ceiling, low: 4, high: 12 }],
    seed: 23,
    samples: 32,
  };
  const multi = {
    ...space,
    objectives: [{ id: current, mode: "min" }],
    uncertainty,
    selected: preview.best.index,
    reference: 4,
    selection: [0, 4, preview.best.index],
    focus: { view: "linked", caseIndex: 1, check: powerCheck },
  };
  const explore = (designExplorer, page = {}) =>
    call("inspect_canvas", { designExplorer, ...page }).designExplorer;
  const options = explore({ options: true });
  assert.deepEqual(options.designOptions, d.designOptions);
  assert.equal(explore({ options: power }).suggested.space.objective.id, power);
  assert(explore({ space: options.suggested.space }).summary.total > 0);
  const limits = { [power]: 6, [current]: 1 };
  const previewRequest = { space: multi, limits };
  const choices = explore(previewRequest, { limit: 1 });
  assert.deepEqual(choices.problem.space, multi);
  assert.deepEqual(
    choices.problem.goals[0].inputs,
    choices.problem.goals[1].inputs,
  );
  assert(choices.problem.goals[0].inputs.includes(space.variables[0].id));
  assert(
    choices.problem.requirements
      .find((r) => r.id === powerCheck)
      .inputs.includes(ceiling),
  );
  assert.deepEqual(
    choices.problem.assumptions.find((i) => i.id === ceiling).cases,
    [1],
  );
  assert.equal(choices.caseIndex, -1);
  assert.equal(choices.summary.passed, 3);
  assert.equal(choices.summary.excluded, 1);
  assert.equal(choices.summary.matched, 2);
  assert.equal(choices.summary.matchesAll, 2);
  assert.equal(choices.matches.items.length, 1);
  assert.equal(choices.frontier.pagination.hasMore, true);
  assert.equal(choices.selected.index, multi.selected);
  assert.equal(choices.selected.matches, true);
  assert.equal(choices.selected.cases[1].checks.length, 2);
  assert.equal(choices.group.items[0].index, multi.selection[0]);
  assert.equal(choices.reference.passesAll, false);
  assert.equal(choices.comparison.reference, multi.reference);
  const next = explore(previewRequest, { offset: 1, limit: 1 });
  assert.equal(next.matches.pagination.hasMore, false);
  assert.deepEqual(next.frontier.items[0].scores, [6.4, 0.8]);
  const blocked = explore({ space: multi, limits: { [power]: 9 } });
  assert.equal(blocked.summary.matched, 0);
  assert.equal(blocked.selected.matches, false);
  assert.equal(blocked.goals[0].relief, 8);
  assert.equal(blocked.nearMisses.pagination.total, 0);
  const infeasible = {
    ...multi,
    cases: [{ name: "Shutdown", inputs: { [ceiling]: 1 } }],
  };
  const misses = explore({ space: infeasible });
  assert.equal(misses.summary.passed, 0);
  assert.equal(misses.nearMisses.items[0].passesAll, false);
  assert(misses.diagnosis.conflict.rows.length > 0);
  const diagnostic = explore({ space: infeasible, caseIndex: 0 });
  assert.equal(diagnostic.summary.passed, 6);
  assert.equal(diagnostic.summary.passesAll, 0);
  assert.equal(diagnostic.summary.matchesAll, 0);
  assert.equal(diagnostic.matches.items[0].pass, true);
  assert.equal(diagnostic.matches.items[0].passesAll, false);
  assert.equal(explore({ space: infeasible, caseIndex: 1 }).summary.passed, 0);
  for (const invalid of [
    {},
    { options: false },
    { options: "unknown" },
    { options: true, limits },
    { options: true, space: multi },
    { plot: id },
    { space: multi, plot: id },
    { space: null },
    { space: { ...multi, selected: -1 } },
    { space: multi, limits: [] },
    { space: multi, limits: { [power]: "6" } },
    { space: multi, limits: { [ceiling]: 2 } },
    { space: multi, caseIndex: -2 },
    { space: multi, caseIndex: 2 },
    { space: multi, caseIndex: null },
    { space: multi, script: "invalid" },
  ])
    assert.throws(() => explore(invalid));
  assert.equal(s.state, before);
  const saveNew = prepare(
    {
      operation: "createPlot",
      ...choices.suggested.plot,
      as: "study",
    },
    {
      operation: "setDesignSpace",
      plot: "$study",
      space: choices.problem.space,
    },
    {
      operation: "keepDesignPoint",
      plot: "$study",
      index: choices.selected.index,
      name: "New study design",
    },
  );
  a.apply(saveNew.id);
  assert.equal(s.state.contexts.at(-1).label, "New study design");
  const created = explore({ plot: s.state.plots.at(-1).id });
  assert.equal(created.selected.index, choices.selected.index);
  assert.deepEqual(created.problem.space.focus, multi.focus);
  // Copying a plot setup leaves the new problem usable after the plot is detached.
  a.apply(
    prepare(
      {
        operation: "saveEngineeringProblem",
        name: "Heater trade",
        space: created.problem.space,
        limits,
      },
      { operation: "setDesignSpace", plot: created.plot, space: null },
    ).id,
  );
  const [copied] = call("inspect_canvas", { problems: true }).problems.items;
  assert.deepEqual(copied.space, created.problem.space);
  assert.deepEqual(explore({ problem: copied.id }).limits, limits);
  assert.throws(() => explore({ plot: created.plot }));
  s.undo();
  s.undo();
  assert.deepEqual(s.state, before);
  for (const patch of [
    { reference: 25 },
    { reference: -1 },
    { selection: [0, 0] },
    { selection: [-1] },
    { selection: [25] },
    { selection: null },
    { selection: [1.5] },
    { focus: { view: "bogus" } },
    { focus: { view: "map", caseIndex: 2 } },
    { focus: { view: "map", caseIndex: -1 } },
    { focus: { view: "map", script: "bad" } },
    { focus: { view: "linked", check: power } },
    { focus: { view: "tradeoffs", check: powerCheck } },
    {
      focus: { view: "linked", check: currentCheck },
      requirements: [powerCheck],
    },
    { objectives: [] },
    { objectives: [multi.objective] },
    { objectives: [{ id: current, mode: "target" }] },
    { uncertainty: { ...uncertainty, seed: -1 } },
    {
      uncertainty: {
        ...uncertainty,
        ranges: [{ id: current, low: 1, high: 2 }],
      },
    },
    { variables: [{ ...space.variables[0], samples: [0, 1] }] },
  ])
    assert.throws(() => prepare({ ...edit, space: { ...multi, ...patch } }));
  const comparison = call("inspect_canvas", {
    designSpace: { space: multi },
    limit: 1,
  }).designSpace;
  assert.equal(comparison.frontier[0].scores.length, 2);
  assert.equal(comparison.frontierPagination.hasMore, true);
  assert.equal(comparison.caseFrontiers.length, 2);
  assert.equal(comparison.caseFrontiers[0].items[0].passesAll, false);
  assert.equal(comparison.uncertainty.passed, 16);
  assert.equal(s.state, before);
  assert.equal(comparison.selection.total, 3);
  assert.equal(comparison.comparison.reference, 4);
  assert.equal(comparison.comparison.selected, preview.best.index);
  assert.equal(comparison.comparison.selectedPass, true);
  const probe = (options) =>
    call("inspect_canvas", {
      designSpace: { space: multi, ...options },
      offset: 4,
      limit: 1,
    }).designSpace;
  const nominal = probe({ index: 4, caseIndex: 0 });
  assert.equal(nominal.probe.heldIndex, multi.selected);
  assert.equal(nominal.probe.index, 4);
  assert.equal(nominal.probe.caseIndex, 0);
  assert.equal(nominal.probe.summary.passed, 6);
  assert.equal(
    nominal.probe.selection.passed,
    nominal.selection.cases[0].passed,
  );
  assert.equal(nominal.probe.vsHeld.reference, multi.selected);
  assert.equal(nominal.probe.vsHeld.selected, 4);
  assert.equal(nominal.comparison.reference, multi.reference);
  assert.deepEqual(nominal.probe.check, nominal.items[0].check);
  assert.deepEqual(
    nominal.probe.check,
    nominal.selected.cases[0].checks.find((c) => c.id === powerCheck),
  );
  assert.equal(
    nominal.probe.vsHeld.cases[0].margins.find((c) => c.id === powerCheck)
      .delta,
    nominal.probe.check.margin -
      comparison.selected.cases[0].checks.find((c) => c.id === powerCheck)
        .margin,
  );
  assert.equal(comparison.probe.caseIndex, 1);
  assert.equal(comparison.probe.vsHeld, null);
  const all = probe({ caseIndex: "all" });
  assert.deepEqual(all.probe.summary, comparison.summary);
  assert.equal(all.probe.selection.passed, comparison.selection.passed);
  assert.equal(all.probe.check.margin, 2);
  for (const invalid of [
    { caseIndex: -1 },
    { caseIndex: null },
    { caseIndex: "0" },
    { caseIndex: 2 },
    { index: 25 },
    { index: null },
    { index: 1.5 },
    { unknown: 1 },
  ])
    assert.throws(() => probe(invalid));
  assert.equal(s.state, before);
  const { variables, selected, reference, selection, total } =
    comparison.refinements.local;
  const refined = prepare({
    ...edit,
    space: { ...multi, variables, selected, reference, selection },
  });
  assert.ok(
    assistantReviewChanges(refined).some((c) =>
      c.after.includes("Uniform uncertainty"),
    ),
  );
  a.apply(refined.id);
  const saved = inspect();
  const explored = explore({ plot: id, limits });
  assert.throws(() => explore({ plot: id, adaptive: { budget: 8 } }));
  assert.deepEqual(explored.problem.space, saved.study.space);
  const matches = explored.matches.items.map((p) => p.index);
  assert(matches.length > 1);
  const selectionEdit = prepare({
    ...edit,
    space: {
      ...explored.problem.space,
      selected: matches[0],
      reference: matches[1],
      selection: matches,
    },
  });
  a.apply(selectionEdit.id);
  const pinned = explore({ plot: id });
  assert.deepEqual(pinned.problem.space.selection, matches);
  assert.equal(pinned.comparison.selected, matches[0]);
  assert.equal(pinned.comparison.reference, matches[1]);
  assert.deepEqual(pinned.limits, {});
  const nominalOnly = explore({ plot: id, caseIndex: 0 }).matches.items.find(
    (p) => !p.passesAll,
  );
  assert(nominalOnly);
  assert.throws(() =>
    prepare({
      operation: "keepDesignPoint",
      name: "Unsafe",
      plot: id,
      index: nominalOnly.index,
    }),
  );
  s.undo();
  assert.deepEqual(explore({ plot: id }).problem.space, saved.study.space);
  assert.equal(saved.space.summary.total, total);
  assert.equal(saved.space.uncertainty.index, selected);
  assert.deepEqual(saved.space.comparison.inputs, comparison.comparison.inputs);
  assert.deepEqual(saved.space.selection.inputs, comparison.selection.inputs);
  assert.deepEqual(saved.study.space.focus, multi.focus);
  assert.deepEqual(saved.space.probe.check, comparison.probe.check);
  const switched = prepare({
    ...edit,
    space: {
      ...saved.study.space,
      focus: { view: "map", caseIndex: 0, check: currentCheck },
    },
  });
  const review = assistantReviewChanges(
    switched,
    (id) => s.state.regions.find((r) => r.id === id)?.text,
  ).find((c) => c.kind === "plot");
  assert.match(
    review.before,
    /linked · Reduced supply budget · margin power <= ceiling/,
  );
  assert.match(review.after, /map · nominal · margin current <= 1.2 A/);
  assert.deepEqual(inspect().study.space.focus, multi.focus);
  assert.deepEqual(saved.space.selected.inputs, comparison.selected.inputs);
  assert.deepEqual(
    saved.space.uncertainty.objectives,
    comparison.uncertainty.objectives,
  );
  const stored = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(stored.plots[0].study.space, saved.study.space);
  s.undo();
  assert.deepEqual(s.state, before);
  const proposal = prepare(edit);
  assert.ok(
    assistantReviewChanges(proposal).some((c) =>
      c.after.includes("Design space"),
    ),
  );
  assert.deepEqual(s.state, before);
  a.apply(proposal.id);
  const view = inspect({ offset: 0, limit: 2 });
  assert.equal(view.space.summary.total, 25);
  assert.equal(view.space.items.length, 2);
  assert.equal(view.space.best.value, 8);
  assert.equal(view.space.best.cases[1].checks.length, 2);
  assert.deepEqual(view.study.surface.xRange, [16, 20]);
  assert.ok(view.study.space.dimensions[power]);
  const keep = {
    operation: "keepDesignPoint",
    name: "Feasible",
    plot: id,
    index: view.space.best.index,
  };
  assert.throws(() => prepare({ ...keep, index: 4 }));
  assert.throws(() => prepare({ ...keep, inputs: {} }));
  assert.throws(() =>
    prepare(
      { operation: "updateEquation", region: ceiling, text: "ceiling = 1 W" },
      keep,
    ),
  );
  const old = s.state;
  a.apply(prepare(keep).id);
  assert.equal(s.state.active, "original");
  assert.equal(s.state.contexts.at(-1).label, "Feasible");
  s.undo();
  assert.deepEqual(s.state, old);
  const pin = {
    operation: "pinDesignSpace",
    plot: id,
    readings: [power, powerCheck],
  };
  assert.throws(() => prepare({ ...pin, readings: [power, power] }));
  a.apply(prepare(pin).id);
  const viewRegion = s.state.regions.find((r) => r.liveView);
  assert.equal(
    call("inspect_canvas", {
      liveView: { id: viewRegion.id, panel: viewRegion.liveView.panels[0].id },
    }).liveView.inspect.args.investigation,
    id,
  );
  s.undo();
  const restored = (await decodeWorkspace(archive(s.native()))).page;
  assert.deepEqual(restored.plots[0].study.space, view.study.space);
  const broken = structuredClone(restored);
  broken.plots[0].study.space.variables[0].id = "missing";
  assert.throws(() => validateWorkspaceData(broken, []));
} finally {
  s.dispose();
}
console.log(
  "Design space discovery, map coverage, clamped probe, ranking, atomic scenario and reload passed.",
);

// A named problem can be created and solved without a plot. All references,
// including score limits keyed by goal ID, use the same batch aliases.
{
  const session = new RegionSession();
  const assistant = createCanvasAssistant(session);
  assistant.begin("problem");
  try {
    const call = (name, args = {}) => assistant.tool("problem", name, args);
    const inspect = (args) => call("inspect_canvas", args);
    const list = (opts = {}) => inspect({ problems: true, ...opts }).problems;
    const explore = (designExplorer) =>
      inspect({ designExplorer }).designExplorer;
    const prepare = (...edits) =>
      call("prepare_edit", {
        explanation: "Compare constrained areas.",
        batch: { expectedDocumentId: session.document.id, edits },
      });
    const caps = call("capabilities");
    assert.match(caps.canvas.investigations.problems, /saveEngineeringProblem/);
    assert.match(caps.canvas.investigations.designExplorer, /adaptive/);
    assert.match(
      caps.canvas.investigations.designExplorer,
      /adaptive.improvements/,
    );
    assert.match(caps.canvas.investigations.designExplorer, /adaptive.levers/);
    assert.match(caps.canvas.investigations.problems, /keepProblemDesign/);
    for (const name of [
      "saveEngineeringProblem",
      "removeEngineeringProblem",
      "keepDesignPoint",
      "keepProblemDesign",
    ]) {
      assert.equal(
        caps.editSchema.properties.edits.items.oneOf.filter(
          (op) => op.properties.operation.const === name,
        ).length,
        1,
      );
    }
    assert.deepEqual(list().items, []);
    const create = (as, text) => ({ operation: "createEquation", as, text });
    const make = {
      operation: "saveEngineeringProblem",
      name: "Area trade",
      as: "study",
      space: {
        variables: [{ id: "$width", low: 1, high: 3, steps: 3 }],
        objective: { id: "$area", mode: "max" },
        cases: [{ name: "Reduced", inputs: { $cap: 4 } }],
        requirements: ["$check"],
        focus: { view: "map", caseIndex: 0 },
        selected: 1,
      },
      limits: { $area: 5 },
    };
    const keep = {
      operation: "keepDesignPoint",
      name: "Two metres",
      problem: "$study",
      index: 1,
    };
    const exact = {
      operation: "keepProblemDesign",
      problem: "$study",
      inputs: { $width: 1.5 },
      name: "Between grid samples",
    };
    const before = session.state;
    const batch = prepare(
      create("width", "width = 1 m"),
      create("cap", "cap = 9 m^2"),
      create("area", "area = width^2"),
      create("check", "area <= cap"),
      make,
      exact,
      keep,
    );
    const change = assistantReviewChanges(batch).find(
      (c) => c.kind === "engineering problem",
    );
    assert.equal(change.label, "Area trade");
    assert.match(change.after, /area 5/);
    assert.equal(session.state, before);
    assistant.apply(batch.id);
    const [item] = list().items;
    assert.equal(item.status, "ready");
    assert.equal(item.id, change.id);
    assert.equal(session.state.plots.length, 0);
    assert.equal(session.state.contexts.at(-2).label, exact.name);
    assert.equal(session.state.contexts.at(-1).label, "Two metres");
    const { id: problem, space, limits } = item;
    const area = space.objective.id;
    const width = space.variables[0].id;
    const check = space.requirements[0];
    assert.deepEqual(limits, { [area]: 5 });
    const saved = explore({ problem });
    assert.deepEqual(saved.savedProblem, { id: problem, name: "Area trade" });
    assert.equal(saved.caseIndex, 0);
    assert.deepEqual(saved.limits, limits);
    assert.equal(saved.summary.matched, 1);
    assert.equal(saved.summary.matchesAll, 0);
    assert.equal(saved.baseline.pass, true);
    assert.deepEqual(saved.baseline.outsideBounds, []);
    assert.equal(saved.baseline.cases.length, 2);
    assert.deepEqual(explore({ space }).baseline, saved.baseline);
    // A wider problem remains inspectable without requesting the entire grid.
    const oversized = {
      ...space,
      variables: [{ ...space.variables[0], low: 2, steps: 5500 }],
    };
    const preview = explore({ space: oversized });
    assert.match(preview.gridIssue, /11000 evaluations/);
    assert.equal(preview.summary, undefined);
    assert.equal(preview.selected, undefined);
    assert.deepEqual(preview.baseline.inputs, { [width]: 1 });
    assert.deepEqual(preview.baseline.outsideBounds, [width]);
    assert.deepEqual(preview.baseline.scores, [1]);
    assistant.apply(
      prepare({
        operation: make.operation,
        name: "Wide",
        space: oversized,
        limits,
      }).id,
    );
    const big = list().items.find((p) => p.name === "Wide");
    assert.equal(big.status, "ready");
    assert.equal(big.gridIssue, preview.gridIssue);
    const large = explore({ problem: big.id });
    assert.deepEqual(large.baseline, preview.baseline);
    assert.deepEqual(large.limits, limits);
    assert.equal(large.caseIndex, 0);
    assert.equal(large.gridIssue, preview.gridIssue);
    assert.equal(large.matches, undefined);
    // A saved grid index is never a sample index. The adaptive preview has
    // its own selection and uses the same case scope and score defaults.
    const adaptive = {
      budget: 16,
      selected: 3,
      reference: 0,
      selection: [3, 5],
    };
    const query = { problem: big.id, adaptive };
    const sparse = explore(query);
    assert.equal(big.adaptiveMaximum, 5000);
    assert.equal(sparse.adaptive.maximum, big.adaptiveMaximum);
    const leader = explore({
      problem: big.id,
      adaptive: { budget: 16 },
      limits: {},
      caseIndex: -1,
    }).goals[0].bestMatch;
    assert(leader);
    const picked = explore({
      problem: big.id,
      adaptive: { budget: 16, selected: leader.index },
      limits: {},
      caseIndex: -1,
    }).selected;
    assert.equal(picked.scores[0], leader.score);
    assert(picked.passesAll);
    assert.equal(sparse.adaptive.evaluations, 32);
    assert.equal(sparse.summary.total, 16);
    const [axis] = sparse.adaptive.coverage;
    assert.equal(axis.id, width);
    assert.equal(axis.distinct, sparse.summary.total);
    assert(axis.gap.low >= 2 && axis.gap.high <= 3);
    assert(sparse.adaptive.boundary > 0);
    assert.equal(sparse.boundary.pagination.total, sparse.adaptive.boundary);
    assert.deepEqual(
      sparse.boundary.items,
      sparse.samples.items.filter((p) => p.origin === "boundary"),
    );
    assert.equal(sparse.caseIndex, 0);
    assert.deepEqual(sparse.limits, limits);
    assert.deepEqual(sparse.savedProblem, large.savedProblem);
    assert.deepEqual(sparse.problem.space, large.problem.space);
    assert.equal(sparse.selected.index, 3);
    assert.equal(sparse.selected.cases.length, 2);
    assert.equal(sparse.reference.index, 0);
    assert.deepEqual(
      sparse.group.items.map((row) => row.index),
      [3, 5],
    );
    assert.equal(sparse.samples.items[3].origin, sparse.selected.origin);
    assert(sparse.selected.origin);
    const paged = inspect({ designExplorer: query, offset: 3, limit: 1 })
      .designExplorer.samples;
    assert.deepEqual(paged.items, [sparse.samples.items[3]]);
    assert.equal(paged.pagination.total, 16);
    assert.equal(paged.pagination.hasMore, true);
    const oneCase = sparse.matches.items.find((row) => !row.passesAll);
    assert(oneCase);
    assert.throws(() =>
      prepare({
        ...exact,
        inputs: oneCase.inputs,
        problem: big.id,
        name: "Nominal only",
      }),
    );
    const more = explore({
      space: oversized,
      adaptive: { budget: 32 },
      caseIndex: -1,
      limits: {},
    });
    assert.deepEqual(
      more.samples.items.slice(0, 16).map((p) => p.inputs),
      sparse.samples.items.map((p) => p.inputs),
    );
    assert.equal(more.caseIndex, -1);
    assert.deepEqual(more.limits, {});
    assert.deepEqual(explore({ problem: big.id }), large);
    for (const bad of [
      null,
      {},
      { budget: 0 },
      { budget: 1.5 },
      { budget: big.adaptiveMaximum + 1 },
      { budget: 8, index: 1 },
      { budget: 8, selected: 8 },
      { budget: 8, reference: -1 },
      { budget: 8, selection: [2, 2] },
    ]) {
      assert.throws(() => explore({ ...query, adaptive: bad }));
    }
    assert.throws(() => explore({ options: true, adaptive }));
    assert.throws(() => explore({ problem: big.id, limits: { [width]: 3 } }));
    assert.throws(() => explore({ problem: big.id, caseIndex: 2 }));
    assert.throws(
      () => prepare({ ...keep, problem: big.id, name: "Big point" }),
      /11000 evaluations/,
    );
    assert.throws(
      () => inspect({ designSpace: { space: oversized, index: 1 } }),
      /11000 evaluations/,
    );
    session.undo();
    const sample = explore({
      problem,
      adaptive: { budget: 16 },
      caseIndex: -1,
      limits: {},
    }).samples.items.find(
      ({ inputs, passesAll }) =>
        passesAll && inputs[width] > 1 && inputs[width] < 2,
    );
    assert(sample);
    const offGrid = {
      ...exact,
      problem,
      inputs: sample.inputs,
      name: "Adaptive candidate",
    };
    const prior = session.state;
    // A passing sample can stop being feasible in the staged worksheet.
    assert.throws(() =>
      prepare(
        {
          operation: "updateEquation",
          region: area,
          text: "area = 10 * width^2",
        },
        offGrid,
      ),
    );
    const proposed = prepare(offGrid);
    const scenario = assistantReviewChanges(proposed).find(
      (c) => c.kind === "scenario",
    );
    assert.equal(scenario.label, offGrid.name);
    assert.match(scenario.after, /width/);
    assert.equal(session.state, prior);
    assistant.apply(proposed.id);
    assert.equal(session.state.contexts.at(-1).label, offGrid.name);
    assert.equal(session.state.active, prior.active);
    assert.deepEqual(explore({ problem }), saved);
    session.undo();
    assert.deepEqual(session.state, prior);
    for (const bad of [
      { inputs: {} },
      { inputs: [] },
      { inputs: { [width]: 0 } },
      { inputs: { [width]: "1.5" } },
      { inputs: { [width]: 1, [area]: 1 } },
      { inputs: { [width]: 3 } },
      { index: 0 },
      { problem: "missing" },
      { problem: "$unknown" },
    ]) {
      assert.throws(() => prepare({ ...offGrid, ...bad }));
    }
    assert.deepEqual(session.state, prior);
    assert.equal(explore({ problem, caseIndex: -1 }).summary.matched, 0);
    assert.equal(explore({ problem, limits: {} }).summary.matched, 3);
    assert.equal(explore({ problem }).summary.matched, 1);
    // Stress is opt-in for inspection and Keep, even on a saved problem.
    assert.match(caps.canvas.investigations.problems, /stressMaximum/);
    const stress = {
      samples: 4,
      seed: 12,
      corners: true,
      ranges: [{ input: width, low: -0.1, high: 0.1, unit: "m" }],
    };
    const plan = {
      operation: "saveEngineeringProblem",
      id: problem,
      name: item.name,
      space,
      limits,
    };
    const stressed = {
      problem,
      adaptive: { budget: 8, stress: true },
      caseIndex: -1,
      limits: {},
    };
    const hold = { ...offGrid, stress: true, inputs: { [width]: 1.5 } };
    assert.throws(() => explore(stressed), /stress/);
    assert.throws(() => prepare(hold));
    assert.throws(() => prepare({ ...plan, stress: { ...stress, seed: -1 } }));
    const stressProposal = prepare({ ...plan, stress });
    const stressReview = assistantReviewChanges(stressProposal, (id) =>
      id === width ? "width" : undefined,
    ).find((c) => c.kind === "engineering problem");
    assert.equal(stressReview.before, "No stress plan");
    assert.match(stressReview.after, /Stress 4 draws, seed 12, with corners/);
    assert.match(stressReview.after, /width Δ -0.1 to 0.1 m/);
    assistant.apply(stressProposal.id);
    const [configured] = list().items;
    assert.deepEqual(configured.stress, stress);
    assert.equal(configured.stressMaximum, Math.floor(100000 / 14));
    // Live previews always test every case, even with a saved nominal focus.
    assert.match(
      caps.canvas.investigations.designExplorer,
      /attention.liveDesign/,
    );
    assert.equal(
      caps.canvas.investigations.liveRequestSchema.additionalProperties,
      false,
    );
    // Fixed drivers still participate in the equations, without becoming
    // trial inputs. Replacing the inferred list can release gravity.
    const conversion = prepare(
      create("gravity", "gravity = 9.81 m/s^2"),
      create("speedSquared", "speedSquared = 2*gravity*width"),
    );
    assistant.apply(conversion.id);
    const { designOptions } = explore({ options: true });
    const gravity = designOptions.inputs.find(
      (item) => item.name === "gravity",
    ).id;
    const speed = designOptions.outputs.find(
      (item) => item.name === "speedSquared",
    ).id;
    const probe = (sourceOptions) =>
      explore({
        source: speed,
        live: true,
        ...(sourceOptions === undefined ? {} : { sourceOptions }),
      });
    const automatic = probe();
    assert.deepEqual(automatic.inferredProblem.space.constants, [gravity]);
    assert.deepEqual(automatic.liveRequest.inputs, { [width]: 1 });
    assert.deepEqual(probe({ fixed: [] }).liveRequest.inputs, {
      [width]: 1,
      [gravity]: 9.81,
    });
    assert.deepEqual(probe({ fixed: [width] }).liveRequest.inputs, {
      [gravity]: 9.81,
    });
    for (const bad of [
      { fixed: null },
      { fixed: [gravity, gravity] },
      { fixed: [gravity, width] },
      { fixed: [area] },
      { fixed: [gravity], ranges: [{ id: gravity, low: 9, high: 10 }] },
    ])
      assert.throws(() => probe(bad));
    session.undo();
    const beforeSource = session.state;
    assert.match(caps.canvas.investigations.designExplorer, /inferredProblem/);
    assert.equal(
      caps.canvas.investigations.liveSourceOptionsSchema.additionalProperties,
      false,
    );
    const sourceQuery = {
      source: area,
      sourceOptions: {
        modes: [{ id: area, mode: "min" }],
        ranges: [{ id: width, low: 0.5, high: 2 }],
      },
    };
    const inferred = explore({ ...sourceQuery, live: true });
    assert.match(caps.canvas.investigations.designExplorer, /discovery:true/);
    assert.equal(inferred.source, area);
    assert.deepEqual(inferred.relatedStudies[0], {
      id: problem,
      name: item.name,
      objective: area,
      cases: 2,
      deviations: 1,
      target: limits[area],
    });
    const draftScan = explore({
      ...sourceQuery,
      live: inferred.liveRequest,
      discovery: true,
    });
    assert.deepEqual(draftScan.relatedStudies, inferred.relatedStudies);
    assert.equal(draftScan.relatedPreview.problem, problem);
    assert.deepEqual(
      draftScan.relatedPreview.live.inputs,
      inferred.liveRequest.inputs,
    );
    assert.equal(draftScan.relatedPreview.live.stress, true);
    assert.deepEqual(draftScan.relatedPreview.live.limits, limits);
    assert.equal(explore(draftScan.relatedPreview).live.point.cases.length, 2);
    assert.deepEqual(
      draftScan.discovery.current.scores,
      draftScan.live.point.scores,
    );
    const finding = draftScan.discovery.improvements[0];
    assert(finding.score < draftScan.discovery.current.score);
    assert.deepEqual(
      explore({
        ...sourceQuery,
        live: { ...inferred.liveRequest, inputs: finding.inputs },
      }).live.point.scores,
      finding.scores,
    );
    assert.equal(inferred.savedProblem, undefined);
    assert.equal(inferred.inferredProblem.id, undefined);
    assert.deepEqual(inferred.inferredProblem.space.objective, {
      id: area,
      mode: "min",
    });
    assert.deepEqual(inferred.inferredProblem.space.requirements, [check]);
    assert.equal(inferred.liveRequest.stress, false);
    assert.equal(inferred.liveRequest.objective, area);
    assert(inferred.adaptiveMaximum >= inferred.liveRequest.budget);
    assert.equal(
      explore({ source: width, live: true }).liveRequest.objective,
      area,
    );
    const sourceRequest = {
      ...inferred.liveRequest,
      free: [width],
      limits: { [area]: 0.5 },
    };
    const { live: result, relatedPreview } = explore({
      ...sourceQuery,
      live: sourceRequest,
    });
    assert.match(relatedPreview.issue, /does not fit/);
    assert.equal(relatedPreview.live, undefined);
    assert.equal(result.match, true);
    assert.deepEqual(result.point.inputs, { [width]: 0.5 });
    assert.deepEqual(result.point.scores, [0.25]);
    for (const bad of [
      { source: area },
      { source: "missing", live: true },
      { ...sourceQuery, live: true, discovery: true },
      { ...sourceQuery, live: sourceRequest, discovery: {} },
      { problem, discovery: true },
      { problem, live: sourceRequest, discovery: false },
      { problem, live: true, discovery: true },
      { source: area, problem, live: true },
      { source: area, live: true, caseIndex: 0 },
      { problem, sourceOptions: {}, live: true },
      { source: area, sourceOptions: { mode: "max" }, live: true },
      {
        source: area,
        sourceOptions: { ranges: [{ id: width, low: 1, high: 1 }] },
        live: true,
      },
      {
        source: area,
        sourceOptions: { modes: [{ id: width, mode: "min" }] },
        live: true,
      },
      { ...sourceQuery, live: { ...sourceRequest, free: [area] } },
      { ...sourceQuery, live: { ...sourceRequest, stress: true } },
    ])
      assert.throws(() => explore(bad));
    const saveTrial = (inputs) =>
      prepare(
        {
          operation: "saveEngineeringProblem",
          name: "Smallest",
          as: "trial",
          space: inferred.inferredProblem.space,
          limits: sourceRequest.limits,
        },
        {
          operation: "keepProblemDesign",
          name: "Narrow",
          problem: "$trial",
          inputs,
          stress: sourceRequest.stress,
        },
      );
    assert.throws(() => saveTrial({ [width]: 4 }));
    const proposalTrial = saveTrial(result.point.inputs);
    assert.equal(session.state, beforeSource);
    assistant.apply(proposalTrial.id);
    const trialProblem = session.state.problems.at(-1);
    assert.notEqual(trialProblem.id, area);
    assert.deepEqual(trialProblem.limits, sourceRequest.limits);
    assert.equal(trialProblem.space.variables[0].low, 0.5);
    assert.equal(session.state.contexts.at(-1).label, "Narrow");
    assert.match(session.state.contexts.at(-1).overrides[width], /0\.5 m/);
    session.undo();
    assert.deepEqual(session.state, beforeSource);
    const beforeLive = session.state;
    const { liveRequest } = explore({ problem, live: true });
    assert.deepEqual(liveRequest, {
      inputs: { [width]: 1 },
      free: [],
      objective: area,
      limits,
      stress: true,
      budget: 64,
    });
    const replay = (live) => explore({ problem, live }).live;
    const held = replay(liveRequest);
    assert.equal(held.evaluations, 1);
    assert.equal(held.match, false);
    assert.equal(held.point.cases.length, 2);
    assert.equal(held.point.stress.corners.passed, 2);
    const scan = explore({ problem, live: liveRequest, discovery: true });
    assert.match(
      caps.canvas.investigations.designExplorer,
      /exploration.overrides/,
    );
    assert.equal(scan.exploration.bounds[0].id, width);
    assert.equal(scan.exploration.bounds[0].edge, "low");
    assert.equal(scan.exploration.overrides[0].name, "cap");
    assert.deepEqual(scan.exploration.overrides[0].cases, [
      { index: 1, value: 4 },
    ]);
    assert.deepEqual(scan.live, held);
    assert.equal(scan.discovery.current.match, false);
    assert.deepEqual(scan.discovery.current.scores, held.point.scores);
    assert.deepEqual(scan.discovery.tested, [width]);
    assert.deepEqual(
      scan.omittedInputs,
      [],
      "case overrides are not proposed for release",
    );
    assert.match(caps.canvas.investigations.designExplorer, /omittedInputs/);
    assert.equal(session.state, beforeLive);
    const solve = { ...liveRequest, free: [width], limits: { [area]: 2 } };
    const better = replay(solve);
    assert.equal(better.match, true);
    assert(better.point.scores[0] > held.point.scores[0]);
    assert(better.point.inputs[width] <= 1.9);
    const riskScan = explore({ problem, live: solve, discovery: true });
    assert.deepEqual(riskScan.live, better);
    const [risk] = riskScan.discovery.risks;
    assert.equal(risk.id, width);
    for (const [point, match] of [
      [risk.inside, true],
      [risk.outside, false],
    ]) {
      const direct = replay({ ...solve, inputs: point.inputs, free: [] });
      assert.equal(direct.match, match);
      assert.deepEqual(direct.point.scores, point.scores);
    }
    assert.equal(session.state, beforeLive);
    assert.deepEqual(
      replay({ ...liveRequest, inputs: better.point.inputs }).point.scores,
      better.point.scores,
    );
    assert.equal(
      replay({ ...liveRequest, inputs: better.point.inputs }).match,
      false,
    );
    for (const bad of [
      null,
      false,
      {},
      { ...solve, free: [area] },
      { ...solve, free: [width, width] },
      { ...solve, inputs: {} },
      { ...solve, inputs: { [width]: 5 } },
      { ...solve, budget: configured.stressMaximum + 1 },
      { ...solve, extra: true },
      { ...solve, stress: 1 },
      { ...solve, objective: width },
      { ...solve, limits: { [width]: 1 } },
    ]) {
      assert.throws(() => explore({ problem, live: bad }));
    }
    for (const invalid of [
      { space, live: true },
      { problem, caseIndex: 0, live: solve },
      { problem, live: true, limits },
      { problem, live: solve, adaptive: { budget: 5 } },
    ])
      assert.throws(() => explore(invalid));
    assert.equal(session.state, beforeLive);
    const keepLive = prepare({
      ...hold,
      name: "Live trial",
      inputs: better.point.inputs,
    });
    assert.equal(session.state, beforeLive);
    assistant.apply(keepLive.id);
    assert.equal(session.state.contexts.at(-1).label, "Live trial");
    assert.equal(session.state.active, beforeLive.active);
    assert.deepEqual(session.state.problems, beforeLive.problems);
    session.undo();
    assert.deepEqual(session.state, beforeLive);
    // The saved nominal view contains passes. Its reduced case caps area
    // below the goal. No alteration to the width can change that cap.
    const savedRequest = { budget: 8, stress: true, improvements: true };
    const savedReport = explore({ problem, adaptive: savedRequest });
    assert(savedReport.summary.matched > 0);
    assert.equal(savedReport.improvements.baselineMatches, 0);
    assert(savedReport.improvements.rows.length > 0);
    assert(
      savedReport.improvements.rows.every(
        (row) => !row.witness && !row.matched,
      ),
    );
    assert.deepEqual(
      explore({ problem, adaptive: savedRequest, caseIndex: -1 }).improvements,
      savedReport.improvements,
    );
    assert.deepEqual(
      explore({ space, limits, adaptive: { ...savedRequest, stress } })
        .improvements,
      savedReport.improvements,
    );
    const narrow = {
      ...space,
      variables: [{ ...space.variables[0], high: 1.8 }],
    };
    const tighter = { [area]: 3.01 };
    const options = { expansion: 0, inputs: [width] };
    const request = {
      space: narrow,
      limits: tighter,
      adaptive: { budget: 8, stress, improvements: options },
    };
    const trial = explore(request);
    assert.equal(trial.improvements.baselineMatches, 0);
    const reduced = trial.improvements.rows.find((row) => row.kind === "low");
    assert.equal(reduced.input, width);
    assert(reduced.tested >= reduced.matched && reduced.matched > 0);
    assert(reduced.after.low > -0.1 && reduced.after.low <= 0);
    assert.equal(reduced.after.high, 0.1);
    assert(reduced.witness.scores[0] >= 3.01);
    const changed = {
      ...stress,
      ranges: [{ ...stress.ranges[0], ...reduced.after }],
    };
    const revised = explore({
      ...request,
      adaptive: { budget: 8, stress: changed },
    });
    assert(revised.summary.matched > 0);
    assert.deepEqual(list().items[0], configured);
    // A fixed depth prevents meeting the area limit under width variation.
    // Keep a reviewed design through the same batch as the problem copy.
    const beforeLevers = session.state;
    assistant.apply(
      prepare(
        create("depth", "depth=1 m"),
        create("surface", "surface=width*depth"),
      ).id,
    );
    const depth = session.state.regions.find((r) => r.text === "depth=1 m").id;
    const surface = session.state.regions.find(
      (r) => r.text === "surface=width*depth",
    ).id;
    const dimensions = {
      variables: [{ id: width, low: 1, high: 2, steps: 3 }],
      objective: { id: surface, mode: "max" },
      requirements: [],
      cases: [],
    };
    const goals = { [surface]: 2 };
    const leverScreen = (levers, limits = goals) =>
      explore({
        space: dimensions,
        limits,
        adaptive: { budget: 8, stress, levers },
      });
    const beforeScreen = session.state;
    const screened = leverScreen(true);
    assert.equal(screened.levers.baselineMatches, 0);
    assert.deepEqual(leverScreen({ ranges: [] }).levers, screened.levers);
    const ranges = [{ input: depth, low: 0.9, high: 1.2 }];
    const [newAxis] = leverScreen({ inputs: [depth], ranges }).levers.rows;
    assert.equal(newAxis.input, depth);
    assert.equal(newAxis.best.match, true);
    assert.equal(newAxis.reset.match, false);
    assert.equal(newAxis.reset.inputs[width], newAxis.best.inputs[width]);
    assert(newAxis.nearest.scores[0] >= 2);
    assert.throws(() => leverScreen(true, {}));
    for (const invalid of [
      false,
      null,
      [],
      { extra: true },
      { fraction: 0 },
      { fraction: Infinity },
      { inputs: [] },
      { inputs: [width] },
      { inputs: [depth, depth] },
      { ranges: [{ ...ranges[0], low: 1.08 }] },
      { ranges: [{ ...ranges[0], high: NaN }] },
    ])
      assert.throws(() => leverScreen(invalid));
    const settings = {
      ...dimensions,
      variables: [
        ...dimensions.variables,
        { id: newAxis.input, low: newAxis.low, high: newAxis.high, steps: 3 },
      ],
    };
    const proposalLever = prepare(
      {
        operation: "saveEngineeringProblem",
        name: "Width and depth",
        space: settings,
        limits: goals,
        stress,
        as: "wider",
      },
      {
        operation: "keepProblemDesign",
        problem: "$wider",
        inputs: newAxis.best.inputs,
        stress: true,
        name: "Wider plate",
      },
    );
    assert.equal(session.state, beforeScreen);
    assistant.apply(proposalLever.id);
    assert.equal(session.state.contexts.at(-1).label, "Wider plate");
    assert.deepEqual(list().items.at(-1).stress, stress);
    assert.deepEqual(list().items.at(-1).space.variables, settings.variables);
    session.undo();
    assert.deepEqual(session.state, beforeScreen);
    session.undo();
    assert.deepEqual(session.state, beforeLevers);
    const beforeRevision = session.state;
    const alternative = prepare(
      {
        operation: make.operation,
        name: "New tolerance",
        as: "revision",
        space: narrow,
        limits: tighter,
        stress: changed,
      },
      {
        operation: "keepProblemDesign",
        problem: "$revision",
        inputs: reduced.witness.inputs,
        name: "Adjusted design",
        stress: true,
      },
    );
    assert.equal(session.state, beforeRevision);
    assistant.apply(alternative.id);
    const revisedProblem = list().items.find((p) => p.name === "New tolerance");
    assert.deepEqual(revisedProblem.stress, changed);
    assert.deepEqual(revisedProblem.limits, tighter);
    assert.equal(session.state.contexts.at(-1).label, "Adjusted design");
    session.undo();
    assert.deepEqual(session.state, beforeRevision);
    for (const improvements of [
      null,
      false,
      1,
      [],
      { extra: 1 },
      { expansion: -1 },
      { expansion: "0.2" },
      { inputs: [] },
      { inputs: [area] },
      { inputs: [width, width] },
    ])
      assert.throws(() =>
        explore({ problem, adaptive: { ...savedRequest, improvements } }),
      );
    const tested = explore(stressed);
    assert.deepEqual(tested.adaptive.stress, stress);
    assert.equal(tested.adaptive.evaluations, 112);
    assert.equal(tested.selected.stress.limiting[0].kind, "corner");
    const witness = tested.selected.witnesses.find(
      (w) => w.index === tested.selected.stress.limiting[0].index,
    );
    assert.equal(witness.kind, "corner");
    assert.deepEqual(witness.offsets, [
      { input: width, unit: "m", delta: witness.index === 1 ? -0.1 : 0.1 },
    ]);
    const [neighbor] = tested.selected.neighbors;
    assert.equal(neighbor.id, width);
    assert.equal(neighbor.from, tested.selected.inputs[width]);
    assert.notEqual(neighbor.matches, tested.selected.matches);
    const switched = explore({
      ...stressed,
      adaptive: { ...stressed.adaptive, selected: neighbor.index },
    }).selected;
    assert.equal(switched.inputs[width], neighbor.to);
    assert.equal(switched.matches, neighbor.matches);
    assert.equal(
      tested.selected.stress.baselineScores[0],
      tested.selected.inputs[width] ** 2,
    );
    const explicit = explore({
      space,
      adaptive: { budget: 8, stress },
      caseIndex: -1,
      limits: {},
    });
    assert.deepEqual(explicit.selected, tested.selected);
    assert.equal(
      explore({ problem, adaptive: { budget: 8 } }).selected.stress,
      undefined,
    );
    for (const invalid of [
      false,
      null,
      1,
      {},
      { ...stress, ranges: [] },
      { ...stress, extra: 1 },
    ])
      assert.throws(() =>
        explore({ problem, adaptive: { budget: 8, stress: invalid } }),
      );
    assert.throws(() =>
      explore({ space, adaptive: { budget: 8, stress: true } }),
    );
    assert.throws(() =>
      explore({
        problem,
        adaptive: { budget: configured.stressMaximum + 1, stress: true },
      }),
    );
    assert.throws(() => prepare({ ...hold, stress: "true" }));
    // Width 2 passes the baseline but violates the reduced cap at +0.1.
    assert.throws(() => prepare({ ...hold, inputs: { [width]: 2 } }));
    assistant.apply(prepare(hold).id);
    assert.equal(session.state.contexts.at(-1).label, hold.name);
    session.undo();
    const cleared = prepare(plan);
    assert.match(
      assistantReviewChanges(cleared).find(
        (c) => c.kind === "engineering problem",
      ).after,
      /No stress plan/,
    );
    assistant.apply(cleared.id);
    assert.equal(list().items[0].stressMaximum, undefined);
    assert.deepEqual(session.state, prior);
    session.undo();
    session.undo();
    assert.deepEqual(session.state, prior);
    const stale = prepare({
      operation: "updateEquation",
      region: area,
      text: "area = width",
    });
    assistant.apply(stale.id);
    const unavailable = list().items[0];
    assert.equal(unavailable.status, "unavailable");
    assert.match(unavailable.issue, /dimensions/);
    assert.deepEqual(unavailable.space, space);
    assert.throws(() => explore({ problem }));
    session.undo();
    const seeded = explore({ options: [width, area, check] }).suggested.space;
    assert.equal(seeded.objective.id, area);
    assert.deepEqual(seeded.requirements, [check]);
    assert.equal(seeded.variables[0].id, width);
    const update = {
      operation: make.operation,
      id: problem,
      name: "Revised area",
      space,
    };
    const changedCase = prepare({
      ...update,
      name: item.name,
      limits,
      space: {
        ...space,
        cases: [
          {
            name: "Reduced",
            inputs: { [Object.keys(space.cases[0].inputs)[0]]: 6 },
          },
        ],
      },
    });
    const caseReview = assistantReviewChanges(changedCase).find(
      (c) => c.id === problem,
    );
    assert.match(caseReview.before, /Reduced .* 4/);
    assert.match(caseReview.after, /Reduced .* 6/);
    assert.throws(() => inspect({ problems: false }));
    for (const request of [
      { problem: "unknown" },
      { problem, space },
      { problem, plot: problem },
      { plot: problem },
      { problem, caseIndex: null },
      { problem, limits: null },
      { options: [] },
      { options: [width, width] },
      { options: [width, "missing"] },
    ]) {
      assert.throws(() => explore(request));
    }
    for (const edit of [
      { ...keep, problem, name: "Nominal only", index: 2 },
      { ...keep, problem, name: "Both IDs", plot: problem },
      { ...keep, problem: "$missing" },
      { ...update, id: "unknown" },
      { ...update, id: problem, as: "new" },
      { ...update, space: null },
      { ...update, limits: { [width]: 3 } },
      { ...update, limits: [] },
      { ...update, limits: { [area]: "5" } },
      { ...update, investigations: [] },
      { operation: "removeEngineeringProblem", id: "unknown" },
    ])
      assert.throws(() => prepare(edit));
    const copy = { operation: make.operation, name: "Copy", space, limits };
    const proposal = prepare(update, copy);
    const review = assistantReviewChanges(proposal).find(
      (c) => c.id === problem,
    );
    assert.match(review.after, /Revised area/);
    assert.match(review.after, /No filters/);
    assistant.apply(proposal.id);
    assert.equal(list({ limit: 1 }).pagination.hasMore, true);
    const second = list({ offset: 1, limit: 1 }).items[0];
    assert.equal(second.name, "Copy");
    assert.notEqual(second.id, problem);
    assert.deepEqual(explore({ problem }).limits, {});
    const remove = prepare({
      operation: "removeEngineeringProblem",
      id: problem,
    });
    assert.equal(
      assistantReviewChanges(remove).find((c) => c.id === problem).after,
      null,
    );
    assistant.apply(remove.id);
    assert.throws(() => explore({ problem }));
    assert.deepEqual(list().items, [second]);
    session.undo();
    session.undo();
    assert.deepEqual(list().items, [item]);
    session.undo();
    assert.deepEqual(session.state, before);
  } finally {
    assistant.close();
    session.dispose();
  }
}
console.log(
  "Named problem discovery, adaptive previews, staged Keep, aliases, review, scoped limits, copy, remove and Undo passed.",
);
