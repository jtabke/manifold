import { stressCapacity, type DesignStress } from "./designStress.ts";
import {
  MAX_DESIGN_EVALUATIONS,
  MAX_DESIGN_CHECKS,
} from "./designSpaceInputs.ts";
import type { DesignPoint, DesignSpace } from "./designSpace.ts";
import { proximity } from "./designRefinement.ts";

export function adaptiveCapacity(space: DesignSpace, stress?: DesignStress) {
  if (stress !== undefined) return stressCapacity(space, stress);
  const cases = 1 + space.cases.length;
  return Math.floor(
    Math.min(
      MAX_DESIGN_EVALUATIONS / cases,
      MAX_DESIGN_CHECKS /
        (cases *
          Math.max(
            1 + (space.objectives?.length ?? 0),
            space.requirements.length,
          )),
      MAX_DESIGN_CHECKS / space.variables.length,
    ),
  );
}

export type SampleOrigin = "global" | "refined" | "boundary";
type Sample = { point: DesignPoint; origin: SampleOrigin };
type Bracket = { pass: DesignPoint; fail: DesignPoint };

// Where the limiting condition changes, maximin objectives can have a
// sharp peak. Follow the switch along a single input, keeping other values
// fixed. No interpolation of scores or assumption of monotonicity.
type Switch = {
  goal: number;
  left: DesignPoint;
  right: DesignPoint;
  depth: number;
};
function differentLimit(a: DesignPoint, b: DesignPoint, goal: number) {
  const x = a.stress?.limiting[goal],
    y = b.stress?.limiting[goal];
  return (
    !!x &&
    !!y &&
    (x.caseIndex !== y.caseIndex || x.kind !== y.kind || x.index !== y.index)
  );
}

// Each axis advances by a different irrational increment. The sequence is
// independent of the requested budget, so growing it preserves every index.
function increments(count: number) {
  const primes: number[] = [];
  for (let n = 2; primes.length < count; n++) {
    let prime = true;
    for (const p of primes) {
      if (p * p > n) break;
      if (n % p === 0) {
        prime = false;
        break;
      }
    }
    if (prime) primes.push(n);
  }
  return primes.map((p) => Math.sqrt(p) % 1);
}

