import assert from "node:assert/strict";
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
