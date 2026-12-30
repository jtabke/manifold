/** Canvas-specific assistant adapters over existing drawing, scene and worksheet owners. */
import { inspectAnswer } from "./answerPage.ts";
import { inspectPythonModels } from "./pythonModel.ts";
import { freeze } from "@manifold/foundation";
import {
  assistantCapabilities,
  sourceKinds,
  type AssistantCanvasPort,
  type CanvasImage,
} from "./assistantCanvasSchemas.ts";
import {
  choice,
  editCanvas,
  fields,
  object,
  text,
} from "./assistantCanvasEdits.ts";
import {
  canvasChanges,
  describeBindings,
  describeLinks,
  inspectArchitectureQuery,
  inspectAuthoringQuery,
  inspectCalibrateQuery,
  inspectCanvas,
  inspectCausalLeversQuery,
  inspectCsvChartQuery,
  inspectExplorerQuery,
  inspectGoal,
  inspectJointSolveQuery,
  inspectLayoutQuery,
  inspectLiveViewQuery,
  inspectPlot,
  inspectProblemsQuery,
  inspectSavedInvestigationsQuery,
  inspectSizingClosureQuery,
  inspectTabViewsQuery,
  paginationOf,
  plotConfiguration,
  portionOf,
  studyConfiguration,
} from "./assistantCanvasInspection.ts";
import { canvasRelations } from "./canvasRelations.ts";
import { discoverWorksheetComponents } from "./worksheetComponents.ts";
import { liveViews, summarizeLiveView } from "./assistantLiveViews.ts";
import { listPhysicsBlocks } from "./physicsLibrary.ts";
import { trialTarget, trialTargetUnit } from "./trialTarget.ts";
import { pullOutcome } from "./pullOutcome.ts";
import {
  candidateRobustness,
  robustnessInputs,
  type RobustnessRequest,
} from "./candidateRobustness.ts";
import { discoverAssumptions, robustSearch } from "./robustSearch.ts";
import {
  candidateCrossover,
  crossoverPoint,
  type CrossoverResult,
  crossoverOptions,
  type CrossoverRequest,
} from "./candidateCrossover.ts";
import {
  candidateInteractionMap,
  discoverInteractions,
  type InteractionMap,
  type InteractionRequest,
} from "./candidateInteractions.ts";
import { discoverCombinations } from "./candidateCombinations.ts";
import { jointBoundary } from "./jointBoundary.ts";
import { jointTradeoffs } from "./jointTradeoffs.ts";
import { necessaryBounds } from "./necessaryBounds.ts";
import {
  jointTarget,
  jointTargetInputs,
  type JointRequest,
} from "./jointTarget.ts";
import {
  jointSensitivity,
  validateSensitivityGroups,
} from "./jointSensitivity.ts";
import { inspectDesignSpace } from "./designSpaceStudy.ts";
import { resolveDesignSpace } from "./designSpaceEdits.ts";
import { studySpace } from "./studySpace.ts";
import { inspectInvestigation } from "./investigations.ts";
import { evaluateExploration } from "./assistantExploration.ts";
import { candidateComparison } from "./candidateDesigns.ts";
import { candidateDrivers, driverValue } from "./candidateDrivers.ts";
import {
  candidateMetrics,
  candidateTradeSpace,
  tradeStudies,
  type TradeScope,
} from "./candidateTradeSpace.ts";
import { compareScenarios, scenarioPage } from "./designScenarios.ts";
import type { Page, Projection, RegionSession } from "./document.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { modelParameterControls } from "./modelParameterControls.ts";
import { inspectResult } from "./canvasInspector.ts";
import { canvasXray } from "./canvasXray.ts";
import { lensDirections, relationshipLens } from "./relationshipLens.ts";
import { exteriorSources } from "./modelExteriorView.ts";
import { calculationSummary } from "./calculationSummary.ts";
import { numericCell, readCsv } from "./dataSources.ts";
import {
  selectionDeletionBlockers,
  selectionDeleteReason,
} from "./selectionOperations.ts";
import { ancestors, project } from "./worksheetProjection.ts";
import { responseQuantity } from "./responsePlot.ts";
import { resolveCanvasTransforms } from "./canvasTransforms.ts";
import { summarizeContextHierarchy } from "./contextHierarchy.ts";
import {
  evaluateBlockSystem,
  evaluateDesignMatrix,
  systemBlocks,
  systemDesigns,
} from "./systemBlocks.ts";

export {
  assistantCapabilities,
  canvasChanges,
  editCanvas,
  inspectCanvas,
  inspectPlot,
  type AssistantCanvasPort,
  type CanvasImage,
};

function tradeScope(selection: Record<string, unknown>): TradeScope {
  const { caseIndex } = selection;
  if (
    caseIndex !== "all" &&
    (typeof caseIndex !== "number" ||
      !Number.isInteger(caseIndex) ||
      caseIndex < 0)
  )
    throw Error("Choose a case index starting at 0 or all cases.");
  return { plot: text(selection.plot), caseIndex };
}

function inspectCandidateTradeSpace(
  page: Page,
  ids: string[],
  trial: Page | undefined,
  raw: unknown,
  studies: ReturnType<typeof tradeStudies>,
) {
  const goals = object(raw);
  fields(goals, ["x", "y", "xMode", "yMode", "scope", "check"]);
  const modes = ["min", "max"] as const;
  let scope: TradeScope | undefined;
  if (Object.hasOwn(goals, "scope")) {
    const selection = object(goals.scope);
    fields(selection, ["plot", "caseIndex"]);
    scope = tradeScope(selection);
  }
  const check = Object.hasOwn(goals, "check") ? text(goals.check) : undefined;
  const comparison = candidateTradeSpace(
    page,
    ids,
    {
      x: text(goals.x),
      y: text(goals.y),
      xMode: choice(modes, goals.xMode, "X direction"),
      yMode: choice(modes, goals.yMode, "Y direction"),
    },
    trial,
    scope,
  );
  if (!check) return comparison;
  if (!comparison.points[0]?.checks.some((c) => c.id === check))
    throw Error("Choose a requirement in this candidate comparison.");
  const drivers = candidateDrivers(page, check);
  const study = studies.find((s) => s.plot === scope?.plot);
  // Each design can hit the same requirement's worst margin in a different case.
  const points = comparison.points.map((point) => {
    const index = point.checks.find((c) => c.id === check)?.caseIndex;
    const overrides =
      index === undefined ? undefined : study?.cases[index]?.inputs;
    const driverValues = drivers.map(({ id }) => ({
      id,
      value: driverValue(
        point.trial ? trial! : page,
        id,
        point.trial ? undefined : point.id,
        overrides?.[id],
      ),
      overridden: overrides?.[id] !== undefined,
    }));
    return { ...point, driverValues };
  });
  return { ...comparison, check, drivers, points };
}

