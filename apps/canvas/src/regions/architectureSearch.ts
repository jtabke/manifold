import { synthesisOptions, type SynthesisOptions } from "./systemSynthesis.ts";
import { adaptiveCapacity, evaluateAdaptiveDesign } from "./adaptiveDesign.ts";
import {
  architectureOptions,
  routeKey,
  selectedProblem,
  trialPage,
  disconnectedDrivers,
  withinGoalLimits,
} from "./designArchitecture.ts";
import { drivers, systemSpace } from "./systemGraph.ts";
import {
  designPointEvaluator,
  rankDesigns,
  type DesignSpace,
} from "./designSpace.ts";
import { stressPointEvaluator } from "./designStress.ts";
import { ancestors, project } from "./worksheetProjection.ts";
import { baseUnit } from "./designSpaceInputs.ts";
import { responseQuantity } from "./responsePlot.ts";

import type { Page } from "./document.ts";
import type { ArchitectureRoute } from "./designArchitecture.ts";
import type { DesignPoint } from "./designSpace.ts";

export type ArchitectureMove = { name: string; routes: ArchitectureRoute[] };
export type ArchitectureSearch = {
  budget: number;
  maxArchitectures: number;
  stress?: boolean;
  moves?: ArchitectureMove[];
  independent?: boolean;
};
export type ArchitectureSearchOptions = {
  synthesis: SynthesisOptions;
  moves: ArchitectureMove[];
  capacity: number;
  stressCapacity?: number;
};
export type ArchitectureRun = {
  variables: string[];
  name: string;
  routes: ArchitectureRoute[];
  disconnected: { id: string; name: string }[];
  evaluated: number;
  replayed: number;
  passed: number;
  eligible: number;
  unresolved: number;
  localCount: number;
  frontierCount: number;
  best: DesignPoint | null;
  error?: string;
};
export type ArchitectureSearchResult = {
  goals: {
    id: string;
    name: string;
    unit: string;
    mode: "min" | "max" | "target";
    target?: number;
    limit?: number;
  }[];
  runs: ArchitectureRun[];
  frontier: { run: number; point: DesignPoint }[];
  truncated: boolean;
};
type Options = ReturnType<typeof architectureOptions>;

// Only change components on the path to an objective or a requirement.
// A spare component already fed by the same signal can be inserted between
// the original producer and consumer without bypassing that producer.
function discover(page: Page, problem: string, options: Options) {
  const p = project(page);
  const active = drivers(page, selectedProblem(page, problem).space);
  const models = new Map(page.models?.map((m) => [m.id, m]));
  const moves = new Map<string, ArchitectureMove>();
  const direct = (id: string) => {
    const e = p.statements.get(id)?.expression;
    return e?.kind === "name" ? p.bindings[id]?.[e.name] : undefined;
  };
  function add(name: string, edges: ArchitectureRoute[]) {
    const routes = edges.filter((r) => direct(r.target) !== r.source);
    if (!routes.length) return;
    const key = routeKey(routes);
    if (!moves.has(key)) moves.set(key, { name, routes });
  }
  for (const swap of options.swaps) {
    if (models.get(swap.from)?.outputs.some((id) => active.has(id)))
      add(swap.name, swap.routes);
  }
  const outputs = new Map(
    options.ports
      .filter((port) => port.role === "output")
      .map((port) => [port.id, port]),
  );
  for (const port of options.ports) {
    const source = direct(port.id);
    if (port.role !== "input" || !source || !active.has(port.id)) continue;
    for (const choice of port.choices) {
      const out = outputs.get(choice.id);
      if (!out || out.model === port.model || active.has(out.id)) continue;
      const upstream = ancestors(p, out.id);
      if (upstream.includes(source) && !upstream.includes(port.id))
        add(out.modelName + " → " + port.name, [
          { target: port.id, source: out.id },
        ]);
    }
  }
  // Reuse reviewed bundles as one option, without importing their variable
  // settings. Skip stale routes after a model or study interface changes.
  const byId = new Map(options.ports.map((port) => [port.id, port]));
  for (const scenario of options.scenarios) {
    if (
      scenario.id === page.active ||
      !scenario.routes.some((r) => active.has(r.target))
    )
      continue;
    if (
      scenario.routes.every((r) =>
        byId.get(r.target)?.choices.some((c) => c.id === r.source),
      )
    )
      add("Routes · " + scenario.name, scenario.routes);
  }
  return [...moves.values()];
}

