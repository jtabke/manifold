import {
  coordinate,
  MAX_DESIGN_CHECKS,
  MAX_DESIGN_EVALUATIONS,
  type DesignSpace,
} from "./designSpaceInputs.ts";
import type { DesignSpaceResult, DesignPoint } from "./designSpace.ts";

type Gap = { axis: number; left: number; mid: number; priority: number };
type Proposal = {
  variables: DesignSpace["variables"];
  selected: number;
  reference?: number;
  selection?: number[];
  total: number;
};

// Unitless violations are only a hint about where to sample when none pass.
// They never affect feasibility, rankings or the saved objective values.
export function proximity(points: DesignPoint[]) {
  // Scale each requirement by its largest observed deficit. Dividing by
  // the current reading makes every shortfall against a zero bound equal.
  const scales = points[0].cases[0].checks.map(() => Number.MIN_VALUE);
  for (const p of points)
    for (const c of p.cases)
      c.checks.forEach((r, i) => {
        if (r.pass === false && r.margin !== null)
          scales[i] = Math.max(scales[i], Math.abs(r.margin));
      });
  return points.map((p) => {
    let worst = 0,
      sum = 0;
    for (const c of p.cases) {
      if (c.error) return 0;
      for (const [i, r] of c.checks.entries()) {
        if (r.pass === null || r.margin === null) return 0;
        if (!r.pass) {
          const loss = Math.abs(r.margin) / scales[i];
          worst = Math.max(worst, loss);
          sum += loss;
        }
      }
    }
    return 1 / (1 + worst + sum / p.cases.length);
  });
}

function intervals(
  space: DesignSpace,
  result: DesignSpaceResult,
  selected: number,
  local: boolean,
) {
  const { points, frontier } = result;
  const edge = new Set(frontier);
  const near = local || frontier.length ? [] : proximity(points);
  const gaps: Gap[] = [];
  let stride = 1;
  for (const [axis, v] of space.variables.entries()) {
    const at = Math.floor(selected / stride) % v.steps;
    const priorities = new Float64Array(v.steps - 1);
    if (!local) {
      for (const a of points) {
        const j = Math.floor(a.index / stride) % v.steps;
        if (j === v.steps - 1) continue;
        const b = points[a.index + stride];
        const boundary =
          a.pass !== null && b.pass !== null && a.pass !== b.pass;
        const frontierEdge = edge.has(a.index) || edge.has(b.index);
        const signal =
          (boundary ? 4 : 0) +
          (frontierEdge ? 3 : 0) +
          (near.length ? 2 * Math.max(near[a.index], near[b.index]) : 0);
        priorities[j] = Math.max(priorities[j], signal);
      }
    }
    for (let j = 0; j < v.steps - 1; j++) {
      if (local && j !== at && j + 1 !== at) continue;
      const lo = coordinate(v, j),
        hi = coordinate(v, j + 1);
      const mid = lo + (hi - lo) / 2;
      if (mid <= lo || mid >= hi) continue;
      const width = (hi - lo) / (v.high - v.low);
      gaps.push({
        axis,
        left: j,
        mid,
        priority: (1 + priorities[j]) * Math.sqrt(width),
      });
    }
    stride *= v.steps;
  }
  return gaps.sort(
    (a, b) => b.priority - a.priority || a.left - b.left || a.axis - b.axis,
  );
}

/** Insert midpoints along the whole axis so every slice stays navigable.
 * Persist coordinates, not a recipe that could select a different physical
 * design when the worksheet changes. */
export function refinement(
  space: DesignSpace,
  result: DesignSpaceResult,
  local = false,
): Proposal | null {
  const selected = space.selected ?? result.ranked[0] ?? 0;
  const limit = Math.floor(
    Math.min(
      MAX_DESIGN_EVALUATIONS,
      MAX_DESIGN_CHECKS /
        Math.max(
          space.requirements.length,
          1 + (space.objectives?.length ?? 0),
        ),
    ) /
      (1 + space.cases.length),
  );
  let total = result.points.length;
  if (total >= limit) return null;
  const additions = space.variables.map(() => new Map<number, number>());
  // Add about half as many points per pass. Take at least the first affordable
  // split, even for a sparse high-dimensional study.
  for (const gap of intervals(space, result, selected, local)) {
    const add = additions[gap.axis];
    const steps = space.variables[gap.axis].steps;
    const next = total + total / (steps + add.size);
    if (next > limit) continue;
    add.set(gap.left, gap.mid);
    total = next;
    if (!local && total >= 1.5 * result.points.length) break;
  }
  if (total === result.points.length) return null;
  // Map old axis positions to new ones once. A brushed set can contain
  // the whole grid, so avoid searching the sample arrays for every point.
  const positions = space.variables.map(() => [] as number[]);
  const variables = space.variables.map((v, i) => {
    const samples: number[] = [];
    for (let j = 0; j < v.steps; j++) {
      positions[i].push(samples.length);
      samples.push(coordinate(v, j));
      const mid = additions[i].get(j);
      if (mid !== undefined) samples.push(mid);
    }
    return additions[i].size ? { ...v, steps: samples.length, samples } : v;
  });
  function remap(index: number) {
    let offset = 0,
      stride = 1;
    for (const [i, v] of space.variables.entries()) {
      offset += stride * positions[i][index % v.steps];
      stride *= variables[i].steps;
      index = Math.floor(index / v.steps);
    }
    return offset;
  }
  return {
    variables,
    selected: remap(selected),
    total,
    ...(space.reference !== undefined
      ? { reference: remap(space.reference) }
      : {}),
    ...(space.selection ? { selection: space.selection.map(remap) } : {}),
  };
}
