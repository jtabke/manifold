import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyDesignChange,
  expandLever,
  openHeadlessWorkspace,
} from "manifold-canvas/headless";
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
        stress: {
          samples: 4,
          seed: 23,
          corners: true,
          ranges: [{ input: "$length", low: -0.1, high: 0.1 }],
        },
        as: "area",
        space: {
          variables: [{ id: "$length", low: 1, high: 3, steps: 3 }],
          objective: { id: "$square", mode: "max" },
          cases: [],
          requirements: [],
        },
      },
      {
        operation: "keepProblemDesign",
        problem: "$area",
        inputs: { $length: 1.75 },
        name: "Between ticks",
        stress: true,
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
  assert.match(
    preview.scenarios.at(-2).overrides[named.aliases.length],
    /1\.75 m/,
  );
  const plan = discover.problems[0].stress;
  assert.deepEqual(plan.ranges, [
    { input: named.aliases.length, low: -0.1, high: 0.1, unit: "m" },
  ]);
  assert.equal(discover.problems[0].stressMaximum, Math.floor(100000 / 7));
  assert.match(caps.discovery.liveDesign, /--live-options/);
  assert.match(caps.discovery.liveDesign, /--discovery/);
  assert.equal(
    caps.discovery.liveRequestSchema.properties.free.uniqueItems,
    true,
  );
  const { liveRequest } = run([...fromProblem, "--live-options"]).explorer;
  assert.deepEqual(liveRequest.inputs, { [named.aliases.length]: 2 });
  assert.equal(liveRequest.stress, true);
  assert.equal(liveRequest.objective, square);
  const solve = [...fromProblem, "--live", "trial.json"];
  await writeFile(
    file("trial.json"),
    JSON.stringify({ ...liveRequest, free: [named.aliases.length] }),
  );
  const resultLive = run(solve);
  assert.equal(resultLive.results, null);
  assert.equal(resultLive.explorer.live.match, true);
  assert.deepEqual(resultLive.explorer.live.point.inputs, {
    [named.aliases.length]: 3,
  });
  assert.equal(resultLive.explorer.live.point.scores[0], 2.9 ** 2);
  const scan = run([...solve, "--discovery"]).explorer;
  assert.deepEqual(scan.live, resultLive.explorer.live);
  assert.deepEqual(scan.discovery.current.inputs, scan.live.point.inputs);
  run([...fromProblem, "--discovery"], 2);
  run([...fromProblem, "--live-options", "--discovery"], 2);
  const keptLive = await edit(
    "problems.manifold",
    "live.manifold",
    discover.documentId,
    [
      {
        operation: "keepProblemDesign",
        problem,
        name: "Sized",
        inputs: resultLive.explorer.live.point.inputs,
        stress: true,
      },
    ],
  );
  assert(keptLive.documentId !== discover.documentId);
  assert.equal(
    run(["design-space", "live.manifold"]).scenarios.at(-1).label,
    "Sized",
  );
  for (const flags of [
    ["--case", "0"],
    ["--live-options"],
    ["--adaptive", "8"],
  ])
    run([...solve, ...flags], 2);
  run(["design-space", "problems.manifold", "--live-options"], 2);
  await writeFile(
    file("trial.json"),
    JSON.stringify({ ...liveRequest, free: [square] }),
  );
  run(solve, 2);
  const stressed = run([
    ...fromProblem,
    "--adaptive",
    "8",
    "--stress",
  ]).explorer;
  assert.deepEqual(stressed.adaptive.stress, plan);
  assert.equal(stressed.adaptive.evaluations, 56);
  assert.equal(stressed.selected.stress.draws.passed, 4);
  assert.equal(stressed.selected.stress.corners.passed, 2);
  // Goal limits alone can switch a match when every requirement passes.
  const [neighbor] = stressed.selected.neighbors;
  assert.equal(neighbor.id, named.aliases.length);
  assert.equal(neighbor.pass, true);
  assert.notEqual(neighbor.matches, stressed.selected.matches);
  for (const point of stressed.samples.items)
    assert(
      Math.abs(
        point.scores[0] - (point.inputs[named.aliases.length] - 0.1) ** 2,
      ) < 1e-12,
    );
  const sampled = run([...fromProblem, "--adaptive", "8", "--case", "all"]);
  assert.equal(sampled.explorer.adaptive.stress, undefined);
  assert.equal(sampled.results, null);
  assert.equal(sampled.explorer.savedProblem.id, problem);
  assert.equal(sampled.explorer.adaptive.budget, 8);
  assert.equal(sampled.explorer.summary.total, 8);
  assert.equal(sampled.explorer.adaptive.coverage[0].distinct, 8);
  assert.equal(sampled.explorer.adaptive.coverage[0].id, named.aliases.length);
  assert(sampled.explorer.matches.items.length);
  for (const point of sampled.explorer.matches.items) {
    assert(point.scores[0] >= 5);
    assert(
      Math.abs(point.scores[0] - point.inputs[named.aliases.length] ** 2) <
        1e-12,
    );
  }
  assert(sampled.explorer.summary.matched < sampled.explorer.summary.total);
  assert.equal(sampled.explorer.improvements, undefined);
  const successful = run([...fromProblem, "--adaptive", "8", "--improvements"]);
  assert.equal(
    successful.explorer.improvements.baselineMatches,
    sampled.explorer.summary.matched,
  );
  assert.deepEqual(successful.explorer.improvements.rows, []);

  // The original length never exceeds 3 m. The lower stress endpoint
  // reduces its best area from 9 to 8.41 m², below the new threshold.
  const stricter = await edit(
    "problems.manifold",
    "strict.manifold",
    named.documentId,
    [
      {
        operation: "saveEngineeringProblem",
        id: problem,
        name: "Tighter area",
        space: discover.problems[0].space,
        stress: plan,
        limits: { [square]: 8.7 },
      },
    ],
  );
  const diagnosis = [
    "design-space",
    "strict.manifold",
    "--problem",
    problem,
    "--adaptive",
    "8",
    "--stress",
    "--improvements",
  ];
  const screened = run([
    ...diagnosis,
    "--expansion",
    "0",
    "--improvement-inputs",
    named.aliases.length,
  ]);
  assert.equal(screened.documentId, stricter.documentId);
  const { improvements } = screened.explorer;
  assert.equal(improvements.baselineMatches, 0);
  assert.equal(improvements.expansion, 0);
  assert(
    improvements.rows.every((row) =>
      ["low", "high", "both"].includes(row.kind),
    ),
  );
  const reduced = improvements.rows.find((row) => row.kind === "low");
  assert(reduced.matched > 0);
  assert.equal(reduced.before.low, -0.1);
  assert.equal(reduced.after.high, 0.1);
  assert(
    (reduced.witness.inputs[named.aliases.length] + reduced.after.low) ** 2 >=
      8.7,
  );
  const extended = run([...diagnosis, "--expansion", "0.05"]).explorer
    .improvements;
  const upper = extended.rows.find((row) => row.kind === "upperBound");
  assert(upper.witness.scores[0] >= 8.7);
  assert(upper.after.high > 3 && upper.after.high <= 3.1);
  assert(upper.witness.inputs[named.aliases.length] <= upper.after.high);
  const settings = applyDesignChange(
    screened.explorer.problem.space,
    plan,
    upper,
  );
  assert.equal(settings.space.variables[0].high, upper.after.high);
  assert.equal(screened.explorer.problem.space.variables[0].high, 3);
  await edit("strict.manifold", "alternative.manifold", screened.documentId, [
    {
      operation: "saveEngineeringProblem",
      name: "Revised area",
      ...settings,
      limits: screened.explorer.limits,
      as: "revision",
    },
    {
      operation: "keepProblemDesign",
      problem: "$revision",
      inputs: upper.witness.inputs,
      stress: true,
      name: "Longer part",
    },
  ]);
  const alternative = run(["design-space", "alternative.manifold"]);
  assert.deepEqual(alternative.problems[0], screened.problems[0]);
  assert.equal(
    alternative.problems[1].space.variables[0].high,
    upper.after.high,
  );
  assert.deepEqual(alternative.problems[1].stress, plan);
  assert.equal(alternative.scenarios.at(-1).label, "Longer part");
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
  for (const args of [
    ["--levers"],
    ["--adaptive", "8", "--lever-options", "lever.json"],
    ["--stress"],
    ["--improvements"],
    ["--adaptive", "8", "--expansion", "0.1"],
    ["--adaptive", "8", "--improvement-inputs", named.aliases.length],
    ["--adaptive", "8", "--improvements", "--expansion", "-1"],
    ["--adaptive", "8", "--improvements", "--expansion", "1e999"],
    ["--adaptive", "8", "--improvements", "--improvement-inputs", square],
    ["--adaptive", "8", "--stress", "--stress"],
    ["--reference", "0"],
    ["--selection", "0"],
    ["--adaptive", "0"],
    ["--adaptive", "1.5"],
    ["--adaptive", "10001"],
    ["--adaptive", "8", "--index", "8"],
    ["--adaptive", "8", "--case", "1"],
    ["--adaptive", "8", "--selection", "0,,1"],
  ])
    run([...fromProblem, ...args], 2);
  run(["design-space", "study.manifold", "--plot", plot, "--adaptive", "5"], 2);
  run([...fromProblem, "--plot", plot], 2);
  run(["design-space", "problems.manifold", "--problem", "missing"], 2);
  for (const op of [
    {
      operation: "keepProblemDesign",
      problem,
      inputs: { [named.aliases.length]: 2 },
      name: "Invalid",
      stress: "yes",
    },
    {
      operation: "saveEngineeringProblem",
      id: problem,
      name: "Invalid",
      space: discover.problems[0].space,
      stress: { ...plan, ranges: [{ input: "$missing", low: -1, high: 1 }] },
    },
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
  const fine = run([
    "design-space",
    "large.manifold",
    "--problem",
    problem,
    "--adaptive",
    "12",
    "--index",
    "1",
    "--reference",
    "0",
    "--selection",
    "0,1",
    "--limit",
    "2",
  ]);
  assert.equal(fine.documentId, oversized.documentId);
  assert.equal(fine.results, null);
  assert.equal(fine.explorer.samples.items.length, 2);
  assert.equal(fine.explorer.samples.pagination.total, 12);
  assert.equal(fine.explorer.selected.index, 1);
  assert.equal(fine.explorer.reference.index, 0);
  assert.deepEqual(
    fine.explorer.group.items.map((p) => p.index),
    [0, 1],
  );
  assert.deepEqual(fine.problems, big.problems);
  const keepSample = {
    operation: "keepProblemDesign",
    problem,
    inputs: fine.explorer.selected.inputs,
    name: "Adaptive trial",
  };
  await edit("large.manifold", "adaptive.manifold", fine.documentId, [
    keepSample,
  ]);
  const trialDiff = run(["diff", "large.manifold", "adaptive.manifold"]);
  assert.deepEqual(trialDiff.problems, []);
  assert.equal(trialDiff.scenarios.length, 1);
  assert.equal(trialDiff.scenarios[0].after.label, keepSample.name);
  assert.equal(trialDiff.scenarios[0].after.active, false);
  await edit(
    "large.manifold",
    "stale.manifold",
    named.documentId,
    [keepSample],
    6,
  );
  await edit(
    "large.manifold",
    "invalid.manifold",
    fine.documentId,
    [
      keepSample,
      {
        ...keepSample,
        name: "Outside",
        inputs: { [named.aliases.length]: 4.1 },
      },
    ],
    2,
  );
  await assert.rejects(access(file("invalid.manifold")), { code: "ENOENT" });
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
} finally {
  await rm(dir, { force: true, recursive: true });
}
console.log(
  "Design Space CLI: adaptive previews, exact candidates, guarded plots, aliases, units, ranking, Undo, diff and rollback pass.",
);
