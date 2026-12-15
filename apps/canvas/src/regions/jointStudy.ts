import { designCheckReading } from "./candidateCases.ts";
import {
  createDesignSolver,
  MAX_DESIGN_CHECKS,
  MAX_DESIGN_EVALUATIONS,
  validateDesignSpace,
  type DesignCaseResult,
} from "./designSpace.ts";
import type { Page } from "./document.ts";
import type {
  JointRequest,
  JointResult,
  JointSolution,
} from "./jointTarget.ts";
import { project } from "./worksheetProjection.ts";

type Goal = JointResult["goals"][number];
type Axis = { info: Goal; unit: { fromBase: (v: number) => number } };
type Scope = NonNullable<JointRequest["study"]>;

// Use a fixed scale, independent of the iterate. Dividing by the moving
// reading would make every shortfall against a zero bound equally bad.
function deficit(margin: number, scale: number, pass: boolean) {
  // The solver may need a nudge at an excluded boundary with zero slack.
  // Only the actual worksheet comparison decides whether a point passes.
  return pass ? 0 : (Math.max(0, -margin) / (scale || 1)) * 1e6 + 1e-3;
}

export function goalMet({ mode, target, tolerance }: Goal, value: number) {
  if (mode === "atLeast") return value >= target;
  if (mode === "atMost") return value <= target;
  return Math.abs(value - target) <= tolerance;
}

export function goalResidual(goal: Goal, value: number) {
  const delta = value - goal.target;
  if (goal.mode === "target") return delta / goal.tolerance;
  return deficit(
    goal.mode === "atLeast" ? delta : -delta,
    Math.max(Math.abs(goal.current), Math.abs(goal.target)),
    goalMet(goal, value),
  );
}

/** Compile the same conditions and requirement checks as the candidate shelf.
 * The saved setup is immutable. The selected cases override *only* their named
 * inputs, after the common candidate values have been supplied. */
export function jointStudy(page: Page, scope: Scope, goals: Axis[]) {
  const space = page.plots.find((p) => p.id === scope?.plot)?.study?.space;
  if (!space) throw Error("Choose a saved Design Space plot.");
  validateDesignSpace(page, space);
  const { cases } = scope;
  if (
    !Array.isArray(cases) ||
    !cases.length ||
    new Set(cases).size !== cases.length ||
    cases.some((i) => !Number.isInteger(i) || i < 0 || i > space.cases.length)
  )
    throw Error("Choose distinct study cases. Index 0 represents nominal.");
  const selected = cases.map((i) =>
    i === 0 ? { name: "Nominal", inputs: {} } : space.cases[i - 1],
  );
  const objectives = goals.map((g) => ({
    id: g.info.output,
    mode: "min" as const,
  }));
  const settings = {
    ...space,
    objective: objectives[0],
    objectives: objectives.slice(1),
  };
  const p = project(page);
  const solve = createDesignSolver(page, settings, p);
  const provisional = new Map(page.regions.map((r) => [r.id, r.provisional]));
  // Count every selected condition, including the exact replays. Reserve
  // part of the existing Design Space budget to verify rounded assignments.
  const limit = Math.floor(
    Math.min(
      MAX_DESIGN_EVALUATIONS,
      MAX_DESIGN_CHECKS / Math.max(goals.length, space.requirements.length),
    ) / cases.length,
  );
  if (limit < 2)
    throw Error(
      "Reduce the selected cases or goals to fit the study evaluation budget.",
    );
  const budget = limit - Math.min(24, Math.ceil(limit / 2));
  let evaluations = 0;
  const scales: number[][] = [];
  const bands = cases.flatMap(() => [
    ...goals.map(({ info }) => (info.mode === "target" ? 1 : 0)),
    ...space.requirements.map(() => 0),
  ]);
  function residual(raw: DesignCaseResult, i: number) {
    const scale = (scales[i] ??= raw.checks.map((check) =>
      Math.max(Math.abs(check.actual ?? 0), Math.abs(check.bound ?? 0)),
    ));
    // An unavailable case is not a success. Keep its other goals and
    // requirements useful for the solver and report the missing readings.
    const missing = 1e7;
    const terms = raw.values.map((v, j) =>
      v === null
        ? missing
        : goalResidual(goals[j].info, goals[j].unit.fromBase(v)),
    );
    for (const [j, c] of raw.checks.entries()) {
      terms.push(
        c.pass === null || c.margin === null
          ? missing
          : deficit(c.margin, scale[j], c.pass),
      );
    }
    return terms;
  }
  function evaluate(point: Record<string, number>) {
    ++evaluations;
    const r = selected.flatMap(({ name, inputs }, i) =>
      residual(solve({ ...point, ...inputs }, name), i),
    );
    return r.every(Number.isFinite) ? r : undefined;
  }
  const scores = new WeakMap<NonNullable<JointSolution["cases"]>, number>();
  function verify(trial: Page) {
    if (evaluations >= limit) return;
    ++evaluations;
    const replay = createDesignSolver(trial, settings, p);
    let score = 0;
    const reports = selected.map(({ name, inputs }, i) => {
      const raw = replay(inputs, name);
      const caseIndex = cases[i];
      const terms = residual(raw, i);
      for (const [j, v] of terms.entries())
        score += Math.max(0, Math.abs(v) - bands[j]) ** 2;
      const results = goals.map(({ info, unit }, j) => {
        const v = raw.values[j];
        const actual = v === null ? NaN : unit.fromBase(v);
        return {
          output: info.output,
          achieved: Number.isFinite(actual) ? actual : null,
          met: Number.isFinite(actual) && goalMet(info, actual),
        };
      });
      const checks = raw.checks.map((c) =>
        designCheckReading(p, c, provisional.get(c.id), caseIndex),
      );
      return {
        caseIndex,
        name,
        pass: raw.pass === true && results.every((g) => g.met),
        checks,
        results,
        ...(raw.error ? { error: raw.error } : {}),
      };
    });
    scores.set(reports, score);
    return reports;
  }
  return {
    budget,
    bands,
    evaluate,
    verify,
    scores,
    get evaluations() {
      return evaluations * cases.length;
    },
  };
}
