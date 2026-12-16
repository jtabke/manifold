export type NumberFormat = {
  mode: "significant" | "fixed" | "engineering" | "scientific";
  digits: number;
};
export const DEFAULT_NUMBER_FORMAT: NumberFormat = Object.freeze({
  mode: "significant",
  digits: 4,
});

export function isNumberFormat(value: unknown): value is NumberFormat {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { mode, digits } = value as NumberFormat;
  return (
    Object.keys(value).length === 2 &&
    Object.hasOwn(value, "mode") &&
    Object.hasOwn(value, "digits") &&
    ["significant", "fixed", "engineering", "scientific"].includes(mode) &&
    Number.isInteger(digits) &&
    digits >= (mode === "fixed" ? 0 : 1) &&
    digits <= 15
  );
}

const superscript = (power: string) =>
  power.replace(/[0-9-]/g, (c) => (c === "-" ? "⁻" : "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(c)]));

/** Display only: never rewrite a document's unit expression or calculation source. */
export function typesetUnit(label: string) {
  return label
    .replace(/\bdegC\b/g, "°C")
    .replace(/\s*[*×]\s*/g, "·")
    .replaceAll("−", "-")
    .replace(/\^\s*\(\s*([+-]?\d+)\s*\)/g, "^$1")
    .replace(/\s*\^\s*\+?(-?\d+)(?![.\deE])/g, (_, power: string) =>
      superscript(power),
    );
}

// Use the rounded engineering exponent for prefix selection. In particular,
// 999.99 W at four significant digits is 1 kW, not 1000 W.
const prefixes = [
  "a",
  "f",
  "p",
  "n",
  "µ",
  "m",
  "",
  "k",
  "M",
  "G",
  "T",
  "P",
  "E",
];
const simpleUnits = new Set([
  "m",
  "kg",
  "s",
  "A",
  "mol",
  "cd",
  "rad",
  "W",
  "N",
  "Pa",
  "J",
  "V",
  "Hz",
  "Ω",
]);
/** Allow an automatically shown unit to be pinned without adding reserved
 * names to the worksheet language (e.g. a variable named kPa stays legal). */
const displayScales = new Map<string, { base: string; scale: number }>();
for (const base of simpleUnits) {
  const mass = base === "kg";
  for (const [i, prefix] of prefixes.entries()) {
    const exponent = (i - 6 - (mass ? 1 : 0)) * 3;
    displayScales.set(prefix + (mass ? "g" : base), {
      base: base === "Ω" ? "ohm" : base,
      scale: Number(`1e${exponent}`),
    });
  }
}
export function displayScale(label: string) {
  return displayScales.get(label.replace(/^[uμ]/, "µ"));
}

const formatters = new Map<string, Intl.NumberFormat>();
function decimal(value: number, mode: NumberFormat["mode"], digits: number) {
  const key = `${mode}:${digits}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", {
      useGrouping: false,
      notation: mode === "fixed" || mode === "significant" ? "standard" : mode,
      ...(mode === "fixed"
        ? { minimumFractionDigits: digits, maximumFractionDigits: digits }
        : { maximumSignificantDigits: digits }),
    });
    formatters.set(key, formatter);
  }
  return formatter.format(value).replace(/^-0(?=([.]0+)?(E|$))/, "0");
}

export type Reading = { number: string; unit: string };
export function readingText({ number, unit }: Reading) {
  return unit ? `${number} ${unit}` : number;
}

/** Fixed counts decimal places. Other modes count significant digits, without
 * padding. Locked units never change, even if a prefix would shorten the value. */
export function formatReading(
  value: number,
  label: string,
  format: NumberFormat = DEFAULT_NUMBER_FORMAT,
  autoUnit = false,
): Reading {
  const unit = typesetUnit(label);
  const { mode, digits } = isNumberFormat(format)
    ? format
    : DEFAULT_NUMBER_FORMAT;
  if (!Number.isFinite(value)) return { number: "—", unit: "" };
  if (mode === "fixed" || value === 0)
    return {
      number: decimal(value, mode === "fixed" ? mode : "significant", digits),
      unit,
    };
  const [mantissa, exponent] = decimal(
    value,
    mode === "scientific" ? mode : "engineering",
    digits,
  ).split("E");
  const power = Number(exponent);
  if (mode === "significant") {
    if (autoUnit && simpleUnits.has(unit)) {
      // Mass uses grams as its prefix root; the stored dimension is kilograms.
      const prefix = prefixes[6 + power / 3 + (unit === "kg" ? 1 : 0)];
      if (prefix !== undefined)
        return {
          number: mantissa,
          unit: prefix + (unit === "kg" ? "g" : unit),
        };
    }
    if (power >= -6 && power < 6)
      return { number: decimal(value, mode, digits), unit };
  }
  return {
    number: `${mantissa} × 10${superscript(exponent)}`,
    unit,
  };
}
