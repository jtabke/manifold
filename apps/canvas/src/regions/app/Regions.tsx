import type { CanvasLink } from "../renderers/LinkedProbe";
import { SearchActions } from "../renderers/CanvasSearch";
import { useCanvasRelations } from "./useCanvasRelations";
import { SeekOnCanvas, type SearchMetric } from "../renderers/SeekOnCanvas";
import { ProposedSearch } from "../renderers/ProposedSearch";
import "../styles/studyAttention.css";
import {
  editCanvasSearch,
  pickQuickDesignSource,
  placeCanvasView,
  quickDesignSpace,
  type SearchEdit,
} from "../canvasSearchEdits";
import { CandidateLinks } from "../renderers/CandidateLink";
import { useCandidateShelf } from "./useCandidateShelf";
import { CandidateShelf } from "../renderers/CandidateShelf";
import { FocusLauncher, type TrialDisplay } from "../renderers/FocusTrial";
import "../styles/focusWorkspace.css";
import "../styles/documentBar.css";
import { saveDiscovery, removeDiscovery } from "../savedDiscovery";
import { lastStudy } from "../renderers/liveBranchMemory";
import type { LiveRequest } from "../liveDesign";
import type { EngineeringProblem } from "../engineeringProblems";
import { constraintSearchSource, liveDesignSource } from "../liveDesignSource";
import { SearchLineageOverlay } from "../renderers/SearchLineageOverlay";
import {
  CanvasSpatialHud,
  type BranchPeel,
} from "../renderers/CanvasSpatialHud";
import {
  LensToolbar,
  TacticalHud,
  type CanvasLens,
} from "../renderers/TacticalHud";
import type { LiveAttention, LiveControls } from "../renderers/LiveDesign";
import {
  saveEngineeringProblem,
  removeEngineeringProblem,
} from "../engineeringProblems";
import { systemGraph } from "../systemGraph";
import {
  keepDesignPoint,
  keepProblemDesign,
  keepProblemPoint,
  setDesignSpace,
} from "../designSpaceEdits";
import { evaluateDesignSpace } from "../designSpace";
import { queryIndexedCsv } from "../indexedCsvStore";
import { ShareLiveView } from "../renderers/ShareLiveView";
import { applyGoal } from "../goalSeek";
import { trialTargetInputs } from "../trialTarget";
import { AddOutcome } from "../renderers/AddOutcome";
import { PullAttention, type OutcomeTrial } from "../renderers/OutcomeGrip";
import type { TrialTargetRequest } from "../assistantExploration";
import type { AcceptGoal } from "../renderers/GoalSeek";
import { viewFromSelection, type LiveView } from "../liveView";
import { Investigation } from "../renderers/Investigation";
import { studyAssignments } from "../investigations";
import { zoomBand } from "../semanticZoom";
import "../styles/semanticZoom.css";
import {
  ShortcutBindingsContext,
  useShortcutPreferences,
} from "./useShortcutPreferences";
import {
  shortcutLabel,
  type ShortcutAction,
} from "../interaction/shortcutBindings";
import { createPortal } from "react-dom";
import { ProposedPage, ProposedCaption } from "../renderers/ProposedPage";
import {
  DesignComparison,
  type DesignPair,
} from "../renderers/DesignComparison";
import { scenarioPage } from "../designScenarios";
import { CanvasAssistant } from "../renderers/CanvasAssistant";
import { captureAssistantCanvas } from "../renderers/assistantCapture";
import { PngBackgroundDialog } from "../renderers/PngBackgroundDialog";
import {
  exportSelectionPng,
  type PngBackground,
} from "../renderers/selectionPng";
import { useCsvImport } from "./useCsvImport";
import { CanvasMcp } from "./CanvasMcp";
import { isCanvasControlEvent, isDialogEvent } from "../interaction/modalInput";
import {
  useCanvasOverlaps,
  canvasObjectId,
  canvasObjectSelector,
  canvasSelectorFor,
} from "./useCanvasOverlaps";
import { PlotModelReview, type PlotReview } from "../renderers/PlotModelReview";
import { plotMath } from "../plotMath";
import { measureCanvasObjects } from "./canvasMeasurements";
import { DrawingCanvas, useDrawingActions } from "../renderers/DrawingCanvas";
import { CanvasCommandMenu } from "../renderers/CanvasCommandMenu";
import { CanvasDocumentTitle } from "../renderers/CanvasDocumentTitle";
import {
  documentTitle,
  documentFilename,
  titleFromFilename,
  UNTITLED_DOCUMENT,
} from "../documentTitle";
import { CanvasSelectionToolbar } from "../renderers/CanvasSelectionToolbar";
import { CanvasConnectionPopover } from "../renderers/CanvasConnectionPopover";
import { canvasViewSelection } from "./canvasViewSelection";
import {
  duplicateSelection,
  deleteSelection,
  selectionEditReason,
  selectionDeleteReason,
  selectionDeletionBlockers,
} from "../selectionOperations";
import { DeletionBlocked, type DeletionBlocker } from "../deletionReferences";
import {
  CANVAS_ZOOM_SPEEDS,
  isCanvasZoomSpeed,
} from "../interaction/canvasZoomSpeed";
import { dispatchCanvasCommand } from "./dispatchCanvasCommand";
import { WorksheetLayer } from "../renderers/WorksheetLayer";
import type { ModelSource } from "../authoredModels";
import { useCanvasExploration } from "./useCanvasExploration";
import { CommandPalette } from "../renderers/CommandPalette";
import { CanvasXrayView, xrayTarget } from "../renderers/CanvasXray";
import { CanvasNavigationControls } from "../renderers/CanvasNavigationControls";
import { concepts } from "../renderers/paletteConcepts";
import {
  presentCommand,
  compactContextActions,
} from "../renderers/commandPresentation";
import { MathLine } from "../renderers/MathLine";
import {
  RegionEditor,
  type RegionEditorDraft,
} from "../renderers/RegionEditor";
import { affectedRows } from "../worksheetProjection";
import { CurveRegion } from "../renderers/CurveRegion";
import {
  canvasScroll as viewportScroll,
  canvasScroll,
  canvasZoom,
  scrollCanvasTo,
  recenterCanvas,
  SCROLL_SURFACE,
  revealCanvasElement,
} from "../interaction/canvasViewport";
import {
  createElement,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  useRef,
  useState,
} from "react";
import { OrganizeWorkspaceDialog } from "../renderers/OrganizeWorkspaceDialog";
import { planWorkspace, type WorkspacePlan } from "../workspaceLayout";
import CanvasCleanupDialog from "../renderers/CanvasCleanupDialog";
import {
  Crosshair,
  GitCompareArrows,
  GitBranch,
  RefreshCw,
  PanelRightOpen,
  Check,
  ArrowUpRight,
  Bookmark,
  ArrowLeft,
  GripVertical,
  FilePlus2,
  Download,
  Save,
  ChevronDown,
  Sparkles,
  Layers,
  ChartNoAxesCombined,
  SlidersHorizontal,
  LayoutGrid,
  Link2,
  MoreHorizontal,
  MessageSquare,
  FileInput,
  Presentation,
  Search,
  Undo2,
  X,
  Zap,
} from "lucide-react";
import { AmbientCausalOverlay } from "../renderers/AmbientCausalOverlay";
import { display, quantityLiteral, same } from "../../notebook/math";
import { buildDefaultCrossoverSpec } from "../architectureTrade";
import { buildDesignBriefHtml } from "../designBriefExport";
import { buildDefaultMissionSpec } from "../missionProfile";
import { buildDefaultBlueprintSpec } from "../parametricBlueprint";
import { buildDefaultSynthesizerSpec } from "../catalogSynthesizer";
import { createUnifiedEvaluator } from "../unifiedSystem";
import { PHYSICS_BLOCK_LIBRARY } from "../physicsLibrary";
import {
  CanvasWireOverlay,
  usePortWireDrag,
} from "../renderers/CanvasWireOverlay";
import { readCsv } from "../dataSources";
import { populateStarterWorkbench } from "../starterWorkbenches";
import { solveSizingClosure, type SizingClosureResult } from "../sizingClosure";
import { responseQuantity, sameResponseUnits } from "../responsePlot";
import {
  RegionSession,
  ancestors,
  positions,
  project,
  type Point,
  type Page,
  type ConnectionEdit,
} from "../document";
import { noteReferences } from "../noteReferences";
import { mathematical } from "../worksheetProjection";
import {
  canVaryInput,
  previewValues,
  proposeValue,
  responseFor,
} from "../exploration";
import { activeExploration, explorationRange } from "../assistantExploration";
import { ExplorationControls } from "../renderers/ExplorationControls";
import {
  RelationshipExpansion,
  InlineExploration,
  InlineRecovery,
  SpatialComparison,
} from "../renderers/Interactions";
import "../styles/regions.css";
import "../styles/canvasTheme.css";
import {
  CANVAS_THEMES,
  themeAppearance,
  type CanvasTheme,
} from "../canvasTheme";
import {
  CanvasActionMenu,
  type ActionMenuLocation,
} from "../renderers/CanvasActionMenu";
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
  fileVersion,
  workspaceFilePicker,
  workspaceSavePicker,
  writeWorkspaceFile,
  type WorkspaceFileHandle,
} from "./workspaceFileLink";
import { useLinkedWorkspaceFile } from "./useLinkedWorkspaceFile";
import { type InitialWorkspace } from "./canvasBootstrap";
import { ArtifactComputationProvider } from "./artifactRuntime";
import { regionAdvance, freeRegionPosition } from "../pageLayout";
import {
  DatasetReview,
  DatasetResult,
  type DataSelection,
} from "../renderers/DatasetViews";
import { useDatasetStates } from "./useDatasetStates";
import { worksheetTrace, type TraceRequest } from "../worksheetTrace";
import { PinnedResults } from "../renderers/PinnedResults";
import { WorksheetTraceView } from "../renderers/WorksheetTrace";
import { linkedPosition } from "../indexedLinks";
import { placeDataResult } from "../dataFeedback";
import { DataRelationshipOverlay } from "../renderers/DataRelationshipOverlay";
import { useRelationshipNavigation } from "../interaction/useRelationshipNavigation";
import { RelationshipTrail } from "../renderers/RelationshipTrail";
import { MEMORY_STORAGE, restoreMemory } from "../workspaceMemory";
import { useWorkspaceMemory } from "./useWorkspaceMemory";
import { useModels } from "./useModels";
import type {
  InvestigationView,
  InvestigationPath,
} from "../renderers/SystemInvestigation";
import { placeInvestigation } from "../systemPresentation";
import "../styles/system-exploration.css";
import { ExternalReferenceEditor } from "../renderers/ExternalReferenceView";
import {
  quantityTitle,
  findBalance,
  balanceInputs,
} from "../systemExploration";

import { useCanvasNavigation } from "../interaction/useCanvasNavigation";
import { useFrameTask } from "../interaction/frameTask";
import { assessConstraint } from "../systemAssessment";
import { type NestedModel } from "../models";
import {
  ModelObject,
  ModelReview,
  ModelBreadcrumb,
  ModelConnection,
  ModelTrace,
} from "../renderers/ModelViews";
import "../styles/investigation.css";
import { ArtifactView } from "../renderers/ArtifactView";
import { RelationshipLens } from "../renderers/RelationshipLens";
import {
  WorkspaceModes,
  useWorksheetDensity,
} from "../renderers/WorkspaceModes";
import { CanvasInspector, ResultInspector } from "../renderers/CanvasInspector";
import { CanvasComparison } from "../renderers/CanvasComparison";
import { firstTab } from "../canvasTabs";
import { CanvasDashboard } from "../renderers/CanvasDashboard";
import { CanvasPanes } from "../renderers/CanvasTabs";
import { useCanvasTabs } from "./useCanvasTabs";
import WorkspaceAreas from "../renderers/WorkspaceAreas";
import { WorkspaceDock, WorkspaceControls } from "../renderers/WorkspaceDock";
import { useWorkspaceChrome } from "./useWorkspaceChrome";
import { panelSide } from "../workspaceChrome";
import { AreaEditor } from "../renderers/AreaEditors";
import { useCanvasScene } from "./useCanvasScene";
import { CanvasToolView, CanvasGroupView } from "../renderers/CanvasObjects";
import { dockObjects, type CanvasGroup } from "../canvasScene";
import {
  canArrangeCalculation,
  setCalculationGroup,
} from "../calculationGroup";
import { CalculationEditor } from "../renderers/CalculationEditor";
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
import {
  planConnection,
  connectionChoices,
  plotChoices,
  plotChoiceLabel,
} from "../linking";
import {
  frameBounds,
  organizeFrames,
  selectionRect,
  touches,
  type CanvasFrame,
  type CanvasRect,
} from "../selection";
import {
  makeArtifact,
  STORAGE,
  type Artifact,
  type ArtifactFocus,
} from "../artifacts";

