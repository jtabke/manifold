import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { jointTarget } from "../src/regions/jointTarget.ts";
import {
  necessaryBounds,
  supportsSolutions,
} from "../src/regions/necessaryBounds.ts";

function fixture(...texts) {
  const s = new RegionSession();
  const ids = texts.map((text) => {
    const id = s.create();
    assert.equal(s.write(id, text).ok, true);
    return id;
  });
  return [s, ...ids];
}
const axis = (input, low, high) => ({ input, low, high });
const bound = (report, id) => report.bounds.find((r) => r.input === id);
function close(x, y) {
  assert.ok(
    Math.abs(x - y) < 1e-9 * Math.max(1, Math.abs(y)),
    x + " expected near " + y,
  );
}

// A tight production limit and a minimum output apply to the same machine
// in different environments. Sharing the repeated product is essential.
{
  const [s, size, rate, base, load, , margin, left, score] = fixture(
    "size=7 kg",
    "rate=1800 W/kg",
    "base=15 kg",
    "load=15 kW",
    "capacity=25 kg",
    "margin=100*(capacity-base-size)/capacity",
    "left=size*rate-load",
    "score=min(margin,100*left/(size*rate))",
  );
  const plot = s.addPlot(score, size);
  setDesignSpace(s, plot, {
    variables: [{ id: size, low: 6, high: 12, steps: 3 }],
    objective: { id: score, mode: "max" },
    requirements: [],
    cases: [
      { name: "Heavy", inputs: { [base]: 16 } },
      { name: "Peak", inputs: { [load]: 18000 } },
    ],
  });
  const original = s.state;
  const solve = (cases = [0, 1, 2], max = 2500) =>
    jointTarget(original, {
      study: { plot, cases },
      inputs: [axis(size, 6, 12), axis(rate, 1800, max)],
      goals: [{ output: score, mode: "atLeast", target: 3 }],
    });
  const result = solve();
  const report = necessaryBounds(original, result);
  assert.ok(!report.conflict);
  assert.equal(supportsSolutions(report, result.solutions), true);
  const highest = 25 * 0.97 - 16;
  const minimum = 18000 / (highest * 0.97);
  close(bound(report, size).high, highest);
  close(bound(report, rate).low, minimum);
  assert.ok(bound(report, rate).low <= minimum);
  assert.ok(bound(report, size).high >= highest);
  const heavy = report.steps.find((t) => t.input === size && t.edge === "high");
  assert.equal(heavy.name, "Heavy");
  assert.equal(heavy.caseIndex, 1);
  assert.equal(heavy.source, score);
  assert.ok(heavy.path.includes(margin));
  const peak = report.steps.find((t) => t.input === rate && t.edge === "low");
  assert.equal(peak.name, "Peak");
  assert.ok(peak.path.includes(left));
  assert.equal(peak.unit, "W/kg");
  assert.deepEqual(
    necessaryBounds(original, { ...result, solutions: [] }),
    report,
  );
  const reordered = necessaryBounds(original, solve([2, 1]));
  close(bound(reordered, rate).low, minimum);
  assert.ok(bound(necessaryBounds(original, solve([2])), rate).low < minimum);
  const contradiction = necessaryBounds(original, solve([1, 2], 2000));
  assert.ok(contradiction.conflict);
  assert.equal(contradiction.contradiction.name, "Peak");
  assert.ok(
    contradiction.contradiction.high < contradiction.contradiction.requiredLow,
  );
  const refuted = {
    ...result,
    solutions: [
      {
        matched: true,
        values: [
          { input: size, value: 12 },
          { input: rate, value: 2400 },
        ],
      },
    ],
  };
  assert.equal(necessaryBounds(original, refuted), undefined);
  assert.equal(s.state, original);
  s.dispose();
}

// The relation only participates in the study. A case owns its overrides,
// including when one is normally a free input. Display conversions happen
// outside the interval calculation.
{
  const [s, source, load, reading, check] = fixture(
    "drive=0.01 kW",
    "load=5",
    "reading=drive/load",
    "drive<11 W",
  );
  s.setResultDisplayUnit(reading, "W");
  const plot = s.addPlot(reading, source);
  setDesignSpace(s, plot, {
    variables: [{ id: source, low: 5, high: 15, steps: 3 }],
    objective: { id: reading, mode: "max" },
    requirements: [check],
    cases: [{ name: "Override", inputs: { [load]: 6 } }],
  });
  const inputs = [axis(source, 0.005, 0.015), axis(load, 2, 10)];
  const goals = [{ output: reading, mode: "atLeast", target: 1.5, unit: "W" }];
  const report = necessaryBounds(
    s.state,
    jointTarget(s.state, { inputs, goals, study: { plot, cases: [1] } }),
  );
  close(bound(report, source).low, 0.009);
  close(bound(report, source).high, 0.011);
  assert.ok(report.steps.some((t) => t.source === check && t.unit === "kW"));
  assert.deepEqual(bound(report, load), axis(load, 2, 10));
  assert.equal(
    necessaryBounds(s.state, jointTarget(s.state, { inputs, goals })),
    undefined,
  );
  const exact = necessaryBounds(
    s.state,
    jointTarget(s.state, {
      inputs: inputs.slice(0, 1),
      goals: [{ output: reading, target: 1.9, tolerance: 0.1 }],
    }),
  );
  close(bound(exact, source).low, 0.009);
  close(bound(exact, source).high, 0.01);
  s.dispose();
}

