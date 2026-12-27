/** Read-only canvas inspection, plot inspection, review diffs, and focused query builders. */
import { freeze, current } from "@manifold/foundation";
import { summarizeWorksheet } from "../agent.ts";
import { bindLiveWorkspace } from "../headless.ts";
import {
  layoutOptions,
  type AssistantCanvasPort,
} from "./assistantCanvasSchemas.ts";
import {
  fields,
  goalCoordinate,
  object,
  text,
  workspacePlan,
} from "./assistantCanvasEdits.ts";
import { inspectArchitecture } from "./architectureQuery.ts";
import { architectureRoutes } from "./designArchitecture.ts";
import { indexedBindingViews } from "./indexedBindings.ts";
import { indexedLinks } from "./indexedLinks.ts";
import {
  inspectLiveView,
  liveViews,
  reviewLiveView,
} from "./assistantLiveViews.ts";
import { solveSizingClosure } from "./sizingClosure.ts";
import { analyzeCausalLevers } from "./causalLevers.ts";
import {
  critiqueJointSolve,
  solveJointSystem,
  type JointSolveRequest,
} from "./jointSolver.ts";
import { calibrateModelToCsv } from "./modelCalibration.ts";
import { goalCurve, solveGoal } from "./goalSeek.ts";
import { goalChecks, goalPreview } from "./goalPreview.ts";
import {
  resolveInvestigation,
  savedInvestigations,
} from "./savedInvestigations.ts";
import {
  inspectEngineeringProblem,
  problemFilters,
  inspectDesignExplorer,
} from "./designSpaceStudy.ts";
import { resolveDesignSpace } from "./designSpaceEdits.ts";
import type { LiveSourceOptions } from "./liveDesignSource.ts";
import { inspectLiveDesign, inspectLiveSource } from "./liveDesignQuery.ts";
import type { LiveRequest } from "./liveDesign.ts";
import { inspectAdaptiveDesign } from "./adaptiveDesign.ts";
import {
  adaptiveBudgets,
  adaptiveQuery,
  type AdaptiveQuery,
} from "./adaptiveQuery.ts";
import { designSpaceOptions } from "./designSpace.ts";
import {
  validateProblemDefinition,
  designGridIssue,
} from "./designSpaceInputs.ts";
import { inspectDiscoveries } from "./savedDiscovery.ts";
import {
  designPlotHost,
  suggestWorksheetSpace,
} from "./designExplorerSetup.ts";
import type { Study } from "./investigations.ts";
import { dashboardConnections } from "./dashboardConnections.ts";
import { sameJson } from "./immutableJson.ts";
import type { Page, Plot, RegionSession } from "./document.ts";
import { drawings } from "./drawing.ts";
import { referenceImages, overlappingDrawingIds } from "./referenceImages.ts";
import { derivations, staleSourcesForDerivation } from "./derivations.ts";
import { summarizeObjectMarkups } from "./objectRegistry.ts";
import { plotDetails, plotMath } from "./plotMath.ts";
import { plotInterval } from "./plotInterval.ts";
import { canStackOutput, plotSettings } from "./plotView.ts";
import { csvChart, csvBinRows } from "./csvVisualization.ts";
import { scenarioSeries } from "./scenarioSeries.ts";
import { responseMark } from "./visualization.ts";
import { measurementOptions, measurementSeries } from "./plotMeasurements.ts";
import { unitLabel } from "../notebook/math.ts";
import { completions, previewEquation } from "./worksheetAuthoring.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import {
  modelBoundary,
  modelChecks,
  modelParent,
  worksheetMemberId,
} from "./models.ts";
import { exteriorNeedsSource, exteriorSource } from "./modelExteriorView.ts";
import { positions } from "./pageLayout.ts";
import { readCsv } from "./dataSources.ts";
import { project, sweep } from "./worksheetProjection.ts";
import {
  INLINE_RESPONSE_LINES,
  RESPONSE_COLORS,
  plotOutputs,
  responseQuantity,
  sameResponseUnits,
  scaledResponsePlot,
} from "./responsePlot.ts";
import { ANALYSIS_RENDERER } from "./modelAnalysis.ts";
import { samplingReference } from "./samplingPlans.ts";

export function paginationOf(offset: number, limit: number, total: number) {
  return {
    offset,
    limit,
    total,
    hasMore: offset + limit < total,
  };
}

export function portionOf<T>(
  values: readonly T[],
  offset: number,
  limit: number,
) {
  return {
    items: values.slice(offset, offset + limit),
    pagination: paginationOf(offset, limit, values.length),
  };
}

function optionalBoolean(value: unknown, message: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw Error(message);
  return value;
}

function optionalStringIds(
  value: unknown,
  message: string,
  bounds?: { min: number; max: number },
): string[] | undefined {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    (bounds && (value.length < bounds.min || value.length > bounds.max)) ||
    value.some((id) => typeof id !== "string" || !id.trim())
  )
    throw Error(message);
  return value;
}

