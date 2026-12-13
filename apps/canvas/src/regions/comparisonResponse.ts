import type { Page, Plot } from "./document.ts";
import {
  plotOutputs,
  responseQuantity,
  sameResponseUnits,
  scaledResponsePlot,
} from "./responsePlot.ts";
import { project, worksheetProjection } from "./worksheetProjection.ts";

type Series = ReturnType<
  ReturnType<typeof worksheetProjection.createSweepView>
>;

export type ProposedLine = Series[number] & {
  id: string;
  x: number;
  y?: number;
  changedLimit: boolean;
};

/** The two sweeps use the same grid, in base units. Separate mounted caches
 * keep an unaccepted page from evicting the live sweep on every pointer move. */
export function createResponsePanels() {
  const read = worksheetProjection.createSweepView();
  const compare = worksheetProjection.createSweepView();
  return (
    page: Page,
    plot: Plot,
    contexts: [string] | [string, string],
    proposal?: Page,
    pinned?: Plot,
    accepted?: number,
    stacked = plot.view?.layout === "stacked",
  ) => {
    const outputs = plotOutputs(plot);
    const current = project(page);
    const input = responseQuantity(current, plot.input);
    const match = proposal?.plots.find(
      (p) => p.id === plot.id && p.input === plot.input,
    );
    const candidate = match && proposal && project(proposal);
    const nextInput = candidate && responseQuantity(candidate, plot.input);
    const comparable = nextInput && sameResponseUnits(input, nextInput);
    const domain =
      pinned ??
      scaledResponsePlot(page, plot, contexts, [
        accepted,
        comparable ? nextInput.value : undefined,
      ]);
    const spec = {
      input: plot.input,
      outputs,
      logX: plot.view?.xScale === "log",
      low: domain.low,
      high: domain.high,
    };
    // Sample every output together, then give each stacked panel a local
    // series index and its own axis. Adding a panel costs no extra solves.
    function panels(lines: Series) {
      if (!stacked) return [lines];
      const result = outputs.map((): Series[number][] => []);
      for (const line of lines) result[line.index].push({ ...line, index: 0 });
      return result;
    }
    const rows = panels(read(page, spec, contexts));
    const projected =
      proposal && candidate && comparable && current !== candidate
        ? panels(compare(proposal, spec, [proposal.active]))
        : undefined;
    const retained = new Set(match && plotOutputs(match));
    return rows.map((raw, panel) => {
      const axis =
        responseQuantity(current, outputs[panel]) ??
        raw.find((s) => s.index === 0 && s.unit)?.unit;
      const series = raw.filter(
        (line) =>
          sameResponseUnits(axis, line.unit) &&
          sameResponseUnits(
            input,
            responseQuantity(project(page, line.context), plot.input),
          ),
      );
      const overlays: ProposedLine[] = [];
      const values = series.flatMap((s) =>
        s.points.flatMap((pt) =>
          [pt.y, pt.limit].filter(
            (v): v is number => v !== undefined && Number.isFinite(v),
          ),
        ),
      );
      if (projected && candidate && nextInput && values.length) {
        for (const line of projected[panel]) {
          const id = outputs[stacked ? panel : line.index];
          const base = series.find(
            (s) => s.index === line.index && s.context === page.active,
          );
          if (!base || !retained.has(id) || !sameResponseUnits(axis, line.unit))
            continue;
          const design = responseQuantity(candidate, id);
          const changedLimit = line.points.some(
            (pt, i) => pt.limit !== base.points[i]?.limit,
          );
          if (
            !changedLimit &&
            input?.value === nextInput.value &&
            responseQuantity(current, id)?.value === design?.value &&
            !line.points.some((pt, i) => pt.y !== base.points[i]?.y)
          )
            continue;
          const y =
            design &&
            sameResponseUnits(axis, design) &&
            Number.isFinite(design.value) &&
            nextInput.value >= domain.low &&
            nextInput.value <= domain.high
              ? design.absolute
                ? design.value - 273.15
                : design.value
              : undefined;
          if (y !== undefined) values.push(y);
          for (const pt of line.points) {
            if (pt.y !== undefined && Number.isFinite(pt.y)) values.push(pt.y);
            if (pt.limit !== undefined && Number.isFinite(pt.limit))
              values.push(pt.limit);
          }
          overlays.push({ ...line, id, x: nextInput.value, y, changedLimit });
        }
      }
      return { domain, axis, series, values, overlays };
    });
  };
}

export function createResponseView() {
  const panels = createResponsePanels();
  return (
    page: Page,
    plot: Plot,
    contexts: [string] | [string, string],
    proposal?: Page,
    pinned?: Plot,
    accepted?: number,
  ) => panels(page, plot, contexts, proposal, pinned, accepted, false)[0];
}

export function responsePath(
  points: Series[number]["points"],
  field: "y" | "limit",
  x: (n: number) => number,
  y: (n: number) => number,
) {
  let open = false;
  return points
    .map((pt) => {
      const n = pt[field];
      if (n === undefined || !Number.isFinite(n)) {
        open = false;
        return "";
      }
      const segment = `${open ? "L" : "M"}${x(pt.x)},${y(n)}`;
      open = true;
      return segment;
    })
    .join(" ");
}
