import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import { display, type Quantity } from "../notebook/math.ts";
import type { Projection } from "./worksheetProjection.ts";

/** Signed distance to the limit, in the comparison's own dimension. Never
 * subtract rounded readings or treat a temperature interval as an absolute. */
export function constraintMargin(
  p: Projection,
  id: string,
  /** Unit in which the checked result is shown. */
  unit?: string,
) {
  const check = p.solved.constraints.get(id);
  if (!check || p.errors.has(id)) return;
  const { statement, bound, pass } = check;
  const actual = p.solved.values.get(statement.name);
  if (!actual) return;
  const slack = statement.relation.startsWith("<")
    ? bound.value - actual.value
    : actual.value - bound.value;
  if (!Number.isFinite(slack)) return;
  const quantity: Quantity = { dimension: actual.dimension, value: slack || 0 };
  const amount = { ...quantity, value: Math.abs(slack) };
  const size = unit ? displayWorksheetValue(amount, unit) : display(amount);
  const text = pass
    ? `${size} margin`
    : slack === 0
      ? "At excluded boundary"
      : `${size} shortfall`;
  return { quantity, text };
}