export function inspectCanvas(session: RegionSession) {
  const page = session.state;
  const worksheetModels = (page.models ?? []).map((model) => {
    const { id, name, members, inputs, outputs, presentation } = model;
    const exterior = presentation?.exterior ?? { kind: "interface" };
    const { inside, requiredInputs, requiredOutputs } = modelBoundary(
      page,
      members,
      session.artifacts,
    );
    const p = project(page);
    return {
      id,
      name,
      parent: modelParent(page, id) ?? null,
      ...(model.componentOrigin && { componentOrigin: model.componentOrigin }),
      members,
      inputs,
      outputs,
      ...(model.variants?.length && {
        variants: model.variants.map(
          ({ id: vid, name: vname, description }) => ({
            id: vid,
            name: vname,
            ...(description ? { description } : {}),
          }),
        ),
        activeVariant: model.activeVariant ?? null,
      }),
      folded: !!presentation?.folded,
      primaryOutput: presentation?.primaryOutput ?? outputs[0] ?? null,
      appearance: {
        exterior,
        sourceAvailable: exteriorNeedsSource(exterior.kind)
          ? !!exteriorSource(page, model)
          : null,
        primaryOutput: presentation?.primaryOutput ?? null,
        exploreInput: presentation?.exploreInput ?? null,
        icon: presentation?.icon ?? null,
        shape: presentation?.shape ?? null,
      },
      requiredInputs,
      requiredOutputs,
      unresolvedIds: [...inside].filter((key) => p.errors.has(key)),
      checks: modelChecks(page, model),
    };
  });
  const datasets = new Map(
    page.regions.flatMap((r) => (r.data ? [[r.id, r.data] as const] : [])),
  );
  const measurements = new Map(
    page.regions.flatMap(({ id, source }) => {
      if (!source) return [];
      const data = datasets.get(source.dataset);
      if (!data) return [];
      return [
        [
          id,
          {
            dataset: source.dataset,
            row: source.row + 1,
            column: readCsv(data).headers[source.column],
            raw: source.raw,
            unit: source.unit || "1",
          },
        ] as const,
      ];
    }),
  );
  return freeze({
    documentId: session.document.id,
    coordinates: "canvas/world pixels",
    scenarios: page.contexts.map((c) => ({
      id: c.id,
      label: c.label,
      active: c.id === page.active,
    })),
    objects: [
      ...Object.entries(positions(page)).map(([id, at]) => ({
        id,
        at,
        ...(measurements.has(id) ? { measurement: measurements.get(id) } : {}),
      })),
      ...worksheetModels.map(({ id }) => ({
        id,
        at: page.layout[id] ?? { x: 120, y: 140 },
      })),
      ...[...session.document.views.entries()].map(([id, view]) => ({
        id,
        object: view.reference.item,
        reference: view.reference,
        renderer: view.renderer,
        at: { x: view.x, y: view.y },
      })),
      ...session.artifacts.flatMap((artifact) => [
        {
          id: artifact.id,
          at: artifact.at,
          width: artifact.width,
          height: artifact.height,
        },
        ...(artifact.views || []),
      ]),
      ...session.scene.tools.map((tool) => ({
        id: tool.id,
        at: tool.at,
        width: tool.width,
        height: tool.height,
      })),
      ...referenceImages(session.document).map((entry) => ({
        id: entry.id,
        at: { x: entry.view.x, y: entry.view.y },
        width: entry.image.width,
        height: entry.image.height,
      })),
    ],
    drawings: drawings(session.document).map(({ id, view, mark }) => ({
      id,
      view: view.id,
      mark,
    })),
    referenceImages: referenceImages(session.document).map((entry) => ({
      id: entry.id,
      view: entry.view.id,
      assetId: entry.image.assetId,
      name: entry.image.name,
      mimeType: entry.image.mimeType,
      naturalWidth: entry.image.naturalWidth,
      naturalHeight: entry.image.naturalHeight,
      width: entry.image.width,
      height: entry.image.height,
      at: { x: entry.view.x, y: entry.view.y },
      opacity: entry.image.opacity ?? 1,
      locked: !!entry.image.locked,
      lens: entry.image.lens ?? "source",
      ...(entry.image.note ? { note: entry.image.note } : {}),
      attachedStrokeCount: entry.image.strokes?.length ?? 0,
      attachedLabels: (entry.image.strokes ?? [])
        .map((s) => s.label)
        .filter((l): l is string => !!l),
      overlappingDrawings: overlappingDrawingIds(session.document, entry),
    })),
    derivations: derivations(session.document).map((entry) => {
      const staleSources = staleSourcesForDerivation(session.document, entry);
      return {
        id: entry.id,
        intent: entry.derivation.intent,
        ...(entry.derivation.summary
          ? { summary: entry.derivation.summary }
          : {}),
        sources: entry.derivation.sources.map((s) => s.sourceId),
        targets: entry.derivation.targets,
        isStale: staleSources.length > 0,
        staleSources: staleSources.map(({ sourceId, reason }) => ({
          sourceId,
          reason,
        })),
      };
    }),
    objectMarkups: summarizeObjectMarkups(session),
    plots: page.plots,
    worksheetModels,
    analyses: [...session.document.views.entries()]
      .filter(([, view]) => view.renderer === ANALYSIS_RENDERER)
      .map(([id, view]) => ({
        id,
        object: view.reference.item,
        label: session.document.items.get(view.reference.item)?.label,
        baselineDefinition: current(session.document, view.reference.item)
          ?.body,
        alternative: view.alternative,
      })),
    artifacts: session.artifacts.map(
      ({ id, input, output, low, high, renderer, views }) => ({
        id,
        input,
        output,
        low,
        high,
        renderer,
        views,
      }),
    ),
    scene: session.scene,
  });
}

// Return the selection once on its driver. Group keys can include long text.
export function describeLinks(page: Page, id: string) {
  const { ids, driver, active } = indexedLinks(page.regions, id);
  return {
    ids,
    ...(driver ? { driver } : {}),
    ...(driver === id && active ? { selection: active.selection } : {}),
  };
}

export function describeBindings(page: Page, id: string) {
  const bindings = indexedBindingViews(page, id);
  if (!bindings.length) return {};
  return {
    bindings: bindings.map((binding) => ({
      ...binding,
      status:
        binding.error || binding.result?.error || binding.result?.value === null
          ? "error"
          : binding.result
            ? "ready"
            : "pending",
    })),
  };
}

// Keep named investigations on their own paged channel. The remaining
// plot configuration is round-trippable through setInvestigation.
export function studyConfiguration(study: Study | null) {
  if (!study || !("investigations" in study)) return study;
  const { investigations, ...configuration } = study;
  return Object.keys(configuration).length ? configuration : null;
}

