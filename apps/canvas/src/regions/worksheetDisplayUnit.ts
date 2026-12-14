import { scaleUnitValue, unscaleUnitValue } from "../notebook/scientific.ts";
import { display, same, type Quantity } from "../notebook/math.ts";
import { measurementUnit } from "./dataSources.ts";

export function worksheetDisplayUnit(q: Quantity, label: string) {
  if (label.length > 60) throw Error("Use at most 60 characters for the unit.");
  const unit = measurementUnit(label);
  if (!same(unit.dimension, q.dimension) || !!unit.absolute !== !!q.absolute) {
    if (!q.absolute && q.dimension.every((power) => power === 0))
      throw Error(
        "This result is unitless. Choose a compatible unit or edit the formula to return a quantity with units.",
      );
    throw Error("Choose a unit compatible with this result.");
  }
  const scale = unit.absolute ? 1 : unit.value;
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

export function displayWorksheetValue(
  q: Quantity | undefined,
  label?: string,
  digits = 6,
) {
  if (!q) return display();
  const unit = preferredWorksheetUnit(q, label);
  return unit
    ? `${Number(unit.fromBase(q.value).toPrecision(digits))} ${unit.label}`
    : display(q);
}
