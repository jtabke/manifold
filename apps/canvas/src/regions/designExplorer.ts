import { immutable } from "../notebook/immutable.ts";
import type { Page } from "./document.ts";
import { proximity } from "./designRefinement.ts";
import {
  designSpaceOptions,
  projectDesignCase,
  type DesignSpace,
  type DesignSpaceResult,
} from "./designSpace.ts";
import { baseUnit, validateProblemDefinition } from "./designSpaceInputs.ts";
import { ancestors, project } from "./worksheetProjection.ts";

/** A worksheet problem independent of any particular plot. Values, bounds and
 * case overrides stay in base units. Input units describe the authored scale. */
export function designProblem(page: Page, space: DesignSpace) {
  validateProblemDefinition(page, space);
  const p = project(page);
  const options = designSpaceOptions(page);
  const outputs = new Map(options.outputs.map((o) => [o.id, o]));
  const inputs = new Map(
    options.inputs.map((input) => [
      input.id,
      { ...input, baseUnit: outputs.get(input.id)!.unit },
    ]),
  );
  const constants = new Set(space.constants);
  const ranges = new Map(space.uncertainty?.ranges.map((r) => [r.id, r]));
  const cases: DesignSpace["cases"] = [
    { name: "Nominal", inputs: {} },
    ...space.cases,
  ];
  const overrides = new Map<string, number[]>();
  cases.forEach((c, index) => {
    for (const id of Object.keys(c.inputs)) {
      const indices = overrides.get(id) ?? [];
      indices.push(index);
      overrides.set(id, indices);
    }
  });

  // A goal may itself be a literal. Constraint bindings reach both sides of
  // the inequality, including through intermediate equations.
  const used = new Set<string>();
  function drivers(id: string) {
    const ids = [id, ...ancestors(p, id)].filter((key) => inputs.has(key));
    for (const key of ids) used.add(key);
    return ids;
  }
  const goals = [space.objective, ...(space.objectives ?? [])].map((goal) => ({
    ...outputs.get(goal.id)!,
    ...goal,
    inputs: drivers(goal.id),
  }));
  const requirements = space.requirements.map((id) => {
    const check = p.solved.constraints.get(id);
    return {
      id,
      text: p.texts[id],
      unit: check ? baseUnit(check.bound) : "",
      inputs: drivers(id),
    };
  });
  const variables = space.variables.map((v) => ({
    ...inputs.get(v.id)!,
    ...v,
  }));
  const varying = new Set(variables.map((v) => v.id));
  const assumptions = [...inputs.values()]
    .filter(
      ({ id }) =>
        !varying.has(id) &&
        (used.has(id) ||
          constants.has(id) ||
          overrides.has(id) ||
          ranges.has(id)),
    )
    .map((input) => ({
      ...input,
      constant: constants.has(input.id),
      cases: overrides.get(input.id) ?? [],
      uncertainty: ranges.get(input.id),
    }));
  return {
    space,
    goals,
    variables,
    assumptions,
    requirements,
    cases,
    uncertainty: space.uncertainty,
  };
}

export type DesignProblem = ReturnType<typeof designProblem>;
export type DesignExplorerFilters = {
  /** -1 is worst across cases, 0 nominal, 1..N a named case. */
  caseIndex?: number;
  /** Minimum for max, maximum for min, maximum absolute error for target. */
  limits?: Record<string, number>;
};

function record(value: unknown) {
  return (
    value !== null &&
    typeof value === "object" &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  );
}

export function validateFilters(
  problem: DesignProblem,
  filters: DesignExplorerFilters,
) {
  if (
    !record(filters) ||
    Object.keys(filters).some((key) => key !== "caseIndex" && key !== "limits")
  )
    throw Error("Use only caseIndex and limits to explore designs.");
  const { caseIndex = -1, limits = {} } = filters;
  if (
    !Number.isInteger(caseIndex) ||
    caseIndex < -1 ||
    caseIndex >= problem.cases.length
  )
    throw Error(
      "Choose -1 for all cases, 0 for nominal or a named case index.",
    );
  validateDesignLimits(problem.goals, limits);
  return { caseIndex, limits };
}

export function validateDesignLimits(
  goals: DesignSpace["objective"][],
  limits: Record<string, number>,
) {
  if (!record(limits)) throw Error("Provide score limits keyed by goal ID.");
  const modes = new Map(goals.map((g) => [g.id, g.mode]));
  for (const [id, limit] of Object.entries(limits)) {
    if (!modes.has(id) || !Number.isFinite(limit))
      throw Error("Use a finite limit for each selected goal ID.");
    if (modes.get(id) === "target" && limit < 0)
      throw Error("Maximum absolute target error cannot be negative.");
  }
}

type Range = { id: string; low: number | null; high: number | null };
function range({ id }: { id: string }): Range {
  return { id, low: null, high: null };
}
function include(r: Range, value: number) {
  if (r.low === null || value < r.low) r.low = value;
  if (r.high === null || value > r.high) r.high = value;
}