export function plotConfiguration(page: Page, plot: Plot) {
  const p = project(page);
  const input = responseQuantity(p, plot.input);
  const output = responseQuantity(p, plot.output);
  const displayUnit = page.regions.find(
    (r) => r.id === plot.output,
  )?.displayUnit;
  const source = plot.view?.measurements;
  return {
    settings: plotSettings(page, plot),
    display: plot.view?.designs ? "designs" : "response",
    fixedRange: !!plot.view,
    inputUnit: input
      ? worksheetInputUnit(p.statements.get(plot.input), input).label
      : null,
    outputUnit: output
      ? (preferredWorksheetUnit(output, displayUnit)?.label ??
        unitLabel(output))
      : null,
    ...(source
      ? {
          datasetName: page.regions.find((r) => r.id === source.dataset)?.data
            ?.name,
        }
      : {}),
  };
}

export function inspectGoal(
  page: Page,
  raw: unknown,
  offset: number,
  limit: number,
) {
  const request = object(raw);
  fields(request, ["plot", "target", "near"]);
  const id = text(request.plot);
  const plot = page.plots.find((candidate) => candidate.id === id);
  if (!plot) throw Error("Choose a live worksheet plot.");
  if (request.target === undefined && request.near !== undefined)
    throw Error("Choose an output target before selecting an input branch.");
  const { samples, ...axes } = goalCurve(page, plot);
  const info = {
    plot: id,
    input: plot.input,
    output: plot.output,
    low: plot.low,
    high: plot.high,
    currentChecks: goalChecks(page, plot),
    ...axes,
    coordinates: "base",
  };
  if (request.target === undefined)
    return {
      ...info,
      samples: samples.slice(offset, offset + limit),
      pagination: paginationOf(offset, limit, samples.length),
    };
  const target = goalCoordinate(request.target);
  const near =
    request.near === undefined ? axes.currentX : goalCoordinate(request.near);
  const { solutions } = solveGoal(page, plot, target, near);
  return {
    ...info,
    target,
    near,
    solutions: solutions.slice(offset, offset + limit),
    previewChecks: solutions.length
      ? goalChecks(goalPreview(page, plot, solutions[0]), plot)
      : null,
    pagination: paginationOf(offset, limit, solutions.length),
    suggestedEdit: solutions.length
      ? { operation: "applyGoal", plot: id, target, near: solutions[0].x }
      : null,
  };
}

export function inspectLiveViewQuery(
  page: Page,
  raw: unknown,
  offset: number,
  limit: number,
) {
  const request = object(raw);
  fields(request, [
    "id",
    "panel",
    "row",
    "coordinates",
    "sharedInputs",
    "levers",
    "analysis",
    "tolerancePct",
    "frontier",
    "catalog",
    "monteCarlo",
  ]);
  const levers = optionalBoolean(
    request.levers,
    "Use true or false for liveView.levers.",
  );
  const analysis = optionalBoolean(
    request.analysis,
    "Use true or false for liveView.analysis.",
  );
  if (
    request.tolerancePct !== undefined &&
    (typeof request.tolerancePct !== "number" ||
      !Number.isFinite(request.tolerancePct))
  )
    throw Error("Use a finite percentage for liveView.tolerancePct.");
  let frontierArg: true | { xAxis?: string; budget?: number } | undefined;
  if (request.frontier !== undefined) {
    if (request.frontier === true) frontierArg = true;
    else if (request.frontier === false) frontierArg = undefined;
    else {
      const f = object(request.frontier);
      fields(f, ["xAxis", "budget"]);
      if (f.xAxis !== undefined && typeof f.xAxis !== "string")
        throw Error("Use a string axis ID for liveView.frontier.xAxis.");
      if (f.budget !== undefined && typeof f.budget !== "number")
        throw Error("Use an integer budget for liveView.frontier.budget.");
      frontierArg = { xAxis: f.xAxis, budget: f.budget };
    }
  }
  let catalogArg:
    | true
    | {
        options?: {
          id: string;
          name: string;
          overrides: Record<string, number>;
        }[];
        optimizeContinuous?: boolean;
      }
    | undefined;
  if (request.catalog !== undefined) {
    if (request.catalog === true) catalogArg = true;
    else if (request.catalog === false) catalogArg = undefined;
    else {
      const c = object(request.catalog);
      fields(c, ["options", "optimizeContinuous"]);
      const optimizeContinuous = optionalBoolean(
        c.optimizeContinuous,
        "Use true or false for liveView.catalog.optimizeContinuous.",
      );
      if (c.options !== undefined && !Array.isArray(c.options))
        throw Error(
          "Provide an array of hardware options for liveView.catalog.options.",
        );
      const parsedOptions = c.options?.map(
        (rawOption: unknown, idx: number) => {
          const item = object(rawOption);
          fields(item, ["id", "name", "overrides"]);
          const overrides = object(item.overrides);
          const clean: Record<string, number> = {};
          for (const [k, v] of Object.entries(overrides)) {
            if (typeof v !== "number" || !Number.isFinite(v))
              throw Error(`Provide a finite number for override ${k}.`);
            clean[k] = v;
          }
          return {
            id: item.id === undefined ? `opt-${idx + 1}` : text(item.id),
            name: text(item.name),
            overrides: clean,
          };
        },
      );
      catalogArg = {
        options: parsedOptions,
        optimizeContinuous,
      };
    }
  }
  let monteCarloArg:
    | true
    | {
        samples?: number;
        sigmaPct?: number;
        seed?: number;
        robustOptimize?: boolean;
      }
    | undefined;
  if (request.monteCarlo !== undefined) {
    if (request.monteCarlo === true) monteCarloArg = true;
    else if (request.monteCarlo === false) monteCarloArg = undefined;
    else {
      const mc = object(request.monteCarlo);
      fields(mc, ["samples", "sigmaPct", "seed", "robustOptimize"]);
      if (mc.samples !== undefined && typeof mc.samples !== "number")
        throw Error("Use an integer for liveView.monteCarlo.samples.");
      if (mc.sigmaPct !== undefined && typeof mc.sigmaPct !== "number")
        throw Error("Use a finite number for liveView.monteCarlo.sigmaPct.");
      if (mc.seed !== undefined && typeof mc.seed !== "number")
        throw Error("Use an integer for liveView.monteCarlo.seed.");
      const robustOptimize = optionalBoolean(
        mc.robustOptimize,
        "Use true or false for liveView.monteCarlo.robustOptimize.",
      );
      monteCarloArg = {
        samples: mc.samples,
        sigmaPct: mc.sigmaPct,
        seed: mc.seed,
        robustOptimize,
      };
    }
  }
  return inspectLiveView(
    page,
    text(request.id),
    request.panel === undefined ? undefined : text(request.panel),
    request.row,
    offset,
    limit,
    request.coordinates,
    request.sharedInputs,
    levers,
    analysis,
    request.tolerancePct,
    frontierArg,
    catalogArg,
    monteCarloArg,
  );
}

