import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { evaluateDesignSpace } from "../src/regions/designSpace.ts";
import {
  designProblem,
  exploreDesigns,
} from "../src/regions/designExplorer.ts";

function worksheet(rows) {
  const session = new RegionSession();
  const ids = rows.map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  return { session, ids };
}

{
  const { session, ids } = worksheet([
    "x = 100 cm",
    "y = 0",
    "bias = 1 m",
    "cap = 8 m",
    "reserve = 0.5 m",
    "shifted = x + bias",
    "performance = 2*shifted",
    "cost = 2*x + bias + y*1 m",
    "cost <= cap - reserve",
    "unrelated = 42",
  ]);
  const [x, y, bias, cap, reserve, , performance, cost, check] = ids;
  const space = {
    variables: [
      { id: x, low: 1, high: 3, steps: 3 },
      { id: y, low: 0, high: 1, steps: 2 },
    ],
    objective: { id: performance, mode: "max" },
    objectives: [
      { id: cost, mode: "min" },
      { id: x, mode: "target", target: 2 },
    ],
    requirements: [check],
    cases: [{ name: "High", inputs: { [bias]: 3 } }],
    constants: [cap],
    uncertainty: {
      ranges: [{ id: bias, low: 0.5, high: 2 }],
      samples: 20,
      seed: 1,
    },
  };
  const problem = designProblem(session.state, space);
  assert.equal(problem.variables[0].unit, "cm");
  assert.equal(problem.variables[0].scale, 0.01);
  assert.equal(problem.variables[0].baseUnit, "m");
  assert.equal(problem.variables[0].value, 1);
  assert.equal(problem.goals[0].name, "performance");
  assert.equal(problem.goals[0].unit, "m");
  assert.deepEqual(problem.goals[0].inputs, [x, bias]);
  assert.deepEqual(problem.goals[2].inputs, [x]);
  assert.deepEqual(
    new Set(problem.requirements[0].inputs),
    new Set([x, y, bias, cap, reserve]),
  );
  assert.equal(problem.requirements[0].text, "cost <= cap - reserve");
  assert.deepEqual(
    problem.assumptions.map((a) => a.id),
    [bias, cap, reserve],
  );
  assert.deepEqual(problem.assumptions[0].cases, [1]);
  assert.equal(problem.assumptions[1].constant, true);
  assert.equal(problem.assumptions[2].constant, false);
  assert.deepEqual(
    problem.assumptions[0].uncertainty,
    space.uncertainty.ranges[0],
  );
  assert.deepEqual(
    problem.cases.map((c) => c.name),
    ["Nominal", "High"],
  );
  assert.throws(() =>
    designProblem(session.state, { ...space, constants: [x] }),
  );

  const result = evaluateDesignSpace(session.state, space);
  const explore = (filters) => exploreDesigns(problem, result, filters);
  const all = explore();
  assert.equal(all.caseIndex, -1);
  assert.equal(all.passed, 3);
  assert.equal(all.failed, 3);
  assert.equal(all.unresolved, 0);
  assert.deepEqual(all.ranked, [1, 0, 3]);
  assert.deepEqual(all.frontier, [1, 0]);
  assert.deepEqual(
    all.goals.map((g) => g.bestMatch?.index),
    [1, 0, 1],
  );
  assert.deepEqual(all.nearMisses, []);
  assert.deepEqual(all.variables, [
    { id: x, low: 1, high: 2 },
    { id: y, low: 0, high: 1 },
  ]);
  const exact = explore({ limits: { [performance]: 6, [cost]: 7, [x]: 0 } });
  assert.deepEqual(exact.ranked, [1]);
  assert.deepEqual(exact.frontier, [1]);
  assert.equal(exact.excluded, 2);
  assert.equal(exact.matchesAll, 1);
  assert.deepEqual(
    exact.goals.map((g) => g.bestMatch),
    [
      { index: 1, score: 6 },
      { index: 1, score: 7 },
      { index: 1, score: 0 },
    ],
  );
  assert.deepEqual(
    exact.goals.map(({ bestMatch, ...g }) => g),
    [
      { id: performance, low: 4, high: 6, excluded: 2, relief: null },
      { id: cost, low: 5, high: 7, excluded: 0, relief: null },
      { id: x, low: 0, high: 1, excluded: 2, relief: null },
    ],
  );
  assert.deepEqual(exact.variables[0], { id: x, low: 2, high: 2 });

  // Each proposed change alone admits at least one design from this sample.
  const limits = { [performance]: 6, [cost]: 6 };
  const empty = explore({ limits });
  assert.deepEqual(empty.ranked, []);
  assert(empty.goals.every((g) => g.bestMatch === null));
  assert.deepEqual(empty.frontier, []);
  assert.deepEqual(empty.variables[0], { id: x, low: null, high: null });
  assert.deepEqual(
    empty.goals.map((g) => g.relief),
    [4, 7, null],
  );
  for (const { id, relief } of empty.goals) {
    if (relief === null) continue;
    assert.ok(explore({ limits: { ...limits, [id]: relief } }).ranked.length);
  }
  assert.deepEqual(
    explore({ limits: { [performance]: 9, [cost]: 4 } }).goals.map(
      (g) => g.relief,
    ),
    [null, null, null],
  );
  assert.equal(explore({ limits: { [cost]: 5, [x]: 0 } }).goals[2].relief, 1);

  const nominal = explore({ caseIndex: 0, limits: { [performance]: 6 } });
  assert.deepEqual(nominal.ranked, [2, 1, 4]);
  assert.deepEqual(nominal.frontier, [2, 1]);
  assert.equal(nominal.passed, 5);
  assert.equal(nominal.passesAll, 3);
  assert.equal(nominal.matchesAll, 1);
  assert.equal(nominal.points[2].pass, true);
  assert.equal(result.points[2].pass, false);
  assert.equal(explore({ caseIndex: 0 }).points, nominal.points);
  assert.ok(Object.isFrozen(nominal.points[2].scores));
  assert.deepEqual(explore({ caseIndex: 1 }).points[1].scores, [10, 7, 0]);
  assert.deepEqual(explore(), all);

  for (const invalid of [
    null,
    [],
    { weight: 0 },
    ...[-2, 2, 0.5, NaN, null, "0"].map((caseIndex) => ({ caseIndex })),
    ...[
      null,
      [],
      0,
      "6",
      { [y]: 1 },
      { [x]: -1 },
      { [cost]: NaN },
      { [cost]: Infinity },
      { [cost]: "3" },
      { [x]: null },
      { ["__proto__"]: 4 },
    ].map((limits) => ({ limits })),
  ])
    assert.throws(() => explore(invalid));
  session.dispose();
}