// One budget applies to every run. Reserve capacity for the widest
// possible variable set before any particular route group is selected.
function capacitySpace(saved: ReturnType<typeof selectedProblem>) {
  const { space, system } = saved;
  if (!system?.variables.length) return space;
  return {
    ...space,
    variables: [
      ...space.variables,
      ...system.variables.map(({ input, low, high }) => ({
        id: input,
        low,
        high,
        steps: 2,
      })),
    ],
  };
}

export function architectureSearchOptions(
  page: Page,
  problem: string,
  options = architectureOptions(page, problem),
): ArchitectureSearchOptions {
  const saved = selectedProblem(page, problem),
    space = capacitySpace(saved),
    stress = saved.stress;
  return {
    synthesis: synthesisOptions(page, problem, options),
    moves: discover(page, problem, options),
    capacity: adaptiveCapacity(space),
    ...(stress ? { stressCapacity: adaptiveCapacity(space, stress) } : {}),
  };
}

function fields(value: unknown, keys: string[]) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((k) => keys.includes(k))
  );
}
function checkedMoves(moves: ArchitectureMove[], options: Options) {
  if (!Array.isArray(moves))
    throw Error("Supply an array of architecture moves.");
  const ports = new Map(options.ports.map((port) => [port.id, port]));
  for (const move of moves) {
    if (
      !fields(move, ["name", "routes"]) ||
      typeof move.name !== "string" ||
      !move.name.trim() ||
      !Array.isArray(move.routes) ||
      !move.routes.length
    )
      throw Error(
        "Choose a name and one or more routes per architecture move.",
      );
    const used = new Set<string>();
    for (const route of move.routes) {
      if (
        !fields(route, ["target", "source"]) ||
        used.has(route.target) ||
        !ports.get(route.target)?.choices.some((c) => c.id === route.source)
      )
        throw Error(
          "Choose distinct model port targets with compatible sources in each move.",
        );
      used.add(route.target);
    }
  }
  return moves;
}

// Breadth first over unique sets of edges. Expanding with *every* move
// keeps combinations reachable even if two different bundles coincide.
// Generate only through the requested prefix and one lookahead for coverage.
function* proposals(
  options: Options,
  moves: ArchitectureMove[],
  independent = false,
) {
  const queue: ArchitectureMove[] = [{ name: options.label, routes: [] }];
  const seen = new Set<string>();
  yield queue[0];
  for (const base of queue) {
    const sources = new Map(base.routes.map((r) => [r.target, r.source]));
    for (const move of moves) {
      if (
        move.routes.some(
          (r) => sources.has(r.target) && sources.get(r.target) !== r.source,
        )
      )
        continue;
      const extra = move.routes.filter((r) => !sources.has(r.target));
      if (!extra.length) continue;
      const routes = [...base.routes, ...extra],
        key = routeKey(routes);
      if (seen.has(key)) continue;
      seen.add(key);
      const candidate = {
        name: base.routes.length ? base.name + " + " + move.name : move.name,
        routes,
      };
      yield candidate;
      if (!independent) queue.push(candidate);
    }
  }
}

