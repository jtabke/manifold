import {
  lazy,
  Suspense,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import { Link2 } from "lucide-react";
import type { Artifact, ArtifactFocus } from "../artifacts";
import {
  canArrangeCalculation,
  setCalculationGroup,
} from "../calculationGroup";
import type { CanvasGroup } from "../canvasScene";
import { evaluateDesignSpace } from "../designSpace";
import { keepDesignPoint } from "../designSpaceEdits";
import {
  project,
  type Page,
  type Point,
  type RegionSession,
} from "../document";
import { sourceSpans } from "../editing";
import type {
  CanvasCommand,
  CommandContext,
  CommandRequest,
  CommandSelection,
} from "../interaction/commands";
import type { useCanvasNavigation } from "../interaction/useCanvasNavigation";
import type { useRelationshipNavigation } from "../interaction/useRelationshipNavigation";
import { studyAssignments } from "../investigations";
import { viewFromSelection, type LiveView } from "../liveView";
import type { NestedModel } from "../models";
import type { plotMath } from "../plotMath";
import { AmbientCausalOverlay } from "../renderers/AmbientCausalOverlay";
import type { EditorProps } from "../renderers/AreaEditors";
import { ArtifactView } from "../renderers/ArtifactView";
import { CanvasToolView, CanvasGroupView } from "../renderers/CanvasObjects";
import {
  CanvasSpatialHud,
  type BranchPeel,
} from "../renderers/CanvasSpatialHud";
import type { usePortWireDrag } from "../renderers/CanvasWireOverlay";
import { CanvasXrayView } from "../renderers/CanvasXray";
import { CurveRegion } from "../renderers/CurveRegion";
import { DataRelationshipOverlay } from "../renderers/DataRelationshipOverlay";
import { DatasetResult, type DataSelection } from "../renderers/DatasetViews";
import {
  DrawingCanvas,
  type useDrawingActions,
} from "../renderers/DrawingCanvas";
import { CanvasReferenceLayer } from "../renderers/CanvasReferenceLayer";
import { CanvasBlockLayer } from "../renderers/CanvasBlockLayer";
import { referenceImages } from "../referenceImages";
import { systemBlocks } from "../systemBlocks";
import type { TrialDisplay } from "../renderers/FocusTrial";
import type { AcceptGoal } from "../renderers/GoalSeek";
import {
  RelationshipExpansion,
  SpatialComparison,
} from "../renderers/Interactions";
import { Investigation } from "../renderers/Investigation";
import type { CanvasLink } from "../renderers/LinkedProbe";
import type { LiveControls } from "../renderers/LiveDesign";
import { MathLine } from "../renderers/MathLine";
import { ModelObject } from "../renderers/ModelViews";
import type { OutcomeTrial } from "../renderers/OutcomeGrip";
import { ProposedSearch } from "../renderers/ProposedSearch";
import {
  RegionEditor,
  type RegionEditorDraft,
} from "../renderers/RegionEditor";
import { SearchLineageOverlay } from "../renderers/SearchLineageOverlay";
import { ShareLiveView } from "../renderers/ShareLiveView";
import type {
  InvestigationPath,
  InvestigationView,
} from "../renderers/SystemInvestigation";
import type { CanvasLens } from "../renderers/TacticalHud";
import { WorksheetLayer } from "../renderers/WorksheetLayer";
import { WorksheetTraceView } from "../renderers/WorksheetTrace";
import type { SizingClosureResult } from "../sizingClosure";
import { listScopedInstances } from "../scopedInstances";
import { trialTargetInputs } from "../trialTarget";
import { panelSide } from "../workspaceChrome";
import type { TraceRequest, worksheetTrace } from "../worksheetTrace";
import type { canvasViewSelection } from "./canvasViewSelection";
import type { LinkMenuState } from "./regionsHelpers";
import type { useCanvasExploration } from "./useCanvasExploration";
import type { useCanvasScene } from "./useCanvasScene";
import type { useCanvasTabs } from "./useCanvasTabs";
import type { useCsvImport } from "./useCsvImport";
import type { useDatasetStates } from "./useDatasetStates";
import type { useModels } from "./useModels";
import type { useRegionsCanvasEvents } from "./useRegionsCanvasEvents";
import type { useWorkspaceChrome } from "./useWorkspaceChrome";
import type { createEditBuffers, WorkspaceEdits } from "./workspaceFiles";

const SystemOverview = lazy(() => import("../renderers/SystemOverview"));
const SystemInvestigation = lazy(
  () => import("../renderers/SystemInvestigation"),
);
const ModelPanels = lazy(() => import("../renderers/ModelPanels"));

export interface RegionsModelCardProps {
  model: NestedModel;
  inDashboard: boolean;
  session: RegionSession;
  working: Page;
  p: ReturnType<typeof project>;
  places: Record<string, Point>;
  hierarchy: ReturnType<typeof useModels>;
  spatial: ReturnType<typeof useCanvasScene>;
  tabViews: ReturnType<typeof useCanvasTabs>;
  datasetStates: ReturnType<typeof useDatasetStates>;
  selected: string | undefined;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  modelTrace: string | undefined;
  setModelTrace: Dispatch<SetStateAction<string | undefined>>;
  setModelConnection: Dispatch<SetStateAction<string | undefined>>;
  setModelReview: Dispatch<
    SetStateAction<
      | {
          members: string[];
          existing?: NestedModel;
          folded?: boolean;
        }
      | undefined
    >
  >;
  setCausalTarget: Dispatch<SetStateAction<string | undefined>>;
  setMessage: (text: string) => void;
  startWire: ReturnType<typeof usePortWireDrag>["startWire"];
  wireDrag: ReturnType<typeof usePortWireDrag>["wireDrag"];
  wireCompatFor: ReturnType<typeof usePortWireDrag>["wireCompatFor"];
  scrubFor: (
    id: string,
  ) => ReturnType<ReturnType<typeof useCanvasExploration>["scrubFor"]>;
  askAboutObject: (id: string, at: Point) => void;
  toggleModelFold: (id: string) => void;
  openLiveDesign: (id?: string, source?: string, branchId?: string) => void;
  navigateAfterEditing: (navigate: () => void) => void;
  showSource: (id: string) => void;
}

export function RegionsModelCard({
  model,
  inDashboard,
  session,
  working,
  p,
  places,
  hierarchy,
  spatial,
  tabViews,
  datasetStates,
  selected,
  setSelected,
  modelTrace,
  setModelTrace,
  setModelConnection,
  setModelReview,
  setCausalTarget,
  setMessage,
  startWire,
  wireDrag,
  wireCompatFor,
  scrubFor,
  askAboutObject,
  toggleModelFold,
  openLiveDesign,
  navigateAfterEditing,
  showSource,
}: RegionsModelCardProps) {
  const cardAt = places[model.id] || hierarchy.at(model.id);
  const origin = model.componentOrigin;
  const linkedInstances = origin?.definition
    ? listScopedInstances(working, origin.definition)
    : [];
  const linkedCount = linkedInstances.length;
  const linkedLabel = linkedCount >= 2 ? `Linked ×${linkedCount}` : "Linked";

  return (
    <>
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
        page={working}
        scrub={scrubFor}
        askAgent={(at) => askAboutObject(model.id, at)}
        toggleFold={() => toggleModelFold(model.id)}
        liveDesign={() => openLiveDesign(undefined, model.id)}
        openTab={() => tabViews.add(model.id)}
        datasets={datasetStates}
        model={model}
        at={cardAt}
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
      {!inDashboard && origin?.definition && (
        <span
          className="er-model-linked-badge"
          data-linked-definition={origin.definition}
          data-linked-count={linkedCount}
          aria-label={`Linked template ${origin.definition}${linkedCount >= 2 ? ` (${linkedCount} instances)` : ""}`}
          title={`Template: ${origin.definition} · rev ${origin.definitionRevision}${linkedCount >= 2 ? ` · ${linkedCount} linked instances` : ""}`}
          style={{
            position: "absolute",
            left: cardAt.x,
            top: Math.max(0, cardAt.y - 22),
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            padding: "1px 7px",
            borderRadius: 999,
            fontSize: 10,
            fontWeight: 600,
            letterSpacing: "0.02em",
            lineHeight: "16px",
            color: "var(--canvas-accent, #7dd3fc)",
            background:
              "color-mix(in srgb, var(--canvas-surface, #161b26) 92%, transparent)",
            border:
              "1px solid color-mix(in srgb, var(--canvas-accent, #7dd3fc) 38%, var(--canvas-border, #2b3447))",
            pointerEvents: "none",
            userSelect: "none",
            whiteSpace: "nowrap",
          }}
        >
          <Link2 size={10} aria-hidden="true" />
          <span>{linkedLabel}</span>
        </span>
      )}
    </>
  );
}

export interface RegionsWorldContentProps {
  worldOverlays: ReactNode;
  renderCard: (model: NestedModel, inDashboard: boolean) => ReactNode;
  session: RegionSession;
  page: Page;
  working: Page;
  acceptedDocument: RegionSession["document"];
  p: ReturnType<typeof project>;
  accepted: ReturnType<typeof project>;
  original: ReturnType<typeof project> | undefined;
  livePage: Page | undefined;
  trialPage: Page;
  slicePage: Page;
  places: Record<string, Point>;
  width: number;
  height: number;
  zoom: number;
  viewportWidth: number;
  canvasRenders: number;
  canvasLens: CanvasLens;
  altHeld: boolean;
  setAltHeld: Dispatch<SetStateAction<boolean>>;
  systemActive: boolean;
  dashboard: string[] | undefined;
  artifactMode: boolean;
  quiet: boolean;
  explicit: boolean;
  focusWorkspace: boolean;
  designPanel: boolean;
  compare: boolean;
  setCompare: Dispatch<SetStateAction<boolean>>;
  comparison: { context: string; output: string; input?: string } | undefined;
  comparisonContext: string | undefined;
  overlay: "none" | "dependencies" | "requirements";
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  canvas: RefObject<HTMLDivElement | null>;
  editor: RefObject<HTMLTextAreaElement | null>;
  skipBlur: RefObject<boolean>;
  canvasProbes: RefObject<Map<string, CanvasLink>>;
  searchFocus: RefObject<string | undefined>;
  editBuffers: ReturnType<typeof createEditBuffers>;
  workspaceEdits: WorkspaceEdits;
  drawingToolbar: HTMLDivElement | null;
  navigation: ReturnType<typeof useCanvasNavigation>;
  views: ReturnType<typeof canvasViewSelection>;
  drawing: ReturnType<
    ReturnType<typeof canvasViewSelection>["read"]
  >["drawing"];
  drawingEntries: ReturnType<
    ReturnType<typeof canvasViewSelection>["read"]
  >["drawing"]["entries"];
  independentViews: ReturnType<
    ReturnType<typeof canvasViewSelection>["read"]
  >["models"];
  analysisFrames: ReturnType<
    ReturnType<typeof canvasViewSelection>["read"]
  >["analyses"];
  optimizationFrames: ReturnType<
    ReturnType<typeof canvasViewSelection>["read"]
  >["optimizations"];
  optimizationResponses: ReturnType<
    ReturnType<typeof canvasViewSelection>["read"]
  >["responses"];
  modelFrames: readonly unknown[];
  drawingActions: ReturnType<typeof useDrawingActions>;
  selectedDrawings: readonly string[];
  spatial: ReturnType<typeof useCanvasScene>;
  hierarchy: ReturnType<typeof useModels>;
  chrome: ReturnType<typeof useWorkspaceChrome>;
  datasetStates: ReturnType<typeof useDatasetStates>;
  relationshipNav: ReturnType<typeof useRelationshipNavigation>;
  canvasEditors: Omit<EditorProps, "area">;
  hiddenObjects: Set<string>;
  artifacts: Artifact[];
  setArtifacts: (
    update: Artifact[] | ((items: Artifact[]) => Artifact[]),
  ) => void;
  artifactFocus: ArtifactFocus | undefined;
  setArtifactFocus: Dispatch<SetStateAction<ArtifactFocus | undefined>>;
  setArtifactHeights: Dispatch<SetStateAction<Record<string, number>>>;
  linkedArtifact: Artifact | undefined;
  linkedName: string | undefined;
  linkedRequirement: string | undefined;
  selected: string | undefined;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  selectedId: string | undefined;
  canvasSelection: string[];
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  areaSelection: string | undefined;
  setAreaSelection: Dispatch<SetStateAction<string | undefined>>;
  setSelectionDetail: Dispatch<SetStateAction<CommandSelection | undefined>>;
  editing: string | undefined;
  writing: RegionEditorDraft;
  editingGroup: CanvasGroup | undefined | "";
  commit: (continuation?: boolean) => boolean;
  groupTab: (backward: boolean) => void;
  begin: (id: string, span?: { start: number; end: number }) => void;
  setReferenceEditor: Dispatch<SetStateAction<string | undefined>>;
  palette: "slash" | "search" | undefined;
  paletteOpen: (kind: "slash" | "search") => void;
  term: string | undefined;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  setMessage: (text: string) => void;
  beforeModelAction: () => boolean;
  setCalculationEdit: Dispatch<
    SetStateAction<
      | {
          group: CanvasGroup;
          page: Page;
          document: RegionSession["document"];
        }
      | undefined
    >
  >;
  closeValueTrace: () => void;
  prepareModel: (ids: string[], folded?: boolean) => void;
  objectLabel: (id: string) => string;
  startBranchPeel: (e: ReactPointerEvent, sourceId: string) => void;
  startSocketGesture: (fromId: string, e: ReactPointerEvent) => void;
  systemFailure: string | undefined;
  setSystemFailure: Dispatch<SetStateAction<string | undefined>>;
  investigateFailure: (id: string) => void;
  systemResponse: InvestigationView;
  setSystemResponse: Dispatch<SetStateAction<InvestigationView>>;
  systemPath: InvestigationPath | undefined;
  setSystemPath: Dispatch<SetStateAction<InvestigationPath | undefined>>;
  systemReference: string | undefined;
  setSystemReference: Dispatch<SetStateAction<string | undefined>>;
  writeSystemInput: (id: string, value: string) => string | undefined;
  systemPositions: Record<string, Point>;
  setSystemPositions: Dispatch<SetStateAction<Record<string, Point>>>;
  systemOutput: string | undefined;
  systemInput: string | undefined;
  setSystemInput: Dispatch<SetStateAction<string | undefined>>;
  systemAnchor: string | undefined;
  setSystemAnchor: Dispatch<SetStateAction<string | undefined>>;
  systemOpen: boolean;
  systemInvestigating: boolean;
  setSystemInvestigating: Dispatch<SetStateAction<boolean>>;
  setModelConnection: Dispatch<SetStateAction<string | undefined>>;
  setModelConnectionTarget: Dispatch<SetStateAction<string | undefined>>;
  enterSystemModel: (id: string) => void;
  followSystemQuantity: (id: string) => void;
  openSystem: () => void;
  closeSystem: () => void;
  internalInvestigation: boolean;
  internalAt: Point;
  linked: CanvasLink | undefined;
  setCanvasLink: Dispatch<SetStateAction<CanvasLink | undefined>>;
  live: unknown;
  liveControls: LiveControls | undefined;
  pinnedRedlinePair: [string, string] | undefined;
  branchPeel: BranchPeel | undefined;
  sizingClosure: SizingClosureResult | undefined;
  setSizingClosure: Dispatch<SetStateAction<SizingClosureResult | undefined>>;
  socketWire: { x1: number; y1: number; x2: number; y2: number } | undefined;
  activeData: DataSelection | undefined;
  setDataSelection: Dispatch<SetStateAction<DataSelection | undefined>>;
  relatedData: NonNullable<Page["dataRelations"]>;
  dataRelatedIds: Set<string>;
  dataSymbols: Set<string>;
  dataDrag: ReturnType<typeof useRegionsCanvasEvents>["dataDrag"];
  collapsedData: string[];
  toggleDataset: (id: string) => void;
  chooseData: (selection: DataSelection) => void;
  openDataReview: (
    dataset: string,
    columns: number[],
    rows: number[],
    output?: string,
    at?: Point,
  ) => void;
  agentPreview: Page | null | undefined;
  inspectorFocusId: string | undefined;
  pinnedResults: string[];
  revealCanvasObject: (
    id: string,
    input?: string,
    center?: boolean,
  ) => Promise<boolean>;
  expansionId: string | undefined;
  focusedInput: string | undefined;
  related: Set<string>;
  previewInput: string | undefined;
  variation: ReturnType<typeof useCanvasExploration>["variation"];
  measurementTrial: boolean;
  exploration: ReturnType<typeof useCanvasExploration>["exploration"];
  gestureActive: boolean;
  lastEdit: ReturnType<typeof useCanvasExploration>["lastEdit"];
  linkMenu: LinkMenuState | undefined;
  connectionNodes: { id: string; relation: string }[];
  valueTrace: ReturnType<typeof worksheetTrace> | undefined;
  setTraceRequest: Dispatch<SetStateAction<TraceRequest | undefined>>;
  traceSource: (source?: string, uses?: boolean) => void;
  scrubFor: (
    id: string,
  ) => ReturnType<ReturnType<typeof useCanvasExploration>["scrubFor"]>;
  inspectConnections: (source: string, at?: Point) => void;
  setModelTrace: Dispatch<SetStateAction<string | undefined>>;
  chooseTerm: (id: string, name: string) => void;
  trialsExpand: boolean;
  trialsScrub: boolean;
  inspectResultId: Dispatch<SetStateAction<string | undefined>>;
  navigateLink: (source: string) => void;
  openValueTrace: (id: string, symbol?: string) => void;
  revealWorksheetObject: (id: string) => void;
  commandContextFor: (
    target?: string,
    selection?: CommandSelection,
    multi?: string[],
  ) => CommandContext;
  dispatchCommand: (command: CommandRequest) => void;
  executeCommand: (command: CanvasCommand) => void;
  openActionMenu: (
    x: number,
    y: number,
    target?: string,
    kind?: "context" | "pie",
    chooseOverlap?: boolean,
    anchor?: DOMRect,
  ) => void;
  investigate: (id: string) => void;
  acceptGoal: AcceptGoal;
  trialFromProbe: ReturnType<typeof useCanvasExploration>["trialFromProbe"];
  trialState: (TrialDisplay & { input: string; output?: string }) | undefined;
  setTrialDisplay: Dispatch<SetStateAction<TrialDisplay | undefined>>;
  shareLive: Dispatch<
    SetStateAction<
      | {
          version: RegionSession["document"];
          page: Page;
          view: LiveView;
        }
      | undefined
    >
  >;
  askAboutObject: (id: string, at: Point) => void;
  markupTargetId: string | undefined;
  setMarkupTargetId: Dispatch<SetStateAction<string | undefined>>;
  openAssistant: (
    at: Point,
    focus?: string[],
    question?: string,
    submit?: boolean,
    sessionKey?: string,
  ) => boolean;
  requireIndexedEdit: () => void;
  showAnalysis: { dataset: string } | undefined;
  indexedPlacement: (id: string) => Point;
  changeIndexedLinks: (change: () => void) => void;
  linkCsv: ReturnType<typeof useCsvImport>["choose"];
  extractCsv: ReturnType<typeof useCsvImport>["extract"];
  openLiveDesign: (id?: string, source?: string, branchId?: string) => void;
  outcomeTrial: (driver: string) => OutcomeTrial | undefined;
  startVariation: ReturnType<typeof useCanvasExploration>["startVariation"];
  finishAsTrial: ReturnType<typeof useCanvasExploration>["finishAsTrial"];
  finishValue: ReturnType<typeof useCanvasExploration>["finishValue"];
  revertExploration: ReturnType<
    typeof useCanvasExploration
  >["revertExploration"];
  exploreValue: ReturnType<typeof useCanvasExploration>["exploreValue"];
  acceptExploration: ReturnType<
    typeof useCanvasExploration
  >["acceptExploration"];
  clearRecovery: ReturnType<typeof useCanvasExploration>["clearRecovery"];
  setInput: ReturnType<typeof useCanvasExploration>["setInput"];
  createArtifact: (
    outputId: string,
    inputId: string,
    request?: string,
  ) => string | undefined;
  math: ReturnType<typeof plotMath>;
  togglePlotMath: (id: string) => void;
  branch: () => void;
  focusCreatedObject: (id: string, compareWith?: string) => void;
  undo: (mode?: "workspace" | "artifact" | "recovery") => void;
  attachmentAt: Point;
  attachmentId: string;
  showComparison: boolean | "" | undefined;
}

export function RegionsWorldContent(props: RegionsWorldContentProps) {
  const {
    worldOverlays,
    renderCard,
    session,
    page,
    working,
    acceptedDocument,
    p,
    accepted,
    original,
    livePage,
    trialPage,
    slicePage,
    places,
    width,
    height,
    zoom,
    viewportWidth,
    canvasRenders,
    canvasLens,
    altHeld,
    setAltHeld,
    systemActive,
    dashboard,
    artifactMode,
    quiet,
    explicit,
    focusWorkspace,
    designPanel,
    compare,
    setCompare,
    comparison,
    comparisonContext,
    overlay,
    setOverlay,
    canvas,
    editor,
    skipBlur,
    canvasProbes,
    searchFocus,
    editBuffers,
    workspaceEdits,
    drawingToolbar,
    navigation,
    views,
    drawing,
    drawingEntries,
    independentViews,
    analysisFrames,
    optimizationFrames,
    optimizationResponses,
    modelFrames,
    drawingActions,
    selectedDrawings,
    spatial,
    hierarchy,
    chrome,
    datasetStates,
    relationshipNav,
    canvasEditors,
    hiddenObjects,
    artifacts,
    setArtifacts,
    artifactFocus,
    setArtifactFocus,
    setArtifactHeights,
    linkedArtifact,
    linkedName,
    linkedRequirement,
    selected,
    setSelected,
    selectedId,
    canvasSelection,
    setCanvasSelection,
    areaSelection,
    setAreaSelection,
    setSelectionDetail,
    editing,
    writing,
    editingGroup,
    commit,
    groupTab,
    begin,
    setReferenceEditor,
    palette,
    paletteOpen,
    term,
    setTerm,
    setMessage,
    beforeModelAction,
    setCalculationEdit,
    closeValueTrace,
    prepareModel,
    objectLabel,
    startBranchPeel,
    startSocketGesture,
    systemFailure,
    setSystemFailure,
    investigateFailure,
    systemResponse,
    setSystemResponse,
    systemPath,
    setSystemPath,
    systemReference,
    setSystemReference,
    writeSystemInput,
    systemPositions,
    setSystemPositions,
    systemOutput,
    systemInput,
    setSystemInput,
    systemAnchor,
    setSystemAnchor,
    systemOpen,
    systemInvestigating,
    setSystemInvestigating,
    setModelConnection,
    setModelConnectionTarget,
    enterSystemModel,
    followSystemQuantity,
    openSystem,
    closeSystem,
    internalInvestigation,
    internalAt,
    linked,
    setCanvasLink,
    live,
    liveControls,
    pinnedRedlinePair,
    branchPeel,
    sizingClosure,
    setSizingClosure,
    socketWire,
    activeData,
    setDataSelection,
    relatedData,
    dataRelatedIds,
    dataSymbols,
    dataDrag,
    collapsedData,
    toggleDataset,
    chooseData,
    openDataReview,
    agentPreview,
    inspectorFocusId,
    pinnedResults,
    revealCanvasObject,
    expansionId,
    focusedInput,
    related,
    previewInput,
    variation,
    measurementTrial,
    exploration,
    gestureActive,
    lastEdit,
    linkMenu,
    connectionNodes,
    valueTrace,
    setTraceRequest,
    traceSource,
    scrubFor,
    inspectConnections,
    setModelTrace,
    chooseTerm,
    trialsExpand,
    trialsScrub,
    inspectResultId,
    navigateLink,
    openValueTrace,
    revealWorksheetObject,
    commandContextFor,
    dispatchCommand,
    executeCommand,
    openActionMenu,
    investigate,
    acceptGoal,
    trialFromProbe,
    trialState,
    setTrialDisplay,
    shareLive,
    askAboutObject,
    markupTargetId,
    setMarkupTargetId,
    openAssistant,
    requireIndexedEdit,
    showAnalysis,
    indexedPlacement,
    changeIndexedLinks,
    linkCsv,
    extractCsv,
    openLiveDesign,
    outcomeTrial,
    startVariation,
    finishAsTrial,
    finishValue,
    revertExploration,
    exploreValue,
    acceptExploration,
    clearRecovery,
    setInput,
    createArtifact,
    math,
    togglePlotMath,
    branch,
    focusCreatedObject,
    undo,
    attachmentAt,
    attachmentId,
    showComparison,
  } = props;

  const sharedSystemProps = {
    branch: () => {
      setSystemReference(page.active);
      try {
        session.branch();
        setCompare(true);
      } catch (error) {
        setMessage((error as Error).message);
      }
    },
    compare,
    toggleCompare: () => setCompare(!compare),
    comparisonContext:
      systemReference && systemReference !== page.active
        ? systemReference
        : page.active === "original"
          ? comparisonContext
          : "original",
    tracePaths: overlay === "dependencies",
    toggleTrace: () =>
      setOverlay(overlay === "dependencies" ? "none" : "dependencies"),
  };

  const referenceImageEntries = referenceImages(acceptedDocument);
  const systemBlockEntries = systemBlocks(acceptedDocument);

  return (
    <div className="er-world">
      <div
        className={`er-paper ${systemActive ? "is-system-overview" : ""}`}
        data-canvas-renders={canvasRenders}
        data-canvas-lens={canvasLens}
        data-alt-held={altHeld || undefined}
        style={{ width, height, transform: `scale(${zoom})` }}
        onPointerDownCapture={(e) => {
          if (!e.altKey || !e.isPrimary || e.button !== 0) return;
          const card = (e.target as HTMLElement).closest<HTMLElement>(
            '.er-region[data-kind="live-view"]',
          );
          const head = (e.target as HTMLElement).closest(".lv-head");
          const id = card?.dataset.regionId;
          if (id && head && canvasProbes.current.has(id)) {
            startBranchPeel(e, id);
          }
        }}
        onPointerOverCapture={(e) => {
          if (e.altKey !== altHeld) setAltHeld(e.altKey);
        }}
      >
        {!systemActive && (
          <>
            <CanvasReferenceLayer
              document={acceptedDocument}
              page={page}
              projection={accepted}
              places={places}
              frames={spatial.frames}
              session={session}
              selected={selected}
              markupTargetId={markupTargetId}
              setMarkupTargetId={setMarkupTargetId}
              zoom={zoom}
              setSelected={setSelected}
              setCanvasSelection={setCanvasSelection}
              setMessage={setMessage}
              openAssistant={openAssistant}
            />
            <CanvasBlockLayer
              document={acceptedDocument}
              page={page}
              session={session}
              selected={selected}
              zoom={zoom}
              setSelected={setSelected}
              setCanvasSelection={setCanvasSelection}
              setMessage={setMessage}
              openAssistant={openAssistant}
            />
          </>
        )}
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
          !drawingEntries.length &&
          !referenceImageEntries.length &&
          !systemBlockEntries.length && (
            <div className="er-empty">
              <p>Or start typing, or click anywhere to write.</p>
              <small>Drop a CSV, image or Python file here to use it.</small>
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
              acceptedDatasets={working === page ? datasetStates : undefined}
              failure={systemFailure}
              investigate={investigateFailure}
              preview={working !== page}
              changeAppearance={(id, patch) => session.styleModel(id, patch)}
              page={working}
              response={systemResponse}
              setResponse={setSystemResponse}
              pathFocus={systemPath}
              selectPath={setSystemPath}
              {...sharedSystemProps}
              write={writeSystemInput}
              positions={systemPositions}
              arrange={(next, checkpoint = true, prior = systemPositions) => {
                if (checkpoint)
                  session.arrange({}, true, () => setSystemPositions(prior));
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
                {...sharedSystemProps}
                enterSource={() => {
                  if (systemAnchor) enterSystemModel(systemAnchor);
                }}
                scrub={scrubFor}
                dismissInvestigation={() => setSystemInvestigating(false)}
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
                  (g.calculation || canArrangeCalculation(accepted, g.members))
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
                  if (!g.calculation || !beforeModelAction()) return;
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
                arrange={(layout) => spatial.arrangeGroup(g.id, layout)}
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
        {worldOverlays}
        <SearchLineageOverlay
          page={page}
          activeId={canvasSelection[0] ?? selected}
          linkedId={linked?.source.region}
          lens={canvasLens}
          visible={hierarchy.visible}
        />
        <CanvasSpatialHud
          page={page}
          probes={canvasProbes.current}
          selectedId={canvasSelection[0] ?? selected ?? linked?.source.region}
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
                    setMessage(res.error ?? "Could not apply closure.");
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
              selected === relation.id || relatedData.includes(relation)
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
                  additive && activeData?.dataset === relation.dataset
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
            remove={() => session.removeDatasetRelation(relation.id)}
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
            focusId={inspectorFocusId}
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
          followNarrative={(id) => void revealCanvasObject(id, undefined, true)}
          groups={spatial.scene.groups}
          page={page}
          projection={p}
          original={original}
          live={livePage ? project(livePage) : undefined}
          liveGoal={linked?.controls.objective ?? liveControls?.objective}
          linked={
            linked && {
              name: linked.name,
              reveal: () => void revealCanvasObject(linked.source.region),
              close: () => setCanvasLink(undefined),
            }
          }
          sources={accepted.sources}
          version={acceptedDocument}
          zoom={zoom}
          places={places}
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
              previewInput && variation?.others?.length ? slicePage : undefined,
            heldInputs: previewInput
              ? variation?.others?.map((o) => o.input)
              : undefined,
            trialPage:
              variation && !measurementTrial && trialPage !== page
                ? working
                : undefined,
            inspected:
              linkMenu?.mode === "inspect"
                ? [linkMenu.source, ...connectionNodes.map((node) => node.id)]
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
              const next = session.create(undefined, hierarchy.scope);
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
                  throw Error("The worksheet changed. Try resizing again.");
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
              if (trialsExpand) {
                setSelected(id);
                setAreaSelection(id);
                setCanvasSelection([]);
                setTraceRequest(undefined);
                const side = panelSide(chrome.preferences.layout, "inspector");
                const dock = side && chrome.preferences.layout.groups[side];
                if (!dock || dock.collapsed || dock.active !== "inspector")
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
                    throw Error("Finish editing and reopen this preview.");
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
                throw Error("Finish editing and reopen this preview.");
              const plot = session.state.plots.find((p) => p.id === id);
              if (!plot) throw Error("This plot is no longer available.");
              if (spaceTab && study.space?.selected !== undefined)
                keepDesignPoint(session, id, study.space.selected, name);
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
              const view = page.regions.find((r) => r.id === id)?.liveView;
              if (view)
                shareLive({
                  version: acceptedDocument,
                  page,
                  view,
                });
            },
            askLive: (id) => {
              const rect = canvas.current
                ?.querySelector(`[data-region-id="${CSS.escape(id)}"]`)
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
                  const next = session.addLinkedAnalysis(id, undefined, at);
                  setCanvasSelection([]);
                  setSelected(next);
                  setAreaSelection(next);
                  requestAnimationFrame(() => void revealCanvasObject(next));
                }),
              unlink: (id) =>
                changeIndexedLinks(() => session.unlinkIndexedAnalysis(id)),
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
              liveInput={live ? (scrubFor(plot.input) ?? null) : undefined}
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
              previewOnMove={trialsScrub}
              outcomeTrial={live ? undefined : outcomeTrial(plot.input)}
              previewOnRelease={
                trialsScrub && (focusWorkspace || explicit || !!variation)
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
              finishInput={focusWorkspace ? finishAsTrial : finishValue}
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
                        .flatMap((item) => [item, ...(item.views || [])])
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
                                      views: item.views.map((part) =>
                                        part.id === view
                                          ? {
                                              ...part,
                                              width: geometry.width,
                                              height: geometry.height,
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
                  items.map((item) => (item.id === next.id ? next : item)),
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
                !!exploration && exploration.input === a.input && !gestureActive
              }
              canKeep={lastEdit?.page === page && lastEdit.input === a.input}
              branch={(keep) => {
                if (exploration) {
                  setMessage("Accept or revert the value first.");
                  return;
                }
                try {
                  const context =
                    keep && lastEdit ? lastEdit.before.active : page.active;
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
                tools: s.tools.map((t) => (t.id === next.id ? next : t)),
              }))
            }
            close={() => spatial.closeTool(t.id)}
            focus={() => spatial.focusObject(t.id)}
            detach={() => spatial.detach(t.id)}
            grouped={spatial.scene.groups.some((g) => g.members.includes(t.id))}
          />
        ))}
        {expansionId && focusedInput && (
          <div
            className="er-expansion-position"
            aria-label={
              overlay === "dependencies" ? "Dependency overlay" : undefined
            }
            style={{ left: attachmentAt.x, top: attachmentAt.y }}
          >
            <RelationshipExpansion
              accepted={page}
              current={working}
              p={p}
              focus={expansionId}
              symbol={term}
              edit={(id) => begin(id, sourceSpans(accepted.texts[id] || "")[0])}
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
            edit={(id) => begin(id, sourceSpans(accepted.texts[id] || "")[0])}
            switchContext={(id) => {
              revertExploration();
              session.switchContext(id);
            }}
            close={() => setCompare(false)}
          />
        )}
      </div>
    </div>
  );
}

export interface RegionsCanvasPostWorldProps {
  session: RegionSession;
  page: Page;
  accepted: ReturnType<typeof project>;
  p: ReturnType<typeof project>;
  acceptedDocument: RegionSession["document"];
  canvas: RefObject<HTMLDivElement | null>;
  activeTabId: string;
  hierarchyScope: string | undefined;
  workspaceEdits: WorkspaceEdits;
  beforeModelAction: () => boolean;
  sharingLive:
    | {
        version: RegionSession["document"];
        page: Page;
        view: LiveView;
      }
    | undefined;
  shareLive: Dispatch<
    SetStateAction<
      | {
          version: RegionSession["document"];
          page: Page;
          view: LiveView;
        }
      | undefined
    >
  >;
  investigation:
    | {
        id: string;
        page: Page;
        version: RegionSession["document"];
      }
    | undefined;
  openStudy: Dispatch<
    SetStateAction<
      | {
          id: string;
          page: Page;
          version: RegionSession["document"];
        }
      | undefined
    >
  >;
  askAboutObject: (id: string, at: Point) => void;
  placeLiveView: (view: LiveView, beside?: string) => Point;
  focusCreatedObject: (id: string, compareWith?: string) => void;
  xray: { temporary: boolean; initial?: string } | undefined;
  xrayAvailable: boolean;
  setXray: Dispatch<
    SetStateAction<{ temporary: boolean; initial?: string } | undefined>
  >;
  valueTrace: ReturnType<typeof worksheetTrace> | undefined;
  setTraceRequest: Dispatch<SetStateAction<TraceRequest | undefined>>;
  traceSource: (source?: string, uses?: boolean) => void;
  openValueTrace: (id: string, symbol?: string) => void;
  pinResult: (id: string) => void;
  exploration: ReturnType<typeof useCanvasExploration>["exploration"];
  trialsScrub: boolean;
  setSelectionDetail: Dispatch<SetStateAction<CommandSelection | undefined>>;
  setTrialDisplay: Dispatch<SetStateAction<TrialDisplay | undefined>>;
  startVariation: ReturnType<typeof useCanvasExploration>["startVariation"];
  revertExploration: ReturnType<
    typeof useCanvasExploration
  >["revertExploration"];
  closeValueTrace: () => void;
  scrubFor: (
    id: string,
  ) => ReturnType<ReturnType<typeof useCanvasExploration>["scrubFor"]>;
}

export function RegionsCanvasPostWorld({
  session,
  page,
  accepted,
  p,
  acceptedDocument,
  canvas,
  activeTabId,
  hierarchyScope,
  workspaceEdits,
  beforeModelAction,
  sharingLive,
  shareLive,
  investigation,
  openStudy,
  askAboutObject,
  placeLiveView,
  focusCreatedObject,
  xray,
  xrayAvailable,
  setXray,
  valueTrace,
  setTraceRequest,
  traceSource,
  openValueTrace,
  pinResult,
  exploration,
  trialsScrub,
  setSelectionDetail,
  setTrialDisplay,
  startVariation,
  revertExploration,
  closeValueTrace,
  scrubFor,
}: RegionsCanvasPostWorldProps) {
  return (
    <>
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
              throw Error("The worksheet changed. Reopen the investigation.");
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
                view.height = spaceTab || view.panels.length > 1 ? 780 : 530;
                return staged.createLiveView(
                  view,
                  placeLiveView(view),
                  hierarchyScope,
                );
              }
            });
            if (created) focusCreatedObject(created);
          }}
        />
      )}
      {xray && xrayAvailable && (
        <CanvasXrayView
          key={activeTabId}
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
          mode={(values) => setTraceRequest((t) => t && { ...t, values })}
          focus={traceSource}
          follow={openValueTrace}
          pin={() => pinResult(valueTrace.root)}
          outcome={
            !exploration && trialsScrub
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
    </>
  );
}