function targetUnit(unit: unknown) {
  if (unit !== undefined && (typeof unit !== "string" || unit.length > 160))
    throw Error("Use a displayed unit label of at most 160 characters.");
  return unit;
}

function targetInputs(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length)
    throw Error("Choose one or more distinct inputs.");
  return raw.map((item: unknown) => {
    const axis = object(item);
    fields(axis, ["input", "low", "high", "unit"]);
    const { low, high } = axis;
    if (
      typeof low !== "number" ||
      typeof high !== "number" ||
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      low >= high
    )
      throw Error("Set finite increasing bounds for each input.");
    return { input: text(axis.input), low, high, unit: targetUnit(axis.unit) };
  });
}

function robustnessRequest(raw: unknown): RobustnessRequest {
  const request = object(raw);
  fields(request, [
    "plot",
    "caseIndex",
    "output",
    "ranges",
    "samples",
    "seed",
    "corners",
    "target",
  ]);
  const { samples, seed, output, corners } = request;
  if (corners !== undefined && typeof corners !== "boolean")
    throw Error("Use true or false to include endpoint combinations.");
  if (typeof samples !== "number" || typeof seed !== "number")
    throw Error("Choose a draw count and a seed for the comparison.");
  let target;
  if (Object.hasOwn(request, "target")) {
    const goal = object(request.target);
    fields(goal, ["value", "mode", "unit"]);
    if (typeof goal.value !== "number" || !Number.isFinite(goal.value))
      throw Error("Use a finite threshold in the output's displayed unit.");
    target = {
      value: goal.value,
      mode: choice(
        ["atLeast", "atMost"] as const,
        goal.mode,
        "threshold direction",
      ),
      unit: targetUnit(goal.unit),
    };
  }
  return {
    ...tradeScope(request),
    ...(output === undefined ? {} : { output: text(output) }),
    ranges: targetInputs(request.ranges),
    ...(corners === undefined ? {} : { corners }),
    samples,
    seed,
    ...(target ? { target } : {}),
  };
}

// Mirror Try on the shelf. Reconstruct the chosen design, including a
// trial's held inputs. Keep case overrides out of worksheet assignments.
function inspectCrossoverPoint(
  page: Page,
  request: CrossoverRequest,
  result: CrossoverResult | InteractionMap,
  raw: unknown,
  evaluation?: ReturnType<typeof evaluateExploration>,
) {
  const trial = evaluation?.working;
  const selected = object(raw);
  fields(
    selected,
    "xs" in result ? ["design", "value", "y"] : ["design", "value"],
  );
  const design = text(selected.design);
  const value = selected.value;
  const y = typeof selected.y === "number" ? selected.y : undefined;
  if (
    typeof value !== "number" ||
    ("xs" in result
      ? y === undefined || !result.xs.includes(value) || !result.ys.includes(y)
      : !result.points.some((p) => p.value === value))
  )
    throw Error("Choose an exact sampled point from this crossover.");
  const values = crossoverPoint(page, design, request, value, trial, y);
  const p = project(page);
  const source = project(
    design === "trial" ? trial! : scenarioPage(page, design),
  );
  const { input, low, high, output } = request;
  // candidatePoint only returns differences against the worksheet. Keep
  // existing trial axes even when this design resets them to nominal.
  const previous = evaluation?.exploration;
  const held = new Set([
    ...(previous?.trial
      ? [previous.input, ...(previous.trial.others ?? []).map((o) => o.input)]
      : []),
    ...Object.keys(values),
  ]);
  held.delete(input);
  const axis = (id: string) => {
    const q = responseQuantity(p, id)!;
    const authored = worksheetInputUnit(p.statements.get(id), q);
    const base = values[id] ?? q.value;
    const shown =
      id === input
        ? value
        : id === request.second?.input && y !== undefined
          ? y
          : (request.held?.find((h) => h.input === id)?.value ??
            authored.fromBase(base));
    if (authored.toBase(shown) !== base)
      throw Error(
        "The exploration cannot reproduce the sampled design at this precision.",
      );
    return {
      input: id,
      value: shown,
      unit: authored.label,
      reference: authored.fromBase(responseQuantity(source, id)!.value),
    };
  };
  return {
    design,
    exploration: {
      ...axis(input),
      low,
      high,
      ...(design !== "trial" ? { fromScenario: design } : {}),
      ...(p.kinds[output] === "equation" && ancestors(p, output).includes(input)
        ? { output }
        : {}),
      others: [...held].map(axis),
    },
  };
}

function prepareRobustSearch(
  ids: string[],
  raw: unknown,
  evaluation?: ReturnType<typeof evaluateExploration>,
) {
  const { from: source, inputs: axes, ...settings } = object(raw);
  const from = text(source);
  const trial = from === "trial" ? evaluation?.exploration : undefined;
  if (from === "trial" ? !trial?.trial : !ids.includes(from))
    throw Error(
      "Choose a visible saved design or include an exact exploration for the trial.",
    );
  const inputs = targetInputs(axes);
  const request = { ...robustnessRequest(settings), from, inputs };

  // Keep the entire starting design in the replay, including a held trial
  // input that used to be the primary axis. Only nominal assignments belong
  // in an exploration. The next robustness read applies cases and offsets.
  const free = new Set(inputs.map((a) => a.input));
  const held = trial?.trial
    ? [
        { input: trial.input, value: trial.trial.value, unit: trial.unit },
        ...(trial.trial.others ?? []).map(({ input, value, unit }) => ({
          input,
          value,
          unit,
        })),
      ].filter((a) => !free.has(a.input))
    : [];
  const fromScenario = from === "trial" ? trial?.fromScenario : from;
  function replay<T extends { values: { input: string; value: number }[] }>(
    option: T,
    units: { unit: string }[],
    primary = inputs[0].input,
  ) {
    const values = option.values.map(({ input, value }, i) => ({
      input,
      value,
      unit: units[i].unit,
      // A discovered design can exceed one original bound. Extend the
      // preview just enough to include its verified nominal assignment.
      low: Math.min(inputs[i].low, value),
      high: Math.max(inputs[i].high, value),
    }));
    const first = values.find((v) => v.input === primary)!;
    return {
      ...option,
      exploration: {
        ...first,
        ...(fromScenario !== undefined ? { fromScenario } : {}),
        others: [...values.filter((v) => v !== first), ...held],
      },
    };
  }
  return { request, replay };
}

