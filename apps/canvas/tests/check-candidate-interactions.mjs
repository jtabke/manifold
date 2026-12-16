import assert from "node:assert/strict";
import {
  candidateCrossover,
  crossoverPoint,
  prepareCrossover,
} from "../src/regions/candidateCrossover.ts";
import {
  candidateInteractionMap,
  discoverInteractions,
  prepareInteractionSampler,
} from "../src/regions/candidateInteractions.ts";
import { RegionSession } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { previewValues } from "../src/regions/exploration.ts";

function fixture(...rows) {
  const s = new RegionSession();
  return [
    s,
    ...rows.map((text) => {
      const id = s.create();
      assert.equal(s.write(id, text).ok, true, text);
      return id;
    }),
  ];
}

{
  const [s, width, depth, factor, pivot, score, check] = fixture(
    "width=1 cm",
    "depth=10 mm",
    "factor=1",
    "pivot=35 mm",
    "score=factor*(width+depth-pivot)",
    "score<=20 mm",
  );
  s.setResultDisplayUnit(score, "mm");
  const plot = s.addPlot(score, width);
  setDesignSpace(s, plot, {
    variables: [width, depth].map((id) => ({
      id,
      low: 0.01,
      high: 0.02,
      steps: 3,
    })),
    objective: { id: score, mode: "max" },
    requirements: [check],
    cases: [{ name: "Fixed pivot", inputs: { [pivot]: 0.035 } }],
  });
  const design = s.saveScenario("Reverse", [
    { region: factor, text: "factor=-1" },
  ]);
  const page = s.state;
  const ids = [page.active, design];
  const common = {
    plot,
    pair: ids,
    output: score,
    outputUnit: "mm",
    caseIndex: 1,
    mode: "max",
  };
  const sampler = prepareInteractionSampler(page, ids, common);
  assert.deepEqual(
    sampler.inputs.map((a) => a.input),
    [width, depth],
  );
  assert.throws(() => sampler.sample({ [pivot]: 35 }));
  assert.throws(() => sampler.sample({ [width]: NaN }));
  assert.equal(sampler.sample({ [width]: 2, [depth]: 20 }).leader, 0);
  const scan = discoverInteractions(page, ids, common);
  assert.equal(scan.total, 1);
  assert.equal(scan.tested, 1);
  assert.equal(scan.truncated, false);
  assert.ok(scan.evaluations <= 10000);
  assert.equal(scan.findings.length, 1);
  assert.ok(!Object.isFrozen(ids));
  const [{ kind, x, y, request }] = scan.findings;
  assert.deepEqual([kind, x, y], ["lead", 2, 20]);
  const map = candidateInteractionMap(page, ids, request);
  assert.deepEqual(map.input, { label: "width", unit: "cm" });
  assert.deepEqual(map.second, { label: "depth", unit: "mm" });
  assert.deepEqual(map.reference, { x: 0, y: 0 });
  const cell = (x, y) =>
    map.points[map.xs.indexOf(x) + map.xs.length * map.ys.indexOf(y)];
  assert.deepEqual(
    [cell(1, 10), cell(x, 10), cell(1, y), cell(x, y)].map((p) => p.leader),
    [1, 1, 1, 0],
  );
  assert.equal(cell(x, y).value, 2);
  assert.ok(Math.abs(cell(x, y).readings[0].value - 5) < 1e-9);
  assert.equal(map.evaluations, 2 * map.xs.length * map.ys.length);
  assert.throws(() => {
    map.points[0].readings[0].value = 3;
  });
  assert.equal(s.state, page);
  assert.deepEqual(discoverInteractions(page, ids, common), scan);

  // Force the exact current values onto a non-aligned grid and exercise
  // row/column identity, clipped references and a third held input.
  const held = [{ input: pivot, value: 50, unit: "mm" }];
  const manual = {
    ...request,
    caseIndex: 0,
    low: 0.1,
    high: 4,
    samples: 5,
    second: { ...request.second, low: 7, high: 24, samples: 3 },
    held,
  };
  const manualMap = candidateInteractionMap(page, ids, manual);
  assert.deepEqual(manualMap.reference, { x: 1, y: 1 });
  assert.equal(manualMap.xs[1], 1);
  assert.equal(manualMap.ys[1], 10);
  assert.equal(manualMap.points.length, 15);
  assert.equal(manualMap.points[6].readings[1].pass, false);
  assert.equal(manualMap.points[6].leader, 1);
  const clip = candidateInteractionMap(page, ids, { ...manual, low: 2 });
  assert.equal(clip.reference.x, 0);
  const fixed = candidateInteractionMap(page, ids, { ...manual, caseIndex: 1 });
  assert.deepEqual(fixed.overrides, ["pivot · Fixed pivot"]);
  assert.equal(fixed.points[6].readings[1].pass, true);
  assert.equal(
    candidateInteractionMap(page, ids, { ...manual, caseIndex: "all" })
      .evaluations,
    60,
  );
  assert.deepEqual(crossoverPoint(page, design, manual, 4, undefined, 24), {
    [width]: 0.04,
    [depth]: 0.024,
    [factor]: -1,
    [pivot]: 0.05,
  });
  const trial = previewValues(page, [{ input: factor, value: -1 }]);
  const live = { ...manual, pair: [page.active, "trial"] };
  const preview = candidateInteractionMap(page, [page.active], live, trial);
  assert.deepEqual(preview.points, manualMap.points);
  assert.deepEqual(
    crossoverPoint(page, "trial", live, 4, trial, 24),
    crossoverPoint(page, design, manual, 4, undefined, 24),
  );
  assert.throws(() => crossoverPoint(page, design, manual, 4));
  assert.throws(() => crossoverPoint(page, design, manual, 4, undefined, 11));
  assert.throws(() => crossoverPoint(page, design, manual, 1.1, undefined, 24));
  assert.throws(() =>
    crossoverPoint(
      page,
      design,
      { ...manual, second: undefined, held: undefined },
      4,
      undefined,
      24,
    ),
  );
  assert.throws(() => candidateCrossover(page, ids, manual));
  assert.throws(() =>
    candidateInteractionMap(page, ids, { ...request, second: undefined }),
  );
  assert.throws(() => discoverInteractions(page, ids, manual));
  for (const patch of [
    { second: null },
    { second: {} },
    { second: { ...manual.second, input: width } },
    { second: { ...manual.second, unit: "cm" } },
    { second: { ...manual.second, samples: 1 } },
    { second: { ...manual.second, extra: true } },
    { samples: 2000 },
    { second: undefined },
    { held: null },
    { held: [null] },
    { held: [...held, ...held] },
    { held: [{ ...held[0], input: depth }] },
    { held: [{ ...held[0], unit: "cm" }] },
    { held: [{ ...held[0], value: Infinity }] },
    { held: [{ ...held[0], extra: true }] },
    { held: [{ ...held[0], input: "missing" }] },
  ])
    assert.throws(() => prepareCrossover(page, ids, { ...manual, ...patch }));

  // Both designs can share an anchor that is different from the worksheet.
  const first = s.saveScenario("Wide", [
    { region: width, text: "width=1.5 cm" },
  ]);
  const other = s.saveScenario("Wide reverse", [
    { region: width, text: "width=1.5 cm" },
    { region: factor, text: "factor=-1" },
  ]);
  const pair = [first, other];
  const shared = candidateInteractionMap(s.state, pair, { ...request, pair });
  assert.equal(shared.xs[shared.reference.x], 1.5);
  assert.equal(
    prepareInteractionSampler(s.state, pair, { ...common, pair }).inputs[0]
      .current,
    1.5,
  );
  s.dispose();
}

