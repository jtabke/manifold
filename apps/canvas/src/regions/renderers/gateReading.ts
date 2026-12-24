import { readingUnits } from "../answerPage";
import { formatCompactNumber } from "../solverMath";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import type { Projection } from "../worksheetProjection";

/** A check's value in the unit of its own limit: 78.6 °C, not 351.8 K. */
export function gateReading(
  p: Projection,
  gate: { id: string; afterValue: number; unit: string },
): string {
  const row = /^ws:([^@]+)/.exec(gate.id)?.[1];
  const bound = row ? p.solved.constraints.get(row)?.bound : undefined;
  if (bound && Number.isFinite(gate.afterValue))
    return displayWorksheetValue(
      { ...bound, value: gate.afterValue },
      readingUnits(p)(bound),
      4,
    );
  return `${formatCompactNumber(gate.afterValue)}${gate.unit ? ` ${gate.unit}` : ""}`;
}
