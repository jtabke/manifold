import assert from "node:assert/strict";
import { evaluationWork, resetEvaluationWork } from "../src/notebook/math.ts";
import { compileIndexedModel } from "../src/regions/indexedModelCompiler.ts";
import {
  modelColumns,
  prepareIndexedModel,
} from "../src/regions/indexedModel.ts";

function worksheet(texts) {
  return {
    regions: Object.entries(texts).map(([id, text]) => ({
      id,
      text,
      mathVersion: 3,
    })),
    active: "original",
    contexts: [{ id: "original", base: {}, overrides: {} }],
  };
}

const page = worksheet({
  output: "power = supply * current",
  middle: "current = supply / resistance",
  input: "supply = 12 V",
  fixed: "resistance = 8 ohm",
  other: "unused = unknown + 42",
  check: "power <= 24 W",
});
const mapping = { input: "input", output: "output", column: 0 };
const compile = (p = page, spec = mapping) => compileIndexedModel(p, spec);
const plan = compile();
const serialized = JSON.stringify(plan);
assert.ok(!serialized.includes("unused") && !serialized.includes("24 W"));
assert.deepEqual(
  new Set(plan.dependencies),
  new Set(["input", "fixed", "middle", "output"]),
);
assert.deepEqual(modelColumns(plan, "V"), {
  header: "Model · power",
  unit: "W",
});
assert.throws(() => modelColumns(plan, "A"), /units/);
assert.throws(() => prepareIndexedModel(plan, ""), /units/);
const predict = prepareIndexedModel(JSON.parse(serialized), "V");
assert.deepEqual([12, null, "bad", 0, NaN, 16].map(predict), [
  18,
  null,
  null,
  0,
  null,
  32,
]);
assert.equal(predict(1e308), null);
assert.equal(predict(8), 8);
for (const invalid of [
  { input: "missing" },
  { output: "missing" },
  { input: "middle" },
  { output: "fixed" },
  { output: "check" },
])
  assert.throws(
    () => compile(page, { ...mapping, ...invalid }),
    /assigned input/,
  );
assert.throws(
  () => compile({ ...page, links: { middle: { resistance: "missing" } } }),
  /assigned input/,
);
assert.throws(
  () => compile(worksheet({ input: "a=1", output: "b=c+2", other: "c=5" })),
  /assigned input/,
);
const feedback = structuredClone(page);
feedback.regions.find((r) => r.id === "fixed").indexedBinding = {
  name: "resistance",
};
assert.throws(() => compile(feedback), /live CSV quantity/);

const scenario = structuredClone(page);
scenario.contexts.push({
  id: "alternative",
  base: {},
  overrides: { fixed: "resistance = 4 ohm" },
});
scenario.active = "alternative";
const alternative = compile(scenario);
assert.notEqual(JSON.stringify(alternative), serialized);
assert.equal(prepareIndexedModel(alternative, "V")(12), 36);
scenario.active = "original";
assert.equal(JSON.stringify(compile(scenario)), serialized);
scenario.regions.find((r) => r.id === "other").text = "unrelated = 11";
assert.equal(JSON.stringify(compile(scenario)), serialized);

const sqrt = prepareIndexedModel(
  compile(worksheet({ input: "amount=4", output: "root=sqrt(amount)" })),
  "",
);
assert.deepEqual([0, 4, -1, 9].map(sqrt), [0, 2, null, 3]);
// A varying exponent can change dimensions. Keep the accepted dimension
// and leave a gap for rows that would turn this area into a volume.
const area = compile(
  worksheet({ input: "scale = 2", output: "(2 m)^scale =" }),
);
assert.deepEqual(modelColumns(area, ""), {
  header: "Model · (2 m)^scale =",
  unit: "m²",
});
assert.deepEqual([2, 3, 2].map(prepareIndexedModel(area, "")), [4, null, 4]);
const metres = compile(
  worksheet({ input: "length = 1 m", output: "area = length^2" }),
);
assert.equal(prepareIndexedModel(metres, "mm")(1500), 2.25);
const temperature = compile(
  worksheet({ input: "ambient=20 °C", output: "target=ambient+10 K" }),
);
assert.throws(() => modelColumns(temperature, "K"), /units/);
assert.equal(modelColumns(temperature, "°C").unit, "°C");
assert.equal(prepareIndexedModel(temperature, "°C")(-10), 0);

// Compile once across an entire million-row stream. Independent, exact
// sum for each cycle of the input avoids generating a second result series.
const response = prepareIndexedModel(structuredClone(plan), "V");
resetEvaluationWork();
let sum = 0;
for (let i = 0; i < 1_000_000; i++) sum += response(i % 10);
assert.equal(sum, (100_000 * 285) / 8);
assert.equal(evaluationWork().parses, 0);
assert.equal(evaluationWork().assignments, 2_000_001);
console.log(
  "Indexed worksheet models preserve units, scenario definitions, stable dependencies and domain gaps across a million observations.",
);