export function searchArchitectures(
  page: Page,
  problem: string,
  search: ArchitectureSearch,
  progress?: (completed: number) => void,
): ArchitectureSearchResult {
  const saved = selectedProblem(page, problem),
    { space } = saved;
  if (
    !fields(search, [
      "budget",
      "maxArchitectures",
      "stress",
      "moves",
      "independent",
    ]) ||
    !Number.isSafeInteger(search.maxArchitectures) ||
    search.maxArchitectures < 1
  )
    throw Error(
      "Choose a positive integer architecture count and a budget per architecture.",
    );
  if (
    search.independent !== undefined &&
    typeof search.independent !== "boolean"
  )
    throw Error("Use a boolean independent flag for complete alternatives.");
  if (
    search.stress !== undefined &&
    (typeof search.stress !== "boolean" || (search.stress && !saved.stress))
  )
    throw Error(
      "Use a boolean stress flag and save stress settings before searching.",
    );
  const stress = search.stress ? saved.stress : undefined;
  const maximum = adaptiveCapacity(capacitySpace(saved), stress);
  if (
    !Number.isSafeInteger(search.budget) ||
    search.budget < 1 ||
    search.budget > maximum
  )
    throw Error(
      "Choose a budget of 1–" + maximum + " samples per architecture.",
    );
  const options = architectureOptions(page, problem);
  const moves =
    search.moves === undefined
      ? discover(page, problem, options)
      : checkedMoves(search.moves, options);
  const p = project(page);
  const goals = [space.objective, ...(space.objectives ?? [])].map((goal) => ({
    ...goal,
    name: p.statements.get(goal.id)!.name,
    unit: baseUnit(responseQuantity(p, goal.id)!),
    ...(saved.limits?.[goal.id] !== undefined
      ? { limit: saved.limits[goal.id] }
      : {}),
  }));
  const runs: ArchitectureRun[] = [];
  type Entry = ArchitectureSearchResult["frontier"][number];
  const key = (point: DesignPoint) => JSON.stringify(point.inputs);
  const studies: {
    run: number;
    trial: Page;
    scope: DesignSpace;
    seen: Set<string>;
    local: DesignPoint[];
  }[] = [];
  function frontierOf(entries: Entry[]) {
    const { frontier } = rankDesigns(
      entries.map((e) => e.point),
      entries.map((_, i) => i),
      goals,
    );
    return frontier.map((i) => entries[i]);
  }
  let truncated = false;
  for (const { name, routes } of proposals(
    options,
    moves,
    search.independent,
  )) {
    if (runs.length >= search.maxArchitectures) {
      truncated = true;
      break;
    }
    const run = runs.length;
    const row: ArchitectureRun = {
      name,
      routes,
      disconnected: [],
      variables: [],
      evaluated: 0,
      replayed: 0,
      passed: 0,
      eligible: 0,
      unresolved: 0,
      localCount: 0,
      frontierCount: 0,
      best: null,
    };
    try {
      const trial = routes.length ? trialPage(page, problem, routes) : page;
      if (routes.length)
        row.disconnected = disconnectedDrivers(page, trial, space);
      const scope = systemSpace(trial, saved);
      row.variables = scope.variables.map((v) => v.id);
      const result = evaluateAdaptiveDesign(
        trial,
        scope,
        search.budget,
        stress,
      );
      const eligible = (i: number) =>
        withinGoalLimits(saved, result.points[i].scores);
      const ranked = result.ranked.filter(eligible);
      row.evaluated = result.points.length;
      row.passed = result.ranked.length;
      row.eligible = ranked.length;
      row.unresolved = result.points.filter(
        (point) => point.pass === null,
      ).length;

      // A locally dominated point cannot survive globally. Monotone limits
      // cannot remove its dominator while retaining the dominated point.
      const local = result.frontier
        .filter(eligible)
        .map((i) => result.points[i]);
      studies.push({
        run,
        trial,
        scope,
        seen: new Set(result.points.map(key)),
        local,
      });
    } catch (error) {
      if (!routes.length && !options.system.issues.length) throw error;
      row.error = (error as Error).message;
    }
    runs.push(row);
    progress?.(runs.length);
  }
  // A point may look competitive simply because another optimizer
  // never tried those inputs. Replay provisional winners on every system
  // sharing the same variables. A model-specific setting has no coordinate
  // in a system where that model is absent.
  const groups = new Map<string, typeof studies>();
  for (const study of studies) {
    const signature = JSON.stringify(runs[study.run].variables);
    const group = groups.get(signature) ?? [];
    group.push(study);
    groups.set(signature, group);
  }
  const pool: Entry[] = [];
  for (const group of groups.values()) {
    const preliminary = frontierOf(
      group.flatMap(({ run, local }) => local.map((point) => ({ run, point }))),
    );
    const coordinates = new Map(
      preliminary.map(({ point }) => [key(point), point.inputs]),
    );
    for (const { run, trial, seen, local, scope } of group) {
      const row = runs[run];
      const evaluate = stress
        ? stressPointEvaluator(trial, scope, stress)
        : designPointEvaluator(trial, scope);
      for (const [k, inputs] of coordinates) {
        if (seen.has(k)) continue;
        const point = evaluate(inputs, row.evaluated++);
        row.replayed++;
        if (point.pass === null) row.unresolved++;
        if (!point.pass) continue;
        row.passed++;
        if (!withinGoalLimits(saved, point.scores)) continue;
        row.eligible++;
        local.push(point);
      }
      const winners = frontierOf(local.map((point) => ({ run, point })));
      row.best = winners[0]?.point ?? null;
      row.localCount = winners.length;
      for (const entry of winners) pool.push(entry);
    }
  }
  const frontier = frontierOf(pool);
  for (const { run } of frontier) runs[run].frontierCount++;
  return { goals, runs, frontier, truncated };
}