{
  const [s, x, singular, nonlinear, zero] = fixture(
    "drive=1",
    "singular=10/drive",
    "nonlinear=sin(drive)",
    "zero=drive*0",
  );
  const diagnose = (output, target) =>
    necessaryBounds(
      s.state,
      jointTarget(s.state, {
        inputs: [axis(x, -2, 2)],
        goals: [{ output, target, mode: "atLeast" }],
      }),
    );
  assert.equal(diagnose(singular, 1), undefined);
  assert.equal(diagnose(nonlinear, 0.5), undefined);
  assert.equal(diagnose(zero, 0), undefined);
  assert.equal(diagnose(zero, 1).conflict, true);
  s.dispose();
}

// Affine display units, subtraction and opposite inequalities. No
// solution needs to be sampled in order to derive this outer interval.
{
  const [s, temp, , warm, cool] = fixture(
    "temp=-4 degC",
    "offset=2 K",
    "warm=temp+offset",
    "cool=temp-offset",
  );
  const result = jointTarget(s.state, {
    inputs: [axis(temp, -15, 20)],
    goals: [
      { output: warm, mode: "atMost", target: 0, unit: "°C" },
      { output: cool, mode: "atLeast", target: -9, unit: "°C" },
    ],
  });
  const report = necessaryBounds(s.state, { ...result, solutions: [] });
  close(bound(report, temp).low, -7);
  close(bound(report, temp).high, -2);
  assert.ok(report.steps.every((t) => t.unit === "°C"));
  s.dispose();
}

// A single goal can tighten the same input from different rows.
{
  const [s, x, first, last, score] = fixture(
    "drive=2",
    "pos=drive*2",
    "neg=10-drive",
    "score=min(pos,neg)",
  );
  const limits = necessaryBounds(
    s.state,
    jointTarget(s.state, {
      inputs: [axis(x, 0, 10)],
      goals: [{ output: score, mode: "atLeast", target: 4 }],
    }),
  );
  close(limits.bounds[0].low, 2);
  close(limits.bounds[0].high, 6);
  assert.deepEqual(limits.steps.find((t) => t.edge === "low").path, [
    score,
    first,
  ]);
  assert.deepEqual(limits.steps.find((t) => t.edge === "high").path, [
    score,
    last,
  ]);
  s.dispose();
}

// Exhaustive small-grid safety oracle, independent of the optimizer and
// including negative factors, repeated names and disjunctive extrema.
for (const [formula, score] of [
  ["max(-alpha, beta)", (a, b) => Math.max(-a, b)],
  ["min(alpha, beta)", (a, b) => Math.min(a, b)],
  ["alpha*beta+alpha", (a, b) => a * b + a],
  ["alpha-beta", (a, b) => a - b],
  ["alpha/(beta-5)", (a, b) => a / (b - 5)],
  ["max(min(alpha,beta),-beta)", (a, b) => Math.max(Math.min(a, b), -b)],
]) {
  const [s, x, y, out] = fixture("alpha=1", "beta=2", "score=" + formula);
  for (const mode of ["atLeast", "atMost", "target"]) {
    const result = jointTarget(s.state, {
      inputs: [axis(x, -3, 3), axis(y, -3, 3)],
      goals: [
        {
          output: out,
          mode,
          target: 1,
          ...(mode === "target" ? { tolerance: 0.5 } : {}),
        },
      ],
    });
    const proof = necessaryBounds(s.state, { ...result, solutions: [] });
    if (!proof) continue;
    for (let a = -3; a <= 3; a += 0.25)
      for (let b = -3; b <= 3; b += 0.25) {
        const v = score(a, b);
        if (
          mode === "target"
            ? Math.abs(v - 1) > 0.5
            : mode === "atLeast"
              ? v < 1
              : v > 1
        )
          continue;
        assert.ok(!proof.conflict, formula);
        for (const [id, input] of [
          [x, a],
          [y, b],
        ]) {
          const { low, high } = bound(proof, id);
          assert.ok(
            input >= low && input <= high,
            [formula, a, b, mode, input, low, high].join(" "),
          );
        }
      }
  }
  s.dispose();
}
console.log(
  "Necessary bounds: shared products, case intersections, strict checks, display units, conflicts, held assumptions, unsupported domains and signed grid witnesses pass.",
);
