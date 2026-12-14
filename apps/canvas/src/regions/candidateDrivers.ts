import { candidateQuantity } from "./candidateDesigns.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { ancestors, project } from "./worksheetProjection.ts";

/** Constraint bindings include both the measured expression and its bound.
 * Walk those IDs even when the current check has no resolved margin. */
export function candidateDrivers(page: Page, check: string) {
  const p = project(page);
  if (p.kinds[check] !== "constraint")
    throw Error("Choose a worksheet constraint to inspect its inputs.");
  const upstream = new Set(ancestors(p, check));
  return page.regions.flatMap(({ id, label }) => {
    if (!upstream.has(id) || !canVaryInput(page, p, id)) return [];
    const s = p.statements.get(id)!;
    const unit = worksheetInputUnit(s, p.solved.values.get(s.name)!);
    return [{ id, label: label || s.name, unit: unit.label }];
  });
}

/** Keep the working input's authored units across candidates and case overrides. */
export function driverValue(
  page: Page,
  id: string,
  scenario?: string,
  override?: number,
): string {
  const p = project(page);
  const q = responseQuantity(p, id);
  if (!q || p.kinds[id] !== "quantity") return "Unresolved";
  const reading =
    scenario === undefined ? q : candidateQuantity(page, scenario, id);
  if (!reading || !sameResponseUnits(q, reading)) return "Unresolved";
  const unit = worksheetInputUnit(p.statements.get(id), q);
  const value = override ?? reading.value;
  return Number.isFinite(unit.fromBase(value))
    ? unit.format(value)
    : "Unresolved";
}
