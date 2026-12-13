import { same, type Quantity } from "../notebook/math.ts";
import { ancestors, project, type Projection } from "./worksheetProjection.ts";
import type { Page, Plot } from "./document.ts";

/** Only the original inline legend needs a row budget. Larger selections
 * automatically use the scrollable linked renderer with the same data. */
export const INLINE_RESPONSE_LINES = 4;
export function linkedRenderer(plot: Plot) {
  return (
    !!plot.view || (plot.extraOutputs?.length ?? 0) >= INLINE_RESPONSE_LINES
  );
}
export const plotOutputs = (plot: Pick<Plot, "output" | "extraOutputs">) => [
  plot.output,
  ...(plot.extraOutputs ?? []),
];

export function responseQuantity(p: Projection, id: string) {
  const s = p.statements.get(id);
  return s && !p.errors.has(id) ? p.solved.values.get(s.name) : undefined;
}

export function sameResponseUnits(a?: Quantity, b?: Quantity) {
  return (
    !!a &&
    !!b &&
    same(a.dimension, b.dimension) &&
    !!a.absolute === !!b.absolute
  );
}

export function canAddResponseOutput(
  p: Projection,
  plot: Pick<Plot, "input" | "output">,
  id: string,
) {
  return (
    id !== plot.output &&
    p.kinds[id] === "equation" &&
    ancestors(p, id).includes(plot.input) &&
    sameResponseUnits(responseQuantity(p, plot.output), responseQuantity(p, id))
  );
}

/** Keep the authored domain as a minimum. Zoom out only when a design point leaves it. */
export function includeResponseInputs<T extends Pick<Plot, "low" | "high">>(
  plot: T,
  values: readonly (number | undefined)[],
): T {
  let { low, high } = plot;
  for (const value of values) {
    if (value === undefined || !Number.isFinite(value)) continue;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const pad = (high - low) * 0.08;
  if (low < plot.low && Number.isFinite(low - pad)) low -= pad;
  if (high > plot.high && Number.isFinite(high + pad)) high += pad;
  return low === plot.low && high === plot.high ? plot : { ...plot, low, high };
}

export function scaledResponsePlot(
  page: Page,
  plot: Plot,
  contexts = [page.active],
  extra: readonly (number | undefined)[] = [],
) {
  if (plot.view) return plot;
  const active = responseQuantity(project(page), plot.input);
  return includeResponseInputs(plot, [
    active?.value,
    ...extra,
    ...contexts
      .filter((context) => context !== page.active)
      .map((context) => {
        const quantity = responseQuantity(project(page, context), plot.input);
        return sameResponseUnits(active, quantity)
          ? quantity?.value
          : undefined;
      }),
  ]);
}

// Shared by line styling, the native color picker, and agent inspection.
export const RESPONSE_COLORS = ["#c5a2f0", "#56d3be", "#f2b163", "#82b9fb"];
export const RESPONSE_COLOR_PATTERN = "^#[0-9a-fA-F]{6}$";
const responseColorPattern = new RegExp(RESPONSE_COLOR_PATTERN);
export const isResponseColor = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length === 7 &&
  responseColorPattern.test(value);

export function validPlotColors(
  plot: Pick<Plot, "output" | "extraOutputs">,
  value: unknown,
): value is Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const outputs = plotOutputs(plot);
  const entries = Object.entries(value);
  return (
    entries.length <= outputs.length &&
    entries.every(
      ([output, color]) => outputs.includes(output) && isResponseColor(color),
    )
  );
}