function inspectExplorationQuery(
  session: RegionSession,
  raw: unknown,
  offset: number,
  limit: number,
) {
  const request = object(raw);
  const keys = ["input", "value", "unit", "low", "high", "step", "reference"];
  fields(request, [...keys, "output", "others", "fromScenario"]);
  const readAxis = (axis: Record<string, unknown>) => {
    const { low, high, step, value, reference, unit } = axis;
    if (
      (low !== undefined && typeof low !== "number") ||
      (high !== undefined && typeof high !== "number") ||
      (step !== undefined && typeof step !== "number") ||
      (value !== undefined && typeof value !== "number") ||
      (reference !== undefined && typeof reference !== "number") ||
      (unit !== undefined && typeof unit !== "string")
    )
      throw Error(
        "Provide numeric bounds and values in each worksheet input’s unit.",
      );
    return {
      input: text(axis.input),
      low,
      high,
      step,
      value,
      reference,
      unit,
    };
  };
  const axis = readAxis(request);
  if (axis.low === undefined || axis.high === undefined)
    throw Error("Provide a numeric range in the worksheet input’s unit.");
  if (request.others !== undefined && !Array.isArray(request.others))
    throw Error("Provide the other trial inputs as an array.");
  const others = request.others?.map((entry: unknown) => {
    const item = object(entry);
    fields(item, keys);
    const other = readAxis(item);
    if (other.value === undefined)
      throw Error("Provide a trial value for each other input.");
    return { ...other, value: other.value };
  });
  return evaluateExploration(
    session.state,
    session.document.id,
    {
      ...axis,
      low: axis.low,
      high: axis.high,
      output: request.output === undefined ? undefined : text(request.output),
      fromScenario:
        request.fromScenario === undefined
          ? undefined
          : text(request.fromScenario),
      others,
    },
    offset,
    limit,
  );
}

function createPaginator(offset: number, limit: number) {
  const portion = <T>(values: readonly T[]) => portionOf(values, offset, limit);
  const pageRows = <T extends { rows: unknown[] }>(matrix: T) => {
    const { items, pagination } = portion(matrix.rows);
    return { ...matrix, rows: items, pagination };
  };
  return { portion, pageRows };
}

function inspectCandidatesQuery(
  page: Page,
  raw: unknown,
  evaluation: ReturnType<typeof evaluateExploration> | undefined,
  offset: number,
  limit: number,
) {
  const { portion, pageRows } = createPaginator(offset, limit);
  const request = object(raw);
  fields(request, [
    "ids",
    "tradeSpace",
    "crossoverOptions",
    "interactions",
    "combinations",
    "crossover",
    "crossoverPoint",
    "robustnessInputs",
    "robustness",
    "robustSearch",
    "assumptionDiscovery",
  ]);
  if (!Array.isArray(request.ids))
    throw Error("Choose a list of saved design IDs.");
  const ids = request.ids.map(text);
  const trial = evaluation?.working;
  const matrix = candidateComparison(page, ids, trial);
  const studies = tradeStudies(page);
  const tradeSpace = Object.hasOwn(request, "tradeSpace")
    ? inspectCandidateTradeSpace(page, ids, trial, request.tradeSpace, studies)
    : undefined;
  let axes;
  if (Object.hasOwn(request, "crossoverOptions")) {
    const settings = object(request.crossoverOptions);
    fields(settings, ["plot", "output"]);
    const options = crossoverOptions(
      page,
      text(settings.plot),
      text(settings.output),
    );
    axes = { ...options, inputs: portion(options.inputs) };
  }
  let interactions, combinations;
  if (Object.hasOwn(request, "interactions")) {
    const result = discoverInteractions(
      page,
      ids,
      object(request.interactions) as InteractionRequest,
      trial,
    );
    interactions = { ...result, findings: portion(result.findings) };
  }
  if (Object.hasOwn(request, "combinations")) {
    const result = discoverCombinations(
      page,
      ids,
      object(request.combinations) as InteractionRequest,
      trial,
    );
    combinations = { ...result, findings: portion(result.findings) };
  }
  let crossover, selectedPoint;
  if (Object.hasOwn(request, "crossover")) {
    const settings = object(request.crossover) as CrossoverRequest;
    const result = Object.hasOwn(settings, "second")
      ? candidateInteractionMap(page, ids, settings, trial)
      : candidateCrossover(page, ids, settings, trial);
    if (Object.hasOwn(request, "crossoverPoint"))
      selectedPoint = inspectCrossoverPoint(
        page,
        settings,
        result,
        request.crossoverPoint,
        evaluation,
      );
    const points = portion(result.points);
    if ("xs" in result) {
      const { xs, ys } = result;
      crossover = {
        ...result,
        xs: portion(xs),
        ys: portion(ys),
        points: {
          ...points,
          items: points.items.map((point, i) => ({
            ...point,
            y: ys[Math.floor((offset + i) / xs.length)],
          })),
        },
      };
    } else {
      crossover = { ...result, points, events: portion(result.events) };
    }
  } else if (Object.hasOwn(request, "crossoverPoint"))
    throw Error("Include crossover with crossoverPoint.");
  let available;
  if (Object.hasOwn(request, "robustnessInputs")) {
    const selection = object(request.robustnessInputs);
    fields(selection, ["plot", "output"]);
    const { inputs, outputs, objective } = robustnessInputs(
      page,
      text(selection.plot),
      selection.output === undefined ? undefined : text(selection.output),
    );
    available = {
      inputs: portion(inputs),
      outputs: portion(outputs),
      objective,
    };
  }
  const robustness = Object.hasOwn(request, "robustness")
    ? pageRows(
        candidateRobustness(
          page,
          ids,
          robustnessRequest(request.robustness),
          trial,
        ),
      )
    : undefined;
  let search;
  if (Object.hasOwn(request, "robustSearch")) {
    const prepared = prepareRobustSearch(ids, request.robustSearch, evaluation);
    const result = robustSearch(page, prepared.request, trial);
    const { items, pagination } = portion(result.options);
    search = {
      ...result,
      options: items.map((o) => prepared.replay(o, result.inputs)),
      pagination,
    };
  }
  let discovery;
  if (Object.hasOwn(request, "assumptionDiscovery")) {
    const { expansion, ...settings } = object(request.assumptionDiscovery);
    if (
      typeof expansion !== "number" ||
      !Number.isFinite(expansion) ||
      expansion <= 0
    )
      throw Error(
        "Choose a positive expansion fraction for the design bounds.",
      );
    const prepared = prepareRobustSearch(ids, settings, evaluation);
    const result = discoverAssumptions(
      page,
      { ...prepared.request, expansion },
      trial,
    );
    const { items, pagination } = portion(result.alternatives);
    discovery = {
      ...result,
      reference: prepared.replay(result.reference, result.inputs),
      alternatives: {
        items: items.map((o) => prepared.replay(o, result.inputs, o.input)),
        pagination,
      },
      measurements: portion(result.measurements),
    };
  }
  return {
    ...matrix,
    ...(search ? { robustSearch: search } : {}),
    ...(discovery ? { assumptionDiscovery: discovery } : {}),
    ...(axes ? { crossoverOptions: axes } : {}),
    ...(interactions ? { interactions } : {}),
    ...(combinations ? { combinations } : {}),
    ...(crossover ? { crossover } : {}),
    ...(selectedPoint ? { crossoverPoint: selectedPoint } : {}),
    ...(available ? { robustnessInputs: available } : {}),
    ...(robustness ? { robustness } : {}),
    metrics: portion(candidateMetrics(page)),
    studies,
    ...(tradeSpace ? { tradeSpace } : {}),
  };
}

