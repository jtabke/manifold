/** Search for small sets of worksheet inputs that meet the whole saved study. */
import { adaptiveCapacity, adaptiveSamples } from "./adaptiveSampling.ts";
import { selectedProblem, withinGoalLimits } from "./designArchitecture.ts";
import { proximity } from "./designRefinement.ts";
import {
  designCoordinate,
  designPointEvaluator,
  designSpaceOptions,
  type DesignPoint,
} from "./designSpace.ts";
import { stressPointEvaluator, validateDesignStress } from "./designStress.ts";
import type { Page } from "./document.ts";
import { systemSpace } from "./systemGraph.ts";
import { project } from "./worksheetProjection.ts";

export type CombinationPlan = {
  budget: number;
  inputs?: string[];
  stress?: boolean;
};
type Change = {
  input: string;
  before: number;
  after: number;
  without?: string[];
};
export type Combination = {
  point: DesignPoint;
  changes: Change[];
  distance: number;
  issues: string[];
};
export type CombinationResult = {
  baseline: DesignPoint;
  baselineIssues: string[];
  tested: number;
  matched: number;
  unresolved: number;
  alternatives: Combination[];
  closest?: Combination;
};

function setup(page: Page, problem: string) {
  const saved = selectedProblem(page, problem);
  const space = systemSpace(page, saved);
  const axes = new Map(designSpaceOptions(page).inputs.map((a) => [a.id, a]));
  const variables = space.variables.map(({ id, low, high }) => {
    const { name, value, unit, scale, offset } = axes.get(id)!;
    return { id, low, high, name, value, unit, scale, offset };
  });
  const options = {
    variables,
    capacity: adaptiveCapacity(space),
    ...(saved.stress
      ? { stressCapacity: adaptiveCapacity(space, saved.stress) }
      : {}),
  };
  return { saved, space, options };
}

export function combinationOptions(page: Page, problem: string) {
  return setup(page, problem).options;
}
export type CombinationOptions = ReturnType<typeof combinationOptions>;

function validate(plan: CombinationPlan, options: CombinationOptions) {
  if (
    !plan ||
    typeof plan !== "object" ||
    Array.isArray(plan) ||
    Object.keys(plan).some(
      (k) => !["inputs", "budget", "stress"].includes(k),
    ) ||
    (plan.stress !== undefined && typeof plan.stress !== "boolean")
  )
    throw Error(
      "Supply a combination budget with optional inputs and a boolean stress flag.",
    );
  const cap = plan.stress ? options.stressCapacity : options.capacity;
  if (!cap)
    throw Error(
      "Choose a study with available search capacity and saved deviations for stress testing.",
    );
  if (
    !Number.isSafeInteger(plan.budget) ||
    plan.budget < 1 ||
    plan.budget > cap
  )
    throw Error("Choose a combination budget from 1 to " + cap + ".");
  const ids = new Set(options.variables.map((a) => a.id));
  if (
    plan.inputs !== undefined &&
    (!Array.isArray(plan.inputs) ||
      !plan.inputs.length ||
      plan.inputs.some((id) => !ids.delete(id)))
  )
    throw Error("Choose distinct variable IDs from this system to unlock.");
}

const compare = (a: Combination, b: Combination) =>
  a.changes.length - b.changes.length ||
  a.distance - b.distance ||
  a.point.index - b.point.index;
type Inputs = Record<string, number>;

