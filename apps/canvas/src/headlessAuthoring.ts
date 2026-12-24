import { bindingReading } from "./regions/indexedBindings.ts";
/** Scoped synchronous domain operations. The caller supplies lifetime/conflict guards. */
import * as f from "@manifold/foundation";
import type { SystemSpec } from "./regions/systemGraph.ts";
import type {
  ConservationNetworkSpec,
  QuantitySpecEdit,
  RegionSession,
  Point,
  SizingClosureLoop,
  SubsystemVariant,
} from "./regions/document.ts";
import {
  instantiateScopedSubsystem,
  syncScopedInstances,
  type SubsystemTemplate,
} from "./regions/scopedInstances.ts";
import { applyDslPatch } from "./regions/systemDsl.ts";
import {
  effective,
  mathematical,
  project,
} from "./regions/worksheetProjection.ts";
import { positions } from "./regions/pageLayout.ts";
import { unitLabel } from "./notebook/math.ts";
import {
  insertModel,
  inspectModel,
  instantiateModel,
  modelReference,
  publishModel,
  setModelInput,
} from "./regions/modelCommands.ts";
import type { ArchitectureRequest } from "./regions/designArchitecture.ts";
import type { LiveView } from "./regions/liveView.ts";
import { liveViews, replaceLiveView } from "./regions/assistantLiveViews.ts";
import type { ModelSource } from "./regions/authoredModels.ts";
import { modelFamilies, type ModelFamily } from "./regions/modelFamilies.ts";
import {
  insertWorksheetComponent,
  type WorksheetComponentRequest,
} from "./regions/worksheetComponents.ts";
import { HeadlessError, headlessOperation } from "./headlessErrors.ts";
import {
  designGridIssue,
  designSpaceOptions,
  type DesignSpace,
} from "./regions/designSpaceInputs.ts";
import {
  inspectEngineeringProblem,
  inspectDesignSpace,
  problemFilters,
  validateDesignPreview,
  suggestDesignSpace,
  type DesignPreview,
} from "./regions/designSpaceStudy.ts";
import {
  setDesignSpace,
  keepProblemDesign,
  keepProblemPoint,
  keepDesignPoint,
  pinDesignSpace,
} from "./regions/designSpaceEdits.ts";
import type { LiveSourceOptions } from "./regions/liveDesignSource.ts";
import {
  inspectLiveDesign,
  inspectLiveSource,
} from "./regions/liveDesignQuery.ts";
import { branchSearch, type SearchBranch } from "./regions/searchBranch.ts";
import type { LiveRequest } from "./regions/liveDesign.ts";
import { inspectAdaptiveDesign } from "./regions/adaptiveDesign.ts";
import {
  adaptiveBudgets,
  adaptiveQuery,
  type AdaptiveQuery,
} from "./regions/adaptiveQuery.ts";

import {
  saveDiscovery,
  removeDiscovery,
  inspectDiscoveries,
  type DiscoverySettings,
} from "./regions/savedDiscovery.ts";
import {
  saveEngineeringProblem,
  removeEngineeringProblem,
  type EngineeringProblemSettings,
} from "./regions/engineeringProblems.ts";
export function modelInfo(session: RegionSession, item: string) {
  const revision = f.current(session.document, item);
  if (!revision)
    throw new HeadlessError("ITEM_NOT_FOUND", "Model item not found", { item });
  if (revision.schema !== "scalar-model-instance@1")
    throw new HeadlessError(
      "UNSUPPORTED_CONTENT",
      "Item is not a scalar model instance",
      { item, schema: revision.schema },
    );
  return headlessOperation("inspectModel", () => inspectModel(session, item));
}

