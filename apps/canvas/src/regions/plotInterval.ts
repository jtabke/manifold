import { unitLabel } from "../notebook/math.ts";
import type { Page, Plot } from "./document.ts";
import {
  plotOutputs,
  responseQuantity,
  sameResponseUnits,
  scaledResponsePlot,
} from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project, sweep } from "./worksheetProjection.ts";

function finite(n: number | undefined) {
  return n !== undefined && Number.isFinite(n) ? n : null;
}
function difference(a: number | null, b: number | null) {
  return a === null || b === null ? null : finite(b - a);
}

/** A and B are actual samples. No interpolation, differentiation or new worksheet rows. */
export function plotInterval(page: Page, plot: Plot, from: number, to: number) {
  if (
    ![from, to].every((i) => Number.isInteger(i) && i >= 0 && i <= 80) ||
    from === to
  )
    throw Error("Choose two distinct sample indices from 0 to 80.");
  const p = project(page),
    input = responseQuantity(p, plot.input);
  if (!input)
    throw Error("Resolve the plotted input before comparing samples.");
  const xUnit = worksheetInputUnit(p.statements.get(plot.input), input);
  const { low, high } = scaledResponsePlot(page, plot);
  const outputs = plotOutputs(plot);
  const lines = sweep(page, {
    input: plot.input,
    outputs,
    low,
    high,
    logX: !!plot.view?.xScale,
  });
  const grid = lines.find((line) => line.points.length)?.points;
  if (!grid?.[from] || !grid[to])
    throw Error("This plot has no comparable samples.");
  const a = finite(xUnit.fromBase(grid[from].x)),
    b = finite(xUnit.fromBase(grid[to].x)),
    delta = difference(a, b);
  if (a === null || b === null || !delta)
    throw Error("Choose two representable horizontal values.");
  return {
    from,
    to,
    input: { a, b, delta, unit: xUnit.label },
    outputs: lines.map((line, i) => {
      const index = plot.view?.layout || plot.view?.designs ? i : 0,
        id = outputs[index],
        output = outputs[i];
      const axis = responseQuantity(p, id) ?? lines[index].unit;
      const pref =
        axis &&
        preferredWorksheetUnit(
          axis,
          page.regions.find((r) => r.id === id)?.displayUnit,
        );
      const y = (k: number) => {
        const n = line.points[k]?.y;
        return n === undefined || !sameResponseUnits(axis, line.unit)
          ? null
          : finite(pref?.fromBase(axis?.absolute ? n + 273.15 : n) ?? n);
      };
      const a = y(from),
        b = y(to),
        dy = difference(a, b);
      return {
        output,
        unit: pref?.label ?? (axis ? unitLabel(axis) : ""),
        a,
        b,
        delta: dy,
        slope: dy === null ? null : finite(dy / delta),
      };
    }),
  };
}
