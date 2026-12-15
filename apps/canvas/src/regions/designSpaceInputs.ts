import { quantityLiteral, unitLabel, type Quantity } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import { responseQuantity } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";

// One live preview has the same observation budget as a two-axis map.
// Bound retained explanations too, since each check produces a row per case.
export const MAX_DESIGN_EVALUATIONS = 10_000;
export const MAX_DESIGN_CHECKS = 100_000;

type Goal = { id: string; mode: "min" | "max" | "target"; target?: number };
type Range = { id: string; low: number; high: number };
export type DesignSpace = {
  variables: (Range & { steps: number; samples?: number[] })[];
  requirements: string[];
  objective: Goal;
  objectives?: Goal[];
  uncertainty?: { ranges: Range[]; samples: number; seed: number };
  cases: { name: string; inputs: Record<string, number> }[];
  constants?: string[];
  focus?: {
    view: "map" | "tradeoffs" | "linked" | "overview";
    caseIndex?: number;
    check?: string;
  };
  selected?: number;
  reference?: number;
  selection?: number[];
  dimensions?: Record<string, string>;
};

type Output = {
  model?: { id: string; name: string; role: "input" | "output" | "internal" };
  id: string;
  name: string;
  value: number;
  unit: string;
  dimension: string;
};
type Input = Output & { scale: number; offset: number };
export const baseUnit = (q: Quantity) => (q.absolute ? "K" : unitLabel(q));

function dimension(q: Quantity) {
  const powers = [...q.dimension];
  while (powers.at(-1) === 0) powers.pop();
  // 20 °C and a 20 K interval have identical powers, but different semantics.
  return JSON.stringify([!!q.absolute, ...powers]);
}

export function designSpaceOptions(page: Page) {
  const p = project(page);
  const inputs: Input[] = [],
    outputs: Output[] = [];
  const requirements: { id: string; text: string }[] = [];
  const owners = new Map<string, NonNullable<Output["model"]>>();
  for (const model of page.models ?? [])
    for (const id of model.members) {
      owners.set(id, {
        id: model.id,
        name: model.name,
        role: model.outputs.includes(id)
          ? "output"
          : model.inputs.includes(id)
            ? "input"
            : "internal",
      });
    }
  const derived = new Set(page.dataRelations?.map((r) => r.output));
  for (const { id, source, indexedBinding, external } of page.regions) {
    if (p.kinds[id] === "constraint") {
      // Keep unresolved requirements visible for explicit review.
      requirements.push({ id, text: p.texts[id] });
      continue;
    }
    const s = p.statements.get(id);
    const q = responseQuantity(p, id);
    if (!s || !q || s.relation !== "=" || p.sources[s.name]?.length !== 1)
      continue;
    const model = owners.get(id);
    const output = {
      id,
      ...(model ? { model } : {}),
      name: s.anonymous ? p.texts[id] : s.name,
      value: q.value,
      unit: baseUnit(q),
      dimension: dimension(q),
    };
    outputs.push(output);
    if (
      source ||
      indexedBinding ||
      external ||
      derived.has(id) ||
      p.kinds[id] !== "quantity" ||
      !quantityLiteral(s.expression)
    )
      continue;
    const unit = worksheetInputUnit(s, q);
    inputs.push({
      ...output,
      unit: unit.label,
      scale: unit.scale,
      offset: unit.toBase(0),
    });
  }
  return { inputs, outputs, requirements };
}

function references(space: DesignSpace) {
  return new Set([
    space.objective.id,
    ...(space.objectives ?? []).map((o) => o.id),
    ...(space.uncertainty?.ranges ?? []).map((r) => r.id),
    ...space.variables.map((v) => v.id),
    ...space.cases.flatMap((c) => Object.keys(c.inputs)),
  ]);
}

/** Dimensions protect saved physical bounds and targets across source edits.
 * Authored unit changes (e.g. cm to mm) are compatible. */
