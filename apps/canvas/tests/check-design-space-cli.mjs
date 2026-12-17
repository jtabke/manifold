import assert from "node:assert/strict";
import { readFile, writeFile, access } from "node:fs/promises";
import { expandLever, openHeadlessWorkspace } from "manifold-canvas/headless";
import { editWorkspace } from "manifold-canvas/agent";
import { withDesignCli } from "./design-space-cli-fixture.mjs";
await withDesignCli(async ({ caps, base, authored, run, edit, file }) => {
  assert(caps.commands.includes("design-space"));
  assert.match(caps.discovery.designSpace, /--index N/);
  assert.match(caps.discovery.designSpace, /--case N\|all/);
  assert.match(caps.discovery.adaptive, /--adaptive N/);
  assert.deepEqual(caps.discovery.adaptivePreviewSchema.required, ["budget"]);
  const inputsRule = caps.editSchema.properties.edits.items.oneOf.find(
    (rule) => rule.properties.operation.const === "keepProblemDesign",
  );
  assert.equal(inputsRule.properties.stress.type, "boolean");
  assert.match(caps.discovery.adaptive, /--stress/);
  assert.match(caps.discovery.adaptive, /--levers/);
  assert.match(caps.discovery.adaptive, /--lever-options/);
  assert.equal(
    caps.discovery.adaptivePreviewSchema.properties.levers.anyOf[1].properties
      .ranges.items.properties.low.type,
    "number",
  );
  assert.match(caps.discovery.adaptive, /--improvements/);
  assert.match(caps.discovery.adaptive, /--improvement-inputs/);
  assert.equal(
    caps.discovery.adaptivePreviewSchema.properties.improvements.anyOf[1]
      .properties.expansion.minimum,
    0,
  );
  assert.deepEqual(inputsRule.required, [
    "operation",
    "problem",
    "inputs",
    "name",
  ]);
  assert.equal(
    inputsRule.properties.inputs.additionalProperties.type,
    "number",
  );
  for (const operation of ["createPlot", "setDesignSpace", "keepDesignPoint"])
    assert(
      caps.editSchema.properties.edits.items.oneOf.some(
        (rule) => rule.properties.operation.const === operation,
      ),
    );

  const { x, y, area, gap, plot, limit, span } = authored.aliases;
  const catalog = run(["design-space", "study.manifold"]);
  assert.equal(catalog.options.inputs.find((i) => i.id === x).scale, 0.001);
  assert.equal(
    catalog.options.outputs.find((o) => o.id === area).value,
    0.0004,
  );
  assert.equal(
    catalog.options.requirements.find((r) => r.id === limit).text,
    "span <= 46 mm",
  );
  assert.equal(catalog.results, null);
  assert.equal(catalog.plots[0].id, plot);
  assert.equal(catalog.designViews[0].id, authored.aliases.live);
  assert.deepEqual(
    catalog.designViews[0].view.panels.map((p) => p.kind),
    ["space", "value", "value"],
  );
  const space = catalog.plots[0].study.space;
  assert(space.dimensions[gap]);
  assert.deepEqual(space.cases[0].inputs, { [gap]: 0.01 });
  assert.match(caps.discovery.liveDesign, /--source-options/);
  assert.equal(
    caps.discovery.liveSourceOptionsSchema.additionalProperties,
    false,
  );
  assert.equal(
    caps.discovery.liveSourceOptionsSchema.properties.fixed.uniqueItems,
    true,
  );
  const fromSource = ["design-space", "study.manifold", "--source"];
  const inferredPlot = run([...fromSource, plot, "--live-options"]).explorer;
  assert.match(caps.discovery.liveViews, /search/);
  const linked = await edit(
    "study.manifold",
    "linked.manifold",
    catalog.documentId,
    [
      {
        operation: "saveEngineeringProblem",
        name: "Sizing",
        as: "study",
        space,
      },
      {
        operation: "saveDiscovery",
        name: "Initial",
        problem: "$study",
        live: inferredPlot.liveRequest,
        as: "start",
      },
      {
        operation: "createLiveView",
        as: "comparison",
        view: {
          title: "Sizing",
          width: 674,
          height: 454,
          columns: 1,
          panels: [
            { id: "start", kind: "search", source: "$study", entry: "$start" },
          ],
        },
      },
    ],
  );
  const comparison = run([
    "worksheet",
    "linked.manifold",
    "--region",
    linked.aliases.comparison,
  ]);
  assert.equal(comparison.liveViews.length, 1);
  assert.equal(
    comparison.liveViews[0].view.panels[0].entry,
    linked.aliases.start,
  );
  assert.deepEqual(
    run(["design-space", "linked.manifold"]).designViews.at(-1),
    comparison.liveViews[0],
  );
  assert.deepEqual(inferredPlot.inferredProblem.space, space);
  assert.equal(inferredPlot.liveRequest.objective, area);
  await writeFile(
    file("source.json"),
    JSON.stringify({
      fixed: [y],
      ranges: [{ id: x, low: 0.01, high: 0.02 }],
      modes: [{ id: area, mode: "min" }],
    }),
  );
  const fromArea = [...fromSource, area, "--source-options", "source.json"];
  const inferred = run([...fromArea, "--live-options"]).explorer;
  assert.equal(inferred.source, area);
  assert.equal(inferred.inferredProblem.space.objective.mode, "min");
  assert.deepEqual(inferred.inferredProblem.space.constants, [y]);
  assert.deepEqual(inferred.liveRequest.inputs, { [x]: 0.02 });
  await writeFile(
    file("trial.json"),
    JSON.stringify({ ...inferred.liveRequest, free: [x] }),
  );
  const trial = run([...fromArea, "--live", "trial.json"]);
  assert.equal(trial.explorer.live.match, true);
  assert.deepEqual(trial.explorer.relatedStudies, []);
  const fromAreaScan = run([
    ...fromArea,
    "--live",
    "trial.json",
    "--discovery",
  ]).explorer;
  assert.deepEqual(
    fromAreaScan.discovery.current.scores,
    trial.explorer.live.point.scores,
  );
  run([...fromArea, "--live-options", "--discovery"], 2);
  assert.deepEqual(trial.explorer.live.point.inputs, { [x]: 0.01 });
  assert.equal(trial.explorer.live.point.scores[0], 0.0002);
  await writeFile(file("source.json"), JSON.stringify({ fixed: [x, y] }));
  run([...fromArea, "--live-options"], 2);
  assert.equal(trial.problems.length, 0);
  run([...fromArea], 2);
  run([...fromArea, "--live-options", "--problem", area], 2);
  run([...fromSource, "unknown", "--live-options"], 2);
  // Explicit range in base metres, despite worksheet labels in mm.
  const axisPlan = {
    samples: 4,
    seed: 23,
    corners: true,
    ranges: [{ input: x, low: -1, high: 1, unit: "mm" }],
  };
  const oneAxis = await edit(
    "study.manifold",
    "one-axis.manifold",
    authored.documentId,
    [
      {
        operation: "saveEngineeringProblem",
        name: "One axis",
        as: "plate",
        space: {
          variables: [{ id: x, low: 0.01, high: 0.02, steps: 3 }],
          objective: { id: area, mode: "max" },
          requirements: [],
          cases: [],
        },
        limits: { [area]: 0.00041 },
        stress: axisPlan,
      },
    ],
  );
  const levers = [
    "design-space",
    "one-axis.manifold",
    "--problem",
    oneAxis.aliases.plate,
    "--adaptive",
    "8",
    "--stress",
    "--levers",
  ];
  const screen = run(levers);
  assert.equal(screen.documentId, oneAxis.documentId);
  assert.equal(screen.explorer.levers.baselineMatches, 0);
  assert.equal(screen.explorer.levers.rows[0].input, y);
  await writeFile(
    file("lever.json"),
    JSON.stringify({
      inputs: [y],
      ranges: [{ input: y, low: 0.019, high: 0.023 }],
    }),
  );
  const extra = run([...levers, "--lever-options", "lever.json"]).explorer;
  const [added] = extra.levers.rows;
  assert.equal(added.low, 0.019);
  assert.equal(added.high, 0.023);
  assert(added.best.match);
  assert(added.nearest.match);
  assert.equal(added.reset.match, false);
  const next = expandLever(extra.problem.space, added);
  assert.equal(next.variables.length, 2);
  assert.equal(extra.problem.space.variables.length, 1);
  await edit("one-axis.manifold", "lever.manifold", oneAxis.documentId, [
    {
      operation: "saveEngineeringProblem",
      name: "Two axes",
      space: next,
      stress: axisPlan,
      limits: extra.limits,
      as: "two",
    },
    {
      operation: "keepProblemDesign",
      name: "Wider plate",
      problem: "$two",
      stress: true,
      inputs: added.best.inputs,
    },
  ]);
  const reopened = run(["design-space", "lever.manifold"]);
  assert.deepEqual(reopened.problems[0], screen.problems[0]);
  assert.deepEqual(reopened.problems[1].stress, axisPlan);
  assert.equal(reopened.scenarios.at(-1).label, "Wider plate");
  for (const value of [
    false,
    { inputs: [x] },
    { inputs: [y], ranges: [{ input: y, low: 19, high: 23 }] },
  ]) {
    await writeFile(file("lever.json"), JSON.stringify(value));
    run([...levers, "--lever-options", "lever.json"], 2);
  }
  const query = ["design-space", "study.manifold", "--plot", plot];
  const { suggested, results } = run([...query, "--limit", "1"]);
  assert.equal(suggested.objective.id, area);
  // Nominal allows (20,20) and (10,30). The wider gap leaves only (10,20).
  assert.deepEqual(results.summary, {
    total: 9,
    passed: 1,
    failed: 8,
    unresolved: 0,
  });
  assert.equal(space.objectives[0].id, span);
  assert.equal(space.uncertainty.ranges[0].id, gap);
  assert.equal(results.uncertainty.passed, 8);
  assert.equal(results.diagnosis.nearestPassing.index, 3);
  assert.equal(results.comparison.referencePass, true);
  assert.equal(results.comparison.selectedPass, false);
  assert.equal(results.selection.total, 2);
  assert.equal(results.selection.best, 3);
  assert.deepEqual(space.focus, { view: "linked", caseIndex: 0, check: limit });
  assert.equal(results.probe.pass, true);
  assert.equal(results.probe.selection.passed, 2);
  assert.equal(results.probe.check.pass, true);
  const peek = run([...query, "--index", "3", "--case", "1", "--limit", "1"]);
  assert.deepEqual(peek.plots[0].study.space, space);
  assert.equal(peek.documentId, authored.documentId);
  assert.equal(peek.results.selected.index, 3);
  assert.equal(peek.results.probe.heldIndex, 4);
  assert.equal(peek.results.probe.caseIndex, 1);
  assert.equal(peek.results.probe.selection.passed, 1);
  assert.equal(peek.results.probe.vsHeld.reference, 4);
  assert.equal(peek.results.comparison.reference, 3);
  assert.equal(peek.results.probe.check.id, limit);
  const all = run([...query, "--case", "all"]).results;
  assert.equal(all.probe.pass, false);
  assert.equal(all.probe.check.pass, false);
  assert.equal(all.probe.index, 4);
  assert.equal(all.probe.vsHeld, null);
  assert.deepEqual(all.probe.summary, results.summary);
  assert.deepEqual(all.ranked, results.ranked);
  assert.equal(results.frontier[0].index, 3);
  assert.equal(results.caseFrontiers[0].pagination.total, 2);
  assert.equal(results.frontier[0].scores.length, 2);
  assert.equal(results.items.length, 1);
  assert.equal(results.pagination.hasMore, true);
  assert.equal(results.rankedPagination.hasMore, false);
  assert.deepEqual(
    results.selected.cases.map((c) => c.pass),
    [true, false],
  );
  assert.equal(results.best.index, 3);
  assert.equal(results.ranked[0].index, 3);
  assert.equal(results.best.inputs[x], 0.01);
  assert(Math.abs(results.best.inputs[y] - 0.02) < 1e-16);
  const second = run([...query, "--offset", "1", "--limit", "1"]).results;
  assert.equal(second.items[0].index, 1);
  assert.deepEqual(second.ranked, []);
  run([...query, "--limit", "0"], 2);
  run(["design-space", "study.manifold", "--offset", "5"], 2);
  run(["design-space", "study.manifold", "--plot", "missing"], 2);
  run(["design-space", "study.manifold", "--case", "all"], 2);
  run([...query, "--case", "2"], 2);
  run([...query, "--index", "9"], 2);
  run([...query, "--index", "0.2"], 2);
  const keep = {
    operation: "keepDesignPoint",
    plot,
    index: 3,
    name: "Room for the gap",
  };
  await edit(
    "study.manifold",
    "bad.manifold",
    authored.documentId,
    [
      { operation: "createNote", text: "roll back this note" },
      { ...keep, index: 4 },
    ],
    2,
  );
  await assert.rejects(access(file("bad.manifold")), { code: "ENOENT" });
  await edit("study.manifold", "bad.manifold", base.documentId, [keep], 6);
  const kept = await edit(
    "study.manifold",
    "kept.manifold",
    authored.documentId,
    [keep],
  );
  const diff = run(["diff", "study.manifold", "kept.manifold"]);
  assert.equal(diff.scenarios.length, 1);
  const saved = diff.scenarios[0].after;
  assert.equal(saved.label, keep.name);
  assert.equal(saved.active, false);
  assert.match(saved.overrides[x], /10 mm/);
  assert.equal(diff.regions.length, 0);
  const removed = await edit(
    "kept.manifold",
    "removed.manifold",
    kept.documentId,
    [{ operation: "setDesignSpace", plot, space: null }],
  );
  assert.notEqual(removed.documentId, kept.documentId);
  const changed = run(["diff", "kept.manifold", "removed.manifold"]);
  assert.deepEqual(changed.plots[0].before.study.space, space);
  assert.equal(changed.plots[0].after.study, null);

  const w = await openHeadlessWorkspace(
    await readFile(file("study.manifold"), "utf8"),
  );
  try {
    const id = w.read().id;
    for (const spec of [
      { ...space, cases: [{ name: "same input", inputs: { [x]: 0.01 } }] },
      { ...space, requirements: [area] },
      { ...space, objective: { ...space.objective, script: "bad" } },
      { ...space, dimensions: { ...space.dimensions, [x]: "wrong" } },
      { ...space, variables: [{ id: "$unknown", low: 1, high: 2, steps: 2 }] },
      { ...space, selected: -1 },
      { ...space, cases: null },
      false,
    ]) {
      assert.throws(() =>
        editWorkspace(w, {
          expectedDocumentId: id,
          edits: [
            { operation: "createNote", text: "not committed" },
            { operation: "setDesignSpace", plot, space: spec },
          ],
        }),
      );
      assert.equal(w.read().id, id);
    }
    assert.throws(() => w.keepDesignPoint(plot, 9, "Past end", id));
    assert.throws(() => w.designSpace(plot, 0, 101));
    for (const [target, preview] of [
      [{ source: plot }, undefined],
      [{ source: plot, problem: area }, { live: true }],
      [{ source: area, sourceOptions: null }, { live: true }],
      [{ source: plot }, { live: true, adaptive: { budget: 5 } }],
      [{ source: plot }, { live: true, discovery: true }],
      [{ source: plot }, { live: {}, discovery: false }],
    ])
      assert.throws(() => w.designSpace(target, 0, 25, preview));
    assert.equal(w.read().id, id);
    const read = (preview) => w.designSpace(plot, 0, 1, preview).results;
    for (const invalid of [
      null,
      [],
      { index: -1 },
      { caseIndex: "1" },
      { index: "0" },
      { script: true },
    ])
      assert.throws(() => read(invalid));
    assert.deepEqual(
      JSON.parse(JSON.stringify(read({ index: 3, caseIndex: 1 }))),
      peek.results,
    );
    assert.equal(w.read().id, id);
    assert.equal(w.designSpace(plot).results.selected.index, 4);
    const standalone = w.saveEngineeringProblem(
      { name: "Span and area", space },
      id,
    );
    const previewId = w.read().id;
    const readAdaptive = (preview) =>
      w.designSpace({ problem: standalone }, 0, 10, preview).explorer;
    const adaptive = { budget: 32 };
    const stress = {
      samples: 4,
      seed: 5,
      ranges: [{ input: x, low: -1, high: 1, unit: "mm" }],
    };
    const trialStress = readAdaptive({ adaptive: { budget: 4, stress } });
    assert.equal(trialStress.adaptive.evaluations, 40);
    assert.deepEqual(trialStress.adaptive.stress, stress);
    const report = readAdaptive({
      adaptive: { budget: 4, stress, improvements: { inputs: [x] } },
    });
    assert.equal(report.improvements.expansion, 0.1);
    assert(report.improvements.rows.every((row) => row.input === x));
    assert.equal(w.read().id, previewId);
    assert.throws(() =>
      w.keepProblemDesign(
        standalone,
        { [x]: 0.0125, [y]: 0.02 },
        "Unsaved",
        previewId,
        true,
      ),
    );
    const held = readAdaptive({ adaptive });
    assert.equal(held.caseIndex, 0);
    assert.equal(held.reference, null);
    assert.equal(held.group.pagination.total, 0);
    assert.equal(held.adaptive.evaluations, 64);
    const allCases = readAdaptive({
      adaptive: { ...adaptive, selection: [0, 1] },
      caseIndex: "all",
    });
    assert.equal(allCases.caseIndex, -1);
    assert.equal(allCases.group.items.length, 2);
    for (const invalid of [
      { adaptive, index: 0 },
      { adaptive, caseIndex: -1 },
      { adaptive, caseIndex: null },
      { adaptive: { budget: 0 } },
      { adaptive: { budget: 10, selection: [0, 999] } },
      { adaptive: { budget: 10, reference: 99 } },
      { adaptive: { budget: 8, stress: true } },
      { adaptive: { budget: 8, stress: false } },
      { adaptive: { budget: 8, stress: { ...stress, samples: 1 } } },
      { adaptive: { budget: 8, improvements: { expansion: NaN } } },
      { adaptive: { budget: 8, improvements: { inputs: [x, x] } } },
      { adaptive: null },
    ])
      assert.throws(() => readAdaptive(invalid));
    for (const inputs of [
      { [x]: 0.02, [y]: 0.02 }, // Passes nominal, fails Wide.
      { [x]: 0.01 },
      { [x]: 0.01, [y]: 0.02, [gap]: 0.005 },
      { [x]: 0.01, [y]: NaN },
    ])
      assert.throws(() =>
        w.keepProblemDesign(standalone, inputs, "Invalid", previewId),
      );
    assert.equal(w.read().id, previewId);
    const trial = w.keepProblemDesign(
      standalone,
      { [x]: 0.0125, [y]: 0.02 },
      "Exact",
      previewId,
    );
    assert.match(
      w.designs().scenarios.find((s) => s.id === trial).overrides[x],
      /12\.5 mm/,
    );
    w.undo(w.read().id);
    assert(!w.designs().scenarios.some((s) => s.id === trial));
    assert(w.designs().problems.some((p) => p.id === standalone));
    w.undo(w.read().id);
    assert(!w.designs().problems.some((p) => p.id === standalone));
    const savedId = w.keepDesignPoint(plot, 3, "Trial", w.read().id);
    assert(w.designs().scenarios.some((s) => s.id === savedId));
    w.undo(w.read().id);
    assert(!w.designs().scenarios.some((s) => s.id === savedId));
    w.redo(w.read().id);
    assert(w.designs().scenarios.some((s) => s.id === savedId));
    const another = w.createPlot(span, y, w.read().id);
    assert.throws(() => w.designSpace(another, 0, 1, { index: 0 }));
    w.setDesignSpace(another, space, w.read().id);
    assert.equal(w.designSpace(another).results.best.index, 3);
    const { variables, selected, reference, selection } =
      results.refinements.adaptive;
    w.setDesignSpace(
      another,
      { ...space, variables, selected, reference, selection },
      w.read().id,
    );
    const finer = w.designSpace(another).results;
    assert.deepEqual(finer.comparison.inputs, results.comparison.inputs);
    assert.deepEqual(finer.selection.inputs, results.selection.inputs);
    assert.deepEqual({ ...finer.selected.inputs }, results.selected.inputs);
    assert.equal(finer.summary.total, results.refinements.adaptive.total);
    assert.deepEqual(
      finer.uncertainty.objectives,
      results.uncertainty.objectives,
    );
  } finally {
    w.dispose();
  }
});
console.log(
  "Design Space CLI: adaptive previews, exact candidates, guarded plots, aliases, units, ranking, Undo, diff and rollback pass.",
);