export function worksheetSnapshot(session: RegionSession) {
  const page = session.state,
    projection = project(page),
    layout = positions(page);
  return f.freeze({
    documentId: session.document.id,
    context: page.active,
    ...(page.numberFormat && { numberFormat: page.numberFormat }),
    ...(page.regions.some((r) => r.liveView) && {
      liveViews: liveViews(page),
    }),
    ...(page.networks?.length && {
      networks: page.networks,
    }),
    regions: effective(page).map((region) => {
      const statement = projection.statements.get(region.id);
      const reading = region.indexedBinding && bindingReading(page, region.id);
      const diagnostic =
        region.indexedBinding && !reading?.text
          ? (reading?.error ?? "Waiting for the local CSV calculation.")
          : (projection.errors.get(region.id) ?? null);
      const quantity =
        !diagnostic && statement
          ? projection.solved.values.get(statement.name)
          : undefined;
      return {
        id: region.id,
        text: region.text,
        mathVersion: region.mathVersion ?? 1,
        kind: projection.kinds[region.id],
        position: layout[region.id],
        ...(region.displayUnit ? { displayUnit: region.displayUnit } : {}),
        ...(region.quantity ? { quantitySpec: region.quantity } : {}),
        ...(region.numberFormat && { numberFormat: region.numberFormat }),
        ...(region.equationDisplay
          ? { equationDisplay: region.equationDisplay }
          : {}),
        ...(region.equationWidth !== undefined
          ? { equationWidth: region.equationWidth }
          : {}),
        name: statement?.anonymous
          ? null
          : (statement?.name ?? region.indexedBinding?.name ?? null),
        quantity: quantity ? { ...quantity, unit: unitLabel(quantity) } : null,
        diagnostic,
        constraint: projection.solved.constraints.get(region.id) ?? null,
        editable:
          !region.liveView &&
          !region.data &&
          !region.indexedCsv &&
          !region.indexedBinding &&
          !region.external &&
          !region.source,
      };
    }),
  });
}
export type WorksheetSnapshot = ReturnType<typeof worksheetSnapshot>;
export type WorksheetPosition = Readonly<Point>;

/** Authored state only. Diff and discovery never run a grid implicitly. */
export function designSnapshot(session: RegionSession) {
  const { plots, contexts, active } = session.state;
  return f.freeze({
    documentId: session.document.id,
    problems: session.state.problems ?? [],
    designViews: session.state.regions.flatMap((r) =>
      r.liveView?.panels.some((p) => p.kind === "space" || p.kind === "search")
        ? [{ id: r.id, view: r.liveView }]
        : [],
    ),
    plots: plots.map(({ id, input, output, extraOutputs, study }) => ({
      id,
      input,
      output,
      extraOutputs: extraOutputs ?? [],
      study: study ?? null,
    })),
    scenarios: contexts.map(({ id, label, base, overrides }) => ({
      id,
      label,
      active: id === active,
      base,
      overrides,
    })),
  });
}

/** Keep grid indices and adaptive sample indices in distinct namespaces. */
export type DesignQuery =
  | DesignPreview
  | Readonly<{ live: true; discovery?: never }>
  | Readonly<{ live: LiveRequest; discovery?: true }>
  | Readonly<{
      adaptive: AdaptiveQuery;
      caseIndex?: DesignPreview["caseIndex"];
    }>;

export type DesignTarget =
  | string
  | { problem: string }
  | { source: string; sourceOptions?: LiveSourceOptions };

