import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { applyGoal, goalCurve, solveGoal } from "../src/regions/goalSeek.ts";
import { goalChecks, goalPreview } from "../src/regions/goalPreview.ts";
import { trialTarget, trialTargetInputs } from "../src/regions/trialTarget.ts";
import { pullOutcome } from "../src/regions/pullOutcome.ts";
import { previewValues } from "../src/regions/exploration.ts";
import { heater } from "./visualization-fixture.mjs";

function close(actual, expected, tolerance = 1e-12) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected}`,
  );
}
function fixture(input, formula, low, high, view = null) {
  const s = new RegionSession();
  const add = (text) => {
    const id = s.create();
    assert.ok(s.write(id, text).ok);
    return id;
  };
  const source = add("u = " + input);
  const output = add("answer = " + formula);
  const id = s.addPlot(output, source);
  s.configurePlot(id, { low, high, extraOutputs: [], view });
  const plot = s.state.plots[0];
  return {
    s,
    add,
    source,
    output,
    plot,
    roots: (target, near) => solveGoal(s.state, plot, target, near).solutions,
    apply: (target, near) => applyGoal(s, id, target, near),
  };
}
{
  const { s, plot, output } = fixture("0.4", "u^2", -2, 2);
  const pull = (target, near) => pullOutcome(s.state, plot, target, near);
  const saved = s.state;
  assert.deepEqual(pull(1, -0.6), { value: -1, achieved: 1, matched: true });
  assert.deepEqual(pull(5, 0.6), { value: 2, achieved: 4, matched: false });
  assert.deepEqual(pull(-1, 0.6), { value: 0, achieved: 0, matched: false });
  assert.throws(() => pull(NaN, 0), /finite/);
  assert.equal(s.state, saved);
  assert.ok(s.write(output, "answer = floor(u)").ok);
  assert.deepEqual(pull(0.25, 0.4), {
    value: 0.4,
    achieved: 0,
    matched: false,
  });
  assert.ok(s.write(output, "answer = sqrt(u)").ok);
  assert.equal(pullOutcome(s.state, { ...plot, high: -1 }, 1, -1), undefined);
  s.dispose();
}
{
  const { session: s, id, resistance, power } = heater();
  const plot = s.state.plots[0];
  const before = s.state;
  const curve = goalCurve(before, plot);
  assert.equal(curve.currentX, 12);
  assert.equal(curve.currentY, 18);
  assert.equal(curve.inputUnit, "V");
  assert.equal(curve.outputUnit, "W");
  assert.equal(curve, goalCurve(before, plot));
  assert.throws(() => {
    curve.samples[0].y = 9;
  });
  const solve = (target) => solveGoal(s.state, plot, target).solutions;
  for (const value of [8, 18, 24, 32, 50]) {
    const [solution] = solve(value);
    close(solution.x, Math.sqrt(8 * value));
    close(solution.y, value);
    const preview = goalPreview(before, plot, solution);
    assert.equal(project(preview).solved.values.get("power").value, solution.y);
    assert.deepEqual(
      goalChecks(preview, plot).map((c) => c.pass),
      [value <= 24],
    );
  }
  assert.deepEqual(solve(51), []);
  assert.deepEqual(solve(7), []);
  for (const invalid of [Infinity, -Infinity, NaN, "32", null]) {
    assert.throws(() => applyGoal(s, id, invalid));
    assert.throws(() => applyGoal(s, id, 32, invalid));
  }
  assert.throws(() => applyGoal(s, "absent", 32));
  assert.throws(() => applyGoal(s, id, 51));
  assert.throws(() => goalCurve(before, { ...plot, high: plot.low }));
  assert.equal(s.state, before);
  assert.deepEqual(applyGoal(s, id, 32), {
    x: 16,
    y: 32,
    text: "supply := 16 V",
  });
  assert.equal(project(s.state).solved.values.get("power").value, 32);
  assert.equal(goalChecks(s.state, plot)[0].pass, false);
  s.undo();
  assert.deepEqual(s.state, before);
  s.redo();
  assert.equal(project(s.state).solved.values.get("supply").value, 16);
  s.undo();
  s.branch();
  assert.ok(s.write(resistance, "resistance = 4 ohm").ok);
  const scenario = s.state;
  const solution = solve(25)[0];
  assert.equal(solution.x, 10);
  assert.deepEqual(applyGoal(s, id, 25, solution.x), solution);
  assert.equal(project(s.state).solved.values.get("power").value, 25);
  assert.equal(
    project(s.state, "original").solved.values.get("power").value,
    18,
  );
  s.undo();
  assert.deepEqual(s.state, scenario);
  s.switchContext("original");
  assert.ok(s.write(power, "power = missing").ok);
  assert.throws(() => applyGoal(s, id, 32), /Resolve/);
  s.dispose();
}
{
  const { s, roots, apply, output } = fixture("0.4", "(u - 0.123456)^2", -2, 2);
  assert.equal(roots(0).length, 1);
  close(roots(0)[0].x, 0.123456);
  const pair = roots(1e-8);
  assert.equal(pair.length, 2);
  close(pair[0].x, 0.123556);
  close(pair[1].x, 0.123356);
  const negative = roots(1, -1)[0];
  close(negative.x, -0.876544);
  assert.deepEqual(apply(1, negative.x), negative);
  s.undo();
  assert.ok(s.write(output, "answer = (u^2 - 2)^2").ok);
  const turns = roots(0);
  assert.equal(turns.length, 2);
  close(turns[0].x, Math.SQRT2);
  close(turns[1].x, -Math.SQRT2);
  assert.deepEqual(apply(0, turns[1].x), turns[1]);
  assert.ok(s.write(output, "answer = u^2 + 1e-18").ok);
  assert.deepEqual(roots(0), []);
  s.dispose();
}
{
  const { s, roots, output, plot } = fixture("0.4", "(u - 0.00123)^2", 0, 2);
  close(roots(0)[0].x, 0.00123);
  assert.ok(s.write(output, "answer = sqrt(u - 0.305)").ok);
  assert.ok(
    goalCurve(s.state, plot).samples.some((sample) => sample.y === null),
  );
  close(roots(0)[0].x, 0.305);
  close(roots(0.01)[0].x, 0.3051);
  assert.ok(s.write(output, "answer = 1/(u - 0.124)").ok);
  assert.deepEqual(roots(0), []);
  close(roots(2)[0].x, 0.624);
  assert.ok(s.write(output, "answer = floor(u)").ok);
  assert.deepEqual(roots(0.5), []);
  assert.equal(roots(1, 1.25)[0].x, 1.25);
  assert.ok(s.write(output, "answer = 1e10 + floor(u)").ok);
  assert.deepEqual(roots(1e10 + 0.2), []);
  assert.ok(s.write(output, "answer = 1e10 + floor(u) + u").ok);
  assert.deepEqual(roots(1e10 + 1.2), []);
  s.dispose();
}
{
  const { s, source, plot, output, roots, apply } = fixture(
    "250 mm",
    "u^2",
    0,
    1000,
  );
  s.setResultDisplayUnit(output, "mm^2");
  const curve = goalCurve(s.state, plot);
  assert.equal(curve.inputUnit, "mm");
  assert.equal(curve.inputScale, 0.001);
  assert.equal(curve.outputUnit, "mm^2");
  assert.equal(curve.outputScale, 1e-6);
  const driver = trialTarget(s.state, output, 90000, [
    { input: source, low: 0, high: 1 },
  ]).drivers[0];
  assert.equal(driver.unit, "mm");
  close(driver.current, 0.25);
  close(driver.solutions[0].value, 0.3);
  close(driver.solutions[0].achieved, 90000, 1e-8);
  assert.match(driver.solutions[0].text, / mm$/);
  const [solution] = roots(0.72);
  close(solution.x, Math.sqrt(0.72));
  assert.match(solution.text, / mm$/);
  assert.deepEqual(apply(0.72, solution.x), solution);
  const p = project(s.state);
  assert.equal(p.texts[source], solution.text);
  assert.equal(p.solved.values.get("answer").value, solution.y);
  s.dispose();
}
{
  const { s, roots, apply } = fixture("4 ft", "u^2", 0, 100);
  for (const target of [0.1, 0.7, 2.0123456789, 432.1]) {
    const [solution] = roots(target);
    close(solution.x, Math.sqrt(target));
    assert.match(solution.text, / ft$/);
    assert.deepEqual(apply(target, solution.x), solution);
    close(project(s.state).solved.values.get("answer").value, target);
  }
  s.dispose();
}
{
  const { s, plot, apply } = fixture("20 degC", "u + 2 K", -50, 100);
  const curve = goalCurve(s.state, plot);
  assert.equal(curve.inputOffset, 273.15);
  assert.equal(curve.outputOffset, 273.15);
  const solution = apply(263.15);
  assert.equal(solution.text, "u := -12 degC");
  assert.equal(solution.x, 261.15);
  s.dispose();
}
{
  const { s, roots, plot } = fixture("1", "u*1e-20", 1e-12, 1e12, {
    xScale: "log",
  });
  close(goalCurve(s.state, plot).samples[64].x, 1);
  close(roots(1e-30)[0].x, 1e-10, 1e-23);
  assert.deepEqual(roots(0), []);
  s.dispose();
}
{
  const { s, add, apply } = fixture("1", "u * 2", -2, 2);
  add("reciprocal = 1 / u");
  const before = s.state;
  assert.throws(() => apply(0), /affected/);
  assert.equal(s.state, before);
  s.dispose();
}
// A target can be reached through different upstream inputs. Keep the other
// trial values, authored units and checks even when no plot exists.
{
  const s = new RegionSession();
  const [supply, load, ceiling, , power, limit, held] = [
    "supply = 12 V",
    "load = 8 ohm",
    "ceiling = 24 W",
    "amps = supply/load",
    "power = supply * amps",
    "power <= ceiling",
    "load > 8 ohm",
  ].map((text) => {
    const id = s.create();
    assert.ok(s.write(id, text).ok);
    return id;
  });
  s.setResultDisplayUnit(power, "kW");
  const original = s.state;
  const page = previewValues(original, [
    { input: supply, value: 15 },
    { input: load, value: 10 },
  ]);
  const defaults = trialTargetInputs(page, power);
  assert.deepEqual(
    defaults.map((d) => d.input),
    [supply, load],
  );
  close(defaults[0].low, 5.25);
  close(defaults[0].high, 24.75);
  const discovery = trialTarget(page, power);
  assert.equal(discovery.unit, "kW");
  assert.equal(discovery.current, 0.0225);
  assert.equal(discovery.target, discovery.current);
  assert.equal(discovery.drivers[0].unit, "V");
  assert.equal(discovery.drivers[0].current, 15);
  for (const d of discovery.drivers) close(d.solutions[0].value, d.current);
  const domain = { ...defaults[0], output: power };
  const cached = goalCurve(page, domain);
  const [voltage, resistance] = trialTarget(page, power, 0.032).drivers;
  assert.equal(goalCurve(page, domain), cached);
  close(voltage.solutions[0].value, Math.sqrt(320));
  close(resistance.solutions[0].value, 225 / 32);
  close(voltage.samples[0].y, 5.25 ** 2 / 10000);
  assert.match(voltage.solutions[0].text, / V$/);
  for (const d of [voltage, resistance]) {
    const root = d.solutions[0];
    close(root.achieved, 0.032);
    assert.deepEqual(
      root.checks.map((c) => [c.id, c.pass]),
      [
        [limit, false],
        [held, d === voltage],
      ],
    );
    assert.equal(root.checks[0].margin, "8 W over");
    const applied = previewValues(page, [
      { input: d.input, value: root.value },
    ]);
    assert.equal(project(applied).texts[d.input], root.text);
    close(project(applied).solved.values.get("power").value, 32);
  }
  const selected = trialTarget(page, power, 0.024, [
    { input: load, low: 9, high: 10 },
    { input: supply, low: 10, high: 11 },
  ]);
  assert.deepEqual(
    selected.drivers.map((d) => d.input),
    [load, supply],
  );
  close(selected.drivers[0].solutions[0].value, 225 / 24);
  assert.deepEqual(selected.drivers[1].solutions, []);
  assert.equal(selected.drivers[0].solutions[0].checks[0].pass, true);
  for (const output of [supply, limit, "missing"]) {
    assert.deepEqual(trialTargetInputs(page, output), []);
    assert.throws(() => trialTarget(page, output), /equation/);
  }
  for (const v of ["12", NaN, null, Infinity, Number.MAX_VALUE])
    assert.throws(() => trialTarget(page, power, v), /target/);
  for (const ranges of [
    [],
    null,
    [defaults[0], defaults[0]],
    ...[ceiling, power, "absent"].map((input) => [{ input, low: 0, high: 1 }]),
    ...[NaN, -Infinity, 1, 0].map((high) => [{ input: supply, low: 1, high }]),
  ])
    assert.throws(() => trialTarget(page, power, 0.016, ranges));
  assert.equal(s.state, original);
  assert.equal(project(original).solved.values.get("power").value, 18);
  assert.equal(project(page).solved.values.get("power").value, 22.5);
  s.dispose();
}
{
  const { s, source, output, add } = fixture("0.5", "u^2", -3, 3);
  add("u <= 1");
  add("missing <= 2");
  const bounds = [{ input: source, low: -3, high: 3 }];
  const roots = trialTarget(s.state, output, 2, bounds).drivers[0].solutions;
  assert.equal(roots.length, 2);
  close(roots[0].value, Math.SQRT2);
  close(roots[1].value, -Math.SQRT2);
  assert.deepEqual(
    roots.map((s) => s.checks[0].pass),
    [false, true],
  );
  assert.ok(roots[0].checks[1].error);
  const old = {
    ...s.state,
    regions: s.state.regions.map((r) => ({ ...r, mathVersion: 1 })),
  };
  const legacy = trialTarget(old, output, 2, bounds).drivers[0];
  assert.deepEqual(legacy.solutions, []);
  assert.match(legacy.error, /precision/);
  s.write(output, "answer = 1/u");
  const discontinuous = trialTarget(s.state, output, 0, bounds).drivers[0];
  assert.deepEqual(discontinuous.solutions, []);
  assert.ok(discontinuous.samples.some((p) => p.y === null));
  s.dispose();
}
{
  const { s, source, output } = fixture("20 degC", "u + 2 K", -50, 100);
  const result = trialTarget(s.state, output, -10, [
    { input: source, low: 223.15, high: 373.15 },
  ]);
  assert.equal(result.unit, "°C");
  close(result.current, 22);
  close(result.drivers[0].solutions[0].value, 261.15);
  close(result.drivers[0].solutions[0].achieved, -10);
  close(result.drivers[0].samples[0].y, -48);
  s.dispose();
}
console.log(
  "Trial targets, multi-input alternatives, exact constraint previews, inverse response roots, tangencies, discontinuities, unit precision, scenario checks, guarded acceptance and Undo pass.",
);
