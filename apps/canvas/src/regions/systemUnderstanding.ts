/** A projection of a saved problem, independent of grouping or canvas geometry. */
import type { Expression } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { evaluateProblemPoint } from "./designSpace.ts";
import { designSpaceOptions } from "./designSpaceInputs.ts";
import { studyPaths } from "./systemGraph.ts";
import { project, type Projection } from "./worksheetProjection.ts";
import { responseQuantity } from "./responsePlot.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";

export type SystemNode = {
  id: string;
  name: string;
  text: string;
  unit: string;
  reading: string;
  preview?: string;
  roles: string[];
  inputs: string[];
  consumers: string[];
  impact: string[];
  group?: string;
  model?: { id: string; name: string };
  axis?: {
    value: number;
    unit: string;
    scale: number;
    offset: number;
    range?: { low: number; high: number };
  };
};

type Branch = {
  id: string;
  name: string;
  output: string;
  members: string[];
  inputs: string[];
};

type Selector = {
  id: string;
  kind: "min" | "max";
  cases: string[][];
};

// Keep single-use calculations together. Split where a result is reused,
// at authored interfaces, and at parallel branches feeding a study goal.
// Literal inputs remain shared rather than being assigned to a single owner.
function branches(nodes: SystemNode[], ports: Set<string>, roots: string[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const calculated = (id: string) =>
    byId.get(id)?.roles.includes("calculation");
  const outputs = new Set<string>();
  for (const node of nodes) {
    if (
      calculated(node.id) &&
      (node.roles.includes("objective") ||
        ports.has(node.id) ||
        node.consumers.length !== 1 ||
        node.consumers.some(
          (id) => byId.get(id)?.model?.id !== node.model?.id || !calculated(id),
        ))
    )
      outputs.add(node.id);
    if (node.roles.includes("objective")) {
      const terms = node.inputs.filter(calculated);
      if (terms.length > 1) for (const term of terms) outputs.add(term);
    }
  }
  // Start with the quantities the engineer asked about, then follow
  // their incoming branches in expression order.
  const order = new Set(roots);
  for (const id of order)
    for (const input of byId.get(id)?.inputs ?? []) order.add(input);
  const groups: Branch[] = [];
  for (const output of order) {
    if (!outputs.has(output)) continue;
    const root = byId.get(output)!;
    const members = new Set([output]),
      inputs = new Set<string>();
    for (const id of members) {
      const node = byId.get(id)!;
      node.group = output;
      for (const input of node.inputs) {
        if (!calculated(input) || outputs.has(input)) inputs.add(input);
        else members.add(input);
      }
    }
    groups.push({
      id: output,
      name: root.name,
      output,
      members: [...members],
      inputs: [...inputs],
    });
  }
  return groups;
}

function topology(page: Page, problem: EngineeringProblem) {
  const { space } = problem;
  const p = project(page);
  const options = designSpaceOptions(page);
  const ranges = new Map(
    space.variables.map(({ id, low, high }) => [id, { low, high }]),
  );
  const axes = new Map(options.inputs.map((a) => [a.id, a]));
  const outputs = new Map(options.outputs.map((o) => [o.id, o]));
  const goals = [
    space.objective.id,
    ...(space.objectives ?? []).map((g) => g.id),
  ];
  const impact = new Map<string, string[]>();
  for (const { id, upstream } of studyPaths(page, space)) {
    for (const source of new Set([id, ...upstream])) {
      if (!impact.has(source)) impact.set(source, []);
      impact.get(source)!.push(id);
    }
  }
  const roles = new Map<string, string[]>();
  function tag(id: string, role: string) {
    if (!roles.has(id)) roles.set(id, []);
    const list = roles.get(id)!;
    if (!list.includes(role)) list.push(role);
  }
  for (const id of goals) tag(id, "objective");
  for (const id of space.requirements) tag(id, "requirement");
  for (const v of space.variables) tag(v.id, "variable");
  for (const id of space.constants ?? []) tag(id, "constant");
  for (const c of space.cases)
    for (const id of Object.keys(c.inputs)) tag(id, "case");
  for (const v of space.uncertainty?.ranges ?? []) tag(v.id, "uncertainty");
  for (const v of problem.stress?.ranges ?? []) tag(v.input, "stress");
  const ports = new Set(
    page.models?.flatMap((m) => [...m.inputs, ...m.outputs]),
  );
  const nodes: SystemNode[] = [];
  const known = new Set(page.regions.map((r) => r.id));
  for (const { id, displayUnit } of page.regions) {
    if (!impact.has(id)) continue;
    const text = p.texts[id];
    const output = outputs.get(id);
    const check = p.solved.constraints.get(id);
    const axis = axes.get(id);
    const inputs = [...new Set(Object.values(p.bindings[id] ?? {}))].filter(
      (source) => known.has(source),
    );
    const requirement = roles.get(id)?.includes("requirement");
    if (!requirement) {
      if (axis) {
        if (
          !roles
            .get(id)
            ?.some((role) => role === "variable" || role === "constant")
        )
          tag(id, "assumption");
      } else
        tag(
          id,
          inputs.length || p.kinds[id] === "equation" ? "calculation" : "data",
        );
    }
    const editable = axis && !roles.get(id)!.includes("constant");
    const model = output?.model;
    nodes.push({
      id,
      name: output?.name ?? text,
      text,
      inputs,
      consumers: [],
      roles: roles.get(id)!,
      impact: impact.get(id)!,
      unit: output?.unit ?? "",
      reading: requirement
        ? check
          ? check.pass
            ? "Pass"
            : "Fail"
          : "Unavailable"
        : displayWorksheetValue(responseQuantity(p, id), displayUnit),
      ...(model ? { model: { id: model.id, name: model.name } } : {}),
      ...(editable
        ? {
            axis: {
              value: axis.value,
              unit: axis.unit,
              scale: axis.scale,
              offset: axis.offset,
              ...(ranges.has(id) ? { range: ranges.get(id) } : {}),
            },
          }
        : {}),
    });
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes)
    for (const source of n.inputs) byId.get(source)?.consumers.push(n.id);
  return {
    nodes,
    groups: branches(nodes, ports, [...goals, ...space.requirements]),
    goals,
    requirements: [...space.requirements],
  };
}

// A limiting term is meaningful only for a complete min/max over named
// quantities. Never guess from rounded readings or mixed arithmetic.
function selector(p: Projection, id: string) {
  const statement = p.statements.get(id);
  if (statement?.relation !== "=") return;
  const expr = statement.expression;
  if (expr.kind !== "call" || (expr.name !== "min" && expr.name !== "max"))
    return;
  const kind = expr.name;
  const terms = new Set<string>();
  function collect(e: Expression): boolean {
    if (e.kind === "name") {
      const term = p.bindings[id]?.[e.name];
      if (!term) return false;
      terms.add(term);
      return true;
    }
    return e.kind === "call" && e.name === kind && e.args.every(collect);
  }
  if (collect(expr)) return { id, kind, terms: [...terms] } as const;
}

function probeInput(nodes: SystemNode[], request: unknown) {
  if (request === true) return;
  if (
    !request ||
    typeof request !== "object" ||
    Array.isArray(request) ||
    Object.keys(request).some((k) => k !== "input" && k !== "value") ||
    !("input" in request) ||
    !("value" in request) ||
    typeof request.input !== "string" ||
    typeof request.value !== "number" ||
    !Number.isFinite(request.value)
  )
    throw Error(
      "Choose true or supply one input ID and a finite value in base units.",
    );
  const { input, value } = request;
  const axis = nodes.find((n) => n.id === input)?.axis;
  if (!axis || !Number.isFinite((value - axis.offset) / axis.scale))
    throw Error(
      "Choose an editable driver of this study and a value in its unit range.",
    );
  return { input, value };
}

type Point = ReturnType<typeof evaluateProblemPoint>;
export type SystemUnderstanding = ReturnType<typeof topology> & {
  baseline: Point;
  selectors: Selector[];
  probe?: {
    input: string;
    value: number;
    after: Point;
    selectors: Selector[];
    overriddenCases: string[];
  };
};

export function understandSystem(
  page: Page,
  problem: string,
  request: unknown,
): SystemUnderstanding {
  const saved = page.problems?.find((p) => p.id === problem);
  if (!saved) throw Error("Choose a saved engineering problem.");
  const { space } = saved;
  const map = topology(page, saved);
  const probe = probeInput(map.nodes, request);
  const p = project(page);
  const operators = map.nodes.flatMap(({ id }) => {
    const op = selector(p, id);
    return op ? [op] : [];
  });
  const displayUnits = new Map(page.regions.map((r) => [r.id, r.displayUnit]));
  function evaluate(overrides: Record<string, number>, preview = false) {
    const selectors: Selector[] = operators.map(({ id, kind }) => ({
      id,
      kind,
      cases: [],
    }));
    const result = evaluateProblemPoint(
      page,
      space,
      overrides,
      (read, name) => {
        if (preview && name === "Nominal") {
          for (const node of map.nodes) {
            if (node.roles.includes("requirement")) continue;
            const reading = displayWorksheetValue(
              read(node.id),
              displayUnits.get(node.id),
            );
            if (reading !== node.reading) node.preview = reading;
          }
        }
        for (const [i, op] of operators.entries()) {
          const value = read(op.id)?.value;
          selectors[i].cases.push(
            Number.isFinite(value)
              ? op.terms.filter((term) => read(term)?.value === value)
              : [],
          );
        }
      },
    );
    return { result, selectors };
  }
  const { result: baseline, selectors } = evaluate({});
  if (!probe) return { ...map, baseline, selectors };
  const after = evaluate({ [probe.input]: probe.value }, true);
  const checks = new Map(
    after.result.cases[0].checks.map((c) => [c.id, c.pass]),
  );
  for (const node of map.nodes) {
    if (!checks.has(node.id)) continue;
    const pass = checks.get(node.id);
    const reading = pass === null ? "Unavailable" : pass ? "Pass" : "Fail";
    if (reading !== node.reading) node.preview = reading;
  }
  return {
    ...map,
    baseline,
    selectors,
    probe: {
      ...probe,
      after: after.result,
      selectors: after.selectors,
      overriddenCases: saved.space.cases
        .filter((c) => Object.hasOwn(c.inputs, probe.input))
        .map((c) => c.name),
    },
  };
}
