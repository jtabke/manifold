import type { LiveTable, LiveRow } from "./liveTable.ts";
import { CSV_WORK_SLOTS } from "./csvCapacity.ts";

export const visualMarks = [
  "point",
  "line",
  "bar",
  "area",
  "rule",
  "rect",
  "text",
] as const;
export type VisualLayer = {
  mark: (typeof visualMarks)[number];
  name?: string;
  x: number;
  y: number;
  x2?: number;
  y2?: number;
  text?: number;
  color?: string;
  colorBy?: number;
  size?: number;
  sizeBy?: number;
  opacity?: number;
};
export type CustomVisualSpec = {
  layers: VisualLayer[];
  xLabel?: string;
  yLabel?: string;
  xLog?: boolean;
  yLog?: boolean;
  grid?: boolean;
  legend?: boolean;
};
export const customVisualHelp =
  "Place ordered layers on shared axes. Map x, y and optional channels to zero-based final query columns. Use point, line, bar, area, rule (x2 or y2 or both), rect (both), or text (text column). Bar and area span y to y2 or zero. Line and area follow result order with gaps. Numeric axes scale continuously, text axes use distinct categories. xLog and yLog require positive numeric values. Use xLabel, yLabel, grid, legend to style axes. For each layer choose name, color (#RRGGBB), colorBy (numeric gradient or categories), opacity (0–1), size (radius, stroke width, bar width or font size in chart pixels), and sizeBy (numeric). Use derive to compute extra channels. Selecting any mark identifies the result row's original records.";

const flag = { type: "boolean" };
const label = { type: "string", maxLength: 160, pattern: "\\S" };
const column = { type: "integer", minimum: 0 };
const style = {
  name: label,
  x: column,
  y: column,
  color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
  colorBy: column,
  opacity: { type: "number", minimum: 0, maximum: 1 },
};
const sizes = { size: { type: "number", exclusiveMinimum: 0 }, sizeBy: column };
const channels = {
  point: sizes,
  line: sizes,
  bar: { ...sizes, y2: column },
  area: { y2: column },
  rule: { ...sizes, x2: column, y2: column },
  rect: { x2: column, y2: column },
  text: { ...sizes, text: column },
};
const needs = {
  point: [],
  line: [],
  bar: [],
  area: [],
  rule: [],
  rect: ["x2", "y2"],
  text: ["text"],
};
export const customVisualSchema = {
  type: "object",
  additionalProperties: false,
  required: ["layers"],
  properties: {
    xLabel: label,
    yLabel: label,
    xLog: flag,
    yLog: flag,
    grid: flag,
    legend: flag,
    layers: {
      type: "array",
      minItems: 1,
      items: {
        oneOf: visualMarks.map((mark) => ({
          type: "object",
          additionalProperties: false,
          properties: { mark: { const: mark }, ...style, ...channels[mark] },
          required: ["mark", "x", "y", ...needs[mark]],
          ...(mark === "rule"
            ? { anyOf: [{ required: ["x2"] }, { required: ["y2"] }] }
            : {}),
        })),
      },
    },
  },
};
export function defaultCustomVisual(columnCount: number): CustomVisualSpec {
  return { layers: [{ mark: "point", x: 0, y: columnCount > 1 ? 1 : 0 }] };
}
function fields(value: unknown, properties: object) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !Object.hasOwn(properties, k))
  )
    throw Error("Use only supported custom visual fields.");
}
function checkLabel(value: unknown) {
  if (
    value !== undefined &&
    (typeof value !== "string" ||
      !value.trim() ||
      value.length > 160 ||
      /[\x00-\x1f\x7f]/.test(value))
  )
    throw Error("Use a nonempty label of 160 characters or fewer.");
}
export function validateCustomVisual(
  spec: CustomVisualSpec,
  columnCount: number,
) {
  fields(spec, customVisualSchema.properties);
  checkLabel(spec.xLabel);
  checkLabel(spec.yLabel);
  for (const value of [spec.grid, spec.legend, spec.xLog, spec.yLog])
    if (value !== undefined && typeof value !== "boolean")
      throw Error("Choose true or false for the visual settings.");
  if (!Array.isArray(spec.layers) || !spec.layers.length)
    throw Error("Add at least one visual layer.");
  for (const l of spec.layers) {
    if (!l || !visualMarks.includes(l.mark))
      throw Error("Choose an available layer mark.");
    fields(l, { mark: true, ...style, ...channels[l.mark] });
    checkLabel(l.name);
    if (
      l.color !== undefined &&
      (typeof l.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(l.color))
    )
      throw Error("Choose a color in #RRGGBB format.");
    if (
      l.opacity !== undefined &&
      (!Number.isFinite(l.opacity) || l.opacity < 0 || l.opacity > 1)
    )
      throw Error("Opacity must be between 0 and 1.");
    if (l.size !== undefined && (!Number.isFinite(l.size) || l.size <= 0))
      throw Error("Use a positive layer size.");
    if (l.mark === "rule" && l.x2 === undefined && l.y2 === undefined)
      throw Error("Choose an end column for each rule.");
    if (l.mark === "rect" && (l.x2 === undefined || l.y2 === undefined))
      throw Error("Choose both end columns for rectangles.");
    if (l.mark === "text" && l.text === undefined)
      throw Error("Choose a column for the text.");
    if (
      spec.yLog &&
      (l.mark === "bar" || l.mark === "area") &&
      l.y2 === undefined
    )
      throw Error("Choose a positive Y end column for a logarithmic baseline.");
    const valid = (v: number) =>
      Number.isInteger(v) && v >= 0 && v < columnCount;
    if (
      !valid(l.x) ||
      !valid(l.y) ||
      [l.x2, l.y2, l.text, l.colorBy, l.sizeBy].some(
        (v) => v !== undefined && !valid(v),
      )
    )
      throw Error("Choose an available result column for each visual channel.");
  }
}

