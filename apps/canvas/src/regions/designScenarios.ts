import type { Page } from "./document.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { assessConstraint } from "./systemAssessment.ts";

export function scenarioPage(page: Page, id: string) {
  if (!page.contexts.some((c) => c.id === id))
    throw Error("Unknown design scenario.");
  return page.active === id ? page : { ...page, active: id };
}

/** Shared rendering of worksheet results for saved scenarios and in-memory trials. */
export function scenarioReading(design: Page) {
  const p = project(design);
  const units = new Map(design.regions.map((r) => [r.id, r.displayUnit]));
  return (
    id: string,
  ): {
    value: string;
    error?: string;
    assignment?: string;
    pass?: boolean;
    margin?: string;
  } => {
    const statement = p.statements.get(id);
    if (p.errors.has(id))
      return { value: "Unresolved", error: p.errors.get(id) };
    if (!statement) return { value: "Unavailable" };
    const q = p.solved.values.get(statement.name);
    const check =
      p.kinds[id] === "constraint" ? assessConstraint(design, id) : undefined;
    const unit = units.get(id);
    return {
      value:
        q && p.kinds[id] === "quantity" && !unit
          ? worksheetInputUnit(statement, q).format(q.value)
          : displayWorksheetValue(q, unit),
      ...(check ? { pass: check.condition.pass, margin: check.summary } : {}),
      ...(p.kinds[id] === "quantity" ? { assignment: p.texts[id] } : {}),
    };
  };
}

export function compareScenarios(page: Page, left: string, right: string) {
  if (left === right) throw Error("Choose two distinct design scenarios.");
  const a = scenarioPage(page, left),
    b = scenarioPage(page, right);
  const before = scenarioReading(a),
    after = scenarioReading(b);
  const p = project(a);
  const rows = page.regions.flatMap(({ id, label }) => {
    const kind = p.kinds[id];
    if (!["quantity", "equation", "constraint"].includes(kind)) return [];
    const first = before(id),
      second = after(id);
    if (
      first.value === second.value &&
      first.assignment === second.assignment &&
      first.error === second.error &&
      kind !== "constraint"
    )
      return [];
    const name =
      kind === "constraint"
        ? p.texts[id]
        : label || p.statements.get(id)?.name || p.texts[id];
    return [{ id, kind, label: name, left: first, right: second }];
  });
  return { left, right, rows };
}
