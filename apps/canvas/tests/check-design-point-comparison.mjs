import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { evaluateDesignSpace } from "../src/regions/designSpace.ts";
import {
  compareDesignPoints,
  summarizeDesignSelection,
} from "../src/regions/designPointComparison.ts";

const session = new RegionSession();
try {
  const [x, offset, response, check, inverse, inverseCheck] = [
    "x = 1",
    "offset = 0",
    "response = (x + offset) * 1 W",
    "response < 5 W",
    "inverse = 1 / (x - 2)",
    "inverse >= 0",
  ].map((text) => {
    const id = session.create();
    assert.ok(session.write(id, text).ok);
    return id;
  });
  const space = {
    variables: [{ id: x, low: 1, high: 5, steps: 5 }],
    objective: { id: response, mode: "target", target: 3 },
    objectives: [{ id: x, mode: "min" }],
    requirements: [check],
    cases: [{ name: "High", inputs: { [offset]: 1 } }],
  };
  const page = session.state;
  const run = (study) => evaluateDesignSpace(page, study);
  const result = run(space);
  assert.equal(compareDesignPoints(space, result, 0), null);
  assert.equal(summarizeDesignSelection(space, result), null);
  const inspect = {
    ...space,
    reference: 0,
    selected: 3,
    selection: [3, 2, 1, 0],
  };
  assert.equal(run(inspect), result);
  const compare = compareDesignPoints(inspect, result, 3);
  assert.equal(compare.reference, 0);
  assert.equal(compare.selected, 3);
  assert.equal(compare.referencePass, true);
  assert.equal(compare.selectedPass, false);
  assert.deepEqual(compare.inputs, [{ id: x, a: 1, b: 4, delta: 3 }]);
  // The target errors tie, while the underlying readings differ, and
  // the worst error moves from the nominal case to High.
  assert.deepEqual(compare.objectives[0], {
    id: response,
    mode: "target",
    a: 2,
    b: 2,
    delta: 0,
    aWorstCase: 0,
    bWorstCase: 1,
  });
  assert.deepEqual(compare.cases[1].objectives[0], {
    id: response,
    a: 2,
    b: 5,
    delta: 3,
  });
  assert.deepEqual(compare.cases[1].margins[0], {
    id: check,
    unit: "W",
    a: 3,
    b: 0,
    delta: -3,
    aPass: true,
    bPass: false,
  });
  const swapped = compareDesignPoints({ ...inspect, reference: 3 }, result, 0);
  assert.equal(swapped.inputs[0].delta, -3);
  assert.equal(swapped.cases[1].margins[0].delta, 3);
  const summary = summarizeDesignSelection(inspect, result);
  assert.equal(summary.total, 4);
  assert.equal(summary.passed, 3);
  assert.equal(summary.failed, 1);
  assert.equal(summary.unresolved, 0);
  assert.equal(summary.frontier, 2);
  assert.equal(summary.best, 1);
  assert.deepEqual(summary.candidates, [1, 2, 0]);
  assert.deepEqual(summary.inputs, [{ id: x, low: 1, high: 4, resolved: 4 }]);
  assert.deepEqual(summary.objectives[0], {
    id: response,
    mode: "target",
    low: 1,
    high: 2,
    resolved: 4,
  });
  assert.deepEqual(summary.cases, [
    { name: "Nominal", passed: 4, failed: 0, unresolved: 0 },
    { name: "High", passed: 3, failed: 1, unresolved: 0 },
  ]);
  assert.equal(
    summarizeDesignSelection({ ...inspect, selection: [3, 4] }, result).best,
    null,
  );
  const partial = {
    ...inspect,
    objectives: [{ id: inverse, mode: "max" }],
    requirements: [inverseCheck],
    selection: [0, 1, 2],
  };
  const unresolved = run(partial);
  const missing = compareDesignPoints(partial, unresolved, 1);
  assert.equal(missing.selectedPass, null);
  assert.equal(missing.objectives[1].delta, null);
  assert.equal(missing.cases[0].margins[0].b, null);
  assert.equal(missing.cases[0].margins[0].delta, null);
  assert.equal(missing.cases[0].margins[0].bPass, null);
  const brushed = summarizeDesignSelection(partial, unresolved);
  assert.equal(brushed.unresolved, 1);
  assert.equal(brushed.passed, 1);
  assert.equal(brushed.failed, 1);
  assert.deepEqual(brushed.objectives[1], {
    id: inverse,
    mode: "max",
    low: -1,
    high: 1,
    resolved: 2,
  });
  const unknown = summarizeDesignSelection(
    { ...partial, selection: [1] },
    unresolved,
  );
  assert.deepEqual(unknown.objectives[1], {
    id: inverse,
    mode: "max",
    low: null,
    high: null,
    resolved: 0,
  });
  assert.ok(Object.isFrozen(brushed.objectives[1]));
  assert.ok(Object.isFrozen(compare.cases[1].margins));
  assert.equal(page, session.state);
} finally {
  session.dispose();
}
console.log(
  "Design point comparisons and selection summaries preserve strict margins, score direction, ranking and unknowns.",
);