export function findCombinations(
  page: Page,
  problem: string,
  plan: CombinationPlan,
): CombinationResult {
  const { saved, space, options } = setup(page, problem);
  validate(plan, options);
  const { variables } = options;
  const projection = project(page);
  const goals = [space.objective, ...(space.objectives ?? [])];
  const stress = plan.stress
    ? validateDesignStress(page, space, saved.stress!)
    : undefined;
  const evaluate = stress
    ? stressPointEvaluator(page, space, stress)
    : designPointEvaluator(page, space);
  const unlocked = new Set(plan.inputs ?? variables.map((a) => a.id));
  const free = space.variables.filter((a) => unlocked.has(a.id));
  const current = Object.fromEntries(variables.map((a) => [a.id, a.value]));
  // Every returned coordinate must survive worksheet formatting and the
  // same bounds check used to keep a design, including locked coordinates.
  const axes = new Map(space.variables.map((a) => [a.id, a]));
  const coordinateCache = new Map<string, Map<number, number | undefined>>();
  function coordinate(id: string, value: number) {
    const axis = axes.get(id)!;
    const x = Math.min(axis.high, Math.max(axis.low, value));
    if (!coordinateCache.has(id)) coordinateCache.set(id, new Map());
    const cache = coordinateCache.get(id)!;
    if (!cache.has(x))
      cache.set(x, designCoordinate(page, projection, axis, x)?.value);
    return cache.get(x);
  }

  const mandatory = new Map<string, string>();
  const anchor = { ...current };
  for (const a of variables) {
    const x = coordinate(a.id, a.value);
    if (x === undefined)
      throw Error("Review the units and range of " + a.name + ".");
    if (x !== a.value) {
      if (!unlocked.has(a.id))
        throw Error(
          "Unlock " +
            a.name +
            " to bring it within the saved study bounds and precision.",
        );
      mandatory.set(
        a.id,
        a.name + " must change to fit the saved bounds and precision.",
      );
      anchor[a.id] = x;
    }
  }

  function issues(point: DesignPoint) {
    const messages: string[] = [];
    for (const c of point.cases) {
      if (c.error) messages.push(c.name + " · " + c.error);
      for (const check of c.checks)
        if (check.pass !== true)
          messages.push(
            c.name +
              " · " +
              projection.texts[check.id] +
              (check.pass === null ? " unresolved" : " failed"),
          );
    }
    for (const [j, goal] of goals.entries()) {
      const limit = saved.limits?.[goal.id],
        score = point.scores[j];
      const name = projection.statements.get(goal.id)!.name;
      if (score === null) messages.push(name + " is unresolved.");
      else if (
        limit !== undefined &&
        (goal.mode === "max" ? score < limit : score > limit)
      ) {
        const worst = point.cases[point.worstCases[j]!];
        messages.push(
          worst.name +
            " · " +
            name +
            (goal.mode === "target" ? " error" : "") +
            " misses " +
            (goal.mode === "max" ? "≥ " : "≤ ") +
            limit,
        );
      }
    }
    return messages;
  }
  const baseline = evaluate(current, -1);
  const result: CombinationResult = {
    baseline,
    baselineIssues: [...mandatory.values(), ...issues(baseline)],
    tested: 0,
    matched: 0,
    unresolved: 0,
    alternatives: [],
  };
  if (!result.baselineIssues.length) return result;

  const key = (inputs: Inputs) => variables.map((a) => inputs[a.id]).join(",");
  const currentKey = key(current);
  const samples = new Map<string, DesignPoint>();
  const winners = new Map<string, Combination>();
  let bestMatch: Combination | undefined;
  function describe(point: DesignPoint): Combination {
    const changes: Change[] = [];
    let distance = 0;
    for (const { id, value, low, high } of variables) {
      const after = point.inputs[id];
      if (value === after) continue;
      changes.push({ input: id, before: value, after });
      distance = Math.min(
        Number.MAX_VALUE,
        distance + Math.abs(after - value) / (high - low),
      );
    }
    return { point, changes, distance, issues: issues(point) };
  }
  function test(inputs: Inputs) {
    const k = key(inputs);
    if (!mandatory.size && k === currentKey) return baseline;
    const prior = samples.get(k);
    if (prior) return prior;
    if (result.tested >= plan.budget) return;
    const point = evaluate(inputs, result.tested++);
    samples.set(k, point);
    if (
      point.pass === null ||
      point.scores.includes(null) ||
      point.cases.some(
        (c) => c.error || c.checks.some((check) => check.pass === null),
      )
    )
      result.unresolved++;
    if (point.pass && withinGoalLimits(saved, point.scores)) {
      result.matched++;
      const row = describe(point),
        set = JSON.stringify(row.changes.map((c) => c.input));
      const previous = winners.get(set);
      if (!previous || compare(row, previous) < 0) winners.set(set, row);
      if (!bestMatch || compare(row, bestMatch) < 0) bestMatch = row;
    }
    return point;
  }

  // Walk small sets first. A mix of high and low endpoints can be
  // the only match even when the all-high and all-low designs both fail.
  // Extend in variable order so each assignment occurs only once.
  function* subsets() {
    // Probe halfway from the current design toward each endpoint as
    // well. The midpoint of the entire range may be the starting point.
    const levels = free.map(({ id, low, high }) => {
      const from = anchor[id];
      const candidates = [
        high,
        low,
        low + (high - low) / 2,
        from + (high - from) / 2,
        from + (low - from) / 2,
      ];
      return [...new Set(candidates.map((x) => coordinate(id, x)))].filter(
        (x): x is number => x !== undefined && x !== from,
      );
    });
    const queue = [{ inputs: anchor, start: 0 }];
    const width = levels.reduce((max, list) => Math.max(max, list.length), 0);
    for (const { inputs, start } of queue) {
      for (let j = 0; j < width; j++) {
        for (let i = start; i < free.length; i++) {
          const a = free[i];
          const x = levels[i][j];
          if (x === undefined) continue;
          const next = { ...inputs, [a.id]: x };
          yield next;
          if (i + 1 < free.length) queue.push({ inputs: next, start: i + 1 });
        }
      }
    }
  }
  const sparse = subsets();
  // Interleave adaptive exploration of the whole unlocked domain so an
  // interaction among many variables need not wait for all smaller sets.
  const stream = new Map<string, DesignPoint>();
  const dense = adaptiveSamples(
    { ...space, variables: free },
    free.map((a) => anchor[a.id]),
    (values, index) => {
      const inputs = { ...anchor };
      for (const [j, { id }] of free.entries()) {
        const x = coordinate(id, values[j]);
        if (x === undefined) return;
        inputs[id] = x;
      }
      const k = key(inputs);
      if (stream.has(k)) return stream.get(k);
      const point = test(inputs);
      if (!point) return;
      // Adaptive sampling owns a separate sequence of indices.
      const sample = { ...point, index };
      stream.set(k, sample);
      return sample;
    },
  );

  test(anchor);
  const ranked = () => [...winners.values()].sort(compare);
  // Reset one coordinate while holding every other coordinate fixed. Every
  // successful removal is itself a candidate with a smaller change set.
  function reduce(row: Combination) {
    for (const change of row.changes) {
      if (change.without) continue;
      const reason = mandatory.get(change.input);
      if (reason) {
        change.without = [reason];
        continue;
      }
      const point = test({
        ...row.point.inputs,
        [change.input]: change.before,
      });
      if (!point) continue;
      change.without = issues(point);
    }
  }
  function* polish() {
    // Progressively shorten the moves. Re-evaluate every trial, including
    // switches in the limiting case. The step shrinks after a failed trial.
    const attempts = new WeakMap<Change, number>();
    while (winners.size) {
      let progress = false;
      for (const row of ranked()) {
        const count = result.tested;
        reduce(row);
        progress ||= result.tested !== count;
        if (row.changes.some((c) => c.without?.length === 0)) continue;
        for (const change of row.changes) {
          const { input, after } = change;
          const n = (attempts.get(change) ?? 0) + 1;
          attempts.set(change, n);
          const x = coordinate(
            input,
            after + (anchor[input] - after) * 2 ** -n,
          );
          if (x === undefined || x === after) continue;
          const old = result.tested;
          test({ ...row.point.inputs, [input]: x });
          progress ||= result.tested !== old;
          yield;
        }
      }
      if (!progress) return;
    }
  }
  const improve = polish();
  let exhausted = false;
  for (let turn = 0; result.tested < plan.budget; turn++) {
    // Leave room for the top choice's reset evidence. If a reset
    // succeeds it can produce an even smaller combination.
    if (bestMatch && plan.budget - result.tested <= bestMatch.changes.length)
      break;
    if (
      winners.size &&
      (exhausted || turn % 3 === 2 || result.tested >= plan.budget * 0.7)
    ) {
      const next = improve.next();
      if (!next.done) continue;
    }
    if (exhausted || turn % 6 === 1) {
      const subset = sparse.next();
      if (!subset.done) {
        test(subset.value);
        continue;
      }
      if (exhausted) break;
    }
    exhausted = !!dense.next().done;
  }

  if (!winners.size && samples.size) {
    const points = [...samples.values()];
    const quality = proximity(points);
    for (const [i, goal] of goals.entries()) {
      const limit = saved.limits?.[goal.id];
      if (limit === undefined) continue;
      const gaps = points.map((p) => {
        const score = p.scores[i];
        return score === null
          ? Infinity
          : Math.max(0, goal.mode === "max" ? limit - score : score - limit);
      });
      const scale = gaps.reduce(
        (max, v) => (Number.isFinite(v) ? Math.max(max, v) : max),
        Number.MIN_VALUE,
      );
      gaps.forEach((gap, j) => (quality[j] -= gap / scale));
    }
    let best = 0;
    for (const [i, value] of quality.entries())
      if (value > quality[best]) best = i;
    result.closest = describe(points[best]);
  }
  // A reset may replace a previously selected alternative. Only publish
  // rows for the final winners, with evidence for their exact settings.
  const reviewed = new Set<Combination>();
  while (result.tested < plan.budget) {
    const rows = ranked().filter((r) => !reviewed.has(r));
    if (!rows.length) break;
    for (const row of rows) {
      reduce(row);
      reviewed.add(row);
      if (result.tested >= plan.budget) break;
    }
  }
  result.alternatives = ranked();
  for (const row of result.alternatives) reduce(row);
  return result;
}
