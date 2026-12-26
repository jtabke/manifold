import { scaleUnitValue, unscaleUnitValue } from "../notebook/scientific.ts";
import {
  quantityLiteral,
  same,
  unitLabel,
  type Quantity,
  type Statement,
} from "../notebook/math.ts";
import { measurementUnit } from "./dataSources.ts";

/** Display units for an assigned worksheet input. Plot samples, limits and gestures stay in base units. */
export function worksheetInputUnit(
  statement: Statement | undefined,
  q: Quantity,
) {
  let label = unitLabel(q),
    scale = 1,
    fahrenheit = false;
  const offset = q.absolute ? 273.15 : 0;
  let suffix =
    (statement?.mathVersion ?? 1) >= 2 && /[·*/]/.test(label)
      ? `(${label})`
      : label;
  // Keep only a checked literal suffix, never reinterpret a variable in a formula as a unit.
  const literal =
    statement &&
    quantityLiteral(statement.expression) &&
    statement.raw.match(
      /^\s*\w+\s*(?::=|=)[(+−\s-]*(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*(.*?)\s*$/u,
    );
  if (literal && literal[1]) {
    // Drop closing parentheses for groups opened before the magnitude. Keep
    // groups opened inside the unit suffix, where they affect unit arithmetic.
    let depth = 0;
    const source = [...literal[1]]
      .filter((char) => {
        if (char === "(") depth++;
        if (char === ")") {
          if (depth === 0) return false;
          depth--;
        }
        return true;
      })
      .join("")
      .trim();
    const unit = (
      source.startsWith("/") ? `1${source}` : source.replace(/^[*·×]\s*/, "")
    ).replace(/\[(lb|nmi|degC|degF)\]/g, "$1");
    if (
      (statement?.mathVersion ?? 1) >= 3 &&
      (unit === "°F" || unit === "degF") &&
      q.absolute &&
      same([0, 0, 0, 1], q.dimension)
    ) {
      label = "°F";
      scale = 5 / 9;
      suffix = source;
      fahrenheit = true;
    } else {
      try {
        const one = measurementUnit(unit);
        if (
          same(one.dimension, q.dimension) &&
          !!one.absolute === !!q.absolute
        ) {
          label = unit === "degC" ? "°C" : unit;
          scale = one.absolute ? 1 : one.value;
          suffix = source;
        }
      } catch {
        /* Arithmetic without a simple unit suffix uses its canonical unit. */
      }
    }
  }
  const toBase = (value: number) =>
    fahrenheit
      ? ((value - 32) * 5) / 9 + offset
      : scaleUnitValue(value, scale) + offset;
  const fromBase = (value: number) =>
    fahrenheit
      ? toBase(0) === value
        ? 0
        : ((value - offset) * 9) / 5 + 32
      : unscaleUnitValue(value - offset, scale);
  return {
    label,
    suffix,
    scale,
    fromBase,
    toBase,
    format: (value: number) =>
      `${Number(fromBase(value).toPrecision(6))} ${label}`.trim(),
  };
}