function inspectJointInputs(page: Page, raw: unknown) {
  const request = object(raw);
  fields(request, ["outputs", "plot"]);
  if (!Array.isArray(request.outputs) || !request.outputs.length)
    throw Error("Choose one or more result IDs.");
  const outputs = request.outputs.map(text);
  const p = project(page);
  if (
    new Set(outputs).size !== outputs.length ||
    outputs.some((id) => p.kinds[id] !== "equation" || !responseQuantity(p, id))
  )
    throw Error("Choose distinct resolved worksheet equations.");
  const plot = request.plot === undefined ? undefined : text(request.plot);
  const space = plot === undefined ? undefined : studySpace(page, plot);
  if (plot !== undefined && !space)
    throw Error("Choose a saved engineering problem or Design Space plot.");
  const variables = new Map(space?.variables.map((v) => [v.id, v]));
  const drivers = [...outputs, ...(space?.requirements ?? [])].map((id) => ({
    id,
    inputs: new Set(ancestors(p, id)),
  }));
  const inputs = jointTargetInputs(page, outputs, plot).map((axis) => {
    const { input } = axis;
    const q = responseQuantity(p, input)!;
    const statement = p.statements.get(input)!;
    const unit = worksheetInputUnit(statement, q);
    const { low, high } = variables.get(input) ?? axis;
    return {
      input,
      label: page.regions.find((r) => r.id === input)?.label || statement.name,
      unit: unit.label,
      current: unit.fromBase(q.value),
      low: unit.fromBase(low),
      high: unit.fromBase(high),
      drives: drivers.filter((d) => d.inputs.has(input)).map((d) => d.id),
    };
  });
  const study = space
    ? {
        ...tradeStudies(page).find((s) => s.plot === plot)!,
        constants: space.constants ?? [],
      }
    : undefined;
  return { inputs, study };
}

function jointRequest(raw: unknown): JointRequest {
  const request = object(raw);
  fields(request, ["goals", "inputs", "study"]);
  let study;
  if (Object.hasOwn(request, "study")) {
    const selection = object(request.study);
    fields(selection, ["plot", "cases"]);
    const { cases } = selection;
    if (
      !Array.isArray(cases) ||
      !cases.length ||
      new Set(cases).size !== cases.length ||
      cases.some(
        (index: unknown) =>
          typeof index !== "number" ||
          !Number.isSafeInteger(index) ||
          index < 0,
      )
    )
      throw Error("Choose distinct case indices starting at 0 for nominal.");
    study = { plot: text(selection.plot), cases };
  }
  if (!Array.isArray(request.goals) || !request.goals.length)
    throw Error("Choose one or more result targets.");
  const goals = request.goals.map((item: unknown) => {
    const goal = object(item);
    fields(goal, ["output", "target", "unit", "tolerance", "mode"]);
    const mode =
      goal.mode === undefined
        ? "target"
        : choice(
            ["target", "atLeast", "atMost"] as const,
            goal.mode,
            "target mode",
          );
    const { target, tolerance } = goal;
    if (mode !== "target" && tolerance !== undefined)
      throw Error("Tolerance applies only to exact targets.");
    if (typeof target !== "number" || !Number.isFinite(target))
      throw Error("Use a finite target in the result's display unit.");
    if (
      tolerance !== undefined &&
      (typeof tolerance !== "number" ||
        !Number.isFinite(tolerance) ||
        tolerance <= 0)
    )
      throw Error(
        "Use a finite positive tolerance in the result's display unit.",
      );
    return {
      output: text(goal.output),
      target,
      mode,
      unit: targetUnit(goal.unit),
      tolerance,
    };
  });
  return {
    goals,
    inputs: targetInputs(request.inputs),
    study,
  };
}

function inspectJointTarget(page: Page, raw: unknown) {
  const { tradeoffs, ...base } = object(raw);
  const request = jointRequest(base);
  if (
    tradeoffs !== undefined &&
    (tradeoffs !== true || request.goals.length < 2)
  )
    throw Error("Use tradeoffs:true with at least two goals.");
  const result = jointTarget(page, request);
  const necessary = necessaryBounds(page, result);
  return {
    ...result,
    ...(necessary ? { necessary } : {}),
    ...(tradeoffs ? { tradeoffs: jointTradeoffs(page, request, result) } : {}),
  };
}

