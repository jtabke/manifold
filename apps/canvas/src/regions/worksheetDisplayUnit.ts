import { scaleUnitValue, unscaleUnitValue } from "../notebook/scientific.ts";
import {
  automaticReading,
  readingUnit,
  same,
  type Quantity,
} from "../notebook/math.ts";
import {
  displayScale,
  formatReading,
  readingText,
  typesetUnit,
  type NumberFormat,
} from "../notebook/numberFormat.ts";
import { measurementUnit } from "./dataSources.ts";

export function worksheetDisplayUnit(q: Quantity, label: string) {
  if (label.length > 60) throw Error("Use at most 60 characters for the unit.");
  const prefix = displayScale(label);
  const unit = measurementUnit(
    prefix?.base ?? (label === "psi" ? "lbf/in^2" : label),
  );
  if (!same(unit.dimension, q.dimension) || !!unit.absolute !== !!q.absolute) {
    if (!q.absolute && q.dimension.every((power) => power === 0))
      throw Error(
        "This result is unitless. Choose a compatible unit or edit the formula to return a quantity with units.",
      );
    throw Error("Choose a unit compatible with this result.");
  }
  const scale = unit.absolute ? 1 : unit.value * (prefix?.scale ?? 1);
  const fromBase = (value: number) =>
    unscaleUnitValue(value - (unit.absolute ? 273.15 : 0), scale);
  if (!Number.isFinite(fromBase(q.value)))
    throw Error("The result is out of range in this unit.");
  const toBase = (n: number) =>
    scaleUnitValue(n, scale) + (unit.absolute ? 273.15 : 0);
  return { label, fromBase, toBase };
}

/** Stored preferences can become incompatible after a formula edit. */
export function preferredWorksheetUnit(q: Quantity, label?: string) {
  if (label) {
    try {
      return worksheetDisplayUnit(q, label);
    } catch {
      // Fall back to the calculated unit without changing the stored preference.
    }
  }
}

export function worksheetReading(
  q: Quantity | undefined,
  label?: string,
  format?: NumberFormat,
) {
  if (!q) return { number: "—", unit: "" };
  const unit = preferredWorksheetUnit(q, label);
  return unit
    ? formatReading(unit.fromBase(q.value), unit.label, format)
    : automaticReading(q, format);
}

export function displayWorksheetValue(
  q: Quantity | undefined,
  label?: string,
  format?: NumberFormat | number,
) {
  return readingText(
    worksheetReading(
      q,
      label,
      typeof format === "number"
        ? { mode: "significant", digits: format }
        : format,
    ),
  );
}

/** Shortest round-trip decimal, in the selected unit or the unprefixed base unit. */
export function fullWorksheetValue(q?: Quantity, label?: string) {
  if (!q) return "—";
  const unit = preferredWorksheetUnit(q, label);
  return readingText({
    number: String(
      unit ? unit.fromBase(q.value) : q.absolute ? q.value - 273.15 : q.value,
    ),
    unit: typesetUnit(unit?.label ?? readingUnit(q)),
  });
}