// No design passes every case. Nominal remains inspectable. Missing objectives
// are never ranked or presented as near misses, even if a known check fails.
{
  const { session, ids } = worksheet([
    "x = 1",
    "bias = 0",
    "load = x + bias",
    "load <= 3",
    "benefit = 1/(x - 2)",
  ]);
  const [x, bias, , check, benefit] = ids;
  const space = {
    variables: [{ id: x, low: 1, high: 3, steps: 3 }],
    objective: { id: benefit, mode: "max" },
    requirements: [check],
    cases: [{ name: "Extreme", inputs: { [bias]: 3 } }],
  };
  const problem = designProblem(session.state, space);
  const result = evaluateDesignSpace(session.state, space);
  const all = exploreDesigns(problem, result);
  assert.deepEqual(all.ranked, []);
  assert.deepEqual(all.nearMisses, [0, 2]);
  assert.equal(all.goals[0].low, null);
  assert.equal(all.goals[0].high, null);
  assert.equal(all.failed, 3);
  const nominal = exploreDesigns(problem, result, { caseIndex: 0 });
  assert.deepEqual(nominal.ranked, [2, 0]);
  assert.equal(nominal.unresolved, 1);
  assert.equal(nominal.failed, 0);
  assert.equal(nominal.passesAll, 0);
  assert.equal(nominal.matchesAll, 0);
  assert.deepEqual(nominal.nearMisses, []);
  session.dispose();
}

console.log(
  "Design dependencies, case filters, trade-offs and near misses passed.",
);
