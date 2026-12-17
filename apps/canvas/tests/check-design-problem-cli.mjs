import assert from "node:assert/strict";
import { writeFile, access } from "node:fs/promises";
import { applyDesignChange } from "manifold-canvas/headless";
import { withDesignCli } from "./design-space-cli-fixture.mjs";
await withDesignCli(async ({ caps, base, authored, run, edit, file }) => {
  const { plot } = authored.aliases;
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
  await writeFile(
    file("lever.json"),
    JSON.stringify({ inputs: [authored.aliases.y] }),
  );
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
});
console.log(
  "Design problem CLI: live replay, adaptive searches, stress, assumption changes and invalid requests pass.",
);