// Keep the projected points and Pareto sweep stable while dragging limits.
// Each immutable evaluation retains at most one extra set of scores.
const recent = new WeakMap<
  DesignSpaceResult,
  { caseIndex: number; lens: ReturnType<typeof projectDesignCase> }
>();
function caseLens(
  space: DesignSpace,
  result: DesignSpaceResult,
  caseIndex: number,
) {
  if (caseIndex === -1) return result;
  const cached = recent.get(result);
  if (cached?.caseIndex === caseIndex) return cached.lens;
  const lens = immutable(projectDesignCase(space, result, caseIndex));
  recent.set(result, { caseIndex, lens });
  return lens;
}

/** A single case can reveal opportunities even if no design passes all cases.
 * Keep eligibility always comes from the original all-case result. */
export function exploreDesigns(
  problem: DesignProblem,
  result: DesignSpaceResult,
  filters: DesignExplorerFilters = {},
) {
  const { caseIndex, limits } = validateFilters(problem, filters);
  const lens = caseLens(problem.space, result, caseIndex);
  const goals = problem.goals.map((g) => ({
    ...range(g),
    excluded: 0,
    bestMatch: null as { index: number; score: number } | null,
    relief: null as number | null,
  }));
  const variables = problem.variables.map(range);
  const ranked: number[] = [];
  for (const i of lens.ranked) {
    const { scores, inputs } = lens.points[i];
    let misses = 0;
    let blocker = -1;
    for (const [j, goal] of goals.entries()) {
      const score = scores[j]!;
      include(goal, score);
      if (!Object.hasOwn(limits, goal.id)) continue;
      const limit = limits[goal.id];
      if (problem.goals[j].mode === "max" ? score < limit : score > limit) {
        goal.excluded++;
        misses++;
        blocker = j;
      }
    }
    if (!misses) {
      ranked.push(i);
      // The primary ranking breaks ties for every secondary objective.
      goals.forEach((g, j) => {
        const score = scores[j]!;
        const prior = g.bestMatch;
        if (
          !prior ||
          (problem.goals[j].mode === "max"
            ? score > prior.score
            : score < prior.score)
        )
          g.bestMatch = { index: i, score };
      });
      for (const v of variables) include(v, inputs[v.id]);
    } else if (misses === 1) {
      // The tightest replacement threshold that admits an actual sample
      // while honoring every other limit. Never combine incompatible extrema.
      const goal = goals[blocker];
      const score = scores[blocker]!;
      const best = problem.goals[blocker].mode === "max" ? Math.max : Math.min;
      goal.relief = best(goal.relief ?? score, score);
    }
  }
  if (ranked.length) for (const g of goals) g.relief = null;

  // Monotone score limits preserve every dominator of a retained sample.
  const matches = new Set(ranked);
  const frontier = lens.frontier.filter((i) => matches.has(i));
  const total = result.points.length;
  const passed = lens.ranked.length;
  const failed = lens.points.filter((p) => p.pass === false).length;
  const nearMisses: number[] = [];
  if (!passed) {
    // A zero proximity means a missing check, objective or shortfall.
    const scores = proximity(lens.points);
    for (const [i, score] of scores.entries())
      if (score > 0) nearMisses.push(i);
    nearMisses.sort((a, b) => scores[b] - scores[a]);
  }
  return {
    caseIndex,
    total,
    passed,
    passesAll: result.ranked.length,
    matchesAll: ranked.filter((i) => result.points[i].pass).length,
    failed,
    unresolved: total - passed - failed,
    excluded: passed - ranked.length,
    ranked,
    frontier,
    nearMisses,
    goals,
    variables,
    points: lens.points,
  };
}

export type DesignExploration = ReturnType<typeof exploreDesigns>;

// Report only observed changes in eligibility. Two distinct points with
// identical values on every other axis isolate a single design decision.
// Neither a failed neighbor nor a matching one proves a continuous interval.
export function stressNeighbors(
  result: DesignSpaceResult,
  view: Pick<DesignExploration, "points" | "ranked">,
  selected: number,
) {
  const { inputs, stress } = result.points[selected];
  if (!stress || view.points[selected].pass === null) return [];
  const matches = new Set(view.ranked);
  const nearest = new Map<
    string,
    {
      id: string;
      from: number;
      to: number;
      index: number;
      pass: boolean;
      matches: boolean;
    }
  >();
  const axes = Object.keys(inputs);
  for (const { index, pass } of view.points) {
    if (pass === null || matches.has(index) === matches.has(selected)) continue;
    const other = result.points[index].inputs;
    const changed = axes.filter((id) => inputs[id] !== other[id]);
    if (changed.length !== 1) continue;
    const [id] = changed;
    const from = inputs[id],
      to = other[id];
    const key = (to > from ? "+" : "-") + id;
    const prior = nearest.get(key);
    if (!prior || Math.abs(to - from) < Math.abs(prior.to - from))
      nearest.set(key, {
        id,
        from,
        to,
        index,
        pass,
        matches: matches.has(index),
      });
  }
  return Array.from(nearest.values());
}
