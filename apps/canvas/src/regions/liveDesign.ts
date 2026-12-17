import { immutable } from "../notebook/immutable.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import { validateDesignLimits } from "./designExplorer.ts";
import { proximity } from "./designRefinement.ts";
import {
  designCoordinate,
  designPointEvaluator,
  MAX_DESIGN_EVALUATIONS,
  type DesignPoint,
  type DesignSpace,
} from "./designSpace.ts";
import { validateProblemDefinition } from "./designSpaceInputs.ts";
import { stressPointEvaluator } from "./designStress.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { project } from "./worksheetProjection.ts";

/** One physical design. Coordinates are in base units, including seeds for
 * the free axes. Limits apply to worst scores, including absolute target error. */
export type LiveRequest = {
  inputs: Record<string, number>;
  free: string[];
  objective: string;
  limits: Record<string, number>;
  stress: boolean;
  budget: number;
};
export type LiveResult = {
  point: DesignPoint;
  match: boolean;
  evaluations: number;
};

type Axis = DesignSpace["variables"][number];

function record(value: unknown) {
  return (
    !!value &&
    typeof value === "object" &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

export function validateLiveRequest(
  request: LiveRequest,
  space: DesignSpace,
  stress: boolean,
  capacity: number,
) {
  const keys = ["inputs", "free", "objective", "limits", "stress", "budget"];
  if (
    !record(request) ||
    keys.some((k) => !Object.hasOwn(request, k)) ||
    Object.keys(request).length !== keys.length ||
    request.stress !== stress
  )
    throw Error(
      "Provide live design inputs, free variables, objective, limits, stress and budget.",
    );
  const { inputs, free, objective, limits, budget } = request;
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > capacity)
    throw Error(`Use a live design budget from 1 to ${capacity}.`);
  if (
    !record(inputs) ||
    Object.keys(inputs).length !== space.variables.length ||
    space.variables.some(
      ({ id, low, high }) =>
        !Object.hasOwn(inputs, id) ||
        !Number.isFinite(inputs[id]) ||
        inputs[id] < low ||
        inputs[id] > high,
    )
  )
    throw Error(
      "Supply one finite, in-bounds input for every design variable.",
    );
  if (
    !Array.isArray(free) ||
    new Set(free).size !== free.length ||
    free.some((id) => typeof id !== "string" || !Object.hasOwn(inputs, id))
  )
    throw Error("Only distinct design variables can be free.");
  const goals = [space.objective, ...(space.objectives ?? [])];
  const index = goals.findIndex((g) => g.id === objective);
  if (index < 0) throw Error("Choose a goal from this design problem.");
  validateDesignLimits(goals, limits);
  return { goals, index };
}

// One independent line search per request. Start from the engineer's exact
// seed, then get broad coverage and resolve the peak between its neighbors.
// Intersect the two observed flanks to accelerate narrow maximin ridges.
// The intersection is only a proposal: only solved designs can win.
function refineLine(
  axis: Axis,
  seed: DesignPoint,
  sample: (x: number) => DesignPoint | undefined,
  leader: () => DesignPoint,
  score: (point: DesignPoint) => number,
  remaining: () => boolean,
) {
  const { id, low, high } = axis;
  const line = [seed];
  const x = (p: DesignPoint) => p.inputs[id];
  function test(value: number) {
    const result = sample(value);
    if (!result) return false;
    line.push(result);
    line.sort((a, b) => x(a) - x(b));
    return true;
  }
  for (const value of [low, high, low + (high - low) / 2]) {
    if (!remaining()) return;
    test(value);
  }
  let bisect = false;
  while (remaining()) {
    const peak = leader(),
      i = line.indexOf(peak),
      center = x(peak);
    const left = i ? x(line[i - 1]) : low;
    const right = i + 1 < line.length ? x(line[i + 1]) : high;
    // The current best may lie on either flank. Extrapolate from the
    // closest pair on either side, then bisect if the proposal stalls.
    function intersection(j: number) {
      if (j < 1 || j + 2 >= line.length) return false;
      const a = line[j - 1],
        b = line[j],
        c = line[j + 1],
        d = line[j + 2];
      const rise = (score(b) - score(a)) / (x(b) - x(a));
      const fall = (score(d) - score(c)) / (x(d) - x(c));
      if (!(rise > 0 && fall < 0)) return false;
      const cross =
        x(b) + (score(c) - score(b) - fall * (x(c) - x(b))) / (rise - fall);
      const tolerance =
        Number.EPSILON * 32 * Math.max(Math.abs(low), Math.abs(high));
      return (
        cross > x(b) + tolerance && cross < x(c) - tolerance && test(cross)
      );
    }
    if (!bisect && (intersection(i) || intersection(i - 1))) {
      bisect = leader() === peak;
      continue;
    }
    bisect = false;
    const a = left + (center - left) / 2,
      b = center + (right - center) / 2;
    const below = center - left > right - center;
    if (!test(below ? a : b) && !test(below ? b : a)) break;
  }
}

/** Reuse the compiled model, draw matrix and unit round trips across gestures.
 * Keep the sampled designs local so changing a previous request cannot affect
 * the next one (including budget accounting and deterministic tie breaking). */
export function createLiveSolver(
  page: Page,
  problem: EngineeringProblem,
  stress: boolean,
) {
  const { space } = problem;
  validateProblemDefinition(page, space);
  if (typeof stress !== "boolean" || (stress && !problem.stress))
    throw Error(
      "Choose a boolean stress flag and save deviations before using stress.",
    );
  const plan = stress ? problem.stress : undefined;
  const evaluate = plan
    ? stressPointEvaluator(page, space, plan)
    : designPointEvaluator(page, space);
  const capacity = adaptiveCapacity(space, plan);
  const p = project(page);
  const cache = new Map<string, Map<number, number | undefined>>();
  function canonical(axis: Axis, value: number) {
    let values = cache.get(axis.id);
    if (!values) {
      values = new Map();
      cache.set(axis.id, values);
    }
    if (!values.has(value)) {
      if (values.size >= MAX_DESIGN_EVALUATIONS) values.clear();
      values.set(value, designCoordinate(page, p, axis, value)?.value);
    }
    return values.get(value);
  }
  return (request: LiveRequest): LiveResult => {
    const { goals, index } = validateLiveRequest(
      request,
      space,
      stress,
      capacity,
    );
    const { limits, inputs, budget } = request;
    const free = new Set(request.free);
    const axes = space.variables.filter((a) => free.has(a.id));
    const initial: Record<string, number> = {};
    for (const a of space.variables) {
      const value = canonical(a, inputs[a.id]);
      if (value === undefined)
        throw Error("A design input cannot be saved precisely in its unit.");
      initial[a.id] = value;
    }
    const seed = evaluate(initial, 0);
    const sign = goals[index].mode === "max" ? 1 : -1;
    const score = (point: DesignPoint) =>
      point.scores[index] === null ? -Infinity : sign * point.scores[index]!;
    const targets = goals.flatMap(({ id, mode }, i) =>
      Object.hasOwn(limits, id)
        ? [
            {
              i,
              sign: mode === "max" ? 1 : -1,
              limit: limits[id],
              scale: Math.abs(limits[id]) || Math.abs(seed.scores[i] ?? 0) || 1,
            },
          ]
        : [],
    );
    const match = (point: DesignPoint) =>
      point.pass === true &&
      targets.every(
        (t) =>
          point.scores[t.i] !== null &&
          t.sign * (point.scores[t.i]! - t.limit) >= 0,
      );
    // First meet the worksheet checks, then any other goal limits. Optimizing
    // the selected goal also minimizes its own shortfall, without mixing units.
    function loss(point: DesignPoint) {
      let penalty = 0;
      for (const t of targets) {
        if (t.i === index) continue;
        const value = point.scores[t.i];
        if (value === null) return Infinity;
        penalty += Math.max(0, (t.sign * (t.limit - value)) / t.scale);
      }
      return penalty;
    }
    function better(a: DesignPoint, b: DesignPoint) {
      if (a.pass !== b.pass)
        return a.pass === true || (a.pass === false && b.pass === null);
      // Prioritize the other limits independently of the selected goal's
      // threshold so dragging that threshold can reuse the measured field.
      const eligible = (p: DesignPoint) =>
        targets.every(
          (t) =>
            t.i === index ||
            (p.scores[t.i] !== null &&
              t.sign * (p.scores[t.i]! - t.limit) >= 0),
        );
      if (a.pass && eligible(a) !== eligible(b)) return eligible(a);
      if (a.pass === false) {
        const [first, second] = proximity([a, b]);
        if (first !== second) return first > second;
      }
      const delta = loss(a) - loss(b);
      return delta ? delta < 0 : score(a) > score(b);
    }
    let best = seed;
    const signature = (values: Record<string, number>) =>
      axes.map((a) => values[a.id]).join(",");
    const tested = new Set([signature(initial)]);
    const remaining = () => tested.size < budget;
    function sample(changes: [Axis, number][]) {
      if (!remaining()) return;
      const values = { ...best.inputs };
      for (const [a, x] of changes) {
        const v = canonical(a, Math.min(a.high, Math.max(a.low, x)));
        if (v === undefined) return;
        values[a.id] = v;
      }
      const key = signature(values);
      if (tested.has(key)) return;
      const point = evaluate(values, tested.size);
      tested.add(key);
      if (better(point, best)) best = point;
      return point;
    }
    if (axes.length === 1)
      refineLine(
        axes[0],
        seed,
        (x) => sample([[axes[0], x]]),
        () => best,
        score,
        remaining,
      );
    else if (axes.length > 1) {
      // Coordinate moves alone cannot cross a flat bottleneck. Try coupled
      // moves first and then refine each free axis around the new leader.
      for (const fraction of [0, 1, 0.5]) {
        if (!remaining()) break;
        sample(
          axes.map((a) => [
            a,
            fraction === 1 ? a.high : a.low + (a.high - a.low) * fraction,
          ]),
        );
      }
      for (let step = 1; step >= Number.EPSILON && remaining(); step /= 2) {
        for (const a of axes) {
          if (!remaining()) break;
          const center = best.inputs[a.id],
            distance = (a.high - a.low) * step;
          sample([[a, center - distance]]);
          sample([[a, center + distance]]);
        }
      }
    }
    return immutable({
      point: best,
      match: match(best),
      evaluations: tested.size,
    });
  };
}

export function solveLiveDesign(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
): LiveResult {
  return createLiveSolver(page, problem, request?.stress)(request);
}
