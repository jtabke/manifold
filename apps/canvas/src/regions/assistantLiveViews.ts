import {
  linkSearch,
  probeSearch,
  resolveSearchPanel,
  searchCoordinates,
  sharedSearchInputs,
} from "./searchPanel.ts";
import { branchDeltas } from "./branchDeltas.ts";
import {
  analyzeBudgetBreakdown,
  evaluateArchitectureMatrix,
  evaluateCrossoverSweep,
} from "./architectureTrade.ts";
import { evaluateMissionProfile } from "./missionProfile.ts";
import { evaluateBlueprint } from "./parametricBlueprint.ts";
import { evaluateCatalogSynthesizer } from "./catalogSynthesizer.ts";
import { evaluateExternalNodeStatus } from "./externalCompute.ts";
import {
  discoverCsvHardwareCatalogs,
  evaluateHardwareCatalog,
  type HardwareOption,
} from "./componentCatalog.ts";
import { solveParetoFrontier } from "./frontierSolver.ts";
import { findInverseLevers } from "./inverseLevers.ts";
import { createLiveSolver } from "./liveDesign.ts";
import { runMonteCarloYield, type MonteCarloOptions } from "./monteCarlo.ts";
import {
  analyzeCaseMargins,
  computeCanvasPareto,
  computeComponentSwaps,
  computeSensitivityTornado,
  computeToleranceAudit,
  optimizeAllVariables,
} from "./searchAnalysis.ts";
import type { Page } from "./document.ts";
import { inspectSelection } from "./canvasInspector.ts";
import { project } from "./worksheetProjection.ts";
import { liveTable, type LiveTable } from "./liveTable.ts";
import { visualData, type CustomVisualSpec } from "./customVisual.ts";
import {
  type LiveView,
  liveViewReferences,
  remapLiveView,
} from "./liveView.ts";

/** Resolve references only. Panel IDs, labels, filter literals and formulas are data. */
export function resolveLiveView(
  raw: unknown,
  target: (id: string) => string,
): LiveView {
  // The document checks the complete schema after resolving the IDs.
  try {
    return remapLiveView(raw as LiveView, target);
  } catch (error) {
    if (error instanceof TypeError)
      throw Error("Check the view panels, queries and selection.");
    throw error;
  }
}

export function liveViews(page: Page) {
  return page.regions.flatMap(({ id, liveView }) =>
    liveView ? [{ id, view: liveView }] : [],
  );
}

/** Keep every selected row in the review without repeating a source UUID
 * thousands of times in both sides of a proposal. */
export function reviewLiveView(entry: { id: string; view: LiveView } | null) {
  if (!entry) return null;
  const { selection, ...view } = entry.view;
  const bySource = new Map<string, number[]>();
  for (const { id, row } of selection ?? []) {
    const rows = bySource.get(id) ?? [];
    rows.push(row);
    bySource.set(id, rows);
  }
  return {
    id: entry.id,
    view,
    selectionBySource: Array.from(bySource, ([id, rows]) => ({ id, rows })),
  };
}

export function summarizeLiveView(id: string, view: LiveView) {
  return {
    id,
    title: view.title,
    panelCount: view.panels.length,
    selectedCount: view.selection?.length ?? 0,
    sourceIds: liveViewReferences(view),
  };
}

function storedView(page: Page, id: string) {
  const view = page.regions.find((r) => r.id === id)?.liveView;
  if (!view)
    throw Error("Choose a live view ID from inspect_canvas.liveViews.");
  return view;
}

/** Resolve against the guarded staging page. Even an aggregate with thousands
 * of source rows needs only its result index in a proposal. */
export function selectLiveRow(
  page: Page,
  id: string,
  panelId: string | undefined,
  row: unknown,
): LiveView {
  const { selection: _selection, ...view } = storedView(page, id);
  if (row === null && panelId === undefined) return view;
  const panel = view.panels.find((p) => p.id === panelId);
  if (
    !panel ||
    !("query" in panel) ||
    !Number.isSafeInteger(row) ||
    Number(row) < 1
  )
    throw Error(
      "Choose a data panel and one-based result row, or clear the selection with row:null and no panel.",
    );
  const item = liveTable(page, panel.query).rows[Number(row) - 1];
  if (!item) throw Error("Choose an existing result row.");
  return { ...view, selection: item.sources };
}

