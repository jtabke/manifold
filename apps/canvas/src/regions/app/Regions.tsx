import type { CanvasLink } from "../renderers/LinkedProbe";
import {
  CSV_BACKUP_NOTE,
  FILE_LINK_NOTICES,
  computeAttachmentAt,
  computeCanvasSize,
  computeClosureCandidate,
  computeConnectionNodes,
  computeConnectionPreview,
  computeDataRelationsState,
  computeEffectivePlaces,
  computeFlowPlaces,
  computeGestureHint,
  computeInternalInvestigationPlacement,
  computeLeaderRegion,
  computeLinkReview,
  computeModelPlacement,
  computeSystemHealth,
  findLinkTargetAt,
  findRequestedLink,
  fitSystemZoom,
  formatObjectLabel,
  noSelection,
  type LinkTarget,
} from "./regionsHelpers";
import { useCanvasRelations } from "./useCanvasRelations";
import type { SearchMetric } from "../renderers/SeekOnCanvas";
import "../styles/studyAttention.css";
import {
  editCanvasSearch,
  pickQuickDesignSource,
  placeCanvasView,
  quickDesignSpace,
  type SearchEdit,
} from "../canvasSearchEdits";
import { useCandidateShelf } from "./useCandidateShelf";
import type { TrialDisplay } from "../renderers/FocusTrial";
import "../styles/focusWorkspace.css";
import "../styles/documentBar.css";
import type { LiveRequest } from "../liveDesign";
import type { EngineeringProblem } from "../engineeringProblems";
import { constraintSearchSource, liveDesignSource } from "../liveDesignSource";
import type { BranchPeel } from "../renderers/CanvasSpatialHud";
import { TacticalHud, type CanvasLens } from "../renderers/TacticalHud";
import type { LiveAttention, LiveControls } from "../renderers/LiveDesign";
import { queryIndexedCsv } from "../indexedCsvStore";
import { applyGoal } from "../goalSeek";
import { PullAttention } from "../renderers/OutcomeGrip";
import type { TrialTargetRequest } from "../assistantExploration";
import type { AcceptGoal } from "../renderers/GoalSeek";
import { viewFromSelection, type LiveView } from "../liveView";
import "../styles/semanticZoom.css";
import {
  ShortcutBindingsContext,
  useShortcutPreferences,
} from "./useShortcutPreferences";
import type { ShortcutAction } from "../interaction/shortcutBindings";
import { createPortal } from "react-dom";
import { ProposedPage, ProposedCaption } from "../renderers/ProposedPage";
import {
  DesignComparison,
  type DesignPair,
} from "../renderers/DesignComparison";
import { scenarioPage } from "../designScenarios";
import {
  exportSelectionPng,
  type PngBackground,
} from "../renderers/selectionPng";
import { useCsvImport } from "./useCsvImport";
import { CanvasMcp } from "./CanvasMcp";
import {
  useCanvasOverlaps,
  canvasObjectId,
  canvasObjectSelector,
  canvasSelectorFor,
} from "./useCanvasOverlaps";
import type { PlotReview } from "../renderers/PlotModelReview";
import { plotMath } from "../plotMath";
import { measureCanvasObjects } from "./canvasMeasurements";
import { useDrawingActions } from "../renderers/DrawingCanvas";
import {
  documentTitle,
  titleFromFilename,
  UNTITLED_DOCUMENT,
} from "../documentTitle";
import { canvasViewSelection } from "./canvasViewSelection";
import {
  duplicateSelection,
  deleteSelection,
  selectionEditReason,
  selectionDeleteReason,
  selectionDeletionBlockers,
} from "../selectionOperations";
import { DeletionBlocked, type DeletionBlocker } from "../deletionReferences";
import { dispatchCanvasCommand } from "./dispatchCanvasCommand";
import type { ModelSource } from "../authoredModels";
import { useCanvasExploration } from "./useCanvasExploration";
import { presentCommand } from "../renderers/commandPresentation";
import { MathLine } from "../renderers/MathLine";
import type { RegionEditorDraft } from "../renderers/RegionEditor";
import {
  canvasScroll as viewportScroll,
  canvasZoom,
  scrollCanvasTo,
  recenterCanvas,
  SCROLL_SURFACE,
  revealCanvasElement,
} from "../interaction/canvasViewport";
import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  useRef,
  useState,
} from "react";
import { planWorkspace, type WorkspacePlan } from "../workspaceLayout";
import { Layers, MoreHorizontal, MessageSquare, Undo2 } from "lucide-react";
import { usePortWireDrag } from "../renderers/CanvasWireOverlay";
import type { SizingClosureResult } from "../sizingClosure";
import {
  RegionSession,
  ancestors,
  positions,
  project,
  type Point,
  type Page,
} from "../document";
import { noteReferences } from "../noteReferences";
import { mathematical } from "../worksheetProjection";
import { canVaryInput, previewValues } from "../exploration";
import "../styles/regions.css";
import "../styles/canvasTheme.css";
import type { CanvasTheme } from "../canvasTheme";
import type { ActionMenuLocation } from "../renderers/CanvasActionMenu";
import {
  commandTarget,
  commandSubject,
  resolveCommands,
  markingCommands,
  toolbarCommands,
  searchCommands,
  requestedPlotCommand,
  workspaceCommands as resolveWorkspaceCommands,
  type CanvasCommand,
  type CommandContext,
  type CommandSelection,
  type CommandRequest,
  type CommandTarget,
} from "../interaction/commands";
import { workspaceStorage } from "../workspaceStorage";
import {
  canvasWorkspace,
  createEditBuffers,
  type WorkspaceEdits,
} from "./workspaceFiles";
import {
  workspaceSavePicker,
  type WorkspaceFileHandle,
} from "./workspaceFileLink";
import { useLinkedWorkspaceFile } from "./useLinkedWorkspaceFile";
import { type InitialWorkspace } from "./canvasBootstrap";
import { ArtifactComputationProvider } from "./artifactRuntime";
import { regionAdvance, freeRegionPosition } from "../pageLayout";
import type { DataSelection } from "../renderers/DatasetViews";
import { useDatasetStates } from "./useDatasetStates";
import { worksheetTrace, type TraceRequest } from "../worksheetTrace";
import { linkedPosition } from "../indexedLinks";
import { useRelationshipNavigation } from "../interaction/useRelationshipNavigation";
import { MEMORY_STORAGE, restoreMemory } from "../workspaceMemory";
import { useWorkspaceMemory } from "./useWorkspaceMemory";
import { useModels } from "./useModels";
import type {
  InvestigationView,
  InvestigationPath,
} from "../renderers/SystemInvestigation";
import "../styles/system-exploration.css";
import { findBalance, balanceInputs } from "../systemExploration";
import { useCanvasNavigation } from "../interaction/useCanvasNavigation";
import { useFrameTask } from "../interaction/frameTask";
import { assessConstraint } from "../systemAssessment";
import type { ExternalComputeNodeSpec } from "../externalCompute";
import type { SubsystemTemplate } from "../scopedInstances";
import { type NestedModel } from "../models";
import "../styles/investigation.css";
import { RegionsHeader } from "./regionsHeader";
import {
  applyInspectorDsl,
  createAgentCanvasPort,
  createArtifactAction,
  createBranchForAction,
  createBranchPeelHandler,
  createCanvasActionTargetHelpers,
  createCanvasKeyHandler,
  createCanvasPointerHandlers,
  createCommitWorksheetInputsAction,
  createFileShortcutHandler,
  createInspectorExternalNode,
  createLiveDesignActions,
  createOutcomeTrialBuilder,
  createRevealCanvasObjectAction,
  createSocketGestureHandler,
  createSystemInputWriter,
  createViewportFitActions,
  createWorkspaceFileActions,
  insertInspectorEquation,
  syncInspectorTemplate,
  type InspectorTab,
} from "./regionsActions";
import { RegionsOverlays, RegionsTopModals } from "./regionsOverlays";
import { RegionsSelectionToolbar } from "./regionsSelectionToolbar";
import { RegionsWorldOverlays } from "./regionsWorldOverlays";
import {
  RegionsCanvasPostWorld,
  RegionsModelCard,
  RegionsWorldContent,
} from "./regionsWorldContent";
import {
  RegionsCanvasTopOverlays,
  RegionsTrialPanel,
  RegionsWorkspaceDock,
} from "./regionsCanvasBars";
import { useWorksheetDensity } from "../renderers/WorkspaceModes";
import { firstTab } from "../canvasTabs";
import { useCanvasTabs } from "./useCanvasTabs";
import WorkspaceAreas from "../renderers/WorkspaceAreas";
import { useWorkspaceChrome } from "./useWorkspaceChrome";
import { panelSide } from "../workspaceChrome";
import { useCanvasScene } from "./useCanvasScene";
import { dockObjects, type CanvasGroup } from "../canvasScene";
import type { EditorProps } from "../renderers/AreaEditors";
import { sourceSpans } from "../editing";
import {
  calculationForEntry,
  calculationTabTarget,
  continueCalculation,
  insertCalculationRow,
  withCalculationRow,
  type CalculationCursor,
} from "../calculationEntry";
import { connectionChoices, plotChoices } from "../linking";
import {
  frameBounds,
  organizeFrames,
  selectionRect,
  touches,
  type CanvasFrame,
  type CanvasRect,
} from "../selection";
import { STORAGE, type Artifact, type ArtifactFocus } from "../artifacts";