for (const [expr, expected] of [
  ["x*y+bias", "target"],
  ["bias+x", "none"],
  ["(x+y)*bias", "none"],
  ["bias/(1-x*y)", "none"],
]) {
  const [s, x, y, bias, score, check] = fixture(
    "x=0",
    "y=0",
    "bias=0",
    "score=" + expr,
    "score<0.9",
  );
  const plot = s.addPlot(score, x);
  const space = {
    variables: [x, y].map((id) => ({ id, low: 0, high: 1, steps: 3 })),
    objective: { id: score, mode: "min" },
    requirements: [],
    cases: [],
  };
  setDesignSpace(s, plot, space);
  const second = s.saveScenario("Offset", [{ region: bias, text: "bias=1" }]);
  const ids = [s.state.active, second];
  const common = {
    plot,
    pair: ids,
    output: score,
    caseIndex: "all",
    mode: "min",
  };
  const scan = discoverInteractions(
    s.state,
    ids,
    expected === "target" ? { ...common, target: 0.9 } : common,
  );
  assert.equal(scan.findings[0]?.kind ?? "none", expected);
  if (expected === "target") {
    assert.equal(scan.findings[0].design, 0);
    setDesignSpace(s, plot, { ...space, requirements: [check] });
    const { findings } = discoverInteractions(s.state, ids, common);
    assert.equal(findings[0].kind, "check");
    assert.equal(findings[0].design, 0);
  }
  s.dispose();
}
// A near-anchor switch stays sampled when the map extends beyond it.
// Many cases force partial coverage without exceeding the comparison budget.
{
  const [s, x, y, sign, scale, score] = fixture(
    "x=0.5",
    "y=0.5",
    "factor=1",
    "gain=1",
    "score=factor*(x+y-0.95)*gain",
  );
  const plot = s.addPlot(score, x);
  setDesignSpace(s, plot, {
    variables: [x, y].map((id) => ({ id, low: 0, high: 1, steps: 3 })),
    objective: { id: score, mode: "max" },
    requirements: [],
    cases: Array.from({ length: 30 }, (_, i) => ({
      name: "Load " + i,
      inputs: { [scale]: 1 + i / 100 },
    })),
  });
  const second = s.saveScenario("Opposite", [
    { region: sign, text: "factor=-1" },
  ]);
  const ids = [s.state.active, second];
  const common = {
    plot,
    pair: ids,
    output: score,
    caseIndex: "all",
    mode: "max",
  };
  const scan = discoverInteractions(s.state, ids, common);
  assert.ok(scan.truncated);
  assert.equal(scan.tested, scan.total);
  assert.ok(scan.evaluations <= 10000);
  const [f] = scan.findings;
  assert.equal(f.kind, "lead");
  const map = candidateInteractionMap(s.state, ids, f.request);
  const col = map.xs.indexOf(f.x),
    row = map.ys.indexOf(f.y);
  assert.ok(col > 0 && row > 0);
  assert.equal(map.points[col + row * map.xs.length].leader, 1);
  assert.equal(map.points.at(-1).leader, 0);
  s.dispose();
}
console.log(
  "Interaction discovery, four-corner evidence, map axes, overrides, held inputs, units and exact trial replay pass.",
);