type Value = NonNullable<LiveRow["values"][number]>;
export type VisualDatum = {
  row: number;
  breakBefore?: boolean;
  x: Value;
  y: Value;
  x2: Value;
  y2: Value;
  label?: Value;
  colorValue?: Value;
  sizeValue?: number;
};
export const visualColors = [
  "#b998f1",
  "#46bfaa",
  "#edab54",
  "#6ba9e9",
  "#ec8397",
  "#b3c768",
];

/** Resolve the same drawable observations for background sampling and rendering. */
export function visualDatum(
  values: LiveRow["values"],
  spec: CustomVisualSpec,
  layer: VisualLayer,
  row: number,
): VisualDatum | undefined {
  const { mark, x, y, x2, y2, text, sizeBy, colorBy } = layer;
  const ground = mark === "bar" || mark === "area";
  const a = values[x],
    b = values[y],
    c = x2 === undefined ? a : values[x2],
    d = y2 === undefined ? (ground ? 0 : b) : values[y2],
    label = text === undefined ? undefined : values[text],
    colorValue = colorBy === undefined ? undefined : values[colorBy],
    sizeValue = sizeBy === undefined ? undefined : values[sizeBy];
  if (
    a == null ||
    b == null ||
    c == null ||
    d == null ||
    label === null ||
    colorValue === null ||
    (sizeValue !== undefined && typeof sizeValue !== "number")
  )
    return;
  if (
    (spec.xLog &&
      !(typeof a === "number" && a > 0 && typeof c === "number" && c > 0)) ||
    (spec.yLog &&
      !(typeof b === "number" && b > 0 && typeof d === "number" && d > 0))
  )
    return;
  return {
    row,
    x: a,
    y: b,
    x2: c,
    y2: d,
    label,
    colorValue,
    sizeValue,
  };
}

/** Project only complete observations. Retain the original result index so a
 * missing row breaks a connected mark and never shifts a selection. */
export function visualData(table: LiveTable, spec: CustomVisualSpec) {
  validateCustomVisual(spec, table.headers.length);
  // Bound the cartesian expansion before allocating any mark arrays. A small
  // file can reference the same table from many layers.
  if (table.rows.length * spec.layers.length > CSV_WORK_SLOTS * 4)
    throw Error(
      "This view would draw over a million marks. Filter or group the result before layering it.",
    );
  return spec.layers.map((layer, i) => {
    const data: VisualDatum[] = [];
    table.rows.forEach(({ values, breakBefore }, row) => {
      const datum = visualDatum(values, spec, layer, row);
      if (!datum) return;
      if (breakBefore?.includes(i)) datum.breakBefore = true;
      data.push(datum);
    });
    const color = layer.color ?? visualColors[i % visualColors.length];
    return { layer, data, color };
  });
}
