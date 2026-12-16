import { drivers, systemGraph } from "./systemGraph.ts";
import { ancestors, project } from "./worksheetProjection.ts";

import type { Page } from "./document.ts";
import {
  type ArchitectureRoute,
  architectureOptions,
  routeKey,
  selectedProblem,
  trialPage,
} from "./designArchitecture.ts";
export type SynthesisPlan = {
  budget: number;
  targets?: string[];
  required?: string[];
  typedOnly?: boolean;
};
export type SynthesisOptions = {
  targets: {
    id: string;
    name: string;
    model: string;
    modelName: string;
    type?: string;
    unit: string;
    source?: string;
  }[];
  components: { id: string; name: string }[];
};
export type SynthesisCandidate = {
  name: string;
  routes: ArchitectureRoute[];
  active: string[];
  swaps: string[];
  paths: { target: string; source: string; via: string[] }[];
  untyped: number;
};
export type SynthesisResult = {
  candidates: SynthesisCandidate[];
  examined: number;
  truncated: boolean;
  rejected: { reason: string; count: number }[];
};
type Options = ReturnType<typeof architectureOptions>;
type Port = Options["ports"][number];
type Target = SynthesisOptions["targets"][number];
type Path = SynthesisCandidate["paths"][number];

function direct(p: ReturnType<typeof project>, id: string) {
  const expr = p.statements.get(id)?.expression;
  return expr?.kind === "name" ? p.bindings[id]?.[expr.name] : undefined;
}

export function synthesisOptions(
  page: Page,
  problem: string,
  options = architectureOptions(page, problem),
): SynthesisOptions {
  const p = project(page);
  const used = drivers(page, selectedProblem(page, problem).space);
  const graph = options.system.models;
  const inputs = new Map(
    graph.flatMap((m) => m.ports.map((port) => [port.id, port] as const)),
  );
  const targets: Target[] = [];
  for (const { id, model, modelName, name, unit, role } of options.ports) {
    if (role !== "input" || !used.has(id)) continue;
    const source = direct(p, id),
      info = inputs.get(id);
    if (!source && !info?.adjustable) continue;
    targets.push({
      id,
      model,
      modelName,
      name,
      unit,
      ...(source ? { source } : {}),
      ...(info?.type ? { type: info.type } : {}),
    });
  }
  const components = graph
    .filter((m) => m.ports.some((p) => p.role === "output"))
    .map(({ id, name }) => ({ id, name }));
  return { targets, components };
}

export function defaultSynthesisPlan(scope: SynthesisOptions) {
  return {
    budget: 256,
    targets: scope.targets.filter((t) => t.source || t.type).map((t) => t.id),
    typedOnly: scope.targets.some((t) => !!t.type),
  };
}

function validate(plan: SynthesisPlan, scope: SynthesisOptions) {
  if (
    !plan ||
    typeof plan !== "object" ||
    Array.isArray(plan) ||
    Object.keys(plan).some(
      (k) => !["targets", "required", "budget", "typedOnly"].includes(k),
    ) ||
    !Number.isSafeInteger(plan.budget) ||
    plan.budget < 1
  )
    throw Error(
      "Supply a positive integer synthesis budget and only supported settings.",
    );
  if (plan.typedOnly !== undefined && typeof plan.typedOnly !== "boolean")
    throw Error("Use a boolean typedOnly flag.");
  for (const [key, choices] of [
    ["targets", scope.targets],
    ["required", scope.components],
  ] as const) {
    const ids = plan[key];
    if (
      ids !== undefined &&
      (!Array.isArray(ids) ||
        (!ids.length && key === "targets") ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !choices.some((c) => c.id === id)))
    )
      throw Error(
        "Choose distinct IDs from synthesis " +
          (key === "targets" ? "targets." : "components."),
      );
  }
}

// An open path starts at a study input and grows upstream. Retain the
// original producer of a connected input. A literal has no producer, so
// any compatible public output can close its path.
type OpenPath = {
  end: Target;
  socket: Port;
  via: string[];
  edges: ArchitectureRoute[];
};
type Bundle = {
  paths: Path[];
  routes: ArchitectureRoute[];
  swaps: { name: string; to: string }[];
  links: ArchitectureRoute[];
};
type Step = { partial: OpenPath } | { complete: Bundle };

