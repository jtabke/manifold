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

const id = { type: "string", minLength: 1 };
const number = { type: "number" };
export const designSpaceSchema = {
  type: "object",
  additionalProperties: false,
  required: ["variables", "objective", "requirements", "cases"],
  properties: {
    variables: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "low", "high", "steps"],
        properties: {
          id,
          low: number,
          high: number,
          steps: { type: "integer", minimum: 2 },
        },
      },
    },
    objective: {
      type: "object",
      additionalProperties: false,
      required: ["id", "mode"],
      properties: {
        id,
        mode: { enum: ["min", "max", "target"] },
        target: number,
      },
    },
    requirements: { type: "array", uniqueItems: true, items: id },
    cases: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "inputs"],
        properties: {
          name: id,
          inputs: {
            type: "object",
            minProperties: 1,
            additionalProperties: number,
          },
        },
      },
    },
    dimensions: { type: "object", additionalProperties: id },
    selected: { type: "integer", minimum: 0 },
  },
};
export const designSpaceHelp =
  "Use inspect_canvas with investigation:plotID to discover designOptions, suggested.space and saved space. setDesignSpace {plot,space} replaces only this search (null removes it). Choose variables [{id,low,high,steps}] with inclusive bounds, requirements [constraint IDs] ([] means no checks), objective {id,mode:min|max|target,target?}, cases [{name,inputs:{inputID:number}}] for fixed-input overrides in addition to nominal. All values are physical base units, base = displayed * scale + offset. Other worksheet inputs stay fixed. Omit dimensions on setup to capture units. selected is an optional zero-based grid index, first variable fastest. Use offset and limit for space.items and space.ranked. Rank by worst objective (absolute error for target) across cases. Only points passing all cases with resolved objective are eligible. keepDesignPoint {plot,index,name} rechecks the grid index and saves only variable assignments as a new scenario. Search covers sampled points only, never certifies an interval.";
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
