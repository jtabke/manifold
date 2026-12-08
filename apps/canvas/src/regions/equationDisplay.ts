export const EQUATION_DISPLAY_MODES = ["full", "name-value", "value"] as const;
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
};
