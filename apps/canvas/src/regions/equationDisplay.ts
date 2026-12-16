import { isNumberFormat, type NumberFormat } from "../notebook/numberFormat.ts";

export const EQUATION_DISPLAY_MODES = [
  "full",
  "formula",
  "expanded",
  "name-value",
  "value",
] as const;
export const DISPLAY_LABELS: Record<EquationDisplayMode, string> = {
  full: "Full equation",
  formula: "Formula only",
  expanded: "Expanded equation",
  "name-value": "Name + value",
  value: "Value only",
};

export function formatSummary(format?: NumberFormat) {
  return format ? `${format.mode} · ${format.digits}` : "Worksheet default";
}

export function validateFormatChange(
  value: unknown,
): asserts value is NumberFormat | null | undefined {
  if (value !== undefined && value !== null && !isNumberFormat(value))
    throw Error(
      "Choose a number format with 1–15 whole digits (0–15 decimal places for fixed).",
    );
}
export type EquationDisplayMode = (typeof EQUATION_DISPLAY_MODES)[number];
export const MIN_EQUATION_WIDTH = 120;
export const MAX_EQUATION_WIDTH = 1100;

export function isEquationDisplayMode(
  value: unknown,
): value is EquationDisplayMode {
  return EQUATION_DISPLAY_MODES.some((mode) => mode === value);
}

export function isEquationWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MIN_EQUATION_WIDTH &&
    value <= MAX_EQUATION_WIDTH
  );
}

export type EquationDisplayEdit = {
  mode?: EquationDisplayMode;
  width?: number | null;
  unit?: string;
  numberFormat?: NumberFormat | null;
  worksheetFormat?: NumberFormat | null;
};