export default function Regions({
  initial,
  theme,
  chooseTheme,
}: {
  initial: InitialWorkspace;
  theme: CanvasTheme;
  chooseTheme: (theme: CanvasTheme) => void;
}) {
  const renders = useRef(0);
  renders.current++;
  // Product authoring includes persistence; explicit research trials stay isolated.
  const params = new URLSearchParams(window.location.search);
  const artifactMode = params.has("artifacts") || !params.has("trial");
  const [saved] = useState(initial);
  const [storageError, setStorageError] = useState(saved?.error || "");
  const [layoutReview, setLayoutReview] = useState<{
    plan: WorkspacePlan;
    document: RegionSession["document"];
  }>();
  const [calculationEdit, setCalculationEdit] = useState<{
    group: CanvasGroup;
    page: Page;
    document: RegionSession["document"];
  }>();
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [pngTarget, setPngTarget] = useState<CommandTarget>();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const chrome = useWorkspaceChrome();
  const density = useWorksheetDensity();
  const [presenting, setPresenting] = useState(false);
  const [reviewMode, setReviewMode] = useState(false);
  const [inspectorId, inspectResultId] = useState<string>();
  const [lensId, setLensId] = useState<string>();
  const lensView = useRef<{ id: string; direction: string } | null>(null);
  const [focusWorkspace, setFocusWorkspace] = useState(() => {
    try {
      return localStorage.getItem("manifold.focusWorkspace") === "true";
    } catch {
      return false;
    }
  });
  const toggleWorkspace = () => {
    const next = !focusWorkspace;
    setFocusWorkspace(next);
    try {
      localStorage.setItem("manifold.focusWorkspace", String(next));
    } catch {
      // Remain usable when device preferences cannot be saved.
    }
  };
  const [trialDisplay, setTrialDisplay] = useState<TrialDisplay>();
  const pullAttention = useRef<TrialTargetRequest>(undefined);
  const assistantOpen = !!panelSide(chrome.preferences.layout, "assistant");
  const setAssistantOpen = (open: boolean) => chrome.show("assistant", open);
  // Removing the dock tab hides the chat; only ending it tears down the session.
  const [keepAssistantMounted, setKeepAssistantMounted] =
    useState(assistantOpen);
  useEffect(() => {
    if (assistantOpen) setKeepAssistantMounted(true);
  }, [assistantOpen]);
  const [assistantPresentation, setAssistantPresentation] = useState({
    floating: false,
    minimized: false,
    readingExpanded: false,
  });
  const detachedPanels = useMemo(
    () =>
      assistantOpen &&
      (assistantPresentation.floating ||
        assistantPresentation.minimized ||
        assistantPresentation.readingExpanded)
        ? ["assistant" as const]
        : [],
    [assistantOpen, assistantPresentation],
  );
  const reviewHost = useRef<HTMLDivElement>(null);
  const [assistantAnchor, setAssistantAnchor] = useState<
    Point & { focus?: string[]; question?: string }
  >({
    x: 200,
    y: 120,
  });
  const [assistantPoint, setAssistantPoint] = useState<Point>({ x: 0, y: 0 });
  const assistantButton = useRef<HTMLButtonElement>(null);
  const [externalAgentSetupOpen, setExternalAgentSetupOpen] = useState(false);
  const externalAgentSetupTrigger = useRef<HTMLButtonElement>(null);
  const closeExternalAgentSetup = useCallback(() => {
    setExternalAgentSetupOpen(false);
    const trigger = externalAgentSetupTrigger.current;
    externalAgentSetupTrigger.current = null;
    (trigger?.getClientRects().length
      ? trigger
      : assistantButton.current
    )?.focus({
      preventScroll: true,
    });
  }, []);
  const [mcpStatusHost, setMcpStatusHost] = useState<HTMLDivElement | null>(
    null,
  );
  const shortcutPreferences = useShortcutPreferences();
  const [authoringModel, setAuthoringModel] = useState<{
    source: ModelSource;
    at: Point;
  }>();
  const [referenceEditor, setReferenceEditor] = useState<string>();
  const [session] = useState(() => {
    const session = new RegionSession(
      saved.data?.page,
      () => [],
      saved.data?.document,
      saved.data?.artifacts || [],
      false,
      saved.data?.recovery,
    );
    saved.store?.acknowledgeRecovery(session);
    return session;
  });
  useEffect(() => session.watchIndexedBindings(queryIndexedCsv), [session]);
  const [workspace] = useState(() =>
    canvasWorkspace({
      session,
      key: STORAGE,
      store: initial.store,
      blocked: initial.blocked,
      error: initial.error,
      legacyRescue: initial.legacyRescue,
      legacyScene: initial.legacyScene,
      reportError: setStorageError,
    }),
  );
  const saveLocal = workspace.save;
  const artifacts = session.artifacts;
  const setArtifacts = (
    update: Artifact[] | ((items: Artifact[]) => Artifact[]),
  ) => session.setArtifacts(update);
  const [artifactFocus, setArtifactFocus] = useState<ArtifactFocus>();
  const [areaSelection, setAreaSelection] = useState<string>();
  const [areaCanvasVisible, setAreaCanvasVisible] = useState(true);
  const revealAreaCanvas = useRef<(() => void) | undefined>(undefined);
  const [artifactHeights, setArtifactHeights] = useState<
    Record<string, number>
  >({});
  const artifactFrames = useMemo(
    () =>
      artifacts
        .flatMap((a) => [a, ...(a.views || [])])
        .map((v) => ({ ...v, height: artifactHeights[v.id] || v.height })),
    [artifacts, artifactHeights],
  );
  const views = useMemo(() => canvasViewSelection(session), [session]);
  useSyncExternalStore(views.subscribe, session.notificationVersion);
  const page = session.state;
  const acceptedDocument = session.document;
  const [sharingLive, shareLive] = useState<{
    version: typeof acceptedDocument;
    page: Page;
    view: LiveView;
  }>();
  const [investigation, openStudy] = useState<{
    id: string;
    page: Page;
    version: typeof acceptedDocument;
  }>();
  const [explorer, openExplorer] = useState<{
    page: Page;
    version: typeof acceptedDocument;
    source?: string;
    selection: string[];
  }>();
  const [seek, setSeek] = useState<SearchMetric>();
  const [canvasLink, setCanvasLink] = useState<CanvasLink>();
  const [liveTrial, setLiveTrial] = useState<{
    source: string;
    inputs: Record<string, number>;
  }>();
  const [causalTarget, setCausalTarget] = useState<string>();
  const [jointSolverOpen, setJointSolverOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("selection");
  const [inspectorFocusId, setInspectorFocusId] = useState<string>();
  const openInspectorTab = useCallback((tab: InspectorTab) => {
    setCausalTarget(undefined);
    setInspectorTab(tab);
    setInspectorOpen(true);
    setJointSolverOpen(tab === "system");
  }, []);
  const canvasProbes = useRef(new Map<string, CanvasLink>());
  const searches = useRef(new Map<string, Map<string, LiveAttention>>());
  const activePanel = useRef(new Map<string, string>());
  const searchAttention = () => {
    const focused = document.activeElement
      ?.closest(".cs-search")
      ?.closest<HTMLElement>("[data-region-id]")?.dataset.regionId;
    const id =
      searchFocus.current ?? focused ?? linked?.source.region ?? selected;
    if (!id) return;
    if (linked?.source.region === id)
      return searches.current.get(id)?.get(linked.source.panel);
    const all = searches.current.get(id);
    return (
      all?.get(activePanel.current.get(id) ?? "") ??
      (all?.size === 1 ? all.values().next().value : undefined)
    );
  };
  const searchFocus = useRef<string | undefined>(undefined);
  const liveAttention = useRef<LiveAttention | undefined>(undefined);
  const [live, setLive] = useState<{
    page: Page;
    version: typeof acceptedDocument;
    initial: string;
    draft?: ReturnType<typeof liveDesignSource>;
    resume?: LiveRequest;
    branchId?: string;
  }>();
  const [liveArchitecture, compareArchitecture] = useState<{
    problem: EngineeringProblem;
    stress: boolean;
  }>();
  const [liveControls, connectLive] = useState<LiveControls>();
  const [externalReview, setExternalReview] = useState<string>();
  const [liveInputs, showLiveInputs] = useState<Record<string, number>>();
  const [agentPreview, setAgentPreview] = useState<Page | null>();
  const [designs, setDesigns] = useState<DesignPair>();
  const pair =
    designs &&
    page.contexts.some((c) => c.id === designs.left) &&
    page.contexts.some((c) => c.id === designs.right)
      ? designs
      : undefined;
  useEffect(() => {
    if (designs && !pair) setDesigns(undefined);
  }, [pair, designs]);
  const comparisonId =
    pair?.left === page.active
      ? pair.right
      : pair?.right === page.active
        ? pair.left
        : undefined;
  const designPreview = useMemo(
    () => (comparisonId ? scenarioPage(page, comparisonId) : undefined),
    [page, comparisonId],
  );
  const showDesign = useCallback(
    (id: string) => setDesigns({ left: session.state.active, right: id }),
    [session],
  );
  const {
    drawing,
    models: independentViews,
    analyses: analysisFrames,
    optimizations: optimizationFrames,
    responses: optimizationResponses,
  } = views.read();
  const drawingEntries = drawing.entries;
  const modelFrames = useMemo(
    () => [...independentViews, ...analysisFrames, ...optimizationFrames],
    [independentViews, analysisFrames, optimizationFrames],
  );
  const extraFrames = useMemo(
    () =>
      modelFrames.map((v) => ({
        id: v.id,
        x: v.x,
        y: v.y,
        width: v.renderer === "canvas-model-analysis-view@1" ? 546 : 406,
        height: v.renderer === "canvas-model-analysis-view@1" ? 740 : 470,
        kind: "plot" as const,
      })),
    [modelFrames],
  );
  const [resume] = useState(() => {
    if (!artifactMode || saved?.blocked) return;
    try {
      const toolIds = session.scene.tools.map((t) => t.id);
      return restoreMemory(
        localStorage.getItem(MEMORY_STORAGE),
        page,
        [
          ...toolIds,
          ...artifacts.flatMap((a) => [
            a.id,
            ...(a.views || []).map((v) => v.id),
          ]),
        ],
        session.document.document,
      );
    } catch {
      return;
    }
  });
  const [tabs, setTabs] = useState(resume?.tabs ?? firstTab);
  const dashboard = tabs.items.find((t) => t.id === tabs.active)?.dashboard;
  const [pinnedResults, setPinnedResults] = useState<string[]>(
    () => resume?.pinnedResults ?? [],
  );
  const csvFile = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (artifactMode && !saved.blocked && !session.isSaved) void saveLocal();
  }, [artifactMode, acceptedDocument, artifacts, saved]);
  const accepted = useMemo(() => project(page), [page]);
  const datasetStates = useDatasetStates(page);
  const trial = params.get("trial");
  const quiet = trial !== "baseline";
  const explicit = params.get("interaction") === "A";
  const [traceRequest, setTraceRequest] = useState<TraceRequest>();
  const traceSource = (source?: string, uses?: boolean) =>
    setTraceRequest((t) => {
      if (!t) return t;
      const nextUses = uses ?? (source === t.source && !!t.uses);
      return t.symbol === undefined &&
        t.source === source &&
        !!t.uses === nextUses
        ? t
        : { ...t, source, symbol: undefined, uses: nextUses };
    });
  const {
    exploration,
    variation,
    measurementTrial,
    slicePage,
    snapshot,
    resumeTrial,
    trialFromProbe,
    removeAxis,
    referenceAction,
    gestureActive,
    lastEdit,
    working,
    p,
    trialPage,
    trialProjection,
    comparingBaseline,
    setComparingBaseline,
    anchor: explorationAnchor,
    revertExploration,
    exploreValue,
    startVariation,
    scrubFor: worksheetScrubFor,
    finishValue,
    finishAsTrial,
    acceptExploration,
    keepExploration,
    setInput,
    clearRecovery,
    changeRange,
  } = useCanvasExploration({
    session,
    page,
    accepted,
    explicit,
    reviewScrubs: focusWorkspace || !!trialDisplay?.origin,
    scrubEnabled: !trial || trial === "scrub",
    select: (id) => {
      if (traceRequest) traceSource(id);
      else if (!expansionId) setSelected(id);
    },
    message: (text) => setMessage(text),
    compare: (value) => setComparison(value),
  });
  // Overlay the nominal point on existing response plots without giving
  // worksheet edits access to unaccepted inputs. Reviews have priority.
  const canOverlay =
    !!live &&
    live.version === acceptedDocument &&
    live.page === page &&
    !exploration &&
    agentPreview === undefined &&
    !pair;
  const canLink = !live && !exploration && agentPreview === undefined && !pair;
  const linked = canLink && canvasLink?.page === page ? canvasLink : undefined;
  useLayoutEffect(() => {
    if (canvasLink && !linked) setCanvasLink(undefined);
  }, [canvasLink, linked]);
  useEffect(() => {
    if (!page.regions.length) setLiveTrial(undefined);
  }, [page.regions.length, page.active]);
  const scrubFor = (id: string) => {
    const base = worksheetScrubFor(id);
    if (linked && base) return linked.controls.scrub(id, base);
    if (!live || !base) return base;
    return canOverlay ? liveControls?.scrub(id, base) : undefined;
  };
  const overlayInputs = linked
    ? linked.solved
    : canOverlay
      ? liveInputs
      : canLink
        ? liveTrial?.inputs
        : undefined;
  const livePage = useMemo(() => {
    if (!overlayInputs) return;
    const valid = Object.entries(overlayInputs)
      .filter(
        ([input, value]) =>
          Number.isFinite(value) && canVaryInput(page, accepted, input),
      )
      .map(([input, value]) => ({ input, value }));
    if (!valid.length) return;
    try {
      return previewValues(page, valid);
    } catch {
      return undefined;
    }
  }, [page, accepted, overlayInputs]);
  // Keep every pending input visible even when switching workspace chrome
  // or opening a multi-input offer from the standard workspace.
  const designPanel =
    ((focusWorkspace || trialDisplay?.origin === "trace") &&
      !measurementTrial) ||
    !!variation?.others?.length;
  const trialState = variation && {
    ...trialDisplay,
    input: variation.input,
    output:
      trialDisplay?.output &&
      ancestors(accepted, trialDisplay.output).includes(variation.input)
        ? trialDisplay.output
        : undefined,
  };
  useEffect(() => {
    if (!variation) setTrialDisplay(undefined);
  }, [variation]);
  const [regionHeights, setRegionHeights] = useState<Record<string, number>>(
    () => Object.create(null),
  );
  const basePlaces = useMemo(
    () => positions(page, regionHeights, density.step),
    [page, regionHeights, density.step],
  );
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const trials = {
    scrub: !trial || trial === "scrub",
    expand: !trial || trial === "expand",
    spatial: !trial || trial === "compare",
  };
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const [selected, setSelected] = useState<string | undefined>(
      resume?.selected,
    ),
    [editing, setEditing] = useState<string>();
  const [writing] = useState<RegionEditorDraft>(() => ({
    text: "",
    links: {},
    revision: 0,
  }));
  const setDraft = (text: string) => {
    writing.text = text;
    writing.revision++;
  };
  const setDraftLinks = (links: Record<string, string>) => {
    writing.links = links;
  };
  const setSelectionSpan = (selection: RegionEditorDraft["selection"]) => {
    writing.selection = selection;
  };
  const [canvasSelection, setCanvasSelection] = useState<string[]>(
    resume?.selection || [],
  );
  const [actionMenu, setActionMenu] = useState<ActionMenuLocation>();
  const [choosingOverlap, setChoosingOverlap] = useState(false);
  const [selectionDetail, setSelectionDetail] = useState<CommandSelection>();
  const [recentCommands, setRecentCommands] = useState<string[]>([]);
  const actionPointer = useRef<Point | undefined>(undefined);
  const lastCanvasPress = useRef<{ id?: string; point: Point } | undefined>(
    undefined,
  );
  const [dataSelection, setDataSelection] = useState<DataSelection>();
  const [showAnalysis, setShowAnalysis] = useState<{ dataset: string }>();
  const [collapsedData, setCollapsedData] = useState<string[]>([]);
  const [dataReview, setDataReview] = useState<{
    dataset: string;
    columns: number[];
    rows: number[];
    output?: string;
    at: Point;
    kind?: DataSelection["kind"];
  }>();
  const dataGesture = useRef<
    | {
        pointer: number;
        dataset: string;
        columns: number[];
        start: Point;
        client: Point;
        moved: boolean;
      }
    | undefined
  >(undefined);
  const [dataDrag, setDataDrag] = useState<{
    start: Point;
    end: Point;
    target?: string;
  }>();
  const openDataReview = (
    dataset: string,
    columns: number[],
    rows: number[],
    output?: string,
    at?: Point,
  ) => {
    // Prefer an open side of the source so the selected cell remains visible.
    const node = canvas.current,
      camera = viewportScroll(node),
      scale = canvasZoom(node, zoom),
      left = camera.x / scale + 16,
      right = (camera.x + (node?.clientWidth || 0)) / scale - 420 - 16,
      source = readCanvasFrames(new Set([dataset]))[0],
      beside =
        source &&
        [source.x + source.width + 28, source.x - 420 - 28].find(
          (x) => x >= left && x <= right,
        );
    setDataReview({
      dataset,
      columns,
      rows,
      output,
      kind: dataSelection?.kind,
      at: at || {
        x: beside ?? Math.max(left, right),
        y: camera.y / scale + 20,
      },
    });
  };
  const chooseData = (selection: DataSelection) => {
    setDataSelection(selection);
    setSelected(selection.view || selection.dataset);
    setArtifactFocus(undefined);
    setTerm(undefined);
    const bound = page.regions.find(
      (r) =>
        r.source?.dataset === selection.dataset &&
        selection.rows.includes(r.source.row) &&
        selection.columns.includes(r.source.column),
    );
    setAreaSelection(bound?.id);
  };
  const linkGesture = useRef<
    | {
        pointer: number;
        source: string;
        start: Point;
        client: Point;
        moved: boolean;
      }
    | undefined
  >(undefined);
  const [linkDrag, setLinkDrag] = useState<{
    source: string;
    start: Point;
    end: Point;
    target?: LinkTarget;
  }>();
  const [linkMenu, setLinkMenu] = useState<{
    source: string;
    at: Point;
    mode: "actions" | "inspect" | "review" | "choose" | "plot";
    target?: LinkTarget;
  }>();
  const [selectedFrames, setSelectedFrames] = useState<CanvasFrame[]>([]);
  const [marquee, setMarquee] = useState(false);
  const marqueeRect = useRef<CanvasRect | undefined>(undefined);
  const marqueeElement = useRef<HTMLDivElement>(null);
  const marqueeGesture = useRef<
    | {
        start: Point;
        client: Point;
        pointerId: number;
        moved: boolean;
        previous: string[];
        additive: boolean;
        frames?: CanvasFrame[];
        areaIds?: Set<string>;
      }
    | undefined
  >(undefined);
  const suppressCanvasClick = useRef(false);
  const tracePress = useRef<Element | null>(null);
  const directDrag = useRef<number | undefined>(undefined);
  const [term, setTerm] = useState<string>(),
    [overlay, setOverlay] = useState<"none" | "dependencies" | "requirements">(
      "none",
    ),
    [compare, setCompare] = useState(false),
    [palette, setPalette] = useState<"slash" | "search">(),
    [query, setQuery] = useState(""),
    [concept, setConcept] = useState<string>(),
    [history, setHistory] = useState(false),
    [feedback, setFeedback] = useState<{
      text: string;
      at?: Point;
      transient?: true;
      deletion?: {
        workspace: string;
        ids: string[];
        blockers: readonly DeletionBlocker[];
        note?: string;
      };
    }>({ text: "" });
  const deletion =
    feedback.deletion?.workspace === session.document.document
      ? feedback.deletion
      : undefined;
  const message = feedback.deletion && !deletion ? "" : feedback.text;
  useEffect(() => {
    if (!feedback.transient) return;
    const timer = window.setTimeout(() => {
      setFeedback((current) => (current === feedback ? { text: "" } : current));
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  function setMessage(
    text: string,
    blocked?: { ids: string[]; blockers: readonly DeletionBlocker[] },
  ) {
    if (!text) {
      setFeedback({ text });
      return;
    }
    const control = document.activeElement?.closest(
      "button,input,textarea,select,[role=button],summary",
    );
    const rect = control?.getBoundingClientRect();
    const at =
      rect?.width && rect.height
        ? { x: rect.left, y: rect.bottom }
        : actionPointer.current;
    setFeedback({
      text,
      at,
      ...(blocked
        ? { deletion: { ...blocked, workspace: session.document.document } }
        : {}),
    });
  }
  const initialSystem =
    (resume?.system?.open ?? false) &&
    !resume?.scope &&
    (page.models?.length || 0) > 1;
  const [zoom, setZoom] = useState(
    initialSystem && !resume?.system
      ? fitSystemZoom()
      : resume?.camera.zoom || 1,
  );
  const [legacyTitle] = useState(() => {
    try {
      const saved = localStorage.getItem(
        workspaceStorage("manifold.canvas-title.v1"),
      );
      return saved && saved !== "Untitled page"
        ? documentTitle(saved)
        : undefined;
    } catch {
      return undefined;
    }
  });
  const linkedTitle =
    saved.fileLink && titleFromFilename(saved.fileLink.handle.name);
  const title = page.title ?? linkedTitle ?? legacyTitle ?? UNTITLED_DOCUMENT;
  useEffect(() => {
    document.title = `${title} — Manifold`;
    if (!artifactMode) return;
    if (page.title === undefined && legacyTitle && !saved.fileLink)
      session.renameDocument(legacyTitle);
    if (page.title !== undefined) {
      try {
        localStorage.removeItem(workspaceStorage("manifold.canvas-title.v1"));
      } catch {
        /* The engineering archive reports unavailable local storage. */
      }
    }
  }, [title, page.title, legacyTitle, session, artifactMode]);
  const flowPlaces = useMemo(
    () => computeFlowPlaces(basePlaces, dataSelection, page, editing),
    [basePlaces, dataSelection, page, editing],
  );

  const editor = useRef<HTMLTextAreaElement>(null),
    canvas = useRef<HTMLDivElement>(null),
    skipBlur = useRef(false),
    paletteOrigin = useRef<HTMLElement | SVGElement | null>(null);
  const navigation = useCanvasNavigation(
    canvas,
    zoom,
    setZoom,
    !dashboard && (!artifactMode || areaCanvasVisible),
    () => fitAll(),
  );
  const selectedPlot = page.plots.find((plot) => plot.id === selected),
    selectedId =
      selectedPlot?.output ||
      (selected && p.statements.has(selected) ? selected : undefined);
  const liveSelection =
    selectedPlot?.id ??
    (selected &&
    (page.models?.some((m) => m.id === selected) ||
      (["quantity", "equation"].includes(p.kinds[selected]) &&
        !p.errors.has(selected)))
      ? selected
      : undefined);
  const [canvasLens, setCanvasLens] = useState<CanvasLens>("design");
  const [showMinimap, setShowMinimap] = useState(false);
  const [altHeld, setAltHeld] = useState(false);
  const [sizingClosure, setSizingClosure] = useState<SizingClosureResult>();
  const [socketWire, setSocketWire] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }>();
  const [branchPeel, setBranchPeel] = useState<BranchPeel>();
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltHeld(false);
    };
    const onBlur = () => setAltHeld(false);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);
  const selectedSearchPanel = useMemo(() => {
    if (!selected) return;
    const view = page.regions.find((r) => r.id === selected)?.liveView;
    const panel = view?.panels.find((p) => p.kind === "search");
    return panel?.kind === "search" ? panel : undefined;
  }, [page, selected]);
  const { openLiveDesign, guardLiveDesign, exploreDesigns, investigate } =
    createLiveDesignActions({
      session,
      page,
      p,
      acceptedDocument,
      exploration,
      beforeModelAction: () => beforeModelAction(),
      live,
      setLive,
      openExplorer,
      openStudy,
      selectedPlotId: selectedPlot?.id,
      selectedId,
      canvasSelection,
      setMessage,
    });
  const toggleLive = () =>
    live
      ? setLive(undefined)
      : openLiveDesign(
          selectedSearchPanel?.source,
          selectedSearchPanel || page.problems?.length
            ? undefined
            : liveSelection,
          selectedSearchPanel?.entry,
        );
  const [comparison, setComparison] = useState<{
    context: string;
    output: string;
    input?: string;
  }>();
  const comparisonContext =
    comparison?.context &&
    page.contexts.some((c) => c.id === comparison.context)
      ? comparison.context
      : page.active !== "original"
        ? page.active
        : page.contexts.at(-1)?.id !== "original"
          ? page.contexts.at(-1)?.id
          : undefined;
  const expansionId =
    trials.expand && !editing && !traceRequest
      ? term
        ? selectedId
        : overlay === "dependencies"
          ? selectedId ||
            page.regions.find((r) => p.kinds[r.id] === "equation")?.id
          : undefined
      : undefined;
  const showComparison =
    trials.spatial &&
    !(artifactMode && artifacts.length) &&
    compare &&
    comparison &&
    comparisonContext &&
    p.statements.has(comparison.output) &&
    !expansionId;
  const focusedInput =
    term &&
    p.sources[term]?.length === 1 &&
    p.kinds[p.sources[term][0]] === "quantity"
      ? p.sources[term][0]
      : undefined;
  const attachmentAnchor =
    (expansionId && focusedInput ? expansionId : undefined) ||
    (showComparison ? comparison!.output : undefined);
  const attachmentId = expansionId
    ? "relationship-expansion"
    : `comparison-${comparisonContext}`;
  const anchor = attachmentAnchor && basePlaces[attachmentAnchor];
  const [attachmentSizes, setAttachmentSizes] = useState({
    expansion: 420,
    comparison: 280,
  });
  const attachmentHeight = expansionId
    ? attachmentSizes.expansion
    : attachmentSizes.comparison;
  useEffect(() => {
    const node = document.querySelector(
      expansionId
        ? ".er-investigation"
        : showComparison
          ? ".er-spatial-compare"
          : ".er-no-attachment",
    );
    if (!node) return;
    const key = expansionId ? "expansion" : "comparison";
    const measure = () => {
      const height = node.getBoundingClientRect().height / zoom;
      setAttachmentSizes((s) =>
        Math.abs(s[key] - height) > 1 ? { ...s, [key]: height } : s,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [expansionId, focusedInput, !!showComparison, zoom]);
  const attachmentManual = !expansionId && page.layout[attachmentId];
  const inlineAttachment =
    !!anchor &&
    !attachmentManual &&
    (Boolean(expansionId) || viewportWidth / zoom < 1330);
  const attachmentAt = computeAttachmentAt({
    anchor,
    attachmentManual,
    expansionId,
    inlineAttachment,
    page,
    basePlaces,
  });
  let places = useMemo(
    () =>
      computeEffectivePlaces({
        flowPlaces,
        inlineAttachment,
        page,
        basePlaces,
        anchor,
        attachmentAnchor,
        attachmentHeight,
        expansionId,
        focusedInput,
        artifactMode,
        artifactFrames,
        regionHeights,
        step: density.step,
      }),
    [
      flowPlaces,
      inlineAttachment,
      page,
      basePlaces,
      anchor,
      attachmentAnchor,
      attachmentHeight,
      expansionId,
      focusedInput,
      artifactMode,
      artifactFrames,
      regionHeights,
      density.step,
    ],
  );
  const canvasPoint = (clientX: number, clientY: number): Point => {
    const node = canvas.current!,
      rect = node.getBoundingClientRect();
    const scale = canvasZoom(node, zoom);
    return {
      x: (clientX - rect.left + viewportScroll(node).x) / scale,
      y: (clientY - rect.top + viewportScroll(node).y) / scale,
    };
  };
  const readCanvasFrames = (ids?: ReadonlySet<string>): CanvasFrame[] => {
    if (marqueeGesture.current?.frames)
      return marqueeGesture.current.frames.filter((f) => !ids || ids.has(f.id));
    const node = canvas.current;
    if (!node) return [];
    // A few selected hosts need one targeted query. A large lasso still takes
    // one traversal, never one DOM search per drawing.
    const targets = ids && ids.size <= 32 ? [...ids] : undefined;
    const objects =
      targets?.map(canvasSelectorFor).join(",") ?? canvasObjectSelector;
    const marks =
      targets
        ?.filter((id) => drawing.byId.has(id))
        .map((id) => `[data-drawing-id="${CSS.escape(id)}"]`)
        .join(",") ?? "[data-drawing-id]";
    const nodes = objects ? node.querySelectorAll<HTMLElement>(objects) : [];
    const frames = measureCanvasObjects(
      node,
      zoom,
      ids && !targets
        ? [...nodes].filter((el) => ids.has(canvasObjectId(el)!))
        : nodes,
    );
    if (marks)
      for (const mark of node.querySelectorAll<SVGElement>(marks)) {
        const id = mark.dataset.drawingId!;
        if (ids && !ids.has(id)) continue;
        const f = spatial.frame(id);
        if (f && mark.getClientRects().length) frames.push(f);
      }
    return frames;
  };
  function updateMarquee(clientX: number, clientY: number, pointerId: number) {
    const gesture = marqueeGesture.current;
    if (
      !gesture ||
      gesture.pointerId !== pointerId ||
      (!gesture.moved &&
        Math.hypot(clientX - gesture.client.x, clientY - gesture.client.y) < 5)
    )
      return;
    if (!gesture.moved) {
      // Measure once, after any writer commit has rendered, not on every move.
      gesture.frames = readCanvasFrames();
      gesture.areaIds = new Set(
        drawingEntries.filter((e) => e.mark.kind === "area").map((e) => e.id),
      );
      setMarquee(true);
      setSelected(undefined);
      setArtifactFocus(undefined);
      setTerm(undefined);
      setOverlay("none");
    }
    gesture.moved = true;
    suppressCanvasClick.current = true;
    const rect = selectionRect(gesture.start, canvasPoint(clientX, clientY));
    marqueeRect.current = rect;
    paintMarquee();
    // A marquee inside an area selects its contents, not the entire physical area.
    const areaIds = gesture.areaIds!;
    const hits = gesture
      .frames!.filter(
        (f) =>
          touches(rect, f) &&
          (!areaIds.has(f.id) ||
            (rect.x <= f.x &&
              rect.y <= f.y &&
              rect.x + rect.width >= f.x + f.width &&
              rect.y + rect.height >= f.y + f.height)),
      )
      .map((f) => f.id);
    const ids = [
      ...new Set([...(gesture.additive ? gesture.previous : []), ...hits]),
    ];
    setCanvasSelection((previous) =>
      previous.length === ids.length && previous.every((id, i) => id === ids[i])
        ? previous
        : ids,
    );
  }
  function paintMarquee() {
    const node = marqueeElement.current,
      rect = marqueeRect.current;
    if (!node || !rect) return;
    node.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    node.style.width = `${rect.width}px`;
    node.style.height = `${rect.height}px`;
  }
  useLayoutEffect(paintMarquee, [marquee]);
  const marqueeFrame = useFrameTask(
    (event: { clientX: number; clientY: number; pointerId: number }) =>
      updateMarquee(event.clientX, event.clientY, event.pointerId),
  );
  const overlaps = useCanvasOverlaps({
    canvas,
    zoom,
    readFrames: readCanvasFrames,
    point: canvasPoint,
    epoch: `${session.document.document}:${session.document.id}`,
  });
  useEffect(() => {
    lastCanvasPress.current = undefined;
  }, [session.document.document]);
  const objectLabel = (id: string) =>
    formatObjectLabel(id, page, p, session.scene.tools, artifacts);
  const [pendingRow, setPendingRow] = useState<CalculationCursor>();
  const calculationCursor =
    pendingRow?.region === editing ? pendingRow : undefined;
  const spatial = useCanvasScene({
    calculationCursor,
    sceneError: initial.data?.sceneError,
    page,
    session,
    artifacts,
    canvas,
    zoom,
    setZoom,
    places,
    readFrames: readCanvasFrames,
    extraFrames,
    drawing,
    setRegionHeights,
  });
  const shelf = useCandidateShelf({
    activate: startVariation,
    trialFromProbe,
    ask: (ids, question) =>
      openAssistant(
        actionPointer.current ?? {
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        },
        ids,
        question,
      ),
    working: trialPage,
    session,
    page,
    enabled: designPanel,
    snapshot,
    resume: resumeTrial,
    display: trialState,
    update: setTrialDisplay,
    busy: () =>
      !!(
        workspaceEdits.read().editing ||
        gestureActive ||
        spatial.moving() ||
        session.foundation.preview() ||
        (exploration && !snapshot)
      ),
    narrow: () => (reviewHost.current?.clientWidth ?? window.innerWidth) <= 780,
  });
  const drawingFrames = spatial.drawing.frames;
  const drawingBounds = useMemo(
    () => frameBounds(drawingFrames),
    [drawingFrames],
  );
  places = { ...places, ...spatial.preview };
  const [viewName, setViewName] = useState("");
  const [plotReview, setPlotReview] = useState<PlotReview>();
  const [modelReview, setModelReview] = useState<{
    members: string[];
    existing?: NestedModel;
    folded?: boolean;
  }>();
  const [modelTrace, setModelTrace] = useState<string>();
  const [modelConnection, setModelConnection] = useState<string>();
  const [modelConnectionTarget, setModelConnectionTarget] = useState<string>();
  const hierarchy = useModels({
    initial: resume,
    page,
    artifacts,
    tools: spatial.scene.tools,
    canvas,
    zoom,
    setZoom,
    frames: readCanvasFrames,
    clear: () => {
      setDataSelection(undefined);
      setCanvasSelection([]);
      setArtifactFocus(undefined);
      setTerm(undefined);
      setOverlay("none");
      setLinkMenu(undefined);
      setTraceRequest(undefined);
      setModelTrace(undefined);
    },
    select: setSelected,
    view: () => (systemActive ? "system" : "canvas"),
    restoreView: (view) => setSystemOpen(view === "system"),
  });
  const [systemOpen, setSystemOpen] = useState(resume?.system?.open ?? false);
  const [systemInvestigating, setSystemInvestigating] = useState(
    resume?.system?.investigating ?? false,
  );
  const [systemFailure, setSystemFailure] = useState<string | undefined>(
    resume?.system?.failure,
  );
  const [systemPath, setSystemPath] = useState<InvestigationPath>();
  const [systemReference, setSystemReference] = useState<string>();
  const [systemResponse, setSystemResponse] = useState<InvestigationView>(
    resume?.system?.inspectionVersion === 2
      ? resume.system.response || "contextual"
      : resume?.system?.response === "detached"
        ? "detached"
        : "contextual",
  );
  const [systemAnchor, setSystemAnchor] = useState<string | undefined>(
    resume?.system?.anchor,
  );
  const [systemPositions, setSystemPositions] = useState<Record<string, Point>>(
    resume?.system?.positions || {},
  );
  const [systemInput, setSystemInput] = useState<string | undefined>(
    resume?.system?.input ||
      page.models?.find((m) => m.presentation?.exploreInput)?.presentation
        ?.exploreInput,
  );
  const [systemOutput, setSystemOutput] = useState<string | undefined>(
    resume?.system?.output || findBalance(page)?.output,
  );
  const systemCanvasCamera = useRef(
    resume?.system?.canvas ||
      (initialSystem ? resume?.camera || { x: 0, y: 0, zoom: 1 } : undefined),
  );
  const systemActive =
    systemOpen && !hierarchy.scope && (page.models?.length || 0) > 1;
  const openSystem = () => {
    if (editing && !commit()) return;
    setEditing(undefined);
    if (!systemOpen)
      systemCanvasCamera.current = {
        x: viewportScroll(canvas.current).x,
        y: viewportScroll(canvas.current).y,
        zoom,
      };
    if (hierarchy.scope) hierarchy.go(undefined);
    setSystemOpen(true);
    if (!systemOutput) setSystemOutput(findBalance(page)?.output);
    if (!systemInput)
      setSystemInput(
        page.models?.find((m) => m.presentation?.exploreInput)?.presentation
          ?.exploreInput ||
          (findBalance(page)
            ? balanceInputs(page, findBalance(page)!)[0]
            : undefined) ||
          page.regions.find((r) => p.kinds[r.id] === "quantity")?.id,
      );
    if (!hierarchy.scope) {
      setZoom(fitSystemZoom());
      requestAnimationFrame(() =>
        scrollCanvasTo(canvas.current, { left: 0, top: 0 }),
      );
    }
  };
  const closeSystem = () => {
    setOverlay("none");
    setSystemOpen(false);
    const prior = systemCanvasCamera.current;
    if (prior) {
      setZoom(prior.zoom);
      hierarchy.cameras.set("root", prior);
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          scrollCanvasTo(canvas.current, { left: prior.x, top: prior.y }),
        ),
      );
    }
  };
  const enterSystemModel = (id: string) => {
    if (editing && !commit()) return;
    setEditing(undefined);
    hierarchy.go(id);
  };
  const followSystemQuantity = (id: string) => {
    if (editing && !commit()) return;
    setEditing(undefined);
    if (p.kinds[id] === "quantity" && !systemInvestigating) setSystemInput(id);
    hierarchy.reveal(id);
    if (!hierarchy.owner(id)) setSystemOpen(false);
  };
  const investigateFailure = (id: string) => {
    if (editing && !commit()) return;
    const check = assessConstraint(working, id);
    if (!check) {
      followSystemQuantity(id);
      return;
    }
    setEditing(undefined);
    setSystemFailure(id);
    setSystemOutput(check.definition);
    setSystemAnchor(hierarchy.owner(id));
    setSelected(hierarchy.owner(id) || id);
    setSystemPath(undefined);
    setSystemResponse("contextual");
    setSystemInvestigating(true);
    setOverlay("none");
    // Follow the engineering question with the camera; never move its models.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        revealCanvasElement(canvas.current?.querySelector(".sx-failure"), {
          block: "nearest",
          inline: "nearest",
        }),
      ),
    );
  };
  const hierarchyRepresentations = artifacts.map((a) => ({
    id: a.id,
    input: a.input,
    output: a.output,
  }));
  const modelPlacement = (members: string[], preferred?: Point) =>
    computeModelPlacement(
      readCanvasFrames(),
      members,
      hierarchy.canonical,
      preferred,
    );
  const prepareModel = (ids: string[], folded = false) => {
    if (exploration) {
      setMessage("Finish the current preview before creating a model.");
      return;
    }
    if (editing && !commit()) return;
    const members = [...new Set(ids.map(hierarchy.canonical))];
    if (!members.length) return;
    if (
      members.some(
        (id) =>
          !page.regions.some((r) => r.id === id) &&
          !page.plots.some((p) => p.id === id) &&
          !page.models?.some((m) => m.id === id) &&
          !page.dataRelations?.some((r) => r.id === id) &&
          !artifacts.some((a) => a.id === id),
      )
    ) {
      setMessage("Select worksheet content or nested models to make a model.");
      return;
    }
    setModelReview({ members, folded });
  };
  const traceAvailable = !editing && !systemActive && areaCanvasVisible;
  const valueTrace = useMemo(
    () =>
      traceAvailable && traceRequest
        ? worksheetTrace(page, p, traceRequest)
        : undefined,
    [traceAvailable, traceRequest, page, p],
  );
  useEffect(() => {
    if (traceRequest && !valueTrace) setTraceRequest(undefined);
  }, [traceRequest, valueTrace]);
  const xrayAvailable =
    traceAvailable &&
    !dashboard &&
    !valueTrace &&
    !exploration &&
    !investigation &&
    !explorer;
  const [xray, setXray] = useState<{ temporary: boolean; initial?: string }>();
  useEffect(() => {
    setXray(undefined);
  }, [tabs.active]);
  const xrayKey = !Object.values(shortcutPreferences.bindings).some((keys) =>
    keys.includes("F8"),
  );
  useEffect(() => {
    if (!xrayAvailable) setXray(undefined);
  }, [xrayAvailable]);
  useEffect(() => {
    if (!xray?.temporary) return;
    const release = () => setXray(undefined);
    const up = (event: KeyboardEvent) => {
      if (event.key === "F8") release();
    };
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", release);
    };
  }, [xray?.temporary]);
  const math = useMemo(
    () => plotMath(page, spatial.scene),
    [page, spatial.scene],
  );
  // Navigating to an equation or tracing a path reveals it temporarily, even
  // when the saved presentation is folded. A writer must never disappear.
  const foldedRows = new Set(math.folded);
  if (editing) foldedRows.delete(editing);
  if (selected) foldedRows.delete(selected);
  for (const id of valueTrace?.rows.keys() ?? []) foldedRows.delete(id);
  const closeValueTrace = () => {
    setTraceRequest(undefined);
    if (!valueTrace || !math.folded.has(valueTrace.root)) return;
    const plot = page.plots.find(
      (plot) => plot.output === valueTrace.root && plot.mathFolded,
    );
    if (!plot) {
      if (selected === valueTrace.root) setSelected(undefined);
      return;
    }
    requestAnimationFrame(() => {
      const node = canvas.current?.querySelector<HTMLElement>(
        `[data-plot-id="${CSS.escape(plot.id)}"]`,
      );
      (node?.querySelector<HTMLElement>(".er-folded-value") ?? node)?.focus({
        preventScroll: true,
      });
      revealCommandObject(plot.id);
    });
  };
  const hiddenObjects = new Set(
    spatial.objectFrames
      .filter(
        (f) =>
          foldedRows.has(f.id) ||
          spatial.hidden.has(f.id) ||
          !hierarchy.visible(f.id),
      )
      .map((f) => f.id),
  );

  useLayoutEffect(() => {
    const frames = canvasSelection.length
      ? spatial.moving()
        ? canvasSelection.flatMap((id) => spatial.frame(id) ?? [])
        : readCanvasFrames(new Set(canvasSelection))
      : [];
    setSelectedFrames((previous) =>
      previous.length === frames.length &&
      previous.every(
        (f, i) =>
          f.id === frames[i].id &&
          f.x === frames[i].x &&
          f.y === frames[i].y &&
          f.width === frames[i].width &&
          f.height === frames[i].height,
      )
        ? previous
        : frames,
    );
  }, [
    canvasSelection,
    page,
    artifacts,
    artifactHeights,
    drawingEntries,
    zoom,
    editing,
    term,
    overlay,
    spatial.preview,
  ]);
  useEffect(() => {
    const ids = new Set(page.regions.map((r) => r.id));
    setRegionHeights((previous) =>
      Object.keys(previous).every((id) => ids.has(id))
        ? previous
        : Object.fromEntries(
            Object.entries(previous).filter(([id]) => ids.has(id)),
          ),
    );
  }, [page.regions]);
  const selectionBounds = frameBounds(selectedFrames);
  const organizeSelection = () => {
    const frames = readCanvasFrames().filter((f) =>
        canvasSelection.includes(f.id),
      ),
      bounds = frameBounds(frames);
    if (!bounds || frames.length < 2) return;
    const available =
      (canvas.current!.clientWidth + viewportScroll(canvas.current!).x - 32) /
        zoom -
      bounds.x;
    const placements = organizeFrames(frames, available);
    if (
      !frames.some(
        (f) =>
          Math.abs(f.x - placements[f.id].x) > 0.5 ||
          Math.abs(f.y - placements[f.id].y) > 0.5,
      )
    )
      return;
    spatial.patchPositions(placements);
  };
  const groupSelection = () => {
    const ids = selectedFrames.map((f) => f.id);
    if (ids.length < 2) return;
    let groups = spatial.scene.groups;
    for (const id of ids.slice(1))
      groups = dockObjects(groups, id, ids[0], "stack");
    spatial.setScene((s) => ({
      ...s,
      groups: groups.map((g) =>
        g.members.includes(ids[0]) ? { ...g, auto: false } : g,
      ),
    }));
    setCanvasSelection([]);
  };
  const selectionReason = selectionEditReason(
    session,
    canvasSelection,
    drawing.byId,
  );
  const deleteReason = selectionDeleteReason(
    session,
    canvasSelection,
    drawing.byId,
  );
  const duplicateSelected = () => {
    try {
      const placements = Object.fromEntries(
        readCanvasFrames().map((f) => [f.id, { x: f.x, y: f.y }]),
      );
      setCanvasSelection(
        duplicateSelection(session, canvasSelection, placements),
      );
    } catch (error) {
      setMessage((error as Error).message);
    }
  };
  const deleteSelected = () => {
    try {
      deleteSelection(session, canvasSelection);
      setCanvasSelection([]);
      setSelected(undefined);
      setAreaSelection(undefined);
      setMessage("");
      canvas.current?.focus({ preventScroll: true });
    } catch (error) {
      setMessage(
        (error as Error).message,
        error instanceof DeletionBlocked
          ? { ids: [...canvasSelection], blockers: error.blockers }
          : undefined,
      );
    }
  };
  const sameDeletionSelection =
    deletion &&
    deletion.ids.length === canvasSelection.length &&
    deletion.ids.every((id) => canvasSelection.includes(id));
  const addDeletionBlocker = (id: string) => {
    if (!deletion || !sameDeletionSelection) return;
    const blocker = selectionDeletionBlockers(session, deletion.ids).find(
      (item) => item.id === id,
    );
    if (!blocker?.selectable) return;
    const ids = [...deletion.ids, id];
    const blockers = selectionDeletionBlockers(session, ids);
    setCanvasSelection(ids);
    setFeedback({
      ...feedback,
      text: blockers.length
        ? "Other objects still depend on this selection."
        : "Selection updated. Press Delete again to remove these objects.",
      deletion: { ...deletion, ids, blockers, note: undefined },
    });
    canvas.current?.focus({ preventScroll: true });
  };
  const nudgeSelection = (delta: Point) => {
    const frames = readCanvasFrames().filter((f) =>
      canvasSelection.includes(f.id),
    );
    spatial.patchPositions(
      Object.fromEntries(
        frames.map((f) => [f.id, { x: f.x + delta.x, y: f.y + delta.y }]),
      ),
    );
  };
  const selectedEvidence = page.regions.find(
    (r) => r.id === (areaSelection || selected),
  )?.source;
  const activeData =
    dataSelection ||
    (selectedEvidence
      ? {
          dataset: selectedEvidence.dataset,
          rows: [selectedEvidence.row],
          columns: [selectedEvidence.column],
        }
      : undefined);
  const { relatedData, dataSymbols, dataRelatedIds } =
    computeDataRelationsState(page, accepted, activeData);
  const relationshipNav = useRelationshipNavigation({
    page,
    selection: activeData,
    canvas,
    zoom,
    setZoom,
    frames: readCanvasFrames,
    collapsed: collapsedData,
    setCollapsed: setCollapsedData,
    persist: (positions) => spatial.patchPositions(positions),
    choose: (selection) => {
      if (selection) {
        const target = selection.view || selection.dataset;
        if (!hierarchy.visible(target)) hierarchy.reveal(target);
        chooseData(selection);
      } else {
        setDataSelection(undefined);
        setAreaSelection(undefined);
        setSelected(undefined);
      }
    },
  });
  const activeRelation =
    relatedData.find(
      (r) => r.id === (activeData?.relation || relationshipNav.focus?.relation),
    ) || relatedData[0];
  if (relationshipNav.focus)
    places = { ...places, ...relationshipNav.focus.positions };
  const linkedArtifact = artifacts.find((a) => a.id === artifactFocus?.id);
  const linkedName =
    linkedArtifact &&
    accepted.statements.get(
      artifactFocus?.target === "input" ||
        artifactFocus?.target === "point" ||
        artifactFocus?.target === "range"
        ? artifactFocus?.quantity || linkedArtifact.input
        : linkedArtifact.output,
    )?.name;
  const linkedRequirement =
    linkedArtifact &&
    (linkedArtifact.requirement ||
      [...accepted.statements].find(
        ([, s]) =>
          s.relation !== "=" &&
          s.name === accepted.statements.get(linkedArtifact.output)?.name,
      )?.[0]);
  const pointControls = artifactFocus?.target === "point" && linkedArtifact;
  function undo(mode: "workspace" | "artifact" | "recovery" = "workspace") {
    if (mode === "workspace" && exploration) {
      if (shelf.undoCandidate) session.undo();
      else if (shelf.back) shelf.back();
      else revertExploration();
      return;
    }
    session.undo();
    if (mode === "workspace") setEditing(undefined);
    else clearRecovery();
    if (mode !== "recovery") revertExploration();
  }
  const chooseTerm = (id: string, name: string) => {
    inspectResultId(undefined);
    setSelectionDetail({
      owner: id,
      kind: accepted.statements.get(id)?.name === name ? "result" : "term",
      symbol: name,
    });
    revealAreaCanvas.current?.();
    const source = accepted.sources[name]?.[0];
    if (source && !hierarchy.visible(source)) {
      setModelTrace(source);
      return;
    }
    setSelected(id);
    const a =
      artifactMode && artifacts.find((a) => a.output === id || a.input === id);
    if (a) {
      const quantity = accepted.sources[name]?.[0];
      setArtifactFocus({
        id: a.id,
        target:
          quantity && accepted.kinds[quantity] === "quantity"
            ? "input"
            : "expression",
        quantity,
      });
      setTerm(undefined);
      return;
    }
    setTerm(name);
  };
  const related = useMemo(() => {
    const ids = new Set<string>();
    if (!selectedId) return ids;
    ids.add(selectedId);
    ancestors(p, selectedId).forEach((id) => ids.add(id));
    for (const r of page.regions)
      if (ancestors(p, r.id).includes(selectedId)) ids.add(r.id);
    return ids;
  }, [page, selectedId, p]);
  const begin = (id: string, span?: { start: number; end: number }) => {
    if (dashboard) tabViews.openWorksheet(hierarchy.owner(id), id);
    // Search can open over an active draft. Editing that same definition
    // should resume the draft, not replace it with the accepted text.
    if (editing === id || (editing && !commit())) {
      editor.current?.focus({ preventScroll: true });
      return;
    }
    const binding = page.regions.find((r) => r.id === id)?.indexedBinding;
    if (binding) {
      const { dataset } = binding;
      setShowAnalysis({ dataset });
      setCollapsedData((ids) => ids.filter((v) => v !== dataset));
      setSelected(dataset);
      setCanvasSelection([dataset]);
      void revealCanvasObject(dataset, undefined, true);
      return;
    }
    // A plot can stay on the parent canvas while its source is inside a model.
    // Open that scope before mounting the writer, keeping Back available.
    if (!hierarchy.visible(id) && page.regions.some((r) => r.id === id))
      hierarchy.reveal(id);
    if (page.regions.some((r) => r.id === id && (r.liveView || r.indexedCsv))) {
      setSelected(id);
      setCanvasSelection([id]);
      void revealCanvasObject(id);
      return;
    }
    if (page.regions.find((r) => r.id === id)?.external) {
      setReferenceEditor(id);
      return;
    }
    revealAreaCanvas.current?.();
    setCanvasSelection([]);
    revertExploration();
    setSelected(id);
    setEditing(id);
    setDraft(accepted.texts[id] ?? "");
    setDraftLinks(page.links?.[id] || {});
    setLinkMenu(undefined);
    setSelectionSpan(
      exploration?.input === id
        ? sourceSpans(accepted.texts[id] || "")[0]
        : span,
    );
    setTerm(undefined);
    setMessage("");
    skipBlur.current = false;
  };
  const writingPoint = () => {
    const at = {
      x: viewportScroll(canvas.current).x / zoom + 110,
      y: viewportScroll(canvas.current).y / zoom + 110,
    };
    // Find room below existing work. Explicit pointer placement stays freeform.
    for (const frame of readCanvasFrames().sort((a, b) => a.y - b.y)) {
      if (
        at.x < frame.x + frame.width &&
        at.x + 460 > frame.x &&
        at.y < frame.y + frame.height &&
        at.y + 70 > frame.y
      )
        at.y = frame.y + frame.height + 28;
    }
    return at;
  };
  const fresh = (at?: Point, text = "") => {
    if (dashboard) tabViews.openWorksheet();
    if (systemActive) closeSystem();
    setDataSelection(undefined);
    setAreaSelection(undefined);
    setDataReview(undefined);
    revealAreaCanvas.current?.();
    if (editing && !commit()) return;
    setCanvasSelection([]);
    revertExploration();
    const id = session.create(at, hierarchy.scope, !at || !!text);
    setSelected(id);
    setEditing(id);
    setDraft(text);
    setSelectionSpan(undefined);
    setDraftLinks({});
    setLinkMenu(undefined);
    setTerm(undefined);
    skipBlur.current = false;
  };
  const editingGroup =
    editing &&
    calculationForEntry(
      spatial.scene.groups,
      calculationCursor?.after ?? editing,
    );
  const commit = (continuation = false) => {
    if (!editing) return true;
    const draft = writing.text,
      links = writing.links;
    // An @ suggestion deleted before the first commit is not a new binding.
    const draftLinks =
      Object.keys(links).length &&
      !mathematical(
        draft,
        page.regions.find((r) => r.id === editing)?.mathVersion ?? 1,
      )
        ? Object.fromEntries(
            noteReferences(draft, links).map((r) => [r.alias, r.id]),
          )
        : links;
    let result: ReturnType<RegionSession["write"]>;
    try {
      result = session.atomic((staged) => {
        const result = staged.write(
          editing,
          draft,
          continuation && !editingGroup,
          Object.keys(draftLinks).length ? draftLinks : undefined,
        );
        if (!result.ok) throw Error(result.error || "Could not use this edit.");
        if (calculationCursor && draft.trim())
          insertCalculationRow(staged, calculationCursor);
        if (editingGroup && continuation && draft.trim())
          return { ...result, next: continueCalculation(staged, editing) };
        if (
          continuation &&
          result.next &&
          page.layout[editing] &&
          staged.state.layout[result.next]
        ) {
          const at = places[editing];
          const advance = Math.max(
            regionAdvance(draft, regionHeights[editing], density.step),
            (editor.current?.getBoundingClientRect().height ?? 0) / zoom + 16,
          );
          const occupied = readCanvasFrames().filter(
            (f) =>
              f.id !== editing &&
              f.id !== result.next &&
              hierarchy.visible(f.id),
          );
          staged.move(
            result.next,
            freeRegionPosition(
              { x: at.x, y: at.y + advance },
              density.step,
              occupied,
            ),
            true,
          );
        }
        return result;
      });
    } catch (error) {
      skipBlur.current = false;
      setMessage((error as Error).message);
      return false;
    }
    setPendingRow(
      editingGroup && result.next
        ? { after: editing, region: result.next }
        : undefined,
    );
    if (continuation && result.next) {
      setSelected(result.next);
      setEditing(result.next);
      setDraft("");
      setDraftLinks({});
      setSelectionSpan(undefined);
    } else {
      setEditing(undefined);
      const retained = session.state.regions.some((r) => r.id === editing);
      setCanvasSelection(retained ? [editing] : []);
      if (!retained) setSelected(undefined);
    }
    return true;
  };
  const groupTab = (backward: boolean) => {
    const node = editor.current;
    if (!editingGroup || !node || !editing) return;
    const target = calculationTabTarget(
      calculationCursor
        ? withCalculationRow(editingGroup, calculationCursor)
        : editingGroup,
      accepted,
      editing,
      writing.text,
      { start: node.selectionStart, end: node.selectionEnd },
      backward,
      (id) => {
        const row = page.regions.find((r) => r.id === id);
        return (
          !!row &&
          !row.external &&
          !row.indexedBinding &&
          !spatial.hidden.has(id) &&
          !foldedRows.has(id)
        );
      },
    );
    if (target?.id === editing) {
      node.setSelectionRange(target.span.start, target.span.end);
      return;
    }
    skipBlur.current = true;
    if (!commit() || !target) return;
    const { id } = target;
    const state = session.state;
    // A rename can rewrite references in the destination before its number.
    const text = project(state).texts[id];
    setCanvasSelection([]);
    setSelected(id);
    setEditing(id);
    setDraft(text);
    setDraftLinks(state.links?.[id] || {});
    setSelectionSpan(sourceSpans(text).at(backward ? -1 : 0));
    skipBlur.current = false;
  };
  const branchFor = createBranchForAction({
    exploration,
    page,
    accepted,
    session,
    artifactMode,
    quiet,
    setComparison,
    setCompare,
    setOverlay,
    setPalette,
    setTerm,
    setMessage,
  });
  const branch = () => branchFor(selectedId);
  const { fitAll, fitSelection } = createViewportFitActions({
    revealAreaCanvas,
    systemActive,
    readCanvasFrames,
    page,
    canvas,
    drawingFrames,
    spatial,
    foldedRows,
    hierarchy,
    places,
    attachmentAnchor,
    attachmentId,
    attachmentAt,
    attachmentHeight,
    inspectorDocked: !!(causalTarget || jointSolverOpen || inspectorOpen),
    zoom,
    navigation,
  });
  const visibleFitIds = (ids: readonly string[]) =>
    areaCanvasVisible
      ? ids.filter(
          (id) =>
            hierarchy.visible(id) &&
            !foldedRows.has(id) &&
            !spatial.hidden.has(id) &&
            !spatial.closed.has(id) &&
            !!spatial.frame(id),
        )
      : [];
  const viewSelection =
    selectionDetail?.kind === "plot" && selectionDetail.owner === selected
      ? artifactFocus?.view || selectionDetail.view
      : undefined;
  const fitSelectionIds = visibleFitIds(
    canvasSelection.length
      ? canvasSelection
      : [viewSelection || selected].filter((id): id is string => !!id),
  );
  const preserveDraft = () => {
    if (editor.current && document.activeElement === editor.current)
      skipBlur.current = true;
  };
  const openShortcuts = () => {
    preserveDraft();
    setPalette(undefined);
    setActionMenu(undefined);
    setShortcutsOpen(true);
  };
  const performShortcut = (action: ShortcutAction) => {
    switch (action) {
      case "search.open":
        paletteOpen("search");
        break;
      case "canvas.fit":
        fitAll();
        break;
      case "canvas.undo":
        undo();
        break;
      case "canvas.redo":
        session.redo();
        break;
      case "help.shortcuts":
        openShortcuts();
        break;
    }
  };
  const closePalette = () => {
    setPalette(undefined);
    const origin = paletteOrigin.current;
    paletteOrigin.current = null;
    if (origin?.isConnected) origin.focus({ preventScroll: true });
    else canvas.current?.focus({ preventScroll: true });
  };
  const paletteOpen = (kind: "slash" | "search") => {
    if (!palette) {
      const origin = document.activeElement;
      paletteOrigin.current =
        origin instanceof HTMLElement || origin instanceof SVGElement
          ? origin
          : null;
      if (kind === "search") preserveDraft();
    }
    setPalette(kind);
    setQuery("");
    setConcept(undefined);
  };
  const fileActionRef = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    // Capture document actions before editors consume their own key events.
    const onKey = (event: KeyboardEvent) => fileActionRef.current(event);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const keyListenerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyListenerRef.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const tabViews = useCanvasTabs({
    tabs,
    setTabs,
    page,
    current: () => ({
      scope: hierarchy.scope,
      camera: {
        ...viewportScroll(canvas.current),
        zoom: canvasZoom(canvas.current, zoom),
      },
      view: systemActive ? "system" : "canvas",
      selected,
      selection: canvasSelection,
      history: hierarchy.history,
      cameras: Object.fromEntries(hierarchy.cameras),
    }),
    message: setMessage,
    prepare: () => {
      if (
        (exploration && !(designPanel && variation)) ||
        gestureActive ||
        spatial.moving() ||
        relationshipNav.focus ||
        spatial.focus
      ) {
        setMessage(
          "Finish the current preview, move or focused view before switching tabs.",
        );
        return false;
      }
      return workspaceEdits.finish();
    },
    restore: (tab, fit, object) => {
      revealAreaCanvas.current?.();
      setSelectionDetail(undefined);
      setAreaSelection(undefined);
      hierarchy.restoreTab(tab, fit, object);
      const visible = (id: string) =>
        hierarchy.owner(id) === tab.scope && !!spatial.frame(id);
      setSelected(
        object ??
          (tab.selected && visible(tab.selected) ? tab.selected : undefined),
      );
      setCanvasSelection(object ? [] : tab.selection.filter(visible));
    },
  });
  const comparedTab = tabViews.comparison;
  useWorkspaceMemory({
    tabs: tabViews.tabs,
    document: session.document.document,
    enabled: artifactMode && !saved?.blocked,
    canvas,
    page,
    zoom,
    scope: hierarchy.scope,
    selected,
    selection: canvasSelection,
    pinnedResults,
    cameras: hierarchy.cameras,
    history: hierarchy.history,
    initial:
      resume && initialSystem && !resume.system
        ? { ...resume, camera: { x: 0, y: 0, zoom } }
        : resume,
    system: {
      open: systemOpen,
      input: systemInput,
      investigating: systemInvestigating,
      anchor: systemAnchor,
      response: systemResponse,
      inspectionVersion: 2,
      positions: systemPositions,
      output: systemOutput,
      failure: systemFailure,
      canvas: systemCanvasCamera.current,
    },
    stable:
      !relationshipNav.focus &&
      !hierarchy.transitioning &&
      !spatial.focus &&
      !editing &&
      !marquee &&
      !spatial.moving(),
  });
  const dependencyEdges = page.regions.flatMap((r) =>
    Object.entries(p.bindings[r.id] || {}).map(([name, id]) => ({
      name,
      from: id,
      to: r.id,
    })),
  );
  const writeSystemInput = createSystemInputWriter(session, page, artifacts);
  const internalInvestigation =
    systemInvestigating &&
    systemResponse === "internal" &&
    hierarchy.scope === systemAnchor;
  useLayoutEffect(() => {
    if (!internalInvestigation) return;
    let cancelled = false;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!cancelled)
          revealCanvasElement(
            canvas.current?.querySelector(".sx-internal-investigation"),
            { block: "nearest", inline: "nearest" },
          );
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [internalInvestigation, hierarchy.scope]);
  const internalAt = computeInternalInvestigationPlacement(
    page,
    hierarchy.scope,
    places,
    p,
    spatial.frame,
  );
  const { width, height } = computeCanvasSize({
    page,
    places,
    modelAt: hierarchy.at,
    artifactFrames,
    modelFrames,
    drawingBounds,
    tools: spatial.scene.tools,
    attachmentAnchor,
    attachmentAt,
    attachmentHeight,
    internalInvestigation,
    internalAt,
    canvasClientWidth: canvas.current?.clientWidth,
    canvasClientHeight: canvas.current?.clientHeight,
    zoom,
  });
  const original =
    (compare || page.active !== "original") &&
    !(artifactMode && artifacts.length)
      ? project(page, "original")
      : undefined;
  const refs = term ? p.sources[term] || [] : [];
  const contexts = page.contexts;
  const switchScenario = (id: string) => {
    if (editing && !commit()) return;
    session.switchContext(id);
    if (id !== "original" && comparison)
      setComparison({ ...comparison, context: id });
    setEditing(undefined);
    revertExploration();
  };
  const createArtifact = createArtifactAction({
    artifactMode,
    exploration,
    finishCommandEdit: () => finishCommandEdit(),
    session,
    page,
    artifacts,
    viewportWidth,
    canvas,
    zoom,
    readCanvasFrames,
    hierarchyScope: hierarchy.scope,
    setPalette,
    setTerm,
    setOverlay,
    setArtifactFocus,
    setLinkMenu,
    setMessage,
  });
  const localCsv = page.regions.some((r) => r.indexedCsv);
  const csvBackupNote = CSV_BACKUP_NOTE;
  const savePicker = workspaceSavePicker();
  const targetAt = findLinkTargetAt;
  const linkPreviewFrame = useFrameTask<
    Pick<globalThis.PointerEvent, "pointerId" | "clientX" | "clientY">
  >(({ pointerId, clientX, clientY }) => {
    const data = dataGesture.current,
      link = linkGesture.current,
      gesture = data || link;
    if (gesture?.pointer !== pointerId || !gesture.moved) return;
    const end = canvasPoint(clientX, clientY),
      target = targetAt(clientX, clientY);
    if (data) setDataDrag({ start: data.start, end, target: target?.region });
    else if (link)
      setLinkDrag({ source: link.source, start: link.start, end, target });
  });
  const pointerHandlersRef = useRef({
    move: (_event: globalThis.PointerEvent) => {},
    up: (_event: globalThis.PointerEvent) => {},
    cancel: (_event: Event) => {},
  });
  pointerHandlersRef.current = createCanvasPointerHandlers({
    dataGesture,
    linkGesture,
    setCanvasSelection,
    setSelected,
    setTerm,
    setOverlay,
    suppressCanvasClick,
    linkPreviewFrame,
    setDataDrag,
    setLinkDrag,
    setLinkMenu,
    accepted,
    dataSelection,
    openDataReview,
    setMessage,
    canvasPoint,
  });
  useEffect(() => {
    const onMove = (event: globalThis.PointerEvent) =>
      pointerHandlersRef.current.move(event);
    const onUp = (event: globalThis.PointerEvent) =>
      pointerHandlersRef.current.up(event);
    const onCancel = (event: Event) => pointerHandlersRef.current.cancel(event);
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
    };
  }, []);
  const linkingSource =
    linkDrag?.source ||
    (linkMenu?.mode !== "plot" && linkMenu?.source) ||
    undefined;
  const linkingTarget = linkDrag?.target || linkMenu?.target;
  const linkReview = useMemo(
    () =>
      computeLinkReview(
        page,
        accepted,
        artifacts,
        linkingSource,
        linkingTarget,
      ),
    [
      page,
      artifacts,
      linkingSource,
      linkingTarget?.region,
      linkingTarget?.artifact,
      linkingTarget?.symbol,
      linkingTarget?.unsupported,
      accepted,
    ],
  );
  const connectionPreview = useMemo(
    () =>
      computeConnectionPreview(page, session.document, artifacts, linkReview),
    [page, linkReview],
  );
  const acceptConnection = () => {
    if (!linkReview || linkReview.error) return;
    const nextArtifact = linkReview.artifact;
    try {
      session.atomic((staged) => {
        if (linkReview.edit) {
          const result = staged.connect(linkReview.edit);
          if (!result.ok)
            throw Error(result.error || "The connection could not be made.");
        }
        if (nextArtifact)
          staged.setArtifacts((items) =>
            items.map((a) =>
              a.id === nextArtifact.id
                ? { ...nextArtifact, receipt: undefined }
                : a,
            ),
          );
      });
    } catch (error) {
      setMessage((error as Error).message);
      return;
    }
    setLinkMenu(undefined);
    setArtifactFocus(
      nextArtifact
        ? {
            id: nextArtifact.id,
            target: nextArtifact.requirement ? "requirement" : "input",
            view: linkingTarget?.view,
          }
        : undefined,
    );
  };
  const inspectConnections = (source: string, at?: Point) => {
    setTraceRequest(undefined);
    revealAreaCanvas.current?.();
    setSelected(source);
    setTerm(undefined);
    setArtifactFocus(undefined);
    setOverlay("none");
    setLinkMenu({
      source,
      at: at || {
        x: (places[source]?.x || 110) + 140,
        y: (places[source]?.y || 110) + 80,
      },
      mode: "inspect",
    });
  };
  const navigateLink = (source: string) => {
    if (spatial.revealMember(source))
      requestAnimationFrame(() => revealCommandObject(source));
    else revealCommandObject(source);
    inspectConnections(source);
  };
  const connectionNodes = computeConnectionNodes(page, accepted, linkMenu);
  const linkFrameId = linkDrag?.target?.region || linkDrag?.target?.view;
  const linkFrame =
    linkFrameId && canvas.current
      ? measureCanvasObjects(
          canvas.current,
          zoom,
          canvas.current.querySelectorAll<HTMLElement>(
            canvasSelectorFor(linkFrameId),
          ),
        )[0]
      : undefined;
  const menuSource = linkMenu && accepted.statements.get(linkMenu.source);
  const menuChoices =
    linkMenu?.mode === "actions" || linkMenu?.mode === "plot"
      ? plotChoices(page, linkMenu.source)
      : [];
  const pickConnection = (source?: string, target?: string) => {
    const id =
      source ||
      canvasSelection.find(
        (id) =>
          accepted.statements.get(id)?.relation === "=" &&
          !accepted.errors.has(id),
      ) ||
      selectedId;
    if (!id) {
      setMessage("Select a quantity to connect.");
      return;
    }
    setPalette(undefined);
    setLinkMenu({
      source: id,
      at: {
        x: (viewportScroll(canvas.current).x + 180) / zoom,
        y: (viewportScroll(canvas.current).y + 120) / zoom,
      },
      mode: "choose",
      target: target ? { region: target } : undefined,
    });
  };
  const connectChoices =
    linkMenu?.mode === "choose"
      ? connectionChoices(page, linkMenu.source, linkMenu.target?.region)
      : [];
  const requestedLink = useMemo(
    () => findRequestedLink(palette, query, page, accepted),
    [palette, query, page, accepted],
  );
  const workspaceFile = useRef<HTMLInputElement>(null);
  const openGuard = useRef(editing);
  const [editBuffers] = useState(createEditBuffers);
  const topToolbar = useRef<HTMLDivElement>(null);
  const [drawingToolbar, setDrawingToolbar] = useState<HTMLDivElement | null>(
    null,
  );
  openGuard.current = editing;
  const workspaceEdits: WorkspaceEdits = editBuffers.compose({
    read: () => ({ editing: openGuard.current, draft: writing.text }),
    finish: () => {
      if (editing && !commit()) return false;
      setEditing(undefined);
      return true;
    },
    settle: () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  });
  const fileLink = useLinkedWorkspaceFile(
    saved.fileLink,
    STORAGE,
    workspace,
    workspaceEdits,
    () =>
      !!(
        exploration ||
        gestureActive ||
        layoutReview ||
        calculationEdit ||
        cleanupOpen ||
        authoringModel ||
        referenceEditor ||
        modelReview ||
        plotReview ||
        hierarchy.transitioning ||
        spatial.moving() ||
        directDrag.current !== undefined ||
        marqueeGesture.current ||
        dataGesture.current ||
        linkGesture.current
      ),
  );
  const browserSaveStatus = storageError
    ? "Browser save needs attention"
    : session.isSaved
      ? "Saved in this browser"
      : "Saving in this browser…";
  const resumeFileUpdates = async () => {
    try {
      await fileLink.resume();
    } catch {
      setMessage(
        "File access could not be restored. Open the file again to reconnect.",
      );
    }
  };
  const fileLinkNotice = FILE_LINK_NOTICES[fileLink.status];
  const [fileNoticeDismissed, setFileNoticeDismissed] = useState(false);
  useEffect(() => setFileNoticeDismissed(false), [fileLinkNotice]);
  const visibleFileNotice = !fileNoticeDismissed && fileLinkNotice;
  const {
    saveWorkspaceFile,
    downloadJsonCanvas,
    downloadDesignBrief,
    openWorkspace,
    pickWorkspace,
    newCanvas,
  } = createWorkspaceFileActions({
    session,
    page,
    workspace,
    workspaceEdits,
    workspaceFile,
    artifactMode,
    linkedTitle,
    localCsv,
    savePicker,
    setMessage,
  });
  const agentCanvas = createAgentCanvasPort({
    session,
    page,
    acceptedDocument,
    workspaceEdits,
    exploration,
    variation,
    gestureActive,
    spatial,
    dashboard,
    reviewHost,
    canvas,
    setTrialDisplay,
    setSelectionDetail,
    startVariation,
    assistantPresentation,
    setAssistantPresentation,
    shelf,
    pullAttention,
    snapshot,
    liveAttention,
    liveVersion: live?.version,
    searchAttention,
    theme,
    comparingBaseline,
    focusWorkspace,
    designPanel,
    trialState,
    canvasSelection,
    areaSelection,
    selected,
    selectedId,
    tabViews,
    agentPreview,
    pair,
    zoom,
    canvasLens,
    showMinimap,
    density,
    presenting,
    inspectorId,
    lensId,
    lensView,
    overlay,
    expansionId,
    hierarchy,
    assistantPoint,
    navigation,
  });
  const openAssistant = (at: Point, focus?: string[], question?: string) => {
    if (!workspaceEdits.finish() || !setAssistantOpen(true)) return false;
    searchFocus.current = undefined;
    setAssistantAnchor({ x: at.x, y: at.y, focus, question });
    setAssistantPoint(canvasPoint(at.x, at.y));
    setAssistantPresentation((value) => ({ ...value, minimized: false }));
    return true;
  };
  const askAboutObject = (id: string, at: Point) => {
    if (
      !openAssistant(at, [session.document.views.get(id)?.reference.item ?? id])
    )
      return;
    setCanvasSelection([]);
    setAreaSelection(undefined);
    setSelectionDetail(undefined);
    setSelected(id);
  };
  const previewInput = comparingBaseline ? undefined : exploration?.input;
  const canvasEditors: Omit<EditorProps, "area"> = {
    editBuffers,
    page,
    current: working,
    previewInput,
    traceValues: (id) => openValueTrace(id),
    artifacts,
    selection: areaSelection || selectedId,
    session,
    select: (id) => {
      setAreaSelection(id);
      setSelected(id);
      setTerm(undefined);
      setOverlay("none");
      const a = artifacts.find(
        (a) =>
          a.input === id ||
          a.output === id ||
          ancestors(accepted, a.output).includes(id),
      );
      if (a)
        setArtifactFocus({
          id: a.id,
          target:
            a.input === id ? "input" : id === a.output ? "expression" : "input",
          quantity: id,
        });
    },
    math: (statement, text, choose, edit, highlight) => (
      <MathLine
        statement={statement}
        text={text}
        directEdit
        choose={choose}
        edit={edit}
        highlight={highlight}
      />
    ),
    changeArtifact: (a) =>
      setArtifacts((items) =>
        items.map((item) => (item.id === a.id ? a : item)),
      ),
    runCheckedPlot: createArtifact,
    explore: exploreValue,
    finish: finishValue,
    revert: revertExploration,
  };
  const {
    load: importCsv,
    choose: linkCsv,
    controls: csvControls,
    extract: extractCsv,
  } = useCsvImport({
    session,
    workspace: STORAGE,
    scope: hierarchy.scope,
    message: setMessage,
    prepare: () => {
      if (exploration) {
        setMessage("Finish the current preview before importing data.");
        return false;
      }
      return !editing || commit();
    },
    position: (point) => {
      const at = point || {
        x: viewportScroll(canvas.current).x / zoom + 110,
        y: viewportScroll(canvas.current).y / zoom + 110,
      };
      for (const f of readCanvasFrames().sort((a, b) => a.y - b.y))
        if (
          at.x < f.x + f.width &&
          at.x + 540 > f.x &&
          at.y < f.y + f.height &&
          at.y + 360 > f.y
        )
          at.y = f.y + f.height + 50;
      return at;
    },
    reveal: (id) => {
      setSelected(id);
      setPalette(undefined);
      requestAnimationFrame(() => revealWorksheetObject(id));
    },
  });
  const { fitObjectId, actionTarget, actionDetail } =
    createCanvasActionTargetHelpers(page, artifacts, spatial.scene.tools);
  const pickOverlap = (id: string | undefined) => {
    if (!id) return;
    const node = overlaps.select(id);
    if (!node) return;
    const owner = actionTarget(node);
    setSelected(node.dataset.plotId || owner);
    setAreaSelection(id);
    setCanvasSelection([id]);
    setSelectionDetail(actionDetail(node, owner));
    setTerm(undefined);
    setOverlay("none");
  };
  const openActionMenu = (
    x: number,
    y: number,
    target?: string,
    mode: "pie" | "context" = "context",
    held = false,
    anchor?: DOMRect,
  ) => {
    if (editing) {
      skipBlur.current = true;
      if (!commit()) {
        skipBlur.current = false;
        return;
      }
    }
    const hit = document.elementFromPoint(x, y);
    const frameObject =
      hit && canvas.current?.contains(hit) ? fitObjectId(hit) : undefined;
    overlaps.capture(x, y);
    setChoosingOverlap(false);
    if (
      !(
        canvasSelection.length > 1 &&
        (!target || canvasSelection.includes(frameObject || target))
      )
    )
      setCanvasSelection([]);
    setSelected(target);
    setAreaSelection(undefined);
    if (dataSelection?.dataset !== target) setDataSelection(undefined);
    setPalette(undefined);
    setLinkMenu(undefined);
    setTerm(undefined);
    setOverlay("none");
    setActionMenu({
      x,
      y,
      target,
      frameObject,
      held,
      mode,
      world: canvasPoint(x, y),
      anchor,
    });
  };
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
  const revealCommandObject = (id: string) => {
    if (dashboard) {
      tabViews.openWorksheet(hierarchy.owner(id), id);
      return;
    }
    if (!hierarchy.visible(id) && page.regions.some((r) => r.id === id)) {
      hierarchy.reveal(id);
      return;
    }
    revealCanvasElement(
      canvas.current?.querySelector(
        `[data-region-id="${id}"],[data-view-id="${id}"],[data-plot-id="${id}"],[data-model-id="${id}"],[data-data-relation-id="${id}"]`,
      ),
      { block: "nearest", inline: "nearest" },
    );
  };
  // Docking reduces the visible worksheet. Keep the initiating object in
  // view without changing zoom, unfolding a model or leaving a dashboard.
  useLayoutEffect(() => {
    if (!live?.draft || dashboard) return;
    const id = CSS.escape(live.draft.id);
    revealCanvasElement(
      canvas.current?.querySelector(
        `[data-region-id="${id}"],[data-plot-id="${id}"],[data-model-id="${id}"]`,
      ),
      { block: "nearest", inline: "nearest" },
    );
  }, [live]);
  const revealCanvasObject = createRevealCanvasObjectAction({
    session,
    revealAreaCanvas,
    relationshipNav,
    foldedRows,
    setSelected,
    hierarchy,
    spatial,
    canvas,
  });
  const showDeletionBlocker = async (blocker: DeletionBlocker) => {
    if (await revealCanvasObject(blocker.id, undefined, true)) return;
    const fallback =
      blocker.fallback &&
      (await revealCanvasObject(blocker.fallback, undefined, true));
    setFeedback((prior) =>
      prior.deletion === deletion
        ? {
            ...prior,
            deletion: deletion && {
              ...deletion,
              note: fallback
                ? "The referencing view is closed or hidden. Showing its output instead."
                : "This reference is not visible on the canvas.",
            },
          }
        : prior,
    );
  };
  const finishCommandEdit = () => {
    if (editing && !commit()) return false;
    setEditing(undefined);
    return true;
  };
  const navigateAfterEditing = (navigate: () => void) => {
    if (finishCommandEdit()) navigate();
    else editor.current?.focus({ preventScroll: true });
  };
  const beforeModelAction = () => {
    if (!finishCommandEdit()) return false;
    revertExploration();
    return true;
  };
  const toggleDataset = (id: string) =>
    setCollapsedData((ids) =>
      ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id],
    );
  const revealWorksheetObject = (id: string) =>
    revealCanvasElement(
      canvas.current?.querySelector(
        `[data-region-id="${id}"],[data-data-relation-id="${id}"]`,
      ),
      { block: "nearest", inline: "nearest" },
    );
  const openValueTrace = (id: string, symbol?: string) => {
    if (!p.statements.has(id) || !finishCommandEdit()) return;
    const hidden = spatial.hidden.has(id);
    if (hidden && !spatial.revealMember(id)) {
      setMessage("Expand the group to reveal this definition.");
      return;
    }
    revertExploration();
    setLinkMenu(undefined);
    setTerm(undefined);
    setOverlay("none");
    setDataSelection(undefined);
    setArtifactFocus(undefined);
    revealAreaCanvas.current?.();
    setCanvasSelection([]);
    setAreaSelection(id);
    setSelected(id);
    if (systemActive) followSystemQuantity(id);
    else if (hidden || foldedRows.has(id))
      requestAnimationFrame(() => revealCommandObject(id));
    else revealCommandObject(id);
    setTraceRequest((old) => ({
      root: id,
      symbol,
      context: page.active,
      values: old?.values ?? false,
    }));
  };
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
  useCanvasRelations(
    canvas,
    page,
    canvasSelection[0] ?? selected ?? linked?.source.region,
    !editing &&
      !gestureActive &&
      !dashboard &&
      !systemActive &&
      overlay === "none" &&
      !agentPreview &&
      areaCanvasVisible,
    hierarchy.scope,
  );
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
    const [source, ...rest] = canvasSelection.map((id) =>
      canvasProbes.current.get(id),
    );
    if (!source || rest.some((item) => !item)) return;
    const sourceIds = Object.keys(source.inputs);
    if (
      sourceIds.length &&
      rest.every(
        (item) =>
          item && sourceIds.some((id) => Object.hasOwn(item.inputs, id)),
      )
    ) {
      setCanvasLink(source);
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
    const [source, ...rest] = canvasSelection.map((id) =>
      canvasProbes.current.get(id),
    );
    if (!source || rest.some((item) => !item)) {
      setMessage("Bring the selected searches into view to load their probes.");
      return;
    }
    const sourceIds = Object.keys(source.inputs);
    if (
      !sourceIds.length ||
      rest.some(
        (item) =>
          item && !sourceIds.some((id) => Object.hasOwn(item.inputs, id)),
      )
    ) {
      setMessage(
        "Choose searches that share at least one held input to compare their probes.",
      );
      return;
    }
    setCanvasLink(source);
    fitSelection(canvasSelection, true);
    setSelected(source.source.region);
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
  const selectionDelete = (
    <button
      title={
        deleteReason ||
        (quickPlot
          ? "Remove plot and keep its equations"
          : "Delete selected objects · Delete / Backspace · Undo restores them")
      }
      disabled={!!deleteReason}
      onClick={deleteSelected}
    >
      Delete
    </button>
  );
  const foldSelection =
    selectedFrames.length > 1 &&
    selectedFrames.every((f) => f.kind !== "drawing");
  const selectionDuplicate = (
    <button
      title={selectionReason || "Duplicate selected objects · Ctrl/Cmd+D"}
      disabled={!!selectionReason}
      onClick={duplicateSelected}
    >
      Duplicate
    </button>
  );
  const arrangeCommand =
    canvasSelection.length > 1
      ? resolveCommands(
          commandContextFor(undefined, selectionDetail, canvasSelection),
          dispatchCommand,
        ).find((command) => command.id === "selection.arrange-calculation")
      : undefined;
  const selectionEdits = (
    <>
      {arrangeCommand && (
        <button
          data-command-id={arrangeCommand.id}
          title={arrangeCommand.unavailable || arrangeCommand.preview}
          disabled={!!arrangeCommand.unavailable}
          onClick={() => executeCommand(arrangeCommand)}
        >
          Arrange calculation
        </button>
      )}
      {foldSelection ? (
        <button
          data-command-id="selection.fold-model"
          aria-label="Fold into model"
          title="Fold into model"
          onClick={() =>
            prepareModel(
              selectedFrames.map((f) => f.id),
              true,
            )
          }
        >
          Fold model
        </button>
      ) : (
        selectionDuplicate
      )}
      {selectionDelete}
    </>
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
            icon: <Layers />,
            run: () => pickOverlap(overlaps.underneath()),
          },
          {
            id: "overlap.choose",
            key: "overlap.choose",
            label: "Choose overlapping item…",
            icon: <Layers />,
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
    icon: <Layers />,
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
      icon: <MessageSquare />,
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
            icon: <MoreHorizontal />,
            unavailable:
              "This selection has no supported operation in this category.",
            run: () => {},
          },
  );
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
      if (id === "palette.open") {
        setAddPalette({
          open: true,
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
  const historyButtons = (
    <>
      <button
        aria-label="Undo"
        title="Undo"
        disabled={!session.canUndo && !exploration}
        onClick={() => undo()}
      >
        <Undo2 size={16} />
      </button>
      <button
        aria-label="Redo"
        title="Redo"
        disabled={!session.canRedo}
        onClick={() => session.redo()}
      >
        <Undo2 size={16} style={{ transform: "scaleX(-1)" }} />
      </button>
    </>
  );
  const showSource = (id: string) =>
    tabViews.openWorksheet(hierarchy.owner(id), id);
  const { wireDrag, startWire, wireCompatFor } = usePortWireDrag(
    working,
    session,
    setMessage,
  );
  const [addPalette, setAddPalette] = useState<{
    open: boolean;
    at: { x: number; y: number };
  }>({ open: false, at: { x: 400, y: 240 } });
  const fitAllRef = useRef(fitAll);
  fitAllRef.current = fitAll;
  const revealCommandObjectRef = useRef(revealCommandObject);
  revealCommandObjectRef.current = revealCommandObject;
  const studioKeyRef = useRef({
    canvasSelection,
    selected,
    presenting,
    reviewMode,
    editing: !!editing,
    palette: !!palette,
    hasContent: page.regions.length > 0 || (page.models?.length ?? 0) > 0,
  });
  studioKeyRef.current = {
    canvasSelection,
    selected,
    presenting,
    reviewMode,
    editing: !!editing,
    palette: !!palette,
    hasContent: page.regions.length > 0 || (page.models?.length ?? 0) > 0,
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "SELECT" ||
          el.isContentEditable)
      )
        return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const cur = studioKeyRef.current;
      if (cur.editing || cur.palette) return;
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
        !cur.presenting &&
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
  fileActionRef.current = createFileShortcutHandler({
    lensId,
    presenting,
    actionMenu,
    saveWorkspaceFile,
    pickWorkspace,
  });
  keyListenerRef.current = createCanvasKeyHandler({
    actionMenu,
    xrayAvailable,
    xray,
    setXray,
    xrayKey,
    actionPointer,
    canvas,
    canvasSelection,
    setCanvasSelection,
    viewSelection,
    selected,
    setSelected,
    selectedId,
    dashboard,
    shortcutPreferences,
    performShortcut,
    fitObjectId,
    overlaps,
    actionTarget,
    actionDetail,
    setSelectionDetail,
    openActionMenu,
    paletteOpen,
    editing,
    palette,
    setPalette,
    presenting,
    setCanvasLens,
    setShowMinimap,
    navigation,
    duplicateSelected,
    gestureActive,
    marqueeGesture,
    marqueeFrame,
    setMarquee,
    spatial,
    deleteSelected,
    nudgeSelection,
    concept,
    setConcept,
    referenceEditor,
    history,
    setHistory,
    systemActive,
    exploration,
    dataReview,
    setDataReview,
    dataDrag,
    setDataDrag,
    dataSelection,
    setDataSelection,
    dataGesture,
    linkGesture,
    linkDrag,
    setLinkDrag,
    linkMenu,
    setLinkMenu,
    linkPreviewFrame,
    suppressCanvasClick,
    fresh,
    writingPoint,
    session,
    relationshipNav,
    reviewMode,
    setReviewMode,
    linked,
    setCanvasLink,
    liveTrial,
    setLiveTrial,
    causalTarget,
    setCausalTarget,
    jointSolverOpen,
    setJointSolverOpen,
    inspectorOpen,
    setInspectorOpen,
    setInspectorTab,
    setInspectorFocusId,
    term,
    setTerm,
    valueTrace,
    closeValueTrace,
    trialState,
    setTrialDisplay,
    shelfBack: shelf.back,
    revertExploration,
    artifactFocus,
    setArtifactFocus,
    trialsExpand: trials.expand,
    overlay,
    setOverlay,
    page,
    hierarchy,
    begin,
    places,
  });
  const renderCard = (model: NestedModel, inDashboard: boolean) => (
    <RegionsModelCard
      key={model.id}
      model={model}
      inDashboard={inDashboard}
      session={session}
      working={working}
      p={p}
      places={places}
      hierarchy={hierarchy}
      spatial={spatial}
      tabViews={tabViews}
      datasetStates={datasetStates}
      selected={selected}
      setSelected={setSelected}
      modelTrace={modelTrace}
      setModelTrace={setModelTrace}
      setModelConnection={setModelConnection}
      setModelReview={setModelReview}
      setCausalTarget={setCausalTarget}
      setMessage={setMessage}
      startWire={startWire}
      wireDrag={wireDrag}
      wireCompatFor={wireCompatFor}
      scrubFor={scrubFor}
      askAboutObject={askAboutObject}
      toggleModelFold={toggleModelFold}
      openLiveDesign={openLiveDesign}
      navigateAfterEditing={navigateAfterEditing}
      showSource={showSource}
    />
  );
  const outcomeTrial = createOutcomeTrialBuilder({
    trialsScrub: trials.scrub,
    editing,
    measurementTrial,
    gestureActive,
    exploration,
    snapshot,
    acceptedDocument,
    comparingBaseline,
    variation,
    workspaceEdits,
    spatial,
    session,
    trialFromProbe,
    trialDisplay,
    trialState,
    setTrialDisplay,
    designPanel,
    canvas,
    resumeTrial,
    revertExploration,
  });
  const exploreFromInspector = (input: string, output: string) => {
    if (!finishCommandEdit()) return;
    setTrialDisplay({ input, output });
    setXray(undefined);
    setTraceRequest(undefined);
    setSelectionDetail(undefined);
    startVariation(input);
  };
  useEffect(() => {
    if (
      inspectorId &&
      (editing || selected !== inspectorId || !p.statements.has(inspectorId))
    )
      inspectResultId(undefined);
  }, [editing, selected, inspectorId, p]);
  const trialPanel = variation && exploration && trialPage !== page && (
    <RegionsTrialPanel
      key={`${exploration.context}:${variation.input}:${shelf.revision}`}
      page={page}
      trialPage={trialPage}
      slicePage={slicePage}
      accepted={accepted}
      trialProjection={trialProjection}
      exploration={exploration}
      variation={variation}
      measurementTrial={measurementTrial}
      designPanel={designPanel}
      trialState={trialState}
      setTrialDisplay={setTrialDisplay}
      shelf={shelf}
      comparingBaseline={comparingBaseline}
      setComparingBaseline={setComparingBaseline}
      explorationAnchor={explorationAnchor}
      referenceAction={referenceAction}
      startVariation={startVariation}
      removeAxis={removeAxis}
      exploreValue={exploreValue}
      changeRange={changeRange}
      acceptExploration={acceptExploration}
      keepExploration={keepExploration}
      revertExploration={revertExploration}
      actionPointer={actionPointer}
      openAssistant={openAssistant}
    />
  );
  const content = createElement(
    ShortcutBindingsContext.Provider,
    { value: shortcutPreferences.bindings },
    <ArtifactComputationProvider session={session}>
      <main
        className={`er-app ${dashboard ? "is-dashboard" : ""} ${actionMenu ? "is-command-open" : ""} ${exploration ? "is-exploring" : ""} ${linkDrag ? "is-linking" : ""}`}
        data-theme={theme}
        data-review-mode={reviewMode ? "true" : undefined}
        data-inspector-open={
          causalTarget || jointSolverOpen || inspectorOpen ? "true" : undefined
        }
        data-workspace={focusWorkspace ? "focus" : "standard"}
        data-density={density.density}
        aria-busy={hierarchy.transitioning}
        data-trial={trial || "combined"}
        data-interaction={explicit ? "A" : "B"}
      >
        {pair &&
          agentPreview === undefined &&
          reviewHost.current &&
          createPortal(
            <DesignComparison
              session={session}
              pair={pair}
              setPair={setDesigns}
              editing={() =>
                !!(
                  workspaceEdits.read().editing ||
                  exploration ||
                  gestureActive ||
                  session.foundation.preview() ||
                  spatial.moving()
                )
              }
            />,
            reviewHost.current,
          )}
        <CanvasMcp
          review={{
            host: reviewHost,
            selected: externalReview,
            select: setExternalReview,
            setPreview: setAgentPreview,
            exploring: trialPage !== page,
            scope: hierarchy.scope,
            reveal: revealCanvasObject,
          }}
          statusHost={mcpStatusHost}
          setupOpen={externalAgentSetupOpen}
          closeSetup={closeExternalAgentSetup}
          session={session}
          edits={workspaceEdits}
          canvas={agentCanvas}
        />
        <RegionsTopModals
          session={session}
          page={page}
          acceptedDocument={acceptedDocument}
          canvas={canvas}
          revealAreaCanvas={revealAreaCanvas}
          zoom={zoom}
          editBuffers={editBuffers}
          hierarchy={hierarchy}
          actionMenu={actionMenu}
          setActionMenu={setActionMenu}
          choosingOverlap={choosingOverlap}
          menuSubject={menuSubject}
          overlapChoices={overlapChoices}
          primaryMenuItems={primaryMenuItems}
          overlapActions={overlapActions}
          menuContext={menuContext}
          listActions={listActions}
          paletteOpen={paletteOpen}
          authoringModel={authoringModel}
          setAuthoringModel={setAuthoringModel}
          revealCommandObject={revealCommandObject}
          referenceEditor={referenceEditor}
          setReferenceEditor={setReferenceEditor}
          setSelected={setSelected}
          setCanvasSelection={setCanvasSelection}
          liveArchitecture={liveArchitecture}
          compareArchitecture={compareArchitecture}
          live={live}
          setLive={setLive}
          guardLiveDesign={guardLiveDesign}
          explorer={explorer}
          openExplorer={openExplorer}
          openLiveDesign={openLiveDesign}
          beforeModelAction={beforeModelAction}
        />
        {csvControls}
        <input
          ref={csvFile}
          type="file"
          accept=".csv,text/csv"
          aria-label="Import CSV file"
          style={{ display: "none" }}
          onChange={(e) => {
            const input = e.currentTarget;
            const file = input.files?.[0];
            // Finish reading the selected CSV before resetting the file input.
            // Reset afterward so choosing the same CSV again still fires change.
            if (file) void importCsv(file).finally(() => (input.value = ""));
          }}
        />
        <RegionsHeader
          theme={theme}
          chooseTheme={chooseTheme}
          workspaceFile={workspaceFile}
          csvFile={csvFile}
          topToolbar={topToolbar}
          assistantButton={assistantButton}
          canvas={canvas}
          lastCanvasPress={lastCanvasPress}
          actionPointer={actionPointer}
          revealAreaCanvas={revealAreaCanvas}
          fitAllRef={fitAllRef}
          externalAgentSetupTrigger={externalAgentSetupTrigger}
          session={session}
          page={page}
          title={title}
          editBuffers={editBuffers}
          artifactMode={artifactMode}
          artifacts={artifacts}
          browserSaveStatus={browserSaveStatus}
          localCsv={localCsv}
          csvBackupNote={csvBackupNote}
          workspace={workspace}
          saved={saved}
          storageError={storageError}
          fileLinkNotice={fileLinkNotice}
          fileLink={fileLink}
          density={density}
          focusWorkspace={focusWorkspace}
          toggleWorkspace={toggleWorkspace}
          editing={editing}
          exploration={exploration}
          gestureActive={gestureActive}
          setPresenting={setPresenting}
          selectedId={selectedId}
          setLensId={setLensId}
          liveSelection={liveSelection}
          live={live}
          toggleLive={toggleLive}
          exploreDesigns={exploreDesigns}
          chrome={chrome}
          organizeWorkspace={organizeWorkspace}
          dashboard={dashboard}
          presenting={presenting}
          navigation={navigation}
          overlay={overlay}
          setOverlay={setOverlay}
          spatial={spatial}
          hierarchy={hierarchy}
          systemActive={systemActive}
          closeSystem={closeSystem}
          openSystem={openSystem}
          contexts={contexts}
          switchScenario={switchScenario}
          pair={pair}
          setDesigns={setDesigns}
          compare={compare}
          setCompare={setCompare}
          setTerm={setTerm}
          comparison={comparison}
          comparisonContext={comparisonContext}
          setComparison={setComparison}
          systemHealth={systemHealth}
          jointSolverOpen={jointSolverOpen}
          setJointSolverOpen={setJointSolverOpen}
          causalTarget={causalTarget}
          setCausalTarget={setCausalTarget}
          inspectorOpen={inspectorOpen}
          setInspectorOpen={setInspectorOpen}
          openInspectorTab={openInspectorTab}
          setMcpStatusHost={setMcpStatusHost}
          reviewMode={reviewMode}
          setReviewMode={setReviewMode}
          paletteOpen={paletteOpen}
          shortcutPreferences={shortcutPreferences}
          savePicker={savePicker}
          saveWorkspaceFile={saveWorkspaceFile}
          openAssistant={openAssistant}
          setExternalAgentSetupOpen={setExternalAgentSetupOpen}
          newCanvas={newCanvas}
          pickWorkspace={pickWorkspace}
          openWorkspace={openWorkspace}
          downloadJsonCanvas={downloadJsonCanvas}
          downloadDesignBrief={downloadDesignBrief}
          resumeFileUpdates={resumeFileUpdates}
          linkCsv={linkCsv}
          setSelected={setSelected}
          setMessage={setMessage}
          setLiveTrial={setLiveTrial}
          viewName={viewName}
          setViewName={setViewName}
        />

        <RegionsWorkspaceDock
          topToolbar={topToolbar}
          canvas={canvas}
          reviewHost={reviewHost}
          actionPointer={actionPointer}
          lastCanvasPress={lastCanvasPress}
          canvasProbes={canvasProbes}
          searches={searches}
          activePanel={activePanel}
          liveAttention={liveAttention}
          assistantButton={assistantButton}
          externalAgentSetupTrigger={externalAgentSetupTrigger}
          session={session}
          page={page}
          working={working}
          trialPage={trialPage}
          accepted={accepted}
          p={p}
          acceptedDocument={acceptedDocument}
          artifacts={artifacts}
          zoom={zoom}
          artifactMode={artifactMode}
          areaCanvasVisible={areaCanvasVisible}
          chrome={chrome}
          detachedPanels={detachedPanels}
          shelf={shelf}
          designPanel={designPanel}
          focusWorkspace={focusWorkspace}
          dashboard={dashboard}
          activeTabId={tabs.active}
          comparedTab={comparedTab}
          tabViews={tabViews}
          spatial={spatial}
          hierarchy={hierarchy}
          navigation={navigation}
          overlaps={overlaps}
          shortcutPreferences={shortcutPreferences}
          workspaceEdits={workspaceEdits}
          agentCanvas={agentCanvas}
          canvasEditors={canvasEditors}
          historyButtons={historyButtons}
          trialPanel={trialPanel}
          trialState={trialState}
          setTrialDisplay={setTrialDisplay}
          renderModelCard={renderCard}
          gestureHint={gestureHint}
          systemActive={systemActive}
          presenting={presenting}
          canvasLens={canvasLens}
          setCanvasLens={setCanvasLens}
          showMinimap={showMinimap}
          setShowMinimap={setShowMinimap}
          hasSearchViews={hasSearchViews}
          quickDesignAvailable={quickDesignAvailable}
          hasBlueprintOrMission={hasBlueprintOrMission}
          setAddPalette={setAddPalette}
          dropQuickDesignSpace={dropQuickDesignSpace}
          setCausalTarget={setCausalTarget}
          setJointSolverOpen={setJointSolverOpen}
          downloadDesignBrief={downloadDesignBrief}
          live={live}
          setLive={setLive}
          liveSelection={liveSelection}
          toggleLive={toggleLive}
          placeSearch={placeSearch}
          connectLive={connectLive}
          compareArchitecture={compareArchitecture}
          openAssistant={openAssistant}
          guardLiveDesign={guardLiveDesign}
          setMessage={setMessage}
          showLiveInputs={showLiveInputs}
          openLiveDesign={openLiveDesign}
          trialFromProbe={trialFromProbe}
          setSelectionDetail={setSelectionDetail}
          exploreDesigns={exploreDesigns}
          leaderRegion={leaderRegion}
          commitSearch={commitSearch}
          seek={seek}
          setSeek={setSeek}
          selected={selected}
          selectedId={selectedId}
          viewSelection={viewSelection}
          areaSelection={areaSelection}
          canvasSelection={canvasSelection}
          linked={linked}
          canLink={canLink}
          setCanvasLink={setCanvasLink}
          liveTrial={liveTrial}
          setLiveTrial={setLiveTrial}
          commitWorksheetInputs={commitWorksheetInputs}
          inspectorFocusId={inspectorFocusId}
          actionMenu={actionMenu}
          actionTarget={actionTarget}
          openActionMenu={openActionMenu}
          variation={variation}
          startVariation={startVariation}
          setXray={setXray}
          xray={xray}
          xrayAvailable={xrayAvailable}
          xrayKey={xrayKey}
          setTraceRequest={setTraceRequest}
          setDrawingToolbar={setDrawingToolbar}
          openShortcuts={openShortcuts}
          fitAll={fitAll}
          fitSelectionIds={fitSelectionIds}
          fitSelection={fitSelection}
          choosePlot={choosePlot}
          setLensId={setLensId}
          exploreFromInspector={exploreFromInspector}
          begin={begin}
          openValueTrace={openValueTrace}
          pinResult={pinResult}
          navigateAfterEditing={navigateAfterEditing}
          toggleModelFold={toggleModelFold}
          togglePlotMath={togglePlotMath}
          pinnedResults={pinnedResults}
          setPinnedResults={setPinnedResults}
          previewInput={previewInput}
          assistantOpen={assistantOpen}
          setAssistantOpen={setAssistantOpen}
          keepAssistantMounted={keepAssistantMounted}
          setKeepAssistantMounted={setKeepAssistantMounted}
          assistantPresentation={assistantPresentation}
          setAssistantPresentation={setAssistantPresentation}
          externalReview={externalReview}
          setAgentPreview={setAgentPreview}
          showDesign={showDesign}
          revealCanvasObject={revealCanvasObject}
          assistantAnchor={assistantAnchor}
          externalAgentSetupOpen={externalAgentSetupOpen}
          setExternalAgentSetupOpen={setExternalAgentSetupOpen}
        >
          <WorkspaceAreas
            revealCanvas={revealAreaCanvas}
            enabled={
              artifactMode &&
              new URLSearchParams(location.search).has("editors")
            }
            {...canvasEditors}
            presentationContexts={[
              ...spatial.scene.tools.flatMap((t) =>
                t.context ? [t.context] : [],
              ),
              ...Object.values(spatial.scene.pins || {}),
            ]}
            onCanvasVisible={setAreaCanvasVisible}
          >
            <div
              ref={canvas}
              tabIndex={-1}
              className={`er-canvas ${relationshipNav.focus?.mode === "arrange" ? "is-relationship-focused" : ""} ${marquee ? "is-box-selecting" : ""} ${navigation.className}`}
              aria-label="Empty engineering page"
              onContextMenu={(e) => {
                if (
                  !(e.target as Element).closest(
                    "input,textarea,select,[contenteditable=true]",
                  )
                )
                  e.preventDefault();
              }}
              onScroll={(e) => {
                recenterCanvas(e.currentTarget);
              }}
              onPointerMoveCapture={(e) => {
                actionPointer.current = { x: e.clientX, y: e.clientY };
                if (navigation.move(e)) return;
                spatial.move(e);
                if (
                  spatial.moving() &&
                  directDrag.current === e.pointerId &&
                  !e.currentTarget.hasPointerCapture(e.pointerId)
                )
                  e.currentTarget.setPointerCapture(e.pointerId);
                if (spatial.moving()) suppressCanvasClick.current = true;
                if (spatial.movingSelection()) e.stopPropagation();
              }}
              onPointerUpCapture={(e) => {
                if (directDrag.current === e.pointerId)
                  directDrag.current = undefined;
                if (!navigation.up(e)) spatial.finishPointer(e);
              }}
              onPointerCancelCapture={(e) => {
                if (directDrag.current === e.pointerId)
                  directDrag.current = undefined;
                if (!navigation.up(e)) spatial.cancel(e);
              }}
              onLostPointerCapture={(e) => {
                const gesture = marqueeGesture.current;
                if (gesture?.pointerId === e.pointerId) {
                  marqueeFrame.cancel();
                  marqueeGesture.current = undefined;
                  setCanvasSelection(gesture.previous);
                  setMarquee(false);
                  suppressCanvasClick.current = true;
                }
                navigation.end();
                spatial.lostCapture(e);
              }}
              onAuxClickCapture={navigation.click}
              onPointerDownCapture={(e) => {
                // Cancelling a scrub releases capture. A later pointer-up on the
                // paper can retarget its click to the canvas, not to the control.
                tracePress.current = (e.target as Element).closest(
                  ".er-trace-tray, [data-trace-row] math",
                );
                // Portalled toolbars are React descendants, not canvas gestures.
                if (
                  !e.currentTarget.contains(e.target as Node) ||
                  (e.target as Element).closest(".er-trace-tray, .xr-card")
                )
                  return;
                // Connection input is idle or owned by exactly one pointer, across both kinds.
                if (dataGesture.current || linkGesture.current) {
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                actionPointer.current = { x: e.clientX, y: e.clientY };
                const object = canvasObjectId(e.target as Element);
                const press = {
                  id: object,
                  point: { x: e.clientX, y: e.clientY },
                };
                if (
                  (e.button === 2 || (e.button === 0 && e.ctrlKey)) &&
                  !(e.target as Element).closest(
                    "input,textarea,select,[contenteditable=true],.cs-search",
                  )
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  lastCanvasPress.current = press;
                  if (overlaps.picked && object !== overlaps.picked)
                    overlaps.clear();
                  setSelectionDetail(
                    actionDetail(
                      e.target as Element,
                      actionTarget(e.target as Element),
                    ),
                  );
                  openActionMenu(
                    e.clientX,
                    e.clientY,
                    actionTarget(e.target as Element),
                    "context",
                  );
                  return;
                }
                if (
                  e.pointerType === "touch" &&
                  e.currentTarget.querySelector("[data-drawing-active]")
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                if (
                  !(
                    e.pointerType === "touch" &&
                    (e.target as Element).closest(
                      "[data-trace-use],[data-trace-origin]",
                    )
                  ) &&
                  navigation.down(e)
                )
                  return;
                lastCanvasPress.current = press;
                if (overlaps.picked && object !== overlaps.picked)
                  overlaps.clear();
                if (
                  (e.target as Element).closest(
                    "[data-drawing-surface],[data-drawing-editor],.er-equation-resize,.er-equation-display",
                  )
                )
                  return;
                if (
                  relationshipNav.focus?.mode === "arrange" &&
                  (e.target as Element).closest('button[aria-label^="Move "]')
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                const dataHandle = (e.target as Element).closest<HTMLElement>(
                  "[data-dataset-link]",
                );
                if (dataHandle && e.button === 0) {
                  e.preventDefault();
                  if (editing) {
                    skipBlur.current = true;
                    if (!commit()) return;
                  }
                  dataGesture.current = {
                    pointer: e.pointerId,
                    dataset: dataHandle.dataset.datasetLink!,
                    columns: dataHandle.dataset.columns!.split(",").map(Number),
                    start: canvasPoint(e.clientX, e.clientY),
                    client: { x: e.clientX, y: e.clientY },
                    moved: false,
                  };
                  return;
                }
                const hitRegion = (e.target as Element).closest<HTMLElement>(
                  "[data-region-id]",
                )?.dataset.regionId;
                if (
                  dataSelection &&
                  hitRegion &&
                  !dataRelatedIds.has(hitRegion)
                )
                  setDataSelection(undefined);
                if (spatial.captureStart(e, canvasSelection)) return;
                const directObject = canvasObjectId(e.target as Element);
                if (
                  e.button === 0 &&
                  !e.shiftKey &&
                  directObject &&
                  canvasSelection.includes(directObject) &&
                  !(e.target as Element).closest(
                    "button,a,summary,input,textarea,select,[role=button]:not(.er-note),[role=slider],[contenteditable],[data-link-source],[data-canvas-controls],.er-actions,.er-editable-math,.er-term,.er-note-reference,.er-result,.er-plot > svg,[data-plot-detail]",
                  )
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  directDrag.current = e.pointerId;
                  spatial.start(directObject, e, false, canvasSelection, true);
                  return;
                }
                if (
                  (e.target as Element).closest('button[aria-label^="Move "]')
                ) {
                  setSelected(undefined);
                  setTerm(undefined);
                  setLinkMenu(undefined);
                }
                if (e.button !== 0) return;
                if (!marqueeGesture.current)
                  suppressCanvasClick.current = false;
                const target = e.target as Element;
                const source = target
                  .closest("[data-link-source]")
                  ?.getAttribute("data-link-source");
                if (
                  source &&
                  !e.shiftKey &&
                  !target.closest(".er-editable-math")
                ) {
                  e.preventDefault();
                  if (editing) {
                    skipBlur.current = true;
                    if (!commit()) return;
                  }
                  linkGesture.current = {
                    pointer: e.pointerId,
                    source,
                    start: canvasPoint(e.clientX, e.clientY),
                    client: { x: e.clientX, y: e.clientY },
                    moved: false,
                  };
                  return;
                }
                if (
                  target.closest(
                    "[data-source-row],[data-measurement-row],[data-calculated-row]",
                  )
                )
                  return;
                if (!target.closest(".er-link-popover")) setLinkMenu(undefined);
                if (
                  target.closest("input,textarea,[contenteditable],.er-actions")
                )
                  return;
                if (
                  target.closest(
                    "[data-region-id],[data-plot-id],[data-view-id],[data-tool-id],[data-data-relation-id],[data-model-id]",
                  )
                ) {
                  if (
                    e.shiftKey &&
                    !target.closest("[data-trace-use],[data-trace-origin]")
                  ) {
                    e.preventDefault();
                    if (editing) {
                      skipBlur.current = true;
                      commit();
                    }
                  } else setCanvasSelection([]);
                }
              }}
              onClickCapture={(e) => {
                const traceStart = tracePress.current;
                tracePress.current = null;
                if (
                  e.detail &&
                  traceStart &&
                  !traceStart.contains(e.target as Node)
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                if (navigation.click(e)) return;
                if (suppressCanvasClick.current) {
                  suppressCanvasClick.current = false;
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                if (
                  !e.shiftKey ||
                  (e.target as Element).closest(
                    "input,textarea,[contenteditable],[data-source-row],[data-measurement-row],[data-calculated-row],[data-trace-use],[data-trace-origin]",
                  )
                )
                  return;
                const object = (e.target as Element).closest<HTMLElement>(
                  "[data-region-id],[data-plot-id],[data-view-id],[data-tool-id],[data-data-relation-id],[data-model-id]",
                );
                if (!object) return;
                e.preventDefault();
                e.stopPropagation();
                const id =
                  object.dataset.regionId ||
                  object.dataset.viewId ||
                  object.dataset.toolId ||
                  object.dataset.modelId ||
                  object.dataset.dataRelationId ||
                  object.dataset.plotId!;
                setCanvasSelection((current) =>
                  current.includes(id)
                    ? current.filter((item) => item !== id)
                    : [...current, id],
                );
                setSelected(undefined);
                setArtifactFocus(undefined);
                setTerm(undefined);
              }}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes("Files")) {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                }
              }}
              onDrop={(e) => {
                if (!e.dataTransfer.files.length) return;
                e.preventDefault();
                if (e.dataTransfer.files.length !== 1) {
                  setMessage("Drop one workspace or CSV at a time.");
                  return;
                }
                const file = e.dataTransfer.files[0];
                if (/\.(manifold|json)$/i.test(file.name)) {
                  const item = e.dataTransfer.items[0] as
                    | (DataTransferItem & {
                        getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
                      })
                    | undefined;
                  if (
                    artifactMode &&
                    /\.manifold$/i.test(file.name) &&
                    item?.getAsFileSystemHandle
                  ) {
                    void item
                      .getAsFileSystemHandle()
                      .catch(() => null)
                      .then((handle) =>
                        openWorkspace(
                          file,
                          handle?.kind === "file"
                            ? (handle as WorkspaceFileHandle)
                            : undefined,
                        ),
                      );
                  } else void openWorkspace(file);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                void importCsv(file, {
                  x:
                    (e.clientX -
                      rect.left +
                      viewportScroll(e.currentTarget).x) /
                    zoom,
                  y:
                    (e.clientY - rect.top + viewportScroll(e.currentTarget).y) /
                    zoom,
                });
              }}
              onPointerDown={(e) => {
                if (
                  e.button !== 0 ||
                  (e.target as Element).closest(
                    "button,input,textarea,.er-region,.er-plot,.er-popover,.er-investigation,.er-expansion-position,.er-spatial-compare,.er-selection-tools,.er-link-popover,.cs-tool,.cs-group,.cs-viewpoints,.er-data-result",
                  )
                )
                  return;
                if (marqueeGesture.current) return;
                const committedEditing = !!editing;
                if (editing) {
                  skipBlur.current = true;
                  if (!commit()) {
                    skipBlur.current = false;
                    return;
                  }
                  setSelected(undefined);
                  setAreaSelection(undefined);
                }
                e.preventDefault();
                e.currentTarget.focus({ preventScroll: true });
                suppressCanvasClick.current = committedEditing;
                marqueeGesture.current = {
                  start: canvasPoint(e.clientX, e.clientY),
                  client: { x: e.clientX, y: e.clientY },
                  pointerId: e.pointerId,
                  moved: false,
                  previous: canvasSelection,
                  additive: e.shiftKey,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (marqueeGesture.current?.pointerId !== e.pointerId) return;
                e.preventDefault();
                marqueeFrame.schedule({
                  clientX: e.clientX,
                  clientY: e.clientY,
                  pointerId: e.pointerId,
                });
              }}
              onPointerUp={(e) => {
                if (marqueeGesture.current?.pointerId !== e.pointerId) return;
                marqueeFrame.cancel();
                updateMarquee(e.clientX, e.clientY, e.pointerId);
                marqueeGesture.current = undefined;
                setMarquee(false);
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  e.currentTarget.releasePointerCapture(e.pointerId);
              }}
              onPointerCancel={(e) => {
                const gesture = marqueeGesture.current;
                if (gesture?.pointerId !== e.pointerId) return;
                marqueeFrame.cancel();
                setCanvasSelection(gesture.previous);
                marqueeGesture.current = undefined;
                suppressCanvasClick.current = true;
                setMarquee(false);
              }}
              onClick={(e) => {
                if (suppressCanvasClick.current) {
                  suppressCanvasClick.current = false;
                  return;
                }
                if (
                  (e.target as Element).closest(
                    "button,input,textarea,.er-region,.er-plot,.er-popover,.er-investigation,.er-expansion-position,.er-spatial-compare,.er-selection-tools,.er-link-popover,.cs-tool,.cs-group,.cs-viewpoints,.er-data-result",
                  )
                )
                  return;
                if (relationshipNav.focus?.mode === "arrange") {
                  relationshipNav.restore();
                  return;
                }
                if (systemActive) return;
                const rect = e.currentTarget.getBoundingClientRect();
                fresh({
                  x:
                    (e.clientX -
                      rect.left +
                      viewportScroll(e.currentTarget).x) /
                    zoom,
                  y:
                    (e.clientY - rect.top + viewportScroll(e.currentTarget).y) /
                    zoom,
                });
              }}
            >
              <RegionsCanvasTopOverlays
                page={page}
                p={p}
                canvas={canvas}
                hierarchy={hierarchy}
                navigateAfterEditing={navigateAfterEditing}
                systemOpen={systemOpen}
                systemInput={systemInput}
                openSystem={openSystem}
                modelTrace={modelTrace}
                setModelTrace={setModelTrace}
                datasetStates={datasetStates}
                activeData={activeData}
                activeRelation={activeRelation}
                relationshipNav={relationshipNav}
                setDataSelection={setDataSelection}
                setAreaSelection={setAreaSelection}
                setSelected={setSelected}
              />
              <div
                className="er-scroll-surface"
                style={{ width: SCROLL_SURFACE, height: SCROLL_SURFACE }}
              >
                <RegionsWorldContent
                  worldOverlays={
                    <RegionsWorldOverlays
                      width={width}
                      height={height}
                      zoom={zoom}
                      page={page}
                      p={p}
                      accepted={accepted}
                      session={session}
                      canvas={canvas}
                      guideLayer={spatial.guideLayer}
                      marqueeElement={marqueeElement}
                      places={places}
                      contexts={contexts}
                      artifacts={artifacts}
                      linkDrag={linkDrag}
                      linkFrame={linkFrame}
                      linkReview={linkReview}
                      linkMenu={linkMenu}
                      setLinkMenu={setLinkMenu}
                      menuChoices={menuChoices}
                      menuSource={menuSource}
                      connectChoices={connectChoices}
                      connectionPreview={connectionPreview}
                      connectionNodes={connectionNodes}
                      createLivePlot={createLivePlot}
                      acceptConnection={acceptConnection}
                      openValueTrace={openValueTrace}
                      navigateLink={navigateLink}
                      setArtifactFocus={setArtifactFocus}
                      fresh={fresh}
                      setDraft={setDraft}
                      setDraftLinks={setDraftLinks}
                      setSelectionSpan={setSelectionSpan}
                      inspectConnections={inspectConnections}
                      selectedFrames={selectedFrames}
                      marquee={marquee}
                      overlay={overlay}
                      trialsExpand={trials.expand}
                      dependencyEdges={dependencyEdges}
                      selectedId={selectedId}
                      related={related}
                      setSelected={setSelected}
                      setTerm={setTerm}
                      dataDrag={dataDrag}
                      dataReview={dataReview}
                      setDataReview={setDataReview}
                      readCanvasFrames={readCanvasFrames}
                      setAreaSelection={setAreaSelection}
                      setDataSelection={setDataSelection}
                      setMessage={setMessage}
                    />
                  }
                  renderCard={renderCard}
                  session={session}
                  page={page}
                  working={working}
                  acceptedDocument={acceptedDocument}
                  p={p}
                  accepted={accepted}
                  original={original}
                  livePage={livePage}
                  trialPage={trialPage}
                  slicePage={slicePage}
                  places={places}
                  width={width}
                  height={height}
                  zoom={zoom}
                  viewportWidth={viewportWidth}
                  canvasRenders={renders.current}
                  canvasLens={canvasLens}
                  altHeld={altHeld}
                  setAltHeld={setAltHeld}
                  systemActive={systemActive}
                  dashboard={dashboard}
                  artifactMode={artifactMode}
                  quiet={quiet}
                  explicit={explicit}
                  focusWorkspace={focusWorkspace}
                  designPanel={designPanel}
                  compare={compare}
                  setCompare={setCompare}
                  comparison={comparison}
                  comparisonContext={comparisonContext}
                  overlay={overlay}
                  setOverlay={setOverlay}
                  canvas={canvas}
                  editor={editor}
                  skipBlur={skipBlur}
                  canvasProbes={canvasProbes}
                  searchFocus={searchFocus}
                  editBuffers={editBuffers}
                  workspaceEdits={workspaceEdits}
                  drawingToolbar={drawingToolbar}
                  navigation={navigation}
                  views={views}
                  drawing={drawing}
                  drawingEntries={drawingEntries}
                  independentViews={independentViews}
                  analysisFrames={analysisFrames}
                  optimizationFrames={optimizationFrames}
                  optimizationResponses={optimizationResponses}
                  modelFrames={modelFrames}
                  drawingActions={drawingActions}
                  selectedDrawings={selectedDrawings}
                  spatial={spatial}
                  hierarchy={hierarchy}
                  chrome={chrome}
                  datasetStates={datasetStates}
                  relationshipNav={relationshipNav}
                  canvasEditors={canvasEditors}
                  hiddenObjects={hiddenObjects}
                  artifacts={artifacts}
                  setArtifacts={setArtifacts}
                  artifactFocus={artifactFocus}
                  setArtifactFocus={setArtifactFocus}
                  setArtifactHeights={setArtifactHeights}
                  linkedArtifact={linkedArtifact}
                  linkedName={linkedName}
                  linkedRequirement={linkedRequirement}
                  selected={selected}
                  setSelected={setSelected}
                  selectedId={selectedId}
                  canvasSelection={canvasSelection}
                  setCanvasSelection={setCanvasSelection}
                  areaSelection={areaSelection}
                  setAreaSelection={setAreaSelection}
                  setSelectionDetail={setSelectionDetail}
                  editing={editing}
                  writing={writing}
                  editingGroup={editingGroup}
                  commit={commit}
                  groupTab={groupTab}
                  begin={begin}
                  setReferenceEditor={setReferenceEditor}
                  palette={palette}
                  paletteOpen={paletteOpen}
                  term={term}
                  setTerm={setTerm}
                  setMessage={setMessage}
                  beforeModelAction={beforeModelAction}
                  setCalculationEdit={setCalculationEdit}
                  closeValueTrace={closeValueTrace}
                  prepareModel={prepareModel}
                  objectLabel={objectLabel}
                  startBranchPeel={startBranchPeel}
                  startSocketGesture={startSocketGesture}
                  systemFailure={systemFailure}
                  setSystemFailure={setSystemFailure}
                  investigateFailure={investigateFailure}
                  systemResponse={systemResponse}
                  setSystemResponse={setSystemResponse}
                  systemPath={systemPath}
                  setSystemPath={setSystemPath}
                  systemReference={systemReference}
                  setSystemReference={setSystemReference}
                  writeSystemInput={writeSystemInput}
                  systemPositions={systemPositions}
                  setSystemPositions={setSystemPositions}
                  systemOutput={systemOutput}
                  systemInput={systemInput}
                  setSystemInput={setSystemInput}
                  systemAnchor={systemAnchor}
                  setSystemAnchor={setSystemAnchor}
                  systemOpen={systemOpen}
                  systemInvestigating={systemInvestigating}
                  setSystemInvestigating={setSystemInvestigating}
                  setModelConnection={setModelConnection}
                  setModelConnectionTarget={setModelConnectionTarget}
                  enterSystemModel={enterSystemModel}
                  followSystemQuantity={followSystemQuantity}
                  openSystem={openSystem}
                  closeSystem={closeSystem}
                  internalInvestigation={internalInvestigation}
                  internalAt={internalAt}
                  linked={linked}
                  setCanvasLink={setCanvasLink}
                  live={live}
                  liveControls={liveControls}
                  pinnedRedlinePair={pinnedRedlinePair}
                  branchPeel={branchPeel}
                  sizingClosure={sizingClosure}
                  setSizingClosure={setSizingClosure}
                  socketWire={socketWire}
                  activeData={activeData}
                  setDataSelection={setDataSelection}
                  relatedData={relatedData}
                  dataRelatedIds={dataRelatedIds}
                  dataSymbols={dataSymbols}
                  dataDrag={dataDrag}
                  collapsedData={collapsedData}
                  toggleDataset={toggleDataset}
                  chooseData={chooseData}
                  openDataReview={openDataReview}
                  agentPreview={agentPreview}
                  inspectorFocusId={inspectorFocusId}
                  pinnedResults={pinnedResults}
                  revealCanvasObject={revealCanvasObject}
                  expansionId={expansionId}
                  focusedInput={focusedInput}
                  related={related}
                  previewInput={previewInput}
                  variation={variation}
                  measurementTrial={measurementTrial}
                  exploration={exploration}
                  gestureActive={gestureActive}
                  lastEdit={lastEdit}
                  linkMenu={linkMenu}
                  connectionNodes={connectionNodes}
                  valueTrace={valueTrace}
                  setTraceRequest={setTraceRequest}
                  traceSource={traceSource}
                  scrubFor={scrubFor}
                  inspectConnections={inspectConnections}
                  setModelTrace={setModelTrace}
                  chooseTerm={chooseTerm}
                  trialsExpand={trials.expand}
                  trialsScrub={trials.scrub}
                  inspectResultId={inspectResultId}
                  navigateLink={navigateLink}
                  openValueTrace={openValueTrace}
                  revealWorksheetObject={revealWorksheetObject}
                  commandContextFor={commandContextFor}
                  dispatchCommand={dispatchCommand}
                  executeCommand={executeCommand}
                  openActionMenu={openActionMenu}
                  investigate={investigate}
                  acceptGoal={acceptGoal}
                  trialFromProbe={trialFromProbe}
                  trialState={trialState}
                  setTrialDisplay={setTrialDisplay}
                  shareLive={shareLive}
                  askAboutObject={askAboutObject}
                  requireIndexedEdit={requireIndexedEdit}
                  showAnalysis={showAnalysis}
                  indexedPlacement={indexedPlacement}
                  changeIndexedLinks={changeIndexedLinks}
                  linkCsv={linkCsv}
                  extractCsv={extractCsv}
                  openLiveDesign={openLiveDesign}
                  outcomeTrial={outcomeTrial}
                  startVariation={startVariation}
                  finishAsTrial={finishAsTrial}
                  finishValue={finishValue}
                  revertExploration={revertExploration}
                  exploreValue={exploreValue}
                  acceptExploration={acceptExploration}
                  clearRecovery={clearRecovery}
                  setInput={setInput}
                  createArtifact={createArtifact}
                  math={math}
                  togglePlotMath={togglePlotMath}
                  branch={branch}
                  focusCreatedObject={focusCreatedObject}
                  undo={undo}
                  attachmentAt={attachmentAt}
                  attachmentId={attachmentId}
                  showComparison={showComparison}
                />
              </div>
              <RegionsCanvasPostWorld
                session={session}
                page={page}
                accepted={accepted}
                p={p}
                acceptedDocument={acceptedDocument}
                canvas={canvas}
                activeTabId={tabs.active}
                hierarchyScope={hierarchy.scope}
                workspaceEdits={workspaceEdits}
                beforeModelAction={beforeModelAction}
                sharingLive={sharingLive}
                shareLive={shareLive}
                investigation={investigation}
                openStudy={openStudy}
                askAboutObject={askAboutObject}
                placeLiveView={placeLiveView}
                focusCreatedObject={focusCreatedObject}
                xray={xray}
                xrayAvailable={xrayAvailable}
                setXray={setXray}
                valueTrace={valueTrace}
                setTraceRequest={setTraceRequest}
                traceSource={traceSource}
                openValueTrace={openValueTrace}
                pinResult={pinResult}
                exploration={exploration}
                trialsScrub={trials.scrub}
                setSelectionDetail={setSelectionDetail}
                setTrialDisplay={setTrialDisplay}
                startVariation={startVariation}
                revertExploration={revertExploration}
                closeValueTrace={closeValueTrace}
                scrubFor={scrubFor}
              />
            </div>
            {selectionBounds && showSelectionTools && (
              <RegionsSelectionToolbar
                bounds={selectionBounds}
                spatial={spatial}
                hiddenObjects={hiddenObjects}
                canvas={canvas}
                zoom={zoom}
                page={page}
                accepted={accepted}
                session={session}
                hierarchy={hierarchy}
                canvasSelection={canvasSelection}
                setCanvasSelection={setCanvasSelection}
                setSelected={setSelected}
                setAreaSelection={setAreaSelection}
                setSeek={setSeek}
                setSizingClosure={setSizingClosure}
                setCausalTarget={setCausalTarget}
                setMessage={setMessage}
                quickContext={quickContext}
                quickCommands={quickCommands}
                quickPlot={quickPlot}
                single={single}
                singleSearch={singleSearch}
                searchesSelected={searchesSelected}
                selectedFrames={selectedFrames}
                canLink={canLink}
                linked={linked}
                closureCandidate={closureCandidate}
                selectionEdits={selectionEdits}
                selectionDelete={selectionDelete}
                selectionDuplicate={selectionDuplicate}
                foldSelection={foldSelection}
                revealCanvasObject={revealCanvasObject}
                linkSelected={linkSelected}
                executeCommand={executeCommand}
                placeSearch={placeSearch}
                openLiveDesign={openLiveDesign}
                createLiveView={createLiveView}
                groupSelection={groupSelection}
                fitSelection={fitSelection}
                organizeSelection={organizeSelection}
                pickConnection={pickConnection}
                prepareModel={prepareModel}
              />
            )}
            {!dashboard && !systemActive && !presenting && (
              <TacticalHud
                docked
                page={page}
                canvas={canvas}
                zoom={zoom}
                lens={canvasLens}
                setLens={setCanvasLens}
                minimap={showMinimap}
                toggleMinimap={() => setShowMinimap((prev) => !prev)}
                selectedId={canvasSelection[0] ?? selected}
                probes={canvasProbes.current}
                visible={hierarchy.visible}
              />
            )}
          </WorkspaceAreas>
        </RegionsWorkspaceDock>
        <RegionsOverlays
          session={session}
          page={page}
          working={working}
          p={p}
          accepted={accepted}
          title={title}
          spatial={spatial}
          hierarchy={hierarchy}
          tabViews={tabViews}
          workspace={workspace}
          saved={saved}
          fileLink={fileLink}
          shortcutPreferences={shortcutPreferences}
          canvas={canvas}
          csvFile={csvFile}
          editor={editor}
          fitAllRef={fitAllRef}
          revealAreaCanvas={revealAreaCanvas}
          lensView={lensView}
          designPanel={designPanel}
          trialPanel={trialPanel}
          variation={variation}
          explicit={explicit}
          exploration={exploration}
          pointControls={pointControls}
          explorationAnchor={explorationAnchor}
          gestureActive={gestureActive}
          acceptExploration={acceptExploration}
          revertExploration={revertExploration}
          lastEdit={lastEdit}
          undo={undo}
          term={term}
          setTerm={setTerm}
          selectedId={selectedId}
          selected={selected}
          setSelected={setSelected}
          viewSelection={viewSelection}
          canvasSelection={canvasSelection}
          setCanvasSelection={setCanvasSelection}
          setSelectionDetail={setSelectionDetail}
          setAreaSelection={setAreaSelection}
          trialsExpand={trials.expand}
          refs={refs}
          begin={begin}
          commandContextFor={commandContextFor}
          dispatchCommand={dispatchCommand}
          executeCommand={executeCommand}
          branch={branch}
          setOverlay={setOverlay}
          palette={palette}
          setPalette={setPalette}
          query={query}
          setQuery={setQuery}
          closePalette={closePalette}
          globalCommands={globalCommands}
          selectedCommands={selectedCommands}
          editing={editing}
          fresh={fresh}
          setConcept={setConcept}
          concept={concept}
          requestedConnection={requestedConnection}
          requestedPlot={requestedPlot}
          selectedContext={selectedContext}
          paletteCommands={paletteCommands}
          recentCommands={recentCommands}
          dashboard={dashboard}
          navigateAfterEditing={navigateAfterEditing}
          reviewMode={reviewMode}
          setReviewMode={setReviewMode}
          switchScenario={switchScenario}
          plotReview={plotReview}
          setPlotReview={setPlotReview}
          modelPlacement={modelPlacement}
          revealCommandObject={revealCommandObject}
          modelReview={modelReview}
          setModelReview={setModelReview}
          datasetStates={datasetStates}
          hierarchyRepresentations={hierarchyRepresentations}
          modelConnection={modelConnection}
          setModelConnection={setModelConnection}
          modelConnectionTarget={modelConnectionTarget}
          setModelConnectionTarget={setModelConnectionTarget}
          wireDrag={wireDrag}
          causalTarget={causalTarget}
          setCausalTarget={setCausalTarget}
          jointSolverOpen={jointSolverOpen}
          setJointSolverOpen={setJointSolverOpen}
          inspectorOpen={inspectorOpen}
          setInspectorOpen={setInspectorOpen}
          inspectorTab={inspectorTab}
          setInspectorTab={setInspectorTab}
          openInspectorTab={openInspectorTab}
          onApplyDsl={applyDslSource}
          onInsertEquation={insertEquationFromInspector}
          onSyncTemplate={syncTemplateFromInspector}
          onCreateExternalNode={createExternalNodeFromInspector}
          setInspectorFocusId={setInspectorFocusId}
          liveTrial={liveTrial}
          setLiveTrial={setLiveTrial}
          commitWorksheetInputs={commitWorksheetInputs}
          commitLiveTrial={commitLiveTrial}
          canvasPoint={canvasPoint}
          linked={linked}
          live={live}
          presenting={presenting}
          setPresenting={setPresenting}
          systemActive={systemActive}
          agentPreview={agentPreview}
          explorer={explorer}
          assistantOpen={assistantOpen}
          addPalette={addPalette}
          setAddPalette={setAddPalette}
          dropQuickDesignSpace={dropQuickDesignSpace}
          downloadDesignBrief={downloadDesignBrief}
          message={message}
          setMessage={setMessage}
          visibleFileNotice={visibleFileNotice}
          feedback={feedback}
          setFeedback={setFeedback}
          deletion={deletion}
          showDeletionBlocker={showDeletionBlocker}
          sameDeletionSelection={sameDeletionSelection}
          addDeletionBlocker={addDeletionBlocker}
          resumeFileUpdates={resumeFileUpdates}
          setFileNoticeDismissed={setFileNoticeDismissed}
          storageError={storageError}
          saveWorkspaceFile={saveWorkspaceFile}
          saveLocal={saveLocal}
          pngTarget={pngTarget}
          setPngTarget={setPngTarget}
          exportPng={exportPng}
          inspectorId={inspectorId}
          inspectResultId={inspectResultId}
          openValueTrace={openValueTrace}
          pinResult={pinResult}
          choosePlot={choosePlot}
          lensId={lensId}
          setLensId={setLensId}
          exploreFromInspector={exploreFromInspector}
          calculationEdit={calculationEdit}
          setCalculationEdit={setCalculationEdit}
          closeValueTrace={closeValueTrace}
          layoutReview={layoutReview}
          setLayoutReview={setLayoutReview}
          cleanupOpen={cleanupOpen}
          setCleanupOpen={setCleanupOpen}
          history={history}
          setHistory={setHistory}
          shortcutsOpen={shortcutsOpen}
          setShortcutsOpen={setShortcutsOpen}
        />
      </main>
    </ArtifactComputationProvider>,
  );
  return (
    <ProposedCaption.Provider
      value={agentPreview ? "Proposed" : livePage ? "Trial" : "Alternative"}
    >
      <ProposedPage.Provider
        value={
          trialPage === page
            ? agentPreview === undefined
              ? (livePage ?? designPreview)
              : (agentPreview ?? undefined)
            : undefined
        }
      >
        <PullAttention.Provider value={pullAttention}>
          {content}
        </PullAttention.Provider>
      </ProposedPage.Provider>
    </ProposedCaption.Provider>
  );
}