function* wiring(
  page: Page,
  options: Options,
  ends: Target[],
  typedOnly: boolean,
): Generator<Step> {
  const p = project(page);
  const models = options.system.models;
  const ports = new Map(options.ports.map((port) => [port.id, port]));
  const typed = new Set(options.system.spec.portTypes.map((t) => t.port));
  const outputs = models.flatMap((m) =>
    m.ports
      .filter((c) => c.role === "output")
      .map((out) => ({
        model: m,
        out: out.id,
        upstream: new Set(ancestors(p, out.id)),
      })),
  );
  // Port choices already enforce dimensions and explicit label compatibility.
  const fits = (input: Port, output: string) =>
    (!typedOnly ||
      direct(p, input.id) === output ||
      (typed.has(input.id) && typed.has(output))) &&
    input.choices.some((c) => c.id === output);
  const pending: OpenPath[] = ends.map((end) => ({
    end,
    socket: ports.get(end.id)!,
    via: [],
    edges: [],
  }));
  for (const state of pending) {
    const { end, socket, via, edges } = state;
    const finish = (source: string) => {
      const routes = [{ target: socket.id, source }, ...edges].filter(
        (r) => direct(p, r.target) !== r.source,
      );
      return {
        complete: {
          routes,
          swaps: [],
          links: [{ target: socket.id, source }, ...edges],
          paths: [{ source, target: end.id, via }],
        },
      };
    };
    if (via.length && end.source && fits(socket, end.source))
      yield finish(end.source);
    for (const { model, out, upstream } of outputs) {
      if (
        model.id === end.model ||
        via.includes(model.id) ||
        out === end.source ||
        !fits(socket, out)
      )
        continue;
      if (!end.source) yield finish(out);
      // Only thread an existing signal through a genuine input-to-output
      // dependency. Unrelated knobs stay at their worksheet settings.
      if (model.active) continue;
      for (const input of model.ports) {
        const next = ports.get(input.id);
        if (input.role !== "input" || !next || !upstream.has(input.id))
          continue;
        const partial = {
          end,
          socket: next,
          via: [model.id, ...via],
          edges: [{ target: socket.id, source: out }, ...edges],
        };
        yield { partial };
        pending.push(partial);
      }
    }
  }
}

// Merge compatible route sets atomically, including incomplete designs
// that can satisfy a dependency only after another component is inserted.
function merge(a: Bundle, b: Bundle): Bundle | undefined {
  if (a.paths.some((pa) => b.paths.some((pb) => pa.target === pb.target)))
    return;
  const byTarget = new Map(a.routes.map((r) => [r.target, r.source]));
  for (const { source, target } of b.routes) {
    if (byTarget.has(target) && byTarget.get(target) !== source) return;
    byTarget.set(target, source);
  }
  if (byTarget.size === a.routes.length) return;
  const links = [...a.links, ...b.links];
  // Existing wires do not appear in the edits. Another path or a swap
  // must not redirect one of those shared inputs to a different source.
  if (
    links.some(
      (r) => byTarget.has(r.target) && byTarget.get(r.target) !== r.source,
    )
  )
    return;
  return {
    paths: [...a.paths, ...b.paths],
    swaps: [...a.swaps, ...b.swaps],
    links,
    routes: [...byTarget].map(([target, source]) => ({ target, source })),
  };
}

function* combinations(
  paths: Bundle[],
  swaps: Bundle[],
  first: number,
): Generator<Bundle> {
  // Generate only combinations whose last path is this one. Swaps belong
  // after the paths, so equivalent permutations don't fill the queue.
  const queue = [{ bundle: paths[first], start: 0 }];
  for (const { bundle, start } of queue) {
    for (let i = start; i < first + swaps.length; i++) {
      const add = i < first ? paths[i] : swaps[i - first];
      const next = merge(bundle, add);
      if (!next) continue;
      yield next;
      queue.push({ bundle: next, start: i + 1 });
    }
  }
}

