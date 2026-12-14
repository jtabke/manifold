import assert from "node:assert/strict";
import { RegionSession, project } from "../src/regions/document.ts";
import { applyGoal, goalCurve, solveGoal } from "../src/regions/goalSeek.ts";
import { goalChecks, goalPreview } from "../src/regions/goalPreview.ts";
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
console.log(
  "Inverse response roots, tangencies, discontinuities, unit precision, scenario checks, guarded acceptance and Undo pass.",
);
