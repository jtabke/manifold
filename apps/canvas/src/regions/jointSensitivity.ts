import type { Page } from "./document.ts";
import { goalResidual } from "./jointStudy.ts";
import {
  jointInputValidator,
  jointTarget,
  type JointRequest,
  type JointResult,
  type JointSolution,
} from "./jointTarget.ts";
import {
  sensitivityProbes,
  type SensitivityProbe,
} from "./sensitivityProbes.ts";

type Group = JointRequest["inputs"];

export type SensitivityRow = {
  axes: JointResult["inputs"];
  solution?: JointSolution;
  movement: number | null;
  probes?: SensitivityProbe[];
};

export type SensitivityResult = {
  baseline?: JointSolution;
  rows: SensitivityRow[];
  evaluations: number;
};

function withGroup(request: JointRequest, group: Group) {
  if (!Array.isArray(request?.inputs) || !request.inputs.length)
    throw Error("Choose at least one unlocked input.");
  if (!Array.isArray(group) || !group.length)
    throw Error("Choose at least one additional input per group.");
  return [...request.inputs, ...group];
}

/** Validate all requested groups before paging, even those whose searches
 * will run on another page. A different order does not make a new group. */
export function validateSensitivityGroups(
  page: Page,
  request: JointRequest,
  groups: Group[],
) {
  if (!Array.isArray(groups) || !groups.length)
    throw Error("Choose at least one group of additional inputs.");
  const validate = jointInputValidator(page, request);
  const seen = new Set<string>();
  for (const group of groups) {
    validate(withGroup(request, group));
    const key = JSON.stringify(group.map((axis) => axis.input).sort());
    if (seen.has(key))
      throw Error("Choose distinct groups of additional inputs.");
    seen.add(key);
  }
}

/** Each group starts at the same trial. The original inputs can be retuned,
 * but only the added inputs count toward assumption movement. Use the same
 * verified option as unlocking the group manually in Together. */
export function sensitivityRow(
  page: Page,
  request: JointRequest,
  group: Group,
  baseline: JointResult,
) {
  const result = jointTarget(page, {
    ...request,
    inputs: withGroup(request, group),
  });
  const axes = result.inputs.slice(request.inputs.length);
  const solution = result.solutions[0];
  const row: SensitivityRow = { axes, movement: null };
  if (solution) {
    row.solution = solution;
    let movement = 0;
    for (const [i, axis] of axes.entries()) {
      const { value } = solution.values[request.inputs.length + i];
      const fraction = (value - axis.current) / (axis.high - axis.low);
      movement = Math.hypot(movement, fraction);
    }
    if (Number.isFinite(movement)) row.movement = movement;
  }
  if (axes.length === 1 && baseline.solutions[0])
    row.probes = sensitivityProbes(page, baseline, axes[0]);
  const evaluations =
    result.evaluations +
    (row.probes?.length ?? 0) * (request.study?.cases.length ?? 1);
  return { row, evaluations };
}

function shortfall(solution: JointSolution, goals: JointResult["goals"]) {
  let passes = 0,
    misses = 0,
    distance = 0;
  // Worksheet-only searches target goals. Checks count only when they
  // are requirements in a selected case.
  for (const c of solution.cases ?? [
    { results: solution.results, checks: [], pass: false },
  ]) {
    if (c.pass) ++passes;
    misses += c.checks.filter((r) => r.pass !== true).length;
    for (const [i, reading] of c.results.entries()) {
      if (reading.met) continue;
      ++misses;
      const goal = goals[i];
      const residual =
        reading.achieved === null
          ? Infinity
          : Math.abs(goalResidual(goal, reading.achieved));
      distance += Math.max(0, residual - (goal.mode === "target" ? 1 : 0)) ** 2;
    }
  }
  return { passes, misses, distance };
}

/** Movement compares observed changes relative to each authored range.
 * It is not cost or a lower bound on the change required. Equal ranks
 * retain the caller's order. */
export function sortSensitivity(
  rows: SensitivityRow[],
  goals: JointResult["goals"],
) {
  const scores = new Map<JointSolution, ReturnType<typeof shortfall>>();
  for (const { solution } of rows)
    if (solution && !solution.matched)
      scores.set(solution, shortfall(solution, goals));
  return rows.sort((a, b) => {
    const x = a.solution,
      y = b.solution;
    if (!x || !y) return Number(!!y) - Number(!!x);
    if (x.matched !== y.matched) return x.matched ? -1 : 1;
    if (!x.matched) {
      const left = scores.get(x)!,
        right = scores.get(y)!;
      const difference =
        right.passes - left.passes ||
        left.misses - right.misses ||
        left.distance - right.distance;
      if (difference) return difference;
    }
    return (a.movement ?? Infinity) - (b.movement ?? Infinity);
  });
}

/** Reuse a baseline only when it was computed for this exact trial and
 * request. Evaluation counts include it once, even when supplied. */
export function jointSensitivity(
  page: Page,
  request: JointRequest,
  groups: Group[],
  baseline?: JointResult,
): SensitivityResult {
  validateSensitivityGroups(page, request, groups);
  const initial = baseline ?? jointTarget(page, request);
  let evaluations = initial.evaluations;
  const rows = groups.map((group) => {
    const step = sensitivityRow(page, request, group, initial);
    evaluations += step.evaluations;
    return step.row;
  });
  return {
    ...(initial.solutions.length ? { baseline: initial.solutions[0] } : {}),
    rows: sortSensitivity(rows, initial.goals),
    evaluations,
  };
}
