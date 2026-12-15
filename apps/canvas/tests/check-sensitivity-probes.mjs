import assert from "node:assert/strict";
import { RegionSession } from "../src/regions/document.ts";
import { setDesignSpace } from "../src/regions/designSpaceEdits.ts";
import { jointSensitivity } from "../src/regions/jointSensitivity.ts";

const s = new RegionSession();
const [supply, load, power, current] = [
  "supply=10 V",
  "load=10 ohm",
  "power=supply^2/load",
  "current=supply/load",
].map((text) => {
  const id = s.create();
  assert.equal(s.write(id, text).ok, true);
  return id;
});
s.setResultDisplayUnit(power, "kW");
const plot = s.addPlot(power, supply);
setDesignSpace(s, plot, {
  variables: [{ id: supply, low: 8, high: 12, steps: 3 }],
  objective: { id: power, mode: "min" },
  requirements: [],
  cases: [
    { name: "Fixed", inputs: { [load]: 10 } },
    { name: "Open", inputs: { [load]: 0 } },
  ],
});
const original = s.state;
const goals = [
  { output: power, mode: "atMost", target: 0.02 },
  { output: current, mode: "atLeast", target: 0.5 },
];
const compare = (cases, low = 0, high = 20) =>
  jointSensitivity(
    original,
    {
      goals,
      inputs: [{ input: supply, low: 8, high: 12 }],
      ...(cases ? { study: { plot, cases } } : {}),
    },
    [[{ input: load, low, high, unit: "ohm" }]],
  ).rows[0].probes;
const plain = compare();
assert.deepEqual(
  plain.map((r) => r.value),
  [9, 11],
);
assert.ok(Math.abs(plain[1].results[0].achieved - 100 / 11 / 1000) < 1e-15);
assert.equal(plain[0].results[1].achieved, 10 / 9);
const probes = compare([0, 1]);
assert.deepEqual(
  probes.map((p) => p.results.map((r) => r.caseIndex)),
  [
    [0, 1],
    [1, 0],
  ],
);
assert.equal(probes[0].results[1].name, "Fixed");
assert.equal(probes[1].results[0].achieved, 0.01);
assert.deepEqual(
  compare([1], 10, 20).map((r) => r.value),
  [10.5],
);
assert.deepEqual(
  compare([1], 11, 13).map((r) => r.value),
  [11],
);
for (const probe of compare([0, 2])) {
  assert.equal(probe.results[0].achieved, null);
  assert.equal(probe.results[0].met, false);
  assert.equal(probe.results[0].name, "Open");
}
assert.equal(original, s.state);
s.dispose();
console.log(
  "Fixed-design probes preserve units, hold baseline assignments, clamp steps and track changing limiting cases and unresolved readings.",
);
