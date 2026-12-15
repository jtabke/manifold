import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openHeadlessWorkspace } from "manifold-canvas/headless";
import { editWorkspace } from "manifold-canvas/agent";
import { runJson } from "./agent-test-cli.mjs";

const cli = fileURLToPath(new URL("../tools/manifold.mjs", import.meta.url));
const dir = await mkdtemp(join(tmpdir(), "manifold-grid-"));
const run = (args, status = 0) => runJson(cli, args, status, { cwd: dir });
const file = (name) => join(dir, name);
const edit = async (before, after, expectedDocumentId, edits, status = 0) => {
  await writeFile(
    file("batch.json"),
    JSON.stringify({ expectedDocumentId, edits }),
  );
  return run(
    ["edit", before, "--changes", "batch.json", "--output", after],
    status,
  );
};

try {
  const caps = run(["capabilities"]);
  assert(caps.commands.includes("design-space"));
  assert.match(caps.discovery.designSpace, /--index N/);
  assert.match(caps.discovery.designSpace, /--case N\|all/);
  for (const operation of ["createPlot", "setDesignSpace", "keepDesignPoint"])
    assert(
      caps.editSchema.properties.edits.items.oneOf.some(
        (rule) => rule.properties.operation.const === operation,
      ),
    );

  const base = run(["create", "--output", "base.manifold"]);
  const authored = await edit(
    "base.manifold",
    "study.manifold",
    base.documentId,
    [
      ...Object.entries({
        x: "x = 20 mm",
        y: "y = 20 mm",
        gap: "gap = 5 mm",
        span: "span = x + y + gap",
        area: "area = x*y",
        limit: "span <= 46 mm",
        min: "y >= 15 mm",
      }).map(([as, text]) => ({ operation: "createEquation", as, text })),
      {
        operation: "createPlot",
        input: "$x",
        output: "$area",
        at: { x: 500, y: 50 },
        as: "plot",
      },
      {
        operation: "setDesignSpace",
        plot: "$plot",
        space: {
          variables: [
            { id: "$x", low: 0.01, high: 0.03, steps: 3 },
            { id: "$y", low: 0.01, high: 0.03, steps: 3 },
          ],
          requirements: ["$limit", "$min"],
          objective: { id: "$area", mode: "max" },
          objectives: [{ id: "$span", mode: "min" }],
          uncertainty: {
            ranges: [{ id: "$gap", low: 0.002, high: 0.01 }],
            samples: 16,
            seed: 42,
          },
          cases: [{ name: "Wide", inputs: { $gap: 0.01 } }],
          selected: 4,
          reference: 3,
          selection: [3, 4],
          focus: { view: "linked", caseIndex: 0, check: "$limit" },
        },
      },
      {
        operation: "pinDesignSpace",
        plot: "$plot",
        readings: ["$area", "$limit"],
        as: "live",
      },
    ],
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
  const named = await edit(
    "base.manifold",
    "problems.manifold",
    base.documentId,
    [
      { operation: "createEquation", text: "length = 2 m", as: "length" },
      { operation: "createEquation", text: "square = length^2", as: "square" },
      {
        operation: "saveEngineeringProblem",
        name: "Area",
        limits: { $square: 5 },
        as: "area",
        space: {
          variables: [{ id: "$length", low: 1, high: 3, steps: 3 }],
          objective: { id: "$square", mode: "max" },
          cases: [],
          requirements: [],
        },
      },
      {
        operation: "keepDesignPoint",
        problem: "$area",
        index: 2,
        name: "Maximum",
      },
    ],
  );
  const { area: problem, square } = named.aliases;
  const discover = run(["design-space", "problems.manifold"]);
  assert.deepEqual(discover.plots, []);
  assert.equal(discover.problems[0].id, problem);
  assert.deepEqual(discover.problems[0].limits, { [square]: 5 });
  const fromProblem = [
    "design-space",
    "problems.manifold",
    "--problem",
    problem,
  ];
  const preview = run([...fromProblem, "--index", "1", "--case", "0"]);
  assert.equal(preview.results.probe.index, 1);
  assert.equal(preview.explorer.selected.index, 1);
  assert.equal(preview.explorer.summary.matched, 1);
  assert.deepEqual(preview.explorer.baseline.scores, [4]);
  assert.equal(preview.scenarios.at(-1).label, "Maximum");
  run([...fromProblem, "--plot", plot], 2);
  run(["design-space", "problems.manifold", "--problem", "missing"], 2);
  for (const op of [
    { operation: "keepDesignPoint", index: 1, name: "No source" },
    {
      operation: "keepDesignPoint",
      index: 1,
      problem,
      plot,
      name: "Two sources",
    },
    {
      operation: "saveEngineeringProblem",
      id: problem,
      name: "Test",
      space: discover.problems[0].space,
      as: "old",
    },
    {
      operation: "saveEngineeringProblem",
      id: problem,
      name: "Test",
      space: discover.problems[0].space,
      limits: { unknown: 2 },
    },
  ])
    await edit(
      "problems.manifold",
      "rejected.manifold",
      named.documentId,
      [op],
      2,
    );
  const oversized = await edit(
    "problems.manifold",
    "large.manifold",
    named.documentId,
    [
      {
        operation: "saveEngineeringProblem",
        name: "Extended",
        id: problem,
        space: {
          ...discover.problems[0].space,
          variables: [
            { id: named.aliases.length, low: 3, high: 4, steps: 20000 },
          ],
        },
      },
    ],
  );
  const big = run(["design-space", "large.manifold", "--problem", problem]);
  assert.equal(big.results, null);
  assert.match(big.explorer.gridIssue, /20000/);
  assert.deepEqual(big.explorer.baseline.outsideBounds, [named.aliases.length]);
  assert.deepEqual(big.explorer.baseline.scores, [4]);
  run(
    ["design-space", "large.manifold", "--problem", problem, "--index", "1"],
    2,
  );
  await edit("large.manifold", "cleared.manifold", oversized.documentId, [
    { operation: "removeEngineeringProblem", id: problem },
  ]);
  const delta = run(["diff", "large.manifold", "cleared.manifold"]);
  assert.equal(delta.problems[0].before.id, problem);
  assert.deepEqual(delta.plots, []);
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
    const savedId = w.keepDesignPoint(plot, 3, "Trial", id);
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
} finally {
  await rm(dir, { force: true, recursive: true });
}
console.log(
  "Design Space CLI: guarded plots, nested aliases, units, robust ranking, scenarios, diff and rollback pass.",
);