export function designSpaceDimensions(page: Page, space: DesignSpace) {
  const ids = references(space);
  const dimensions = designSpaceOptions(page)
    .outputs.filter(({ id }) => ids.has(id))
    .map(({ id, dimension }) => [id, dimension]);
  if (ids.size !== dimensions.length)
    throw Error("Resolve all design variables, assumptions and the objective.");
  return Object.fromEntries(dimensions) as Record<string, string>;
}

function record(value: unknown) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function fields(value: unknown, keys: string[]) {
  return (
    record(value) && Object.keys(value as object).every((k) => keys.includes(k))
  );
}

export function coordinate(v: DesignSpace["variables"][number], i: number) {
  if (v.samples) return v.samples[i];
  const n = v.steps - 1;
  if (i === 0) return v.low;
  if (i === n) return v.high;
  const sum = (n - i) * v.low + i * v.high;
  return Number.isFinite(sum) ? sum / n : v.low + (v.high - v.low) * (i / n);
}

const precisionIssue = "Use bounds with enough precision for distinct samples.";
function distinctSamples(v: DesignSpace["variables"][number]) {
  for (let i = 1; i < v.steps; i++)
    if (!(coordinate(v, i - 1) < coordinate(v, i))) return false;
  return true;
}

/** A grid is one possible execution plan. Budget it before inspecting samples.
 * Products can exceed numeric precision for otherwise valid problem domains. */
export function designGridIssue(space: DesignSpace): string | undefined {
  const evaluations = space.variables.reduce(
    (n, v) => n * v.steps,
    1 + space.cases.length,
  );
  if (evaluations > MAX_DESIGN_EVALUATIONS) {
    const count = Number.isSafeInteger(evaluations) ? evaluations : "too many";
    return `This grid needs ${count} evaluations including cases. Reduce samples or cases to fit ${MAX_DESIGN_EVALUATIONS} evaluations.`;
  }
  if (evaluations * (1 + (space.objectives?.length ?? 0)) > MAX_DESIGN_CHECKS)
    return `Reduce samples, cases or goals to fit ${MAX_DESIGN_CHECKS} objective evaluations.`;
  if (evaluations * space.requirements.length > MAX_DESIGN_CHECKS)
    return `Reduce samples or cases to fit ${MAX_DESIGN_CHECKS} individual requirement checks.`;
  // Setup also calls this with partially edited fields. Never enumerate an
  // unbounded axis because another draft count is zero or missing.
  if (
    space.variables.every(
      (v) => Number.isSafeInteger(v.steps) && v.steps >= 2,
    ) &&
    !space.variables.every(distinctSamples)
  )
    return precisionIssue;
}

export function validateDesignSpace(
  page: Page,
  space: DesignSpace,
  structuralOnly = false,
) {
  validateSettings(page, space, structuralOnly, true);
}

/** Validate a reusable problem for single-design studies and adaptive searches.
 * Never enumerate an implicit axis just to define a problem or reopen a file. */
export function validateProblemDefinition(
  page: Page,
  space: DesignSpace,
  structuralOnly = false,
) {
  validateSettings(page, space, structuralOnly, false);
}

