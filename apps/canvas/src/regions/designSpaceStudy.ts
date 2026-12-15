import { stressWitnesses, type DesignStress } from "./designStress.ts";
import type { Page, Plot } from "./document.ts";
import {
  type DesignSpace,
  type DesignSpaceResult,
  designCheckAt,
  designSpaceDimensions,
  designSpaceOptions,
  evaluateDesignSpace,
  evaluateProblemBaseline,
  projectDesignCase,
} from "./designSpace.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { designGridIssue } from "./designSpaceInputs.ts";
import { diagnoseDesign } from "./designDiagnosis.ts";
import {
  designProblem,
  exploreDesigns,
  stressNeighbors,
  validateFilters,
  type DesignExplorerFilters,
} from "./designExplorer.ts";
import {
  compareDesignPoints,
  summarizeDesignSelection,
} from "./designPointComparison.ts";
import { refinement } from "./designRefinement.ts";
import { evaluateDesignUncertainty } from "./designUncertainty.ts";
import { proposeValue } from "./exploration.ts";
import { surfaceStudyOptions, defaultSurfaceStudy } from "./surfaceStudy.ts";
import { scaledResponsePlot } from "./responsePlot.ts";

export {
  designExplorerHelp,
  designSpaceHelp,
  designSpaceSchema,
} from "./designSpaceSchema.ts";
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
export type DesignPreview = Readonly<{
  index?: number;
  caseIndex?: number | "all";
}>;

export function inspectEngineeringProblem(
  page: Page,
  item: EngineeringProblem,
  filters: DesignExplorerFilters = {},
  offset = 0,
  limit = 25,
) {
  const { id, name, space } = item;
  return {
    savedProblem: { id, name },
    ...inspectDesignExplorer(
      page,
      space,
      problemFilters(item, filters),
      offset,
      limit,
    ),
  };
}

export function problemFilters(
  item: EngineeringProblem,
  filters: DesignExplorerFilters,
) {
  const { space } = item;
  return {
    caseIndex:
      filters.caseIndex === undefined
        ? space.focus?.caseIndex
        : filters.caseIndex,
    limits: filters.limits === undefined ? item.limits : filters.limits,
  };
}

/** A problem can outgrow a synchronous grid. Keep the current operating
 * point available and distinguish an unrun grid from zero matches. */
export function inspectDesignExplorer(
  page: Page,
  space: DesignSpace,
  filters: DesignExplorerFilters,
  offset: number,
  limit: number,
) {
  const problem = designProblem(page, space);
  const baseline = evaluateProblemBaseline(page, space);
  const gridIssue = designGridIssue(space);
  if (gridIssue)
    return {
      problem,
      baseline,
      ...validateFilters(problem, filters),
      gridIssue,
    };
  const result = evaluateDesignSpace(page, space);
  return describeExploration(
    problem,
    baseline,
    result,
    filters,
    offset,
    limit,
    space,
  );
}

export function describeExploration(
  problem: ReturnType<typeof designProblem>,
  baseline: ReturnType<typeof evaluateProblemBaseline>,
  result: DesignSpaceResult,
  filters: DesignExplorerFilters,
  offset: number,
  limit: number,
  view: Pick<DesignSpace, "selected" | "reference" | "selection">,
  origins?: readonly string[],
  plan?: DesignStress,
) {
  const space = {
    ...problem.space,
    selected: view.selected,
    reference: view.reference,
    selection: view.selection,
  };
  const {
    caseIndex,
    ranked,
    frontier,
    nearMisses,
    points,
    goals,
    variables,
    ...counts
  } = exploreDesigns(problem, result, filters);
  const selected =
    space.selected ??
    (origins ? ranked[0] : undefined) ??
    result.ranked[0] ??
    nearMisses[0] ??
    0;
  const row = (index: number) => {
    const { inputs, pass, scores, worstCases } = result.points[index];
    return {
      index,
      ...(origins && { origin: origins[index] }),
      inputs,
      scores: points[index].scores,
      pass: points[index].pass,
      passesAll: pass,
      ...(caseIndex < 0 ? {} : { allScores: scores }),
      worstCases,
    };
  };
  const portion = (indices: readonly number[]) => ({
    items: indices.slice(offset, offset + limit).map(row),
    pagination: {
      offset,
      limit,
      total: indices.length,
      hasMore: offset + limit < indices.length,
    },
  });
  return {
    problem,
    baseline,
    caseIndex,
    limits: filters.limits ?? {},
    summary: { ...counts, matched: ranked.length, frontier: frontier.length },
    cases: result.cases,
    failures: result.failures,
    sensitivity: result.sensitivity,
    goals,
    variables,
    ...(origins && {
      samples: portion(points.map((p) => p.index)),
      boundary: portion(
        points
          .filter((p) => origins[p.index] === "boundary")
          .map((p) => p.index),
      ),
    }),
    matches: portion(ranked),
    frontier: portion(frontier),
    nearMisses: portion(nearMisses),
    group: portion(space.selection ?? []),
    selected: {
      ...row(selected),
      matches: ranked.includes(selected),
      cases: result.points[selected].cases,
      ...(result.points[selected].stress && {
        stress: result.points[selected].stress,
        ...(plan && {
          witnesses: stressWitnesses(plan, result.points[selected]),
        }),
        neighbors: stressNeighbors(result, { points, ranked }, selected),
      }),
    },
    reference: space.reference === undefined ? null : row(space.reference),
    comparison: compareDesignPoints(space, result, selected),
    diagnosis: diagnoseDesign(space, result, selected),
  };
}

