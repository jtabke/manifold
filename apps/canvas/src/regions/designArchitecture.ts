import {
  drivers,
  systemGraph,
  systemSpace,
  fixedRoles,
} from "./systemGraph.ts";
/** Architecture trials reuse the worksheet graph and solver. A route replaces
 * a port's definition in one context, preserving every downstream region ID. */
import type { Context, Page } from "./document.ts";
import { problemDesignAssignments } from "./designSpaceEdits.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import type { NestedModel } from "./models.ts";
import { PageEdit } from "./pageEdits.ts";
import {
  ancestors,
  effective,
  project,
  scenarioConnections as architectureRoutes,
} from "./worksheetProjection.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import {
  baseUnit,
  designGridIssue,
  designSpaceOptions,
  validateProblemDefinition,
} from "./designSpaceInputs.ts";
import {
  evaluateDesignSpace,
  evaluateProblemBaseline,
  type DesignPoint,
  type DesignSpace,
} from "./designSpace.ts";

export type ArchitectureRoute = { target: string; source: string };
export function routeKey(routes: ArchitectureRoute[]) {
  return JSON.stringify(
    routes
      .map((r) => [r.target, r.source])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

export type ArchitectureRequest = {
  problem: string;
  name: string;
  routes: ArchitectureRoute[];
  inputs?: Record<string, number>;
  stress?: boolean;
};
export type ArchitectureReading = {
  baseline: ReturnType<typeof evaluateProblemBaseline>;
  grid?: {
    total: number;
    passed: number;
    unresolved: number;
    best: DesignPoint | null;
  };
};
type Choice = { id: string; name: string; modelName?: string; value: string };
type Port = {
  id: string;
  name: string;
  model: string;
  modelName: string;
  role: "input" | "output";
  unit: string;
  current: string;
  choices: Choice[];
};
type Swap = {
  from: string;
  to: string;
  name: string;
  routes: ArchitectureRoute[];
};

export function selectedProblem(page: Page, id: string) {
  const problem = page.problems?.find((item) => item.id === id);
  if (!problem) throw Error("Choose a saved engineering problem.");
  validateProblemDefinition(page, problem.space);
  return problem;
}

function context(page: Page, id: string) {
  const found = page.contexts.find((c) => c.id === id);
  if (!found) throw Error("Choose an existing worksheet scenario.");
  return found;
}

export { architectureRoutes };
/** Snapshot assumptions and scenario-specific aliases. Ordinary relationships
 * remain shared. A design kept from a routed study must retain its topology. */
export function branchContext(page: Page, id: string, label: string): Context {
  const p = project(page);
  const base: Record<string, string> = {},
    overrides: Record<string, string> = {};
  for (const r of effective(page))
    if (
      !r.indexedBinding &&
      p.kinds[r.id] === "quantity" &&
      !p.errors.has(r.id)
    )
      base[r.id] = r.text;
  for (const { target } of architectureRoutes(page, page.active))
    overrides[target] = p.texts[target];
  return { id, label, base, overrides };
}

function candidates(page: Page, problem: ReturnType<typeof selectedProblem>) {
  const p = project(page),
    protectedIds = fixedRoles(problem);
  for (const x of problem.system?.variables ?? []) protectedIds.add(x.input);
  const types = new Map(problem.system?.portTypes.map((t) => [t.port, t.type]));
  const alternatives =
    problem.system?.relations.filter((r) => r.kind === "alternative") ?? [];
  const owners = new Map(
    (page.models ?? []).flatMap((m) => m.members.map((id) => [id, m] as const)),
  );
  const sources = new Map<string, Choice>();
  for (const { id, displayUnit } of page.regions) {
    const s = p.statements.get(id),
      q = responseQuantity(p, id);
    if (
      !s ||
      s.anonymous ||
      s.relation !== "=" ||
      p.sources[s.name]?.length !== 1 ||
      !q
    )
      continue;
    const modelName = owners.get(id)?.name;
    sources.set(id, {
      id,
      name: s.name,
      value: displayWorksheetValue(q, displayUnit),
      ...(modelName ? { modelName } : {}),
    });
  }
  const managed = new Set(page.dataRelations?.map((d) => d.output));
  for (const r of page.regions)
    if (r.indexedBinding || r.source || r.external) managed.add(r.id);
  const ports: Port[] = [];
  for (const model of page.models ?? []) {
    for (const id of new Set([...model.outputs, ...model.inputs])) {
      const item = sources.get(id);
      if (
        !item ||
        !model.members.includes(id) ||
        protectedIds.has(id) ||
        managed.has(id)
      )
        continue;
      const q = responseQuantity(p, id)!;
      const allowed = model.outputs.includes(id)
        ? alternatives.filter((r) => r.model === model.id)
        : [];
      const choices = [...sources.values()].filter(
        (c) =>
          c.id !== id &&
          (!types.has(id) ||
            !types.has(c.id) ||
            types.get(c.id) === types.get(id)) &&
          (!allowed.length ||
            allowed.some(
              (r) =>
                r.other === owners.get(c.id)?.id &&
                owners.get(c.id)?.outputs.includes(c.id),
            )) &&
          sameResponseUnits(q, responseQuantity(p, c.id)),
      );
      ports.push({
        id,
        name: item.name,
        model: model.id,
        modelName: model.name,
        role: model.outputs.includes(id) ? "output" : "input",
        unit: baseUnit(q),
        current: p.texts[id],
        choices,
      });
    }
  }
  return ports;
}

export function architectureOptions(page: Page, problem: string) {
  const ports = candidates(page, selectedProblem(page, problem));
  const swaps = suggestSwaps(page, ports);
  return {
    system: systemGraph(page, problem),
    active: page.active,
    label: context(page, page.active).label,
    ports,
    swaps,
    scenarios: page.contexts.map((c) => ({
      id: c.id,
      name: c.label,
      routes: architectureRoutes(page, c.id),
    })),
  };
}

function read(
  page: Page,
  space: DesignSpace,
  skipGrid: boolean,
): { reading: ArchitectureReading; points?: DesignPoint[] } {
  const baseline = evaluateProblemBaseline(page, space);
  if (skipGrid) return { reading: { baseline } };
  const { points, ranked } = evaluateDesignSpace(page, space);
  return {
    points,
    reading: {
      baseline,
      grid: {
        total: points.length,
        passed: ranked.length,
        unresolved: points.filter((p) => p.pass === null).length,
        best: points[ranked[0]] ?? null,
      },
    },
  };
}

// Pair actual solver coordinates, in grid order. Avoid sending both full
// collections of point, check and case objects to every inspector.
function gridChanges(
  page: Page,
  space: DesignSpace,
  before: DesignPoint[],
  after: DesignPoint[],
) {
  const inputs = designSpaceOptions(page).inputs;
  let stride = 1;
  const axes = space.variables.map(({ id, steps }) => {
    const { name, unit, scale, offset } = inputs.find((i) => i.id === id)!;
    const values = Array.from(
      { length: steps },
      (_, i) => before[i * stride].inputs[id],
    );
    const axis = { id, name, unit, scale, offset, values, stride };
    stride *= steps;
    return axis;
  });
  const counts = { gained: 0, lost: 0, retained: 0, neither: 0, unresolved: 0 };
  const states = before
    .map((a, i) => {
      const b = after[i];
      if (
        a.pass === null ||
        b.pass === null ||
        axes.some(({ id }) => a.inputs[id] !== b.inputs[id])
      ) {
        counts.unresolved++;
        return "?";
      }
      if (a.pass && b.pass) {
        counts.retained++;
        return "=";
      }
      if (a.pass) {
        counts.lost++;
        return "-";
      }
      if (b.pass) {
        counts.gained++;
        return "+";
      }
      counts.neither++;
      return ".";
    })
    .join("");
  return { axes, states, ...counts };
}
export type ArchitectureChanges = ReturnType<typeof gridChanges>;
export function disconnectedDrivers(
  page: Page,
  trial: Page,
  space: DesignSpace,
) {
  const p = project(page);
  const afterDrivers = drivers(trial, space);
  return [...drivers(page, space)].flatMap((id) =>
    p.kinds[id] === "quantity" && !afterDrivers.has(id)
      ? [{ id, name: p.statements.get(id)!.name }]
      : [],
  );
}
export function withinGoalLimits(
  problem: EngineeringProblem,
  scores: (number | null)[],
) {
  return [problem.space.objective, ...(problem.space.objectives ?? [])].every(
    (goal, i) => {
      const limit = problem.limits?.[goal.id],
        score = scores[i];
      return (
        score !== null &&
        (limit === undefined ||
          (goal.mode === "max" ? score >= limit : score <= limit))
      );
    },
  );
}
function comparison(page: Page, trial: Page, space: DesignSpace) {
  const p = project(page),
    gridIssue = designGridIssue(space);
  const goals = [space.objective, ...(space.objectives ?? [])].map((goal) => ({
    ...goal,
    name: p.statements.get(goal.id)!.name,
    unit: baseUnit(responseQuantity(p, goal.id)!),
  }));
  const disconnected = disconnectedDrivers(page, trial, space);
  const before = read(page, space, !!gridIssue),
    after = read(trial, space, !!gridIssue);
  const summary = {
    goals,
    before: before.reading,
    after: after.reading,
    ...(before.points && after.points
      ? { changes: gridChanges(page, space, before.points, after.points) }
      : {}),
    disconnected,
    ...(gridIssue ? { gridIssue } : {}),
  };
  // The dialog can inspect any paired point without replaying the grid.
  // Only a requested pair crosses the agent boundary.
  function point(index: number) {
    if (
      !Number.isSafeInteger(index) ||
      index < 0 ||
      !before.points?.[index] ||
      !after.points?.[index]
    )
      throw Error("Choose a point in this architecture comparison grid.");
    return { index, before: before.points[index], after: after.points[index] };
  }
  return { summary, point };
}
export function compareSavedArchitecture(
  page: Page,
  problem: string,
  scenario: string,
) {
  const { space } = selectedProblem(page, problem);
  const trial = { ...page, active: context(page, scenario).id };
  systemSpace(trial, selectedProblem(page, problem), false);
  return comparison(page, trial, space);
}
export function compareArchitecture(
  page: Page,
  problem: string,
  routes: ArchitectureRoute[],
) {
  const { space } = selectedProblem(page, problem);
  return comparison(page, trialPage(page, problem, routes), space);
}
export function planArchitecture(page: Page, request: ArchitectureRequest) {
  const name = request.name?.trim();
  if (!name || request.name.length > 80 || /[\r\n]/.test(request.name))
    throw Error("Choose an architecture name of 1–80 characters on one line.");
  if (
    page.contexts.some(
      (c) => c.label.trim().toLowerCase() === name.toLowerCase(),
    )
  )
    throw Error("Choose a different scenario name.");
  const { problem, routes, inputs, stress } = request;
  if (
    stress !== undefined &&
    (typeof stress !== "boolean" || inputs === undefined)
  )
    throw Error("Supply optimized design inputs with a boolean stress flag.");
  const id = "alternative-" + crypto.randomUUID();
  const trial = trialPage(
    page,
    problem,
    routes,
    id,
    name,
    inputs !== undefined,
  );
  if (inputs === undefined) return trial;
  const { assignments, point } = problemDesignAssignments(
    trial,
    problem,
    inputs,
    name,
    stress,
    systemSpace(trial, selectedProblem(trial, problem)),
  );
  if (!withinGoalLimits(selectedProblem(trial, problem), point.scores))
    throw Error("Choose a design meeting the saved goal limits.");
  const edit = new PageEdit(trial);
  const candidate = edit.context(id)!;
  for (const { region, text } of assignments)
    candidate.overrides[region] = text;
  const before = project(trial),
    after = project(edit.page);
  for (const [key, error] of after.errors)
    if (!before.errors.has(key))
      throw Error("Resolve the downstream calculation before saving: " + error);
  return edit.page;
}

export function trialPage(
  page: Page,
  problem: string,
  routes: ArchitectureRoute[],
  id = "preview-" + crypto.randomUUID(),
  label = "Preview",
  allowActive = false,
) {
  const selected = selectedProblem(page, problem);
  if (!Array.isArray(routes) || (!allowActive && !routes.length))
    throw Error("Connect at least one worksheet model port.");
  const ports = new Map(
    candidates(page, selected).map((port) => [port.id, port]),
  );
  const edit = new PageEdit(page),
    next = edit.page,
    before = project(page);
  const trial = branchContext(page, id, label);
  next.contexts = [...page.contexts, trial];
  next.active = id;
  const targets = new Set<string>();
  let changed = false;
  for (const route of routes) {
    if (
      !route ||
      typeof route !== "object" ||
      Array.isArray(route) ||
      Object.keys(route).some((key) => key !== "target" && key !== "source") ||
      typeof route.target !== "string" ||
      typeof route.source !== "string"
    )
      throw Error("Supply target and source worksheet IDs for every route.");
    const { target, source } = route;
    if (targets.has(target))
      throw Error("Choose a single source for each target port.");
    targets.add(target);
    const port = ports.get(target);
    if (!port)
      throw Error(
        "Choose an editable model port. Keep variables and case, fixed and uncertainty inputs available to the study.",
      );
    const choice = port.choices.find((c) => c.id === source);
    if (!choice)
      throw Error(
        "Choose a different resolved source with compatible units for " +
          port.name +
          ".",
      );
    const prior = page.links?.[target]?.[choice.name];
    if (prior && prior !== source)
      throw Error(
        "This source name is already linked to a different worksheet object.",
      );
    const s = before.statements.get(target)!;
    if (
      s.expression.kind !== "name" ||
      before.bindings[target]?.[s.expression.name] !== source
    )
      changed = true;
    delete trial.base[target];
    trial.overrides[target] = port.name + " = " + choice.name;
    edit.links(target)[choice.name] = source;
  }
  if (!changed && routes.length)
    throw Error("These connections already match the active worksheet.");
  // Validate the entire proposal together. A pair of edits can form a cycle
  // or intentionally break an existing path before redirecting it.
  const after = project(next);
  for (const { target, source } of routes) {
    if (ancestors(after, target).includes(target))
      throw Error(
        "These connections create a cycle. Choose a source independent of its target.",
      );
    const s = after.statements.get(target);
    if (
      !s ||
      s.expression.kind !== "name" ||
      after.bindings[target]?.[s.expression.name] !== source ||
      !sameResponseUnits(
        responseQuantity(before, target),
        responseQuantity(after, target),
      )
    )
      throw Error(
        after.errors.get(target) ?? "This source cannot be used by that port.",
      );
  }
  for (const [key, error] of after.errors)
    if (!before.errors.has(key))
      throw Error(
        "Resolve the downstream calculation before connecting: " + error,
      );
  validateProblemDefinition(next, selected.space);
  systemSpace(next, selected, false);
  return next;
}

function rowKeys(model: NestedModel) {
  return new Map(
    Object.entries(model.componentOrigin?.rows ?? {}).map(([key, id]) => [
      id,
      key,
    ]),
  );
}

/** Match public port identities first. A single unambiguous result of the
 * same dimension is a suggestion only. Every proposed edge remains editable. */
function suggestSwaps(page: Page, ports: Port[]): Swap[] {
  const byId = new Map(ports.map((port) => [port.id, port]));
  const p = project(page);
  const swaps: Swap[] = [];
  const models = (page.models ?? [])
    .filter((m) => m.outputs.length)
    .map((m) => ({ ...m, keys: rowKeys(m) }));
  function connected(target: string, source: string) {
    const expression = p.statements.get(target)?.expression;
    return (
      expression?.kind === "name" &&
      p.bindings[target]?.[expression.name] === source
    );
  }
  for (const from of models)
    for (const to of models) {
      if (from === to) continue;
      const routes: ArchitectureRoute[] = [];
      const matched = new Set<string>();
      for (const target of from.outputs) {
        const port = byId.get(target);
        if (!port || port.model !== from.id) break;
        const options = to.outputs.filter(
          (id) => !matched.has(id) && port.choices.some((c) => c.id === id),
        );
        const key = from.keys.get(target);
        const source =
          (key && options.find((id) => to.keys.get(id) === key)) ??
          (options.length === 1 ? options[0] : undefined);
        if (!source) break;
        matched.add(source);
        if (!connected(target, source)) routes.push({ target, source });
      }
      if (matched.size !== from.outputs.length || !routes.length) continue;
      // Feed the replacement from the original interface so variables and
      // adverse cases drive both alternatives through the same assumptions.
      for (const target of to.inputs) {
        const key = to.keys.get(target);
        const port = byId.get(target);
        if (
          !key ||
          !port ||
          port.model !== to.id ||
          to.outputs.includes(target)
        )
          continue;
        const source = from.inputs.find(
          (id) =>
            from.keys.get(id) === key && port.choices.some((c) => c.id === id),
        );
        if (source && !connected(target, source))
          routes.push({ target, source });
      }
      // A downstream model can have exactly the right ports yet feed
      // back into its own inputs after substitution.
      const proposed = { ...p.bindings };
      for (const { target, source } of routes) proposed[target] = { source };
      if (
        routes.some(({ target }) =>
          ancestors({ ...p, bindings: proposed }, target).includes(target),
        )
      )
        continue;
      swaps.push({
        from: from.id,
        to: to.id,
        name: from.name + " → " + to.name,
        routes,
      });
    }
  return swaps;
}