function validateSettings(
  page: Page,
  space: DesignSpace,
  structuralOnly: boolean,
  fullGrid: boolean,
) {
  if (
    !fields(space, [
      "variables",
      "objective",
      "objectives",
      "uncertainty",
      "requirements",
      "cases",
      "selected",
      "focus",
      "reference",
      "selection",
      "constants",
      "dimensions",
    ]) ||
    !Array.isArray(space.variables) ||
    !space.variables.length ||
    (space.objectives !== undefined && !Array.isArray(space.objectives)) ||
    !Array.isArray(space.requirements) ||
    !Array.isArray(space.cases)
  ) {
    throw Error(
      "Choose one or more design variables, requirements and an objective.",
    );
  }
  const ids = new Set(page.regions.map((r) => r.id));
  const { objective, variables, requirements, cases, selected, dimensions } =
    space;
  const goals = [objective, ...(space.objectives ?? [])];
  for (const goal of goals) {
    if (
      !fields(goal, ["id", "mode", "target"]) ||
      !ids.has(goal.id) ||
      !["min", "max", "target"].includes(goal.mode) ||
      (goal.mode === "target"
        ? !Number.isFinite(goal.target)
        : goal.target !== undefined)
    )
      throw Error(
        "Choose a worksheet objective with a finite target only in target mode.",
      );
  }
  if (new Set(goals.map((g) => g.id)).size !== goals.length)
    throw Error("Choose distinct objective outputs.");
  if (
    new Set(requirements).size !== requirements.length ||
    requirements.some((id) => !ids.has(id))
  )
    throw Error("Choose distinct worksheet requirements.");
  const varying = new Set<string>();
  let total = 1;
  for (const v of variables) {
    if (
      !fields(v, ["id", "low", "high", "steps", "samples"]) ||
      !ids.has(v.id) ||
      varying.has(v.id)
    )
      throw Error("Choose distinct worksheet inputs as variables.");
    if (
      !Number.isFinite(v.low) ||
      !Number.isFinite(v.high) ||
      v.low >= v.high ||
      !Number.isFinite(v.high - v.low) ||
      !Number.isSafeInteger(v.steps) ||
      v.steps < 2
    )
      throw Error(
        "Each variable needs finite increasing bounds and at least two samples.",
      );
    if (
      v.samples !== undefined &&
      (!Array.isArray(v.samples) ||
        v.samples.length !== v.steps ||
        v.samples[0] !== v.low ||
        v.samples.at(-1) !== v.high ||
        !v.samples.every(Number.isFinite))
    )
      throw Error(
        "Explicit samples must match the count and include both bounds.",
      );
    varying.add(v.id);
    total *= v.steps;
  }
  if (fullGrid) {
    const issue = designGridIssue(space);
    if (issue) throw Error(issue);
  } else {
    const perDesign = 1 + cases.length;
    if (
      perDesign > MAX_DESIGN_EVALUATIONS ||
      perDesign * Math.max(goals.length, requirements.length) >
        MAX_DESIGN_CHECKS
    )
      throw Error(
        `Reduce cases, goals or requirements to fit ${MAX_DESIGN_EVALUATIONS} evaluations and ${MAX_DESIGN_CHECKS} checks per design.`,
      );
  }
  const focus = space.focus;
  if (
    focus !== undefined &&
    (!fields(focus, ["view", "caseIndex", "check"]) ||
      !["map", "tradeoffs", "linked", "overview"].includes(focus.view) ||
      ((focus.view === "tradeoffs" || focus.view === "linked") &&
        goals.length < 2) ||
      (focus.check !== undefined &&
        (!requirements.includes(focus.check) ||
          (focus.view !== "map" && focus.view !== "linked"))) ||
      (focus.caseIndex !== undefined &&
        (!Number.isInteger(focus.caseIndex) ||
          focus.caseIndex < 0 ||
          focus.caseIndex > cases.length)))
  )
    throw Error(
      "Choose a chart and case from this design search. A check overlay requires a selected requirement and a visible map.",
    );
  const inGrid = (index: number) =>
    Number.isSafeInteger(index) && index >= 0 && index < total;
  if (selected !== undefined && !inGrid(selected))
    throw Error("Choose a point in this design grid.");
  if (space.reference !== undefined && !inGrid(space.reference))
    throw Error("Choose a reference point in this design grid.");
  if (
    space.selection !== undefined &&
    (!Array.isArray(space.selection) ||
      space.selection.length > total ||
      new Set(space.selection).size !== space.selection.length ||
      !space.selection.every(inGrid))
  )
    throw Error("Choose distinct selection indices in this design grid.");
  if (!fullGrid && variables.some((v) => v.samples && !distinctSamples(v)))
    throw Error(precisionIssue);
  const constants = space.constants ?? [];
  if (
    space.constants === null ||
    !Array.isArray(constants) ||
    new Set(constants).size !== constants.length ||
    constants.some((id) => !ids.has(id) || varying.has(id))
  )
    throw Error("Choose distinct fixed inputs as constants.");
  const names = new Set(["nominal"]);
  const assumptions = new Set<string>();
  for (const c of cases) {
    if (
      !fields(c, ["name", "inputs"]) ||
      typeof c.name !== "string" ||
      !c.name.trim() ||
      names.has(c.name.trim().toLowerCase()) ||
      !record(c.inputs) ||
      !Object.keys(c.inputs).length
    )
      throw Error(
        "Give every case a unique name and at least one assumption. Nominal is already included.",
      );
    names.add(c.name.trim().toLowerCase());
    for (const [id, value] of Object.entries(c.inputs)) {
      if (
        !ids.has(id) ||
        varying.has(id) ||
        constants.includes(id) ||
        !Number.isFinite(value)
      )
        throw Error(
          "Cases can change only fixed assumptions, using finite values.",
        );
      assumptions.add(id);
    }
  }
  const u = space.uncertainty;
  if (u !== undefined) {
    if (
      !fields(u, ["ranges", "samples", "seed"]) ||
      !Array.isArray(u.ranges) ||
      !u.ranges.length ||
      !Number.isInteger(u.seed) ||
      u.seed < 0 ||
      u.seed > 0xffffffff ||
      !Number.isInteger(u.samples) ||
      u.samples < 2 ||
      u.samples > MAX_DESIGN_EVALUATIONS ||
      u.samples * Math.max(u.ranges.length, goals.length, requirements.length) >
        MAX_DESIGN_CHECKS
    )
      throw Error(
        `Choose uncertainty ranges, a seed from 0 to 4294967295 and 2–${MAX_DESIGN_EVALUATIONS} draws within ${MAX_DESIGN_CHECKS} input, objective and check evaluations each.`,
      );
    const seen = new Set<string>();
    for (const r of u.ranges) {
      if (
        !fields(r, ["id", "low", "high"]) ||
        !ids.has(r.id) ||
        varying.has(r.id) ||
        constants.includes(r.id) ||
        seen.has(r.id) ||
        !Number.isFinite(r.low) ||
        !Number.isFinite(r.high) ||
        !Number.isFinite(r.high - r.low) ||
        r.low >= r.high
      )
        throw Error(
          "Use distinct fixed inputs with finite increasing uncertainty ranges.",
        );
      seen.add(r.id);
      assumptions.add(r.id);
    }
  }
  if (dimensions !== undefined) {
    const expected = references(space);
    if (
      !record(dimensions) ||
      Object.keys(dimensions).length !== expected.size ||
      Object.entries(dimensions).some(
        ([id, value]) =>
          !expected.has(id) || typeof value !== "string" || !value,
      )
    )
      throw Error(
        "Record dimensions for every variable, case input and objective.",
      );
  }
  if (structuralOnly) return;

  const options = designSpaceOptions(page);
  const inputs = new Map(options.inputs.map((v) => [v.id, v]));
  const checks = new Set(options.requirements.map((r) => r.id));
  if (requirements.some((id) => !checks.has(id)))
    throw Error("Choose worksheet inequalities as requirements.");
  const outputs = new Set(options.outputs.map((o) => o.id));
  if (goals.some((goal) => !outputs.has(goal.id)))
    throw Error("Resolve the design objective before exploring.");
  for (const id of [...varying, ...assumptions, ...constants])
    if (!inputs.has(id))
      throw Error(
        "Variables and case inputs must be editable worksheet literals.",
      );
  for (const v of [...variables, ...(u?.ranges ?? [])]) {
    const a = inputs.get(v.id)!;
    if (
      ![v.low, v.high].every((x) => Number.isFinite((x - a.offset) / a.scale))
    )
      throw Error(
        `The bounds for ${a.name} cannot be displayed in its input unit.`,
      );
  }
  if (dimensions) {
    for (const o of options.outputs)
      if (Object.hasOwn(dimensions, o.id) && dimensions[o.id] !== o.dimension)
        throw Error(
          `The dimensions of ${o.name} changed. Review the design settings in the new units.`,
        );
  }
}