export function replaceLiveView(
  page: Page,
  id: string,
  view: LiveView,
  preserve: unknown,
) {
  if (preserve !== undefined && typeof preserve !== "boolean")
    throw Error("Choose true or false for preserveSelection.");
  if (!preserve) return view;
  if (Object.hasOwn(view, "selection"))
    throw Error("Omit selection when using preserveSelection.");
  const { selection } = storedView(page, id);
  return selection ? { ...view, selection } : view;
}

/** A query can return a row that only some of a visual's layers can draw. */
function inspectLayers(table: LiveTable, spec: CustomVisualSpec, row: unknown) {
  try {
    return {
      layers: visualData(table, spec).map(({ layer, data }) => ({
        mark: layer.mark,
        includedRows: data.length,
        skippedRows: table.rows.length - data.length,
        ...(row === undefined
          ? {}
          : { includesRow: data.some((item) => item.row + 1 === row) }),
      })),
    };
  } catch (error) {
    return { unavailable: (error as Error).message };
  }
}

/** Read one requested projection. Listing the canvas never evaluates tables. */
export function inspectLiveView(
  page: Page,
  id: string,
  panelId: string | undefined,
  row: unknown,
  offset: number,
  limit: number,
  coordinates?: unknown,
  sharedInputs?: unknown,
  levers?: boolean,
  analysis?: boolean,
  tolerancePct?: number,
  frontier?: true | { xAxis?: string; budget?: number },
  catalog?: true | { options?: HardwareOption[]; optimizeContinuous?: boolean },
  monteCarlo?: true | MonteCarloOptions,
) {
  const saved = storedView(page, id);
  const { selection = [], ...view } = saved;
  const pagination = (total: number) => ({
    offset,
    limit,
    total,
    hasMore: offset + limit < total,
  });
  const base = {
    ...summarizeLiveView(id, saved),
    view,
    selection: {
      items: selection.slice(offset, offset + limit),
      pagination: pagination(selection.length),
    },
  };
  if (
    panelId === undefined &&
    row === undefined &&
    coordinates === undefined &&
    sharedInputs === undefined &&
    levers === undefined &&
    analysis === undefined &&
    tolerancePct === undefined &&
    frontier === undefined &&
    catalog === undefined &&
    monteCarlo === undefined
  )
    return base;
  const panel = view.panels.find((p) => p.id === panelId);
  if (!panel) throw Error("Choose a panel ID from the live view.");
  if (coordinates !== undefined && sharedInputs !== undefined)
    throw Error("Choose either coordinates or sharedInputs, not both.");
  if (
    (coordinates !== undefined ||
      sharedInputs !== undefined ||
      levers ||
      analysis ||
      tolerancePct !== undefined ||
      frontier !== undefined ||
      catalog !== undefined ||
      monteCarlo !== undefined) &&
    panel.kind !== "search"
  )
    throw Error(
      "Choose a search panel to probe coordinates, shared inputs, levers, analysis, frontier, catalog or monteCarlo.",
    );
  if (!("query" in panel)) {
    if (row !== undefined) throw Error("Choose a data panel to inspect a row.");
    if (panel.kind === "search") {
      const {
        problem,
        entry,
        status,
        issue,
        live: original,
      } = resolveSearchPanel(page, panel);
      let live = original;
      let sharedMatch:
        | { matchedIds: string[]; displayedIds: string[]; partial: boolean }
        | undefined;
      if (coordinates !== undefined) {
        if (!problem || !original)
          throw Error(issue ?? "This search is unavailable.");
        live = probeSearch(problem, original, entry?.view, coordinates);
      } else if (sharedInputs !== undefined) {
        if (!problem || !original)
          throw Error(issue ?? "This search is unavailable.");
        const linked = linkSearch(problem, original, entry?.view, sharedInputs);
        live = linked.live;
        sharedMatch = {
          matchedIds: linked.matchedIds,
          displayedIds: linked.displayedIds,
          partial: linked.partial,
        };
      }
      const parentProblem =
        problem && entry?.view?.parent?.problem
          ? page.problems?.find((p) => p.id === entry.view!.parent!.problem)
          : undefined;
      const deltas =
        problem && parentProblem && parentProblem.id !== problem.id
          ? branchDeltas(page, parentProblem, problem)
          : undefined;
      let inverseLevers;
      if (levers) {
        if (!problem || !live)
          throw Error(issue ?? "This search is unavailable.");
        inverseLevers = findInverseLevers(page, problem, live).map(
          ({ branchEdit: _edit, ...rest }) => rest,
        );
      }
      let searchAnalysis;
      if (analysis || tolerancePct !== undefined) {
        if (!problem || !live)
          throw Error(issue ?? "This search is unavailable.");
        const solver = createLiveSolver(page, problem, live.stress);
        const solved = solver(live);
        const caseMargins = analyzeCaseMargins(
          page,
          problem,
          live,
          solved.point,
        );
        const tornado = computeSensitivityTornado(
          page,
          problem,
          live,
          solved,
        ).map(({ branchEdit: _edit, ...rest }) => rest);
        const pareto = computeCanvasPareto(
          page,
          problem,
          live,
          [],
          solved.point,
        );
        const swaps = computeComponentSwaps(page, problem, live, solved).map(
          ({ branchEdit: _edit, ...rest }) => rest,
        );
        const optimize = optimizeAllVariables(page, problem, live);
        const toleranceAudit =
          tolerancePct !== undefined
            ? computeToleranceAudit(page, problem, live, tolerancePct)
            : undefined;
        const budgetBreakdown = analyzeBudgetBreakdown(page, problem, live);
        searchAnalysis = {
          caseMargins,
          tornado,
          pareto,
          swaps,
          optimize,
          ...(budgetBreakdown && { budgetBreakdown }),
          ...(toleranceAudit && { toleranceAudit }),
        };
      }
      let frontierResult;
      if (frontier !== undefined) {
        if (!problem || !live)
          throw Error(issue ?? "This search is unavailable.");
        frontierResult = solveParetoFrontier(
          page,
          problem,
          live,
          frontier === true ? undefined : frontier,
        );
      }
      let catalogResult;
      if (catalog !== undefined) {
        if (!problem || !live)
          throw Error(issue ?? "This search is unavailable.");
        const opts =
          catalog === true
            ? discoverCsvHardwareCatalogs(page, problem)
            : catalog.options?.length
              ? catalog.options
              : discoverCsvHardwareCatalogs(page, problem);
        catalogResult = opts.length
          ? evaluateHardwareCatalog(
              page,
              problem,
              live,
              opts,
              catalog === true ? true : (catalog.optimizeContinuous ?? true),
            ).map(({ branchEdit: _edit, ...rest }) => rest)
          : [];
      }
      let monteCarloResult;
      if (monteCarlo !== undefined) {
        if (!problem || !live)
          throw Error(issue ?? "This search is unavailable.");
        monteCarloResult = runMonteCarloYield(
          page,
          problem,
          live,
          monteCarlo === true ? {} : monteCarlo,
        );
      }
      return {
        ...base,
        panel: panel.id,
        search: {
          problem: panel.source,
          status,
          ...(problem &&
            live && {
              coordinates: searchCoordinates(problem, live, entry?.view),
              sharedInputs: sharedSearchInputs(problem, live),
            }),
          ...(sharedMatch && { sharedMatch }),
          ...(deltas && deltas.length > 0 && { deltas }),
          ...(inverseLevers !== undefined && { levers: inverseLevers }),
          ...(searchAnalysis !== undefined && { analysis: searchAnalysis }),
          ...(frontierResult !== undefined && { frontier: frontierResult }),
          ...(catalogResult !== undefined && { catalog: catalogResult }),
          ...(monteCarloResult !== undefined && {
            monteCarlo: monteCarloResult,
          }),
          ...(issue && { issue }),
          ...(entry && { entry }),
        },
        ...(live &&
          problem && {
            inspect: {
              tool: "inspect_canvas",
              args: {
                designExplorer: { problem: problem.id, live, discovery: true },
              },
            },
          }),
      };
    }
    if (panel.kind === "crossover") {
      try {
        return {
          ...base,
          panel: panel.id,
          crossover: evaluateCrossoverSweep(page, panel.crossover),
        };
      } catch (error) {
        return {
          ...base,
          panel: panel.id,
          unavailable: (error as Error).message,
        };
      }
    }
    if (panel.kind === "matrix") {
      try {
        return {
          ...base,
          panel: panel.id,
          matrix: evaluateArchitectureMatrix(page, panel.matrix),
        };
      } catch (error) {
        return {
          ...base,
          panel: panel.id,
          unavailable: (error as Error).message,
        };
      }
    }
    if (panel.kind === "mission") {
      try {
        const evaluated = evaluateMissionProfile(page, panel.mission);
        const { samples: _samples, stateSpace, ...missionSummary } = evaluated;
        return {
          ...base,
          panel: panel.id,
          mission: {
            ...missionSummary,
            ...(stateSpace
              ? {
                  stateSpace: {
                    states: stateSpace.states,
                    phases: stateSpace.phases,
                  },
                }
              : {}),
          },
        };
      } catch (error) {
        return {
          ...base,
          panel: panel.id,
          unavailable: (error as Error).message,
        };
      }
    }
    if (panel.kind === "blueprint") {
      try {
        return {
          ...base,
          panel: panel.id,
          blueprint: evaluateBlueprint(page, panel.blueprint),
        };
      } catch (error) {
        return {
          ...base,
          panel: panel.id,
          unavailable: (error as Error).message,
        };
      }
    }
    if (panel.kind === "synthesizer") {
      try {
        return {
          ...base,
          panel: panel.id,
          synthesizer: evaluateCatalogSynthesizer(page, panel.synthesizer),
        };
      } catch (error) {
        return {
          ...base,
          panel: panel.id,
          unavailable: (error as Error).message,
        };
      }
    }
    if (panel.kind === "external") {
      const projection = project(page);
      const status = evaluateExternalNodeStatus(
        page,
        panel.external,
        projection,
      );
      const symbolFor = (regionId: string) =>
        projection.statements.get(regionId)?.name ?? regionId;
      return {
        ...base,
        panel: panel.id,
        external: {
          adapterId: panel.external.adapterId,
          adapterVersion: panel.external.adapterVersion,
          status: status.state,
          currentKey: status.currentKey,
          missingInputs: [...status.missingInputs],
          resolvedInputs: { ...status.resolvedInputs },
          inputBindings: Object.fromEntries(
            Object.entries(panel.external.inputBindings).map(
              ([port, regionId]) => [
                port,
                { regionId, symbol: symbolFor(regionId) },
              ],
            ),
          ),
          outputBindings: Object.fromEntries(
            Object.entries(panel.external.outputBindings).map(
              ([port, regionId]) => [
                port,
                { regionId, symbol: symbolFor(regionId) },
              ],
            ),
          ),
          ...(panel.external.options
            ? { options: panel.external.options }
            : {}),
          ...(panel.external.cachedReceipt
            ? { cachedReceipt: panel.external.cachedReceipt }
            : {}),
          executionRequiresHumanApproval: true,
        },
      };
    }
    if (panel.kind === "value") {
      const projection = project(page);
      const source = inspectSelection(page, projection, panel.source)?.source;
      return {
        ...base,
        panel: panel.id,
        value: source ?? {
          id: panel.source,
          text: projection.texts[panel.source] ?? null,
        },
      };
    }
    return {
      ...base,
      panel: panel.id,
      inspect:
        panel.kind === "plot"
          ? { tool: "inspect_plot", args: { id: panel.source } }
          : panel.kind === "goal"
            ? { tool: "inspect_canvas", args: { goal: { plot: panel.source } } }
            : { tool: "inspect_canvas", args: { investigation: panel.source } },
    };
  }
  if (row !== undefined && (!Number.isSafeInteger(row) || Number(row) < 1))
    throw Error("Choose a one-based result row.");
  let table;
  try {
    table = liveTable(page, panel.query);
  } catch (error) {
    return { ...base, panel: panel.id, unavailable: (error as Error).message };
  }
  const { headers, units, rows } = table;
  const result = {
    ...base,
    panel: panel.id,
    headers,
    units,
    ...(panel.kind === "custom"
      ? { visual: inspectLayers(table, panel.visual, row) }
      : {}),
  };
  if (row !== undefined) {
    const item = rows[Number(row) - 1];
    if (!item) throw Error("Choose an existing result row.");
    return {
      ...result,
      row,
      values: item.values,
      sources: item.sources.slice(offset, offset + limit),
      pagination: pagination(item.sources.length),
    };
  }
  const selected = new Map<string, Set<number>>();
  for (const s of selection) {
    const set = selected.get(s.id) ?? new Set<number>();
    set.add(s.row);
    selected.set(s.id, set);
  }
  return {
    ...result,
    items: rows
      .slice(offset, offset + limit)
      .map(({ values, sources }, index) => ({
        row: offset + index + 1,
        values,
        selected: sources.some((s) => selected.get(s.id)?.has(s.row)),
        sourceCount: sources.length,
        sources: sources.slice(0, limit),
      })),
    pagination: pagination(rows.length),
  };
}
