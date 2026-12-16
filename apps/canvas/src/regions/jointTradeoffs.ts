import type { Page } from "./document.ts";
import {
  jointTarget,
  type JointRequest,
  type JointResult,
  type JointSolution,
} from "./jointTarget.ts";
import { trialTargetUnit } from "./trialTarget.ts";

type Goal = JointRequest["goals"][number];
export type TradeoffRow = {
  output: string;
  goal: Goal;
  solution: JointSolution;
};
export type TradeoffResult = { rows: TradeoffRow[]; evaluations: number };

/** Test each concession independently. Only a fresh solve of the suggested
 * request can supply a row. A miss is not an exclusion, and a verified change
 * need not be the smallest possible. A supplied baseline must be for this
 * exact trial and request. Counts include it once. */
export function jointTradeoffs(
  page: Page,
  request: JointRequest,
  baseline?: JointResult,
  progress?: (done: number, total: number) => void,
): TradeoffResult {
  if (!Array.isArray(request?.goals) || request.goals.length < 2)
    throw Error("Choose at least two outcomes to compare tradeoffs.");
  const initial = baseline ?? jointTarget(page, request);
  let evaluations = initial.evaluations;
  const rows: TradeoffRow[] = [];
  if (initial.solutions[0]?.matched) return { rows, evaluations };

  for (const [i, original] of initial.goals.entries()) {
    const { output, mode, target, tolerance, unit } = original;
    function search(goal: Goal) {
      const goals = request.goals.map((g, j) => (i === j ? goal : g));
      const result = jointTarget(page, { ...request, goals });
      evaluations += result.evaluations;
      return result.solutions.filter((s) => s.matched);
    }

    // A band covering every finite reading keeps the output, its drivers
    // and the selected study checks in the search. Dropping the goal would
    // also drop eligibility for inputs unique to this output.
    const probes = search({
      output,
      unit,
      target: 0,
      tolerance: Number.MAX_VALUE,
    });
    // Increasing this coordinate always loosens the goal. For a lower bound
    // negate the reading, so the worst case still supplies the maximum.
    const sign = mode === "atLeast" ? -1 : 1;
    let low = mode === "target" ? tolerance : sign * target;
    let high = Infinity;
    for (const solution of probes) {
      let required = -Infinity;
      for (const { results } of solution.cases ?? [solution]) {
        const value = results[i].achieved;
        if (value === null) {
          required = Infinity;
          break;
        }
        required = Math.max(
          required,
          mode === "target" ? Math.abs(value - target) : sign * value,
        );
      }
      if (required > low) high = Math.min(required, high);
    }

    const display = trialTargetUnit(page, output).unit;
    function tryBound(bound: number): TradeoffRow | undefined {
      if (!Number.isFinite(bound)) return;
      const goal =
        mode === "target"
          ? { output, unit, mode, target, tolerance: bound }
          : { output, unit, mode, target: sign * bound };
      if (!Number.isFinite(display.toBase(goal.target))) return;
      const [solution] = search(goal);
      return solution && { output, goal, solution };
    }

    let best = tryBound(high);
    // An exact boundary may be missed on replay. Allow a small amount of
    // slack, then spend a bounded number of solves trying tighter changes.
    if (!best && Number.isFinite(high)) {
      high += Math.max(Math.abs(high), Math.abs(low)) * 1e-6;
      best = tryBound(high);
    }
    for (let step = 0; best && step < 4; step++) {
      const mid = low / 2 + high / 2;
      if (mid <= low || mid >= high) break;
      const row = tryBound(mid);
      if (row) {
        high = mid;
        best = row;
      } else low = mid;
    }
    if (best) {
      // A simple threshold is easier to reuse. Only round toward the
      // original request, and verify the rounded goal like any other.
      const short = Number(high.toPrecision(5));
      if (low < short && short < high) best = tryBound(short) ?? best;
      rows.push(best);
    }
    progress?.(i + 1, initial.goals.length);
  }
  return { rows, evaluations };
}
