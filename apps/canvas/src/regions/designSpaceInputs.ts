import { quantityLiteral, unitLabel, type Quantity } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import { responseQuantity } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";

// One live preview has the same observation budget as a two-axis map.
// Bound retained explanations too, since each check produces a row per case.
export const MAX_DESIGN_EVALUATIONS = 10_000;
export const MAX_DESIGN_CHECKS = 100_000;

export type DesignSpace = {
  variables: { id: string; low: number; high: number; steps: number }[];
  requirements: string[];
  objective: { id: string; mode: "min" | "max" | "target"; target?: number };
  cases: { name: string; inputs: Record<string, number> }[];
  constants?: string[];
  selected?: number;
  dimensions?: Record<string, string>;
};

type Output = {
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
    const output = {
      id,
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
  const n = v.steps - 1;
  if (i === 0) return v.low;
  if (i === n) return v.high;
  const sum = (n - i) * v.low + i * v.high;
  return Number.isFinite(sum) ? sum / n : v.low + (v.high - v.low) * (i / n);
}

export function validateDesignSpace(
  page: Page,
  space: DesignSpace,
  structuralOnly = false,
) {
  if (
    !fields(space, [
      "variables",
      "objective",
      "requirements",
      "cases",
      "selected",
      "constants",
      "dimensions",
    ]) ||
    !Array.isArray(space.variables) ||
    !space.variables.length ||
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
  if (
    !fields(objective, ["id", "mode", "target"]) ||
    !ids.has(objective.id) ||
    !["min", "max", "target"].includes(objective.mode) ||
    (objective.mode === "target"
      ? !Number.isFinite(objective.target)
      : objective.target !== undefined)
  )
    throw Error(
      "Choose a worksheet objective with a finite target only in target mode.",
    );
  if (
    new Set(requirements).size !== requirements.length ||
    requirements.some((id) => !ids.has(id))
  )
    throw Error("Choose distinct worksheet requirements.");
  const varying = new Set<string>();
  let total = 1;
  for (const v of variables) {
    if (
      !fields(v, ["id", "low", "high", "steps"]) ||
      !ids.has(v.id) ||
      varying.has(v.id)
    )
      throw Error("Choose distinct worksheet inputs as variables.");
    if (
      !Number.isFinite(v.low) ||
      !Number.isFinite(v.high) ||
      v.low >= v.high ||
      !Number.isFinite(v.high - v.low) ||
      !Number.isInteger(v.steps) ||
      v.steps < 2
    )
      throw Error(
        "Each variable needs finite increasing bounds and at least two samples.",
      );
    varying.add(v.id);
    total *= v.steps;
  }
  const evaluations = total * (1 + cases.length);
  if (evaluations > MAX_DESIGN_EVALUATIONS)
    throw Error(
      `This grid needs ${evaluations} evaluations including cases. Reduce samples or cases to fit ${MAX_DESIGN_EVALUATIONS} evaluations.`,
    );
  if (evaluations * requirements.length > MAX_DESIGN_CHECKS)
    throw Error(
      `Reduce samples or cases to fit ${MAX_DESIGN_CHECKS} individual requirement checks.`,
    );
  if (
    selected !== undefined &&
    (!Number.isInteger(selected) || selected < 0 || selected >= total)
  )
    throw Error("Choose a point in this design grid.");
  for (const v of variables)
    for (let i = 1; i < v.steps; i++)
      if (coordinate(v, i - 1) >= coordinate(v, i))
        throw Error("Use bounds with enough precision for distinct samples.");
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
  if (!options.outputs.some((o) => o.id === objective.id))
    throw Error("Resolve the design objective before exploring.");
  for (const id of [...varying, ...assumptions, ...constants])
    if (!inputs.has(id))
      throw Error(
        "Variables and case inputs must be editable worksheet literals.",
      );
  for (const v of variables) {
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
