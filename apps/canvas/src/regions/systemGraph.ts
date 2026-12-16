import type { EngineeringProblem } from "./engineeringProblems.ts";
import {
  project,
  ancestors,
  scenarioConnections,
} from "./worksheetProjection.ts";
import {
  baseUnit,
  designSpaceOptions,
  validateProblemDefinition,
  type DesignSpace,
} from "./designSpaceInputs.ts";
import { responseQuantity } from "./responsePlot.ts";

import type { Page } from "./document.ts";
export type SystemSpec = {
  portTypes: { port: string; type: string }[];
  relations: {
    model: string;
    kind: "requires" | "excludes" | "alternative";
    other: string;
  }[];
  variables: { model: string; input: string; low: number; high: number }[];
};
export type SystemGraph = {
  spec: SystemSpec;
  models: {
    id: string;
    name: string;
    active: boolean;
    ports: {
      id: string;
      name: string;
      role: "input" | "output";
      unit: string;
      type?: string;
      adjustable: boolean;
    }[];
  }[];
  edges: {
    from: string;
    to: string;
    source: string;
    target: string;
    active: boolean;
  }[];
  issues: string[];
};
export type SavedSystem = SystemSpec & { dimensions: Record<string, string> };

function record(o: unknown, fields?: string[]) {
  return (
    !!o &&
    typeof o === "object" &&
    !Array.isArray(o) &&
    (!fields || Object.keys(o).every((k) => fields.includes(k)))
  );
}
function id(value: unknown) {
  return typeof value === "string" && !!value.trim();
}

export function fixedRoles(problem: EngineeringProblem) {
  const { space, stress } = problem;
  return new Set([
    ...space.variables.map((v) => v.id),
    ...space.cases.flatMap((c) => Object.keys(c.inputs)),
    ...(space.constants ?? []),
    ...(space.uncertainty?.ranges.map((r) => r.id) ?? []),
    ...(stress?.ranges.map((r) => r.input) ?? []),
  ]);
}

export function studyPaths(page: Page, space: DesignSpace) {
  const p = project(page);
  const ids = [
    space.objective.id,
    ...(space.objectives?.map((g) => g.id) ?? []),
    ...space.requirements,
  ];
  return ids.map((id) => ({ id, upstream: ancestors(p, id) }));
}

export function drivers(page: Page, space: DesignSpace) {
  return new Set(
    studyPaths(page, space).flatMap(({ id, upstream }) => [id, ...upstream]),
  );
}

function validateSpec(
  page: Page,
  problem: EngineeringProblem,
  spec: SystemSpec,
  stored: boolean,
) {
  if (
    !record(
      spec,
      stored
        ? ["portTypes", "relations", "variables", "dimensions"]
        : ["portTypes", "relations", "variables"],
    ) ||
    !Array.isArray(spec.portTypes) ||
    !Array.isArray(spec.relations) ||
    !Array.isArray(spec.variables)
  )
    throw Error(
      "Supply port types, relationships and variable ranges for this system.",
    );
  const regions = new Set(page.regions.map((r) => r.id)),
    models = new Set(page.models?.map((m) => m.id));
  const typed = new Set<string>(),
    pairs = new Set<string>(),
    variable = fixedRoles(problem);
  for (const row of spec.portTypes) {
    if (
      !record(row, ["port", "type"]) ||
      !regions.has(row.port) ||
      typed.has(row.port) ||
      !id(row.type) ||
      /[\u0000-\u001f\u007f]/.test(row.type)
    )
      throw Error("Give each exposed worksheet port one nonempty type.");
    typed.add(row.port);
  }
  for (const row of spec.relations) {
    if (
      !record(row, ["model", "kind", "other"]) ||
      !models.has(row.model) ||
      !models.has(row.other) ||
      row.model === row.other ||
      !["requires", "excludes", "alternative"].includes(row.kind)
    )
      throw Error(
        "Choose two different worksheet models and a valid relationship.",
      );
    const pair = [row.model, row.other];
    if (row.kind === "excludes") pair.sort();
    const key = JSON.stringify([row.kind, ...pair]);
    if (pairs.has(key)) throw Error("Remove duplicate model relationships.");
    pairs.add(key);
  }
  for (const row of spec.variables) {
    if (
      !record(row, ["model", "input", "low", "high"]) ||
      !models.has(row.model) ||
      !regions.has(row.input) ||
      variable.has(row.input) ||
      !Number.isFinite(row.low) ||
      !Number.isFinite(row.high) ||
      !(row.low < row.high) ||
      !Number.isFinite(row.high - row.low)
    )
      throw Error(
        "Choose distinct model inputs with increasing finite bounds, separate from existing study inputs.",
      );
    variable.add(row.input);
  }
}