export function* adaptiveSamples(
  space: DesignSpace,
  current: number[],
  sample: (values: number[], index: number) => DesignPoint | undefined,
): Generator<Sample> {
  const axes = space.variables;
  const n = axes.length;
  const goals = [space.objective, ...(space.objectives ?? [])];
  const step = increments(n);
  const points: DesignPoint[] = [];
  const leaders: DesignPoint[] = [];
  const coords = (p: DesignPoint) => axes.map((a) => p.inputs[a.id]);
  const middle = axes.map((a) => a.low + (a.high - a.low) / 2);
  function global(i: number) {
    if (i === 0) return middle;
    if (i === 1) return current;
    if (i === 2) return axes.map((a) => a.high);
    if (i === 3) return axes.map((a) => a.low);
    // Mix interior proposals with outer faces. A wide domain can have a
    // small feasible region hard against more than one bound.
    const j = i - 4;
    if (j < 4 * n && j % 2 === 0) {
      const axis = Math.floor(j / 4);
      return axes.map((v, k) =>
        k === axis ? middle[k] : j % 4 === 0 ? v.high : v.low,
      );
    }
    const k = j < 4 * n ? (j + 1) / 2 : j - 2 * n + 1;
    return axes.map(
      ({ low, high }, axis) => low + (high - low) * ((k * step[axis]) % 1),
    );
  }

  let globalIndex = 0,
    localIndex = 0,
    boundaryIndex = 0;
  let lastPass: DesignPoint | undefined, lastFail: DesignPoint | undefined;
  let closest: DesignPoint | undefined;
  let bracket: Bracket | undefined;
  let misses = 0;
  const switches: Switch[] = [];
  const midpoint = (a: DesignPoint, b: DesignPoint) =>
    axes.map(({ id }) => a.inputs[id] + (b.inputs[id] - a.inputs[id]) / 2);
  while (misses < 64) {
    const index = points.length;
    let origin: SampleOrigin = "global";
    let base: DesignPoint | undefined;
    let values: number[];
    const split = !misses && index % 4 === 1 ? switches.shift() : undefined;
    if (split) {
      values = midpoint(split.left, split.right);
      origin = "refined";
    } else if (
      !misses &&
      index >= 4 &&
      index % 4 === 3 &&
      lastPass &&
      lastFail
    ) {
      // Bisect an observed change in all-case feasibility. Periodically
      // restart from a fresh pair instead of polishing one edge forever.
      if (!bracket || boundaryIndex++ % 6 === 0)
        bracket = { pass: lastPass, fail: lastFail };
      const { pass, fail } = bracket;
      values = midpoint(pass, fail);
      origin = "boundary";
    } else if (
      !misses &&
      index >= 4 &&
      index % 4 !== 0 &&
      (lastPass || closest)
    ) {
      // Cycle over each goal's best feasible design. Before the first
      // pass, reduce normalized deficits, including strict inequalities.
      const k = localIndex++;
      const count = leaders.length || 1;
      const goal = k % count;
      const turn = Math.floor(k / count);
      base = leaders[goal] ?? closest!;
      const axis = Math.floor(turn / 2) % n;
      const { low, high } = axes[axis];
      const cycle = Math.floor(turn / (2 * n));
      const radius = (high - low) * 2 ** (-1 - (cycle % 14));
      values = coords(base);
      values[axis] = Math.min(
        high,
        Math.max(low, values[axis] + (turn % 2 ? -radius : radius)),
      );
      origin = "refined";
    } else values = global(globalIndex++);

    const point = sample(values, index);
    if (!point) {
      if (origin === "boundary") bracket = undefined;
      misses++;
      continue;
    }
    // A different goal or feasibility bisection may already have
    // sampled this midpoint. Reuse its evidence without spending budget.
    const duplicate = point.index !== index;
    if (split) {
      const { left, right, goal, depth } = split;
      // A third condition may become limiting. Retain the side with the
      // better resolved feasible endpoint, then share turns with other goals.
      const leftChanged = differentLimit(left, point, goal);
      const rightChanged = differentLimit(right, point, goal);
      if (depth < 15 && (leftChanged || rightChanged)) {
        const sign = goals[goal].mode === "max" ? 1 : -1;
        const preferLeft =
          left.pass !== right.pass
            ? left.pass
            : sign * left.scores[goal]! >= sign * right.scores[goal]!;
        const other =
          leftChanged && (!rightChanged || preferLeft) ? left : right;
        if (other.pass || point.pass)
          switches.push({ goal, left: other, right: point, depth: depth + 1 });
      }
    }
    if (duplicate) {
      if (origin === "boundary") bracket = undefined;
      if (!split) misses++;
      continue;
    }
    misses = 0;
    points.push(point);
    if (point.pass) {
      lastPass = point;
      goals.forEach(({ mode }, i) => {
        const best = leaders[i];
        const delta = best ? point.scores[i]! - best.scores[i]! : 0;
        if (!best || (mode === "max" ? delta > 0 : delta < 0))
          leaders[i] = point;
      });
    } else if (point.pass === false) lastFail = point;

    if (point.stress && base && (base.pass || point.pass)) {
      const anchor = base;
      goals.forEach((_, goal) => {
        // Only polish a segment through a current leader. Keep at most
        // one active interval per goal regardless of dimensionality.
        if (
          (leaders[goal] === anchor || leaders[goal] === point) &&
          differentLimit(anchor, point, goal) &&
          !switches.some((s) => s.goal === goal)
        )
          switches.push({ goal, left: anchor, right: point, depth: 0 });
      });
    }

    if (origin === "boundary" && bracket) {
      if (point.pass === null) bracket = undefined;
      else bracket[point.pass ? "pass" : "fail"] = point;
    } else if (base && base.pass === true && point.pass === false && !bracket)
      bracket = { pass: base, fail: point };

    // Recompute scales on a geometric schedule, keeping work linear even
    // when the entire search is infeasible. Consider local progress now.
    if (!lastPass) {
      if ((points.length & (points.length - 1)) === 0 || !closest) {
        const scores = proximity(points);
        closest = points[scores.indexOf(Math.max(...scores))];
      } else if (point.pass === false) {
        const [before, after] = proximity([closest, point]);
        if (after > before) closest = point;
      }
    }
    yield { point, origin };
  }
}
