import { immutable } from "../notebook/immutable.ts";
import type { Page } from "./document.ts";
import {
  createDesignSolver,
  type DesignPoint,
  type DesignSpace,
  validateDesignSpace,
} from "./designSpace.ts";

// Mulberry32. Restarting for each design makes the same draw represent the
// same conditions when the user steps between points.
function randomSource(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

// One jittered observation in each equal-probability interval. Independently
// shuffle each input column so unrelated inputs don't move in lockstep.
function column(
  low: number,
  high: number,
  samples: number,
  random: () => number,
) {
  const values = new Float64Array(samples);
  for (let i = 0; i < samples; i++) {
    const j = Math.floor(random() * (i + 1));
    values[i] = values[j];
    values[j] = low + (high - low) * ((i + random()) / samples);
  }
  return values;
}

/** Generate one shared stratified draw sequence per input. The order of
 * ranges, sample count and seed fully determine the sampling plan. */
export function uncertaintyColumns(
  ranges: readonly { low: number; high: number }[],
  samples: number,
  seed: number,
) {
  const random = randomSource(seed);
  return ranges.map(({ low, high }) => column(low, high, samples, random));
}

/** The first input varies fastest, starting with every deviation low. */
export function uncertaintyCorner(
  range: { low: number; high: number },
  axis: number,
  index: number,
) {
  return index & (1 << axis) ? range.high : range.low;
}

// Linear interpolation between sorted observations, including both ends.
export function quantile(sorted: number[], fraction: number) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * fraction;
  const i = Math.floor(pos);
  const a = sorted[i],
    b = sorted[Math.ceil(pos)],
    t = pos - i;
  return Number.isFinite(b - a) ? a + (b - a) * t : a * (1 - t) + b * t;
}

/** Probe one point under nominal assumptions with the configured ranges.
 * The independent draws never replace required stress cases or enter ranking.
 * Return only counts and summaries, never the full trial matrix. */
export function evaluateDesignUncertainty(
  page: Page,
  space: DesignSpace,
  point: DesignPoint,
) {
  if (space.uncertainty === undefined) return null;
  validateDesignSpace(page, space);
  const { ranges, samples, seed } = space.uncertainty;
  const columns = uncertaintyColumns(ranges, samples, seed);
  const solve = createDesignSolver(page, space);
  const objectives = [space.objective, ...(space.objectives ?? [])];
  const readings = objectives.map((): number[] => []);
  const requirements = space.requirements.map((id) => ({
    id,
    failed: 0,
    unresolved: 0,
  }));
  const inputs = Object.assign(Object.create(null), point.inputs);
  let passed = 0,
    failed = 0;
  for (let i = 0; i < samples; i++) {
    ranges.forEach(({ id }, j) => (inputs[id] = columns[j][i]));
    const result = solve(inputs, "Uncertainty");
    if (result.pass) passed++;
    else if (result.pass === false) failed++;
    result.values.forEach((value, k) => {
      if (value !== null) readings[k].push(value);
    });
    result.checks.forEach(({ pass }, k) => {
      if (pass === false) requirements[k].failed++;
      if (pass === null) requirements[k].unresolved++;
    });
  }
  return immutable({
    index: point.index,
    seed,
    samples,
    passed,
    failed,
    unresolved: samples - passed - failed,
    requirements,
    objectives: objectives.map(({ id }, k) => {
      const sorted = readings[k].sort((a, b) => a - b);
      return {
        id,
        resolved: sorted.length,
        p05: quantile(sorted, 0.05),
        p50: quantile(sorted, 0.5),
        p95: quantile(sorted, 0.95),
      };
    }),
  });
}