export function inspectDesign(
  session: RegionSession,
  target?: DesignTarget,
  offset = 0,
  limit = 25,
  preview?: DesignQuery,
) {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new HeadlessError(
      "INVALID_INPUT",
      "Use a nonnegative offset and a limit of 1–100.",
    );
  const page = session.state;
  const discovery = {
    ...designSnapshot(session),
    problems: (page.problems ?? []).map((problem) => ({
      ...problem,
      ...adaptiveBudgets(problem),
      ...inspectDiscoveries(page, problem),
    })),
  };
  if (target && typeof target === "object" && "source" in target) {
    if (
      typeof target.source !== "string" ||
      Array.isArray(target) ||
      Object.keys(target).some(
        (key) => !["source", "sourceOptions"].includes(key),
      ) ||
      !preview ||
      typeof preview !== "object" ||
      Array.isArray(preview) ||
      !("live" in preview) ||
      Object.keys(preview).some((key) => key !== "live" && key !== "discovery")
    )
      throw new HeadlessError(
        "INVALID_INPUT",
        "Use a source ID and optional sourceOptions with live only.",
      );
    return f.freeze({
      ...discovery,
      explorer: inspectLiveSource(
        page,
        target.source,
        target.sourceOptions,
        preview.live,
        preview.discovery,
      ),
      options: designSpaceOptions(page),
      plot: null,
      suggested: null,
      results: null,
    });
  }
  const plot = typeof target === "string" ? target : undefined;
  const named = target !== undefined && typeof target !== "string";
  if (
    named &&
    (!target ||
      typeof target.problem !== "string" ||
      Object.keys(target).some((k) => k !== "problem"))
  )
    throw new HeadlessError(
      "INVALID_INPUT",
      "Choose a plot ID or a problem ID.",
    );
  const problem = named
    ? page.problems?.find((item) => item.id === target.problem)
    : undefined;
  if (named && !problem)
    throw new HeadlessError("ITEM_NOT_FOUND", "Engineering problem not found", {
      item: target.problem,
    });
  const source = page.plots.find((p) => p.id === plot);
  if (plot !== undefined && !source)
    throw new HeadlessError("ITEM_NOT_FOUND", "Worksheet plot not found", {
      item: plot,
    });
  const space = problem?.space ?? source?.study?.space;
  if (preview !== undefined && !space)
    throw new HeadlessError(
      "INVALID_INPUT",
      "Preview requires a saved problem or plot study.",
    );
  if (
    preview !== undefined &&
    (!preview || typeof preview !== "object" || Array.isArray(preview))
  )
    throw new HeadlessError(
      "INVALID_INPUT",
      "Provide a design preview object.",
    );
  if (preview && "live" in preview) {
    if (
      !problem ||
      Object.keys(preview).some((key) => key !== "live" && key !== "discovery")
    )
      throw new HeadlessError(
        "INVALID_INPUT",
        "Use live with a saved problem and optional discovery:true.",
      );
    return f.freeze({
      ...discovery,
      problem: problem.id,
      explorer: inspectLiveDesign(
        page,
        problem,
        preview.live,
        preview.discovery,
      ),
      options: designSpaceOptions(page),
      plot: null,
      suggested: null,
      results: null,
    });
  }
  const filters = {
    caseIndex: preview?.caseIndex === "all" ? -1 : preview?.caseIndex,
  };
  if (preview && "adaptive" in preview) {
    if (
      !problem ||
      Object.keys(preview).some(
        (key) => key !== "adaptive" && key !== "caseIndex",
      )
    )
      throw new HeadlessError(
        "INVALID_INPUT",
        "Use a saved problem and put adaptive sample indices inside adaptive.",
      );
    validateDesignPreview(problem.space, { caseIndex: preview.caseIndex });
    return f.freeze({
      ...discovery,
      problem: problem.id,
      explorer: {
        savedProblem: { id: problem.id, name: problem.name },
        ...inspectAdaptiveDesign(
          page,
          problem.space,
          adaptiveQuery(preview.adaptive, problem.stress),
          problemFilters(problem, filters),
          offset,
          limit,
        ),
      },
      options: designSpaceOptions(page),
      plot: null,
      suggested: null,
      results: null,
    });
  }
  const issue = problem && designGridIssue(problem.space);
  if (issue && problem && preview !== undefined)
    validateDesignPreview(problem.space, preview);
  if (issue && preview?.index !== undefined)
    throw new HeadlessError("INVALID_INPUT", issue);
  const results =
    space && !issue
      ? inspectDesignSpace(page, space, offset, limit, preview)
      : null;
  return f.freeze({
    ...discovery,
    ...(problem
      ? {
          problem: problem.id,
          explorer: inspectEngineeringProblem(
            page,
            preview?.index === undefined
              ? problem
              : {
                  ...problem,
                  space: { ...problem.space, selected: preview.index },
                },
            filters,
            offset,
            limit,
          ),
        }
      : {}),
    options: designSpaceOptions(page),
    plot: plot ?? null,
    suggested: source ? (suggestDesignSpace(page, source) ?? null) : null,
    results,
  });
}