function downloadJson(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const noSelection: readonly string[] = Object.freeze([]);
const label = (name: string) => (name === "T_inf" ? "T∞" : name);
const SystemOverview = lazy(() => import("../renderers/SystemOverview"));
const SystemInvestigation = lazy(
  () => import("../renderers/SystemInvestigation"),
);
const ModelPanels = lazy(() => import("../renderers/ModelPanels"));
const ModelDefinitionEditor = lazy(() =>
  import("../renderers/ModelDefinitionEditor").then((m) => ({
    default: m.ModelDefinitionEditor,
  })),
);
const KeyboardShortcuts = lazy(() =>
  import("../renderers/KeyboardShortcuts").then((m) => ({
    default: m.KeyboardShortcuts,
  })),
);
const SpatialAddPalette = lazy(() =>
  import("../renderers/SpatialAddPalette").then((m) => ({
    default: m.SpatialAddPalette,
  })),
);
const StarterWorkbenches = lazy(() =>
  import("../renderers/StarterWorkbenches").then((m) => ({
    default: m.StarterWorkbenches,
  })),
);
const ArchitectureSearchDialog = lazy(() =>
  import("../renderers/ArchitectureSearchDialog").then((m) => ({
    default: m.ArchitectureSearchDialog,
  })),
);
const DesignExplorer = lazy(() =>
  import("../renderers/DesignExplorer").then((m) => ({
    default: m.DesignExplorer,
  })),
);
const LiveDesign = lazy(() =>
  import("../renderers/LiveDesign").then((m) => ({ default: m.LiveDesign })),
);
const WorksheetPresentation = lazy(() =>
  import("../renderers/WorksheetPresentation").then((m) => ({
    default: m.WorksheetPresentation,
  })),
);
const CalculationHistory = lazy(
  () => import("../renderers/CalculationHistory"),
);
const EngineeringInspectorDock = lazy(() =>
  import("../renderers/EngineeringInspectorDock").then((m) => ({
    default: m.EngineeringInspectorDock,
  })),
);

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
  const [hoverRegionId, setHoverRegionId] = useState<string>();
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
  const [inspectorFocusId, setInspectorFocusId] = useState<string>();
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
  function openLiveDesign(id?: string, source?: string, branchId?: string) {
    if (
      exploration ||
      !beforeModelAction() ||
      session.document !== acceptedDocument
    ) {
      setMessage(
        "Finish the current edit or trial before opening live design.",
      );
      return;
    }
    if (source) {
      try {
        const draft = liveDesignSource(page, source);
        setLive({ page, version: acceptedDocument, initial: source, draft });
      } catch (e) {
        setMessage((e as Error).message);
      }
      return;
    }
    const initial =
      page.problems?.find((p) => p.id === id)?.id ??
      lastStudy(page) ??
      page.problems?.at(-1)?.id;
    if (initial)
      setLive({
        page,
        version: acceptedDocument,
        initial,
        ...(branchId && { branchId }),
      });
    else setLive(undefined);
  }
  function guardLiveDesign() {
    if (
      !live ||
      session.document !== live.version ||
      session.state !== live.page ||
      exploration ||
      !beforeModelAction() ||
      session.document !== live.version ||
      session.state !== live.page
    )
      throw Error("Finish any edit or trial and reload this study.");
  }
  const exploreDesigns = () => {
    if (
      exploration ||
      !beforeModelAction() ||
      session.document !== acceptedDocument
    ) {
      setMessage("Finish the current edit or trial before exploring designs.");
      return;
    }
    openExplorer({
      page,
      version: acceptedDocument,
      source: selectedPlot?.id ?? selectedId ?? undefined,
      selection: canvasSelection.filter((id) => p.statements.has(id)),
    });
  };
  const investigate = (id: string) => {
    if (
      !beforeModelAction() ||
      session.document !== acceptedDocument ||
      exploration
    ) {
      setMessage(
        "Finish the current edit or exploration before investigating.",
      );
      return;
    }
    openStudy({ id, page, version: acceptedDocument });
  };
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
  type LinkTarget = {
    region?: string;
    artifact?: string;
    view?: string;
    symbol?: string;
    unsupported?: string;
  };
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
  const fitSystemZoom = () =>
    Math.max(
      0.35,
      Math.min(
        1,
        (window.innerWidth - 80) / 1680,
        (window.innerHeight - 130) / 900,
      ),
    );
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
  const flowPlaces = useMemo(() => {
    const places = { ...basePlaces };
    if (dataSelection && !!dataSelection.detail && dataSelection.rows.length) {
      const expanded = (page.dataRelations || []).filter(
        (r) =>
          r.dataset === dataSelection.dataset &&
          (!dataSelection.relation || r.id === dataSelection.relation) &&
          !(dataSelection.detail === "calculation"
            ? page.layout[r.output]
            : page.layout[dataSelection.view || ""]) &&
          editing !== r.output,
      );
      for (const r of page.regions)
        if (!page.layout[r.id])
          for (const relation of expanded)
            if (
              basePlaces[r.id].y >
              basePlaces[
                dataSelection.detail === "requirement"
                  ? dataSelection.view!
                  : relation.output
              ].y
            )
              places[r.id] = {
                ...places[r.id],
                y:
                  places[r.id].y +
                  (dataSelection.detail === "requirement"
                    ? 115
                    : dataSelection.rows.length > 1
                      ? 170
                      : 145),
              };
    }
    return places;
  }, [basePlaces, dataSelection, page, editing]);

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
  const [hoveredSearchId, setHoveredSearchId] = useState<string>();
  const [hoveredObjectId, setHoveredObjectId] = useState<string>();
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
  const attachmentAt = anchor
    ? attachmentManual || {
        x: expansionId
          ? anchor.x + 130
          : inlineAttachment
            ? anchor.x
            : anchor.x + 630,
        y: inlineAttachment
          ? anchor.y + (expansionId ? 165 : 90)
          : Math.max(
              anchor.y,
              ...page.plots
                .filter(
                  (plot) =>
                    Math.abs(basePlaces[plot.id].x - (anchor.x + 630)) < 500,
                )
                .map((plot) => basePlaces[plot.id].y + plot.height + 65),
            ),
      }
    : { x: 110, y: 110 };
  let places = useMemo(() => {
    const places = { ...flowPlaces };
    if (inlineAttachment) {
      for (const region of page.regions)
        if (
          region.id !== attachmentAnchor &&
          !page.layout[region.id] &&
          basePlaces[region.id].y > anchor!.y
        )
          places[region.id] = {
            ...places[region.id],
            y:
              places[region.id].y + attachmentHeight + (expansionId ? 100 : 25),
          };
      for (const plot of page.plots)
        if (!plot.at)
          places[plot.id] = { ...places[plot.id], y: places[plot.output].y };
    }
    if (expansionId && !focusedInput)
      for (const region of page.regions)
        if (
          region.id !== expansionId &&
          !page.layout[region.id] &&
          basePlaces[region.id].y > basePlaces[expansionId].y
        )
          places[region.id] = {
            ...places[region.id],
            y: places[region.id].y + 85,
          };
    // Automatic flow finds room around fixed work; authored placements never move.
    if (artifactMode) {
      const occupied = [
        ...artifactFrames.map((a) => ({
          ...a.at,
          width: a.width,
          height: a.height,
        })),
        ...page.regions
          .filter((r) => page.layout[r.id])
          .map((r) => ({
            ...page.layout[r.id],
            width: 500,
            height:
              regionAdvance(r.text, regionHeights[r.id], density.step) - 16,
          })),
      ];
      let nextY = page.origin.y;
      for (const r of page.regions) {
        if (page.layout[r.id]) continue;
        const height = regionAdvance(r.text, regionHeights[r.id], density.step);
        places[r.id] = freeRegionPosition(
          { ...places[r.id], y: Math.max(places[r.id].y, nextY) },
          height,
          occupied,
        );
        nextY = places[r.id].y + height;
      }
    }
    return places;
  }, [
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
  ]);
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
  const objectLabel = (id: string) => {
    const region = page.regions.find((r) => r.id === id),
      tool = session.scene.tools.find((t) => t.id === id),
      plot = page.plots.find((p) => p.id === id),
      artifact = artifacts.find(
        (a) => a.id === id || a.views?.some((v) => v.id === id),
      );
    if (region)
      return `${p.statements.get(id)?.name || region.label || region.data?.name || region.text.slice(0, 48) || "Text"} · ${region.data || region.indexedCsv ? "dataset" : p.kinds[id] || "note"}`;
    if (tool)
      return `${tool.editor} tool · ${p.statements.get(tool.object)?.name || tool.object}`;
    if (plot)
      return `${p.statements.get(plot.output)?.name || "Result"} vs ${p.statements.get(plot.input)?.name || "input"} · response plot`;
    if (artifact)
      return `${p.statements.get(artifact.output)?.name || "Result"} · ${artifact.id === id ? artifact.renderer : artifact.views?.find((v) => v.id === id)?.renderer || "view"}`;
    return (
      page.models?.find((m) => m.id === id)?.name || `View ${id.slice(-8)}`
    );
  };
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
  const modelPlacement = (members: string[], preferred?: Point) => {
    const frames = readCanvasFrames(),
      inside = new Set(members);
    const bounds = frameBounds(
      frames.filter((f) => inside.has(hierarchy.canonical(f.id))),
    );
    const anchor = preferred ?? { x: bounds?.x ?? 120, y: bounds?.y ?? 140 };
    const obstacles = frames.filter(
      (f) => !inside.has(hierarchy.canonical(f.id)),
    );
    for (let i = 0; i < 24; i++) {
      const at = {
        x: anchor.x + (i % 4) * 430,
        y: anchor.y + Math.floor(i / 4) * 520,
      };
      if (
        !obstacles.some(
          (f) =>
            at.x < f.x + f.width + 24 &&
            at.x + 390 > f.x &&
            at.y < f.y + f.height + 24 &&
            at.y + 480 > f.y,
        )
      )
        return at;
    }
    return {
      x: anchor.x,
      y: Math.max(anchor.y, ...obstacles.map((f) => f.y + f.height + 24)),
    };
  };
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
  const scalarData = activeData
    ? page.regions.filter(
        (r) =>
          r.source?.dataset === activeData?.dataset &&
          (!activeData?.columns.length ||
            activeData.columns.includes(r.source!.column)),
      )
    : [];
  const scalarDataIds = affectedRows(
    accepted,
    scalarData.map((r) => r.id),
  );
  const relatedData = (page.dataRelations || []).filter(
    (r) =>
      r.dataset === activeData?.dataset &&
      (!activeData?.relation || activeData.relation === r.id),
  );
  const dataSymbols = new Set([
    ...scalarData.map((r) => accepted.statements.get(r.id)?.name || ""),
    ...relatedData.flatMap((r) =>
      r.bindings
        .filter(
          (b) =>
            !activeData?.columns.length ||
            activeData.columns.includes(b.column),
        )
        .map((b) =>
          b.quantity
            ? accepted.statements.get(b.quantity)?.name || b.symbol
            : b.symbol,
        ),
    ),
  ]);
  const dataRelatedIds = new Set([
    ...scalarDataIds,
    ...(activeData ? [activeData.dataset] : []),
    ...relatedData.flatMap((r) => [
      r.dataset,
      r.output,
      ...r.bindings.map((b) => b.quantity).filter((id): id is string => !!id),
      ...[...accepted.statements]
        .filter(
          ([, s]) =>
            s.relation !== "=" &&
            s.name === accepted.statements.get(r.output)?.name,
        )
        .map(([id]) => id),
    ]),
  ]);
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
  const branchFor = (focus?: string) => {
    if (exploration) {
      setMessage(
        "Accept or revert the preview before creating an alternative.",
      );
      return;
    }
    if (
      !page.regions.some(
        (r) =>
          accepted.kinds[r.id] === "quantity" && !accepted.errors.has(r.id),
      )
    ) {
      setMessage("Define an assigned quantity before trying an alternative.");
      return;
    }
    const output =
      focus && accepted.kinds[focus] === "equation"
        ? focus
        : responseFor(page, focus || "")?.output ||
          page.regions.find((r) => accepted.kinds[r.id] === "equation")?.id;
    const context = session.atomic((staged) => {
      const context = staged.branch();
      if (output && artifactMode)
        staged.setArtifacts((items) =>
          items.map((item) =>
            item.output === output
              ? { ...item, compareContext: page.active, comparing: true }
              : item,
          ),
        );
      return context;
    });
    const input =
      focus && accepted.kinds[focus] === "quantity"
        ? focus
        : output && responseFor(page, output)?.input;
    if (output) setComparison({ context, output, input: input || undefined });
    setCompare(!quiet);
    setOverlay("none");
    setPalette(undefined);
    setTerm(undefined);
    setMessage("");
  };
  const branch = () => branchFor(selectedId);
  const fitAll = () => {
    revealAreaCanvas.current?.();
    requestAnimationFrame(() => {
      const bounds = systemActive
          ? frameBounds([
              ...readCanvasFrames().filter((f) =>
                page.models?.some((m) => m.id === f.id),
              ),
              {
                id: "$system",
                kind: "plot",
                x: 40,
                y: 90,
                width:
                  canvas.current?.querySelector<HTMLElement>(
                    "[data-system-overview]",
                  )?.offsetWidth || 1600,
                height:
                  canvas.current?.querySelector<HTMLElement>(
                    "[data-system-overview]",
                  )?.offsetHeight || 850,
              },
            ])
          : frameBounds([
              ...drawingFrames,
              ...spatial.frames
                .filter(
                  (f) =>
                    !foldedRows.has(f.id) &&
                    hierarchy.visible(f.id) &&
                    !spatial.closed.has(f.id),
                )
                .map((f) => ({ ...f, ...places[f.id] })),
              ...(attachmentAnchor
                ? [
                    {
                      id: attachmentId,
                      kind: "plot" as const,
                      ...attachmentAt,
                      width: 600,
                      height: attachmentHeight,
                    },
                  ]
                : []),
            ]),
        viewport = canvas.current;
      if (!bounds || !viewport) return;
      const dockReserve =
          (causalTarget || jointSolverOpen || inspectorOpen) &&
          viewport.clientWidth > 760
            ? 428
            : 0,
        usableWidth = Math.max(240, viewport.clientWidth - dockReserve),
        z = Math.max(
          0.1,
          Math.min(
            1,
            (usableWidth - 96) / bounds.width,
            (viewport.clientHeight - 152) / bounds.height,
          ),
        );
      navigation.frame(z, bounds.x * z - 48, bounds.y * z - 104);
    });
  };
  const fitSelection = (ids: readonly string[], compare = false) => {
    const viewport = canvas.current;
    if (!viewport?.clientWidth || !viewport.clientHeight) return;
    const bounds = frameBounds(readCanvasFrames(new Set(ids)));
    if (!bounds) return;
    const dockReserve =
      (causalTarget || jointSolverOpen || inspectorOpen) &&
      viewport.clientWidth > 760
        ? 428
        : 0;
    const usableWidth = Math.max(240, viewport.clientWidth - dockReserve);
    const z = Math.max(
      0.1,
      Math.min(
        compare ? zoom : 2,
        (usableWidth - 120) / bounds.width,
        (viewport.clientHeight - 120) / bounds.height,
      ),
    );
    if (compare && z < 0.6) return;
    navigation.frame(
      z,
      (bounds.x + bounds.width / 2) * z - usableWidth / 2,
      (bounds.y + bounds.height / 2) * z - viewport.clientHeight / 2,
    );
    return true;
  };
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
  fileActionRef.current = (event: KeyboardEvent) => {
    if (lensId || presenting || isDialogEvent(event) || actionMenu) return;
    if (
      (event.ctrlKey || event.metaKey) &&
      !(event.ctrlKey && event.metaKey) &&
      !event.altKey &&
      !event.shiftKey &&
      !event.isComposing &&
      !event.getModifierState("AltGraph") &&
      ["s", "o"].includes(event.key.toLowerCase())
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        if (event.key.toLowerCase() === "s") void saveWorkspaceFile();
        else void pickWorkspace();
      }
    }
  };
  useEffect(() => {
    // Capture document actions before editors consume their own key events.
    const onKey = (event: KeyboardEvent) => fileActionRef.current(event);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const keyListenerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyListenerRef.current = (event: KeyboardEvent) => {
    // Trace has no private edit history: configured workspace shortcuts (in
    // particular Undo) still apply, but object keys like Delete must not.
    const inTrace =
      event.target instanceof Element &&
      !!event.target.closest(".er-trace-tray");
    const target = event.target instanceof Element ? event.target : null;
    if (!target || actionMenu) return;
    if (
      xrayAvailable &&
      !event.defaultPrevented &&
      !event.isComposing &&
      !isDialogEvent(event) &&
      !target.closest(
        "input,textarea,select,[contenteditable=true],[role=menu],.mw-area:not([data-editor=canvas])",
      )
    ) {
      if (event.key === "Escape" && xray) {
        event.preventDefault();
        setXray(undefined);
        return;
      }
      if (
        event.key === "F8" &&
        xrayKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        if (!event.repeat && !xray) {
          const at = actionPointer.current;
          const hit = at && document.elementFromPoint(at.x, at.y);
          const pointed =
            hit && canvas.current?.contains(hit) ? xrayTarget(hit) : undefined;
          setXray({
            temporary: true,
            initial: pointed ?? canvasSelection[0] ?? viewSelection ?? selected,
          });
        }
        return;
      }
    }
    const deleteKey =
      ["Delete", "Backspace"].includes(event.key) &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.isComposing;
    const fromSelectionToolbar =
      deleteKey && !!target.closest(".er-selection-tools");
    const inDashboard =
      dashboard &&
      target.closest(".canvas-dashboard-pane") &&
      !target.closest("input, textarea, select, [contenteditable=true]");
    if (
      !inTrace &&
      !inDashboard &&
      !fromSelectionToolbar &&
      isCanvasControlEvent(event)
    )
      return;
    const active = target.closest(
      'input,textarea,select,[role=separator],[contenteditable]:not([contenteditable="false"])',
    );
    const shortcut = shortcutPreferences.resolve(event);
    if (shortcut && !(dashboard && shortcut === "canvas.fit")) {
      event.preventDefault();
      performShortcut(shortcut);
      return;
    }
    if (inTrace || dashboard) return;
    if (
      !active &&
      ((event.shiftKey &&
        event.code === "Space" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.isComposing) ||
        event.key === "ContextMenu" ||
        (event.shiftKey && event.key === "F10"))
    ) {
      event.preventDefault();
      const rect = canvas.current?.getBoundingClientRect();
      if (rect) {
        const focusedObject = fitObjectId(target);
        const point = (event.code !== "Space" &&
          focusedObject &&
          overlaps.keyboardPoint(focusedObject)) ||
          actionPointer.current || {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          };
        const hit = document.elementFromPoint(point.x, point.y);
        if (hit && actionTarget(hit))
          setSelectionDetail(actionDetail(hit, actionTarget(hit)));
        openActionMenu(
          point.x,
          point.y,
          (hit && actionTarget(hit)) || selected,
          event.code === "Space" ? "pie" : "context",
          event.code === "Space",
        );
      }
      return;
    }
    if (!active && event.key === "Escape" && overlaps.picked) {
      overlaps.clear();
      return;
    }
    // Editor-specific search stays fixed; only canvas bindings are configurable.
    if (
      active &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "k"
    ) {
      event.preventDefault();
      paletteOpen("search");
      return;
    }
    // Tactical Lens (Alt+1..4 or bare 1..4 when a card is selected) & Minimap (Alt+M / M).
    if (
      !editing &&
      !palette &&
      !presenting &&
      !event.ctrlKey &&
      !event.metaKey &&
      !(event.target as Element).closest(
        "input,textarea,select,[contenteditable]",
      )
    ) {
      const lensMap: Record<string, CanvasLens> = {
        "1": "design",
        "2": "heat",
        "3": "flow",
        "4": "concepts",
      };
      const digit = event.code.startsWith("Digit")
        ? event.code.slice(5)
        : event.key;
      const allowBare = !!(selected || canvasSelection.length);
      if (lensMap[digit] && (event.altKey || allowBare)) {
        event.preventDefault();
        setCanvasLens(lensMap[digit]);
        return;
      }
      if (
        (event.key === "m" || event.key === "M" || event.code === "KeyM") &&
        (event.altKey || allowBare)
      ) {
        event.preventDefault();
        setShowMinimap((prev) => !prev);
        return;
      }
    }
    if (active || navigation.hand) return;
    if (canvasSelection.length && !event.altKey && !event.defaultPrevented) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateSelected();
        return;
      }
      if (
        deleteKey &&
        !editing &&
        !gestureActive &&
        !marqueeGesture.current &&
        !spatial.moving()
      ) {
        event.preventDefault();
        if (!event.repeat) deleteSelected();
        return;
      }
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        event.key.startsWith("Arrow") &&
        !(event.target as Element).closest(
          "button,input,textarea,[role=button]",
        )
      ) {
        event.preventDefault();
        const step = event.shiftKey ? 20 : 5;
        nudgeSelection({
          x:
            event.key === "ArrowLeft"
              ? -step
              : event.key === "ArrowRight"
                ? step
                : 0,
          y:
            event.key === "ArrowUp"
              ? -step
              : event.key === "ArrowDown"
                ? step
                : 0,
        });
        return;
      }
    }
    if (
      (event.target as HTMLElement).closest("button,a,[role=button],summary") &&
      [
        "Enter",
        " ",
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
      ].includes(event.key)
    )
      return;
    // Begin writing in the viewport without choosing an object type.
    // Preserve control activation, composition input, shortcuts and Space-pan.
    if (
      event.key.length === 1 &&
      event.key !== " " &&
      event.key !== "/" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.isComposing &&
      !event.defaultPrevented &&
      !(event.target as HTMLElement).closest(
        "button,a,summary,[role=button]",
      ) &&
      !editing &&
      !selected &&
      !canvasSelection.length &&
      !palette &&
      !concept &&
      !referenceEditor &&
      !history &&
      !systemActive &&
      !exploration &&
      !dataReview &&
      !linkMenu &&
      !navigation.className
    ) {
      event.preventDefault();
      fresh(writingPoint(), event.key);
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      paletteOpen("slash");
    }
    if (event.key === "Escape" && !event.defaultPrevented) {
      if (session.foundation.preview()) {
        session.cancelPreview();
        return;
      }
      if (relationshipNav.focus) {
        event.preventDefault();
        relationshipNav.restore();
        return;
      }
      if (relationshipNav.trace) {
        relationshipNav.setTrace(false);
        return;
      }
      if (
        dataGesture.current ||
        (!linkGesture.current && (dataReview || dataDrag || dataSelection))
      ) {
        linkPreviewFrame.cancel();
        dataGesture.current = undefined;
        setDataDrag(undefined);
        setDataReview(undefined);
        setDataSelection(undefined);
        suppressCanvasClick.current = true;
        return;
      }
      if (linkGesture.current || linkDrag || linkMenu) {
        linkPreviewFrame.cancel();
        linkGesture.current = undefined;
        setLinkDrag(undefined);
        setLinkMenu(undefined);
        suppressCanvasClick.current = true;
        return;
      }
      if (spatial.focus && !exploration && !palette && !term) {
        spatial.restoreFocus();
        return;
      }
      if (marqueeGesture.current) {
        marqueeFrame.cancel();
        const gesture = marqueeGesture.current;
        setCanvasSelection(gesture.previous);
        marqueeGesture.current = undefined;
        setMarquee(false);
        suppressCanvasClick.current = true;
        if (canvas.current?.hasPointerCapture(gesture.pointerId))
          canvas.current.releasePointerCapture(gesture.pointerId);
        return;
      }
      if (reviewMode && !palette && !term && !active) {
        event.preventDefault();
        setReviewMode(false);
        return;
      }
      if (
        (linked ||
          liveTrial ||
          causalTarget ||
          jointSolverOpen ||
          inspectorOpen) &&
        !palette &&
        !term &&
        !active
      ) {
        event.preventDefault();
        setCanvasLink(undefined);
        setLiveTrial(undefined);
        setCausalTarget(undefined);
        setJointSolverOpen(false);
        setInspectorOpen(false);
        setInspectorFocusId(undefined);
        return;
      }
      if (valueTrace && !exploration && !palette) {
        closeValueTrace();
        return;
      }
      if (canvasSelection.length) {
        setCanvasSelection([]);
        setSelected(undefined);
        return;
      }
      if (exploration) {
        if (trialState?.view === "Target")
          setTrialDisplay({ ...trialState, view: "Plot", target: undefined });
        else if (shelf.back) shelf.back();
        else revertExploration();
        return;
      }
      if (artifactFocus) {
        setArtifactFocus(undefined);
        return;
      }
      if (palette) setPalette(undefined);
      else if (term) setTerm(undefined);
      else if (trials.expand && overlay !== "none") setOverlay("none");
      else if (concept) setConcept(undefined);
      else if (history) setHistory(false);
      else setSelected(undefined);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (selected && page.models?.some((model) => model.id === selected))
        hierarchy.go(selected);
      else if (selectedId || selected) begin(selectedId || selected!);
      else fresh();
    }
    if (
      ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) &&
      !systemActive &&
      selected &&
      places[selected]
    ) {
      event.preventDefault();
      const point = places[selected],
        step = event.shiftKey ? 20 : 5;
      session.move(selected, {
        x:
          point.x +
          (event.key === "ArrowRight"
            ? step
            : event.key === "ArrowLeft"
              ? -step
              : 0),
        y:
          point.y +
          (event.key === "ArrowDown"
            ? step
            : event.key === "ArrowUp"
              ? -step
              : 0),
      });
    }
  };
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
  const writeSystemInput: (id: string, value: string) => string | undefined = (
    id,
    value,
  ) => {
    const before = project(page),
      statement = before.statements.get(id);
    if (!statement || before.kinds[id] !== "quantity")
      return "Enter the model to edit this relationship.";
    const text = `${statement.name} := ${value}`;
    const trial = new RegionSession(
      page,
      () => [],
      session.document,
      artifacts,
      true,
    );
    const result = trial.write(id, text);
    if (!result.ok) return result.error;
    const after = project(trial.state),
      a = before.solved.values.get(statement.name),
      b = after.solved.values.get(statement.name);
    if (
      !a ||
      !b ||
      !Number.isFinite(b.value) ||
      after.errors.has(id) ||
      after.kinds[id] !== "quantity" ||
      !same(a.dimension, b.dimension) ||
      !!a.absolute !== !!b.absolute
    )
      return "Use a value with the same units as this input.";
    if (
      [...after.errors].some(
        ([key]) =>
          !before.errors.has(key) && ancestors(after, key).includes(id),
      )
    )
      return "This value leaves an affected calculation undefined.";
    const accepted = session.write(id, text);
    return accepted.ok
      ? undefined
      : accepted.error || "Could not change this input.";
  };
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
  const internalRegions = (
    page.models?.find((m) => m.id === hierarchy.scope)?.members || []
  ).flatMap((id) => {
    const region = page.regions.find((r) => r.id === id);
    if (!region) return [];
    const measured = spatial.frame(id);
    return [
      {
        id,
        ...(places[id] || { x: 100, y: 130 }),
        width: Math.max(550, measured?.width || 0),
        height: Math.max(
          100,
          measured?.height || 0,
          p.kinds[id] === "note"
            ? Math.ceil(region.text.length / 48) * 29 + 45
            : 100,
        ),
      },
    ];
  });
  const internalOrigin = internalRegions.find(
    (r) => p.kinds[r.id] === "quantity",
  ) ||
    internalRegions[0] || {
      id: "origin",
      x: 100,
      y: 170,
      width: 550,
      height: 100,
    };
  const internalAt = placeInvestigation(internalOrigin, internalRegions, {
    width: 520,
    height: 520,
  });
  const width =
    Math.max(
      1100,
      ...(page.models || []).map((m) => hierarchy.at(m.id).x + 420),
      ...page.regions.map((r) => places[r.id].x + 550),
      ...page.plots.map((plot) => places[plot.id].x + plot.width + 70),
      ...(page.dataRelations || []).map((r) => places[r.id].x + 650),
      ...artifactFrames.map((a) => a.at.x + a.width + 70),
      ...modelFrames.map((v) => v.x + 560),
      drawingBounds ? drawingBounds.x + drawingBounds.width + 70 : 0,
      ...spatial.scene.tools.map((t) => t.at.x + t.width + 70),
      ...(attachmentAnchor ? [attachmentAt.x + 650] : []),
      ...(internalInvestigation ? [internalAt.x + 560] : []),
    ) +
    (canvas.current?.clientWidth || 850) / zoom;
  const height =
    Math.max(
      850,
      ...(page.models || []).map((m) => hierarchy.at(m.id).y + 650),
      ...page.regions.map((r) => places[r.id].y + 200),
      ...page.plots.map((plot) => places[plot.id].y + plot.height + 100),
      ...(page.dataRelations || []).map((r) => places[r.id].y + 600),
      ...artifactFrames.map((a) => a.at.y + a.height + 100),
      ...modelFrames.map((v) => v.y + 740),
      drawingBounds ? drawingBounds.y + drawingBounds.height + 70 : 0,
      ...spatial.scene.tools.map((t) => t.at.y + t.height + 100),
      ...(attachmentAnchor ? [attachmentAt.y + attachmentHeight + 80] : []),
      ...(internalInvestigation ? [internalAt.y + 600] : []),
    ) +
    (canvas.current?.clientHeight || 800) / zoom;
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
  const createArtifact = (
    outputId: string,
    inputId: string,
    request?: string,
  ) => {
    if (!artifactMode) return;
    if (exploration) {
      setMessage("Accept or revert the current preview before plotting.");
      return;
    }
    if (!finishCommandEdit()) return;
    try {
      if (session.artifacts.length >= 16)
        throw Error("This workspace supports up to 16 checked plots.");
      const current = session.state;
      if (
        !plotChoices(current, outputId).some(
          (choice) => choice.input === inputId,
        )
      )
        throw Error("Select an equation with a resolved assigned input.");
      const resolved = project(current);
      const input = resolved.statements.get(inputId)!;
      const output = resolved.statements.get(outputId)!;
      const q = resolved.solved.values.get(input.name)!;
      const value = q.absolute ? q.value - 273.15 : q.value;
      const delta = Math.abs(value) || 1;
      const generatedRequest = `Plot ${output.name} versus ${input.name} from ${value - delta * 0.75} to ${value + delta * 1.5}`;
      const a = makeArtifact(current, outputId, request || generatedRequest);
      if (a.input !== inputId)
        throw Error(
          "The requested input no longer matches the selected definition.",
        );
      const at = positions(current)[outputId];
      const spot =
        viewportWidth < 1100
          ? { x: at.x, y: at.y + 125 + artifacts.length * 480 }
          : { x: at.x + 555, y: at.y + artifacts.length * 480 };
      for (const frame of readCanvasFrames().filter(
        (f) =>
          !page.regions.some(
            (r) => r.id === f.id && !r.data && !page.layout[r.id],
          ),
      ))
        if (
          frame.id !== outputId &&
          spot.x < frame.x + frame.width &&
          spot.x + 600 > frame.x &&
          spot.y < frame.y + frame.height &&
          spot.y + 460 > frame.y
        )
          if (
            frame.x + frame.width + 655 <
            (canvas.current?.clientWidth || viewportWidth) / zoom +
              viewportScroll(canvas.current).x / zoom
          )
            spot.x = frame.x + frame.width + 55;
          else spot.y = frame.y + frame.height + 45;
      session.atomic((staged) => {
        staged.setArtifacts((items) => [...items, { ...a, at: spot }]);
        staged.addModelMember(hierarchy.scope, a.id);
      });
      setPalette(undefined);
      setTerm(undefined);
      setOverlay("none");
      setArtifactFocus({ id: a.id, target: "point", view: a.id });
      setLinkMenu(undefined);
      return a.id;
    } catch (e) {
      setMessage((e as Error).message);
      setPalette(undefined);
    }
  };
  const localCsv = page.regions.some((r) => r.indexedCsv);
  const csvBackupNote =
    "Keep the original CSV files with this workspace. Local tables need Refresh in a different browser.";
  const savePicker = workspaceSavePicker();
  const saveWorkspaceFile = async (
    mode: "save" | "download" | "rescue" = "save",
  ) => {
    const filename = () =>
      mode === "rescue"
        ? "manifold-saved-workspace.manifold"
        : documentFilename(session.state.title ?? linkedTitle);
    const picker = mode === "download" ? undefined : savePicker;
    let destination: FileSystemFileHandle | undefined;
    try {
      const result = await workspace.export(
        mode === "rescue" ? "rescue" : workspaceEdits,
        async () => {
          if (picker) {
            try {
              destination = await picker({
                suggestedName: filename(),
                types: [
                  {
                    description: "Manifold workspace",
                    accept: { "application/json": [".manifold"] },
                  },
                ],
                excludeAcceptAllOption: true,
              });
            } catch (error) {
              if ((error as Error).name === "AbortError") return;
              throw error;
            }
          }
          return async (text) => {
            const blob = new Blob([text], { type: "application/json" });
            if (destination) {
              await writeWorkspaceFile(destination, blob);
            } else {
              downloadJson(blob, filename());
            }
          };
        },
      );
      if (result === "unfinished")
        setMessage("Finish or cancel pending edits before continuing.");
      else if (result === "saved")
        setMessage(
          localCsv
            ? (destination
                ? "Workspace saved. "
                : "Workspace download started. ") + csvBackupNote
            : destination
              ? `Workspace saved to ${destination.name}. Further edits autosave only in this browser.`
              : "Workspace download started. Keep the .manifold file as a backup or to open on another device. Further edits autosave only in this browser, not to that file.",
        );
    } catch (error) {
      setMessage(`Could not save workspace file: ${(error as Error).message}`);
    }
  };
  const downloadJsonCanvas = () => {
    try {
      const map = workspace.exportJsonCanvas(workspaceEdits);
      downloadJson(
        new Blob([map.text], { type: "application/json" }),
        map.filename,
      );
      setMessage(
        `JSON Canvas map downloaded (${map.nodeCount} ${map.nodeCount === 1 ? "card" : "cards"}). It contains worksheet text only. Use .manifold to save the full workspace.`,
      );
    } catch (error) {
      setMessage(
        `Could not export JSON Canvas map: ${(error as Error).message}`,
      );
    }
  };
  const downloadDesignBrief = () => {
    try {
      const name =
        session.state.title ?? linkedTitle ?? "Manifold Design Brief";
      const html = buildDesignBriefHtml(page, name);
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "manifold-design-brief";
      downloadJson(
        new Blob([html], { type: "text/html;charset=utf-8" }),
        `${slug}-brief.html`,
      );
      setMessage(`Exported standalone HTML design brief (${slug}-brief.html).`);
    } catch (error) {
      setMessage(
        `Could not export HTML design brief: ${(error as Error).message}`,
      );
    }
  };
  const targetAt = (x: number, y: number): LinkTarget | undefined => {
    const hit = document.elementFromPoint(x, y),
      object = hit?.closest<HTMLElement>(
        "[data-region-id],[data-view-id],[data-plot-id],[data-tool-id]",
      );
    if (!object) return;
    if (object.dataset.toolId)
      return object.dataset.artifactId
        ? {
            artifact: object.dataset.artifactId,
            view: object.dataset.artifactId,
          }
        : object.dataset.modelObject
          ? { region: object.dataset.modelObject }
          : undefined;
    if (object.dataset.viewId)
      return {
        artifact: object.dataset.artifactId!,
        view: object.dataset.viewId,
      };
    if (object.dataset.regionId)
      return {
        region: object.dataset.regionId,
        symbol:
          hit?.closest("[data-symbol]")?.getAttribute("data-symbol") ||
          undefined,
      };
    return {
      unsupported:
        "This plot does not declare this linking interaction. Connect to its equation instead.",
    };
  };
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
  pointerHandlersRef.current = {
    move(event: globalThis.PointerEvent) {
      const data = dataGesture.current,
        link = linkGesture.current,
        gesture = data || link;
      if (
        gesture?.pointer !== event.pointerId ||
        (!gesture.moved &&
          Math.hypot(
            event.clientX - gesture.client.x,
            event.clientY - gesture.client.y,
          ) < 5)
      )
        return;
      event.preventDefault();
      if (!gesture.moved && link) {
        setCanvasSelection([]);
        setSelected(link.source);
        setTerm(undefined);
        setOverlay("none");
      }
      gesture.moved = true;
      suppressCanvasClick.current = true;
      linkPreviewFrame.schedule({
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    },
    up(event: globalThis.PointerEvent) {
      const dg = dataGesture.current;
      if (dg && dg.pointer !== event.pointerId) return;
      if (dg) linkPreviewFrame.cancel();
      dataGesture.current = undefined;
      if (dg?.moved) {
        setDataDrag(undefined);
        suppressCanvasClick.current = true;
        const target = targetAt(event.clientX, event.clientY)?.region;
        if (target && accepted.kinds[target] === "equation")
          openDataReview(
            dg.dataset,
            dg.columns,
            dataSelection?.dataset === dg.dataset ? dataSelection.rows : [],
            target,
          );
        else
          setMessage("Drop selected columns onto a mathematical relationship.");
        return;
      }
      const g = linkGesture.current;
      if (g && g.pointer !== event.pointerId) return;
      if (g) linkPreviewFrame.cancel();
      linkGesture.current = undefined;
      if (!g?.moved) return;
      suppressCanvasClick.current = true;
      const target = targetAt(event.clientX, event.clientY);
      setLinkDrag(undefined);
      if (target?.region === g.source) return;
      setLinkMenu({
        source: g.source,
        at: canvasPoint(event.clientX, event.clientY),
        mode: target ? "review" : "actions",
        target,
      });
    },
    cancel(event: Event) {
      const gesture = dataGesture.current || linkGesture.current;
      if (
        gesture &&
        "pointerId" in event &&
        event.pointerId !== gesture.pointer
      )
        return;
      linkPreviewFrame.cancel();
      dataGesture.current = undefined;
      setDataDrag(undefined);
      linkGesture.current = undefined;
      setLinkDrag(undefined);
    },
  };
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
  const linkReview = useMemo(():
    | {
        label: string;
        edit?: ConnectionEdit;
        artifact?: Artifact;
        error?: string;
      }
    | undefined => {
    if (!linkingSource || !linkingTarget) return;
    try {
      if (linkingTarget.unsupported) throw Error(linkingTarget.unsupported);
      if (linkingTarget.region) {
        const edit = planConnection(
          page,
          linkingSource,
          linkingTarget.region,
          linkingTarget.symbol,
        );
        return { label: edit.label, edit };
      }
      const a = artifacts.find((v) => v.id === linkingTarget.artifact),
        s = accepted.statements.get(linkingSource);
      if (!a || !s) throw Error("This object is no longer available.");
      if (s.relation !== "=") {
        const edit = planConnection(page, linkingSource, a.output);
        return {
          label: edit.label,
          edit,
          artifact: { ...a, requirement: linkingSource },
        };
      }
      const input =
        accepted.kinds[linkingSource] === "quantity" ? linkingSource : a.input;
      const output =
        accepted.kinds[linkingSource] === "equation" ? linkingSource : a.output;
      if (!ancestors(accepted, output).includes(input))
        throw Error("Choose a plot whose result depends on this quantity.");
      const x = accepted.statements.get(input)!,
        y = accepted.statements.get(output)!,
        q = accepted.solved.values.get(x.name)!;
      const value = q.absolute ? q.value - 273.15 : q.value,
        delta = Math.abs(value) || 1;
      const changed = makeArtifact(
        page,
        output,
        `Plot ${y.name} versus ${x.name} from ${value - delta * 0.75} to ${value + delta * 1.5}`,
      );
      return {
        label: `Plot ${y.name} against ${x.name}`,
        artifact: {
          ...a,
          input,
          output,
          low: changed.low,
          high: changed.high,
          request: changed.request,
          code: undefined,
          requirement: output === a.output ? a.requirement : undefined,
        },
      };
    } catch (e) {
      return {
        label: "Cannot connect these objects",
        error: (e as Error).message,
      };
    }
  }, [
    page,
    artifacts,
    linkingSource,
    linkingTarget?.region,
    linkingTarget?.artifact,
    linkingTarget?.symbol,
    linkingTarget?.unsupported,
    accepted,
  ]);
  const connectionPreview = useMemo(() => {
    if (!linkReview?.edit) return;
    const draftSession = new RegionSession(
      page,
      () => [],
      session.document,
      artifacts,
      true,
    );
    if (!draftSession.connect(linkReview.edit).ok) return;
    const projection = project(draftSession.state),
      statement = projection.statements.get(linkReview.edit.target);
    return {
      error: projection.errors.get(linkReview.edit.target),
      value: statement && projection.solved.values.get(statement.name),
      kind: projection.kinds[linkReview.edit.target],
    };
  }, [page, linkReview]);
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
  const connectionNodes =
    linkMenu?.mode === "inspect"
      ? [
          ...Object.values(accepted.bindings[linkMenu.source] || {}).map(
            (id) => ({ id, relation: "Input" }),
          ),
          ...page.regions
            .filter(
              (r) =>
                Object.values(accepted.bindings[r.id] || {}).includes(
                  linkMenu.source,
                ) ||
                (!accepted.statements.has(r.id) &&
                  Object.entries(page.links?.[r.id] || {}).some(
                    ([name, id]) =>
                      id === linkMenu.source &&
                      accepted.texts[r.id].includes(name),
                  )),
            )
            .map((r) => ({
              id: r.id,
              relation:
                accepted.kinds[r.id] === "constraint"
                  ? "Requirement"
                  : "Used by",
            })),
        ].filter((v, i, all) => all.findIndex((w) => w.id === v.id) === i)
      : [];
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
  const requestedLink = useMemo(() => {
    if (!palette) return;
    const match =
      /^(?:use|connect)\s+([A-Za-z_][A-Za-z_0-9]*)\s+(?:for|to)\s+([A-Za-z_][A-Za-z_0-9]*)(?:\s+(?:in|of)\s+([A-Za-z_][A-Za-z_0-9]*))?\s*$/i.exec(
        query,
      );
    if (!match) return;
    const source =
      accepted.sources[match[1]]?.length === 1
        ? accepted.sources[match[1]][0]
        : undefined;
    if (!source) return;
    const choices = connectionChoices(page, source).filter((c) =>
      match[3]
        ? accepted.statements.get(c.edit.target)?.name === match[3] &&
          c.symbol === match[2]
        : c.symbol === match[2] ||
          accepted.statements.get(c.edit.target)?.name === match[2],
    );
    return choices.length === 1 ? choices[0] : undefined;
  }, [palette, query, page, accepted]);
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
  const fileLinkNotice = {
    watching: "",
    waiting:
      "File changed on disk. Waiting for the current canvas activity to finish.",
    permission:
      "File updates paused. Manifold needs permission to read the linked file.",
    unavailable:
      "The linked file is unavailable. Updates resume when Manifold can read it again.",
    invalid:
      "The file changed on disk but could not be opened. The current canvas is unchanged.",
    "different-file":
      "The linked file now contains a different workspace. Open it separately to view it.",
    "local-changes":
      "The file changed on disk and this canvas has local changes. Your work is preserved. Open the file separately to see the disk version.",
    "link-save-failed":
      "The canvas was updated, but the file link could not be saved for next time.",
  }[fileLink.status];
  const [fileNoticeDismissed, setFileNoticeDismissed] = useState(false);
  useEffect(() => setFileNoticeDismissed(false), [fileLinkNotice]);
  const visibleFileNotice = !fileNoticeDismissed && fileLinkNotice;
  const agentCanvas: import("../assistantCanvas").AssistantCanvasPort = {
    startExploration: (offer) => {
      if (
        session.document.id !== offer.documentId ||
        session.state.active !== offer.contextId
      )
        return "The worksheet changed. Ask for a fresh exploration.";
      if (
        workspaceEdits.read().editing ||
        exploration ||
        gestureActive ||
        spatial.moving() ||
        session.foundation.preview()
      )
        return "Finish or cancel the current edit or preview first.";
      const id = CSS.escape(offer.input);
      const root = dashboard
        ? reviewHost.current?.querySelector(".canvas-dashboard-pane")
        : canvas.current;
      const anchor =
        root?.querySelector(
          `[data-quantity-id="${id}"],[data-region-id="${id}"] .er-number`,
        ) ?? undefined;
      const { range, unit } = explorationRange(page, offer);
      const others = offer.trial?.others?.map((o) => {
        const { range, unit } = explorationRange(page, o);
        return {
          input: o.input,
          value: unit.toBase(o.value),
          range,
          focusRange: true,
          reference:
            o.reference === undefined ? undefined : unit.toBase(o.reference),
        };
      });
      setTrialDisplay({ input: offer.input, output: offer.response?.output });
      setSelectionDetail(undefined);
      startVariation(
        offer.input,
        anchor?.closest("[data-model-id]") ?? anchor,
        range,
        offer.trial ? unit.toBase(offer.trial.value) : undefined,
        {
          others,
          reference:
            offer.trial?.reference === undefined
              ? undefined
              : unit.toBase(offer.trial.reference),
        },
      );
      if (
        window.innerWidth < 980 ||
        assistantPresentation.floating ||
        assistantPresentation.readingExpanded
      )
        setAssistantPresentation((value) => ({
          ...value,
          minimized: true,
          readingExpanded: false,
        }));
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLInputElement>(
            '.er-exploration-controls input[type="range"]',
          )
          ?.focus({ preventScroll: true }),
      );
    },
    inspect: () => ({
      ...(shelf.target.current
        ? "goals" in shelf.target.current
          ? {
              jointTarget: shelf.findingTradeoffs.current
                ? { ...shelf.target.current, tradeoffs: true }
                : shelf.target.current,
            }
          : { trialTarget: shelf.target.current }
        : pullAttention.current && snapshot
          ? { trialTarget: pullAttention.current }
          : {}),
      ...(shelf.boundary.current
        ? {
            jointBoundary: shelf.boundary.current.request,
            ...(shelf.boundary.current.point
              ? { boundaryPoint: shelf.boundary.current.point }
              : {}),
          }
        : {}),
      ...(shelf.sensitivity.current
        ? { jointSensitivity: shelf.sensitivity.current }
        : {}),
      ...(liveAttention.current && live?.version === acceptedDocument
        ? { liveDesign: liveAttention.current }
        : searchAttention()
          ? { liveDesign: searchAttention() }
          : {}),
      ...(shelf.attention
        ? {
            candidateShelf: {
              ...shelf.attention,
              ...(shelf.crossover.current
                ? {
                    crossover: shelf.crossover.current.request,
                    crossoverValue: shelf.crossover.current.value,
                    crossoverY: shelf.crossover.current.y,
                  }
                : {}),
              ...(!shelf.view.library && shelf.assumptions.current
                ? { assumptionDiscovery: shelf.assumptions.current }
                : {}),
              ...(!shelf.view.library && shelf.robustRequest.current
                ? { robustSearch: shelf.robustRequest.current }
                : {}),
              ...(!shelf.view.library && shelf.robustness.current
                ? { robustness: shelf.robustness.current }
                : {}),
            },
          }
        : {}),
      theme,
      ...(comparingBaseline && { comparingBaseline }),
      workspaceStyle: focusWorkspace ? "focus" : "standard",
      ...(variation && exploration
        ? {
            exploration: activeExploration(
              page,
              exploration.input,
              exploration.value,
              variation.range,
              designPanel
                ? {
                    ...trialState,
                    reference: variation.reference,
                    others: variation.others,
                  }
                : undefined,
            ),
          }
        : {}),
      selection: [
        ...new Set(
          (canvasSelection.length
            ? canvasSelection
            : [areaSelection || selected || selectedId]
          ).filter((id): id is string => !!id),
        ),
      ],
      tabs: {
        active: tabViews.tabs.active,
        compare: tabViews.tabs.compare,
        items: tabViews
          .live()
          .items.map(
            ({
              id,
              name,
              scope,
              camera,
              view,
              selected,
              selection,
              dashboard,
            }) => ({
              ...(dashboard
                ? {
                    dashboard: dashboard.filter((key) =>
                      page.models?.some((m) => m.id === key),
                    ),
                  }
                : {}),
              id,
              name,
              scope,
              camera,
              view,
              selected,
              selection: selection.slice(0, 256),
            }),
          ),
      },
      presentation: {
        comparison:
          agentPreview === undefined
            ? (pair ?? null)
            : agentPreview
              ? "proposal"
              : null,
        zoomBand: zoomBand(zoom),
        canvasLens,
        minimap: showMinimap,
        density: density.density,
        mode: presenting ? "present" : focusWorkspace ? "explore" : "worksheet",
        inspector: inspectorId ?? null,
        relationshipLens: lensId ? lensView.current : null,
        overlay,
        dependencyRoot:
          overlay === "dependencies"
            ? (selectedId ?? expansionId ?? null)
            : null,
        detailOverrides: hierarchy.detail,
      },
      point: assistantPoint,
      scope: hierarchy.scope,
      viewport: {
        scroll: viewportScroll(canvas.current),
        zoom: canvasZoom(canvas.current, zoom),
        zoomSpeed: navigation.zoomSpeed,
        width: canvas.current?.clientWidth,
        height: canvas.current?.clientHeight,
      },
      frames: spatial.frames,
    }),
    capture: async (args) => {
      if (dashboard)
        throw Error(
          "Dashboard capture is unavailable. Use inspect_canvas with the active tab ID in tabIds to inspect models and connections.",
        );
      const root = canvas.current;
      if (!root) throw Error("Canvas is not visible");
      const expected = session.document;
      const image = await captureAssistantCanvas(root, zoom, expected.id, args);
      if (session.document !== expected)
        throw Error("Canvas changed during capture; inspect it again");
      return image;
    },
  };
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
  const openWorkspace = async (file: File, handle?: WorkspaceFileHandle) => {
    try {
      const search = await workspace.open(
        file,
        workspaceEdits,
        handle && { handle, version: fileVersion(file) },
      );
      if (search) window.location.href = search;
      else setMessage("Finish or cancel pending edits before continuing.");
    } catch (error) {
      setMessage(`Could not open workspace: ${(error as Error).message}`);
    }
  };
  const pickWorkspace = async () => {
    const picker = artifactMode ? workspaceFilePicker() : undefined;
    if (!picker) {
      workspaceFile.current?.click();
      return;
    }
    try {
      const [handle] = await picker({
        types: [
          {
            description: "Manifold workspace",
            accept: { "application/json": [".manifold", ".json"] },
          },
        ],
      });
      if (handle)
        await openWorkspace(
          await handle.getFile(),
          /\.manifold$/i.test(handle.name) ? handle : undefined,
        );
    } catch (error) {
      const { name, message } = error as Error;
      if (name === "SecurityError" || name === "NotSupportedError")
        workspaceFile.current?.click();
      else if (name !== "AbortError")
        setMessage(`Could not open workspace: ${message}`);
    }
  };
  const newCanvas = async () => {
    try {
      const search = await workspace.newCanvas(workspaceEdits);
      if (search) window.location.href = search;
      else setMessage("Finish or cancel pending edits before continuing.");
    } catch (error) {
      setMessage((error as Error).message);
    }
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
  const fitObjectId = (element: Element) =>
    element.closest<SVGElement>("[data-drawing-id]")?.dataset.drawingId ||
    canvasObjectId(element);
  const actionTarget = (element: Element) => {
    const hit = element.closest<HTMLElement>(canvasObjectSelector);
    if (!hit) return;
    if (hit.dataset.regionId) return hit.dataset.regionId;
    if (hit.dataset.modelId) return hit.dataset.modelId;
    const plot = page.plots.find((p) => p.id === hit.dataset.plotId);
    const artifact = artifacts.find(
      (a) =>
        a.id === hit.dataset.viewId ||
        a.views?.some((v) => v.id === hit.dataset.viewId),
    );
    return (
      plot?.output ||
      artifact?.output ||
      spatial.scene.tools.find((t) => t.id === hit.dataset.toolId)?.object ||
      page.dataRelations?.find((r) => r.id === hit.dataset.dataRelationId)
        ?.output
    );
  };
  const actionDetail = (
    element: Element,
    owner?: string,
  ): CommandSelection | undefined => {
    if (!owner) return;
    const symbol =
      element.closest<HTMLElement>("[data-symbol]")?.dataset.symbol;
    if (symbol) return { kind: "term", owner, symbol };
    if (element.closest(".er-result")) return { kind: "result", owner };
    const plot = element.closest<HTMLElement>("[data-plot-id]")?.dataset.plotId;
    if (plot) return { kind: "plot", owner, view: plot };
    const view = element.closest<HTMLElement>("[data-view-id]")?.dataset.viewId;
    if (view)
      return {
        kind: "plot",
        owner,
        view: artifacts.find(
          (a) => a.id === view || a.views?.some((v) => v.id === view),
        )?.id,
      };
  };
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
  const revealCanvasObject = async (
    id: string,
    input?: string,
    center = false,
  ) => {
    const views = [...session.document.views.entries()]
      .filter(([, view]) => view.reference.item === id)
      .map(([viewId]) => viewId);
    const targets = [
      id,
      ...views,
      ...(
        session.artifacts.find((artifact) => artifact.id === id)?.views ?? []
      ).map(({ id }) => id),
    ];
    const selectors = targets
      .flatMap((target) =>
        [
          "region",
          "view",
          "plot",
          "model",
          "drawing",
          "tool",
          "data-relation",
        ].map((kind) => `[data-${kind}-id="${CSS.escape(target)}"]`),
      )
      .join(",");
    revealAreaCanvas.current?.();
    if (relationshipNav.focus) relationshipNav.restore();
    if (foldedRows.has(id)) setSelected(id);
    if (!hierarchy.visible(id)) hierarchy.reveal(id);
    const group = spatial.scene.groups.find((group) =>
      group.members.some((member) => targets.includes(member)),
    );
    if (group && !spatial.revealMember(id)) spatial.focusObject(group.id);
    // Scope/workspace changes publish before their DOM and camera updates.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const element = [...(canvas.current?.querySelectorAll(selectors) || [])]
      .map((node) =>
        input === undefined
          ? node
          : node.getAttribute("data-comparison") === "true"
            ? null
            : node.querySelector(`[data-model-input="${CSS.escape(input)}"]`),
      )
      .find((node) => node && node.getClientRects().length > 0);
    if (!element) return false;
    revealCanvasElement(element, {
      block: center ? "center" : "nearest",
      inline: center ? "center" : "nearest",
    });
    const color =
      getComputedStyle(element).getPropertyValue("--canvas-accent") ||
      "#8069bb";
    const highlight = {
      outline: `3px solid ${color}`,
      outlineOffset: "4px",
    };
    element.animate(
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? [highlight, highlight]
        : [
            highlight,
            highlight,
            {
              outline: "3px solid transparent",
              outlineOffset: "4px",
            },
          ],
      { duration: 2200 },
    );
    return true;
  };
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
  const commitWorksheetInputs = (
    inputs: Record<string, number>,
    sourceLabel = "Canvas action",
  ) => {
    const valid = Object.entries(inputs).filter(
      ([id, val]) =>
        Number.isFinite(val) && canVaryInput(session.state, accepted, id),
    );
    if (!valid.length) return;
    try {
      session.atomic((staged) => {
        for (const [id, val] of valid) {
          const cleanVal =
            String(val).length > 8 ? Number(val.toPrecision(4)) : val;
          const prop = proposeValue(staged.state, id, cleanVal);
          staged.write(id, prop.text);
        }
      });
      setLiveTrial(undefined);
      setMessage(
        `Committed ${valid.length} input${valid.length === 1 ? "" : "s"} from ${sourceLabel}. Undo reverts.`,
      );
    } catch (err) {
      setMessage((err as Error).message);
    }
  };
  const commitLiveTrial = () => {
    if (!liveTrial) return;
    commitWorksheetInputs(liveTrial.inputs, liveTrial.source);
    setLiveTrial(undefined);
  };
  const systemHealth = useMemo(() => {
    if (!page.regions.length) return null;
    try {
      const ev = createUnifiedEvaluator(page, {
        includeGeometry: true,
        includeTransient: true,
        allScenarios: page.contexts.length > 1,
      }).evaluate(liveTrial?.inputs);
      if (ev.gates.length === 0) return null;
      return {
        total: ev.gates.length,
        passed: ev.gates.length - ev.violatedCount,
        failing: ev.violatedCount,
        pass: ev.pass,
      };
    } catch {
      return null;
    }
  }, [page, liveTrial?.inputs]);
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
  const leaderRegion = useMemo(() => {
    let bestId: string | undefined;
    let bestVal = -Infinity;
    let goalKey: string | undefined;
    for (const [id, probe] of canvasProbes.current) {
      if (!probe.match || probe.score == null) continue;
      if (!goalKey) goalKey = probe.goal.id + ":" + probe.goal.mode;
      if (probe.goal.id + ":" + probe.goal.mode !== goalKey) continue;
      const rank = probe.goal.mode === "max" ? probe.score : -probe.score;
      if (rank > bestVal) {
        bestVal = rank;
        bestId = id;
      }
    }
    return bestId;
  }, [page, canvasLens, selected, linked]);
  const startBranchPeel = (e: React.PointerEvent, sourceId: string) => {
    const view = page.regions.find((r) => r.id === sourceId)?.liveView;
    const origin = page.layout[sourceId];
    const probe = canvasProbes.current.get(sourceId);
    const el = canvas.current;
    if (!view || !origin || !probe?.forkAt || !el) return;
    e.preventDefault();
    e.stopPropagation();
    const scale = canvasZoom(el, zoom);
    const rect = el.getBoundingClientRect();
    const scroll = canvasScroll(el);
    const grabX = (e.clientX - rect.left + scroll.x) / scale - origin.x;
    const grabY = (e.clientY - rect.top + scroll.y) / scale - origin.y;
    let currentAt = { x: origin.x + 24, y: origin.y + 24 };
    setBranchPeel({
      sourceId,
      title: view.title,
      origin: {
        x: origin.x,
        y: origin.y,
        width: view.width,
        height: view.height,
      },
      at: currentAt,
    });
    const onMove = (ev: PointerEvent) => {
      const s = canvasZoom(el, zoom);
      const sc = canvasScroll(el);
      const r = el.getBoundingClientRect();
      currentAt = {
        x: Math.max(0, Math.round((ev.clientX - r.left + sc.x) / s - grabX)),
        y: Math.max(0, Math.round((ev.clientY - r.top + sc.y) / s - grabY)),
      };
      setBranchPeel((prev) => (prev ? { ...prev, at: currentAt } : prev));
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey, true);
      setBranchPeel(undefined);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        cleanup();
      }
    };
    const onUp = () => {
      const dropAt = currentAt;
      const moved = Math.hypot(dropAt.x - origin.x, dropAt.y - origin.y) >= 36;
      cleanup();
      if (moved) probe.forkAt?.(dropAt);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey, true);
  };
  const startSocketGesture = (fromId: string, e: React.PointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || !canvas.current) return;
    e.preventDefault();
    e.stopPropagation();
    const pos = positions(page)[fromId];
    if (!pos) return;
    const rect = canvas.current.getBoundingClientRect();
    const scroll = canvasScroll(canvas.current);
    const toWorld = (cx: number, cy: number) => ({
      x: (cx - rect.left + scroll.x) / zoom,
      y: (cy - rect.top + scroll.y) / zoom,
    });
    const startPt = toWorld(e.clientX, e.clientY);
    const startClient = { x: e.clientX, y: e.clientY };
    setSocketWire({
      x1: startPt.x,
      y1: startPt.y,
      x2: startPt.x,
      y2: startPt.y,
    });
    const onMove = (me: PointerEvent) => {
      const pt = toWorld(me.clientX, me.clientY);
      setSocketWire({ x1: startPt.x, y1: startPt.y, x2: pt.x, y2: pt.y });
    };
    const cleanup = () => {
      setSocketWire(undefined);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey, true);
    };
    const onKey = (ke: KeyboardEvent) => {
      if (ke.key === "Escape") {
        ke.preventDefault();
        cleanup();
      }
    };
    const onUp = (ue: PointerEvent) => {
      const moved = Math.hypot(
        ue.clientX - startClient.x,
        ue.clientY - startClient.y,
      );
      const hit = document
        .elementFromPoint(ue.clientX, ue.clientY)
        ?.closest<HTMLElement>("[data-region-id]")?.dataset.regionId;
      cleanup();
      if (hit && hit !== fromId && moved >= 12) {
        try {
          setSizingClosure(
            solveSizingClosure(page, { inputId: hit, targetId: fromId }),
          );
          return;
        } catch (err) {
          setMessage((err as Error).message);
          return;
        }
      }
      if (moved < 10) {
        placeSearch(fromId);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey, true);
  };
  const closureCandidate = useMemo(() => {
    if (canvasSelection.length !== 2) return undefined;
    const [a, b] = canvasSelection;
    const checkPair = (inputId: string, targetId: string) => {
      const inpStmt = accepted.statements.get(inputId);
      const tgtStmt = accepted.statements.get(targetId);
      if (!inpStmt || !tgtStmt || !quantityLiteral(inpStmt.expression))
        return undefined;
      const inpQty = responseQuantity(accepted, inputId);
      const tgtQty = responseQuantity(accepted, targetId);
      if (!inpQty || !tgtQty || !sameResponseUnits(inpQty, tgtQty))
        return undefined;
      if (!ancestors(accepted, targetId).includes(inputId)) return undefined;
      return {
        inputId,
        targetId,
        inputName: inpStmt.name || inputId,
        targetName: tgtStmt.name || targetId,
      };
    };
    return checkPair(a, b) ?? checkPair(b, a);
  }, [canvasSelection, accepted]);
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
  const gestureHint: { text: string; active?: boolean } | undefined =
    dashboard || systemActive || presenting
      ? undefined
      : branchPeel
        ? {
            text: "Drop anywhere on canvas to fork independent branch · Esc cancels",
            active: true,
          }
        : altHeld && hasSearchViews
          ? {
              text: "Alt held · Drag card header to peel branch · Hover another space to compare deltas",
              active: true,
            }
          : searchesSelected
            ? {
                text: "Linked comparison active · Drag either probe to compare live · Esc unlink",
                active: true,
              }
            : singleSearch || (selected && canvasProbes.current.has(selected))
              ? {
                  text: "Drag probe · Drag right rail or T for target · Click red wall to inspect · Right-click / Space pie · Alt+Drag peel",
                }
              : hasSearchViews
                ? {
                    text: "Shift+A Add · Shift+Click two spaces to compare · Alt+Hover deltas · 1–4 lenses · M minimap",
                  }
                : selected || canvasSelection.length
                  ? {
                      text: "Shift+Space radial pie · Right-click actions · Drag values to scrub",
                    }
                  : undefined;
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
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.shiftKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        e.stopPropagation();
        const pt = actionPointer.current ?? {
          x: window.innerWidth / 2,
          y: window.innerHeight / 3,
        };
        setAddPalette({ open: true, at: pt });
      } else if (e.shiftKey && (e.key === "!" || e.code === "Digit1")) {
        e.preventDefault();
        e.stopPropagation();
        fitAllRef.current();
      } else if (!e.shiftKey && e.key.toLowerCase() === "p" && !presenting) {
        e.preventDefault();
        e.stopPropagation();
        setReviewMode((v) => !v);
      } else if (!e.shiftKey && e.key.toLowerCase() === "f") {
        const focusId = canvasSelection[0] ?? selected;
        if (focusId) {
          e.preventDefault();
          e.stopPropagation();
          revealCommandObjectRef.current(focusId);
        } else {
          e.preventDefault();
          e.stopPropagation();
          fitAllRef.current();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [canvasSelection, selected]);
  const renderCard = (model: NestedModel, inDashboard: boolean) => (
    <ModelObject
      changeAppearance={(id, patch) => session.styleModel(id, patch)}
      onCausalLevers={() => setCausalTarget(model.id)}
      duplicate={() => {
        try {
          const res = session.duplicateScopedModel({ modelId: model.id });
          setSelected(res.modelId);
          setMessage(
            `Duplicated "${res.name}" with scoped prefix "${res.prefix}_*" (live & collision-free).`,
          );
        } catch (e) {
          setMessage((e as Error).message);
        }
      }}
      onStartWire={startWire}
      wireSource={wireDrag?.sourceId}
      wireCompat={wireCompatFor}
      switchVariant={(variantId) => {
        try {
          session.switchModelVariant(model.id, variantId);
          const v = model.variants?.find((x) => x.id === variantId);
          setMessage(`Switched ${model.name} → ${v?.name ?? variantId}`);
        } catch (e) {
          setMessage((e as Error).message);
        }
      }}
      addVariant={(variantName) => {
        try {
          const pNow = project(session.state);
          const eqs: Record<string, string> = {};
          for (const rid of model.members) {
            const txt = pNow.texts[rid];
            if (txt && txt.trim()) eqs[rid] = txt;
          }
          if (!Object.keys(eqs).length) {
            setMessage("Subsystem has no member equations to snapshot.");
            return;
          }
          const existing = model.variants ?? [];
          const nextList = existing.length
            ? [...existing]
            : [
                {
                  id: `var-base-${crypto.randomUUID().slice(0, 6)}`,
                  name: "Baseline",
                  equations: eqs,
                },
              ];
          const newId = `var-${crypto.randomUUID().slice(0, 8)}`;
          nextList.push({ id: newId, name: variantName, equations: eqs });
          session.setModelVariants(model.id, nextList, newId);
          setMessage(
            `Created variant "${variantName}" on ${model.name} — enter the block to customize its equations.`,
          );
        } catch (e) {
          setMessage((e as Error).message);
        }
      }}
      key={model.id}
      page={working}
      scrub={scrubFor}
      askAgent={(at) => askAboutObject(model.id, at)}
      toggleFold={() => toggleModelFold(model.id)}
      liveDesign={() => openLiveDesign(undefined, model.id)}
      openTab={() => tabViews.add(model.id)}
      datasets={datasetStates}
      model={model}
      at={places[model.id] || hierarchy.at(model.id)}
      dashboard={inDashboard}
      distant={!inDashboard && hierarchy.distant(model.id)}
      level={inDashboard ? "interface" : hierarchy.level(model.id)}
      override={hierarchy.detail[model.id] || "auto"}
      selected={selected === model.id}
      highlight={modelTrace}
      select={() => setSelected(model.id)}
      enter={() =>
        inDashboard
          ? tabViews.openWorksheet(model.id)
          : navigateAfterEditing(() => hierarchy.go(model.id))
      }
      inspect={inDashboard ? showSource : setModelTrace}
      openSource={inDashboard ? showSource : hierarchy.reveal}
      connect={setModelConnection}
      followModel={inDashboard ? tabViews.openWorksheet : hierarchy.go}
      review={() =>
        setModelReview({
          members: model.members,
          existing: model,
        })
      }
      setLevel={(level) => hierarchy.chooseDetail(model.id, level)}
      move={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        spatial.start(model.id, e, true);
      }}
      math={(id) => {
        const st = p.statements.get(id);
        return st ? (
          <MathLine
            statement={st}
            text={p.texts[id]}
            choose={() => {}}
            edit={() => {}}
          />
        ) : null;
      }}
    />
  );
  // A pull works from the worksheet slice captured at pointer-down. Each
  // frame replaces just this axis, even when the other inputs are held.
  function outcomeTrial(driver: string): OutcomeTrial | undefined {
    if (
      !trials.scrub ||
      editing ||
      measurementTrial ||
      gestureActive ||
      (exploration && !snapshot)
    )
      return;
    return {
      version: acceptedDocument,
      active: !!snapshot,
      comparing: comparingBaseline,
      range:
        variation?.input === driver
          ? variation.range
          : variation?.others?.find((a) => a.input === driver)?.range,
      preview: ({ input, output, low, high }, value, anchor, moving) => {
        if (
          workspaceEdits.read().editing ||
          spatial.moving() ||
          session.foundation.preview()
        )
          throw Error("Finish the current edit before trying a result.");
        trialFromProbe([{ input, value }], { low, high, anchor });
        setTrialDisplay({
          input,
          output,
          referenceId: trialState?.referenceId,
          origin: trialState?.origin ?? "plot",
          minimized: moving && (!snapshot || trialState?.minimized),
        });
        // Opening the trial can shrink the canvas. Keep the grip in place
        // through release and reveal the plot if its right edge was clipped.
        if (
          !moving &&
          (designPanel || (variation && variation.input !== input))
        ) {
          requestAnimationFrame(() => {
            const frame = canvas.current;
            if (
              anchor.isConnected &&
              frame &&
              anchor.getBoundingClientRect().right >
                frame.getBoundingClientRect().right
            )
              revealCanvasElement(anchor, { inline: "end", block: "nearest" });
          });
        }
      },
      restore: () => {
        if (session.document !== acceptedDocument) return;
        if (snapshot) resumeTrial(snapshot);
        else revertExploration();
        setTrialDisplay(trialDisplay);
      },
    };
  }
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
    <ExplorationControls
      key={`${exploration.context}:${variation.input}:${shelf.revision}`}
      addOutcome={
        trialState?.output &&
        !measurementTrial &&
        (trialState.view ?? "Plot") === "Plot" ? (
          <AddOutcome
            page={trialPage}
            output={trialState.output}
            axis={variation}
            others={variation.others}
            open={(target) =>
              setTrialDisplay({
                ...trialState,
                origin: "trace",
                view: "Target",
                target,
                comparisons: undefined,
                boundary: undefined,
              })
            }
          />
        ) : undefined
      }
      focus={
        designPanel && trialState
          ? {
              page,
              working: trialPage,
              display: trialState,
              saveCandidate: shelf.save,
              shelf,
              back: shelf.back,
              slicePage,
              others: variation.others,
              reference: variation.reference,
              referenceAction: (action) => {
                if (action !== "recall" && trialState.referenceId)
                  setTrialDisplay({ ...trialState, referenceId: undefined });
                referenceAction(action);
              },
              activate: (id) => startVariation(id),
              removeAxis: (id) => {
                if (trialState.referenceId)
                  setTrialDisplay({ ...trialState, referenceId: undefined });
                removeAxis(id);
              },
              update: setTrialDisplay,
              ask: (ids, question) =>
                openAssistant(
                  actionPointer.current ?? {
                    x: window.innerWidth / 2,
                    y: window.innerHeight / 2,
                  },
                  ids,
                  question,
                ),
            }
          : undefined
      }
      proposal={exploration}
      accepted={accepted}
      current={trialProjection}
      comparingBaseline={comparingBaseline}
      setComparingBaseline={setComparingBaseline}
      range={variation.range}
      anchor={explorationAnchor}
      change={(value) => exploreValue(variation.input, value, undefined, false)}
      changeRange={changeRange}
      accept={acceptExploration}
      keep={() => keepExploration(designPanel ? trialState?.output : undefined)}
      cancel={shelf.back ?? revertExploration}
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
        {actionMenu && (
          <CanvasActionMenu
            location={actionMenu}
            subject={choosingOverlap ? "Objects at this point" : menuSubject}
            label={choosingOverlap ? "Overlapping objects" : undefined}
            actions={
              choosingOverlap
                ? overlapChoices
                : actionMenu.mode === "pie"
                  ? primaryMenuItems
                  : [
                      ...overlapActions,
                      ...(menuContext?.target.kind === "canvas"
                        ? listActions
                        : compactContextActions(listActions)),
                    ]
            }
            close={() => setActionMenu(undefined)}
            search={() => paletteOpen("search")}
          />
        )}
        {authoringModel && (
          <Suspense fallback={<span role="status">Opening model editor…</span>}>
            <ModelDefinitionEditor
              session={session}
              buffers={editBuffers}
              initial={{
                label: "Engineering model",
                source: authoringModel.source,
              }}
              at={authoringModel.at}
              close={() => setAuthoringModel(undefined)}
              published={(id) => {
                setAuthoringModel(undefined);
                if (id)
                  requestAnimationFrame(() =>
                    revealCommandObject(id + ":view"),
                  );
              }}
            />
          </Suspense>
        )}
        {referenceEditor && (
          <ExternalReferenceEditor
            key={referenceEditor}
            initial={(() => {
              const region = page.regions.find((r) => r.id === referenceEditor);
              return region?.external
                ? {
                    id: region.id,
                    name: region.label || region.text,
                    reference: region.external,
                  }
                : undefined;
            })()}
            close={() => setReferenceEditor(undefined)}
            save={(name, reference) => {
              const id = session.reference(
                name,
                reference,
                {
                  x: viewportScroll(canvas.current).x / zoom + 120,
                  y: viewportScroll(canvas.current).y / zoom + 100,
                },
                hierarchy.scope,
                referenceEditor === "new" ? undefined : referenceEditor,
              );
              setReferenceEditor(undefined);
              setSelected(id);
            }}
          />
        )}
        {liveArchitecture && live && (
          <Suspense fallback={null}>
            <ArchitectureSearchDialog
              page={live.page}
              problem={liveArchitecture.problem}
              stale={live.version !== acceptedDocument || live.page !== page}
              unsaved
              startStressed={liveArchitecture.stress}
              close={() => compareArchitecture(undefined)}
              save={(request) => {
                guardLiveDesign();
                session.atomic((staged) => staged.saveArchitecture(request));
                compareArchitecture(undefined);
                setLive(undefined);
              }}
            />
          </Suspense>
        )}
        {explorer && (
          <Suspense fallback={null}>
            <DesignExplorer
              page={explorer.page}
              live={(id) => {
                openExplorer(undefined);
                openLiveDesign(id);
              }}
              source={explorer.source}
              selection={explorer.selection}
              stale={acceptedDocument !== explorer.version}
              close={() => openExplorer(undefined)}
              commit={(action) => {
                if (
                  session.document !== explorer.version ||
                  !beforeModelAction() ||
                  session.document !== explorer.version
                )
                  throw Error("The worksheet changed. Reopen Design Explorer.");
                const created = session.atomic((staged) => {
                  if (action.kind === "system") {
                    staged.editEngineeringProblem({
                      system: { problem: action.problem, spec: action.spec },
                    });
                    return;
                  }
                  if (action.kind === "architecture") {
                    const { kind: _kind, ...request } = action;
                    staged.saveArchitecture(request);
                    return;
                  }
                  if (action.kind === "remove") {
                    removeEngineeringProblem(staged, action.id);
                    return;
                  }
                  if (action.kind === "problem") {
                    const problem = saveEngineeringProblem(
                      staged,
                      action.settings,
                    );
                    if (action.copySystemFrom)
                      staged.editEngineeringProblem({
                        system: {
                          problem,
                          spec: systemGraph(staged.state, action.copySystemFrom)
                            .spec,
                        },
                      });
                    if (action.design && action.inputs)
                      keepProblemDesign(
                        staged,
                        problem,
                        action.inputs,
                        action.design,
                        action.stress,
                      );
                    else if (action.design)
                      keepProblemPoint(
                        staged,
                        problem,
                        action.settings.space.selected!,
                        action.design,
                      );
                    return;
                  }
                  const { target, space, design } = action;
                  const id =
                    typeof target === "string"
                      ? target
                      : staged.addPlot(target.output, target.input);
                  setDesignSpace(staged, id, space);
                  if (design)
                    keepDesignPoint(staged, id, space.selected!, design);
                  if (typeof target !== "string") return id;
                });
                if (created) {
                  setCanvasSelection([created]);
                  setSelected(created);
                  revealAreaCanvas.current?.();
                  requestAnimationFrame(() => revealCommandObject(created));
                }
              }}
            />
          </Suspense>
        )}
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
        <header className="er-header" aria-label="Document">
          <a
            href="?think=1&artifacts=1"
            className="er-brand"
            aria-label="Manifold home"
          >
            <img
              className="manifold-logo"
              src={themeAppearance[theme].icon}
              alt=""
            />
          </a>
          <input
            ref={workspaceFile}
            type="file"
            hidden
            aria-label="Open workspace file"
            accept=".manifold,.json,application/json"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void openWorkspace(file);
            }}
          />
          <CanvasCommandMenu label="File">
            <span className="er-command-heading">Document</span>
            <button
              aria-label="New canvas"
              title="New canvas · keep current work"
              onClick={() => void newCanvas()}
            >
              <FilePlus2 size={16} />
              <span>New document</span>
            </button>
            <button
              aria-label="Open workspace"
              title="Open a .manifold file · Ctrl/Cmd+O · keeps current work in this browser"
              aria-keyshortcuts="Control+O Meta+O"
              onClick={() => void pickWorkspace()}
            >
              <FileInput size={16} />
              <span>Open file…</span>
            </button>
            <button
              type="button"
              title="Download a text-only worksheet map, not a .manifold backup"
              onClick={downloadJsonCanvas}
            >
              <Download size={16} />
              <span>Export JSON Canvas map…</span>
            </button>
            <button
              type="button"
              title="Export a self-contained HTML engineering design review report with live decision matrix, crossover curves, mission timeline, and constraints"
              onClick={downloadDesignBrief}
            >
              <Download size={16} />
              <span>Export HTML design brief…</span>
            </button>
            {artifactMode && <small>{browserSaveStatus}</small>}
            {localCsv && <small>{csvBackupNote}</small>}
            {workspace.copyOutOfDate() && (
              <small>
                Canvas changed since you last saved or downloaded a file copy.
              </small>
            )}
            {saved.fileLink && (
              <>
                <small aria-label="Linked workspace file">
                  Linked file: {saved.fileLink.handle.name}. Canvas edits do not
                  write to this file.
                </small>
                {fileLinkNotice && <small>{fileLinkNotice}</small>}
                {fileLink.status === "permission" && (
                  <button onClick={() => void resumeFileUpdates()}>
                    Resume file updates
                  </button>
                )}
              </>
            )}
            <span className="er-command-heading">Insert</span>
            <button
              aria-label="Import CSV measurements"
              onClick={() => csvFile.current?.click()}
            >
              <span>Import CSV</span>
              <ArrowUpRight size={15} />
            </button>
            <button
              aria-label="Link CSV source"
              title="Keep a local, refreshable snapshot outside the workspace file"
              onClick={() => void linkCsv()}
            >
              <span>Link CSV</span>
              <ArrowUpRight size={15} />
            </button>
            <span className="er-command-heading">Physics Blocks (Scoped)</span>
            {PHYSICS_BLOCK_LIBRARY.map((block) => (
              <button
                key={block.id}
                type="button"
                title={block.summary}
                onClick={() => {
                  try {
                    const res = session.instantiatePhysicsBlock({
                      templateId: block.id,
                    });
                    setSelected(res.modelId);
                    setMessage(
                      `Placed scoped block "${res.name}" (${res.prefix}_*). Drag output pin ● to wire.`,
                    );
                  } catch (err) {
                    setMessage((err as Error).message);
                  }
                }}
              >
                <span>+ {block.name}</span>
                <small>{block.category}</small>
              </button>
            ))}
          </CanvasCommandMenu>
          <CanvasCommandMenu label="View">
            <WorkspaceModes
              layout={density}
              explore={focusWorkspace}
              toggle={toggleWorkspace}
              disabled={!!(editing || exploration || gestureActive)}
              present={() => setPresenting(true)}
            />
            {selectedId && (
              <button onClick={() => setLensId(selectedId)}>
                Relationship lens
              </button>
            )}
            {(!!page.problems?.length || liveSelection || live) && (
              <button aria-pressed={!!live} onClick={toggleLive}>
                <ChartNoAxesCombined size={16} />
                <span>Live design</span>
              </button>
            )}
            <button onClick={exploreDesigns}>
              <ChartNoAxesCombined size={16} />
              <span>Design Explorer</span>
            </button>
            <button aria-pressed={focusWorkspace} onClick={toggleWorkspace}>
              <PanelRightOpen size={16} />
              <span>
                {focusWorkspace
                  ? "Use standard workspace"
                  : "Use Focus workspace"}
              </span>
            </button>
            <span className="er-command-heading">Theme</span>
            <div className="er-theme-choices" role="group" aria-label="Theme">
              {CANVAS_THEMES.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={id === theme}
                  onClick={() => chooseTheme(id)}
                >
                  <img
                    width="24"
                    height="16"
                    alt=""
                    src={themeAppearance[id].icon}
                  />
                  {themeAppearance[id].label}
                  {id === theme && <Check size={13} aria-hidden="true" />}
                </button>
              ))}
            </div>
            <WorkspaceControls workspace={chrome} />
            <span className="er-command-heading">Canvas</span>
            <button
              onClick={organizeWorkspace}
              disabled={
                !!dashboard || (!page.regions.length && !page.models?.length)
              }
            >
              <LayoutGrid size={16} />
              <span>Organize workspace</span>
            </button>
            <button
              type="button"
              title="Arrange equations, subsystem blocks, and live trade cards into clean non-overlapping spatial zones"
              disabled={
                !!dashboard || (!page.regions.length && !page.models?.length)
              }
              onClick={() => {
                const res = session.tidyCanvas();
                setMessage(
                  res.movedCount > 0
                    ? `Tidied ${res.movedCount} canvas items into non-overlapping zones.`
                    : "Canvas zones are already tidy.",
                );
              }}
            >
              <LayoutGrid size={16} />
              <span>Tidy canvas zones</span>
            </button>
            <label className="er-zoom-preference">
              <span>Zoom speed</span>
              <select
                aria-label="Zoom speed"
                value={navigation.zoomSpeed}
                onChange={(event) => {
                  const value = event.target.value;
                  if (isCanvasZoomSpeed(value)) navigation.setZoomSpeed(value);
                }}
              >
                {Object.entries(CANVAS_ZOOM_SPEEDS).map(([key, speed]) => (
                  <option key={key} value={key}>
                    {speed.label}
                  </option>
                ))}
              </select>
            </label>
            {!!page.regions.length && (
              <button
                aria-label="Reveal layer"
                className={overlay !== "none" ? "is-active" : ""}
                onClick={() => {
                  revealAreaCanvas.current?.();
                  setOverlay(
                    overlay === "none"
                      ? "dependencies"
                      : overlay === "dependencies"
                        ? "requirements"
                        : "none",
                  );
                }}
              >
                <Layers size={16} />
                <span>
                  {overlay === "none"
                    ? "Reveal"
                    : overlay === "dependencies"
                      ? "Dependencies"
                      : "Requirements"}
                </span>
              </button>
            )}
            {!!page.regions.length && (
              <button
                aria-label="Canvas viewpoints"
                aria-expanded={spatial.viewMenu}
                onClick={() => spatial.setViewMenu(!spatial.viewMenu)}
              >
                <Bookmark size={15} />
                <span>Views</span>
              </button>
            )}
            {(page.models?.length || 0) > 1 && (
              <button
                aria-label="System overview"
                aria-pressed={systemActive}
                onClick={() => (systemActive ? closeSystem() : openSystem())}
              >
                <Link2 size={15} />
                <span>System</span>
              </button>
            )}
            {!page.regions.length && contexts.length <= 1 && (
              <small>View controls become available as you add content.</small>
            )}
          </CanvasCommandMenu>

          <div className="er-document-identity">
            <CanvasDocumentTitle
              title={title}
              session={session}
              buffers={editBuffers}
            />
            {artifactMode && (
              <span
                className="er-save-status"
                data-saved={session.isSaved && !storageError}
                data-error={!!storageError}
                aria-label="Workspace save status"
                title={
                  browserSaveStatus +
                  " · " +
                  (localCsv
                    ? csvBackupNote
                    : "Autosaved in this browser on this device only. Save a portable file for backup; it is not updated automatically.")
                }
              >
                <span>{browserSaveStatus}</span>
              </span>
            )}
          </div>
          {contexts.length === 1 && page.regions.length > 0 && (
            <button
              type="button"
              className="er-corner-add"
              data-add-corner=""
              title="Branch a corner-case operating scenario (e.g. Hot-High, Peak Load, EOL) to compare against Baseline with ghost overlays"
              onClick={() => {
                const id = session.branch();
                setMessage(
                  "Created corner scenario — edit inputs to compare against Baseline with live ghost overlays.",
                );
                if (id) setLiveTrial(undefined);
              }}
            >
              <GitBranch size={13} aria-hidden="true" />
              <span>+ Corner</span>
            </button>
          )}
          {contexts.length > 1 && (
            <div
              className="er-scenario-bar"
              role="group"
              aria-label="Design scenarios"
            >
              <div className="er-contexts">
                {contexts.length > 3 ? (
                  <label className="er-scenario-choice">
                    <GitBranch size={14} aria-hidden="true" />
                    <select
                      title={
                        "Scenario · " +
                        contexts.find((c) => c.id === page.active)?.label
                      }
                      aria-label="Design scenario"
                      value={page.active}
                      onChange={(e) => switchScenario(e.target.value)}
                    >
                      {contexts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={12} aria-hidden="true" />
                  </label>
                ) : (
                  contexts.map((c) => (
                    <button
                      key={c.id}
                      title={c.label}
                      aria-pressed={page.active === c.id}
                      className={c.id !== "original" ? "er-alternative" : ""}
                      onClick={() => switchScenario(c.id)}
                    >
                      <span>{c.label}</span>
                    </button>
                  ))
                )}
                <button
                  type="button"
                  className="er-corner-plus"
                  data-add-corner=""
                  aria-label="Add corner scenario"
                  title="Branch another corner-case operating scenario"
                  onClick={() => {
                    session.branch();
                    setLiveTrial(undefined);
                    setMessage(
                      "Created corner scenario — edit inputs to compare against Baseline.",
                    );
                  }}
                >
                  +
                </button>
                <button
                  aria-label="Compare designs"
                  title="Compare designs"
                  aria-pressed={!!pair}
                  onClick={() =>
                    setDesigns(
                      pair
                        ? undefined
                        : {
                            left: "original",
                            right:
                              page.active === "original"
                                ? contexts.at(-1)!.id
                                : page.active,
                          },
                    )
                  }
                >
                  <GitCompareArrows size={16} />
                </button>
                {(!artifactMode ||
                  !artifacts.length ||
                  page.plots.length > 0) && (
                  <button
                    aria-label="Overlay original"
                    title="Overlay original"
                    aria-pressed={compare}
                    onClick={() => {
                      setCompare(!compare);
                      setTerm(undefined);
                      if (!comparison && selectedId && comparisonContext)
                        setComparison({
                          context: comparisonContext,
                          output:
                            responseFor(page, selectedId)?.output || selectedId,
                        });
                    }}
                  >
                    <Layers size={16} />
                  </button>
                )}
              </div>
            </div>
          )}
          {systemHealth && !dashboard && !presenting && (
            <button
              type="button"
              className="er-health-pill"
              data-system-health=""
              data-pass={systemHealth.pass ? "true" : "false"}
              aria-pressed={jointSolverOpen}
              title={
                systemHealth.pass
                  ? `All ${systemHealth.total} unified gates pass (Math + 2D + ODE + Corners) — click to open Unified Inspector`
                  : `${systemHealth.failing} of ${systemHealth.total} unified gates failing — click to run Joint Solve All`
              }
              onClick={() => {
                setCausalTarget(undefined);
                setInspectorOpen(false);
                setJointSolverOpen((v) => !v);
              }}
            >
              <span className="er-health-dot" aria-hidden="true" />
              <span>
                {systemHealth.pass
                  ? `${systemHealth.passed}/${systemHealth.total} Gates`
                  : `${systemHealth.failing} Failing · Solve`}
              </span>
            </button>
          )}
          <div className="wc-toolbar-slot wc-toolbar-top" ref={topToolbar} />
          <div
            className="er-document-actions"
            role="group"
            aria-label="Document actions"
          >
            <div className="er-mcp-status-host" ref={setMcpStatusHost} />
            {!dashboard && !presenting && page.regions.length > 0 && (
              <>
                {!reviewMode && (
                  <button
                    type="button"
                    className="er-review-pill er-review-hide"
                    data-tidy-canvas=""
                    aria-label="Tidy system layout"
                    title="Arrange inputs, equations, catalogs, and live cards into clean non-overlapping spatial zones"
                    onClick={() => {
                      const res = session.tidyCanvas();
                      setMessage(
                        res.movedCount > 0
                          ? `Tidied ${res.movedCount} items into clean zones.`
                          : "Canvas zones are already tidy.",
                      );
                      requestAnimationFrame(() =>
                        requestAnimationFrame(() => fitAllRef.current()),
                      );
                    }}
                  >
                    <LayoutGrid size={13} />
                    <span>Tidy</span>
                  </button>
                )}
                <button
                  type="button"
                  className="er-review-pill"
                  data-review-toggle=""
                  aria-label={
                    reviewMode
                      ? "Exit executive review mode"
                      : "Executive review mode"
                  }
                  title="Toggle Live Executive Review Mode (P) — hides authoring chrome while keeping scenarios & charts live"
                  aria-pressed={reviewMode}
                  onClick={() => setReviewMode((v) => !v)}
                >
                  <Presentation size={13} />
                  <span>{reviewMode ? "Exit Review" : "Review"}</span>
                </button>
              </>
            )}
            {!dashboard && !presenting && page.regions.length > 0 && (
              <button
                type="button"
                className="er-inspector-toggle"
                data-inspector-toggle=""
                aria-label="Engineering inspector dock"
                title="Toggle Unified Engineering Inspector Dock (System Solve, Causal Levers, CSV Calibrate & Visual Builders)"
                aria-pressed={
                  inspectorOpen || jointSolverOpen || !!causalTarget
                }
                onClick={() => {
                  if (inspectorOpen || jointSolverOpen || causalTarget) {
                    setInspectorOpen(false);
                    setJointSolverOpen(false);
                    setCausalTarget(undefined);
                  } else {
                    setInspectorOpen(true);
                  }
                }}
              >
                <SlidersHorizontal size={14} />
              </button>
            )}
            <button
              className="focus-toggle"
              aria-label="Focus workspace"
              title={
                focusWorkspace
                  ? "Return to standard workspace"
                  : "Focus workspace · explore inputs across plots, tables and math"
              }
              aria-pressed={focusWorkspace}
              onClick={toggleWorkspace}
            >
              <PanelRightOpen size={15} />
            </button>
            <button
              aria-label="Search objects and commands"
              title="Search objects and commands"
              onClick={() => paletteOpen("search")}
            >
              <Search size={15} />
              <kbd>
                {shortcutPreferences.bindings["search.open"][0]?.replace(
                  "Mod",
                  /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl",
                ) || "—"}
              </kbd>
            </button>
            <button
              aria-label={savePicker ? "Save file" : "Download file"}
              className="er-download-button"
              title={`${savePicker ? "Choose where to save" : "Download"} a .manifold file · Ctrl/Cmd+S · separate from browser autosave`}
              aria-keyshortcuts="Control+S Meta+S"
              onClick={() => void saveWorkspaceFile()}
            >
              {savePicker ? <Save size={16} /> : <Download size={16} />}
            </button>
            <button
              ref={assistantButton}
              type="button"
              className="er-agent-button"
              aria-label="Ask assistant"
              aria-haspopup="dialog"
              title="Ask assistant"
              onClick={() => {
                const rect = canvas.current?.getBoundingClientRect();
                if (
                  openAssistant(
                    lastCanvasPress.current?.point ||
                      actionPointer.current || {
                        x: rect
                          ? rect.left + rect.width / 2
                          : window.innerWidth / 2,
                        y: rect
                          ? rect.top + rect.height / 2
                          : window.innerHeight / 2,
                      },
                  )
                ) {
                  setExternalAgentSetupOpen(false);
                  externalAgentSetupTrigger.current = null;
                }
              }}
            >
              <Sparkles size={16} aria-hidden="true" />
              <span>Ask</span>
            </button>
          </div>
        </header>
        {spatial.focus && (
          <button className="cs-focus-return" onClick={spatial.restoreFocus}>
            <ArrowLeft size={14} />
            Return to canvas
          </button>
        )}
        {spatial.viewMenu && (
          <aside className="cs-viewpoints" aria-label="Saved canvas viewpoints">
            <header>
              <b>Canvas views</b>
              <button
                aria-label="Close canvas views"
                onClick={() => spatial.setViewMenu(false)}
              >
                <X size={14} />
              </button>
            </header>
            {spatial.scene.viewpoints.map((v) => (
              <button
                className="cs-viewpoint-row"
                key={v.id}
                onClick={() => spatial.restoreViewpoint(v, hierarchy.viewpoint)}
              >
                {v.name}
              </button>
            ))}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                spatial.saveViewpoint(viewName, hierarchy.scope);
                setViewName("");
              }}
            >
              <input
                aria-label="Viewpoint name"
                placeholder="Name this view"
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
              />
              <button disabled={!viewName.trim()} type="submit">
                Save
              </button>
            </form>
            {spatial.scene.closed?.map((id) => (
              <button
                className="cs-viewpoint-row"
                key={id}
                onClick={() =>
                  spatial.setScene((s) => ({
                    ...s,
                    closed: s.closed?.filter((v) => v !== id),
                  }))
                }
              >
                Reopen {"artifact"}
              </button>
            ))}
          </aside>
        )}

        <WorkspaceDock
          topToolbar={topToolbar}
          canvasShell={(children) => (
            <CandidateLinks
              link={shelf.view.library ? shelf.preview.link : shelf.trade.link}
              investigate={designPanel ? shelf.investigate : undefined}
            >
              <CanvasPanes
                gestureHint={gestureHint}
                leftTools={
                  !dashboard && !systemActive && !presenting ? (
                    <LensToolbar
                      inline
                      lens={canvasLens}
                      setLens={setCanvasLens}
                      minimap={showMinimap}
                      toggleMinimap={() => setShowMinimap((prev) => !prev)}
                    />
                  ) : undefined
                }
                workflowRail={
                  !dashboard && !presenting ? (
                    <nav
                      className="wf-rail"
                      aria-label="Engineering workflow stages"
                      data-workflow-rail=""
                    >
                      <button
                        type="button"
                        className="wf-step"
                        data-state={page.regions.length ? "done" : "next"}
                        title="Open Shift+A Quick Add palette"
                        onClick={() =>
                          setAddPalette({
                            open: true,
                            at: {
                              x: Math.round(window.innerWidth / 2),
                              y: Math.round(window.innerHeight / 2 - 60),
                            },
                          })
                        }
                      >
                        <span>1</span> Model
                      </button>
                      <span className="wf-sep" aria-hidden="true">
                        ›
                      </span>
                      <button
                        type="button"
                        className="wf-step"
                        data-state={
                          hasSearchViews
                            ? "done"
                            : quickDesignAvailable
                              ? "next"
                              : "idle"
                        }
                        disabled={!quickDesignAvailable && !hasSearchViews}
                        title={
                          hasSearchViews
                            ? "Add another 2D Design Space Map"
                            : "1-click Design Space Map: auto-discover drivers & constraints"
                        }
                        onClick={() => dropQuickDesignSpace()}
                      >
                        <span>2</span>{" "}
                        {!hasSearchViews && quickDesignAvailable
                          ? "+ Explore Space"
                          : "Explore"}
                      </button>
                      <span className="wf-sep" aria-hidden="true">
                        ›
                      </span>
                      <button
                        type="button"
                        className="wf-step"
                        data-state={
                          hasBlueprintOrMission
                            ? "done"
                            : hasSearchViews
                              ? "next"
                              : "idle"
                        }
                        disabled={!page.regions.length}
                        data-open-joint-solver=""
                        title="Open Unified Multi-Domain Joint Solver (Math + 2D Clearances + Transient ODEs + Corners)"
                        onClick={() => {
                          setCausalTarget(undefined);
                          setJointSolverOpen((v) => !v);
                        }}
                      >
                        <span>3</span> Solve All
                      </button>
                      <span className="wf-sep" aria-hidden="true">
                        ›
                      </span>
                      <button
                        type="button"
                        className="wf-step"
                        data-state={
                          hasBlueprintOrMission && hasSearchViews
                            ? "next"
                            : "idle"
                        }
                        disabled={!page.regions.length}
                        title="Export standalone HTML Engineering Design Brief"
                        onClick={downloadDesignBrief}
                      >
                        <span>4</span> Brief
                      </button>
                    </nav>
                  ) : undefined
                }
                live={
                  page.problems?.length || live || liveSelection
                    ? {
                        toggle: toggleLive,
                        panel: live && (
                          <Suspense fallback={null}>
                            <LiveDesign
                              key={live.version.id + ":" + live.initial}
                              draft={live.draft}
                              placeSearch={(problem, live, view) =>
                                placeSearch(problem, { live, view })
                              }
                              connect={connectLive}
                              page={live.page}
                              initial={live.initial}
                              resume={live.resume}
                              branchId={live.branchId}
                              architectures={(problem, stress) =>
                                compareArchitecture({ problem, stress })
                              }
                              askBranches={(objective) =>
                                openAssistant(
                                  actionPointer.current ?? {
                                    x: window.innerWidth / 2,
                                    y: window.innerHeight / 2,
                                  },
                                  [
                                    session.document.views.get(objective)
                                      ?.reference.item ?? objective,
                                  ],
                                  "Which assumptions are limiting this Live design? Inspect the current trial, case overrides and search bounds. Propose independent branches that challenge different assumptions. Keep the source intact, preserve the requirements, and compare each trial under its own and the original cases. Flag any missing evidence.",
                                )
                              }
                              editDiscovery={(
                                study,
                                request,
                                edit,
                                copySystemFrom,
                              ) => {
                                guardLiveDesign();
                                let branchId: string | undefined;
                                const initial = session.atomic((staged) => {
                                  const problem =
                                    typeof study === "string"
                                      ? study
                                      : saveEngineeringProblem(staged, study);
                                  if (copySystemFrom)
                                    staged.editEngineeringProblem({
                                      system: {
                                        problem,
                                        spec: systemGraph(
                                          staged.state,
                                          copySystemFrom,
                                        ).spec,
                                      },
                                    });
                                  if ("remove" in edit)
                                    removeDiscovery(
                                      staged,
                                      problem,
                                      edit.remove,
                                    );
                                  else
                                    branchId = saveDiscovery(staged, {
                                      problem,
                                      live: request,
                                      ...edit,
                                    });
                                  return problem;
                                });
                                setLive({
                                  page: session.state,
                                  version: session.document,
                                  initial,
                                  resume: request,
                                  branchId,
                                });
                                setMessage(
                                  "remove" in edit
                                    ? "Removed discovery."
                                    : "Saved discovery.",
                                );
                              }}
                              attention={liveAttention}
                              showInputs={showLiveInputs}
                              close={() => setLive(undefined)}
                              stale={
                                live.version !== acceptedDocument ||
                                live.page !== page
                              }
                              refresh={(id) =>
                                openLiveDesign(
                                  id,
                                  live.draft?.id === id ? id : undefined,
                                )
                              }
                              tryDesign={(inputs, goal) => {
                                guardLiveDesign();
                                const points = Object.entries(inputs).map(
                                  ([input, value]) => ({ input, value }),
                                );
                                trialFromProbe(points);
                                setTrialDisplay({
                                  input: points[0].input,
                                  output: goal,
                                });
                                setSelectionDetail(undefined);
                                setLive(undefined);
                              }}
                              keep={(study, design) => {
                                guardLiveDesign();
                                session.atomic((staged) => {
                                  const problem =
                                    typeof study === "string"
                                      ? study
                                      : saveEngineeringProblem(staged, study);
                                  if (design)
                                    keepProblemDesign(
                                      staged,
                                      problem,
                                      design.inputs,
                                      design.name,
                                      design.stress,
                                    );
                                });
                                setLive(undefined);
                                setMessage(
                                  design
                                    ? "Saved " + design.name + " as a design."
                                    : "Saved study.",
                                );
                              }}
                            />
                          </Suspense>
                        ),
                      }
                    : undefined
                }
                explore={exploreDesigns}
                panesRef={reviewHost}
                candidates={
                  designPanel
                    ? {
                        count: page.contexts.length - 1,
                        investigationCount: shelf.studies.length,
                        browsing: !!(shelf.open && shelf.view.library),
                        browse: () =>
                          shelf.open && shelf.view.library
                            ? shelf.setView({ ...shelf.view, open: false })
                            : shelf.library(true),
                        toggle: () =>
                          shelf.setView({
                            ...shelf.view,
                            library: false,
                            open: !shelf.open || !!shelf.view.library,
                          }),
                        panel: shelf.open && (
                          <CandidateShelf
                            shelf={shelf}
                            page={page}
                            trial={shelf.visibleTrial}
                            output={trialState?.output}
                          />
                        ),
                      }
                    : undefined
                }
                trial={designPanel ? trialPanel : undefined}
                controls={tabViews}
                dashboard={
                  dashboard && (
                    <CanvasDashboard
                      historyButtons={historyButtons}
                      key={tabs.active}
                      page={working}
                      ids={dashboard}
                      change={tabViews.setCards}
                      renderModel={(m) => renderCard(m, true)}
                    />
                  )
                }
                comparison={
                  comparedTab && (
                    <CanvasComparison
                      key={comparedTab.id}
                      name={comparedTab.name}
                      scope={comparedTab.scope}
                      selected={comparedTab.selected}
                      camera={comparedTab.camera}
                      page={working}
                      scene={spatial.scene}
                      frames={spatial.frames}
                      drawing={spatial.drawing}
                      artifacts={artifacts}
                      preview={working !== page}
                      zoomSpeed={navigation.zoomSpeed}
                      onCamera={(camera) =>
                        tabViews.moveComparison(comparedTab.id, camera)
                      }
                      onEdit={(id) => tabViews.select(comparedTab.id, id)}
                      onSwap={() => tabViews.select(comparedTab.id)}
                      onClose={() => tabViews.split()}
                    />
                  )
                }
              >
                <SearchActions.Provider
                  value={{
                    compact: zoomBand(zoom) === "overview",
                    lens: canvasLens,
                    leaderRegion,
                    commit: commitSearch,
                    probes: canvasProbes.current,
                    seek: seek?.region === selected ? seek : undefined,
                    arrived: () => setSeek(undefined),
                    link: linked,
                    setLink: canLink ? setCanvasLink : undefined,
                    liveTrial:
                      liveTrial ??
                      (linked
                        ? { source: linked.name, inputs: linked.inputs }
                        : undefined),
                    broadcastTrial: setLiveTrial,
                    baselinePage:
                      page.active !== "original"
                        ? scenarioPage(page, "original")
                        : undefined,
                    commitInputs: commitWorksheetInputs,
                    highlightedId: inspectorFocusId,
                    ask: (regionId, prompt) =>
                      openAssistant(
                        actionPointer.current ?? {
                          x: window.innerWidth / 2,
                          y: window.innerHeight / 2,
                        },
                        [regionId],
                        prompt,
                      ),
                    inspect: (id, panel, attention, active) => {
                      const panels =
                        searches.current.get(id) ??
                        new Map<string, LiveAttention>();
                      if (active) activePanel.current.set(id, panel);
                      if (attention) panels.set(panel, attention);
                      else panels.delete(panel);
                      if (panels.size) searches.current.set(id, panels);
                      else searches.current.delete(id);
                    },
                  }}
                >
                  {children}
                </SearchActions.Provider>
              </CanvasPanes>
            </CandidateLinks>
          )}
          detachedPanels={detachedPanels}
          workspace={chrome}
          toolbar={
            <div
              className="er-authoring-bar"
              role="group"
              aria-label="Canvas tools"
            >
              <div
                className="er-history-tools"
                role="group"
                aria-label="Edit history and actions"
              >
                {!dashboard && historyButtons}
                <button
                  aria-label="Open canvas actions"
                  className="er-canvas-actions-trigger"
                  aria-haspopup="menu"
                  aria-expanded={!!actionMenu?.anchor}
                  title="Context actions · Right-click or Shift+F10"
                  onClick={(e) => {
                    const rect = canvas.current?.getBoundingClientRect();
                    if (rect) {
                      const id = overlaps.picked || areaSelection || selected;
                      const objectPoint = id && overlaps.keyboardPoint(id);
                      const press = lastCanvasPress.current;
                      const pressedPoint =
                        (press?.id && overlaps.keyboardPoint(press.id)) ||
                        press?.point;
                      const at = (overlaps.picked && objectPoint) ||
                        (e.detail
                          ? pressedPoint || objectPoint
                          : objectPoint || pressedPoint) ||
                        actionPointer.current || {
                          x: rect.left + rect.width / 2,
                          y: rect.top + rect.height / 2,
                        };
                      const hit = document.elementFromPoint(at.x, at.y);
                      openActionMenu(
                        at.x,
                        at.y,
                        (hit && actionTarget(hit)) || selected,
                        "context",
                        false,
                        e.currentTarget.getBoundingClientRect(),
                      );
                    }
                  }}
                >
                  <span>Actions</span>
                  <ChevronDown size={13} />
                </button>
                {focusWorkspace && !variation && !systemActive && (
                  <FocusLauncher
                    page={page}
                    p={accepted}
                    id={canvasSelection[0] ?? viewSelection ?? selected}
                    start={(input, output) => {
                      if (!workspaceEdits.finish()) return;
                      setTrialDisplay({ input, output });
                      setXray(undefined);
                      setTraceRequest(undefined);
                      setSelectionDetail(undefined);
                      startVariation(input);
                    }}
                  />
                )}
              </div>
              <div
                className="drawing-toolbar-host"
                hidden={systemActive}
                ref={setDrawingToolbar}
              />
              <div className="er-view-tools">
                <CanvasNavigationControls
                  shortcuts={openShortcuts}
                  xray={
                    systemActive || dashboard
                      ? undefined
                      : {
                          active: !!xray,
                          enabled: xrayAvailable,
                          key: xrayKey,
                          toggle: () =>
                            setXray(
                              xray
                                ? undefined
                                : {
                                    temporary: false,
                                    initial:
                                      canvasSelection[0] ??
                                      viewSelection ??
                                      selected,
                                  },
                            ),
                        }
                  }
                  fitShortcut={shortcutLabel(
                    shortcutPreferences.bindings["canvas.fit"],
                  )}
                  visible={!artifactMode || areaCanvasVisible}
                  hand={navigation.hand}
                  setHand={(value) => {
                    if (!value || workspaceEdits.finish())
                      navigation.setHand(value);
                  }}
                  display={navigation.display}
                  zoomBy={navigation.zoomBy}
                  fitAll={fitAll}
                  resetZoom={navigation.resetZoom}
                  fitSelection={
                    fitSelectionIds.length
                      ? () => fitSelection(fitSelectionIds)
                      : undefined
                  }
                />
              </div>
            </div>
          }
          panels={{
            inspector: panelSide(chrome.preferences.layout, "inspector") && (
              <CanvasInspector
                plot={choosePlot}
                openLens={setLensId}
                explore={exploreFromInspector}
                page={working}
                projection={p}
                id={
                  canvasSelection.length > 1
                    ? undefined
                    : (canvasSelection[0] ?? viewSelection ?? selected)
                }
                preview={working !== page}
                edit={begin}
                trace={openValueTrace}
                pin={pinResult}
                enter={(id) =>
                  dashboard
                    ? tabViews.openWorksheet(id)
                    : navigateAfterEditing(() => hierarchy.go(id))
                }
                openTab={(id) => tabViews.add(id)}
                foldModel={toggleModelFold}
                foldPlot={togglePlotMath}
              />
            ),
            relationships: (
              <AreaEditor
                {...canvasEditors}
                area={{
                  id: "dock-relationships",
                  editor: "dependencies",
                  weight: 1,
                }}
              />
            ),
            response: (
              <>
                {panelSide(chrome.preferences.layout, "response") && (
                  <PinnedResults
                    page={page}
                    ids={pinnedResults}
                    projection={p}
                    previewInput={previewInput}
                    add={pinResult}
                    remove={(id) =>
                      setPinnedResults((ids) => ids.filter((x) => x !== id))
                    }
                    trace={openValueTrace}
                  />
                )}
                <AreaEditor
                  {...canvasEditors}
                  area={{
                    id: "dock-response",
                    editor: "response",
                    weight: 1,
                  }}
                />
              </>
            ),
            table: (
              <AreaEditor
                {...canvasEditors}
                area={{ id: "dock-table", editor: "table", weight: 1 }}
              />
            ),
            assistant: (assistantOpen || keepAssistantMounted) && (
              <CanvasAssistant
                reviewHost={externalReview ? undefined : reviewHost}
                setPreview={setAgentPreview}
                showDesign={showDesign}
                exploring={trialPage !== page}
                trialPage={
                  designPanel && variation && trialPage !== page
                    ? trialPage
                    : undefined
                }
                scope={hierarchy.scope}
                key={acceptedDocument.document}
                floating={assistantPresentation.floating}
                minimized={!assistantOpen || assistantPresentation.minimized}
                readingExpanded={assistantPresentation.readingExpanded}
                changePresentation={(value) => {
                  if (
                    !value.floating &&
                    !value.minimized &&
                    !chrome.show("assistant", true)
                  )
                    return;
                  setAssistantPresentation({
                    ...value,
                    readingExpanded: value.readingExpanded ?? false,
                  });
                }}
                reveal={revealCanvasObject}
                session={session}
                anchor={assistantAnchor}
                canvas={agentCanvas}
                edits={workspaceEdits}
                selection={[
                  ...new Set(
                    (canvasSelection.length
                      ? canvasSelection
                      : [areaSelection || selected || selectedId]
                    )
                      .filter((id): id is string => !!id)
                      .map(
                        (id) =>
                          session.document.views.get(id)?.reference.item || id,
                      ),
                  ),
                ]}
                externalAgentSetupOpen={externalAgentSetupOpen}
                openExternalAgentSetup={(trigger) => {
                  externalAgentSetupTrigger.current = trigger;
                  setExternalAgentSetupOpen(true);
                }}
                endChat={() => {
                  if (assistantOpen && !setAssistantOpen(false)) return false;
                  setKeepAssistantMounted(false);
                  setAssistantPresentation({
                    floating: false,
                    minimized: false,
                    readingExpanded: false,
                  });
                  assistantButton.current?.focus();
                  return true;
                }}
              />
            ),
          }}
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
              {!!page.models?.length && (
                <div
                  style={{
                    position: "absolute",
                    left: canvas.current?.scrollLeft || 0,
                    top: canvas.current?.scrollTop || 0,
                    width: "100%",
                    zIndex: 28,
                  }}
                >
                  <ModelBreadcrumb
                    name="Canvas"
                    path={hierarchy.path}
                    canBack={hierarchy.canBack}
                    back={() => navigateAfterEditing(hierarchy.back)}
                    go={(id) => navigateAfterEditing(() => hierarchy.go(id))}
                  />
                  {systemOpen && hierarchy.scope && systemInput && (
                    <div className="sx-focus-context">
                      <span>
                        Exploring{" "}
                        {quantityTitle(
                          p.statements.get(systemInput)?.name || systemInput,
                          page,
                        )}
                      </span>
                      <button onClick={openSystem}>Return to system</button>
                    </div>
                  )}
                  {modelTrace && (
                    <ModelTrace
                      page={page}
                      datasets={datasetStates}
                      object={modelTrace}
                      follow={hierarchy.reveal}
                      close={() => setModelTrace(undefined)}
                    />
                  )}
                </div>
              )}
              {activeData && activeRelation && (
                <RelationshipTrail
                  page={page}
                  state={datasetStates[activeRelation.id]}
                  selection={activeData}
                  relation={activeRelation}
                  at={{
                    x: (canvas.current?.scrollLeft || 0) + 20,
                    y:
                      (canvas.current?.scrollTop || 0) +
                      (page.models?.length ? 62 : 14),
                  }}
                  follow={relationshipNav.follow}
                  back={relationshipNav.back}
                  canBack={relationshipNav.canBack}
                  trace={relationshipNav.trace}
                  toggleTrace={() =>
                    relationshipNav.setTrace(!relationshipNav.trace)
                  }
                  focus={() =>
                    relationshipNav.focusRelationship(activeRelation)
                  }
                  arrange={() =>
                    relationshipNav.focusRelationship(activeRelation, "arrange")
                  }
                  mode={relationshipNav.focus?.mode}
                  restore={relationshipNav.restore}
                  keep={relationshipNav.keepArrangement}
                  clear={() => {
                    relationshipNav.restore();
                    setDataSelection(undefined);
                    setAreaSelection(undefined);
                    setSelected(undefined);
                    relationshipNav.setTrace(false);
                  }}
                />
              )}
              <div
                className="er-scroll-surface"
                style={{ width: SCROLL_SURFACE, height: SCROLL_SURFACE }}
              >
                <div className="er-world">
                  <div
                    className={`er-paper ${systemActive ? "is-system-overview" : ""}`}
                    data-canvas-renders={renders.current}
                    data-canvas-lens={canvasLens}
                    data-alt-held={altHeld || undefined}
                    style={{ width, height, transform: `scale(${zoom})` }}
                    onPointerDownCapture={(e) => {
                      if (!e.altKey || !e.isPrimary || e.button !== 0) return;
                      const card = (
                        e.target as HTMLElement
                      ).closest<HTMLElement>(
                        '.er-region[data-kind="live-view"]',
                      );
                      const head = (e.target as HTMLElement).closest(
                        ".lv-head",
                      );
                      const id = card?.dataset.regionId;
                      if (id && head && canvasProbes.current.has(id)) {
                        startBranchPeel(e, id);
                      }
                    }}
                    onPointerOverCapture={(e) => {
                      if (e.altKey !== altHeld) setAltHeld(e.altKey);
                      const obj = (
                        e.target as HTMLElement
                      ).closest<HTMLElement>(
                        "[data-region-id], [data-model-id]",
                      );
                      const regionId = obj?.dataset.regionId;
                      const objId = regionId || obj?.dataset.modelId;
                      setHoveredObjectId((prev) =>
                        prev === objId ? prev : objId,
                      );
                      setHoveredSearchId((prev) => {
                        const next =
                          regionId && canvasProbes.current.has(regionId)
                            ? regionId
                            : undefined;
                        return prev === next ? prev : next;
                      });
                    }}
                  >
                    <DrawingCanvas
                      session={session}
                      buffers={editBuffers}
                      toolbar={drawingToolbar}
                      hand={navigation.hand}
                      visible={!systemActive}
                      zoom={zoom}
                      drawing={drawing}
                      currentDrawing={views.currentDrawing}
                      actions={drawingActions}
                      ids={selectedDrawings}
                      positioned={spatial.drawing}
                      hidden={spatial.hidden}
                      inModel={!!hierarchy.scope}
                    />
                    {!page.regions.length &&
                      !modelFrames.length &&
                      !drawingEntries.length && (
                        <div className="er-empty">
                          <h1>A page to think on.</h1>
                          <p>Start typing, or click anywhere to write.</p>
                          <small>
                            Equations, notes, or a CSV dropped here.
                          </small>
                        </div>
                      )}
                    <Suspense
                      fallback={
                        <span className="system-overview" role="status">
                          Opening system view…
                        </span>
                      }
                    >
                      {systemActive && (
                        <SystemOverview
                          acceptedDatasets={
                            working === page ? datasetStates : undefined
                          }
                          failure={systemFailure}
                          investigate={investigateFailure}
                          preview={working !== page}
                          changeAppearance={(id, patch) =>
                            session.styleModel(id, patch)
                          }
                          page={working}
                          response={systemResponse}
                          setResponse={setSystemResponse}
                          pathFocus={systemPath}
                          selectPath={setSystemPath}
                          toggleCompare={() => setCompare(!compare)}
                          branch={() => {
                            setSystemReference(page.active);
                            try {
                              session.branch();
                              setCompare(true);
                            } catch (error) {
                              setMessage((error as Error).message);
                            }
                          }}
                          write={writeSystemInput}
                          positions={systemPositions}
                          arrange={(
                            next,
                            checkpoint = true,
                            prior = systemPositions,
                          ) => {
                            if (checkpoint)
                              session.arrange({}, true, () =>
                                setSystemPositions(prior),
                              );
                            setSystemPositions(next);
                          }}
                          output={systemOutput}
                          input={
                            systemInput && p.kinds[systemInput] === "quantity"
                              ? systemInput
                              : undefined
                          }
                          selected={selected}
                          anchorModel={systemAnchor}
                          choose={(id, model) => {
                            setSystemFailure(undefined);
                            setSystemInput(id);
                            setSystemPath(undefined);
                            if (systemResponse === "internal")
                              setSystemResponse("contextual");
                            setSystemAnchor(model || hierarchy.owner(id));
                            setSelected(model || hierarchy.owner(id) || id);
                            setSystemInvestigating(true);
                          }}
                          investigating={systemInvestigating}
                          dismissInvestigation={() => {
                            setSystemInvestigating(false);
                            setSystemFailure(undefined);
                          }}
                          selectModel={(id) => setSelected(id)}
                          connect={(source, target) => {
                            setModelConnectionTarget(target);
                            setModelConnection(source);
                          }}
                          zoom={zoom}
                          compare={compare}
                          comparisonContext={
                            systemReference && systemReference !== page.active
                              ? systemReference
                              : page.active === "original"
                                ? comparisonContext
                                : "original"
                          }
                          tracePaths={overlay === "dependencies"}
                          toggleTrace={() =>
                            setOverlay(
                              overlay === "dependencies"
                                ? "none"
                                : "dependencies",
                            )
                          }
                          requirements={overlay === "requirements"}
                          enter={enterSystemModel}
                          follow={followSystemQuantity}
                          close={closeSystem}
                          canvas={closeSystem}
                          scrub={scrubFor}
                        />
                      )}
                      {internalInvestigation && (
                        <div
                          className="sx-internal-investigation"
                          style={{
                            position: "absolute",
                            left: internalAt.x,
                            top: internalAt.y,
                            width: 520,
                          }}
                        >
                          <SystemInvestigation
                            failure={systemFailure}
                            preview={working !== page}
                            page={working}
                            response="internal"
                            setResponse={(mode) => {
                              setSystemResponse(mode);
                              if (mode !== "internal") openSystem();
                            }}
                            input={systemInput}
                            output={systemOutput}
                            sourceOwner={systemAnchor}
                            pathFocus={systemPath}
                            selectPath={setSystemPath}
                            choose={setSystemInput}
                            follow={followSystemQuantity}
                            write={writeSystemInput}
                            branch={() => {
                              setSystemReference(page.active);
                              try {
                                session.branch();
                                setCompare(true);
                              } catch (error) {
                                setMessage((error as Error).message);
                              }
                            }}
                            compare={compare}
                            toggleCompare={() => setCompare(!compare)}
                            comparisonContext={
                              systemReference && systemReference !== page.active
                                ? systemReference
                                : page.active !== "original"
                                  ? "original"
                                  : comparisonContext
                            }
                            enterSource={() => {
                              if (systemAnchor) enterSystemModel(systemAnchor);
                            }}
                            scrub={scrubFor}
                            tracePaths={overlay === "dependencies"}
                            toggleTrace={() =>
                              setOverlay(
                                overlay === "dependencies"
                                  ? "none"
                                  : "dependencies",
                              )
                            }
                            dismissInvestigation={() =>
                              setSystemInvestigating(false)
                            }
                          />
                        </div>
                      )}
                    </Suspense>
                    {(page.models || [])
                      .filter(
                        (m) =>
                          !systemActive &&
                          !dashboard &&
                          hierarchy.visible(m.id) &&
                          !hiddenObjects.has(m.id),
                      )
                      .map((model) => renderCard(model, false))}
                    {spatial.presentedGroups.map((g) => {
                      if (!g.members.every(hierarchy.visible)) return null;
                      const bounds = spatial.groupBounds(g);
                      return (
                        bounds && (
                          <CanvasGroupView
                            page={working}
                            projection={p}
                            key={g.id}
                            group={g}
                            sectionHeaders={spatial.sectionHeaders(g)}
                            editCalculation={
                              g.auto &&
                              g.layout === "stack" &&
                              (g.calculation ||
                                canArrangeCalculation(accepted, g.members))
                                ? () => {
                                    if (!beforeModelAction()) return;
                                    const group = session.scene.groups.find(
                                      (item) => item.id === g.id,
                                    );
                                    if (group)
                                      setCalculationEdit({
                                        group,
                                        page: session.state,
                                        document: session.document,
                                      });
                                  }
                                : undefined
                            }
                            toggleSection={(sectionId) => {
                              if (!g.calculation || !beforeModelAction())
                                return;
                              try {
                                if (session.document !== acceptedDocument)
                                  throw Error(
                                    "The calculation changed. Try folding again.",
                                  );
                                const saved = session.scene.groups.find(
                                  (group) => group.id === g.id,
                                )?.calculation;
                                if (!saved) return;
                                if (
                                  spatial.focus?.id === g.id &&
                                  spatial.focus.section === sectionId
                                ) {
                                  spatial.clearSectionReveal();
                                  closeValueTrace();
                                  return;
                                }
                                setCalculationGroup(session, g.id, {
                                  ...saved,
                                  sections: saved.sections.map((section) =>
                                    section.id === sectionId
                                      ? {
                                          ...section,
                                          collapsed: !section.collapsed,
                                        }
                                      : section,
                                  ),
                                });
                                setCanvasSelection([]);
                                setSelected(undefined);
                                closeValueTrace();
                              } catch (error) {
                                setMessage((error as Error).message);
                              }
                            }}
                            bounds={bounds}
                            compact={spatial.compact(g)}
                            zoom={zoom}
                            focus={() => spatial.focusObject(g.id)}
                            collapse={() => {
                              if (zoom < 0.65 && spatial.compact(g)) {
                                spatial.focusObject(g.id);
                                return;
                              }
                              spatial.setScene((s) => ({
                                ...s,
                                groups: s.groups.map((v) =>
                                  v.id === g.id
                                    ? { ...v, collapsed: !spatial.compact(g) }
                                    : v,
                                ),
                              }));
                            }}
                            promote={() => prepareModel([...g.members])}
                            ungroup={() =>
                              spatial.setScene((s) => ({
                                ...s,
                                groups: s.groups.filter((v) => v.id !== g.id),
                              }))
                            }
                            arrange={(layout) =>
                              spatial.arrangeGroup(g.id, layout)
                            }
                            start={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              e.currentTarget.setPointerCapture(e.pointerId);
                              spatial.start(g.id, e, true);
                            }}
                            move={() => {}}
                            end={() => {}}
                          />
                        )
                      );
                    })}
                    {spatial.dock &&
                      (() => {
                        const target = spatial.frame(spatial.dock!.id);
                        if (!target) return null;
                        const stack = spatial.dock.layout === "stack";
                        return (
                          <div
                            className={`cs-dock-preview ${spatial.dock.plan ? "is-ready" : "is-pending"}`}
                            role="status"
                            style={{
                              left: target.x + (stack ? 0 : target.width + 12),
                              top: target.y + (stack ? target.height + 12 : 0),
                            }}
                          >
                            {spatial.dock.plan ? "Release to" : "Hold to"}{" "}
                            {stack ? "stack below" : "place beside"}
                            {spatial.dock.plan &&
                              ` · ${spatial.dock.plan.destinations.length} items`}
                          </div>
                        );
                      })()}
                    {spatial.dock?.plan?.destinations.map((frame) => (
                      <div
                        key={frame.id}
                        className="cs-dock-object"
                        data-dock-object={frame.id}
                        aria-hidden="true"
                        style={{
                          left: frame.x,
                          top: frame.y,
                          width: frame.width,
                          height: frame.height,
                        }}
                      >
                        <span>{objectLabel(frame.id)}</span>
                      </div>
                    ))}
                    {linkDrag && (
                      <svg
                        className="er-link-drag"
                        width={width}
                        height={height}
                        aria-hidden="true"
                      >
                        <path
                          d={`M ${linkDrag.start.x} ${linkDrag.start.y} C ${linkDrag.start.x + 70} ${linkDrag.start.y}, ${linkDrag.end.x - 70} ${linkDrag.end.y}, ${linkDrag.end.x} ${linkDrag.end.y}`}
                        />
                        <circle
                          cx={linkDrag.start.x}
                          cy={linkDrag.start.y}
                          r={4 / zoom}
                        />
                        <circle
                          cx={linkDrag.end.x}
                          cy={linkDrag.end.y}
                          r={4 / zoom}
                        />
                      </svg>
                    )}
                    {linkDrag && linkFrame && (
                      <div
                        className={`er-link-target ${linkReview?.error ? "is-invalid" : ""}`}
                        style={{
                          left: linkFrame.x - 5,
                          top: linkFrame.y - 5,
                          width: linkFrame.width + 10,
                          height: linkFrame.height + 10,
                        }}
                      />
                    )}
                    {linkDrag && (
                      <div
                        className="er-link-hint"
                        style={{
                          left: linkDrag.end.x + 16 / zoom,
                          top: linkDrag.end.y + 18 / zoom,
                          transform: `scale(${1 / zoom})`,
                        }}
                      >
                        {linkReview?.error ||
                          linkReview?.label ||
                          "Release for actions"}
                      </div>
                    )}
                    {linkMenu?.mode === "plot" && (
                      <CanvasConnectionPopover
                        at={linkMenu.at}
                        zoom={zoom}
                        label="Choose a response to plot"
                      >
                        <header>
                          <strong>Choose a response to plot</strong>
                          <button
                            aria-label="Close plot choices"
                            onClick={() => setLinkMenu(undefined)}
                          >
                            <X size={15} />
                          </button>
                        </header>
                        {menuChoices.map((choice, index) => (
                          <button
                            className="er-link-row"
                            key={`${choice.output}:${choice.input}`}
                            autoFocus={index === 0}
                            onClick={() =>
                              createLivePlot(choice.output, choice.input)
                            }
                          >
                            {plotChoiceLabel(accepted, choice)}
                          </button>
                        ))}
                      </CanvasConnectionPopover>
                    )}
                    {linkMenu && linkMenu.mode !== "plot" && (
                      <CanvasConnectionPopover
                        at={linkMenu.at}
                        zoom={zoom}
                        label={
                          linkMenu.mode === "review"
                            ? "Review connection"
                            : linkMenu.mode === "inspect"
                              ? "Connections"
                              : "Link actions"
                        }
                      >
                        <header>
                          <Link2 size={16} />
                          <strong>
                            {linkMenu.mode === "review"
                              ? "Connect"
                              : menuSource?.name || "Connections"}
                          </strong>
                          <button
                            aria-label="Close connections"
                            onClick={() => setLinkMenu(undefined)}
                          >
                            <X size={15} />
                          </button>
                        </header>
                        {linkMenu.mode === "choose" ? (
                          <div className="er-connect-pick">
                            <p>Use {menuSource?.name}…</p>
                            {connectChoices.map(({ edit, symbol }) => (
                              <button
                                className="er-link-row"
                                key={`${edit.target}-${symbol || "binding"}`}
                                onClick={() =>
                                  setLinkMenu({
                                    ...linkMenu,
                                    source:
                                      edit.kind === "constrain"
                                        ? edit.target
                                        : edit.source,
                                    mode: "review",
                                    target: {
                                      region:
                                        edit.kind === "constrain"
                                          ? edit.source
                                          : edit.target,
                                      symbol,
                                    },
                                  })
                                }
                              >
                                <span>{edit.label}</span>
                                <ArrowUpRight size={13} />
                              </button>
                            ))}
                            {!connectChoices.length && (
                              <small>
                                No compatible destinations on this page. Add an
                                equation with a missing input, or select another
                                source.
                              </small>
                            )}
                          </div>
                        ) : linkMenu.mode === "review" ? (
                          <>
                            <p>{linkReview?.label}</p>
                            <span className="er-link-kind">
                              {linkReview?.edit?.kind === "reference"
                                ? "Reference · definition identity"
                                : linkReview?.edit?.kind === "compute"
                                  ? "Binding · replace an assumption"
                                  : linkReview?.edit?.kind === "constrain"
                                    ? "Requirement binding"
                                    : "Visualization binding"}
                            </span>
                            {linkReview?.error ? (
                              <p className="er-link-error" role="status">
                                {linkReview.error}
                              </p>
                            ) : (
                              <>
                                {linkReview?.edit && (
                                  <div className="er-link-change">
                                    <s>
                                      {accepted.texts[linkReview.edit.target]}
                                    </s>
                                    <code>{linkReview.edit.text}</code>
                                  </div>
                                )}
                                {connectionPreview?.error && (
                                  <small className="er-link-unresolved">
                                    {connectionPreview.error} Units will be
                                    checked when the remaining inputs are
                                    defined.
                                  </small>
                                )}
                                {connectionPreview?.value && (
                                  <p className="er-link-value">
                                    Result · {display(connectionPreview.value)}
                                  </p>
                                )}
                                <small>
                                  {
                                    contexts.find((c) => c.id === page.active)
                                      ?.label
                                  }
                                  {linkReview?.artifact && !linkReview.edit
                                    ? " · Plot binding"
                                    : " · Calculation change"}
                                </small>
                                <footer>
                                  <button
                                    onClick={() => setLinkMenu(undefined)}
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    className="er-link-apply"
                                    onClick={acceptConnection}
                                  >
                                    Apply connection
                                  </button>
                                </footer>
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            {linkMenu.mode === "inspect" && (
                              <>
                                <p className="er-link-definition">
                                  {accepted.texts[linkMenu.source]}
                                </p>
                                {menuSource && (
                                  <button
                                    className="er-link-row"
                                    onClick={() =>
                                      openValueTrace(linkMenu.source)
                                    }
                                  >
                                    Trace values <ArrowUpRight size={14} />
                                  </button>
                                )}
                                {connectionNodes.map((node) => (
                                  <button
                                    className="er-link-row"
                                    key={node.id}
                                    onClick={() => navigateLink(node.id)}
                                  >
                                    <small>{node.relation}</small>
                                    <span>{accepted.texts[node.id]}</span>
                                    <ArrowUpRight size={14} />
                                  </button>
                                ))}
                                {artifacts
                                  .filter(
                                    (a) =>
                                      a.input === linkMenu.source ||
                                      a.output === linkMenu.source ||
                                      a.requirement === linkMenu.source,
                                  )
                                  .map((a) => (
                                    <button
                                      className="er-link-row"
                                      key={a.id}
                                      onClick={() => {
                                        revealCanvasElement(
                                          document.querySelector(
                                            `[data-view-id="${a.id}"]`,
                                          ),
                                          {
                                            block: "nearest",
                                            inline: "nearest",
                                          },
                                        );
                                        setArtifactFocus({
                                          id: a.id,
                                          view: a.id,
                                          target:
                                            a.requirement === linkMenu.source
                                              ? "requirement"
                                              : a.input === linkMenu.source
                                                ? "input"
                                                : "expression",
                                        });
                                        setLinkMenu(undefined);
                                      }}
                                    >
                                      <small>Visualized by</small>
                                      <span>
                                        {
                                          accepted.statements.get(a.output)
                                            ?.name
                                        }{" "}
                                        vs{" "}
                                        {accepted.statements.get(a.input)?.name}
                                      </span>
                                      <ArrowUpRight size={14} />
                                    </button>
                                  ))}
                                {!connectionNodes.length &&
                                  !artifacts.some(
                                    (a) =>
                                      a.input === linkMenu.source ||
                                      a.output === linkMenu.source ||
                                      a.requirement === linkMenu.source,
                                  ) && <small>No connected objects yet.</small>}
                              </>
                            )}
                            {linkMenu.mode === "actions" &&
                              menuChoices.map((choice) => (
                                <button
                                  className="er-link-row"
                                  key={`${choice.output}-${choice.input}`}
                                  onClick={() =>
                                    createLivePlot(
                                      choice.output,
                                      choice.input,
                                      linkMenu.at,
                                    )
                                  }
                                >
                                  <span>
                                    Plot {plotChoiceLabel(accepted, choice)}
                                  </span>
                                  <ArrowUpRight size={14} />
                                </button>
                              ))}
                            {linkMenu.mode === "actions" &&
                              menuSource?.relation === "=" && (
                                <button
                                  className="er-link-row"
                                  onClick={() => {
                                    const source = linkMenu.source,
                                      name = menuSource.name;
                                    let result = `R_${name}`,
                                      serial = 2;
                                    while (accepted.sources[result])
                                      result = `R_${name}_${serial++}`;
                                    const at = linkMenu.at;
                                    fresh(at);
                                    setDraft(`${result} = ${name}`);
                                    setDraftLinks({ [name]: source });
                                    setSelectionSpan({
                                      start: 0,
                                      end: result.length,
                                    });
                                  }}
                                >
                                  <span>Use in an equation</span>
                                  <ArrowUpRight size={14} />
                                </button>
                              )}
                            {linkMenu.mode === "actions" && (
                              <button
                                className="er-link-row"
                                onClick={() =>
                                  inspectConnections(
                                    linkMenu.source,
                                    linkMenu.at,
                                  )
                                }
                              >
                                <span>Inspect connections</span>
                                <ArrowUpRight size={14} />
                              </button>
                            )}
                          </>
                        )}
                      </CanvasConnectionPopover>
                    )}
                    <div ref={spatial.guideLayer} aria-hidden="true" />
                    {selectedFrames
                      .filter((frame) => frame.kind !== "drawing")
                      .map((frame) => (
                        <div
                          key={frame.id}
                          data-selection-object={frame.id}
                          className="er-selection-outline"
                          aria-hidden="true"
                          style={{
                            left: frame.x - 6 / zoom,
                            top: frame.y - 6 / zoom,
                            width: frame.width + 12 / zoom,
                            height: frame.height + 12 / zoom,
                            borderWidth: 1.5 / zoom,
                          }}
                        />
                      ))}
                    {marquee && (
                      <div
                        ref={marqueeElement}
                        className="er-selection-marquee"
                        aria-hidden="true"
                        style={{ left: 0, top: 0, borderWidth: 1 / zoom }}
                      />
                    )}

                    {overlay === "dependencies" && !trials.expand && (
                      <svg
                        className="er-dependencies"
                        width={width}
                        height={height}
                        aria-label="Dependency overlay"
                      >
                        <defs>
                          <marker
                            id="er-arrow"
                            markerWidth="5"
                            markerHeight="5"
                            refX="4"
                            refY="2.5"
                            orient="auto"
                          >
                            <path d="M0,0 L5,2.5 L0,5" />
                          </marker>
                        </defs>
                        {dependencyEdges
                          .filter(
                            (edge) =>
                              !selectedId ||
                              (related.has(edge.from) && related.has(edge.to)),
                          )
                          .map((edge) => {
                            const a = places[edge.from],
                              b = places[edge.to],
                              x = Math.min(a.x, b.x) - 28;
                            return (
                              <g
                                key={`${edge.from}-${edge.to}`}
                                onClick={() => {
                                  setSelected(edge.to);
                                  setTerm(edge.name);
                                }}
                              >
                                <path
                                  d={`M${a.x - 8},${a.y + 20} C${x - 45},${a.y + 20} ${x - 45},${b.y + 20} ${b.x - 8},${b.y + 20}`}
                                  markerEnd="url(#er-arrow)"
                                />
                                <title>
                                  {edge.name} supplies{" "}
                                  {p.kinds[edge.to] === "constraint"
                                    ? "requirement on "
                                    : ""}
                                  {p.statements.get(edge.to)?.name}
                                </title>
                              </g>
                            );
                          })}
                      </svg>
                    )}
                    {dataDrag && (
                      <svg
                        className="er-data-drag"
                        style={{
                          position: "absolute",
                          inset: 0,
                          width: "100%",
                          height: "100%",
                          pointerEvents: "none",
                          zIndex: 35,
                        }}
                      >
                        <path
                          d={`M${dataDrag.start.x},${dataDrag.start.y} L${dataDrag.end.x},${dataDrag.end.y}`}
                          stroke="#7b62a3"
                          strokeWidth="2"
                          strokeDasharray="5 4"
                        />
                        <text x={dataDrag.end.x + 12} y={dataDrag.end.y - 12}>
                          Connect paired columns
                        </text>
                      </svg>
                    )}
                    {dataReview && (
                      <DatasetReview
                        key={JSON.stringify(dataReview)}
                        page={page}
                        {...dataReview}
                        close={() => setDataReview(undefined)}
                        define={(row, column, name, unit) => {
                          const dataset = dataReview.dataset,
                            at = places[dataset];
                          const frames = readCanvasFrames();
                          const spot = {
                            x: at.x,
                            y:
                              (frames.find((f) => f.id === dataset)?.height ||
                                250) +
                              at.y +
                              45,
                          };
                          for (const f of frames)
                            if (
                              f.id !== dataset &&
                              spot.x < f.x + f.width &&
                              spot.x + 500 > f.x &&
                              spot.y < f.y + f.height &&
                              spot.y + 80 > f.y
                            )
                              spot.y = f.y + f.height + 25;
                          const id = session.quantityFromCell(
                            dataset,
                            row,
                            column,
                            name,
                            unit,
                            spot,
                          );
                          setSelected(id);
                          setAreaSelection(id);
                          setDataReview(undefined);
                        }}
                        accept={(relation, placement, review) => {
                          try {
                            const frames = readCanvasFrames(),
                              anchor = frames.find(
                                (f) =>
                                  f.id ===
                                  (placement === "source"
                                    ? relation.dataset
                                    : relation.output),
                              )!;
                            const spot = placeDataResult(
                              placement === "model"
                                ? {
                                    ...anchor,
                                    height: Math.max(anchor.height, 280),
                                  }
                                : anchor,
                              frames,
                              (viewportScroll(canvas.current).x +
                                (canvas.current?.clientWidth || 1200)) /
                                zoom,
                            );
                            const id = session.bindDataset(
                              relation,
                              spot,
                              review,
                            );
                            // The review may scroll while focusing its controls. Bring
                            // the new view back into the same visible working context.
                            requestAnimationFrame(() => {
                              const node = canvas.current;
                              const result = node?.querySelector<HTMLElement>(
                                `[data-data-relation-id="${id}"]`,
                              );
                              revealCanvasElement(result, {
                                block: "nearest",
                                inline: "nearest",
                              });
                              if (!node || !result) return;
                              // Leave space for the contextual relationship trail so
                              // the equation beside this plot remains readable too.
                              const rect = result.getBoundingClientRect();
                              const margin = Math.min(
                                100,
                                Math.max(
                                  0,
                                  node.clientHeight - rect.height - 20,
                                ),
                              );
                              const top =
                                rect.top - node.getBoundingClientRect().top;
                              if (top < margin)
                                scrollCanvasTo(node, {
                                  top: viewportScroll(node).y - (margin - top),
                                });
                            });
                            setDataReview(undefined);
                            setSelected(id);
                            setDataSelection({
                              dataset: relation.dataset,
                              rows:
                                relation.scope.kind === "records"
                                  ? relation.scope.rows
                                  : [],
                              columns: relation.bindings.map((b) => b.column),
                              kind:
                                relation.scope.kind === "records"
                                  ? "record"
                                  : "series",
                            });
                          } catch (e) {
                            setMessage((e as Error).message);
                          }
                        }}
                      />
                    )}
                    <SearchLineageOverlay
                      page={page}
                      activeId={canvasSelection[0] ?? selected}
                      hoveredId={hoveredObjectId}
                      linkedId={linked?.source.region}
                      lens={canvasLens}
                      visible={hierarchy.visible}
                    />
                    <CanvasSpatialHud
                      page={page}
                      probes={canvasProbes.current}
                      selectedId={
                        canvasSelection[0] ?? selected ?? linked?.source.region
                      }
                      hoveredId={hoveredSearchId}
                      pinnedPair={pinnedRedlinePair}
                      altHeld={altHeld}
                      peel={branchPeel}
                      closure={sizingClosure}
                      onApplyClosure={
                        sizingClosure
                          ? () => {
                              const res = session.write(
                                sizingClosure.inputId,
                                sizingClosure.nextText,
                              );
                              if (!res.ok)
                                setMessage(
                                  res.error ?? "Could not apply closure.",
                                );
                              else {
                                setMessage(
                                  `Closed ${sizingClosure.inputName} ⟲ ${sizingClosure.targetName} at ${sizingClosure.formatted}.`,
                                );
                                setSizingClosure(undefined);
                              }
                            }
                          : undefined
                      }
                      onPinClosure={
                        sizingClosure
                          ? () => {
                              try {
                                session.atomic((staged) => {
                                  staged.write(
                                    sizingClosure.inputId,
                                    sizingClosure.nextText,
                                  );
                                  staged.setSizingClosure({
                                    inputId: sizingClosure.inputId,
                                    targetId: sizingClosure.targetId,
                                  });
                                });
                                setSizingClosure(undefined);
                                setMessage(
                                  `Pinned live closure loop: ${sizingClosure.targetName} ↔ ${sizingClosure.inputName}`,
                                );
                              } catch (e) {
                                setMessage((e as Error).message);
                              }
                            }
                          : undefined
                      }
                      onToggleClosure={(id) => {
                        try {
                          session.toggleSizingClosure(id);
                        } catch (e) {
                          setMessage((e as Error).message);
                        }
                      }}
                      onRemoveClosure={(id) => {
                        try {
                          session.removeSizingClosure(id);
                          setMessage("Removed sizing closure loop.");
                        } catch (e) {
                          setMessage((e as Error).message);
                        }
                      }}
                      onDismissClosure={() => setSizingClosure(undefined)}
                      socketWire={socketWire}
                    />
                    <DataRelationshipOverlay
                      page={page}
                      selection={activeData}
                      canvas={canvas}
                      zoom={zoom}
                      trace={relationshipNav.trace}
                      preferred={
                        activeData?.detail === "requirement"
                          ? "requirement"
                          : activeData?.kind === "series" ||
                              activeData?.view === activeData?.dataset
                            ? "evidence"
                            : "calculation"
                      }
                    />
                    {(page.dataRelations || []).map((relation) => (
                      <DatasetResult
                        key={relation.id}
                        relation={relation}
                        state={datasetStates[relation.id]}
                        hidden={
                          hiddenObjects.has(relation.id) ||
                          !!(
                            relationshipNav.focus?.mode === "arrange" &&
                            !relationshipNav.focus.ids.includes(relation.id)
                          )
                        }
                        page={page}
                        at={places[relation.id]}
                        selected={
                          selected === relation.id ||
                          relatedData.includes(relation)
                        }
                        selection={activeData}
                        focus={() => spatial.focusObject(relation.id)}
                        showSource={(row) =>
                          relationshipNav.follow(relation, {
                            kind: "source",
                            row,
                          })
                        }
                        inspect={(row, column, additive) =>
                          chooseData({
                            dataset: relation.dataset,
                            rows:
                              additive &&
                              activeData?.dataset === relation.dataset
                                ? [...new Set([...activeData.rows, row])]
                                : [row],
                            columns: column === undefined ? [] : [column],
                            kind: column === undefined ? "record" : "cell",
                            relation: relation.id,
                            view: relation.id,
                          })
                        }
                        move={(e) => {
                          if (e.button === 0)
                            e.currentTarget.setPointerCapture(e.pointerId);
                        }}
                        remove={() =>
                          session.removeDatasetRelation(relation.id)
                        }
                      />
                    ))}
                    {agentPreview && !systemActive && (
                      <ProposedSearch
                        page={page}
                        proposal={agentPreview}
                        scope={hierarchy.scope}
                      />
                    )}
                    {!systemActive && (
                      <AmbientCausalOverlay
                        page={page}
                        projection={p}
                        places={places}
                        zoom={zoom}
                        lens={canvasLens}
                        focusId={hoverRegionId ?? inspectorFocusId}
                        dragIds={Object.keys(spatial.preview)}
                        visible={(id) =>
                          !hiddenObjects.has(id) &&
                          !(
                            relationshipNav.focus?.mode === "arrange" &&
                            !relationshipNav.focus.ids.includes(id)
                          )
                        }
                      />
                    )}
                    <WorksheetLayer
                      pinned={pinnedResults}
                      followNarrative={(id) =>
                        void revealCanvasObject(id, undefined, true)
                      }
                      groups={spatial.scene.groups}
                      page={page}
                      projection={p}
                      original={original}
                      live={livePage ? project(livePage) : undefined}
                      liveGoal={
                        linked?.controls.objective ?? liveControls?.objective
                      }
                      linked={
                        linked && {
                          name: linked.name,
                          reveal: () =>
                            void revealCanvasObject(linked.source.region),
                          close: () => setCanvasLink(undefined),
                        }
                      }
                      sources={accepted.sources}
                      version={acceptedDocument}
                      zoom={zoom}
                      places={places}
                      onHoverRegion={setHoverRegionId}
                      visible={(id) =>
                        !hiddenObjects.has(id) &&
                        !(
                          relationshipNav.focus?.mode === "arrange" &&
                          !relationshipNav.focus.ids.includes(id)
                        )
                      }
                      attention={{
                        selected,
                        active: selectedId,
                        expanded: expansionId,
                        focusedInput,
                        overlay,
                        related,
                        quiet,
                        compare,
                        previewInput,
                        trialSlice:
                          previewInput && variation?.others?.length
                            ? slicePage
                            : undefined,
                        heldInputs: previewInput
                          ? variation?.others?.map((o) => o.input)
                          : undefined,
                        trialPage:
                          variation && !measurementTrial && trialPage !== page
                            ? working
                            : undefined,
                        inspected:
                          linkMenu?.mode === "inspect"
                            ? [
                                linkMenu.source,
                                ...connectionNodes.map((node) => node.id),
                              ]
                            : [],
                        directEdit: quiet && !variation,
                        maxWidth: (viewportWidth - 24) / zoom,
                      }}
                      math={{
                        trace: valueTrace
                          ? {
                              plan: valueTrace,
                              inspect: traceSource,
                            }
                          : undefined,
                        scrubFor,
                        highlight:
                          linkedName ||
                          (systemOpen && systemInput
                            ? p.statements.get(systemInput)?.name
                            : undefined),
                        expressionTarget:
                          artifactFocus?.target === "expression"
                            ? linkedArtifact?.output
                            : undefined,
                        resultTarget:
                          artifactFocus?.target === "context"
                            ? linkedArtifact?.output
                            : undefined,
                        requirementTarget:
                          artifactFocus?.target === "requirement"
                            ? linkedRequirement
                            : undefined,
                      }}
                      editor={{
                        id: editing,
                        begin,
                        editReference: setReferenceEditor,
                        render: (id) => (
                          <RegionEditor
                            key={`${id}:${writing.revision}`}
                            id={id}
                            buffer={writing}
                            page={page}
                            accepted={accepted}
                            editor={editor}
                            skipBlur={skipBlur}
                            commit={commit}
                            groups={spatial.scene.groups}
                            groupTab={editingGroup ? groupTab : undefined}
                            paletteOpen={paletteOpen}
                          />
                        ),
                        defineMissing: (name) => {
                          const next = session.create(
                            undefined,
                            hierarchy.scope,
                          );
                          session.write(next, `${name} := `);
                          begin(next);
                        },
                      }}
                      actions={{
                        select: (id, shift, clearDetail) => {
                          if (
                            valueTrace &&
                            id !== valueTrace.root &&
                            !valueTrace.rows.has(id)
                          )
                            setTraceRequest(undefined);
                          if (!shift) setCanvasSelection([id]);
                          setSelected(id);
                          setAreaSelection(id);
                          if (clearDetail) {
                            setTerm(undefined);
                            setSelectionDetail(undefined);
                          }
                        },
                        inspectConnections,
                        closeRelationship: () => {
                          setTerm(undefined);
                          setOverlay("none");
                        },
                        inspectSymbol: (source) => {
                          if (!hierarchy.visible(source)) {
                            setModelTrace(source);
                            return true;
                          }
                          setDataSelection(undefined);
                          setAreaSelection(source);
                        },
                        chooseTerm,
                        setResultUnit: (id, unit) => {
                          if (!beforeModelAction())
                            throw Error("Finish the current edit first.");
                          session.setResultDisplayUnit(id, unit);
                        },
                        setEquationDisplay: (id, changes) => {
                          if (session.document !== acceptedDocument)
                            throw Error(
                              "The worksheet changed. Reopen Display and try again.",
                            );
                          if (!beforeModelAction())
                            throw Error("Finish the current edit first.");
                          if (session.document !== acceptedDocument)
                            throw Error(
                              "The worksheet changed. Reopen Display and try again.",
                            );
                          session.setEquationDisplay(id, changes);
                        },
                        resizeEquation: (id, width) => {
                          try {
                            if (
                              session.document !== acceptedDocument ||
                              !beforeModelAction() ||
                              session.document !== acceptedDocument
                            )
                              throw Error(
                                "The worksheet changed. Try resizing again.",
                              );
                            session.setEquationDisplay(id, { width });
                          } catch (error) {
                            setMessage((error as Error).message);
                          }
                        },
                        inspectResult: (id, name) => {
                          setSelectionDetail({ owner: id, kind: "result" });
                          const a = artifacts.find((a) => a.output === id);
                          if (a) {
                            setArtifactFocus({ id: a.id, target: "context" });
                            setSelected(id);
                            setTerm(undefined);
                          }
                          if (trials.expand) {
                            setSelected(id);
                            setAreaSelection(id);
                            setCanvasSelection([]);
                            setTraceRequest(undefined);
                            const side = panelSide(
                              chrome.preferences.layout,
                              "inspector",
                            );
                            const dock =
                              side && chrome.preferences.layout.groups[side];
                            if (
                              !dock ||
                              dock.collapsed ||
                              dock.active !== "inspector"
                            )
                              inspectResultId(id);
                          } else chooseTerm(id, name);
                        },
                        navigateLink,
                        traceValues: openValueTrace,
                        revealSource: revealWorksheetObject,
                        socketDown: startSocketGesture,
                      }}
                      commands={{
                        enabled: !variation && !palette,
                        contextFor: commandContextFor,
                        dispatch: dispatchCommand,
                        execute: executeCommand,
                        more: openActionMenu,
                      }}
                      data={{
                        states: datasetStates,
                        selection: activeData,
                        relatedIds: dataRelatedIds,
                        symbols: dataSymbols,
                        hover: dataDrag?.target,
                        selectedQuantity: areaSelection || selectedId,
                        collapsed: collapsedData,
                        toggle: toggleDataset,
                        investigate,
                        applyGoal: acceptGoal,
                        tryProbe: designPanel
                          ? (points, output) => {
                              if (
                                !workspaceEdits.finish() ||
                                session.document !== acceptedDocument
                              )
                                throw Error(
                                  "Finish editing and reopen this preview.",
                                );
                              trialFromProbe(points);
                              setTrialDisplay({
                                input: points[0].input,
                                output,
                                view: trialState?.view,
                              });
                              setSelectionDetail(undefined);
                            }
                          : undefined,
                        keepStudy: (id, study, spaceTab, name) => {
                          if (
                            exploration ||
                            !beforeModelAction() ||
                            session.document !== acceptedDocument
                          )
                            throw Error(
                              "Finish editing and reopen this preview.",
                            );
                          const plot = session.state.plots.find(
                            (p) => p.id === id,
                          );
                          if (!plot)
                            throw Error("This plot is no longer available.");
                          if (spaceTab && study.space?.selected !== undefined)
                            keepDesignPoint(
                              session,
                              id,
                              study.space.selected,
                              name,
                            );
                          else
                            session.saveScenario(
                              name,
                              studyAssignments(session.state, plot, study),
                            );
                        },
                        setLiveView: (id, view) => {
                          if (
                            exploration ||
                            !beforeModelAction() ||
                            session.document !== acceptedDocument
                          )
                            throw Error(
                              "Finish the current edit or exploration before changing a live view.",
                            );
                          session.setLiveView(id, view);
                        },
                        traceLive: (id) => {
                          setCanvasSelection([]);
                          setSelected(id);
                          setAreaSelection(id);
                          void revealCanvasObject(id, undefined, true);
                        },
                        shareLive: (id) => {
                          if (
                            exploration ||
                            !beforeModelAction() ||
                            session.document !== acceptedDocument
                          ) {
                            setMessage(
                              "Finish the current edit or preview before sharing.",
                            );
                            return;
                          }
                          const view = page.regions.find(
                            (r) => r.id === id,
                          )?.liveView;
                          if (view)
                            shareLive({
                              version: acceptedDocument,
                              page,
                              view,
                            });
                        },
                        askLive: (id) => {
                          const rect = canvas.current
                            ?.querySelector(
                              `[data-region-id="${CSS.escape(id)}"]`,
                            )
                            ?.getBoundingClientRect();
                          askAboutObject(id, {
                            x: rect?.left ?? 90,
                            y: rect?.top ?? 90,
                          });
                          searchFocus.current = id;
                        },
                        indexed: {
                          applyFit: (preview) => {
                            requireIndexedEdit();
                            const token = session.rememberIndexedFit(preview);
                            session.applyIndexedFit(preview.dataset, token);
                          },
                          showAnalysis,
                          bind: (dataset, name, metric, id) => {
                            requireIndexedEdit();
                            if (id) session.setIndexedMetric(id, metric);
                            else
                              session.bindIndexedQuantity(
                                dataset,
                                name,
                                metric,
                                indexedPlacement(dataset),
                              );
                          },
                          removeBinding: (id) => {
                            requireIndexedEdit();
                            session.deleteRegions([id]);
                          },
                          addLinked: (id) =>
                            changeIndexedLinks(() => {
                              const at = indexedPlacement(id);
                              const next = session.addLinkedAnalysis(
                                id,
                                undefined,
                                at,
                              );
                              setCanvasSelection([]);
                              setSelected(next);
                              setAreaSelection(next);
                              requestAnimationFrame(
                                () => void revealCanvasObject(next),
                              );
                            }),
                          unlink: (id) =>
                            changeIndexedLinks(() =>
                              session.unlinkIndexedAnalysis(id),
                            ),
                          select: (id, selection) =>
                            changeIndexedLinks(() =>
                              session.setIndexedSelection(id, selection),
                            ),
                          setAnalysis: (id, analysis) => {
                            if (
                              exploration ||
                              !beforeModelAction() ||
                              session.document !== acceptedDocument
                            )
                              throw Error(
                                "Finish the current edit or preview, then reopen the analysis.",
                              );
                            session.setIndexedAnalysis(id, analysis);
                          },
                          setView: (id, view) => {
                            if (
                              exploration ||
                              !beforeModelAction() ||
                              session.document !== acceptedDocument
                            ) {
                              setMessage(
                                "Finish the current edit or preview before changing the chart.",
                              );
                              return;
                            }
                            try {
                              session.setIndexedCsvView(id, view);
                            } catch (error) {
                              setMessage((error as Error).message);
                            }
                          },
                          refresh: (id, source) => void linkCsv({ id, source }),
                          extract: extractCsv,
                        },
                        setCsvView: (id, view) => {
                          if (
                            exploration ||
                            !beforeModelAction() ||
                            session.document !== acceptedDocument
                          )
                            throw Error(
                              "Finish the current edit or exploration, then reopen the chart.",
                            );
                          session.setCsvView(id, view);
                        },
                        fitCsvCurve: ({
                          datasetId,
                          xColumn,
                          yColumn,
                          inputId,
                          maxKnots,
                        }) => {
                          try {
                            const res = session.createCurveFromCsv({
                              datasetId,
                              xColumn,
                              yColumn,
                              inputId,
                              maxKnots,
                            });
                            setSelected(res.regionId);
                            setMessage(
                              `Created compiled ${res.outputName} = interp(...) (${res.knotCount} knots).`,
                            );
                          } catch (err) {
                            setMessage((err as Error).message);
                          }
                        },
                        choose: chooseData,
                        review: openDataReview,
                        show: (id) => {
                          setSelected(id);
                          revealWorksheetObject(id);
                        },
                        selectQuantity: (id) => {
                          setDataSelection(undefined);
                          setSelected(id);
                          setAreaSelection(id);
                          revealWorksheetObject(id);
                        },
                        clear: () => {
                          setDataSelection(undefined);
                          setAreaSelection(undefined);
                          setSelected(undefined);
                        },
                        follow: (r, row) =>
                          relationshipNav.follow(r, { kind: "source", row }),
                      }}
                    />
                    {working.plots
                      .filter((plot) => hierarchy.visible(plot.id))
                      .map((plot) => (
                        <CurveRegion
                          liveDesign={() => openLiveDesign(undefined, plot.id)}
                          liveInput={
                            live ? (scrubFor(plot.input) ?? null) : undefined
                          }
                          investigate={() => investigate(plot.id)}
                          applyGoal={acceptGoal}
                          key={plot.id}
                          session={session}
                          workingPage={working}
                          askAgent={(at) => askAboutObject(plot.id, at)}
                          zoom={zoom}
                          layoutCancelVersion={spatial.cancelVersion}
                          cancelLayout={spatial.cancel}
                          comparisonContext={comparisonContext}
                          previewOnMove={trials.scrub}
                          outcomeTrial={
                            live ? undefined : outcomeTrial(plot.input)
                          }
                          previewOnRelease={
                            trials.scrub &&
                            (focusWorkspace || explicit || !!variation)
                          }
                          vary={(input, anchor, value) => {
                            if (focusWorkspace && !variation)
                              setTrialDisplay({ input, output: plot.output });
                            startVariation(input, anchor, undefined, value);
                          }}
                          configure={(settings, units) => {
                            if (
                              !beforeModelAction() ||
                              session.document !== acceptedDocument
                            )
                              throw Error(
                                "Finish the current edit, then reopen this plot.",
                              );
                            session.atomic((staged) => {
                              for (const [id, unit] of Object.entries(units))
                                staged.setResultDisplayUnit(id, unit);
                              staged.configurePlot(plot.id, settings);
                            });
                          }}
                          finishInput={
                            focusWorkspace ? finishAsTrial : finishValue
                          }
                          commands={() => paletteOpen("search")}
                          quiet={quiet}
                          revert={revertExploration}
                          plot={{ ...plot, at: places[plot.id] }}
                          compare={compare}
                          selected={selected === plot.id}
                          select={() => {
                            setCanvasSelection((current) =>
                              current.includes(plot.id) ? current : [plot.id],
                            );
                            setSelected(plot.id);
                            setTerm(undefined);
                          }}
                          move={(at) =>
                            spatial.finishPositions(
                              { [plot.id]: at },
                              undefined,
                              acceptedDocument,
                            )
                          }
                          resize={(w, h) =>
                            spatial.finishPositions(
                              {},
                              (staged) => staged.resize(plot.id, w, h),
                              acceptedDocument,
                            )
                          }
                          setOutputs={(outputs, colors) => {
                            if (!beforeModelAction())
                              throw Error("Finish the current edit first.");
                            session.setPlotOutputs(plot.id, outputs, colors);
                          }}
                          runChecked={
                            artifactMode
                              ? () => createArtifact(plot.output, plot.input)
                              : undefined
                          }
                          checkedUnavailable={
                            exploration
                              ? "Accept or revert the current preview before plotting."
                              : undefined
                          }
                          mathCount={math.equations.get(plot.id)?.length ?? 0}
                          traceOutput={openValueTrace}
                          toggleMath={() => togglePlotMath(plot.id)}
                          inspect={(id) => begin(id ?? plot.output)}
                          branch={branch}
                          reveal={() => {
                            setSelected(plot.id);
                            setOverlay("dependencies");
                          }}
                          setInput={setInput}
                        />
                      ))}
                    {!!modelFrames.length && (
                      <Suspense fallback={null}>
                        <ModelPanels
                          session={session}
                          buffers={editBuffers}
                          models={independentViews}
                          finishInputs={workspaceEdits.finish}
                          componentCreated={focusCreatedObject}
                          analyses={analysisFrames}
                          optimizations={optimizationFrames}
                          responses={optimizationResponses}
                          positions={spatial.preview}
                          move={(id, event) => spatial.start(id, event, true)}
                          beforeAction={beforeModelAction}
                          askAgent={askAboutObject}
                        />
                      </Suspense>
                    )}
                    {artifactMode &&
                      artifacts.map((a) => (
                        <ArtifactView
                          editBuffers={editBuffers}
                          dataSelection={activeData}
                          inspectMeasurement={(dataset, row, column) =>
                            chooseData({
                              dataset,
                              rows: [row],
                              columns: [column],
                            })
                          }
                          key={a.id}
                          artifact={{
                            ...a,
                            at: spatial.preview[a.id] || a.at,
                            views: a.views?.map((v) => ({
                              ...v,
                              at: spatial.preview[v.id] || v.at,
                            })),
                          }}
                          layoutCancelVersion={spatial.cancelVersion}
                          cancelLayout={spatial.cancel}
                          completeLayout={(view, geometry, expected, resize) =>
                            spatial.finishPositions(
                              resize ? {} : { [view]: geometry.at },
                              (staged) => {
                                if (
                                  !staged.artifacts
                                    .flatMap((item) => [
                                      item,
                                      ...(item.views || []),
                                    ])
                                    .some((item) => item.id === view)
                                )
                                  throw Error(
                                    "This artifact representation is unavailable.",
                                  );
                                if (resize)
                                  staged.setArtifacts((items) =>
                                    items.map((item) =>
                                      item.id === view
                                        ? {
                                            ...item,
                                            width: geometry.width,
                                            height: geometry.height,
                                          }
                                        : {
                                            ...item,
                                            ...(item.views
                                              ? {
                                                  views: item.views.map(
                                                    (part) =>
                                                      part.id === view
                                                        ? {
                                                            ...part,
                                                            width:
                                                              geometry.width,
                                                            height:
                                                              geometry.height,
                                                          }
                                                        : part,
                                                  ),
                                                }
                                              : {}),
                                          },
                                    ),
                                  );
                              },
                              expected,
                            )
                          }
                          closedViews={spatial.closed}
                          hiddenViews={hiddenObjects}
                          groupedViews={spatial.groupedViews}
                          viewContexts={spatial.scene.pins}
                          pinView={spatial.pin}
                          focusCanvas={spatial.focusObject}
                          detach={spatial.detach}
                          openTool={(editor, view, context) => {
                            const frame = spatial.frame(view);
                            spatial.openTool(
                              editor,
                              a.output,
                              a.id,
                              context,
                              frame
                                ? { x: frame.x, y: frame.y + frame.height + 36 }
                                : undefined,
                            );
                          }}
                          trace={() =>
                            inspectConnections(a.output, {
                              x: a.at.x + 24,
                              y: a.at.y + 55,
                            })
                          }
                          page={page}
                          current={working}
                          zoom={zoom}
                          change={(next) =>
                            setArtifacts((items) =>
                              items.map((item) =>
                                item.id === next.id ? next : item,
                              ),
                            )
                          }
                          remove={() => spatial.closeView(a.id)}
                          explore={exploreValue}
                          vary={startVariation}
                          exploring={!!variation}
                          finish={finishValue}
                          revert={revertExploration}
                          accept={acceptExploration}
                          undo={() => undo("artifact")}
                          focus={artifactFocus}
                          select={(target, range, quantity, view) => {
                            setSelectionDetail({
                              kind: "plot",
                              definition: a.output,
                              owner:
                                target === "input" || target === "point"
                                  ? quantity || a.input
                                  : a.output,
                              view: a.id,
                            });
                            setAreaSelection(
                              target === "input" || target === "point"
                                ? quantity || a.input
                                : a.output,
                            );
                            setArtifactFocus({
                              id: a.id,
                              target,
                              range,
                              quantity,
                              view,
                            });
                            setSelected(
                              target === "input" || target === "point"
                                ? quantity || a.input
                                : a.output,
                            );
                            setTerm(undefined);
                            setOverlay("none");
                          }}
                          pending={
                            !!exploration &&
                            exploration.input === a.input &&
                            !gestureActive
                          }
                          canKeep={
                            lastEdit?.page === page &&
                            lastEdit.input === a.input
                          }
                          branch={(keep) => {
                            if (exploration) {
                              setMessage("Accept or revert the value first.");
                              return;
                            }
                            try {
                              const context =
                                keep && lastEdit
                                  ? lastEdit.before.active
                                  : page.active;
                              session.atomic((staged) => {
                                if (
                                  keep &&
                                  lastEdit?.page === page &&
                                  lastEdit.input === a.input
                                )
                                  staged.branchEdit(a.input, lastEdit.before);
                                else staged.branch();
                                staged.setArtifacts((items) =>
                                  items.map((item) =>
                                    item.id === a.id
                                      ? {
                                          ...item,
                                          compareContext: context,
                                          comparing: keep,
                                        }
                                      : item,
                                  ),
                                );
                              });
                              clearRecovery();
                              setArtifactFocus((focus) => ({
                                id: a.id,
                                target: "point",
                                view: focus?.view,
                              }));
                              setTerm(undefined);
                            } catch (e) {
                              setMessage((e as Error).message);
                            }
                          }}
                          measure={(id, height) =>
                            setArtifactHeights((previous) =>
                              Math.abs((previous[id] || 0) - height) < 1
                                ? previous
                                : { ...previous, [id]: height },
                            )
                          }
                        />
                      ))}
                    {spatial.scene.tools.map((t) => (
                      <CanvasToolView
                        key={t.id}
                        cancelVersion={spatial.cancelVersion}
                        accepted={t}
                        complete={spatial.finishTool}
                        cancel={spatial.cancel}
                        tool={{ ...t, at: spatial.preview[t.id] || t.at }}
                        zoom={zoom}
                        hidden={hiddenObjects.has(t.id)}
                        editorProps={canvasEditors}
                        change={(next) =>
                          spatial.setScene((s) => ({
                            ...s,
                            tools: s.tools.map((t) =>
                              t.id === next.id ? next : t,
                            ),
                          }))
                        }
                        close={() => spatial.closeTool(t.id)}
                        focus={() => spatial.focusObject(t.id)}
                        detach={() => spatial.detach(t.id)}
                        grouped={spatial.scene.groups.some((g) =>
                          g.members.includes(t.id),
                        )}
                      />
                    ))}
                    {expansionId && focusedInput && (
                      <div
                        className="er-expansion-position"
                        aria-label={
                          overlay === "dependencies"
                            ? "Dependency overlay"
                            : undefined
                        }
                        style={{ left: attachmentAt.x, top: attachmentAt.y }}
                      >
                        <RelationshipExpansion
                          accepted={page}
                          current={working}
                          p={p}
                          focus={expansionId}
                          symbol={term}
                          edit={(id) =>
                            begin(id, sourceSpans(accepted.texts[id] || "")[0])
                          }
                          close={() => {
                            setTerm(undefined);
                            setOverlay("none");
                          }}
                        />
                      </div>
                    )}
                    {showComparison && (
                      <SpatialComparison
                        page={page}
                        current={working}
                        context={comparisonContext!}
                        output={comparison!.output}
                        input={comparison!.input}
                        at={attachmentAt}
                        move={(at) => session.move(attachmentId, at)}
                        scrub={scrubFor}
                        edit={(id) =>
                          begin(id, sourceSpans(accepted.texts[id] || "")[0])
                        }
                        switchContext={(id) => {
                          revertExploration();
                          session.switchContext(id);
                        }}
                        close={() => setCompare(false)}
                      />
                    )}
                  </div>
                </div>
              </div>
              {sharingLive && (
                <ShareLiveView
                  page={sharingLive.page}
                  view={sharingLive.view}
                  close={() => shareLive(undefined)}
                  stale={sharingLive.version !== acceptedDocument}
                />
              )}
              {investigation && (
                <Investigation
                  ask={(at) => askAboutObject(investigation.id, at)}
                  id={investigation.id}
                  page={investigation.page}
                  stale={acceptedDocument !== investigation.version}
                  close={() => openStudy(undefined)}
                  save={(study, name, pin, spaceTab) => {
                    if (
                      session.document !== investigation.version ||
                      !beforeModelAction() ||
                      session.document !== investigation.version
                    )
                      throw Error(
                        "The worksheet changed. Reopen the investigation.",
                      );
                    const created = session.atomic((staged) => {
                      staged.setInvestigation(investigation.id, study);
                      if (name && study && !("views" in study)) {
                        const plot = staged.state.plots.find(
                          (p) => p.id === investigation.id,
                        )!;
                        if (spaceTab && study.space) {
                          const s = study.space;
                          keepDesignPoint(
                            staged,
                            plot.id,
                            s.selected ??
                              evaluateDesignSpace(staged.state, s).ranked[0],
                            name,
                          );
                        } else
                          staged.saveScenario(
                            name,
                            studyAssignments(staged.state, plot, study),
                          );
                      }
                      if (pin && study && !("views" in study)) {
                        const view = viewFromSelection(staged.state, [
                          investigation.id,
                        ]);
                        view.panels = view.panels.filter((p) =>
                          spaceTab
                            ? p.kind === "space"
                            : p.kind !== "plot" && p.kind !== "space",
                        );
                        view.columns = 1;
                        view.width = spaceTab ? 1040 : 820;
                        view.height =
                          spaceTab || view.panels.length > 1 ? 780 : 530;
                        return staged.createLiveView(
                          view,
                          placeLiveView(view),
                          hierarchy.scope,
                        );
                      }
                    });
                    if (created) focusCreatedObject(created);
                  }}
                />
              )}
              {xray && xrayAvailable && (
                <CanvasXrayView
                  key={tabs.active}
                  canvas={canvas}
                  page={page}
                  projection={accepted}
                  initial={xray.initial}
                  temporary={xray.temporary}
                  close={() => setXray(undefined)}
                />
              )}
              {valueTrace && (
                <WorksheetTraceView
                  trace={valueTrace}
                  canvas={canvas}
                  mode={(values) =>
                    setTraceRequest((t) => t && { ...t, values })
                  }
                  focus={traceSource}
                  follow={openValueTrace}
                  pin={() => pinResult(valueTrace.root)}
                  outcome={
                    !exploration && trials.scrub
                      ? {
                          inputs: trialTargetInputs(page, valueTrace.root),
                          start: (input) => {
                            if (
                              !workspaceEdits.finish() ||
                              session.document !== acceptedDocument
                            )
                              return;
                            setTraceRequest(undefined);
                            setSelectionDetail(undefined);
                            setTrialDisplay({
                              input,
                              output: valueTrace.root,
                              origin: "trace",
                            });
                            startVariation(input);
                            requestAnimationFrame(() =>
                              document
                                .querySelector<HTMLElement>(
                                  '.focus-trial .outcome-grip [role="slider"]',
                                )
                                ?.focus({ preventScroll: true }),
                            );
                          },
                        }
                      : undefined
                  }
                  close={() => {
                    revertExploration();
                    closeValueTrace();
                  }}
                  scrubFor={scrubFor}
                  version={acceptedDocument}
                  nameFor={(id) => p.statements.get(id)?.name ?? id}
                />
              )}
            </div>
            {selectionBounds && showSelectionTools && (
              <CanvasSelectionToolbar
                bounds={selectionBounds}
                obstacles={spatial.frames.filter(
                  (f) => !hiddenObjects.has(f.id) && !spatial.closed.has(f.id),
                )}
                canvas={canvas}
                zoom={zoom}
                onEscape={() => {
                  setCanvasSelection([]);
                  setSelected(undefined);
                }}
              >
                {canvasSelection.length > 1 && (
                  <button
                    aria-label="Move selected objects"
                    title="Drag selection · Alt bypasses alignment"
                    onPointerDown={(e) => {
                      if (e.button !== 0 || !canvasSelection.length) return;
                      e.preventDefault();
                      e.stopPropagation();
                      canvas.current?.setPointerCapture(e.pointerId);
                      spatial.start(
                        canvasSelection[0],
                        e,
                        false,
                        canvasSelection,
                      );
                    }}
                  >
                    <GripVertical size={15} />
                  </button>
                )}
                <span aria-live="polite">
                  {quickContext
                    ? quickContext.target.symbol ||
                      accepted.statements.get(quickContext.target.id || "")
                        ?.name ||
                      commandSubject(quickContext)
                    : singleSearch
                      ? singleSearch.title
                      : searchesSelected
                        ? `${selectedFrames.length} spaces`
                        : `${selectedFrames.length} selected`}
                </span>
                {single &&
                  canLink &&
                  ["constraint", "equation", "quantity"].includes(
                    accepted.kinds[single],
                  ) && (
                    <SeekOnCanvas
                      page={page}
                      metric={single}
                      check={accepted.kinds[single] === "constraint"}
                      seek={(destination) => {
                        setSelected(destination.region);
                        setAreaSelection(destination.region);
                        setCanvasSelection([]);
                        setSeek(destination);
                        void revealCanvasObject(
                          destination.region,
                          undefined,
                          true,
                        );
                      }}
                    />
                  )}
                {closureCandidate && (
                  <button
                    aria-label="Close sizing loop"
                    title={`Converge ${closureCandidate.inputName} ⟲ ${closureCandidate.targetName} fixed-point sizing loop`}
                    onClick={() => {
                      try {
                        setSizingClosure(
                          solveSizingClosure(page, {
                            inputId: closureCandidate.inputId,
                            targetId: closureCandidate.targetId,
                          }),
                        );
                      } catch (e) {
                        setMessage((e as Error).message);
                      }
                    }}
                  >
                    <RefreshCw size={14} /> Close loop
                  </button>
                )}
                {searchesSelected && (
                  <>
                    <button
                      aria-pressed={!!linked || undefined}
                      title="Fit and compare all compatible plots using the first selected cursor"
                      onClick={linkSelected}
                    >
                      <GitCompareArrows size={14} /> Compare probes
                    </button>
                    <button
                      aria-label="Overlay architecture crossover curve"
                      title="Plot all selected architectures together across a shared mission sweep with exact crossover callouts"
                      onClick={() => {
                        const probIds = canvasSelection
                          .map(
                            (rid) =>
                              page.regions
                                .find((r) => r.id === rid)
                                ?.liveView?.panels.find(
                                  (p) => p.kind === "search",
                                )?.source,
                          )
                          .filter((id): id is string => !!id);
                        const spec = buildDefaultCrossoverSpec(page, probIds);
                        if (!spec) {
                          setMessage(
                            "Select 2+ compatible search spaces to overlay.",
                          );
                          return;
                        }
                        try {
                          const pos = positions(page);
                          const anchor = pos[canvasSelection[0]] ?? {
                            x: 80,
                            y: 80,
                          };
                          const id = session.createLiveView(
                            {
                              title: "Architecture Crossover",
                              width: 620,
                              height: 390,
                              columns: 1,
                              panels: [
                                {
                                  id: `panel-${crypto.randomUUID()}`,
                                  title: "Architecture Crossover",
                                  kind: "crossover",
                                  crossover: spec,
                                },
                              ],
                            },
                            { x: anchor.x, y: anchor.y + 540 },
                            hierarchy.scope,
                          );
                          setSelected(id);
                          setMessage(
                            "Placed live multi-architecture crossover curve.",
                          );
                        } catch (e) {
                          setMessage((e as Error).message);
                        }
                      }}
                    >
                      <Layers size={14} /> Overlay curve
                    </button>
                    <button
                      aria-label="Place executive decision matrix"
                      title="Rank all saved studies, subsystem variants, and CSV catalogs together on the canvas"
                      onClick={() => {
                        const firstProb =
                          canvasSelection
                            .map(
                              (rid) =>
                                page.regions
                                  .find((r) => r.id === rid)
                                  ?.liveView?.panels.find(
                                    (p) => p.kind === "search",
                                  )?.source,
                            )
                            .find(Boolean) ?? page.problems?.[0]?.id;
                        if (!firstProb) {
                          setMessage("Save a study first to build a matrix.");
                          return;
                        }
                        try {
                          const pos = positions(page);
                          const anchor = pos[canvasSelection[0]] ?? {
                            x: 80,
                            y: 80,
                          };
                          const id = session.createLiveView(
                            {
                              title: "Executive Decision Matrix",
                              width: 720,
                              height: 430,
                              columns: 1,
                              panels: [
                                {
                                  id: `panel-${crypto.randomUUID()}`,
                                  title: "Executive Decision Matrix",
                                  kind: "matrix",
                                  matrix: {
                                    problemId: firstProb,
                                    includeStudies: true,
                                    includeVariants: true,
                                    includeCatalog: true,
                                  },
                                },
                              ],
                            },
                            { x: anchor.x + 660, y: anchor.y },
                            hierarchy.scope,
                          );
                          setSelected(id);
                          setMessage("Placed live Executive Decision Matrix.");
                        } catch (e) {
                          setMessage((e as Error).message);
                        }
                      }}
                    >
                      Matrix
                    </button>
                    <button
                      aria-label="Place chained mission timeline"
                      title="Add a chained multi-segment mission profile tracking fuel burn, battery SoC, voltage sag, and motor thermal rise"
                      onClick={() => {
                        try {
                          const pos = positions(page);
                          const anchor = pos[canvasSelection[0]] ?? {
                            x: 80,
                            y: 80,
                          };
                          const id = session.createLiveView(
                            {
                              title: "Mission Timeline",
                              width: 840,
                              height: 455,
                              columns: 1,
                              panels: [
                                {
                                  id: `panel-${crypto.randomUUID()}`,
                                  title: "Chained Mission Profile",
                                  kind: "mission",
                                  mission: buildDefaultMissionSpec(page),
                                },
                              ],
                            },
                            { x: anchor.x, y: anchor.y + 540 },
                            hierarchy.scope,
                          );
                          setSelected(id);
                          setMessage("Placed live Chained Mission Timeline.");
                        } catch (e) {
                          setMessage((e as Error).message);
                        }
                      }}
                    >
                      Mission
                    </button>
                  </>
                )}
                {singleSearch?.probe?.commands && (
                  <>
                    {singleSearch.probe.commands.optimize && (
                      <button
                        aria-label="Optimize selected search"
                        title="Solve all design variables simultaneously across all cases"
                        onClick={() =>
                          singleSearch.probe?.commands?.optimize?.()
                        }
                      >
                        <Zap size={14} /> Optimize
                      </button>
                    )}
                    {singleSearch.probe.commands.fork && (
                      <button
                        aria-label="Branch selected search"
                        title="Fork an independent branch beside this space (or Alt+Drag header)"
                        onClick={() => singleSearch.probe?.commands?.fork?.()}
                      >
                        <GitBranch size={14} /> Fork
                      </button>
                    )}
                    <button
                      aria-label="Edit search drivers"
                      title="Inspect and edit drivers, bounds, and case overrides"
                      onClick={() =>
                        singleSearch.probe?.commands?.openDrivers()
                      }
                    >
                      <SlidersHorizontal size={14} /> Assumptions
                    </button>
                    <button
                      aria-label="Seek constraint wall"
                      title="Inspect limiting checks and seek margin on this space"
                      onClick={() => singleSearch.probe?.commands?.seekWall()}
                    >
                      <Crosshair size={14} /> Seek wall
                    </button>
                    {singleSearch.probe.commands.askWhy && (
                      <button
                        aria-label="Ask about search"
                        title="Draft an in-context agent question for this space"
                        onClick={() => singleSearch.probe?.commands?.askWhy?.()}
                      >
                        <Sparkles size={14} /> Ask
                      </button>
                    )}
                  </>
                )}
                {quickContext
                  ? quickCommands.map((command) => (
                      <button
                        key={command.key}
                        data-command-id={command.id}
                        disabled={!!command.unavailable}
                        title={command.unavailable || command.preview}
                        onClick={() => executeCommand(command)}
                      >
                        {command.toolbarLabel}
                      </button>
                    ))
                  : !singleSearch && selectionEdits}
                {single &&
                  (quickPlot ||
                    (quickContext &&
                      ["quantity", "equation"].includes(
                        quickContext.target.kind,
                      ) &&
                      !accepted.errors.has(single)) ||
                    (accepted.kinds[single] === "constraint" &&
                      !accepted.errors.has(single) &&
                      !!constraintSearchSource(page, single))) && (
                    <button
                      aria-label="Plot search"
                      className="er-selection-design"
                      title="Place a live optimization plot here"
                      onClick={() => placeSearch(single)}
                    >
                      <ChartNoAxesCombined size={15} />
                      <span>Plot search</span>
                    </button>
                  )}
                {single &&
                  ((accepted.kinds[single] === "equation" &&
                    !accepted.errors.has(single)) ||
                    (accepted.kinds[single] === "constraint" &&
                      !accepted.errors.has(single)) ||
                    page.models?.some((m) => m.id === single)) && (
                    <button
                      aria-label="Causal levers"
                      className="er-selection-design"
                      title="Inspect top physical drivers (auto-diff sensitivity & Solve to Pass)"
                      onClick={() => setCausalTarget(single)}
                    >
                      <Zap size={14} />
                      <span>Levers</span>
                    </button>
                  )}
                {quickContext &&
                  single &&
                  !quickPlot &&
                  ["quantity", "equation"].includes(quickContext.target.kind) &&
                  !accepted.errors.has(single) && (
                    <button
                      aria-label="Live design for selection"
                      className="er-selection-design"
                      title="Explore driving inputs"
                      onClick={() => openLiveDesign(undefined, single)}
                    >
                      <SlidersHorizontal size={15} />
                      <span>Live design</span>
                    </button>
                  )}
                {quickPlot && selectionDelete}
                {canvasSelection.length > 1 &&
                  canvasSelection.every(
                    (id) =>
                      page.regions.some((r) => r.id === id) ||
                      page.plots.some((plot) => plot.id === id),
                  ) && (
                    <button
                      aria-label="Create live view"
                      title="Create live view from selection"
                      onClick={() => createLiveView(canvasSelection)}
                    >
                      Live view
                    </button>
                  )}
                {selectedFrames.length > 1 && (
                  <button onClick={groupSelection}>Group</button>
                )}
                <details className="er-selection-more">
                  <summary>More</summary>
                  <div className="er-selection-more-actions">
                    <button
                      data-command-id="selection.fit"
                      onClick={(event) => {
                        const more = event.currentTarget.closest("details");
                        more
                          ?.querySelector("summary")
                          ?.focus({ preventScroll: true });
                        if (more) more.open = false;
                        fitSelection(canvasSelection);
                      }}
                    >
                      Fit selection
                    </button>
                    {(quickContext || singleSearch) &&
                      !quickPlot &&
                      selectionEdits}
                    {foldSelection && selectionDuplicate}
                    {selectedFrames.length > 1 && (
                      <button onClick={organizeSelection}>
                        <LayoutGrid size={14} /> Organize
                      </button>
                    )}
                    <button
                      disabled={
                        !canvasSelection.some((id) =>
                          accepted.statements.has(id),
                        )
                      }
                      onClick={() =>
                        pickConnection(
                          undefined,
                          canvasSelection.length === 2
                            ? canvasSelection.find(
                                (id) =>
                                  id !==
                                  canvasSelection.find(
                                    (id) =>
                                      accepted.statements.get(id)?.relation ===
                                        "=" && !accepted.errors.has(id),
                                  ),
                              )
                            : undefined,
                        )
                      }
                    >
                      <Link2 size={13} />
                      Connect
                    </button>
                    <button
                      disabled={selectedFrames.some(
                        (f) => f.kind === "drawing",
                      )}
                      title={
                        selectedFrames.some((f) => f.kind === "drawing")
                          ? "Engineering models use worksheet objects, not decorative drawings."
                          : undefined
                      }
                      onClick={() =>
                        prepareModel(selectedFrames.map((f) => f.id))
                      }
                    >
                      Make model
                    </button>
                  </div>
                </details>
                <button
                  aria-label="Clear canvas selection"
                  onClick={() => setCanvasSelection([])}
                >
                  <X size={14} />
                </button>
              </CanvasSelectionToolbar>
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
        </WorkspaceDock>
        {spatial.error && (
          <div role="status" className="er-message">
            {spatial.error}
          </div>
        )}
        {!designPanel && trialPanel}
        {!variation &&
          explicit &&
          exploration &&
          working !== page &&
          !(pointControls && pointControls.input === exploration.input) && (
            <InlineExploration
              proposal={exploration}
              accepted={accepted}
              current={p}
              anchor={explorationAnchor}
              busy={gestureActive}
              accept={acceptExploration}
              revert={revertExploration}
            />
          )}
        {/* Model sliders share toolbar Undo. A floating receipt here would cover the next control. */}
        {!exploration &&
          lastEdit?.page === page &&
          !lastEdit.anchor?.closest(".nm-object[data-instrument]") &&
          !(pointControls && pointControls.input === lastEdit.input) && (
            <InlineRecovery
              anchor={lastEdit.anchor}
              input={lastEdit.input}
              previous={lastEdit.previous}
              undo={() => undo("recovery")}
            />
          )}
        {term && selectedId && !trials.expand && (
          <aside
            className="er-popover er-term-popover"
            aria-label="Quantity actions"
          >
            <header>
              <b>{label(term)}</b>
              <button
                aria-label="Close quantity actions"
                onClick={() => setTerm(undefined)}
              >
                <X size={14} />
              </button>
            </header>
            {refs.length === 1 ? (
              <>
                <p>
                  {p.kinds[refs[0]] === "quantity"
                    ? "Assigned quantity"
                    : "Computed quantity"}{" "}
                  · this page
                  <br />
                  {display(p.solved.values.get(term))}
                </p>
                <button onClick={() => begin(refs[0])}>
                  Edit definition <ArrowUpRight size={13} />
                </button>
                {resolveCommands(
                  commandContextFor(refs[0], undefined),
                  dispatchCommand,
                )
                  .filter((command) => command.id === "response.plot")
                  .map((command) => (
                    <button
                      key={command.key}
                      disabled={!!command.unavailable}
                      title={command.unavailable}
                      onClick={() => executeCommand(command)}
                    >
                      {command.label}
                    </button>
                  ))}
                <button onClick={branch}>Try another assumption</button>
                <button onClick={() => setOverlay("dependencies")}>
                  Reveal dependencies
                </button>
              </>
            ) : (
              <p>
                {refs.length > 1
                  ? "This name is ambiguous: more than one definition uses it."
                  : "Unresolved on this page. Define it without leaving your calculation."}
              </p>
            )}
            <small>
              Selection, definition, and calculation remain the same object.
            </small>
          </aside>
        )}
        {palette && (
          <CommandPalette
            palette={palette}
            query={query}
            setQuery={setQuery}
            setPalette={setPalette}
            close={closePalette}
            addConcept={(name) => {
              if (name === "Data") {
                const command = globalCommands.find(
                  (item) => item.id === "data.import",
                );
                if (command) executeCommand(command);
                return;
              }
              if (name === "Plot") {
                const command = selectedCommands.find(
                  (item) => item.id === "response.plot",
                );
                if (command) executeCommand(command);
                else
                  setMessage("Select a resolved equation to plot a response.");
                return;
              }
              if (
                ["Equation", "Quantity", "Constraint", "Note"].includes(name)
              ) {
                if (editing)
                  requestAnimationFrame(() => editor.current?.focus());
                else fresh();
                return;
              }
              setConcept(name);
            }}
            requestedConnection={requestedConnection}
            requestedPlot={requestedPlot}
            selectedContext={selectedContext!}
            scopeLabel={
              hierarchy.path.map((model) => model.name).join(" / ") || "Canvas"
            }
            page={page}
            p={p}
            paletteCommands={paletteCommands}
            recentCommands={recentCommands}
            executeCommand={executeCommand}
            enterModel={(id) =>
              dashboard
                ? tabViews.openWorksheet(id)
                : navigateAfterEditing(() => hierarchy.go(id))
            }
            revealRegion={(id) =>
              navigateAfterEditing(() => hierarchy.reveal(id))
            }
            studioActions={{
              onJointSolve: () => {
                setCausalTarget(undefined);
                setInspectorOpen(false);
                setJointSolverOpen(true);
              },
              onTidyCanvas: () => {
                const res = session.tidyCanvas();
                setMessage(
                  res.movedCount > 0
                    ? `Tidied ${res.movedCount} items into clean zones.`
                    : "Canvas zones are already tidy.",
                );
                requestAnimationFrame(() =>
                  requestAnimationFrame(() => fitAllRef.current()),
                );
              },
              onToggleReview: () => setReviewMode((v) => !v),
              onSwitchScenario: (id) => switchScenario(id),
              reviewMode,
            }}
            regionOwner={hierarchy.owner}
          />
        )}
        {plotReview && (
          <PlotModelReview
            review={plotReview}
            session={session}
            close={() => setPlotReview(undefined)}
            save={(options) => {
              const { plan } = plotReview;
              const at = modelPlacement(
                plan.members,
                positions(page)[plan.plot],
              );
              const id = session.createModelFromPlot(plan.plot, {
                ...options,
                at,
              });
              setPlotReview(undefined);
              setCanvasSelection([]);
              setSelectionDetail(undefined);
              setAreaSelection(undefined);
              setSelected(id);
              requestAnimationFrame(() => revealCommandObject(id));
            }}
          />
        )}
        {modelReview && (
          <ModelReview
            datasets={datasetStates}
            key={modelReview.existing?.id || "new-model"}
            page={page}
            members={modelReview.members}
            existing={modelReview.existing}
            folded={modelReview.folded}
            representations={hierarchyRepresentations}
            close={() => setModelReview(undefined)}
            save={(model) => {
              if (modelReview.existing)
                session.exposeModel(
                  model.id,
                  model.inputs,
                  model.outputs,
                  model.name,
                );
              else {
                const at = modelPlacement(model.members);
                session.createWorksheetModel(model, at, true);
                requestAnimationFrame(() => revealCommandObject(model.id));
              }
              setModelReview(undefined);
              setCanvasSelection([]);
              setSelected(model.id);
            }}
          />
        )}
        {modelConnection && (
          <ModelConnection
            page={page}
            datasets={datasetStates}
            source={modelConnection}
            initialTarget={modelConnectionTarget}
            close={() => {
              setModelConnection(undefined);
              setModelConnectionTarget(undefined);
            }}
            accept={(edit) => session.connect(edit)}
          />
        )}
        {concept && (
          <aside
            className="er-popover er-concept"
            aria-label="Region design discussion"
          >
            <header>
              <span>Interaction design · {concept}</span>
              <button
                aria-label="Close concept"
                onClick={() => setConcept(undefined)}
              >
                <X size={14} />
              </button>
            </header>
            <p>{concepts.find(([name]) => name === concept)?.[2]}</p>
            <small>
              What must remain consistent when this object appears as notation,
              a curve, or a physical representation?
            </small>
            <button
              onClick={() => {
                setConcept(undefined);
                if (editing) editor.current?.focus();
                else if (selectedId) begin(selectedId);
                else fresh();
              }}
            >
              Continue writing
            </button>
          </aside>
        )}
        <CanvasWireOverlay wireDrag={wireDrag} />
        {(causalTarget || jointSolverOpen || inspectorOpen) && (
          <Suspense fallback={null}>
            <EngineeringInspectorDock
              page={page}
              selectedId={
                causalTarget ?? viewSelection ?? canvasSelection[0] ?? selected
              }
              initialTab={
                causalTarget || (inspectorOpen && !jointSolverOpen)
                  ? "selection"
                  : "system"
              }
              onClose={() => {
                setCausalTarget(undefined);
                setJointSolverOpen(false);
                setInspectorOpen(false);
                setInspectorFocusId(undefined);
              }}
              onPreviewInputs={(source, inputs) =>
                setLiveTrial((prev) => ({
                  source,
                  inputs: { ...(prev?.inputs ?? {}), ...inputs },
                }))
              }
              onCommitInputs={(inputs, label) =>
                commitWorksheetInputs(inputs, label)
              }
              onUpdateLiveView={(regionId, nextView) =>
                session.setLiveView(regionId, nextView)
              }
              onFitCsvCurve={(req) => {
                try {
                  const res = session.createCurveFromCsv(req);
                  setSelected(res.regionId);
                  setMessage(
                    `Created compiled ${res.outputName} = interp(...) with ${res.knotCount} knots.`,
                  );
                } catch (err) {
                  setMessage((err as Error).message);
                }
              }}
              onAddSynthesizer={
                page.regions.some((r) => !!r.data)
                  ? () => {
                      const spec = buildDefaultSynthesizerSpec(page);
                      if (!spec) {
                        setMessage(
                          "Import a CSV hardware catalog whose column names match worksheet inputs first.",
                        );
                        return;
                      }
                      const id = session.createLiveView(
                        {
                          title: "Discrete BOM Synthesizer",
                          width: 600,
                          height: 445,
                          columns: 1,
                          panels: [
                            {
                              id: `panel-${crypto.randomUUID()}`,
                              title: "Pareto BOM Frontier",
                              kind: "synthesizer",
                              synthesizer: spec,
                            },
                          ],
                        },
                        canvasPoint(
                          window.innerWidth / 2,
                          window.innerHeight / 2,
                        ),
                        hierarchy.scope,
                      );
                      setSelected(id);
                      setMessage("Placed Discrete BOM Synthesizer.");
                    }
                  : undefined
              }
              onHoverObject={setInspectorFocusId}
              onFrameObject={(id) => {
                setSelected(id);
                const el = canvas.current?.querySelector(canvasSelectorFor(id));
                if (el) {
                  revealCanvasElement(el, {
                    block: "center",
                    inline: "center",
                    behavior: "smooth",
                  });
                }
              }}
            />
          </Suspense>
        )}
        {liveTrial && !linked && !live && !exploration && (
          <div
            className="cs-live-trial-bar"
            role="status"
            aria-label="Active live trial preview"
            data-live-trial-bar=""
            data-canvas-controls=""
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="cs-live-trial-dot" aria-hidden="true" />
            <span>
              Live trial · <strong>{liveTrial.source}</strong>
            </span>
            <button
              type="button"
              className="cs-live-trial-commit"
              onClick={commitLiveTrial}
            >
              Commit to worksheet
            </button>
            <button
              type="button"
              className="cs-live-trial-discard"
              onClick={() => setLiveTrial(undefined)}
            >
              Discard <kbd>Esc</kbd>
            </button>
          </div>
        )}
        {!page.regions.length &&
          !page.models?.length &&
          !page.plots.length &&
          !editing &&
          !dashboard &&
          !presenting &&
          !systemActive &&
          !agentPreview &&
          !live &&
          !explorer && (
            <Suspense fallback={null}>
              <StarterWorkbenches
                onSelect={(id) => {
                  try {
                    const summary = populateStarterWorkbench(session, id);
                    setMessage(
                      `Loaded ${summary}. Undo restores the blank canvas.`,
                    );
                    requestAnimationFrame(() =>
                      requestAnimationFrame(() => fitAllRef.current()),
                    );
                  } catch (err) {
                    setMessage((err as Error).message);
                  }
                }}
                onOpenPalette={() =>
                  setAddPalette({
                    open: true,
                    at: {
                      x: Math.round(window.innerWidth / 2),
                      y: Math.round(window.innerHeight / 2 - 40),
                    },
                  })
                }
              />
            </Suspense>
          )}
        {addPalette.open && (
          <Suspense fallback={null}>
            <SpatialAddPalette
              open={addPalette.open}
              at={addPalette.at}
              onClose={() => setAddPalette((p) => ({ ...p, open: false }))}
              onImportCsv={() => csvFile.current?.click()}
              hasCsvDataset={page.regions.some((r) => !!r.data)}
              onCreateCsvCurve={() => {
                const ds = page.regions.find((r) => !!r.data);
                if (!ds?.data) {
                  setMessage("Import a CSV datasheet first.");
                  return;
                }
                const table = readCsv(ds.data);
                const numericCols = table.headers
                  .map((_, ci) => ci)
                  .filter((ci) => {
                    let count = 0;
                    for (const row of table.rows) {
                      if (
                        /^[-+]?(?:\d+\.?\d*|\.\d+)/.test((row[ci] ?? "").trim())
                      )
                        count++;
                    }
                    return count >= 2;
                  });
                if (numericCols.length < 2) {
                  setMessage("CSV needs at least 2 numeric columns.");
                  return;
                }
                const inputReg = page.regions.find((r) => {
                  const st = accepted.statements.get(r.id);
                  return (
                    st &&
                    !st.anonymous &&
                    accepted.kinds[r.id] === "quantity" &&
                    responseQuantity(accepted, r.id)
                  );
                });
                if (!inputReg) {
                  setMessage(
                    "Define a numeric input variable first (e.g. x = 10).",
                  );
                  return;
                }
                try {
                  const pt = canvasPoint(addPalette.at.x, addPalette.at.y);
                  const res = session.createCurveFromCsv({
                    datasetId: ds.id,
                    xColumn: numericCols[0],
                    yColumn: numericCols[1],
                    inputId: inputReg.id,
                    at: pt,
                  });
                  setSelected(res.regionId);
                  setMessage(
                    `Created compiled ${res.outputName} = interp(...) with ${res.knotCount} knots.`,
                  );
                } catch (err) {
                  setMessage((err as Error).message);
                }
              }}
              onAddEquation={(text) => {
                const pt = canvasPoint(addPalette.at.x, addPalette.at.y);
                const id = session.create(pt, hierarchy.scope);
                const res = session.write(id, text);
                setSelected(id);
                if (!res.ok) setMessage(res.error || "Check equation syntax.");
              }}
              onAddPhysicsBlock={(templateId) => {
                try {
                  const pt = canvasPoint(addPalette.at.x, addPalette.at.y);
                  const res = session.instantiatePhysicsBlock({
                    templateId,
                    at: pt,
                  });
                  setSelected(res.modelId);
                  setMessage(
                    `Placed scoped block "${res.name}" (${res.prefix}_*). Drag output ● to wire.`,
                  );
                } catch (err) {
                  setMessage((err as Error).message);
                }
              }}
              onAddDesignSpace={() =>
                dropQuickDesignSpace(
                  canvasPoint(addPalette.at.x, addPalette.at.y),
                )
              }
              onAddBlueprint={() => {
                try {
                  const pt = canvasPoint(addPalette.at.x, addPalette.at.y);
                  const id = session.createLiveView(
                    {
                      title: "Parametric 2D Blueprint",
                      width: 580,
                      height: 390,
                      columns: 1,
                      panels: [
                        {
                          id: `panel-${crypto.randomUUID()}`,
                          title: "Top-Down CAD Envelope",
                          kind: "blueprint",
                          blueprint: buildDefaultBlueprintSpec(page),
                        },
                      ],
                    },
                    pt,
                    hierarchy.scope,
                  );
                  setSelected(id);
                  setMessage("Placed live Parametric 2D Blueprint.");
                } catch (err) {
                  setMessage((err as Error).message);
                }
              }}
              onAddSynthesizer={
                page.regions.some((r) => !!r.data)
                  ? () => {
                      try {
                        const spec = buildDefaultSynthesizerSpec(page);
                        if (!spec) {
                          setMessage(
                            "Import a CSV hardware catalog whose column names match worksheet inputs first.",
                          );
                          return;
                        }
                        const pt = canvasPoint(
                          addPalette.at.x,
                          addPalette.at.y,
                        );
                        const id = session.createLiveView(
                          {
                            title: "Discrete BOM Synthesizer",
                            width: 600,
                            height: 440,
                            columns: 1,
                            panels: [
                              {
                                id: `panel-${crypto.randomUUID()}`,
                                title: "Catalog × Continuous Sizing Frontier",
                                kind: "synthesizer",
                                synthesizer: spec,
                              },
                            ],
                          },
                          pt,
                          hierarchy.scope,
                        );
                        setSelected(id);
                        setMessage(
                          "Placed Discrete BOM Synthesizer — click any Pareto BOM to preview or commit.",
                        );
                      } catch (err) {
                        setMessage((err as Error).message);
                      }
                    }
                  : undefined
              }
              onAddMatrix={() => {
                const firstProb = page.problems?.[0]?.id;
                if (!firstProb) {
                  setMessage("Save a study first to build a Decision Matrix.");
                  return;
                }
                try {
                  const pt = canvasPoint(addPalette.at.x, addPalette.at.y);
                  const id = session.createLiveView(
                    {
                      title: "Executive Decision Matrix",
                      width: 780,
                      height: 440,
                      columns: 1,
                      panels: [
                        {
                          id: `panel-${crypto.randomUUID()}`,
                          title: "All Candidate Architectures",
                          kind: "matrix",
                          matrix: {
                            problemId: firstProb,
                            includeStudies: true,
                            includeVariants: true,
                            includeCatalog: true,
                          },
                        },
                      ],
                    },
                    pt,
                    hierarchy.scope,
                  );
                  setSelected(id);
                  setMessage("Placed live Executive Decision Matrix.");
                } catch (err) {
                  setMessage((err as Error).message);
                }
              }}
              onAddCrossover={() => {
                const spec = buildDefaultCrossoverSpec(page);
                if (!spec) {
                  setMessage(
                    "Add 2+ studies or subsystem variants to plot a crossover.",
                  );
                  return;
                }
                try {
                  const pt = canvasPoint(addPalette.at.x, addPalette.at.y);
                  const id = session.createLiveView(
                    {
                      title: "Architecture Crossover",
                      width: 630,
                      height: 410,
                      columns: 1,
                      panels: [
                        {
                          id: `panel-${crypto.randomUUID()}`,
                          title: "Architecture Crossover",
                          kind: "crossover",
                          crossover: spec,
                        },
                      ],
                    },
                    pt,
                    hierarchy.scope,
                  );
                  setSelected(id);
                  setMessage("Placed live multi-architecture crossover curve.");
                } catch (err) {
                  setMessage((err as Error).message);
                }
              }}
              onAddMission={() => {
                try {
                  const pt = canvasPoint(addPalette.at.x, addPalette.at.y);
                  const id = session.createLiveView(
                    {
                      title: "Chained Mission Profile",
                      width: 860,
                      height: 455,
                      columns: 1,
                      panels: [
                        {
                          id: `panel-${crypto.randomUUID()}`,
                          title: "Multi-Segment Transient Physics",
                          kind: "mission",
                          mission: buildDefaultMissionSpec(page),
                        },
                      ],
                    },
                    pt,
                    hierarchy.scope,
                  );
                  setSelected(id);
                  setMessage("Placed live Chained Mission Timeline.");
                } catch (err) {
                  setMessage((err as Error).message);
                }
              }}
              onTidyCanvas={() => {
                const res = session.tidyCanvas();
                setMessage(
                  res.movedCount > 0
                    ? `Tidied ${res.movedCount} canvas items into non-overlapping zones.`
                    : "Canvas zones are already tidy.",
                );
              }}
              onExportBrief={downloadDesignBrief}
            />
          </Suspense>
        )}
        {(message || visibleFileNotice) && (
          <div
            className={`er-message${feedback.transient ? " er-message-transient" : ""}`}
            data-canvas-controls
            aria-label={deletion ? "Deletion references" : undefined}
            role={deletion ? "region" : "status"}
            style={
              deletion && message && feedback.at
                ? {
                    left: `clamp(12px, ${feedback.at.x}px, calc(100vw - 352px))`,
                    top: `clamp(12px, ${feedback.at.y + 8}px, calc(100vh - 132px))`,
                    right: "auto",
                    bottom: "auto",
                    maxHeight: `calc(100vh - clamp(12px, ${feedback.at.y + 8}px, calc(100vh - 132px)) - 12px)`,
                  }
                : undefined
            }
          >
            <span role={deletion ? "status" : undefined}>
              {message || visibleFileNotice}
            </span>
            {deletion && deletion.blockers.length > 0 && (
              <ul className="er-deletion-references">
                {deletion.blockers.map((blocker) => (
                  <li key={blocker.id}>
                    <strong>{blocker.label}</strong>
                    <div>
                      {blocker.kind} ·{" "}
                      {blocker.kind === "Drawing in area" ? "Inside" : "Uses"}{" "}
                      {blocker.sources.map(({ label }) => label).join(", ")}
                    </div>
                    {blocker.contexts && (
                      <small>{blocker.contexts.join(", ")}</small>
                    )}
                    {blocker.remedy && <small>{blocker.remedy}</small>}
                    <div className="er-deletion-actions">
                      <button
                        type="button"
                        aria-label={`Show ${blocker.label}`}
                        onClick={() => void showDeletionBlocker(blocker)}
                      >
                        Show
                      </button>
                      {blocker.selectable && (
                        <button
                          type="button"
                          aria-label={`Add ${blocker.label} to selection`}
                          disabled={!sameDeletionSelection}
                          onClick={() => addDeletionBlocker(blocker.id)}
                        >
                          Add to selection
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {deletion?.note && <p role="status">{deletion.note}</p>}
            {!message &&
              visibleFileNotice &&
              fileLink.status === "permission" && (
                <div>
                  <button onClick={() => void resumeFileUpdates()}>
                    Resume file updates
                  </button>
                </div>
              )}
            {!feedback.transient && (
              <button
                aria-label="Dismiss message"
                onClick={() =>
                  message ? setMessage("") : setFileNoticeDismissed(true)
                }
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}
        {storageError && (
          <aside className="er-storage-error" role="status">
            {storageError}
            {saved?.blocked && (workspace.store() || saved.legacyRescue) && (
              <button onClick={() => void saveWorkspaceFile("rescue")}>
                Save recovered file
              </button>
            )}
            {!saved?.blocked && (
              <>
                <button onClick={() => void saveLocal()}>
                  Retry local save
                </button>
                <button onClick={() => void saveWorkspaceFile()}>
                  Save current work to file
                </button>
              </>
            )}
          </aside>
        )}
        {pngTarget && (
          <PngBackgroundDialog
            close={() => setPngTarget(undefined)}
            choose={(background) => exportPng(pngTarget, background)}
          />
        )}
        {inspectorId &&
          selected === inspectorId &&
          !editing &&
          p.statements.has(inspectorId) && (
            <ResultInspector
              key={inspectorId}
              page={working}
              projection={p}
              id={inspectorId}
              preview={working !== page}
              edit={begin}
              trace={openValueTrace}
              pin={pinResult}
              plot={choosePlot}
              openLens={setLensId}
              explore={exploreFromInspector}
              close={() => inspectResultId(undefined)}
            />
          )}
        {lensId && (
          <RelationshipLens
            key={lensId}
            page={working}
            projection={p}
            groups={spatial.scene.groups}
            id={lensId}
            onViewChange={(view) => {
              lensView.current = view;
            }}
            close={() => setLensId(undefined)}
          />
        )}
        {presenting && (
          <Suspense fallback={null}>
            <WorksheetPresentation
              page={page}
              projection={accepted}
              drawing={spatial.drawing}
              groups={spatial.scene.groups}
              title={title}
              close={() => setPresenting(false)}
            />
          </Suspense>
        )}
        {calculationEdit && (
          <CalculationEditor
            document={calculationEdit.document}
            group={calculationEdit.group}
            page={calculationEdit.page}
            close={() => setCalculationEdit(undefined)}
            save={(calculation, name) => {
              if (session.document !== calculationEdit.document)
                throw Error(
                  "The worksheet changed. Reopen Sections and try again.",
                );
              setCalculationGroup(
                session,
                calculationEdit.group.id,
                calculation,
                name,
              );
              setCanvasSelection([]);
              setSelected(undefined);
              closeValueTrace();
            }}
          />
        )}
        {layoutReview && (
          <OrganizeWorkspaceDialog
            review={layoutReview}
            session={session}
            close={() => setLayoutReview(undefined)}
            apply={() => {
              setLayoutReview(undefined);
              setCanvasSelection([]);
              setSelected(undefined);
              revealAreaCanvas.current?.();
              setFeedback({
                text: "Workspace organized. Undo restores the previous layout.",
                transient: true,
              });
            }}
          />
        )}
        {cleanupOpen && (
          <CanvasCleanupDialog
            session={session}
            store={workspace.store}
            save={saveLocal}
            close={() => setCleanupOpen(false)}
          />
        )}
        {history && (
          <Suspense fallback={null}>
            <CalculationHistory
              session={session}
              close={() => setHistory(false)}
            />
          </Suspense>
        )}
        {shortcutsOpen && (
          <Suspense fallback={null}>
            <KeyboardShortcuts
              preferences={shortcutPreferences}
              close={() => setShortcutsOpen(false)}
            />
          </Suspense>
        )}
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
