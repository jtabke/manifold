import { isResponseMark, type ResponseMark } from "./visualization.ts";
import { possibleCsvCell } from "./csvCapacity.ts";
import type { Quantity } from "../notebook/math.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import type { Page, Plot } from "./document.ts";
import {
  measurementSeries,
  type PlotMeasurements,
} from "./plotMeasurements.ts";
import {
  canAddResponseOutput,
  plotOutputs,
  responseQuantity,
} from "./responsePlot.ts";
import { ancestors, project, type Projection } from "./worksheetProjection.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";

/** Presence opts into a fixed-domain view. Unconfigured plots continue to auto-fit. */
export type PlotView = {
  mark?: ResponseMark;
  marks?: Record<string, ResponseMark>;
  designs?: true;
  layout?: "stacked";
  xScale?: "log";
  yScale?: "log";
  yRange?: [number, number];
  measurements?: PlotMeasurements;
};
export type PlotSettings = {
  low: number;
  high: number;
  extraOutputs: string[];
  view: PlotView | null;
};

export function canStackOutput(
  p: Projection,
  plot: Pick<Plot, "input" | "output">,
  id: string,
) {
  return (
    id !== plot.output &&
    p.kinds[id] === "equation" &&
    !!responseQuantity(p, id) &&
    ancestors(p, id).includes(plot.input)
  );
}

const keys = (value: unknown, names: string[]) =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => names.includes(key));
export function validBounds(low: number, high: number) {
  return (
    Number.isFinite(low) &&
    Number.isFinite(high) &&
    low < high &&
    Number.isFinite(high - low) &&
    Number.isFinite(high + low)
  );
}

// Structural checks also run when opening a document with unfinished equations.
export function validPlotView(view: PlotView, outputs: readonly string[]) {
  if (
    !keys(view, [
      "layout",
      "xScale",
      "yScale",
      "yRange",
      "measurements",
      "mark",
      "marks",
      "designs",
    ])
  )
    return false;
  const { layout, xScale, yScale, yRange, measurements: m } = view;
  return (
    (view.mark === undefined || isResponseMark(view.mark)) &&
    (view.marks === undefined ||
      (keys(view.marks, [...outputs]) &&
        Object.values(view.marks).every(isResponseMark))) &&
    (view.designs === undefined || view.designs === true) &&
    (layout === undefined || layout === "stacked") &&
    (xScale === undefined || xScale === "log") &&
    (yScale === undefined || yScale === "log") &&
    (yRange === undefined ||
      (!layout &&
        Array.isArray(yRange) &&
        yRange.length === 2 &&
        validBounds(...yRange) &&
        (!yScale || yRange[0] > 0))) &&
    (m === undefined ||
      (keys(m, ["dataset", "xColumn", "yColumn"]) &&
        typeof m.dataset === "string" &&
        !!m.dataset &&
        m.xColumn !== m.yColumn &&
        [m.xColumn, m.yColumn].every((c) => possibleCsvCell(0, c))))
  );
}

export function plotSettings(page: Page, plot: Plot): PlotSettings {
  const p = project(page),
    q = responseQuantity(p, plot.input);
  const unit = q && worksheetInputUnit(p.statements.get(plot.input), q);
  return {
    low: unit?.fromBase(plot.low) ?? plot.low,
    high: unit?.fromBase(plot.high) ?? plot.high,
    extraOutputs: plot.extraOutputs?.slice() ?? [],
    view: structuredClone(plot.view ?? null),
  };
}

/** Preserve physical limits when the shared worksheet display unit changes. */
export function convertedRange(
  range: [number, number],
  q: Quantity,
  before?: string,
  after?: string,
): [number, number] {
  const source = preferredWorksheetUnit(q, before),
    target = preferredWorksheetUnit(q, after);
  const offset = q.absolute ? 273.15 : 0;
  const convert = (n: number) => {
    const base = source?.toBase(n) ?? n + offset;
    return target?.fromBase(base) ?? base - offset;
  };
  const result: [number, number] = [convert(range[0]), convert(range[1])];
  if (!validBounds(...result))
    throw Error(
      "These vertical limits cannot be represented in the selected unit.",
    );
  return result;
}

/** Editor preview and committed edits use exactly the same conversion and validation. */
export function configuredPlot(
  page: Page,
  plot: Plot,
  settings: PlotSettings,
): Plot {
  if (
    !keys(settings, ["extraOutputs", "low", "high", "view"]) ||
    !Array.isArray(settings.extraOutputs) ||
    (settings.view !== null &&
      !validPlotView(settings.view, [plot.output, ...settings.extraOutputs]))
  )
    throw Error(
      "Check the layout, scales, measurement columns and vertical limits. Log limits must be positive.",
    );
  const p = project(page),
    q = responseQuantity(p, plot.input);
  if (
    !q ||
    p.kinds[plot.input] !== "quantity" ||
    !responseQuantity(p, plot.output) ||
    !ancestors(p, plot.output).includes(plot.input)
  )
    throw Error("Resolve the plot input and primary equation first.");
  const { extraOutputs: extras } = settings,
    view = settings.view ?? {};
  if (
    new Set(extras).size !== extras.length ||
    extras.some((id) => typeof id !== "string" || !canStackOutput(p, plot, id))
  )
    throw Error("Select distinct equations driven by the same input.");
  if (
    !view.layout &&
    !view.designs &&
    extras.some((id) => !canAddResponseOutput(p, plot, id))
  )
    throw Error(
      "Shared axes need compatible output units. Use stacked panels for different units.",
    );
  const unit = worksheetInputUnit(p.statements.get(plot.input), q);
  if (
    !validBounds(settings.low, settings.high) ||
    (view.xScale && settings.low <= 0)
  )
    throw Error(
      "Enter increasing horizontal limits. Log limits must be positive.",
    );
  const low = unit.toBase(settings.low),
    high = unit.toBase(settings.high);
  if (
    !validBounds(low, high) ||
    low + (high - low) / 80 === low ||
    high - (high - low) / 80 === high ||
    (view.xScale && unit.fromBase(low) <= 0)
  )
    throw Error("Choose a range that can be sampled in this input unit.");
  const result: Plot = { ...plot, low, high, view: structuredClone(view) };
  if (settings.view === null) delete result.view;
  if (extras.length) result.extraOutputs = [...extras];
  else delete result.extraOutputs;
  const colors = Object.entries(plot.lineColors ?? {}).filter(([id]) =>
    plotOutputs(result).includes(id),
  );
  if (colors.length) result.lineColors = Object.fromEntries(colors);
  else delete result.lineColors;
  const error = measurementSeries(page, result)?.error;
  if (error) throw Error(error);
  return result;
}
