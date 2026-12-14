import assert from "node:assert/strict";
import { solveFit } from "../src/regions/fitSolver.ts";

function near(value, expected, tolerance = 1e-8) {
  assert.ok(
    Number.isFinite(value) && Math.abs(value - expected) <= tolerance,
    `${value} != ${expected}`,
  );
}
function close(actual, expected, tolerance) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, i) => near(value, expected[i], tolerance));
}

const line = (x, [a, b]) => a * x + b;
const x = new Float64Array([0, 1, 2, 3, 4]);
const y = new Float64Array([1, 3.25, 4.5, 7.25, 9.5]);
const start = Object.freeze([0, 0]);
let checkpoints = 0;
const fit = await solveFit(x, y, start, line, async () => {
  checkpoints++;
});
assert.ok(checkpoints > 0);
// Closed-form OLS. SSE = .475, sum((x - mean(x))²) = 10, df = 3.
close(fit.values, [2.1, 0.9]);
const sigma = Math.sqrt(0.475 / 3),
  t3 = 3.1824463052843;
const se = [sigma / Math.sqrt(10), sigma * Math.sqrt(0.6)];
close(fit.standardErrors, se);
close(
  fit.lower,
  fit.values.map((v, i) => v - t3 * se[i]),
);
close(
  fit.upper,
  fit.values.map((v, i) => v + t3 * se[i]),
);
near(fit.rmse, Math.sqrt(0.475 / 5));
near(fit.r2, 1 - 0.475 / 44.575);
assert.ok(fit.iterations > 0);
for (const z of [0, 2, 4, 8]) {
  const estimate = 2.1 * z + 0.9;
  const halfWidth = t3 * sigma * Math.sqrt(0.2 + (z - 2) ** 2 / 10);
  close(fit.interval(z), [estimate - halfWidth, estimate + halfWidth]);
}
assert.equal(fit.interval(NaN), null);

// Independent scipy.optimize.curve_fit reference with an exponential decay and an offset.
const times = Array.from({ length: 9 }, (_, i) => i * 0.5);
const observations = [5.17, 3.11, 2.26, 1.65, 1.42, 1.23, 1.21, 1.16, 1.11];
const decay = (x, [a, b, c]) => a * Math.exp(-b * x) + c;
const response = await solveFit(times, observations, [3, 0.75, 1], decay);
close(
  response.values,
  [4.0334930709559, 1.3340590283221, 1.1171353225199],
  1e-7,
);
close(
  response.standardErrors,
  [0.0539119743291, 0.0436001152779, 0.0293574290008],
  1e-7,
);
near(response.rmse, 0.041549047745583434);
assert.equal(response.interval(-1e10), null);

// The undamped step starts outside the logarithm domain for part of the
// selection. A valid retry must still explain every observation.
let invalid = 0;
const logarithm = (x, [a]) => {
  if (a + x <= 0) {
    invalid++;
    return null;
  }
  return Math.log(a + x);
};
const logFit = await solveFit(
  x,
  x.map((v) => Math.log(0.1 + v)),
  [10],
  logarithm,
);
assert.ok(invalid > 0);
near(logFit.values[0], 0.1);
near(logFit.rmse, 0);

// Different physical scales must not be confused with rank loss.
const scaled = await solveFit(
  x,
  y,
  [0, 0],
  (x, [a, b]) => a * 1e-12 * x + b * 1e9,
);
near(scaled.values[0] * 1e-12, 2.1);
near(scaled.values[1] * 1e9, 0.9);
near(scaled.standardErrors[0] * 1e-12, se[0]);
near(scaled.standardErrors[1] * 1e9, se[1]);
close(scaled.interval(2), fit.interval(2));
const shifted = await solveFit(
  x,
  x.map((i) => 1e12 + 2 * i),
  [1, 1e12],
  line,
);
near(shifted.values[0], 2, 1e-4);
near(shifted.values[1], 1e12, 1e-4);
const throughOrigin = await solveFit([1, 2, 3], [1, 2, 3], [1, 1], line);
close(throughOrigin.values, [1, 0]);
const exact = await solveFit([0, 1], [4, 7], [1, 2], line);
close(exact.values, [3, 4]);
for (const property of ["lower", "upper", "standardErrors"])
  assert.deepEqual(exact[property], [null, null]);
assert.equal(exact.interval(0.5), null);
const constant = await solveFit(
  x,
  x.map(() => 2),
  [1],
  (_, [a]) => a,
);
assert.equal(constant.r2, null);
near(constant.rmse, 0);

// Use the complete sample, including an observation outside a display window.
const large = new Float64Array(100_000);
const data = large.slice();
data[87592] = 100_000;
const all = await solveFit(large, data, [0], (_, [a]) => a);
near(all.values[0], 1);
near(all.standardErrors[0], 1);
near(all.upper[0], 2.9599877077);
await assert.rejects(solveFit([1], [2], [1, 1], line), /as many/);
await assert.rejects(solveFit(x, y, [], line), /parameters/);
await assert.rejects(solveFit(x, y, [NaN, 0], line), /finite/);
await assert.rejects(
  solveFit(x, y, [0, 0], line, async () => {
    throw Error("stopped");
  }),
  /stopped/,
);
await assert.rejects(
  solveFit(x, [1, 2, 3, 4, Infinity], [0, 0], line),
  /finite/,
);
await assert.rejects(solveFit(x, y, [-1], logarithm), /initial model/);
await assert.rejects(solveFit([2, 2, 2], [1, 2, 3], [1, 1], line), /identify/);
await assert.rejects(
  solveFit(x, y, [1, 1], (x, [a, b]) => (a + b) * x),
  /identify/,
);
await assert.rejects(
  solveFit(x, y, [3, 5], (x, [a, b]) => a * b * x),
  /identify/,
);
console.log(
  "Scaled least squares, residuals, Student intervals, nonlinear fits, full samples, invalid domains and rank-deficient models pass.",
);