export function validateSavedSystem(
  page: Page,
  problem: EngineeringProblem,
  system: SavedSystem,
) {
  validateSpec(page, problem, system, true);
  const d = system.dimensions;
  if (
    !record(d) ||
    Object.keys(d).length !== system.variables.length ||
    system.variables.some((v) => !Object.hasOwn(d, v.input) || !id(d[v.input]))
  )
    throw Error("Keep the recorded dimensions of every system variable.");
}

function clean(system?: SavedSystem): SystemSpec {
  return {
    portTypes: system?.portTypes ?? [],
    relations: system?.relations ?? [],
    variables: system?.variables ?? [],
  };
}

export function saveSystem(
  page: Page,
  problem: EngineeringProblem,
  draft: SystemSpec,
): SavedSystem | undefined {
  validateSpec(page, problem, draft, false);
  if (
    !draft.portTypes.length &&
    !draft.relations.length &&
    !draft.variables.length
  )
    return;
  const spec = structuredClone(draft);
  const { models } = systemGraph(page, problem.id, spec);
  const ports = new Map(
    models.flatMap((m) =>
      m.ports.map((port) => [port.id, { model: m.id, port }] as const),
    ),
  );
  for (const row of spec.portTypes) {
    if (!ports.has(row.port))
      throw Error("Choose a port exposed by its worksheet model.");
    row.type = row.type.trim();
  }
  const inputs = designSpaceOptions(page).inputs;
  const dimensions = Object.fromEntries(
    spec.variables.map(({ model, input, low, high }) => {
      const found = ports.get(input);
      if (!found?.port.adjustable || found.model !== model)
        throw Error(
          "Choose an editable input of this model for the variable range.",
        );
      const axis = inputs.find((i) => i.id === input)!;
      if (
        ![low, high].every((x) =>
          Number.isFinite((x - axis.offset) / axis.scale),
        )
      )
        throw Error("Review the bounds in this input's units.");
      return [input, axis.dimension];
    }),
  );
  return { ...spec, dimensions };
}

