/** A fast stand-in for a slow function, fitted to real runs.
 *
 * Cubic radial basis functions with a linear trend pass through every run, so adding
 * a run makes the stand-in exact there. Its typical error comes from predicting each
 * run from the others. It refuses inputs outside the range it was fitted to. */
import type { ModelCallResult } from "./declaredModel.ts";
import { haltonValue, invertMatrix, PRIMES } from "./solverMath.ts";

export type FitRange = Readonly<{ name: string; low: number; high: number }>;
export type FitRun = Readonly<{
  inputs: Readonly<Record<string, number>>;
  outputs: Readonly<Record<string, number>>;
}>;
export type Fit = Readonly<{
  ranges: readonly FitRange[];
  /** Inputs that no run varied. */
  fixed: Readonly<Record<string, number>>;
  points: readonly (readonly number[])[];
  outputs: Readonly<
    Record<
      string,
      {
        weights: readonly number[];
        /** Error exceeded by one run in ten when predicted from the others. */
        error: number;
        low: number;
        high: number;
      }
    >
  >;
}>;

export const MAX_FIT_RUNS = 160;
/** Enough runs for a smooth function of `ranges` inputs. */
export const fitRunCount = (ranges: number) =>
  Math.min(MAX_FIT_RUNS - 20, 12 + 12 * ranges);

/** Evenly spread inputs across the ranges. */
export function planFitRuns(
  ranges: readonly FitRange[],
  fixed: Readonly<Record<string, number>>,
  count: number,
): Record<string, number>[] {
  if (ranges.length > PRIMES.length)
    throw Error(`Vary at most ${PRIMES.length} inputs.`);
  return Array.from({ length: count }, (_, i) => ({
    ...fixed,
    ...Object.fromEntries(
      ranges.map((r, d) => [
        r.name,
        r.low + (r.high - r.low) * haltonValue(i + 1, PRIMES[d]),
      ]),
    ),
  }));
}

const place = (
  ranges: readonly FitRange[],
  inputs: Readonly<Record<string, number>>,
) => ranges.map((r) => (inputs[r.name] - r.low) / (r.high - r.low));
const cubic = (a: readonly number[], b: readonly number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return s ** 1.5;
};

export function fitRuns(
  ranges: readonly FitRange[],
  fixed: Readonly<Record<string, number>>,
  runs: readonly FitRun[],
): Fit {
  const points: number[][] = [];
  const used: FitRun[] = [];
  for (const run of runs) {
    const at = place(ranges, run.inputs);
    // Two runs in one place would leave the system without a solution.
    if (points.every((p) => cubic(p, at) > 1e-15)) {
      points.push(at);
      used.push(run);
    }
  }
  const n = points.length;
  const d = ranges.length;
  if (n < d + 3)
    throw Error(`Only ${n} runs gave results. That is too few to approximate.`);
  const size = n + d + 1;
  const matrix = Array.from({ length: size }, () =>
    Array<number>(size).fill(0),
  );
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) matrix[i][j] = cubic(points[i], points[j]);
    [1, ...points[i]].forEach((v, k) => {
      matrix[i][n + k] = matrix[n + k][i] = v;
    });
  }
  const inverse = invertMatrix(matrix);
  if (!inverse) throw Error("The runs do not cover the ranges well enough.");
  const names = Object.keys(used[0].outputs).filter((name) =>
    used.every((r) => Number.isFinite(r.outputs[name])),
  );
  const outputs: Record<string, Fit["outputs"][string]> = {};
  for (const name of names) {
    const values = used.map((r) => r.outputs[name]);
    const weights = inverse.map((row) =>
      values.reduce((sum, v, j) => sum + row[j] * v, 0),
    );
    const misses = values
      .map((_, i) => Math.abs(weights[i] / inverse[i][i]))
      .sort((a, b) => a - b);
    outputs[name] = {
      weights,
      error: misses[Math.min(n - 1, Math.floor(0.9 * n))],
      low: Math.min(...values),
      high: Math.max(...values),
    };
  }
  return { ranges, fixed, points, outputs };
}

export function evaluateFit(
  fit: Fit,
  inputs: Readonly<Record<string, number>>,
): ModelCallResult {
  for (const r of fit.ranges) {
    const slack = 1e-9 * (r.high - r.low);
    const v = inputs[r.name];
    if (!(v >= r.low - slack && v <= r.high + slack))
      return {
        error: `The approximation covers ${r.name} from ${r.low} to ${r.high}. Run the model for other values.`,
      };
  }
  for (const [name, value] of Object.entries(fit.fixed))
    if (Math.abs(inputs[name] - value) > 1e-9 * Math.max(1, Math.abs(value)))
      return {
        error: `The approximation holds ${name} at ${value}. Give it a range, or run the model.`,
      };
  const at = place(fit.ranges, inputs);
  const basis = [...fit.points.map((p) => cubic(p, at)), 1, ...at];
  return {
    outputs: Object.fromEntries(
      Object.entries(fit.outputs).map(([name, o]) => [
        name,
        o.weights.reduce((sum, w, i) => sum + w * basis[i], 0),
      ]),
    ),
    tracked: {},
  };
}

/** Typical error of the least certain result, as a share of its range. */
export function fitErrorPct(fit: Fit, names: readonly string[]): number {
  return Math.max(
    0,
    ...names.map((name) => {
      const o = fit.outputs[name];
      if (!o) return 100;
      const span = o.high - o.low;
      return span > 0 ? Math.min(100, (100 * o.error) / span) : 0;
    }),
  );
}
