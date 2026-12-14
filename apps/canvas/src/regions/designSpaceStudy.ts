import type { Page, Plot } from "./document.ts";
import {
  type DesignSpace,
  designSpaceDimensions,
  designSpaceOptions,
  evaluateDesignSpace,
} from "./designSpace.ts";
import { proposeValue } from "./exploration.ts";
import { surfaceStudyOptions, defaultSurfaceStudy } from "./surfaceStudy.ts";
import { scaledResponsePlot } from "./responsePlot.ts";

export { designSpaceHelp, designSpaceSchema } from "./designSpaceSchema.ts";
export function suggestDesignSpace(
  page: Page,
  plot: Plot,
): DesignSpace | undefined {
  const opts = designSpaceOptions(page);
  const first = opts.inputs.find((i) => i.id === plot.input);
  if (!first || !opts.outputs.some((o) => o.id === plot.output)) return;
  const s = plot.study?.surface ?? defaultSurfaceStudy(page, plot);
  const { low, high } = scaledResponsePlot(page, plot);
  const second =
    s && opts.inputs.some((i) => i.id === s.input)
      ? s.input
      : surfaceStudyOptions(page, plot).find((a) =>
          opts.inputs.some((i) => i.id === a.id),
        )?.id;
  const variables: DesignSpace["variables"] = [
    {
      id: first.id,
      low: s?.xRange[0] ?? low,
      high: s?.xRange[1] ?? high,
      steps: 25,
    },
  ];
  if (second && s && second === s.input)
    variables.push({
      id: second,
      low: s.yRange[0],
      high: s.yRange[1],
      steps: 25,
    });
  const space: DesignSpace = {
    variables,
    requirements: opts.requirements.map((r) => r.id),
    objective: { id: plot.output, mode: "max" },
    cases: [],
  };
  return { ...space, dimensions: designSpaceDimensions(page, space) };
}
export function designAssignments(
  page: Page,
  space: DesignSpace,
  index: number,
) {
  const point = evaluateDesignSpace(page, space).points[index];
  if (!Number.isInteger(index) || !point?.pass)
    throw Error(
      "Choose a resolved design that passes the selected requirements in every case.",
    );
  return Object.entries(point.inputs).map(([region, value]) => ({
    region,
    text: proposeValue(page, region, value).text,
  }));
}
export function inspectDesignSpace(
  page: Page,
  space: DesignSpace,
  offset = 0,
  limit = 25,
) {
  const { points, ranked, sensitivity, cases, failures } = evaluateDesignSpace(
    page,
    space,
  );
  const pagination = (total: number) => ({
    offset,
    limit,
    total,
    hasMore: offset + limit < total,
  });
  const compact = ({
    index,
    pass,
    value,
    score,
    inputs,
    worstCase,
  }: (typeof points)[number]) => ({
    index,
    pass,
    value,
    score,
    inputs,
    worstCase,
  });
  const failed = points.filter((p) => p.pass === false).length;
  return {
    summary: {
      total: points.length,
      passed: ranked.length,
      failed,
      unresolved: points.length - ranked.length - failed,
    },
    sensitivity,
    cases,
    failures,
    selected: space.selected === undefined ? null : points[space.selected],
    best: ranked.length ? points[ranked[0]] : null,
    items: points.slice(offset, offset + limit).map(compact),
    ranked: ranked.slice(offset, offset + limit).map((i) => compact(points[i])),
    pagination: pagination(points.length),
    rankedPagination: pagination(ranked.length),
  };
}