export function validateDesignPreview(
  study: DesignSpace,
  preview: DesignPreview,
) {
  if (
    !preview ||
    typeof preview !== "object" ||
    Array.isArray(preview) ||
    Object.keys(preview).some((key) => key !== "index" && key !== "caseIndex")
  )
    throw Error("Provide a design preview with index or caseIndex.");
  const { index, caseIndex } = preview;
  if (
    index !== undefined &&
    (!Number.isSafeInteger(index) ||
      index < 0 ||
      index >= study.variables.reduce((n, v) => n * v.steps, 1))
  )
    throw Error("Choose a preview point in this design grid.");
  if (
    caseIndex !== undefined &&
    caseIndex !== "all" &&
    (!Number.isInteger(caseIndex) ||
      caseIndex < 0 ||
      caseIndex > study.cases.length)
  )
    throw Error("Choose an existing case index or all.");
  return { index, caseIndex };
}

export function inspectDesignSpace(
  page: Page,
  study: DesignSpace,
  offset = 0,
  limit = 25,
  preview: DesignPreview = {},
) {
  const { index, caseIndex } = validateDesignPreview(study, preview);
  // Evaluate the unchanged study so a preview never masks invalid saved settings.
  const result = evaluateDesignSpace(page, study);
  const { points, ranked, frontier, sensitivity, cases, failures } = result;
  const heldIndex = study.selected ?? ranked[0] ?? 0;
  const space = index === undefined ? study : { ...study, selected: index };
  const focus = points[index ?? heldIndex];
  const scope = caseIndex ?? study.focus?.caseIndex ?? "all";
  const trial = scope === "all" ? -1 : scope;
  const check = study.focus?.check;
  const overlay = (point: (typeof points)[number]) =>
    check === undefined ? {} : { check: designCheckAt(point, trial, check) };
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
    scores,
    worstCases,
  }: (typeof points)[number]) => ({
    index,
    pass,
    value,
    score,
    inputs,
    worstCase,
    scores,
    worstCases,
  });
  const failed = points.filter((p) => p.pass === false).length;
  const summary = {
    total: points.length,
    passed: ranked.length,
    failed,
    unresolved: points.length - ranked.length - failed,
  };
  const selection = summarizeDesignSelection(space, result);
  const scopedCounts = (counts: typeof summary & { cases: typeof cases }) => {
    const { passed, failed, unresolved } =
      scope === "all" ? counts : counts.cases[scope];
    return { total: counts.total, passed, failed, unresolved };
  };
  return {
    summary,
    probe: {
      heldIndex,
      index: focus.index,
      caseIndex: scope,
      pass: scope === "all" ? focus.pass : focus.cases[scope].pass,
      ...overlay(focus),
      summary: scopedCounts({ ...summary, cases }),
      selection: selection ? scopedCounts(selection) : null,
      vsHeld:
        heldIndex === focus.index
          ? null
          : compareDesignPoints(
              { ...space, reference: heldIndex },
              result,
              focus.index,
            ),
    },
    sensitivity,
    cases,
    failures,
    selected: space.selected === undefined ? null : points[space.selected],
    best: ranked.length ? points[ranked[0]] : null,
    items: points.slice(offset, offset + limit).map((p) => ({
      ...compact(p),
      ...overlay(p),
    })),
    ranked: ranked.slice(offset, offset + limit).map((i) => compact(points[i])),
    frontier: frontier
      .slice(offset, offset + limit)
      .map((i) => compact(points[i])),
    frontierPagination: pagination(frontier.length),
    ...(space.objectives?.length && space.cases.length
      ? {
          caseFrontiers: cases.map(({ name }, i) => {
            const trial = projectDesignCase(space, result, i);
            return {
              name,
              pagination: pagination(trial.frontier.length),
              items: trial.frontier
                .slice(offset, offset + limit)
                .map((index) => ({
                  index,
                  scores: trial.points[index].scores,
                  passesAll: points[index].pass,
                })),
            };
          }),
        }
      : {}),
    comparison: compareDesignPoints(space, result, focus.index),
    selection,
    diagnosis: diagnoseDesign(space, result, focus.index),
    uncertainty: evaluateDesignUncertainty(page, space, focus),
    refinements: {
      adaptive: refinement(space, result),
      local: refinement(space, result, true),
    },
    pagination: pagination(points.length),
    rankedPagination: pagination(ranked.length),
  };
}