export function inspectSizingClosureQuery(page: Page, raw: unknown) {
  const request = object(raw);
  fields(request, [
    "inputId",
    "targetId",
    "tolerance",
    "maxIterations",
    "damping",
  ]);
  if (request.tolerance !== undefined && typeof request.tolerance !== "number")
    throw Error("Use a numeric tolerance for sizingClosure.");
  if (
    request.maxIterations !== undefined &&
    typeof request.maxIterations !== "number"
  )
    throw Error("Use an integer maxIterations for sizingClosure.");
  if (request.damping !== undefined && typeof request.damping !== "number")
    throw Error("Use a numeric damping factor for sizingClosure.");
  return solveSizingClosure(page, {
    inputId: text(request.inputId),
    targetId: text(request.targetId),
    tolerance: request.tolerance,
    maxIterations: request.maxIterations,
    damping: request.damping,
  });
}

export function inspectCausalLeversQuery(page: Page, raw: unknown) {
  const request = object(raw);
  fields(request, ["target", "targetValue", "limit", "allScenarios"]);
  if (
    request.targetValue !== undefined &&
    (typeof request.targetValue !== "number" ||
      !Number.isFinite(request.targetValue))
  )
    throw Error("Use a finite number for causalLevers.targetValue.");
  if (
    request.limit !== undefined &&
    (typeof request.limit !== "number" ||
      !Number.isInteger(request.limit) ||
      request.limit < 1 ||
      request.limit > 12)
  )
    throw Error("Use an integer 1–12 for causalLevers.limit.");
  const allScenarios = optionalBoolean(
    request.allScenarios,
    "Use true or false for causalLevers.allScenarios.",
  );
  return analyzeCausalLevers(page, {
    target: text(request.target),
    ...(request.targetValue !== undefined
      ? { targetValue: request.targetValue }
      : {}),
    ...(request.limit !== undefined ? { limit: request.limit } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
  });
}

export function inspectJointSolveQuery(page: Page, raw: unknown) {
  if (raw === true) return solveJointSystem(page, {});
  const request = object(raw);
  fields(request, [
    "inputIds",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
    "boundsScale",
    "bounds",
    "multistart",
    "seed",
    "allowNonDecisionInputs",
  ]);
  const inputIds = optionalStringIds(
    request.inputIds,
    "Provide an array of valid input region IDs for jointSolve.inputIds.",
  );
  const includeGeometry = optionalBoolean(
    request.includeGeometry,
    "Use true or false for jointSolve.includeGeometry.",
  );
  const includeTransient = optionalBoolean(
    request.includeTransient,
    "Use true or false for jointSolve.includeTransient.",
  );
  const allScenarios = optionalBoolean(
    request.allScenarios,
    "Use true or false for jointSolve.allScenarios.",
  );
  if (
    request.boundsScale !== undefined &&
    (typeof request.boundsScale !== "number" ||
      !Number.isFinite(request.boundsScale))
  )
    throw Error("Use a finite number for jointSolve.boundsScale.");
  let bounds: Record<string, [number, number]> | undefined;
  if (request.bounds !== undefined) {
    const rawBounds = object(request.bounds);
    bounds = {};
    for (const [k, v] of Object.entries(rawBounds)) {
      if (
        !Array.isArray(v) ||
        v.length !== 2 ||
        typeof v[0] !== "number" ||
        typeof v[1] !== "number" ||
        !Number.isFinite(v[0]) ||
        !Number.isFinite(v[1]) ||
        v[0] >= v[1]
      )
        throw Error(
          `Use an increasing [min, max] numeric pair for jointSolve.bounds.${k}.`,
        );
      bounds[k] = [v[0], v[1]];
    }
  }
  const allowNonDecisionInputs = optionalBoolean(
    request.allowNonDecisionInputs,
    "Use true or false for jointSolve.allowNonDecisionInputs.",
  );
  if (
    request.multistart !== undefined &&
    typeof request.multistart !== "boolean" &&
    (!Number.isInteger(request.multistart) ||
      (request.multistart as number) < 0 ||
      (request.multistart as number) > 24)
  ) {
    throw Error(
      "Use a boolean or integer between 0 and 24 for jointSolve.multistart.",
    );
  }
  if (
    request.seed !== undefined &&
    (!Number.isInteger(request.seed) ||
      (request.seed as number) < 0 ||
      (request.seed as number) > 1_000_000)
  ) {
    throw Error(
      "Use a non-negative integer up to 1,000,000 for jointSolve.seed.",
    );
  }
  const solveRequest: JointSolveRequest = {
    ...(inputIds !== undefined ? { inputIds } : {}),
    ...(includeGeometry !== undefined ? { includeGeometry } : {}),
    ...(includeTransient !== undefined ? { includeTransient } : {}),
    ...(allScenarios !== undefined ? { allScenarios } : {}),
    ...(request.boundsScale !== undefined
      ? { boundsScale: request.boundsScale }
      : {}),
    ...(bounds ? { bounds } : {}),
    ...(request.multistart !== undefined
      ? { multistart: request.multistart as boolean | number }
      : {}),
    ...(request.seed !== undefined ? { seed: request.seed as number } : {}),
    ...(allowNonDecisionInputs !== undefined ? { allowNonDecisionInputs } : {}),
  };
  const solved = solveJointSystem(page, solveRequest);
  return {
    ...solved,
    critique: critiqueJointSolve(page, solveRequest, solved),
  };
}

export function inspectCalibrateQuery(page: Page, raw: unknown) {
  const request = object(raw);
  fields(request, [
    "datasetId",
    "xColumn",
    "yColumn",
    "inputId",
    "outputId",
    "fitInputIds",
  ]);
  const validCol = (v: unknown, name: string): number | string => {
    if (typeof v === "number" && Number.isInteger(v) && v >= 0) return v;
    if (typeof v === "string" && v.trim()) return v;
    throw Error(
      `Use a zero-based column index or header string for calibrate.${name}.`,
    );
  };
  const fitInputIds = optionalStringIds(
    request.fitInputIds,
    "Provide 1–4 valid region IDs for calibrate.fitInputIds.",
    { min: 1, max: 4 },
  );
  return calibrateModelToCsv(page, {
    datasetId: text(request.datasetId),
    xColumn: validCol(request.xColumn, "xColumn"),
    yColumn: validCol(request.yColumn, "yColumn"),
    inputId: text(request.inputId),
    outputId: text(request.outputId),
    ...(fitInputIds !== undefined ? { fitInputIds } : {}),
  });
}

export function inspectExplorerQuery(
  page: Page,
  request: Record<string, unknown>,
  offset: number,
  limit: number,
) {
  if (Object.hasOwn(request, "options")) {
    fields(request, ["options"]);
    const designOptions = designSpaceOptions(page);
    const source =
      request.options === true
        ? undefined
        : Array.isArray(request.options)
          ? request.options.map(text)
          : text(request.options);
    if (Array.isArray(source)) {
      const eligible = new Set(
        [...designOptions.outputs, ...designOptions.requirements].map(
          (item) => item.id,
        ),
      );
      if (
        !source.length ||
        new Set(source).size !== source.length ||
        source.some((id) => !eligible.has(id))
      )
        throw Error("Select distinct worksheet inputs, outputs or checks.");
    } else if (source && !designOptions.outputs.some((o) => o.id === source))
      throw Error(
        "Choose an available worksheet input or output to start a study.",
      );
    return {
      designOptions,
      suggested: {
        space: suggestWorksheetSpace(page, designOptions, source) ?? null,
      },
    };
  }
  if (Object.hasOwn(request, "live")) {
    const live =
      request.live === true ? true : (object(request.live) as LiveRequest);
    if (Object.hasOwn(request, "source")) {
      fields(request, ["source", "sourceOptions", "live", "discovery"]);
      return inspectLiveSource(
        page,
        text(request.source),
        request.sourceOptions as LiveSourceOptions | undefined,
        live,
        request.discovery,
      );
    }
    fields(request, ["problem", "live", "discovery"]);
    const problem = text(request.problem);
    const saved = page.problems?.find((item) => item.id === problem);
    if (!saved) throw Error("Choose a saved engineering problem.");
    return inspectLiveDesign(page, saved, live, request.discovery);
  }
  fields(request, [
    "plot",
    "problem",
    "space",
    "caseIndex",
    "limits",
    "adaptive",
  ]);
  if (
    ["plot", "problem", "space"].filter((key) => Object.hasOwn(request, key))
      .length !== 1
  )
    throw Error(
      "Provide exactly one problem ID, plot ID or proposed Design Space.",
    );
  const filters = {
    caseIndex: request.caseIndex as number | undefined,
    limits: request.limits as Record<string, number> | undefined,
  };
  const adaptive = Object.hasOwn(request, "adaptive")
    ? (object(request.adaptive) as AdaptiveQuery)
    : undefined;
  if (Object.hasOwn(request, "problem")) {
    const id = text(request.problem);
    const saved = page.problems?.find((item) => item.id === id);
    if (!saved) throw Error("Choose a saved engineering problem.");
    if (adaptive)
      return {
        savedProblem: { id, name: saved.name },
        ...inspectAdaptiveDesign(
          page,
          saved.space,
          adaptiveQuery(adaptive, saved.stress),
          problemFilters(saved, filters),
          offset,
          limit,
        ),
      };
    return inspectEngineeringProblem(page, saved, filters, offset, limit);
  }
  const plot = Object.hasOwn(request, "plot") ? text(request.plot) : undefined;
  if (adaptive && plot)
    throw Error("Use a named problem or a proposed space for adaptive search.");
  const space = plot
    ? page.plots.find((p) => p.id === plot)?.study?.space
    : resolveDesignSpace(request.space, text);
  if (!space)
    throw Error("Choose a saved plot study or provide Design Space settings.");
  return {
    ...(adaptive
      ? inspectAdaptiveDesign(
          page,
          space,
          adaptiveQuery(adaptive),
          filters,
          offset,
          limit,
        )
      : inspectDesignExplorer(page, space, filters, offset, limit)),
    ...(plot
      ? { plot }
      : { suggested: { plot: designPlotHost(page, space) ?? null } }),
  };
}

export function inspectArchitectureQuery(
  page: Page,
  raw: unknown,
  offset: number,
  limit: number,
) {
  const portion = <T>(values: readonly T[]) => portionOf(values, offset, limit);
  const result = inspectArchitecture(page, raw);
  const setup = result.options;
  if (setup) {
    return {
      ...result,
      options: {
        ...setup,
        synthesis: {
          targets: portion(setup.synthesis.targets),
          components: portion(setup.synthesis.components),
        },
        moves: portion(setup.moves),
        ports: portion(setup.ports),
        swaps: portion(setup.swaps),
        scenarios: portion(setup.scenarios),
      },
    };
  }
  if (result.combinations) {
    const combinations = result.combinations;
    return {
      ...result,
      combinations:
        "variables" in combinations
          ? { ...combinations, variables: portion(combinations.variables) }
          : {
              ...combinations,
              alternatives: portion(combinations.alternatives),
            },
    };
  }
  if (result.understanding) {
    const { nodes, groups, selectors, probe, ...rest } = result.understanding;
    return {
      ...result,
      understanding: {
        ...rest,
        nodes: portion(nodes),
        groups: portion(groups),
        selectors: portion(selectors),
        ...(probe
          ? { probe: { ...probe, selectors: portion(probe.selectors) } }
          : {}),
      },
    };
  }
  if (result.synthesis) {
    return {
      ...result,
      synthesis: {
        ...result.synthesis,
        candidates: portion(result.synthesis.candidates),
        rejected: portion(result.synthesis.rejected),
      },
    };
  }
  if (result.search) {
    return {
      ...result,
      search: {
        ...result.search,
        runs: portion(result.search.runs),
        frontier: portion(result.search.frontier),
      },
    };
  }
  return result;
}

export function inspectProblemsQuery(
  page: Page,
  offset: number,
  limit: number,
) {
  const { items, pagination } = portionOf(page.problems ?? [], offset, limit);
  return {
    pagination,
    items: items.map(({ investigations, ...item }) => {
      const investigationIds = investigations?.map((entry) => entry.id) ?? [];
      const discoveries = inspectDiscoveries(page, item);
      // A changed worksheet may leave a saved search unavailable. Return
      // the actual settings even then, so it can be repaired by ID.
      try {
        validateProblemDefinition(page, item.space);
        const gridIssue = designGridIssue(item.space);
        return {
          ...item,
          investigationIds,
          ...discoveries,
          status: "ready",
          ...adaptiveBudgets(item),
          ...(gridIssue ? { gridIssue } : {}),
        };
      } catch (error) {
        return {
          ...item,
          investigationIds,
          ...discoveries,
          status: "unavailable",
          issue: (error as Error).message,
        };
      }
    }),
  };
}

export function inspectSavedInvestigationsQuery(
  page: Page,
  offset: number,
  limit: number,
) {
  const { items, pagination } = portionOf(
    savedInvestigations(page),
    offset,
    limit,
  );
  return {
    pagination,
    items: items.map((item) => {
      const mode =
        "pair" in item.request
          ? "crossover"
          : "expansion" in item.request
            ? "assumptionDiscovery"
            : "from" in item.request
              ? "robustSearch"
              : "robustness";
      try {
        return {
          ...resolveInvestigation(page, item),
          mode,
          status: "ready",
        };
      } catch (error) {
        return {
          ...item,
          mode,
          status: "unavailable",
          issue: (error as Error).message,
        };
      }
    }),
  };
}

export function inspectCsvChartQuery(
  page: Page,
  datasetRaw: unknown,
  hasBin: boolean,
  binRaw: unknown,
  offset: number,
  limit: number,
) {
  const dataset = text(datasetRaw);
  const region = page.regions.find((r) => r.id === dataset);
  if (!region?.data || !region.csvView)
    throw Error("Choose an imported dataset with an active CSV chart.");
  const result = csvChart(region.data, region.csvView);
  let binRows;
  if (hasBin) {
    if (typeof binRaw !== "number")
      throw Error("Choose a zero-based bin index on the histogram.");
    binRows = {
      index: binRaw,
      ...portionOf(
        csvBinRows(region.data, region.csvView, binRaw),
        offset,
        limit,
      ),
    };
  }
  const paged = portionOf(result.items, offset, limit);
  const items = paged.items.map((item) =>
    typeof item.x === "string" && item.x.length > 160
      ? { ...item, x: item.x.slice(0, 160), labelTruncated: true }
      : item,
  );
  return {
    dataset,
    view: region.csvView,
    ...result,
    items,
    pagination: paged.pagination,
    ...(binRows ? { binRows } : {}),
  };
}

export function inspectAuthoringQuery(session: RegionSession, raw: unknown) {
  const request = object(raw);
  fields(request, ["id", "text", "caret"]);
  const draft = request.text;
  if (typeof draft !== "string" || draft.length > 1200 || !draft.trim())
    throw Error("Supply 1–1200 characters of worksheet source.");
  const caret = Object.hasOwn(request, "caret") ? request.caret : draft.length;
  if (
    typeof caret !== "number" ||
    !Number.isInteger(caret) ||
    caret < 0 ||
    caret > draft.length
  )
    throw Error("Choose a caret offset within the source.");
  let page = session.state;
  let id = "preview";
  if (Object.hasOwn(request, "id")) id = text(request.id);
  else {
    while (page.regions.some((r) => r.id === id)) id += "_";
    page = {
      ...page,
      regions: [...page.regions, { id, text: "", mathVersion: 3 }],
    };
  }
  const accepted = project(page);
  const preview = previewEquation(page, accepted, id, draft);
  return {
    text: preview?.text ?? draft,
    result: preview?.result,
    pass: preview?.pass,
    error: preview?.error,
    location: preview?.location,
    completion: completions(
      page,
      accepted,
      session.scene.groups,
      id,
      draft,
      caret,
    ),
  };
}

export function inspectTabViewsQuery(
  session: RegionSession,
  raw: unknown,
  objects: readonly { id: string }[],
  ids: ReadonlySet<string>,
  offset: number,
  limit: number,
  inspect?: AssistantCanvasPort["inspect"],
) {
  if (
    !Array.isArray(raw) ||
    raw.length < 1 ||
    raw.length > 2 ||
    new Set(raw).size !== raw.length
  )
    throw Error("Choose one or two distinct open canvas tabs.");
  const attention = inspect?.() as
    | { tabs?: Pick<import("./canvasTabs.ts").CanvasTabs, "items"> }
    | undefined;
  const tools = session.scene.tools;
  return raw.map((key) => {
    const tab = attention?.tabs?.items.find((t) => t.id === key);
    if (
      typeof key !== "string" ||
      !tab ||
      (tab.scope && !session.state.models?.some((m) => m.id === tab.scope))
    )
      throw Error("Choose an open canvas tab from attention.tabs.");
    if (tab.dashboard) {
      const dashboard = tab.dashboard.filter((id) =>
        session.state.models?.some((m) => m.id === id),
      );
      const connections = dashboardConnections(session.state, dashboard);
      return {
        id: tab.id,
        name: tab.name,
        dashboard,
        objectIds: dashboard.filter((id) => ids.has(id)),
        connections: connections.slice(offset, offset + limit),
        connectionPagination: paginationOf(offset, limit, connections.length),
      };
    }
    return {
      id: tab.id,
      name: tab.name,
      scope: tab.scope ?? null,
      camera: tab.camera,
      selected: tab.selected ?? null,
      selection: tab.selection,
      objectIds: objects
        .filter(
          ({ id }) =>
            modelParent(
              session.state,
              worksheetMemberId(id, session.artifacts, tools),
            ) === tab.scope,
        )
        .map(({ id }) => id),
    };
  });
}

export function inspectLayoutQuery(
  session: RegionSession,
  raw: unknown,
  snapshot: ReturnType<typeof inspectCanvas>,
  ids: ReadonlySet<string>,
  inspect?: AssistantCanvasPort["inspect"],
) {
  const request = object(raw);
  fields(request, Object.keys(layoutOptions));
  const plan = workspacePlan(session, request, inspect);
  const drawingViews = new Map(
    snapshot.drawings.map(({ id, view }) => [id, view]),
  );
  return {
    scope: plan.scope ?? null,
    width: plan.width,
    moveCount: Object.keys(plan.placements).length,
    items: plan.items.flatMap((item) => {
      const view = drawingViews.get(item.id);
      if (!ids.has(view ?? item.id)) return [];
      return [
        {
          ...item,
          ...(view ? { view } : {}),
          proposed: plan.placements[item.id] ?? null,
        },
      ];
    }),
  };
}

export function inspectPlot(session: RegionSession, args: unknown) {
  const value = object(args);
  fields(value, ["id", "offset", "limit", "compareSamples"]);
  const id = text(value.id);
  const plot = session.state.plots.find((plot) => plot.id === id);
  if (plot) {
    let interval;
    if (Object.hasOwn(value, "compareSamples")) {
      const selection = object(value.compareSamples);
      fields(selection, ["from", "to"]);
      interval = plotInterval(
        session.state,
        plot,
        selection.from as number,
        selection.to as number,
      );
    }
    const { offset = 0, limit = 20 } = value;
    if (
      typeof offset !== "number" ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      typeof limit !== "number" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw Error("Use a nonnegative whole offset and a limit of 1–100.");
    const portion = <T>(values: readonly T[]) =>
      portionOf(values, offset, limit);
    const workspace = bindLiveWorkspace(session);
    try {
      const page = session.state;
      const worksheet = summarizeWorksheet(workspace);
      const { low, high } = scaledResponsePlot(page, plot);
      const outputs = plotOutputs(plot);
      const math = plotMath(page, session.scene);
      const equationIds = math.equations.get(plot.id) ?? [];
      const samples = sweep(page, {
        input: plot.input,
        outputs,
        low,
        high,
        logX: plot.view?.xScale === "log",
      });
      const projection = project(page);
      const input = responseQuantity(projection, plot.input);
      const axis = responseQuantity(projection, plot.output) ?? samples[0].unit;
      const stacked = plot.view?.layout === "stacked" || !!plot.view?.designs;
      const axisLabel = (id: string, q: typeof axis) => {
        if (!q) return null;
        const label = page.regions.find((r) => r.id === id)?.displayUnit;
        return preferredWorksheetUnit(q, label)?.label ?? unitLabel(q);
      };
      const candidates = page.regions.flatMap(({ id }) => {
        if (!canStackOutput(projection, plot, id)) return [];
        const q = responseQuantity(projection, id);
        return [
          {
            id,
            name: projection.statements.get(id)?.name,
            axisUnit: axisLabel(id, q),
            sharedAxis: sameResponseUnits(axis, q),
          },
        ];
      });
      const measured = measurementSeries(page, plot);
      const series = outputs.map((outputId, index) => {
        const output = worksheet.regions.find(
          (region) => region.id === outputId,
        );
        const line = samples[index];
        const panelAxis = stacked
          ? (responseQuantity(projection, outputId) ?? line.unit)
          : axis;
        return {
          outputId,
          mark: responseMark(plot, outputId),
          output,
          colorOverride: plot.lineColors?.[outputId] ?? null,
          ...(outputs.length > 1
            ? {
                color:
                  plot.lineColors?.[outputId] ??
                  RESPONSE_COLORS[index % RESPONSE_COLORS.length],
              }
            : {}),
          panel: stacked ? index : 0,
          axisUnit: axisLabel(stacked ? outputId : plot.output, panelAxis),
          sampleUnit: line.unit ? unitLabel(line.unit) : null,
          visible: sameResponseUnits(panelAxis, line.unit),
          ...line,
        };
      });
      return freeze({
        documentId: session.document.id,
        id,
        status: "derived-not-checked",
        ...plotDetails(page, plot),
        math: {
          folded: !!plot.mathFolded,
          equationIds,
          hiddenIds: equationIds.filter((id) => math.folded.has(id)),
        },
        contextId: page.active,
        plot,
        ...plotConfiguration(page, plot),
        sampleInputUnit: input
          ? input.absolute
            ? "K"
            : unitLabel(input)
          : null,
        ...(interval ? { interval } : {}),
        outputOptions: portion(candidates),
        measurementOptions: portion(measurementOptions(page, plot)),
        ...(measured
          ? {
              measurements: {
                ...measured,
                points: measured.points.slice(offset, offset + limit),
                pagination: paginationOf(offset, limit, measured.points.length),
              },
            }
          : {}),
        range: { low, high },
        input: worksheet.regions.find((region) => region.id === plot.input),
        output: series[0].output,
        ...samples[0],
        ...(plot.view?.designs
          ? { scenarioSeries: portion(scenarioSeries(page, plot)) }
          : {}),
        // Preserve the original complete read contract for legacy plots, even
        // while the caller pages through independent measured data.
        ...(series.length > INLINE_RESPONSE_LINES
          ? {
              series: series.slice(offset, offset + limit),
              seriesPagination: paginationOf(offset, limit, series.length),
            }
          : { series }),
      });
    } finally {
      workspace.dispose();
    }
  }
  fields(value, ["id"]);
  const view = [...session.document.views.entries()]
    .map(([, view]) => view)
    .find(
      (view) =>
        view.renderer === ANALYSIS_RENDERER &&
        (view.id === id || view.reference.item === id),
    );
  const artifact = session.artifacts.find(
    (artifact) =>
      artifact.id === id || artifact.views?.some((view) => view.id === id),
  );
  if (!view && !artifact)
    throw Error(
      "Unknown plot. Discover plot or analysis IDs with inspect_canvas first.",
    );
  const result = view
    ? session.foundation.result(
        view.reference,
        view.alternative ? { alternative: view.alternative } : "baseline",
      )
    : session.foundation.result(
        samplingReference(
          session.document,
          artifact!.id,
          artifact!.compareContext || session.state.active,
        ),
        "baseline",
      );
  const receipt = "receipt" in result ? result.receipt : undefined;
  return freeze({
    documentId: session.document.id,
    id,
    status: result.status,
    ...("reason" in result ? { reason: result.reason } : {}),
    ...(artifact
      ? {
          input: artifact.input,
          output: artifact.output,
          low: artifact.low,
          high: artifact.high,
        }
      : {}),
    receipt: receipt ? { id: receipt.id, outcome: receipt.outcome } : null,
  });
}

export function canvasChanges(
  before: ReturnType<typeof inspectCanvas>,
  after: ReturnType<typeof inspectCanvas>,
  previous: RegionSession["state"],
  page: RegionSession["state"],
) {
  const changed = <T extends { id: string }>(
    a: readonly T[],
    b: readonly T[],
  ) => {
    const left = new Map(a.map((entry) => [entry.id, entry]));
    const right = new Map(b.map((entry) => [entry.id, entry]));
    return [...new Set([...left.keys(), ...right.keys()])].flatMap((id) =>
      sameJson(left.get(id), right.get(id))
        ? []
        : [{ id, before: left.get(id) ?? null, after: right.get(id) ?? null }],
    );
  };
  const investigations = (s: Page) =>
    s.regions.flatMap((r) =>
      r.csvStudy && r.data
        ? [{ id: r.id, name: r.data.name, study: r.csvStudy }]
        : [],
    );
  const indexedBindings = (state: Page) =>
    state.regions.flatMap(({ id, indexedBinding }) =>
      indexedBinding
        ? [
            {
              id,
              ...indexedBinding,
              source: state.regions.find((r) => r.id === indexedBinding.dataset)
                ?.indexedCsv?.name,
            },
          ]
        : [],
    );
  const indexedViews = (state: Page) =>
    state.regions.flatMap(
      ({
        id,
        indexedCsv,
        indexedView,
        indexedAnalysis,
        indexedLink,
        indexedSelection,
      }) =>
        indexedCsv
          ? [
              {
                id,
                name: indexedCsv.name,
                view: indexedView ?? null,
                ...(indexedAnalysis ? { analysis: indexedAnalysis } : {}),
                ...(indexedLink || indexedSelection
                  ? { links: describeLinks(state, id) }
                  : {}),
                ...(indexedView
                  ? {
                      xHeader: indexedCsv.headers[indexedView.x],
                      yHeader: indexedCsv.headers[indexedView.y],
                    }
                  : {}),
              },
            ]
          : [],
    );
  const csvViews = (state: Page) =>
    state.regions.flatMap(({ id, data, csvView }) =>
      data
        ? [
            {
              id,
              name: data.name,
              headers: readCsv(data).headers,
              view: csvView ?? null,
            },
          ]
        : [],
    );
  // Promoting the active alternative can leave every displayed value unchanged.
  // Include the underlying Original edits so review distinguishes it from selection.
  const replacements: string[] = [];
  if (previous.active !== "original" && page.active === "original") {
    const old = project(previous, "original"),
      next = project(page);
    for (const { id } of page.regions) {
      if (next.kinds[id] === "quantity" && old.texts[id] !== next.texts[id])
        replacements.push(next.texts[id]);
    }
  }
  return freeze({
    scenarios: changed(before.scenarios, after.scenarios).map((change) => {
      const routes = change.after ? architectureRoutes(page, change.id) : [];
      return {
        ...(change.id === "original" && replacements.length
          ? { replacements }
          : {}),
        ...change,
        ...(routes.length ? { routes } : {}),
        ...(!change.before || routes.length
          ? {
              assignments: page.contexts.find((c) => c.id === change.id)
                ?.overrides,
            }
          : {}),
      };
    }),
    liveViews: changed(liveViews(previous), liveViews(page)).map(
      ({ id, before, after }) => ({
        id,
        before: reviewLiveView(before),
        after: reviewLiveView(after),
      }),
    ),
    problems: changed(previous.problems ?? [], page.problems ?? []),
    investigations: changed(investigations(previous), investigations(page)),
    indexedBindings: changed(indexedBindings(previous), indexedBindings(page)),
    indexedViews: changed(indexedViews(previous), indexedViews(page)).filter(
      (c) => (c.before && c.after) || c.before?.analysis || c.after?.analysis,
    ),
    csvViews: changed(csvViews(previous), csvViews(page)).filter(
      (c) => c.before && c.after,
    ),
    objects: changed(before.objects, after.objects),
    drawings: changed(before.drawings, after.drawings),
    referenceImages: changed(before.referenceImages, after.referenceImages),
    derivations: changed(before.derivations, after.derivations),
    plots: changed(before.plots, after.plots).map((change) => {
      const { before: a, after: b } = change;
      const changedSettings =
        (!!a && !!b && (a.low !== b.low || a.high !== b.high)) ||
        !sameJson(a?.view, b?.view);
      return {
        ...change,
        ...(changedSettings && a
          ? { previousSettings: plotConfiguration(previous, a) }
          : {}),
        ...(changedSettings && b
          ? { nextSettings: plotConfiguration(page, b) }
          : {}),
      };
    }),
    worksheetModels: changed(before.worksheetModels, after.worksheetModels),
    analyses: changed(before.analyses, after.analyses),
    scene: sameJson(before.scene, after.scene)
      ? null
      : { before: before.scene, after: after.scene },
  });
}
