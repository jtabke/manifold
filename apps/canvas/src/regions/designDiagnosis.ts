import { immutable } from "../notebook/immutable.ts";
import type {
  DesignPoint,
  DesignSpace,
  DesignSpaceResult,
} from "./designSpace.ts";
import { proximity } from "./designRefinement.ts";

function blockers(point: DesignPoint) {
  return point.cases.flatMap(({ checks }, caseIndex) =>
    checks
      .filter((r) => r.pass === false)
      .map((r) => ({
        caseIndex,
        id: r.id,
        unit: r.unit,
        relation: r.relation!,
        strict: r.relation === "<" || r.relation === ">",
        shortfall: r.margin === null ? null : Math.abs(r.margin),
      })),
  );
}

type Row = {
  caseIndex: number;
  requirement: number;
  rejected: number[];
};

// A pair may be explainable as disjoint observed ranges on one input.
// Require known verdicts on both sides. The endpoints are samples only.
function separation(rows: Row[], points: DesignPoint[]) {
  if (rows.length !== 2) return null;
  for (const id of Object.keys(points[0].inputs)) {
    const ranges = rows.map(({ caseIndex, requirement }) => {
      let low = Infinity,
        high = -Infinity;
      for (const point of points) {
        const pass = point.cases[caseIndex].checks[requirement].pass;
        if (pass === null) return null;
        if (pass) {
          low = Math.min(low, point.inputs[id]);
          high = Math.max(high, point.inputs[id]);
        }
      }
      return low <= high ? { low, high } : null;
    });
    const [a, b] = ranges;
    if (a && b && (a.high < b.low || b.high < a.low))
      return { id, ranges: [a, b] };
  }
  return null;
}

// Each row is a case × requirement. Remove a row only when every sample
// it rejects still has another known failure. The remaining rows are an
// irredundant explanation, not necessarily the smallest or only one.
function conflict({ points, cases }: DesignSpaceResult) {
  if (points.some((p) => p.pass !== false)) return null;
  const counts = new Uint32Array(points.length);
  const rows = new Map<number, Row>();
  for (const p of points) {
    p.cases.forEach(({ checks }, caseIndex) => {
      checks.forEach((r, requirement) => {
        if (r.pass !== false) return;
        counts[p.index]++;
        const key = caseIndex * checks.length + requirement;
        let row = rows.get(key);
        if (!row) {
          row = { caseIndex, requirement, rejected: [] };
          rows.set(key, row);
        }
        row.rejected.push(p.index);
      });
    });
  }
  // Prefer an explanation within one case if possible. Try dropping broad
  // summary checks first to expose specific checks behind a combined flag.
  const single = cases.findIndex((c) => c.failed === points.length);
  const candidates = [...rows.values()].sort(
    (a, b) =>
      Number(a.caseIndex === single) - Number(b.caseIndex === single) ||
      b.rejected.length - a.rejected.length ||
      b.requirement - a.requirement ||
      b.caseIndex - a.caseIndex,
  );
  const core = candidates.filter(({ rejected }) => {
    if (rejected.some((i) => counts[i] === 1)) return true;
    for (const i of rejected) counts[i]--;
    return false;
  });
  return {
    rows: core.map(({ caseIndex, requirement, rejected }) => ({
      caseIndex,
      id: points[0].cases[caseIndex].checks[requirement].id,
      failed: rejected.length,
    })),
    separation: separation(core, points),
  };
}

function gridSummary(result: DesignSpaceResult) {
  const scores = proximity(result.points);
  const best = Math.max(...scores);
  return immutable({
    conflict: conflict(result),
    // Zero denotes an unavailable objective, check or finite shortfall.
    candidates:
      best === 0
        ? []
        : result.points
            .filter((p) => scores[p.index] === best)
            .map((p) => p.index),
  });
}
const summaries = new WeakMap<
  DesignSpaceResult,
  ReturnType<typeof gridSummary>
>();

export function diagnoseDesign(
  space: DesignSpace,
  result: DesignSpaceResult,
  index: number,
) {
  const point = result.points[index];
  if (!Number.isInteger(index) || !point)
    throw Error("Choose a sampled design to diagnose.");
  const { points, ranked } = result;
  let summary;
  if (!ranked.length) {
    summary = summaries.get(result);
    if (!summary) {
      summary = gridSummary(result);
      summaries.set(result, summary);
    }
  }
  let distance = Infinity,
    other: DesignPoint | undefined;
  for (const i of summary?.candidates ?? ranked) {
    if (i === index && point.pass) continue;
    const candidate = points[i];
    const norm = Math.hypot(
      ...space.variables.map(
        ({ id, high, low }) =>
          (candidate.inputs[id] - point.inputs[id]) / (high - low),
      ),
    );
    // Preserve rank order on equal distances. Near misses use grid order.
    if (norm < distance) {
      distance = norm;
      other = candidate;
    }
  }
  const suggestion = other
    ? {
        index: other.index,
        distance,
        changes: space.variables.flatMap(({ id }) => {
          const from = point.inputs[id],
            to = other.inputs[id];
          return from === to ? [] : [{ id, from, to, delta: to - from }];
        }),
        blockers: blockers(other),
      }
    : null;
  return immutable({
    index,
    blockers: blockers(point),
    unresolved: point.cases.flatMap((c, caseIndex) => {
      const checks = c.checks.filter((r) => r.pass === null).map((r) => r.id);
      return c.error || checks.length
        ? [{ caseIndex, checks, error: c.error ?? null }]
        : [];
    }),
    nearestPassing: ranked.length ? suggestion : null,
    nearMiss: !ranked.length ? suggestion : null,
    conflict: summary?.conflict ?? null,
  });
}