// Interleave discovery and composition. A large catalog of alternative
// components should not starve the search for a longer conversion chain.
function* steps(
  page: Page,
  options: Options,
  ends: Target[],
  typedOnly: boolean,
): Generator<Step> {
  const active = new Set(
    options.system.models.filter((m) => m.active).map((m) => m.id),
  );
  const swaps = options.swaps
    .filter((s) => active.has(s.from) && !active.has(s.to))
    .map((s) => ({ paths: [], routes: s.routes, links: [], swaps: [s] }));
  const paths: Bundle[] = [];
  const groups: Generator<Bundle>[] = [];
  const wires = wiring(page, options, ends, typedOnly);
  let more = true;
  while (more || groups.length) {
    if (more) {
      const next = wires.next();
      if (next.done) more = false;
      else {
        yield next.value;
        if ("complete" in next.value) {
          paths.push(next.value.complete);
          groups.push(combinations(paths, swaps, paths.length - 1));
        }
      }
    }
    while (groups.length) {
      const group = groups.shift()!;
      const next = group.next();
      if (next.done) continue;
      groups.push(group);
      yield { complete: next.value };
      break;
    }
  }
}

export function synthesizeSystems(
  page: Page,
  problem: string,
  plan: SynthesisPlan,
): SynthesisResult {
  const options = architectureOptions(page, problem);
  const scope = synthesisOptions(page, problem, options);
  validate(plan, scope);
  // Unlabeled literals are often tuning knobs. Only use them as
  // destinations when the engineer explicitly requests them.
  const defaults = defaultSynthesisPlan(scope);
  const targets = new Set(plan.targets ?? defaults.targets);
  const ends = scope.targets.filter((t) => targets.has(t.id));
  const typedOnly = plan.typedOnly ?? defaults.typedOnly;
  const typed = new Set(options.system.spec.portTypes.map((t) => t.port));
  const components = new Map(options.system.models.map((m) => [m.id, m.name]));
  const ports = new Map(options.ports.map((p) => [p.id, p]));
  const candidates: SynthesisCandidate[] = [];
  const rejection = new Map<string, number>();
  const seen = new Set<string>();
  const reject = (reason: string) =>
    rejection.set(reason, (rejection.get(reason) ?? 0) + 1);
  let examined = 0,
    truncated = false;
  const saved = selectedProblem(page, problem);
  for (const step of steps(page, options, ends, typedOnly)) {
    if (examined >= plan.budget) {
      truncated = true;
      break;
    }
    examined++;
    if ("partial" in step) continue;
    const { routes, paths, swaps } = step.complete;
    const key = routeKey(routes);
    if (seen.has(key)) continue;

    const untyped = routes.filter(
      (r) => !typed.has(r.target) || !typed.has(r.source),
    ).length;
    if (typedOnly && untyped) {
      reject("Missing port types.");
      continue;
    }
    try {
      const trial = trialPage(page, problem, routes);
      const active = systemGraph(trial, problem)
        .models.filter((m) => m.active)
        .map((m) => m.id);
      const p = project(trial),
        used = drivers(trial, saved.space);
      if (
        step.complete.links.some(
          ({ source, target }) => direct(p, target) !== source,
        ) ||
        swaps.some((s) => !active.includes(s.to)) ||
        paths.some(
          (path) =>
            !used.has(path.target) ||
            !ancestors(p, path.target).includes(path.source) ||
            path.via.some((id) => !active.includes(id)),
        )
      ) {
        reject("A proposed path no longer drives the study.");
        continue;
      }
      const missing = plan.required?.filter((id) => !active.includes(id));
      if (missing?.length) {
        reject(
          "Missing required components: " +
            missing.map((id) => components.get(id)).join(", "),
        );
        continue;
      }
      seen.add(key);
      const name = [
        ...paths.map((path) =>
          [
            p.statements.get(path.source)?.name,
            ...path.via.map((id) => components.get(id)),
            ports.get(path.target)?.name,
          ].join(" → "),
        ),
        ...swaps.map((s) => s.name),
      ].join(" + ");
      candidates.push({
        name,
        routes,
        paths,
        active,
        swaps: swaps.map((s) => s.name),
        untyped,
      });
    } catch (error) {
      reject((error as Error).message);
    }
  }
  if (!candidates.length && !truncated && !rejection.size)
    reject(
      !ends.length
        ? scope.targets.length
          ? "Select a literal input to use as a destination."
          : "No editable input on a study path."
        : typedOnly
          ? "No complete path with matching port types."
          : "No compatible component path to the selected inputs.",
    );
  return {
    candidates,
    examined,
    truncated,
    rejected: [...rejection].map(([reason, count]) => ({ reason, count })),
  };
}
