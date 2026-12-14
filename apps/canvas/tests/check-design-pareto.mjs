import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import {
  createDesignSolver,
  designSpaceDimensions,
  evaluateDesignSpace,
} from "../src/regions/designSpace.ts";
import { designFrontier } from "../src/regions/designPareto.ts";

{
  const session = new RegionSession();
  const [x, y, bias, output, cost, cap, inverse] = [
    "x = 1",
    "y = 0",
    "bias = 1",
    "output = x + bias",
    "cost = 2*x + y + bias",
    "cost <= 10",
    "inverse = 1/(x - 2)",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const space = {
    variables: [
      { id: x, low: 1, high: 4, steps: 4 },
      { id: y, low: 0, high: 1, steps: 2 },
    ],
    objective: { id: output, mode: "max" },
    requirements: [cap],
    cases: [
      { name: "Lower", inputs: { [bias]: 0 } },
      { name: "Higher", inputs: { [bias]: 3 } },
    ],
    objectives: [{ id: cost, mode: "min" }],
  };
  const run = (patch) =>
    evaluateDesignSpace(session.state, { ...space, ...patch });
  const result = run();
  // The lowest output and highest cost occur in different cases. Both
  // designs with x=4 fail the cap only under the positive bias.
  assert.deepEqual(result.ranked, [2, 6, 1, 5, 0, 4]);
  assert.deepEqual(result.frontier, [2, 1, 0]);
  assert.deepEqual(result.points[2].scores, [3, 9]);
  assert.deepEqual(result.points[2].worstCases, [1, 2]);
  assert.deepEqual(
    result.points[2].cases.map((c) => c.values),
    [
      [4, 7],
      [3, 6],
      [6, 9],
    ],
  );
  assert.equal(result.points[3].cases[0].pass, true);
  assert.equal(result.points[3].cases[2].pass, false);
  assert.equal(result.points[2].score, result.points[2].scores[0]);
  assert.equal(result.points[2].worstCase, result.points[2].worstCases[0]);
  assert.equal(result, run({ selected: 6 }));
  assert.ok(Object.isFrozen(result.frontier));
  assert.ok(Object.isFrozen(result.points[2].scores));

  const solver = createDesignSolver(session.state, space);
  const inputs = result.points[2].inputs;
  assert.deepEqual(
    solver({ ...inputs, [bias]: 3 }, "Higher"),
    result.points[2].cases[2],
  );
  assert.deepEqual(solver(inputs, "Nominal"), result.points[2].cases[0]);

  const target = run({ objectives: [{ id: cost, mode: "target", target: 7 }] });
  assert.deepEqual(target.frontier, [2]);
  assert.deepEqual(target.points[2].scores, [3, 2]);
  assert.deepEqual(target.points[5].worstCases, [1, 1]);
  const trade = run({
    objectives: [...space.objectives, { id: y, mode: "max" }],
  });
  assert.deepEqual(trade.frontier, result.ranked);
  const primaryOnly = run({ objectives: [] });
  assert.deepEqual(primaryOnly.frontier, [2, 6]);
  assert.deepEqual(primaryOnly.ranked, [2, 6, 1, 5, 0, 4]);
  const tieBreak = run({ objectives: [{ id: y, mode: "max" }] });
  assert.deepEqual(tieBreak.frontier, [6]);
  assert.deepEqual(tieBreak.ranked, [6, 2, 5, 1, 4, 0]);
  const partial = run({ objectives: [{ id: inverse, mode: "min" }] });
  assert.deepEqual(partial.points[1].scores, [2, null]);
  assert.deepEqual(partial.points[1].worstCases, [1, null]);
  assert.equal(partial.points[1].pass, null);
  assert.equal(partial.cases[0].unresolved, 2);
  assert.match(partial.points[1].cases[0].error, /inverse/);
  assert.deepEqual(partial.frontier, [2, 6, 0, 4]);
  assert.deepEqual(
    run({ cases: [{ name: "Extreme", inputs: { [bias]: 11 } }] }).frontier,
    [],
  );

  for (const objectives of [
    null,
    [space.objective],
    [space.objectives[0], space.objectives[0]],
    [{ id: cost, mode: "target" }],
    [{ id: cost, mode: "max", target: 10 }],
    [{ id: cap, mode: "min" }],
  ])
    assert.throws(() => run({ objectives }));
  const dimensions = designSpaceDimensions(session.state, space);
  assert.ok(dimensions[cost]);
  assert.ok(session.write(cost, "cost = x * 1 m").ok);
  assert.throws(() => run({ dimensions }), /dimensions/);
  session.dispose();
}

// Both values are finite, but the second point's absolute target
// error would overflow. It must be unresolved even without constraints.
{
  const session = new RegionSession();
  const x = session.create();
  assert.ok(session.write(x, "x = 1").ok);
  const large = session.create();
  assert.ok(session.write(large, "large = x*1e308").ok);
  const result = evaluateDesignSpace(session.state, {
    variables: [{ id: x, low: 0, high: 1, steps: 2 }],
    objective: { id: x, mode: "max" },
    objectives: [{ id: large, mode: "target", target: -1e308 }],
    requirements: [],
    cases: [],
  });
  assert.deepEqual(result.frontier, [0]);
  assert.deepEqual(result.points[1].cases[0].values, [1, 1e308]);
  assert.deepEqual(result.points[1].scores, [1, null]);
  assert.equal(result.points[1].pass, null);
  assert.equal(result.cases[0].unresolved, 1);
  session.dispose();
}

// Cross-check against the definition, including equal scores, mixed
// directions and ties straddling 32-point group boundaries.
for (const count of [1, 2, 3, 4, 8]) {
  const goals = Array.from({ length: count }, (_, i) => ({
    id: String(i),
    mode: ["max", "min", "target"][i % 3],
  }));
  const points = Array.from({ length: 133 }, (_, i) => ({
    scores: goals.map(
      (_, j) => ((i % 67) * (j + 3) ** 2 + (i % 67) ** 2) % (7 + j),
    ),
  }));
  const ranked = points
    .map((_, i) => i)
    .filter((i) => i % 11 !== 0)
    .sort((a, b) => points[b].scores[0] - points[a].scores[0]);
  const expected = ranked.filter(
    (i) =>
      !ranked.some((k) => {
        let strict = false;
        for (const [j, goal] of goals.entries()) {
          const a = points[k].scores[j],
            b = points[i].scores[j];
          if (goal.mode === "max" ? a < b : a > b) return false;
          if (a !== b) strict = true;
        }
        return strict;
      }),
  );
  assert.deepEqual(designFrontier(ranked, points, goals), expected);
}

// A full trade-off curve has no dominated points, even at the grid budget.
{
  const ranked = Array.from({ length: 10000 }, (_, i) => i);
  const points = ranked.map((i) => ({ scores: [i, i, i % 3] }));
  const goals = [{ mode: "min" }, { mode: "max" }, { mode: "min" }];
  assert.deepEqual(designFrontier(ranked, points, goals), ranked);
}

console.log(
  "Design Pareto trade-offs, worst-case objectives, ties and unresolved scores passed.",
);