function inspectBoundary(page: Page, raw: unknown) {
  const { axis, samples, ...base } = object(raw);
  if (samples !== undefined && typeof samples !== "number")
    throw Error("Choose a whole number of boundary samples.");
  return jointBoundary(page, {
    ...jointRequest(base),
    axis: text(axis),
    samples,
  });
}

function inspectSensitivity(
  page: Page,
  raw: unknown,
  offset: number,
  limit: number,
) {
  const { groups, ...base } = object(raw);
  const request = jointRequest(base);
  if (!Array.isArray(groups) || !groups.length)
    throw Error("Choose one or more additional input groups.");
  const axes = groups.map(targetInputs);
  // Page before solving. Validate even the groups outside this page so an
  // incomplete or duplicate comparison cannot slip through a partial read.
  const selected = axes.slice(offset, offset + limit);
  if (selected.length !== axes.length)
    validateSensitivityGroups(page, request, axes);
  const pagination = paginationOf(offset, limit, axes.length);
  if (!selected.length) {
    const { solutions, evaluations } = jointTarget(page, request);
    return {
      ...(solutions.length ? { baseline: solutions[0] } : {}),
      rows: [],
      evaluations,
      pagination,
    };
  }
  return { ...jointSensitivity(page, request, selected), pagination };
}

/** A trial is already a complete worksheet. Keep the numerical search in
 * base input units and convert just the public request and response. */
function inspectTrialTarget(page: Page, raw: unknown) {
  const request = object(raw);
  fields(request, ["output", "target", "unit", "inputs", "near"]);
  const { target, inputs, unit, near } = request;
  if (
    target !== undefined &&
    (typeof target !== "number" || !Number.isFinite(target))
  )
    throw Error("Use a finite target in the result's display unit.");
  const axes = inputs === undefined ? undefined : targetInputs(inputs);
  if (near !== undefined) {
    if (target === undefined || axes?.length !== 1)
      throw Error("Choose a target and one input range to select a branch.");
    if (
      typeof near !== "number" ||
      !Number.isFinite(near) ||
      near < axes[0].low ||
      near > axes[0].high
    )
      throw Error("Choose a finite preference within the input range.");
  }
  const p = project(page);
  const inputUnit = (input: string) => {
    const q = responseQuantity(p, input);
    if (!q || p.kinds[input] !== "quantity")
      throw Error("Choose a resolved worksheet input.");
    return worksheetInputUnit(p.statements.get(input), q);
  };
  const ranges = axes?.map(({ input, low, high, unit }) => {
    const u = inputUnit(input);
    if (unit !== undefined && unit !== u.label)
      throw Error("Use the input's authored unit for its search range.");
    return { input, low: u.toBase(low), high: u.toBase(high) };
  });
  const result = trialTarget(page, text(request.output), target, ranges);
  if (unit !== undefined && unit !== result.unit)
    throw Error("Use the result's display unit for its target.");
  const { q, unit: display } = trialTargetUnit(page, result.output);
  const desired =
    target === undefined
      ? undefined
      : target === result.current
        ? q.value
        : display.toBase(target);
  const drivers = result.drivers.map(({ samples, ...driver }) => {
    const { fromBase, toBase } = inputUnit(driver.input);
    const pull =
      desired === undefined || !samples.length
        ? undefined
        : pullOutcome(
            page,
            {
              input: driver.input,
              output: result.output,
              low: driver.low,
              high: driver.high,
            },
            desired,
            near === undefined ? driver.current : toBase(near),
          );
    const preview = pull && {
      matched: pull.matched,
      value: fromBase(pull.value),
      achieved: display.fromBase(pull.achieved),
    };
    return {
      ...driver,
      ...(preview &&
        Number.isFinite(preview.value) &&
        Number.isFinite(preview.achieved) && { pull: preview }),
      current: fromBase(driver.current),
      low: fromBase(driver.low),
      high: fromBase(driver.high),
      solutions: driver.solutions.map((s) => ({
        ...s,
        value: fromBase(s.value),
      })),
    };
  });
  return { ...result, drivers };
}