export function createHeadlessEdits(
  session: RegionSession,
  guard: () => void,
  onFailure: (error: unknown) => void = () => {},
) {
  function run<T>(operation: string, action: () => T): T {
    try {
      guard();
      return headlessOperation(operation, action);
    } catch (error) {
      onFailure(error);
      throw error;
    }
  }
  function textInput(
    text: string,
    kind: "equation" | "note",
    version: 1 | 2 | 3 = 3,
  ) {
    if (typeof text !== "string" || !text.trim() || text.length > 5000)
      throw new HeadlessError(
        "INVALID_INPUT",
        "Use nonempty worksheet text within 5,000 characters",
        { kind },
      );
    if (mathematical(text, version) !== (kind === "equation"))
      throw new HeadlessError(
        "INVALID_INPUT",
        kind === "note"
          ? "Note text would be interpreted as mathematics; use an equation instead"
          : /[<>≤≥]/.test(text)
            ? `"${text.slice(0, 80)}" is not a check. Put one named value on the left, such as usable >= needed.`
            : `"${text.slice(0, 80)}" is not an equation. Start with a name, such as load = 5 W.`,
        { kind },
      );
  }
  function write(item: string, text: string, kind: "equation" | "note") {
    const region = session.state.regions.find((region) => region.id === item);
    if (!region)
      throw new HeadlessError("ITEM_NOT_FOUND", "Worksheet region not found", {
        item,
      });
    textInput(text, kind, region.mathVersion ?? 1);
    if (
      region.liveView ||
      region.data ||
      region.indexedCsv ||
      region.indexedBinding ||
      region.external ||
      region.source
    )
      throw new HeadlessError(
        "UNSUPPORTED_CONTENT",
        "Use a plain text worksheet region",
        { item },
      );
    const result = session.write(item, text);
    if (!result.ok)
      throw new HeadlessError(
        "OPERATION_REJECTED",
        result.error ?? "Worksheet edit rejected",
        { item },
      );
  }
  function create(
    text: string,
    kind: "equation" | "note",
    at?: WorksheetPosition,
  ) {
    textInput(text, kind);
    if (at && (!Number.isFinite(at.x) || !Number.isFinite(at.y)))
      throw new HeadlessError(
        "INVALID_INPUT",
        "Use finite worksheet coordinates",
        { kind },
      );
    const item = session.create(at);
    write(item, text, kind);
    return item;
  }
  return Object.freeze({
    createEquation(text: string, at?: WorksheetPosition) {
      return run("createEquation", () => create(text, "equation", at));
    },
    updateEquation(item: string, text: string) {
      return run("updateEquation", () => write(item, text, "equation"));
    },
    setQuantitySpec(item: string, spec: QuantitySpecEdit | null) {
      return run("setQuantitySpec", () => {
        if (!session.state.regions.some((r) => r.id === item))
          throw new HeadlessError(
            "ITEM_NOT_FOUND",
            "Worksheet region not found",
            { item },
          );
        try {
          session.setQuantitySpec(item, spec);
        } catch (err) {
          throw new HeadlessError("INVALID_INPUT", (err as Error).message, {
            item,
          });
        }
      });
    },
    enableScientificMath(item: string) {
      return run("enableScientificMath", () =>
        session.enableScientificMath(item),
      );
    },
    enableScientificMathV3(item: string) {
      return run("enableScientificMathV3", () =>
        session.enableScientificMathV3(item),
      );
    },
    createNote(text: string, at?: WorksheetPosition) {
      return run("createNote", () => create(text, "note", at));
    },
    updateNote(item: string, text: string) {
      return run("updateNote", () => write(item, text, "note"));
    },
    createPlot(
      output: string,
      input: string,
      extraOutputs: readonly string[] = [],
      at?: WorksheetPosition,
    ) {
      return run("createPlot", () => {
        const plot = session.addPlot(output, input, extraOutputs);
        if (at !== undefined) session.arrange({ [plot]: at });
        return plot;
      });
    },
    branchSearch(request: SearchBranch) {
      return run("branchSearch", () => branchSearch(session, request));
    },
    createLiveView(view: LiveView, at?: WorksheetPosition, scope?: string) {
      return run("createLiveView", () => {
        if (
          scope !== undefined &&
          !session.state.models?.some((model) => model.id === scope)
        )
          throw Error("Choose an existing worksheet model scope.");
        return session.createLiveView(view, at, scope);
      });
    },
    setLiveView(id: string, view: LiveView, preserveSelection?: boolean) {
      return run("setLiveView", () =>
        session.setLiveView(
          id,
          replaceLiveView(session.state, id, view, preserveSelection),
        ),
      );
    },
    setSystemGraph(problem: string, spec: SystemSpec) {
      return run("setSystemGraph", () =>
        session.editEngineeringProblem({ system: { problem, spec } }),
      );
    },
    saveArchitecture(request: ArchitectureRequest) {
      return run("saveArchitecture", () => session.saveArchitecture(request));
    },
    selectScenario(scenario: string) {
      return run("selectScenario", () => {
        if (!session.state.contexts.some((c) => c.id === scenario))
          throw Error("Unknown design scenario.");
        session.switchContext(scenario);
      });
    },
    saveEngineeringProblem(settings: EngineeringProblemSettings) {
      return run("saveEngineeringProblem", () =>
        saveEngineeringProblem(session, settings),
      );
    },
    saveDiscovery(settings: DiscoverySettings) {
      return run("saveDiscovery", () => saveDiscovery(session, settings));
    },
    removeDiscovery(problem: string, id: string) {
      return run("removeDiscovery", () =>
        removeDiscovery(session, problem, id),
      );
    },
    removeEngineeringProblem(id: string) {
      return run("removeEngineeringProblem", () =>
        removeEngineeringProblem(session, id),
      );
    },
    keepProblemDesign(
      problem: string,
      inputs: Record<string, number>,
      name: string,
      stress?: boolean,
    ) {
      return run("keepProblemDesign", () =>
        keepProblemDesign(session, problem, inputs, name, stress),
      );
    },
    keepProblemPoint(problem: string, index: number, name: string) {
      return run("keepProblemPoint", () =>
        keepProblemPoint(session, problem, index, name),
      );
    },
    setDesignSpace(plot: string, space: DesignSpace | null) {
      return run("setDesignSpace", () => setDesignSpace(session, plot, space));
    },
    pinDesignSpace(
      plot: string,
      readings?: readonly string[],
      at?: WorksheetPosition,
    ) {
      return run("pinDesignSpace", () =>
        pinDesignSpace(session, plot, readings, at),
      );
    },
    keepDesignPoint(plot: string, index: number, name: string) {
      return run("keepDesignPoint", () =>
        keepDesignPoint(session, plot, index, name),
      );
    },
    createReusableModel(
      name: string,
      source: ModelSource,
      at: WorksheetPosition,
    ) {
      return run("createReusableModel", () => {
        if (
          !at ||
          ![at.x, at.y].every(
            (value) => Number.isFinite(value) && Math.abs(value) <= 1e6,
          )
        )
          throw new HeadlessError(
            "INVALID_INPUT",
            "Choose canvas coordinates within ±1,000,000",
          );
        // Pin an instance of the new definition in this same staged edit.
        const definition = publishModel(session, name, source);
        return instantiateModel(
          session,
          modelReference(session.document, definition),
          { x: at.x, y: at.y },
        );
      });
    },
    insertWorksheetComponent(request: WorksheetComponentRequest) {
      return run("insertWorksheetComponent", () =>
        insertWorksheetComponent(session, request),
      );
    },
    createModel(family: ModelFamily) {
      return run("createModel", () => {
        if (!Object.hasOwn(modelFamilies, family))
          throw new HeadlessError("INVALID_INPUT", "Unknown model family", {
            family,
          });
        return insertModel(session, family, { x: 100, y: 100 });
      });
    },
    setModelInput(item: string, port: string, value: number) {
      return run("setModelInput", () => {
        const info = modelInfo(session, item);
        if (
          !Object.hasOwn(info.definition.inputs, port) ||
          !Number.isFinite(value) ||
          Math.abs(value) > 1e12
        )
          throw new HeadlessError(
            "INVALID_INPUT",
            "Use an existing input port and a finite model input within ±1e12",
            { item, port },
          );
        setModelInput(session, item, port, value);
      });
    },
    createWorksheetModel(spec: {
      name: string;
      members: string[];
      inputs: string[];
      outputs: string[];
      folded?: boolean;
      at?: WorksheetPosition;
    }): string {
      return run("createWorksheetModel", () => {
        if (!spec || typeof spec !== "object" || Array.isArray(spec))
          throw new HeadlessError(
            "INVALID_INPUT",
            "Provide a worksheet model specification",
          );
        if (
          typeof spec.name !== "string" ||
          !spec.name.trim() ||
          spec.name.length > 80
        )
          throw new HeadlessError(
            "INVALID_INPUT",
            "Choose a model name of 1–80 characters",
          );
        if (
          !Array.isArray(spec.members) ||
          !Array.isArray(spec.inputs) ||
          !Array.isArray(spec.outputs)
        )
          throw new HeadlessError(
            "INVALID_INPUT",
            "Provide members, inputs, and outputs arrays",
          );
        if (
          spec.at !== undefined &&
          (!spec.at ||
            !Number.isFinite(spec.at.x) ||
            !Number.isFinite(spec.at.y) ||
            Math.abs(spec.at.x) > 1e6 ||
            Math.abs(spec.at.y) > 1e6)
        )
          throw new HeadlessError(
            "INVALID_INPUT",
            "Choose canvas coordinates within ±1,000,000",
          );
        const id = `model-${crypto.randomUUID()}`;
        session.createWorksheetModel(
          {
            id,
            name: spec.name.trim(),
            members: [...spec.members],
            inputs: [...spec.inputs],
            outputs: [...spec.outputs],
            ...(spec.folded ? { presentation: { folded: true as const } } : {}),
          },
          spec.at ? { x: spec.at.x, y: spec.at.y } : undefined,
        );
        return id;
      });
    },
    setModelVariants(
      modelId: string,
      variants: SubsystemVariant[],
      activeVariant?: string,
    ): void {
      return run("setModelVariants", () => {
        if (typeof modelId !== "string" || !modelId.trim())
          throw new HeadlessError("INVALID_INPUT", "Choose a model ID");
        if (!Array.isArray(variants))
          throw new HeadlessError(
            "INVALID_INPUT",
            "Provide an array of subsystem variants",
          );
        if (!session.state.models?.some((m) => m.id === modelId))
          throw new HeadlessError(
            "ITEM_NOT_FOUND",
            "Subsystem model not found",
            { item: modelId },
          );
        session.setModelVariants(modelId, variants, activeVariant);
      });
    },
    switchModelVariant(modelId: string, variantId: string): void {
      return run("switchModelVariant", () => {
        if (typeof modelId !== "string" || !modelId.trim())
          throw new HeadlessError("INVALID_INPUT", "Choose a model ID");
        if (typeof variantId !== "string" || !variantId.trim())
          throw new HeadlessError("INVALID_INPUT", "Choose a variant ID");
        const model = session.state.models?.find((m) => m.id === modelId);
        if (!model)
          throw new HeadlessError(
            "ITEM_NOT_FOUND",
            "Subsystem model not found",
            { item: modelId },
          );
        if (!model.variants?.some((v) => v.id === variantId))
          throw new HeadlessError(
            "ITEM_NOT_FOUND",
            "Subsystem variant not found",
            { item: variantId },
          );
        session.switchModelVariant(modelId, variantId);
      });
    },
    setSizingClosure(
      loop: Omit<SizingClosureLoop, "id"> & { id?: string },
    ): string {
      return run("setSizingClosure", () => {
        if (!loop || typeof loop !== "object" || Array.isArray(loop))
          throw new HeadlessError(
            "INVALID_INPUT",
            "Provide a sizing closure loop specification",
          );
        return session.setSizingClosure(loop);
      });
    },
    removeSizingClosure(id: string): void {
      return run("removeSizingClosure", () => {
        if (typeof id !== "string" || !id.trim())
          throw new HeadlessError(
            "INVALID_INPUT",
            "Choose a sizing closure ID",
          );
        if (!session.state.closures?.some((c) => c.id === id))
          throw new HeadlessError(
            "ITEM_NOT_FOUND",
            "Sizing closure loop not found",
            { item: id },
          );
        session.removeSizingClosure(id);
      });
    },
    setConservationNetwork(spec: ConservationNetworkSpec): string {
      return run("setConservationNetwork", () => {
        if (!spec || typeof spec !== "object" || Array.isArray(spec))
          throw new HeadlessError(
            "INVALID_INPUT",
            "Provide a conservation network specification",
          );
        try {
          return session.setConservationNetwork(spec);
        } catch (err) {
          throw new HeadlessError("INVALID_INPUT", (err as Error).message);
        }
      });
    },
    removeConservationNetwork(id: string): void {
      return run("removeConservationNetwork", () => {
        if (typeof id !== "string" || !id.trim())
          throw new HeadlessError(
            "INVALID_INPUT",
            "Choose a conservation network ID",
          );
        if (!session.state.networks?.some((n) => n.id === id))
          throw new HeadlessError(
            "ITEM_NOT_FOUND",
            "Conservation network not found",
            { item: id },
          );
        session.removeConservationNetwork(id);
      });
    },
    instantiateScopedSubsystem(
      template: SubsystemTemplate,
      options: {
        prefix: string;
        name?: string;
        bindings?: Record<string, string>;
        at?: WorksheetPosition;
        folded?: boolean;
      },
    ) {
      return run("instantiateScopedSubsystem", () => {
        if (!options || typeof options !== "object" || Array.isArray(options))
          throw new HeadlessError(
            "INVALID_INPUT",
            "Provide scoped subsystem instantiation options",
          );
        if (
          options.at !== undefined &&
          (!options.at ||
            !Number.isFinite(options.at.x) ||
            !Number.isFinite(options.at.y) ||
            Math.abs(options.at.x) > 1e6 ||
            Math.abs(options.at.y) > 1e6)
        )
          throw new HeadlessError(
            "INVALID_INPUT",
            "Choose canvas coordinates within ±1,000,000",
          );
        return instantiateScopedSubsystem(session, template, {
          ...options,
          ...(options.at ? { at: { x: options.at.x, y: options.at.y } } : {}),
        });
      });
    },
    syncScopedInstances(
      template: SubsystemTemplate,
      options?: {
        instanceIds?: string[];
        preserveInputOverrides?: boolean;
      },
    ) {
      return run("syncScopedInstances", () => {
        if (
          options !== undefined &&
          (!options || typeof options !== "object" || Array.isArray(options))
        )
          throw new HeadlessError(
            "INVALID_INPUT",
            "Provide valid syncScopedInstances options",
          );
        return syncScopedInstances(session, template, options);
      });
    },
    applyDslPatch(source: string) {
      return run("applyDslPatch", () => {
        if (typeof source !== "string" || !source.trim())
          throw new HeadlessError(
            "INVALID_INPUT",
            "Provide non-empty System DSL source",
          );
        return applyDslPatch(session, source);
      });
    },
  });
}

/** Available only during the synchronous callback. No execution, I/O, history or owner escape. */
export type HeadlessEdits = ReturnType<typeof createHeadlessEdits>;
