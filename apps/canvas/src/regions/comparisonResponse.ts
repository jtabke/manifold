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
export function createResponseView() {
  const read = worksheetProjection.createSweepView();
  const compare = worksheetProjection.createSweepView();
  return (
    page: Page,
    plot: Plot,
    contexts: [string] | [string, string],
    proposal?: Page,
    pinned?: Plot,
    accepted?: number,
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
    const raw = read(page, spec, contexts);
    const axis =
      responseQuantity(current, plot.output) ??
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
    if (
      proposal &&
      match &&
      candidate &&
      comparable &&
      values.length &&
      current !== candidate
    ) {
      const retained = plotOutputs(match);
      const projected = compare(proposal, spec, [proposal.active]);
      for (const line of projected) {
        const id = outputs[line.index];
        const base = series.find(
          (s) => s.index === line.index && s.context === page.active,
        );
        if (
          !base ||
          !retained.includes(id) ||
          !sameResponseUnits(axis, line.unit)
        )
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
  };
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
