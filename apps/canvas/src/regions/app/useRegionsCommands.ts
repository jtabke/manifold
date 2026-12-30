import {
  createElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { Layers, MessageSquare, MoreHorizontal } from "lucide-react";
import type { Artifact, ArtifactFocus } from "../artifacts";
import type { ModelSource } from "../authoredModels";
import {
  editCanvasSearch,
  pickQuickDesignSource,
  placeCanvasView,
  quickDesignSpace,
  type SearchEdit,
} from "../canvasSearchEdits";
import type { DeletionBlocker } from "../deletionReferences";
import type { Page, Point, RegionSession } from "../document";
import { project } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import type { ExternalComputeNodeSpec } from "../externalCompute";
import { applyGoal } from "../goalSeek";
import { linkedPosition } from "../indexedLinks";
import { canvasScroll as viewportScroll } from "../interaction/canvasViewport";
import {
  commandSubject,
  commandTarget,
  markingCommands,
  requestedPlotCommand,
  resolveCommands,
  searchCommands,
  toolbarCommands,
  workspaceCommands as resolveWorkspaceCommands,
  type CanvasCommand,
  type CommandContext,
  type CommandRequest,
  type CommandSelection,
  type CommandTarget,
} from "../interaction/commands";
import { isCanvasControlEvent } from "../interaction/modalInput";
import type { useCanvasNavigation } from "../interaction/useCanvasNavigation";
import type { useRelationshipNavigation } from "../interaction/useRelationshipNavigation";
import { plotChoices } from "../linking";
import { constraintSearchSource, liveDesignSource } from "../liveDesignSource";
import { viewFromSelection, type LiveView } from "../liveView";
import type { ActionMenuLocation } from "../renderers/CanvasActionMenu";
import type { BranchPeel } from "../renderers/CanvasSpatialHud";
import { presentCommand } from "../renderers/commandPresentation";
import type { DataSelection } from "../renderers/DatasetViews";
import { useDrawingActions } from "../renderers/DrawingCanvas";
import {
  createReferenceImage,
  prepareReferenceImageFile,
} from "../referenceImages";
import { createDerivation } from "../derivations";
import { createSystemBlock, systemBlocks } from "../systemBlocks";
import type { AcceptGoal } from "../renderers/GoalSeek";
import type { CanvasLink } from "../renderers/LinkedProbe";
import type { PlotReview } from "../renderers/PlotModelReview";
import {
  exportSelectionPng,
  type PngBackground,
} from "../renderers/selectionPng";
import type { CanvasLens } from "../renderers/TacticalHud";
import type { SubsystemTemplate } from "../scopedInstances";
import type { CanvasFrame, CanvasRect } from "../selection";
import type { SizingClosureResult } from "../sizingClosure";
import { panelSide } from "../workspaceChrome";
import { planWorkspace, type WorkspacePlan } from "../workspaceLayout";
import type { TraceRequest } from "../worksheetTrace";
import type { canvasViewSelection } from "./canvasViewSelection";
import { dispatchCanvasCommand } from "./dispatchCanvasCommand";
import {
  applyInspectorDsl,
  createAgentCanvasPort,
  createBranchPeelHandler,
  createCommitWorksheetInputsAction,
  createInspectorExternalNode,
  createSocketGestureHandler,
  insertInspectorEquation,
  syncInspectorTemplate,
} from "./regionsActions";
import {
  computeClosureCandidate,
  computeGestureHint,
  computeLeaderRegion,
  computeSystemHealth,
  findRequestedLink,
  noSelection,
  type LinkMenuState,
} from "./regionsHelpers";
import type { RegionsLiveState } from "./regionsOverlays";
import type { useCanvasOverlaps } from "./useCanvasOverlaps";
import type { useCanvasScene } from "./useCanvasScene";
import type { CanvasTabControls } from "./useCanvasTabs";
import type { useModels } from "./useModels";
import type { WorkspaceChromeState } from "./useWorkspaceChrome";
import type { ShortcutAction } from "../interaction/shortcutBindings";

type ViewSelectionRead = ReturnType<
  ReturnType<typeof canvasViewSelection>["read"]
>;

export type RegionsFeedback = {
  text: string;
  at?: Point;
  transient?: true;
  deletion?: {
    workspace: string;
    ids: string[];
    blockers: readonly DeletionBlocker[];
    note?: string;
  };
};

export type UseRegionsCommandsOptions = {
  session: RegionSession;
  page: Page;
  accepted: ReturnType<typeof project>;
  acceptedDocument: RegionSession["document"];
  trialPage: Page;
  artifacts: Artifact[];
  artifactMode: boolean;
  canvas: RefObject<HTMLDivElement | null>;
  csvFile: RefObject<HTMLInputElement | null>;
  zoom: number;
  dashboard: string[] | undefined;
  systemActive: boolean;
  presenting: boolean;
  reviewMode: boolean;
  setReviewMode: Dispatch<SetStateAction<boolean>>;
  canvasLens: CanvasLens;
  altHeld: boolean;
  branchPeel: BranchPeel | undefined;
  setBranchPeel: Dispatch<SetStateAction<BranchPeel | undefined>>;
  setSocketWire: Dispatch<
    SetStateAction<
      { x1: number; y1: number; x2: number; y2: number } | undefined
    >
  >;
  setSizingClosure: Dispatch<SetStateAction<SizingClosureResult | undefined>>;
  chrome: WorkspaceChromeState;
  spatial: ReturnType<typeof useCanvasScene>;
  hierarchy: ReturnType<typeof useModels>;
  navigation: ReturnType<typeof useCanvasNavigation>;
  relationshipNav: ReturnType<typeof useRelationshipNavigation>;
  overlaps: ReturnType<typeof useCanvasOverlaps>;
  tabViews: CanvasTabControls;
  agentCanvas: ReturnType<typeof createAgentCanvasPort>;
  drawing: ViewSelectionRead["drawing"];
  independentViews: ViewSelectionRead["models"];
  canvasProbes: RefObject<Map<string, CanvasLink>>;
  actionPointer: RefObject<Point | undefined>;
  skipBlur: RefObject<boolean>;
  revealAreaCanvas: RefObject<(() => void) | undefined>;
  editing: string | undefined;
  commit: (continuation?: boolean) => boolean;
  exploration: unknown;
  variation: unknown;
  gestureActive: boolean;
  marquee: boolean;
  selectionBounds: CanvasRect | undefined;
  canvasSelection: string[];
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  selected: string | undefined;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  selectedId: string | undefined;
  selectedPlot: Page["plots"][number] | undefined;
  selectionDetail: CommandSelection | undefined;
  setSelectionDetail: Dispatch<SetStateAction<CommandSelection | undefined>>;
  setAreaSelection: Dispatch<SetStateAction<string | undefined>>;
  setArtifactFocus: Dispatch<SetStateAction<ArtifactFocus | undefined>>;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  dataSelection: DataSelection | undefined;
  setDataSelection: Dispatch<SetStateAction<DataSelection | undefined>>;
  collapsedData: string[];
  setCollapsedData: Dispatch<SetStateAction<string[]>>;
  canLink: boolean;
  linked: CanvasLink | undefined;
  setCanvasLink: Dispatch<SetStateAction<CanvasLink | undefined>>;
  liveTrial: { source: string; inputs: Record<string, number> } | undefined;
  setLiveTrial: Dispatch<
    SetStateAction<
      { source: string; inputs: Record<string, number> } | undefined
    >
  >;
  setLive: Dispatch<SetStateAction<RegionsLiveState | undefined>>;
  setLinkMenu: Dispatch<SetStateAction<LinkMenuState | undefined>>;
  setTraceRequest: Dispatch<SetStateAction<TraceRequest | undefined>>;
  setPinnedResults: Dispatch<SetStateAction<string[]>>;
  setModelTrace: Dispatch<SetStateAction<string | undefined>>;
  setPlotReview: Dispatch<SetStateAction<PlotReview | undefined>>;
  setLayoutReview: Dispatch<
    SetStateAction<
      | {
          plan: WorkspacePlan;
          document: RegionSession["document"];
        }
      | undefined
    >
  >;
  setAuthoringModel: Dispatch<
    SetStateAction<{ source: ModelSource; at: Point } | undefined>
  >;
  setReferenceEditor: Dispatch<SetStateAction<string | undefined>>;
  setPngTarget: Dispatch<SetStateAction<CommandTarget | undefined>>;
  setCleanupOpen: Dispatch<SetStateAction<boolean>>;
  setHistory: Dispatch<SetStateAction<boolean>>;
  palette: "slash" | "search" | undefined;
  setPalette: Dispatch<SetStateAction<"slash" | "search" | undefined>>;
  query: string;
  closePalette: () => void;
  paletteOpen: (kind: "slash" | "search") => void;
  actionMenu: ActionMenuLocation | undefined;
  setActionMenu: Dispatch<SetStateAction<ActionMenuLocation | undefined>>;
  openActionMenu: (
    x: number,
    y: number,
    target?: string,
    mode?: "pie" | "context",
    held?: boolean,
  ) => void;
  choosingOverlap: boolean;
  setChoosingOverlap: Dispatch<SetStateAction<boolean>>;
  pickOverlap: (id: string | undefined) => void;
  objectLabel: (id: string) => string;
  fitSelectionIds: string[];
  visibleFitIds: (ids: readonly string[]) => string[];
  fitAll: () => void;
  fitSelection: (ids: readonly string[], compare?: boolean) => true | undefined;
  canvasPoint: (clientX: number, clientY: number) => Point;
  readCanvasFrames: (ids?: ReadonlySet<string>) => CanvasFrame[];
  revealCommandObject: (id: string) => void;
  revealCanvasObject: (
    id: string,
    tab?: string,
    focus?: boolean,
  ) => Promise<boolean>;
  finishCommandEdit: () => boolean;
  navigateAfterEditing: (navigate: () => void) => void;
  beforeModelAction: () => boolean;
  scrubFor: (id: string) => unknown;
  openLiveDesign: (source?: string, initial?: string, entry?: string) => void;
  openAssistant: (
    at: Point,
    focus?: string[],
    question?: string,
    submit?: boolean,
  ) => boolean;
  begin: (id: string, span?: { start: number; end: number }) => void;
  startVariation: (id: string) => void;
  inspectConnections: (source: string, at?: Point) => void;
  openValueTrace: (id: string, symbol?: string) => void;
  branchFor: (id?: string) => void;
  pickConnection: (source?: string, target?: string) => void;
  fresh: (at?: Point, text?: string) => void;
  writingPoint: () => Point;
  createArtifact: (
    outputId: string,
    inputId: string,
    request?: string,
  ) => string | undefined;
  chooseData: (selection: DataSelection) => void;
  openDataReview: (
    dataset: string,
    columns: number[],
    rows: number[],
    output?: string,
    at?: Point,
  ) => void;
  prepareModel: (ids: string[], folded?: boolean) => void;
  organizeSelection: () => void;
  groupSelection: () => void;
  duplicateSelected: () => void;
  deleteSelected: () => void;
  nudgeSelection: (delta: Point) => void;
  undo: (mode?: "workspace" | "artifact" | "recovery") => void;
  openShortcuts: () => void;
  performShortcut: (action: ShortcutAction) => void;
  newCanvas: () => void;
  pickWorkspace: () => Promise<void>;
  saveWorkspaceFile: (mode?: "download") => Promise<void>;
  downloadJsonCanvas: () => void;
  openSystem: () => void;
  setMessage: (text: string) => void;
  setFeedback: Dispatch<SetStateAction<RegionsFeedback>>;
};

type LinkSelectionResult =
  | { ok: true; source: CanvasLink }
  | { ok: false; reason: "unloaded" | "no-shared-input" };

/** Validates that all selected searches have loaded probes and share at least one held input. */
function resolveLinkSelection(
  selection: readonly string[],
  probes: ReadonlyMap<string, CanvasLink>,
): LinkSelectionResult {
  const [source, ...rest] = selection.map((id) => probes.get(id));
  if (!source || rest.some((item) => !item)) {
    return { ok: false, reason: "unloaded" };
  }
  const sourceIds = Object.keys(source.inputs);
  if (
    !sourceIds.length ||
    rest.some(
      (item) => item && !sourceIds.some((id) => Object.hasOwn(item.inputs, id)),
    )
  ) {
    return { ok: false, reason: "no-shared-input" };
  }
  return { ok: true, source };
}

export function useRegionsCommands(o: UseRegionsCommandsOptions) {
  const {
    session,
    page,
    accepted,
    acceptedDocument,
    trialPage,
    artifacts,
    artifactMode,
    canvas,
    csvFile,
    zoom,
    dashboard,
    systemActive,
    presenting,
    reviewMode,
    setReviewMode,
    canvasLens,
    altHeld,
    branchPeel,
    setBranchPeel,
    setSocketWire,
    setSizingClosure,
    chrome,
    spatial,
    hierarchy,
    navigation,
    relationshipNav,
    overlaps,
    tabViews,
    agentCanvas,
    drawing,
    independentViews,
    canvasProbes,
    actionPointer,
    skipBlur,
    revealAreaCanvas,
    editing,
    commit,
    exploration,
    variation,
    gestureActive,
    marquee,
    selectionBounds,
    canvasSelection,
    setCanvasSelection,
    selected,
    setSelected,
    selectedId,
    selectedPlot,
    selectionDetail,
    setSelectionDetail,
    setAreaSelection,
    setArtifactFocus,
    setTerm,
    setOverlay,
    dataSelection,
    setDataSelection,
    collapsedData,
    setCollapsedData,
    canLink,
    linked,
    setCanvasLink,
    liveTrial,
    setLiveTrial,
    setLive,
    setLinkMenu,
    setTraceRequest,
    setPinnedResults,
    setModelTrace,
    setPlotReview,
    setLayoutReview,
    setAuthoringModel,
    setReferenceEditor,
    setPngTarget,
    setCleanupOpen,
    setHistory,
    palette,
    setPalette,
    query,
    closePalette,
    paletteOpen,
    actionMenu,
    setActionMenu,
    openActionMenu,
    choosingOverlap,
    setChoosingOverlap,
    pickOverlap,
    objectLabel,
    fitSelectionIds,
    visibleFitIds,
    fitAll,
    fitSelection,
    canvasPoint,
    readCanvasFrames,
    revealCommandObject,
    revealCanvasObject,
    finishCommandEdit,
    navigateAfterEditing,
    beforeModelAction,
    scrubFor,
    openLiveDesign,
    openAssistant,
    begin,
    startVariation,
    inspectConnections,
    openValueTrace,
    branchFor,
    pickConnection,
    fresh,
    writingPoint,
    createArtifact,
    chooseData,
    openDataReview,
    prepareModel,
    organizeSelection,
    groupSelection,
    duplicateSelected,
    deleteSelected,
    nudgeSelection,
    undo,
    openShortcuts,
    performShortcut,
    newCanvas,
    pickWorkspace,
    saveWorkspaceFile,
    downloadJsonCanvas,
    openSystem,
    setMessage,
    setFeedback,
  } = o;

  const [recentCommands, setRecentCommands] = useState<string[]>([]);

  const commandContextFor = (
    id?: string,
    detail = selectionDetail,
    ids: string[] = [],
  ): CommandContext => {
    const target = commandTarget(
      accepted,
      id,
      detail,
      ids,
      page.regions.some((r) => r.id === id && (r.data || r.indexedCsv)),
      !!page.models?.some((m) => m.id === id),
    );
    return {
      page,
      projection: accepted,
      target,
      artifacts,
      columns:
        dataSelection && dataSelection.dataset === id
          ? dataSelection.columns
          : [],
      previewActive: !!exploration,
      canVary: !!target.id && !!scrubFor(target.id),
      collapsed: !!id && collapsedData.includes(id),
      canUndo: session.canUndo || !!exploration,
      supportsArtifacts: artifactMode,
    };
  };

  const toggleDataset = (id: string) =>
    setCollapsedData((ids) =>
      ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id],
    );

  const pinResult = (id: string) => {
    if (!accepted.statements.has(id)) return;
    const side = panelSide(chrome.preferences.layout, "response"),
      group = side && chrome.preferences.layout.groups[side];
    if (
      (!group || group.collapsed || group.active !== "response") &&
      !chrome.show("response", true)
    )
      return;
    setPinnedResults((ids) =>
      ids.includes(id)
        ? ids
        : [...ids.filter((key) => page.regions.some((r) => r.id === key)), id],
    );
  };

  const toggleModelFold = (id: string) => {
    const model = page.models?.find((m) => m.id === id);
    if (!model || !finishCommandEdit()) return;
    if (exploration) {
      setMessage("Finish the current preview before changing the model view.");
      return;
    }
    const expand = !!model.presentation?.folded;
    try {
      session.setWorksheetModelFolded(id, !expand);
      setModelTrace(undefined);
      setCanvasSelection([]);
      setSelected(id);
      if (expand && hierarchy.level(id) === "compact")
        hierarchy.chooseDetail(id, "interface");
      else requestAnimationFrame(() => revealCommandObject(id));
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const togglePlotMath = (id: string) => {
    const plot = page.plots.find((p) => p.id === id);
    if (exploration) {
      setMessage(
        "Accept or revert the current preview before changing plot math.",
      );
      return;
    }
    if (!plot || !finishCommandEdit()) return;
    try {
      session.setPlotMathFolded(id, !plot.mathFolded);
    } catch (error) {
      setMessage((error as Error).message);
      return;
    }
    setTraceRequest(undefined);
    setSelectionDetail(undefined);
    setCanvasSelection([id]);
    setSelected(id);
    if (plot.mathFolded)
      requestAnimationFrame(() => revealCommandObject(plot.output));
  };

  const createLivePlot = (output: string, input: string, at?: Point) => {
    if (exploration) {
      setMessage("Accept or revert the current preview before plotting.");
      return;
    }
    if (!finishCommandEdit()) return;
    try {
      const id = session.atomic((staged) => {
        const plot = staged.addPlot(output, input);
        if (at) staged.move(plot, at);
        return plot;
      });
      setLinkMenu(undefined);
      setTerm(undefined);
      setSelectionDetail(undefined);
      setCanvasSelection([id]);
      setSelected(id);
      revealAreaCanvas.current?.();
      requestAnimationFrame(() => revealCommandObject(id));
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const choosePlot = (source: string) => {
    const choices = plotChoices(session.state, source);
    if (choices.length === 1) {
      createLivePlot(choices[0].output, choices[0].input);
      return;
    }
    if (!choices.length) {
      setMessage("Select an equation with a resolved assigned input.");
      return;
    }
    const camera = viewportScroll(canvas.current);
    setTerm(undefined);
    revealAreaCanvas.current?.();
    setLinkMenu({
      source,
      mode: "plot",
      at: actionMenu?.world || {
        x: (camera.x + 180) / zoom,
        y: (camera.y + 120) / zoom,
      },
    });
  };

  const exportPng = (target: CommandTarget, background?: PngBackground) => {
    if (!canvas.current) return;
    void exportSelectionPng(canvas.current, target, zoom, background).then(
      (text) => setFeedback({ text, transient: true }),
      (error: unknown) =>
        setMessage(
          `PNG export failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
    );
  };

  const organizeWorkspace = () => {
    if (dashboard) {
      setMessage("Choose a worksheet tab to organize its layout.");
      return;
    }
    if (exploration || gestureActive || spatial.moving()) {
      setMessage("Finish the current preview or move before organizing.");
      return;
    }
    if (systemActive || spatial.focus || relationshipNav.focus) {
      setMessage("Return to the worksheet before organizing this workspace.");
      return;
    }
    if (!finishCommandEdit()) return;
    try {
      setLayoutReview({
        document: session.document,
        plan: planWorkspace(session, {
          scope: hierarchy.scope,
          context: agentCanvas.inspect(),
        }),
      });
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const acceptGoal: AcceptGoal = (plot, target, near) => {
    if (
      exploration ||
      !beforeModelAction() ||
      session.document !== acceptedDocument ||
      trialPage !== session.state
    )
      throw Error(
        "The worksheet changed. Finish any edits and set the target again.",
      );
    applyGoal(session, plot, target, near);
  };

  function requireIndexedEdit() {
    if (
      exploration ||
      !beforeModelAction() ||
      session.document !== acceptedDocument
    )
      throw Error(
        "Finish the current edit or preview before changing the analysis.",
      );
  }

  function indexedPlacement(id: string) {
    const left = viewportScroll(canvas.current).x / zoom;
    return linkedPosition(page, id, readCanvasFrames(), {
      left,
      right: left + (canvas.current?.clientWidth || 1200) / zoom,
    });
  }

  function changeIndexedLinks(change: () => void) {
    try {
      requireIndexedEdit();
      change();
    } catch (error) {
      setMessage((error as Error).message);
    }
  }

  const placeLiveView = (view: LiveView, beside?: string) =>
    placeCanvasView(readCanvasFrames(), view, beside, {
      x: viewportScroll(canvas.current).x / zoom + 80,
      y: viewportScroll(canvas.current).y / zoom + 110,
    });

  const focusCreatedObject = (id: string, compareWith?: string) => {
    setCanvasSelection([]);
    setSelected(id);
    setAreaSelection(id);
    revealAreaCanvas.current?.();
    requestAnimationFrame(() => {
      if (compareWith && fitSelection([compareWith, id], true)) return;
      void revealCanvasObject(id, undefined, true);
    });
  };

  const commitSearch = (edit: SearchEdit) => {
    if (
      exploration ||
      !beforeModelAction() ||
      session.document !== acceptedDocument ||
      page !== session.state
    )
      throw Error("Finish the active edit or trial before saving this search.");
    const id = editCanvasSearch(session, edit, placeLiveView, hierarchy.scope);
    if (edit.kind !== "save") {
      setLive(undefined);
      if (dashboard) tabViews.openWorksheet(hierarchy.scope);
      focusCreatedObject(
        id,
        edit.kind === "fork" ? edit.origin.region : undefined,
      );
    }
  };

  const placeSearch = (
    source: string | EngineeringProblem,
    trial?: Extract<SearchEdit, { kind: "place" }>["trial"],
  ) => {
    try {
      const problem =
        typeof source === "string"
          ? accepted.kinds[source] === "constraint"
            ? (() => {
                const derived = constraintSearchSource(page, source);
                if (!derived)
                  throw Error(
                    "Choose a resolved check driven by editable worksheet inputs.",
                  );
                return derived;
              })()
            : liveDesignSource(page, source)
          : source;
      commitSearch({
        kind: "place",
        problem,
        trial,
      });
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  const dropQuickDesignSpace = (explicitAt?: Point) => {
    try {
      const preferredSource =
        selected &&
        (accepted.kinds[selected] === "equation" ||
          page.models?.some((m) => m.id === selected))
          ? selected
          : undefined;
      const res = quickDesignSpace(
        session,
        {
          ...(preferredSource ? { source: preferredSource } : {}),
          ...(explicitAt ? { at: explicitAt } : {}),
          scope: hierarchy.scope,
        },
        (view, beside) => placeLiveView(view, beside),
      );
      setSelected(res.viewId);
      requestAnimationFrame(() => fitAll());
      setMessage(
        `Placed 2D Design Space Map "${res.name}" — drag the probe to update the entire canvas live.`,
      );
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const commitWorksheetInputs = createCommitWorksheetInputsAction({
    session,
    accepted,
    setLiveTrial,
    setMessage,
  });

  const applyDslSource = (source: string) =>
    applyInspectorDsl(session, source, setMessage);

  const insertEquationFromInspector = (text: string) =>
    insertInspectorEquation({
      session,
      scope: hierarchy.scope,
      text,
      setSelected,
      setCanvasSelection,
      revealCommandObject,
      setMessage,
    });

  const syncTemplateFromInspector = (
    template: SubsystemTemplate,
    options?: { preserveInputOverrides?: boolean },
  ) => syncInspectorTemplate(session, template, options, setMessage);

  const createExternalNodeFromInspector = (
    spec: ExternalComputeNodeSpec,
    title?: string,
  ) =>
    createInspectorExternalNode({
      session,
      scope: hierarchy.scope,
      spec,
      title,
      setSelected,
      setCanvasSelection,
      revealCommandObject,
      setMessage,
    });

  const commitLiveTrial = () => {
    if (!liveTrial) return;
    commitWorksheetInputs(liveTrial.inputs, liveTrial.source);
    setLiveTrial(undefined);
  };

  const systemHealth = useMemo(
    () => computeSystemHealth(page, liveTrial?.inputs),
    [page, liveTrial?.inputs],
  );
  const quickDesignAvailable = useMemo(
    () => !!pickQuickDesignSource(page),
    [page],
  );
  const hasBlueprintOrMission = useMemo(
    () =>
      page.regions.some((r) =>
        r.liveView?.panels.some(
          (pn) =>
            pn.kind === "blueprint" ||
            pn.kind === "mission" ||
            pn.kind === "matrix" ||
            pn.kind === "crossover",
        ),
      ),
    [page.regions],
  );

  const createLiveView = (ids: readonly string[]) => {
    if (exploration || !beforeModelAction()) {
      setMessage(
        "Finish the active edit or exploration before creating a live view.",
      );
      return;
    }
    try {
      const view = viewFromSelection(session.state, ids);
      if (ids.length && !view.panels.length)
        throw Error("Choose a worksheet source, dataset or live plot.");
      if (dashboard) tabViews.openWorksheet(hierarchy.scope);
      const id = session.createLiveView(
        view,
        placeLiveView(view),
        hierarchy.scope,
      );
      focusCreatedObject(id);
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  const dispatchCommand = (command: CommandRequest) =>
    dispatchCanvasCommand(command, {
      liveDesign: (source) => openLiveDesign(undefined, source),
      createLiveView,
      session,
      accepted,
      canvas,
      zoom,
      menu: actionMenu,
      writingPoint,
      message: setMessage,
      reveal: revealCommandObject,
      worksheet: {
        edit: begin,
        vary: (id) => {
          setSelected(id);
          setSelectionDetail(undefined);
          revealCommandObject(id);
          startVariation(id);
        },
        trace: inspectConnections,
        traceValues: openValueTrace,
        pinResult,
        compare: branchFor,
        reviewLink: (source, region, symbol, at) =>
          setLinkMenu({
            source,
            mode: "review",
            at,
            target: { region, symbol },
          }),
        pickLink: pickConnection,
        write: fresh,
      },
      plots: {
        toggleMath: togglePlotMath,
        createModel: (id) => {
          if (exploration || gestureActive || spatial.moving()) {
            setMessage("Finish the preview or move before creating a model.");
            return;
          }
          if (!finishCommandEdit()) return;
          const plan = session.planModelFromPlot(id);
          setPlotReview({
            plan,
            document: session.document,
            page: session.state,
          });
        },
        choose: choosePlot,
        live: createLivePlot,
        checked: createArtifact,
        reopen: (view) =>
          spatial.setScene((scene) => ({
            ...scene,
            closed: (scene.closed || []).filter((id) => id !== view),
          })),
        code: (output, artifact) =>
          spatial.openTool("python", output, artifact),
      },
      datasets: {
        selection: dataSelection,
        choose: chooseData,
        expand: (id) => setCollapsedData((ids) => ids.filter((v) => v !== id)),
        collapse: toggleDataset,
        review: (id, columns, rows, at) =>
          openDataReview(id, columns, rows, undefined, at),
      },
      models: {
        beforeCreate: beforeModelAction,
        selected: canvasSelection,
        views: independentViews,
        author: (source, at) => setAuthoringModel({ source, at }),
        enter: (id) =>
          dashboard
            ? tabViews.openWorksheet(id)
            : navigateAfterEditing(() => hierarchy.go(id)),
        openTab: (id) => tabViews.add(id),
        detail: (id) => hierarchy.setDetail((d) => ({ ...d, [id]: "detail" })),
        toggleFold: toggleModelFold,
        group: prepareModel,
      },
      fitSelection,
      selectionPng: (target, copy) => {
        if (copy) setPngTarget(target);
        else exportPng(target);
      },
      shell: {
        "selection.organize": organizeSelection,
        "workspace.organize": organizeWorkspace,
        "workspace.dashboard": tabViews.openDashboard,
        "workspace.new-tab": () => tabViews.add(),
        "workspace.compare-tabs": () => tabViews.split(),
        "selection.group": groupSelection,
        "canvas.fit": fitAll,
        "canvas.new": newCanvas,
        "data.import": () => csvFile.current?.click(),
        "reference.add": () => setReferenceEditor("new"),
        "canvas.undo": undo,
        "help.shortcuts": openShortcuts,
        "search.open": () => paletteOpen("search"),
        "overlay.dependencies": () => setOverlay("dependencies"),
        "overlay.requirements": () => setOverlay("requirements"),
        "history.open": () => {
          if (finishCommandEdit()) setHistory(true);
        },
        "workspace.open": () => void pickWorkspace(),
        "workspace.export": () => void saveWorkspaceFile(),
        "workspace.download": () => void saveWorkspaceFile("download"),
        "workspace.export-json-canvas": downloadJsonCanvas,
        "workspace.cleanup": () => {
          if (finishCommandEdit()) setCleanupOpen(true);
        },
        "system.explore": openSystem,
        "marking.open": () => {
          const rect = canvas.current?.getBoundingClientRect();
          if (!rect) return;
          const point = actionPointer.current || {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          };
          openActionMenu(point.x, point.y, selected, "pie");
        },
      },
    });

  const executeCommand = (command: CanvasCommand) => {
    if (command.unavailable) {
      setMessage(command.unavailable);
      return;
    }
    const fit = command.id === "selection.fit" || command.id === "canvas.fit";
    if (palette && fit) closePalette();
    else setPalette(undefined);
    setActionMenu(undefined);
    if (!fit && command.id !== "quantity.trace-values")
      setTraceRequest(undefined);
    try {
      command.run();
      setRecentCommands((recent) =>
        [command.key, ...recent.filter((key) => key !== command.key)].slice(
          0,
          12,
        ),
      );
    } catch (error) {
      setMessage((error as Error).message);
    }
  };

  const showSelectionTools =
    !editing && !variation && !marquee && !spatial.moving();
  const single =
    selectionBounds && showSelectionTools && canvasSelection.length === 1
      ? canvasSelection[0]
      : undefined;

  const leaderRegion = useMemo(
    () => computeLeaderRegion(canvasProbes.current),
    [page, canvasLens, selected, linked],
  );
  const startBranchPeel = createBranchPeelHandler({
    page,
    canvasProbes,
    canvas,
    zoom,
    setBranchPeel,
  });
  const startSocketGesture = createSocketGestureHandler({
    page,
    canvas,
    zoom,
    setSocketWire,
    setSizingClosure,
    setMessage,
    placeSearch,
  });
  const closureCandidate = useMemo(
    () => computeClosureCandidate(canvasSelection, accepted),
    [canvasSelection, accepted],
  );
  const searchesSelected =
    canLink &&
    canvasSelection.length > 1 &&
    canvasSelection.every((id) => {
      const view = page.regions.find((r) => r.id === id)?.liveView;
      return view?.panels.length === 1 && view.panels[0].kind === "search";
    });
  const singleSearch = single
    ? (() => {
        const view = page.regions.find((r) => r.id === single)?.liveView;
        if (view?.panels.length !== 1 || view.panels[0].kind !== "search")
          return undefined;
        return {
          id: single,
          title: view.title,
          probe: canvasProbes.current.get(single),
        };
      })()
    : undefined;
  const pinnedRedlinePair: [string, string] | undefined = searchesSelected
    ? [canvasSelection[0], canvasSelection[1]]
    : undefined;
  const wasSearchesSelected = useRef(false);
  useEffect(() => {
    const entered = searchesSelected && !wasSearchesSelected.current;
    wasSearchesSelected.current = searchesSelected;
    if (!entered) return;
    const result = resolveLinkSelection(canvasSelection, canvasProbes.current);
    if (result.ok) {
      setCanvasLink(result.source);
    }
  }, [searchesSelected, canvasSelection]);
  const hasSearchViews = page.regions.some((r) =>
    r.liveView?.panels.some((p) => p.kind === "search"),
  );
  const gestureHint = computeGestureHint({
    dashboard,
    systemActive,
    presenting,
    branchPeel,
    altHeld,
    hasSearchViews,
    searchesSelected,
    singleSearch,
    selected,
    probes: canvasProbes.current,
    canvasSelectionCount: canvasSelection.length,
  });
  function linkSelected() {
    const result = resolveLinkSelection(canvasSelection, canvasProbes.current);
    if (!result.ok) {
      setMessage(
        result.reason === "unloaded"
          ? "Bring the selected searches into view to load their probes."
          : "Choose searches that share at least one held input to compare their probes.",
      );
      return;
    }
    setCanvasLink(result.source);
    fitSelection(canvasSelection, true);
    setSelected(result.source.source.region);
    setCanvasSelection([]);
  }

  const quickPlot = single && page.plots.find((plot) => plot.id === single);
  const quickContext = quickPlot
    ? commandContextFor(quickPlot.output, {
        owner: quickPlot.output,
        kind: "plot",
        view: quickPlot.id,
      })
    : single && page.regions.some((r) => r.id === single && !r.liveView)
      ? commandContextFor(single)
      : undefined;
  const quickCommands = quickContext
    ? toolbarCommands(
        resolveCommands(quickContext, dispatchCommand),
        quickContext.target.kind,
      )
    : [];
  const arrangeCommand =
    canvasSelection.length > 1
      ? resolveCommands(
          commandContextFor(undefined, selectionDetail, canvasSelection),
          dispatchCommand,
        ).find((command) => command.id === "selection.arrange-calculation")
      : undefined;

  const requestedLink = useMemo(
    () => findRequestedLink(palette, query, page, accepted),
    [palette, query, page, accepted],
  );
  const selectedContext = palette
    ? {
        ...commandContextFor(
          selectedPlot?.output || selected || selectedId,
          selectedPlot
            ? {
                owner: selectedPlot.output,
                kind: "plot",
                view: selectedPlot.id,
              }
            : selectionDetail,
          canvasSelection,
        ),
        fitSelectionIds,
      }
    : undefined;
  const selectedCommands = selectedContext
    ? resolveCommands(selectedContext, dispatchCommand)
    : [];
  const menuContext = actionMenu
    ? {
        ...commandContextFor(
          actionMenu.target,
          selectionDetail,
          canvasSelection,
        ),
        fitSelectionIds: visibleFitIds(
          canvasSelection.length > 1
            ? canvasSelection
            : actionMenu.frameObject
              ? [actionMenu.frameObject]
              : actionMenu.target
                ? [actionMenu.target]
                : [],
        ),
      }
    : undefined;
  const workspaceContext = selectedContext || menuContext;
  const globalCommands = workspaceContext
    ? resolveWorkspaceCommands(workspaceContext, dispatchCommand)
    : [];
  const availableCommands = [
    ...selectedCommands,
    ...globalCommands.filter(
      (global) => !selectedCommands.some((command) => command.id === global.id),
    ),
  ];
  const paletteCommands = palette
    ? searchCommands(availableCommands, query, recentCommands)
    : [];
  const requestedPlot = selectedContext
    ? requestedPlotCommand(selectedContext, query, dispatchCommand)
    : undefined;
  const requestedConnectionBase =
    requestedLink &&
    resolveCommands(
      commandContextFor(
        requestedLink.edit.kind === "constrain"
          ? requestedLink.edit.target
          : requestedLink.edit.source,
        undefined,
      ),
      dispatchCommand,
    ).find((command) => command.id === "quantity.connect");
  const requestedConnection =
    requestedLink && requestedConnectionBase
      ? {
          ...requestedConnectionBase,
          label: "Review connection",
          preview: requestedLink.edit.label,
          key: `${requestedConnectionBase.key}:${requestedLink.edit.key}`,
          parameters: {
            ...requestedConnectionBase.parameters,
            source: requestedLink.edit.source,
            target: requestedLink.edit.target,
            symbol: requestedLink.symbol || requestedLink.edit.alias,
          },
          run: () =>
            dispatchCommand({
              operation: "quantity.connect",
              target: requestedConnectionBase.target,
              connection: requestedLink.edit,
              symbol: requestedLink.symbol || requestedLink.edit.alias,
            }),
        }
      : undefined;
  const menuCommands = menuContext
    ? resolveCommands(menuContext, dispatchCommand)
    : [];
  const menuSubject = menuContext ? commandSubject(menuContext) : "Canvas";
  const overlapActions =
    actionMenu && overlaps.ids.length > 1
      ? [
          {
            id: "overlap.next",
            key: "overlap.next",
            label: "Select underneath",
            icon: createElement(Layers),
            run: () => pickOverlap(overlaps.underneath()),
          },
          {
            id: "overlap.choose",
            key: "overlap.choose",
            label: "Choose overlapping item…",
            icon: createElement(Layers),
            run: () => {
              setActionMenu(actionMenu);
              setChoosingOverlap(true);
            },
          },
        ]
      : [];
  const overlapChoices = overlaps.ids.map((id) => ({
    id: `overlap.pick:${id}`,
    key: `overlap.pick:${id}`,
    label: objectLabel(id),
    icon: createElement(Layers),
    run: () => pickOverlap(id),
  }));
  useEffect(() => {
    if (choosingOverlap && overlaps.ids.length < 2) {
      setActionMenu(undefined);
      setChoosingOverlap(false);
    }
  }, [choosingOverlap, overlaps.ids]);
  const actionMenuItems = [
    // Keep the numbered Undo and All actions shortcuts in their usual slots.
    ...menuCommands.filter((command) => command.id !== "view.create"),
    ...globalCommands.filter(
      (command) =>
        ["canvas.fit", "canvas.undo", "search.open", "help.shortcuts"].includes(
          command.id,
        ) && !menuCommands.some((item) => item.id === command.id),
    ),
    ...menuCommands.filter((command) => command.id === "view.create"),
  ].map((command) => presentCommand(command, executeCommand));
  const listActions = [
    ...actionMenuItems,
    {
      id: "ask-agent",
      key: "ask-agent",
      label: "Ask agent",
      icon: createElement(MessageSquare),
      run: () => {
        if (!actionMenu) return;
        const ids =
          canvasSelection.length > 1
            ? canvasSelection
            : [actionMenu.frameObject ?? actionMenu.target].filter(
                (key): key is string => !!key,
              );
        openAssistant(
          actionMenu,
          ids.length
            ? ids.map(
                (id) => session.document.views.get(id)?.reference.item ?? id,
              )
            : undefined,
        );
      },
    },
  ];
  const primaryMenuItems = markingCommands(menuCommands).map(
    (command, index) =>
      command
        ? presentCommand(
            command,
            executeCommand,
            ["Edit", "Explore", "Connect", "Inspect"][index],
          )
        : {
            id: "unavailable",
            key: `unavailable:${index}`,
            label: ["Edit", "Explore", "Connect", "Inspect"][index],
            icon: createElement(MoreHorizontal),
            unavailable:
              "This selection has no supported operation in this category.",
            run: () => {},
          },
  );

  const [addPalette, setAddPalette] = useState<{
    open: boolean;
    at: { x: number; y: number };
    query?: string;
  }>({ open: false, at: { x: 400, y: 240 } });

  const selectedDrawings = useMemo(() => {
    const ids = hierarchy.scope
      ? []
      : canvasSelection.filter(
          (id) => drawing.byId.has(id) && !spatial.hidden.has(id),
        );
    return ids.length ? ids : noSelection;
  }, [canvasSelection, drawing, hierarchy.scope, spatial.hidden]);

  const drawingActions = useDrawingActions({
    allIds: () => canvasSelection,
    report: setMessage,
    onChooseTool: () => navigation.setHand(false),
    onInsert: (id) => {
      if (id === "block.add") {
        const count = systemBlocks(session.document).length;
        const created = createSystemBlock(
          session,
          {
            name: `Subsystem ${count + 1}`,
            width: 280,
            height: 190,
            ports: [
              { id: "in1", name: "P_in", direction: "in", unit: "W" },
              { id: "out1", name: "P_out", direction: "out", unit: "W" },
              { id: "m1", name: "mass", direction: "out", unit: "kg" },
            ],
            variants: [
              {
                id: "v1",
                name: "Baseline",
                fidelity: "budget",
                lines: ["P_out = 45 W", "mass = 1.2 kg"],
              },
            ],
            activeVariant: "v1",
          },
          { x: 120 + count * 340, y: 140 },
        );
        setSelected(created);
        setMessage(
          `Added "Subsystem ${count + 1}" — click ports to wire blocks or + Variant to compare architectures.`,
        );
        return;
      }
      if (id === "image.import") {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/png,image/jpeg,image/webp";
        input.onchange = () => {
          const file = input.files?.[0];
          if (!file) return;
          const at = { x: 120, y: 120 };
          void prepareReferenceImageFile(file)
            .then((image) => {
              const created = createReferenceImage(session, image, at);
              setSelected(created);
              setMessage(
                `Placed reference image "${image.name}" — click Mark up to sketch over it or Translate to turn it into a live model.`,
              );
            })
            .catch((error) => setMessage((error as Error).message));
        };
        input.click();
        return;
      }
      if (id === "palette.open" || id === "python.add") {
        setAddPalette({
          open: true,
          ...(id === "python.add" ? { query: "python" } : {}),
          at: {
            x: Math.round(window.innerWidth / 2),
            y: 110,
          },
        });
        return;
      }
      const command = resolveCommands(
        commandContextFor(),
        dispatchCommand,
      ).find((item) => item.id === id);
      if (command) executeCommand(command);
    },
    onShortcut: performShortcut,
    onTransformSelection: (ids, at, transform) => {
      openAssistant(
        at,
        ids,
        transform.prompt || undefined,
        transform.autoSubmit,
      );
    },
    onPromoteToBlock: (ids, bounds, suggestedName) => {
      try {
        const count = systemBlocks(session.document).length + 1;
        const name = suggestedName || `Block ${count}`;
        let blockId = "";
        session.atomic((staged) => {
          blockId = createSystemBlock(
            staged,
            {
              name,
              width: Math.max(220, Math.min(440, Math.round(bounds.width))),
              height: Math.max(150, Math.min(320, Math.round(bounds.height))),
              ports: [
                { id: "in-1", name: "P_in", direction: "in", unit: "W" },
                { id: "out-1", name: "P_out", direction: "out", unit: "W" },
              ],
              variants: [
                {
                  id: "v1",
                  name: "Baseline",
                  fidelity: "budget",
                  lines: [],
                },
              ],
              activeVariant: "v1",
            },
            { x: Math.round(bounds.x), y: Math.round(bounds.y) },
          );
          createDerivation(staged, {
            sourceIds: ids,
            targetIds: [blockId],
            intent: `Promoted sketch to System Block "${name}"`,
          });
        });
        if (blockId) {
          setSelected(blockId);
          setCanvasSelection([blockId]);
          setMessage(`Promoted sketch to System Block "${name}" with lineage.`);
        }
      } catch (error) {
        setMessage((error as Error).message);
      }
    },
    point: canvasPoint,
    activate: () => {
      if (editing) {
        skipBlur.current = true;
        if (!commit()) {
          skipBlur.current = false;
          return false;
        }
      }
      setSelected(undefined);
      setArtifactFocus(undefined);
      setAreaSelection(undefined);
      setDataSelection(undefined);
      setTerm(undefined);
      setLinkMenu(undefined);
      return true;
    },
    select: setCanvasSelection,
    move: nudgeSelection,
    duplicate: duplicateSelected,
    remove: deleteSelected,
    startMove: (e, id, ids) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      spatial.start(id, e, false, ids);
    },
  });

  const revealCommandObjectRef = useRef(revealCommandObject);
  revealCommandObjectRef.current = revealCommandObject;
  const studioKeyRef = useRef({
    canvasSelection,
    selected,
    presenting,
    dashboard: !!dashboard,
    systemActive,
    reviewMode,
    editing: !!editing,
    palette: !!palette,
    hasContent: page.regions.length > 0 || (page.models?.length ?? 0) > 0,
  });
  studioKeyRef.current = {
    canvasSelection,
    selected,
    presenting,
    dashboard: !!dashboard,
    systemActive,
    reviewMode,
    editing: !!editing,
    palette: !!palette,
    hasContent: page.regions.length > 0 || (page.models?.length ?? 0) > 0,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isCanvasControlEvent(e)) return;
      const el = document.activeElement as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable ||
          !!el.closest("dialog[open], [data-canvas-controls]"))
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const cur = studioKeyRef.current;
      if (
        cur.editing ||
        cur.palette ||
        cur.presenting ||
        cur.dashboard ||
        cur.systemActive
      )
        return;
      const focusId = cur.canvasSelection[0] ?? cur.selected;
      if (
        e.shiftKey &&
        e.key.toLowerCase() === "a" &&
        (cur.hasContent || !!focusId)
      ) {
        e.preventDefault();
        e.stopPropagation();
        const pt = actionPointer.current ?? {
          x: window.innerWidth / 2,
          y: window.innerHeight / 3,
        };
        setAddPalette({ open: true, at: pt });
      } else if (
        !e.shiftKey &&
        e.key === "p" &&
        (cur.reviewMode || !!focusId)
      ) {
        e.preventDefault();
        e.stopPropagation();
        setReviewMode((v) => !v);
      } else if (!e.shiftKey && e.key === "f" && focusId) {
        e.preventDefault();
        e.stopPropagation();
        revealCommandObjectRef.current(focusId);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return {
    recentCommands,
    commandContextFor,
    toggleDataset,
    pinResult,
    toggleModelFold,
    togglePlotMath,
    createLivePlot,
    choosePlot,
    exportPng,
    organizeWorkspace,
    acceptGoal,
    requireIndexedEdit,
    indexedPlacement,
    changeIndexedLinks,
    placeLiveView,
    focusCreatedObject,
    commitSearch,
    placeSearch,
    dropQuickDesignSpace,
    commitWorksheetInputs,
    applyDslSource,
    insertEquationFromInspector,
    syncTemplateFromInspector,
    createExternalNodeFromInspector,
    commitLiveTrial,
    systemHealth,
    quickDesignAvailable,
    hasBlueprintOrMission,
    createLiveView,
    dispatchCommand,
    executeCommand,
    showSelectionTools,
    single,
    leaderRegion,
    startBranchPeel,
    startSocketGesture,
    closureCandidate,
    searchesSelected,
    singleSearch,
    pinnedRedlinePair,
    hasSearchViews,
    gestureHint,
    linkSelected,
    quickPlot,
    quickContext,
    quickCommands,
    arrangeCommand,
    selectedContext,
    selectedCommands,
    menuContext,
    globalCommands,
    paletteCommands,
    requestedPlot,
    requestedConnection,
    menuSubject,
    overlapActions,
    overlapChoices,
    listActions,
    primaryMenuItems,
    addPalette,
    setAddPalette,
    selectedDrawings,
    drawingActions,
  };
}
