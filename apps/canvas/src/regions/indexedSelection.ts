import { visualDatum } from "./customVisual.ts";
import type { Value } from "./liveValues.ts";
import type { IndexedAnalysis } from "./indexedAnalysisSchema.ts";
import type { IndexedCsv } from "./indexedCsv.ts";
import { column } from "./querySchema.ts";

/** Stable source records, typed summary keys, or a data-space brush.
 * Never link by a sampled mark's ordinal or a group's current page. */
export type IndexedSelection =
  | { row: number }
  | { keys: (string | number | null)[] }
  | {
      x: number;
      y: number;
      xRange: [number, number];
      yRange: [number, number];
    };
export type IndexedFilter = {
  analysis: IndexedAnalysis;
  selection: IndexedSelection;
};

const range = {
  type: "array",
  items: { type: "number" },
  minItems: 2,
  maxItems: 2,
};
const shapes = [
  { row: { type: "integer", minimum: 1 } },
  {
    keys: {
      type: "array",
      items: {
        anyOf: [{ type: "number" }, { type: "string" }, { type: "null" }],
      },
    },
  },
  { x: column, y: column, xRange: range, yRange: range },
];
export const indexedSelectionSchema = {
  oneOf: shapes.map((properties) => ({
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  })),
};

function bounds(pair: [number, number], log?: boolean) {
  return (
    Array.isArray(pair) &&
    pair.length === 2 &&
    Number.isFinite(pair[0]) &&
    Number.isFinite(pair[1]) &&
    pair[0] <= pair[1] &&
    (!log || pair[0] > 0)
  );
}

/** The driver is a planned analysis. Validate the choice against its result shape. */
export function validateIndexedSelection(
  source: IndexedCsv,
  analysis: IndexedAnalysis,
  selection: IndexedSelection,
) {
  if (
    !selection ||
    typeof selection !== "object" ||
    Array.isArray(selection) ||
    !indexedSelectionSchema.oneOf.some(
      ({ required }) =>
        Object.keys(selection).length === required.length &&
        required.every((k) => Object.hasOwn(selection, k)),
    )
  )
    throw Error(
      "Choose a source row, grouping keys or an X/Y range for linked views.",
    );
  if ("row" in selection) {
    if (
      analysis.group ||
      !Number.isSafeInteger(selection.row) ||
      selection.row < 1 ||
      selection.row > source.rows
    )
      throw Error("Choose an existing source row from an ungrouped analysis.");
    return;
  }
  if ("keys" in selection) {
    const { keys } = selection;
    if (
      !analysis.group ||
      !Array.isArray(keys) ||
      keys.length !== analysis.group.by.length ||
      analysis.group.by.some(
        (_, i) =>
          keys[i] !== null &&
          typeof keys[i] !== "string" &&
          !Number.isFinite(keys[i]),
      )
    )
      throw Error(
        "Supply one text, finite number or null key for each grouping column.",
      );
    return;
  }
  const { x, y, xRange, yRange } = selection;
  if (
    analysis.group ||
    !analysis.visual?.layers.some((layer) => layer.x === x && layer.y === y) ||
    !bounds(xRange, analysis.visual.xLog) ||
    !bounds(yRange, analysis.visual.yLog)
  )
    throw Error(
      "Choose ordered numeric ranges on the X and Y columns of an ungrouped chart layer.",
    );
}

/** A group has its original projected columns during a scan and its keys in
 * the leading columns of the result. Match highlights and linked records
 * identically, including the chart's rules for incomplete marks. */
export function selectionPredicate(
  analysis: IndexedAnalysis,
  selection: IndexedSelection,
  stage: "source" | "result",
): (values: Value[], sourceRow?: number) => boolean {
  if ("row" in selection) return (_, row) => selection.row === row;
  if ("keys" in selection) {
    const by = analysis.group!.by;
    return (values) => {
      for (let k = 0; k < by.length; k++)
        if (values[stage === "source" ? by[k] : k] !== selection.keys[k])
          return false;
      return true;
    };
  }
  const spec = analysis.visual!;
  const layers = spec.layers.filter(
    (layer) => layer.x === selection.x && layer.y === selection.y,
  );
  return (values, row) => {
    const x = values[selection.x],
      y = values[selection.y];
    if (
      row === undefined ||
      typeof x !== "number" ||
      typeof y !== "number" ||
      x < selection.xRange[0] ||
      x > selection.xRange[1] ||
      y < selection.yRange[0] ||
      y > selection.yRange[1]
    )
      return false;
    return layers.some((layer) => visualDatum(values, spec, layer, row));
  };
}
