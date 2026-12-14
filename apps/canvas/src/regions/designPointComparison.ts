import { immutable } from "../notebook/immutable.ts";
import type {
  DesignPoint,
  DesignSpace,
  DesignSpaceResult,
} from "./designSpace.ts";

function pair(a: number | null, b: number | null) {
  const delta = a !== null && b !== null ? b - a : null;
  return { a, b, delta: Number.isFinite(delta) ? delta : null };
}

// A and B are grid indices in the same validated search. Always use the
// all-case evaluation, including when the viewer is displaying a single case.
export function compareDesignPoints(
  space: DesignSpace,
  result: DesignSpaceResult,
  index: number,
) {
  if (space.reference === undefined) return null;
  const a = result.points[space.reference],
    b = result.points[index];
  const goals = [space.objective, ...(space.objectives ?? [])];
  return immutable({
    reference: a.index,
    selected: b.index,
    referencePass: a.pass,
    selectedPass: b.pass,
    inputs: space.variables.map(({ id }) => ({
      id,
      ...pair(a.inputs[id], b.inputs[id]),
    })),
    objectives: goals.map(({ id, mode }, i) => ({
      id,
      mode,
      ...pair(a.scores[i], b.scores[i]),
      aWorstCase: a.worstCases[i],
      bWorstCase: b.worstCases[i],
    })),
    cases: a.cases.map((first, i) => {
      const second = b.cases[i];
      return {
        name: first.name,
        aPass: first.pass,
        bPass: second.pass,
        objectives: goals.map(({ id }, j) => ({
          id,
          ...pair(first.values[j], second.values[j]),
        })),
        margins: first.checks.map((left, j) => {
          const right = second.checks[j];
          return {
            id: left.id,
            unit: left.unit || right.unit,
            ...pair(left.margin, right.margin),
            aPass: left.pass,
            bPass: right.pass,
          };
        }),
      };
    }),
  });
}

function range(points: DesignPoint[], read: (p: DesignPoint) => number | null) {
  let low = Infinity,
    high = -Infinity,
    resolved = 0;
  for (const p of points) {
    const value = read(p);
    if (value === null) continue;
    resolved++;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return { low: resolved ? low : null, high: resolved ? high : null, resolved };
}

// Use all resolved scores for the extent, even when the selection contains
// no feasible points. Candidate ordering comes from the full search.
export function summarizeDesignSelection(
  space: DesignSpace,
  result: DesignSpaceResult,
) {
  if (!space.selection?.length) return null;
  const indices = new Set(space.selection);
  const points = Array.from(indices, (i) => result.points[i]);
  const eligible = result.ranked.filter((i) => indices.has(i));
  const failed = points.filter((p) => p.pass === false).length;
  return immutable({
    total: points.length,
    passed: eligible.length,
    failed,
    unresolved: points.length - failed - eligible.length,
    frontier: result.frontier.filter((i) => indices.has(i)).length,
    best: eligible[0] ?? null,
    candidates: eligible.slice(0, 5),
    inputs: space.variables.map(({ id }) => ({
      id,
      ...range(points, (p) => p.inputs[id]),
    })),
    objectives: [space.objective, ...(space.objectives ?? [])].map(
      ({ id, mode }, i) => ({
        id,
        mode,
        ...range(points, (p) => p.scores[i]),
      }),
    ),
    cases: result.cases.map(({ name }, i) => {
      let passed = 0,
        failed = 0;
      for (const p of points) {
        const value = p.cases[i].pass;
        if (value === true) passed++;
        if (value === false) failed++;
      }
      return {
        name,
        passed,
        failed,
        unresolved: points.length - passed - failed,
      };
    }),
  });
}