export function systemGraph(
  page: Page,
  problem: string,
  draft?: SystemSpec,
): SystemGraph {
  const saved = page.problems?.find((p) => p.id === problem);
  if (!saved) throw Error("Choose a saved engineering problem.");
  const spec = draft ?? clean(saved.system);
  if (draft) validateSpec(page, saved, draft, false);
  const p = project(page),
    used = drivers(page, saved.space);
  const types = new Map(spec.portTypes.map((t) => [t.port, t.type.trim()]));
  const inputs = new Map(designSpaceOptions(page).inputs.map((i) => [i.id, i]));
  const fixed = fixedRoles(saved);
  const owners = new Map(
    (page.models ?? []).flatMap((m) => m.members.map((r) => [r, m] as const)),
  );
  const routed = new Set(scenarioConnections(page).map((r) => r.target));
  // A replaced output still has the old name for downstream consumers.
  // Passing through its replacement's result does not run the old component.
  const models: SystemGraph["models"] = (page.models ?? []).map((m) => {
    const active = m.members.some(
      (key) => used.has(key) && !routed.has(key) && !m.inputs.includes(key),
    );
    const ports = [...new Set([...m.inputs, ...m.outputs])]
      .filter((key) => owners.get(key) === m)
      .map((key) => {
        const output = m.outputs.includes(key),
          q = responseQuantity(p, key);
        return {
          id: key,
          name: p.statements.get(key)?.name ?? key,
          role: output ? ("output" as const) : ("input" as const),
          unit: q ? baseUnit(q) : "",
          ...(types.has(key) ? { type: types.get(key) } : {}),
          adjustable: !output && inputs.has(key) && !fixed.has(key),
        };
      });
    return { id: m.id, name: m.name, active, ports };
  });
  const byId = new Map(models.map((m) => [m.id, m]));
  const edges: SystemGraph["edges"] = [];
  const issues = new Set<string>();
  for (const [target, refs] of Object.entries(p.bindings)) {
    const to = owners.get(target);
    for (const source of Object.values(refs)) {
      const from = owners.get(source);
      if (from && to && from !== to)
        edges.push({
          from: from.id,
          to: to.id,
          source,
          target,
          active: used.has(target),
        });
      if (!used.has(target) && !routed.has(target)) continue;
      const expr = p.statements.get(target)?.expression;
      if (expr?.kind !== "name") continue;
      const a = types.get(source),
        b = types.get(target);
      if (a && b && a !== b)
        issues.add(
          `${p.statements.get(target)?.name} expects ${b}, but ${p.statements.get(source)?.name} supplies ${a}.`,
        );
      if (routed.has(target) && to?.outputs.includes(target)) {
        const allowed = spec.relations.filter(
          (r) => r.kind === "alternative" && r.model === to.id,
        );
        if (
          allowed.length &&
          (!from?.outputs.includes(source) ||
            !allowed.some((r) => r.other === from.id))
        )
          issues.add(`Choose an allowed alternative for ${to.name}.`);
      }
    }
  }
  for (const r of spec.relations) {
    const a = byId.get(r.model)!,
      b = byId.get(r.other)!;
    if (!a.active) continue;
    if (r.kind === "requires" && !b.active)
      issues.add(
        `${a.name} requires ${b.name} on a path to a goal or requirement.`,
      );
    if (r.kind === "excludes" && b.active)
      issues.add(`${a.name} and ${b.name} cannot be active together.`);
  }
  const publicIds = new Set(
    models.flatMap((m) => m.ports.map((port) => port.id)),
  );
  for (const port of types.keys())
    if (!publicIds.has(port))
      issues.add("Review the type on a port that is no longer exposed.");
  for (const { model, input } of spec.variables) {
    const port = byId.get(model)?.ports.find((item) => item.id === input);
    if (!port?.adjustable)
      issues.add(
        "Review the variable range on an input that is no longer adjustable.",
      );
    else if (
      !draft &&
      saved.system?.dimensions[input] !== inputs.get(input)?.dimension
    )
      issues.add(
        "The dimensions of " + port.name + " changed. Review its system range.",
      );
  }
  return { spec, models, edges, issues: [...issues] };
}

export function systemSpace(
  page: Page,
  problem: EngineeringProblem,
  expand = true,
): DesignSpace {
  const { space, system } = problem;
  if (!system) return space;
  const graph = systemGraph(page, problem.id);
  if (graph.issues.length) throw Error(graph.issues.join(" "));
  if (!expand || !system.variables.length) return space;
  const used = drivers(page, space);
  const active = new Set(graph.models.filter((m) => m.active).map((m) => m.id));
  const extra = system.variables.filter(
    (v) => active.has(v.model) && used.has(v.input),
  );
  const next = {
    ...space,
    variables: [
      ...space.variables,
      ...extra.map(({ input, low, high }) => ({
        id: input,
        low,
        high,
        steps: 2,
      })),
    ],
    dimensions: {
      ...space.dimensions,
      ...Object.fromEntries(
        extra.map((v) => [v.input, system.dimensions[v.input]]),
      ),
    },
  };
  validateProblemDefinition(page, next);
  return next;
}