export function summarizeCanvas(
  session: RegionSession,
  args: unknown,
  inspect?: AssistantCanvasPort["inspect"],
) {
  const options = object(args);
  fields(options, [
    "offset",
    "limit",
    "deletionIds",
    "transformIds",
    "contextHierarchy",
    "blockSystem",
    "answer",
    "pythonModels",
    "compareScenarios",
    "candidates",
    "liveView",
    "sizingClosure",
    "closures",
    "physicsLibrary",
    "causalLevers",
    "jointSolve",
    "calibrate",
    "relatedTo",
    "goal",
    "investigation",
    "investigations",
    "designSpace",
    "designExplorer",
    "problems",
    "indexedCsv",
    "csvChart",
    "csvBin",
    "measurement",
    "layout",
    "authoring",
    "inspector",
    "xray",
    "plotModel",
    "worksheetComponents",
    "architecture",
    "modelControls",
    "exploration",
    "trialTarget",
    "jointTargetInputs",
    "jointTarget",
    "jointBoundary",
    "jointSensitivity",
    "exteriorSources",
    "tabIds",
  ]);
  if (Object.hasOwn(options, "answer")) {
    if (options.answer !== true || Object.keys(options).length > 1)
      throw Error("Pass answer:true alone to read the answer page.");
    return {
      documentId: session.document.id,
      answer: inspectAnswer(session.state),
    };
  }
  if (Object.hasOwn(options, "pythonModels")) {
    if (options.pythonModels !== true || Object.keys(options).length > 1)
      throw Error("Pass pythonModels:true alone to list Python model blocks.");
    return {
      documentId: session.document.id,
      pythonModels: inspectPythonModels(session.state),
    };
  }
  let comparison;
  if (Object.hasOwn(options, "compareScenarios")) {
    const pair = object(options.compareScenarios);
    fields(pair, ["left", "right"]);
    comparison = compareScenarios(
      session.state,
      text(pair.left),
      text(pair.right),
    );
  }
  let measurement;
  if (Object.hasOwn(options, "measurement")) {
    const request = object(options.measurement);
    fields(request, ["dataset", "row"]);
    const dataset = text(request.dataset);
    const data = session.state.regions.find((r) => r.id === dataset)?.data;
    if (!data) throw Error("Unknown measurement dataset.");
    const table = readCsv(data),
      row = request.row;
    if (
      typeof row !== "number" ||
      !Number.isInteger(row) ||
      !table.rows[row - 1]
    )
      throw Error("Choose a 1-based data row from this dataset.");
    measurement = {
      dataset,
      row,
      cells: table.rows[row - 1].flatMap((raw, i) =>
        numericCell(raw) ? [{ column: table.headers[i], raw }] : [],
      ),
    };
  }
  let transformContext;
  if (Object.hasOwn(options, "transformIds")) {
    if (
      !Array.isArray(options.transformIds) ||
      !options.transformIds.length ||
      options.transformIds.length > 128
    )
      throw Error("Expected 1–128 transform object IDs");
    const transformSelection = [...new Set(options.transformIds.map(text))];
    transformContext = resolveCanvasTransforms(
      session.document,
      session.state,
      transformSelection,
    );
  }
  const contextHierarchy =
    options.contextHierarchy === true
      ? summarizeContextHierarchy(session.state)
      : undefined;
  const blockSystem =
    options.blockSystem === true || systemBlocks(session.document).length > 0
      ? (() => {
          const ev = evaluateBlockSystem(session.document, undefined, {
            page: session.state,
          });
          const matrix = evaluateDesignMatrix(session.document, session.state);
          return {
            ...(ev.contextId ? { contextId: ev.contextId } : {}),
            ...(ev.contextName ? { contextName: ev.contextName } : {}),
            blocks: systemBlocks(session.document).map((entry) => {
              const res = ev.blocks.get(entry.id);
              return {
                id: entry.id,
                name: entry.block.name,
                at: { x: entry.view.x, y: entry.view.y },
                width: entry.block.width,
                height: entry.block.height,
                activeVariant: entry.block.activeVariant,
                variants: entry.block.variants.map((v) => ({
                  id: v.id,
                  name: v.name,
                  fidelity: v.fidelity,
                  lines: v.lines,
                  ...(v.linkedRegionId
                    ? { linkedRegionId: v.linkedRegionId }
                    : {}),
                })),
                ports: (res?.ports ?? []).map((p) => ({
                  id: p.port.id,
                  name: p.port.name,
                  direction: p.port.direction,
                  unit: p.port.unit,
                  value: p.formatted,
                })),
                gates: res?.gates ?? [],
                errors: res?.errors ?? [],
                ...(res?.boundSymbols.length
                  ? { boundSymbols: res.boundSymbols }
                  : {}),
              };
            }),
            wires: ev.wires.map((w) => ({
              id: w.id,
              fromBlock: w.wire.fromBlock,
              fromPort: w.wire.fromPort,
              toBlock: w.wire.toBlock,
              toPort: w.wire.toPort,
              status: w.status,
              value: w.formatted,
              ...(w.detail ? { detail: w.detail } : {}),
            })),
            designs: systemDesigns(session.document).map((d) => ({
              id: d.id,
              name: d.design.name,
              selections: d.design.selections,
            })),
            passingGates: ev.passingGates,
            totalGates: ev.totalGates,
            designMatrix: matrix,
          };
        })()
      : undefined;
  let deletion;
  if (Object.hasOwn(options, "deletionIds")) {
    if (
      !Array.isArray(options.deletionIds) ||
      !options.deletionIds.length ||
      options.deletionIds.length > 128
    )
      throw Error("Choose 1–128 object IDs to inspect for deletion.");
    const ids = [...new Set(options.deletionIds.map(text))];
    const unsupported = selectionDeleteReason(session, ids);
    const blockers = selectionDeletionBlockers(session, ids);
    deletion = {
      ids,
      canDelete: !unsupported && !blockers.length,
      blockers,
      ...(unsupported ? { reason: unsupported } : {}),
    };
  }
  const rawOffset = options.offset ?? 0;
  const rawLimit = options.limit ?? 100;
  if (
    typeof rawOffset !== "number" ||
    !Number.isInteger(rawOffset) ||
    rawOffset < 0 ||
    typeof rawLimit !== "number" ||
    !Number.isInteger(rawLimit) ||
    rawLimit < 1 ||
    rawLimit > 100
  )
    throw Error("Use an offset ≥0 and a limit of 1–100 objects");
  const offset = rawOffset;
  const limit = rawLimit;
  const { portion, pageRows } = createPaginator(offset, limit);
  const pagination = (total: number) => paginationOf(offset, limit, total);

  const goal = Object.hasOwn(options, "goal")
    ? inspectGoal(session.state, options.goal, offset, limit)
    : undefined;
  let relations;
  if (Object.hasOwn(options, "relatedTo")) {
    const id = text(options.relatedTo);
    const rows = canvasRelations(session.state)(id);
    if (!rows)
      throw Error("Choose an existing worksheet, plot, live view or model ID.");
    relations = { id, ...portion(rows) };
  }
  const liveView = Object.hasOwn(options, "liveView")
    ? inspectLiveViewQuery(session.state, options.liveView, offset, limit)
    : undefined;
  const sizingClosure = Object.hasOwn(options, "sizingClosure")
    ? inspectSizingClosureQuery(session.state, options.sizingClosure)
    : undefined;
  let physicsLibrary;
  if (Object.hasOwn(options, "physicsLibrary")) {
    if (options.physicsLibrary !== true)
      throw Error(
        "Pass physicsLibrary: true to list starter scoped physics blocks.",
      );
    physicsLibrary = { items: listPhysicsBlocks() };
  }
  const causalLevers = Object.hasOwn(options, "causalLevers")
    ? inspectCausalLeversQuery(session.state, options.causalLevers)
    : undefined;
  const jointSolve = Object.hasOwn(options, "jointSolve")
    ? inspectJointSolveQuery(session.state, options.jointSolve)
    : undefined;
  const calibrate = Object.hasOwn(options, "calibrate")
    ? inspectCalibrateQuery(session.state, options.calibrate)
    : undefined;
  let closures;
  if (Object.hasOwn(options, "closures")) {
    if (options.closures !== true)
      throw Error("Pass closures: true to inspect saved sizing closure loops.");
    const proj = project(session.state);
    closures = {
      items: (session.state.closures ?? []).map((loop) => ({
        ...loop,
        enabled: loop.enabled !== false,
        inputName: proj.statements.get(loop.inputId)?.name ?? null,
        targetName: proj.statements.get(loop.targetId)?.name ?? null,
      })),
    };
  }
  let designSpace;
  if (Object.hasOwn(options, "designSpace")) {
    const request = object(options.designSpace);
    fields(request, ["space", "index", "caseIndex"]);
    const space = resolveDesignSpace(request.space, text);
    if (!space) throw Error("Provide design space settings for preview.");
    designSpace = inspectDesignSpace(session.state, space, offset, limit, {
      index: request.index as number | undefined,
      caseIndex: request.caseIndex as number | "all" | undefined,
    });
  }
  const designExplorer = Object.hasOwn(options, "designExplorer")
    ? inspectExplorerQuery(
        session.state,
        object(options.designExplorer),
        offset,
        limit,
      )
    : undefined;
  const investigation = Object.hasOwn(options, "investigation")
    ? inspectInvestigation(
        session.state,
        text(options.investigation),
        offset,
        limit,
      )
    : undefined;
  const architecture = Object.hasOwn(options, "architecture")
    ? inspectArchitectureQuery(
        session.state,
        options.architecture,
        offset,
        limit,
      )
    : undefined;
  let components;
  if (Object.hasOwn(options, "worksheetComponents")) {
    if (options.worksheetComponents !== true)
      throw Error("Use worksheetComponents:true to list reusable models.");
    const { items, unavailable } = discoverWorksheetComponents(session);
    components = {
      ...portion(items),
      unavailable: portion(unavailable),
    };
  }
  let problems;
  if (Object.hasOwn(options, "problems")) {
    if (options.problems !== true)
      throw Error("Use problems:true to list engineering problems.");
    problems = inspectProblemsQuery(session.state, offset, limit);
  }
  let investigations;
  if (Object.hasOwn(options, "investigations")) {
    if (options.investigations !== true)
      throw Error("Use investigations:true to list saved investigations.");
    investigations = inspectSavedInvestigationsQuery(
      session.state,
      offset,
      limit,
    );
  }
  let chart;
  if (Object.hasOwn(options, "csvChart")) {
    chart = inspectCsvChartQuery(
      session.state,
      options.csvChart,
      Object.hasOwn(options, "csvBin"),
      options.csvBin,
      offset,
      limit,
    );
  } else if (Object.hasOwn(options, "csvBin"))
    throw Error("Specify the histogram dataset with csvChart.");
  let plotModel;
  if (Object.hasOwn(options, "plotModel")) {
    const request = object(options.plotModel);
    fields(request, ["plot"]);
    plotModel = session.planModelFromPlot(text(request.plot));
  }
  const evaluation = Object.hasOwn(options, "exploration")
    ? inspectExplorationQuery(session, options.exploration, offset, limit)
    : undefined;
  const working = evaluation?.working ?? session.state;
  const discovery = Object.hasOwn(options, "jointTargetInputs")
    ? inspectJointInputs(working, options.jointTargetInputs)
    : undefined;
  const joint = Object.hasOwn(options, "jointTarget")
    ? inspectJointTarget(working, options.jointTarget)
    : undefined;
  let boundary;
  if (Object.hasOwn(options, "jointBoundary")) {
    const result = inspectBoundary(working, options.jointBoundary);
    const { items, pagination } = portion(result.points);
    boundary = { ...result, points: items, pagination };
  }
  const sensitivity = Object.hasOwn(options, "jointSensitivity")
    ? inspectSensitivity(working, options.jointSensitivity, offset, limit)
    : undefined;
  const targeting = Object.hasOwn(options, "trialTarget")
    ? inspectTrialTarget(working, options.trialTarget)
    : undefined;
  const candidates = Object.hasOwn(options, "candidates")
    ? inspectCandidatesQuery(
        session.state,
        options.candidates,
        evaluation,
        offset,
        limit,
      )
    : undefined;
  let modelControls;
  if (Object.hasOwn(options, "modelControls")) {
    const request = object(options.modelControls);
    fields(request, ["model"]);
    const id = text(request.model);
    const model = session.state.models?.find((m) => m.id === id);
    if (!model) throw Error("Choose an existing worksheet model.");
    const controls = modelParameterControls(session.state, model);
    modelControls = { model: id, ...portion(controls) };
  }
  let choices;
  if (Object.hasOwn(options, "exteriorSources")) {
    const request = object(options.exteriorSources);
    fields(request, ["model", "kind"]);
    const id = text(request.model);
    const model = session.state.models?.find((m) => m.id === id);
    if (!model) throw Error("Choose an existing worksheet model.");
    const kind = choice(sourceKinds, request.kind, "source-backed exterior");
    const sources = exteriorSources(session.state, model, kind);
    choices = {
      model: id,
      kind,
      items: sources
        .slice(offset, offset + limit)
        .map(({ id, label }) => ({ id, label: label.slice(0, 240) })),
      pagination: pagination(sources.length),
    };
  }
  function inspectObject<T>(
    raw: unknown,
    read: (page: Page, p: Projection, id: string) => T | undefined,
  ) {
    const request = object(raw);
    fields(request, ["id"]);
    const details = read(
      session.state,
      project(session.state),
      text(request.id),
    );
    if (!details)
      throw Error(
        "Choose an existing worksheet input, equation, check, plot or model.",
      );
    return details;
  }
  const authoring = Object.hasOwn(options, "authoring")
    ? inspectAuthoringQuery(session, options.authoring)
    : undefined;
  let inspector;
  if (Object.hasOwn(options, "inspector")) {
    const details = inspectObject(options.inspector, inspectResult);
    inspector = {
      ...details,
      related: details.related.slice(offset, offset + limit),
      pagination: pagination(details.related.length),
    };
  }
  let xray;
  if (Object.hasOwn(options, "xray")) {
    const request = object(options.xray);
    fields(request, ["id", "direction"]);
    const id = text(request.id);
    const details = Object.hasOwn(request, "direction")
      ? relationshipLens(
          session.state,
          project(session.state),
          session.scene.groups,
          id,
          choice(lensDirections, request.direction, "relationship direction"),
        )
      : inspectObject(request, canvasXray);
    if (!details)
      throw Error("Choose a worksheet row for the relationship lens.");
    xray = {
      ...details,
      rows: details.rows.slice(offset, offset + limit),
      pagination: pagination(details.rows.length),
    };
  }
  const snapshot = inspectCanvas(session);
  const summaryProjection = snapshot.scene.groups.some(
    (group) => group.calculation,
  )
    ? project(session.state)
    : undefined;
  const objects = snapshot.objects.slice(offset, offset + limit);
  const ids = new Set(objects.map((entry) => entry.id));
  const tabViews = Object.hasOwn(options, "tabIds")
    ? inspectTabViewsQuery(
        session,
        options.tabIds,
        objects,
        ids,
        offset,
        limit,
        inspect,
      )
    : undefined;
  const layout = Object.hasOwn(options, "layout")
    ? inspectLayoutQuery(session, options.layout, snapshot, ids, inspect)
    : undefined;
  return freeze({
    ...snapshot,
    objects,
    liveViews: liveViews(session.state)
      .filter(({ id }) => ids.has(id))
      .map(({ id, view }) => summarizeLiveView(id, view)),
    ...(liveView ? { liveView } : {}),
    ...(sizingClosure ? { sizingClosure } : {}),
    ...(closures ? { closures } : {}),
    ...(physicsLibrary ? { physicsLibrary } : {}),
    ...(causalLevers ? { causalLevers } : {}),
    ...(jointSolve ? { jointSolve } : {}),
    ...(calibrate ? { calibrate } : {}),
    ...(relations ? { relations } : {}),
    ...(goal ? { goal } : {}),
    ...(investigation
      ? {
          investigation: {
            ...investigation,
            study: studyConfiguration(investigation.study),
          },
        }
      : {}),
    ...(investigations ? { investigations } : {}),
    ...(designSpace ? { designSpace } : {}),
    ...(designExplorer ? { designExplorer } : {}),
    ...(problems ? { problems } : {}),
    ...(components ? { worksheetComponents: components } : {}),
    ...(architecture ? { architecture } : {}),
    ...(chart ? { csvChart: chart } : {}),
    indexedDatasets: session.state.regions.flatMap(
      ({
        id,
        indexedCsv,
        indexedView,
        indexedAnalysis,
        indexedLink,
        indexedSelection,
      }) =>
        indexedCsv && ids.has(id)
          ? [
              {
                id,
                name: indexedCsv.name,
                headers: indexedCsv.headers.slice(0, 100),
                headersTruncated: indexedCsv.headers.length > 100,
                columnCount: indexedCsv.headers.length,
                rowCount: indexedCsv.rows,
                bytes: indexedCsv.bytes,
                digest: indexedCsv.digest,
                view: indexedView ?? null,
                ...(indexedAnalysis ? { analysis: indexedAnalysis } : {}),
                ...describeBindings(session.state, id),
                ...(indexedLink || indexedSelection
                  ? { links: describeLinks(session.state, id) }
                  : {}),
              },
            ]
          : [],
    ),
    datasets: session.state.regions.flatMap(
      ({ id, data, csvView, csvStudy }) => {
        if (!data || !ids.has(id)) return [];
        const table = readCsv(data);
        return [
          {
            id,
            name: data.name,
            headers: table.headers,
            rowCount: table.rows.length,
            csvView: csvView ?? null,
            ...(data.origin ? { origin: data.origin } : {}),
            ...(csvStudy
              ? {
                  investigation: {
                    views: csvStudy.views.length,
                    selectedCount: csvStudy.selectedRows?.length ?? 0,
                  },
                }
              : {}),
          },
        ];
      },
    ),
    ...(measurement ? { measurement } : {}),
    ...(comparison ? { comparison: pageRows(comparison) } : {}),
    ...(candidates ? { candidates: pageRows(candidates) } : {}),
    ...(tabViews ? { tabViews } : {}),
    ...(plotModel ? { plotModel } : {}),
    ...(modelControls ? { modelControls } : {}),
    ...(evaluation ? { exploration: evaluation.exploration } : {}),
    ...(targeting ? { trialTarget: targeting } : {}),
    ...(discovery
      ? {
          jointTargetInputs: {
            ...portion(discovery.inputs),
            ...(discovery.study ? { study: discovery.study } : {}),
          },
        }
      : {}),
    ...(joint
      ? {
          jointTarget: joint.tradeoffs
            ? { ...joint, tradeoffs: pageRows(joint.tradeoffs) }
            : joint,
        }
      : {}),
    ...(boundary ? { jointBoundary: boundary } : {}),
    ...(sensitivity ? { jointSensitivity: sensitivity } : {}),
    ...(choices ? { exteriorSources: choices } : {}),
    ...(authoring ? { authoring } : {}),
    ...(inspector ? { inspector } : {}),
    ...(xray ? { xray } : {}),
    ...(layout ? { layout } : {}),
    ...(deletion ? { deletion } : {}),
    ...(transformContext ? { transformContext } : {}),
    ...(contextHierarchy ? { contextHierarchy } : {}),
    ...(blockSystem ? { blockSystem } : {}),
    pagination: pagination(snapshot.objects.length),
    drawings: snapshot.drawings
      .filter((entry) => ids.has(entry.view))
      .map((entry) => ({
        ...entry,
        pointCount: entry.mark.points.length,
        pointsTruncated: entry.mark.points.length > 64,
        mark: { ...entry.mark, points: entry.mark.points.slice(0, 64) },
      })),
    referenceImages: snapshot.referenceImages.filter((entry) =>
      ids.has(entry.id),
    ),
    derivations: snapshot.derivations,
    objectMarkups: snapshot.objectMarkups,
    plots: snapshot.plots
      .filter((entry) => ids.has(entry.id))
      .map((plot) => ({
        ...plot,
        ...(plot.study?.investigations && {
          study: studyConfiguration(plot.study),
          investigationCount: plot.study.investigations.length,
        }),
        ...plotConfiguration(session.state, plot),
      })),
    worksheetModels: snapshot.worksheetModels.filter((entry) =>
      ids.has(entry.id),
    ),
    analyses: snapshot.analyses.filter((entry) => ids.has(entry.id)),
    artifacts: snapshot.artifacts.filter(
      (entry) =>
        ids.has(entry.id) || entry.views?.some((view) => ids.has(view.id)),
    ),
    calculationSummaries: snapshot.scene.groups.flatMap((group) =>
      group.calculation && summaryProjection
        ? [
            {
              group: group.id,
              ...calculationSummary(group, summaryProjection, session.state),
            },
          ]
        : [],
    ),
    scene: {
      ...snapshot.scene,
      viewpoints: snapshot.scene.viewpoints.map(
        ({ id, name, camera, scope }) => ({ id, name, camera, scope }),
      ),
    },
  });
}
