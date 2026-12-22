import {
  lazy,
  Suspense,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import { ChevronDown } from "lucide-react";
import type { Artifact } from "../artifacts";
import type { AssistantCanvasPort } from "../assistantCanvas";
import type { SearchEdit } from "../canvasSearchEdits";
import { scenarioPage } from "../designScenarios";
import { keepProblemDesign } from "../designSpaceEdits";
import type { Page, Point, RegionSession, project } from "../document";
import {
  saveEngineeringProblem,
  type EngineeringProblem,
} from "../engineeringProblems";
import type { CommandSelection } from "../interaction/commands";
import { shortcutLabel } from "../interaction/shortcutBindings";
import type { useCanvasNavigation } from "../interaction/useCanvasNavigation";
import type { useRelationshipNavigation } from "../interaction/useRelationshipNavigation";
import type { LiveRequest } from "../liveDesign";
import type { liveDesignSource } from "../liveDesignSource";
import type { NestedModel } from "../models";
import { AddOutcome } from "../renderers/AddOutcome";
import { AreaEditor, type EditorProps } from "../renderers/AreaEditors";
import type { ActionMenuLocation } from "../renderers/CanvasActionMenu";
import { CanvasAssistant } from "../renderers/CanvasAssistant";
import { CanvasComparison } from "../renderers/CanvasComparison";
import { CanvasDashboard } from "../renderers/CanvasDashboard";
import { CanvasInspector } from "../renderers/CanvasInspector";
import { CanvasNavigationControls } from "../renderers/CanvasNavigationControls";
import { SearchActions } from "../renderers/CanvasSearch";
import { CanvasPanes } from "../renderers/CanvasTabs";
import { CandidateLinks } from "../renderers/CandidateLink";
import { CandidateShelf } from "../renderers/CandidateShelf";
import type { DataSelection } from "../renderers/DatasetViews";
import { ExplorationControls } from "../renderers/ExplorationControls";
import { FocusLauncher, type TrialDisplay } from "../renderers/FocusTrial";
import type { CanvasLink } from "../renderers/LinkedProbe";
import type { LiveAttention, LiveControls } from "../renderers/LiveDesign";
import { ModelBreadcrumb, ModelTrace } from "../renderers/ModelViews";
import { PinnedResults } from "../renderers/PinnedResults";
import { RelationshipTrail } from "../renderers/RelationshipTrail";
import type { SearchMetric } from "../renderers/SeekOnCanvas";
import { LensToolbar, type CanvasLens } from "../renderers/TacticalHud";
import { WorkspaceDock } from "../renderers/WorkspaceDock";
import { removeDiscovery, saveDiscovery } from "../savedDiscovery";
import { zoomBand } from "../semanticZoom";
import { quantityTitle } from "../systemExploration";
import { systemGraph } from "../systemGraph";
import { panelSide } from "../workspaceChrome";
import type { TraceRequest } from "../worksheetTrace";
import type { GestureHint } from "./regionsHelpers";
import type { useCandidateShelf } from "./useCandidateShelf";
import type { useCanvasExploration } from "./useCanvasExploration";
import type { useCanvasOverlaps } from "./useCanvasOverlaps";
import type { useCanvasScene } from "./useCanvasScene";
import type { useCanvasTabs } from "./useCanvasTabs";
import type { useDatasetStates } from "./useDatasetStates";
import type { useModels } from "./useModels";
import type { useShortcutPreferences } from "./useShortcutPreferences";
import type { useWorkspaceChrome } from "./useWorkspaceChrome";
import type { WorkspaceEdits } from "./workspaceFiles";

const LiveDesign = lazy(() =>
  import("../renderers/LiveDesign").then((m) => ({ default: m.LiveDesign })),
);

export interface RegionsTrialPanelProps {
  page: Page;
  trialPage: Page;
  slicePage: Page;
  accepted: ReturnType<typeof project>;
  trialProjection: ReturnType<typeof project>;
  exploration: NonNullable<
    ReturnType<typeof useCanvasExploration>["exploration"]
  >;
  variation: NonNullable<ReturnType<typeof useCanvasExploration>["variation"]>;
  measurementTrial: boolean;
  designPanel: boolean;
  trialState: (TrialDisplay & { input: string; output?: string }) | undefined;
  setTrialDisplay: Dispatch<SetStateAction<TrialDisplay | undefined>>;
  shelf: ReturnType<typeof useCandidateShelf>;
  comparingBaseline: boolean;
  setComparingBaseline: Dispatch<SetStateAction<boolean>>;
  explorationAnchor: ReturnType<typeof useCanvasExploration>["anchor"];
  referenceAction: ReturnType<typeof useCanvasExploration>["referenceAction"];
  startVariation: ReturnType<typeof useCanvasExploration>["startVariation"];
  removeAxis: ReturnType<typeof useCanvasExploration>["removeAxis"];
  exploreValue: ReturnType<typeof useCanvasExploration>["exploreValue"];
  changeRange: ReturnType<typeof useCanvasExploration>["changeRange"];
  acceptExploration: ReturnType<
    typeof useCanvasExploration
  >["acceptExploration"];
  keepExploration: ReturnType<typeof useCanvasExploration>["keepExploration"];
  revertExploration: ReturnType<
    typeof useCanvasExploration
  >["revertExploration"];
  actionPointer: RefObject<Point | undefined>;
  openAssistant: (at: Point, focus?: string[], question?: string) => boolean;
}

export function RegionsTrialPanel({
  page,
  trialPage,
  slicePage,
  accepted,
  trialProjection,
  exploration,
  variation,
  measurementTrial,
  designPanel,
  trialState,
  setTrialDisplay,
  shelf,
  comparingBaseline,
  setComparingBaseline,
  explorationAnchor,
  referenceAction,
  startVariation,
  removeAxis,
  exploreValue,
  changeRange,
  acceptExploration,
  keepExploration,
  revertExploration,
  actionPointer,
  openAssistant,
}: RegionsTrialPanelProps) {
  return (
    <ExplorationControls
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
}

export interface RegionsCanvasTopOverlaysProps {
  page: Page;
  p: ReturnType<typeof project>;
  canvas: RefObject<HTMLDivElement | null>;
  hierarchy: ReturnType<typeof useModels>;
  navigateAfterEditing: (navigate: () => void) => void;
  systemOpen: boolean;
  systemInput: string | undefined;
  openSystem: () => void;
  modelTrace: string | undefined;
  setModelTrace: Dispatch<SetStateAction<string | undefined>>;
  datasetStates: ReturnType<typeof useDatasetStates>;
  activeData: DataSelection | undefined;
  activeRelation: NonNullable<Page["dataRelations"]>[number] | undefined;
  relationshipNav: ReturnType<typeof useRelationshipNavigation>;
  setDataSelection: Dispatch<SetStateAction<DataSelection | undefined>>;
  setAreaSelection: Dispatch<SetStateAction<string | undefined>>;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
}

export function RegionsCanvasTopOverlays({
  page,
  p,
  canvas,
  hierarchy,
  navigateAfterEditing,
  systemOpen,
  systemInput,
  openSystem,
  modelTrace,
  setModelTrace,
  datasetStates,
  activeData,
  activeRelation,
  relationshipNav,
  setDataSelection,
  setAreaSelection,
  setSelected,
}: RegionsCanvasTopOverlaysProps) {
  return (
    <>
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
          toggleTrace={() => relationshipNav.setTrace(!relationshipNav.trace)}
          focus={() => relationshipNav.focusRelationship(activeRelation)}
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
    </>
  );
}

export interface RegionsWorkspaceDockProps {
  children: ReactNode;
  topToolbar: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLDivElement | null>;
  reviewHost: RefObject<HTMLDivElement | null>;
  actionPointer: RefObject<Point | undefined>;
  lastCanvasPress: RefObject<{ id?: string; point: Point } | undefined>;
  canvasProbes: RefObject<Map<string, CanvasLink>>;
  searches: RefObject<Map<string, Map<string, LiveAttention>>>;
  activePanel: RefObject<Map<string, string>>;
  liveAttention: RefObject<LiveAttention | undefined>;
  assistantButton: RefObject<HTMLButtonElement | null>;
  externalAgentSetupTrigger: RefObject<HTMLButtonElement | null>;
  session: RegionSession;
  page: Page;
  working: Page;
  trialPage: Page;
  accepted: ReturnType<typeof project>;
  p: ReturnType<typeof project>;
  acceptedDocument: RegionSession["document"];
  artifacts: Artifact[];
  zoom: number;
  artifactMode: boolean;
  areaCanvasVisible: boolean;
  chrome: ReturnType<typeof useWorkspaceChrome>;
  detachedPanels: "assistant"[];
  shelf: ReturnType<typeof useCandidateShelf>;
  designPanel: boolean;
  focusWorkspace: boolean;
  dashboard: string[] | undefined;
  activeTabId: string;
  comparedTab: ReturnType<typeof useCanvasTabs>["comparison"];
  tabViews: ReturnType<typeof useCanvasTabs>;
  spatial: ReturnType<typeof useCanvasScene>;
  hierarchy: ReturnType<typeof useModels>;
  navigation: ReturnType<typeof useCanvasNavigation>;
  overlaps: ReturnType<typeof useCanvasOverlaps>;
  shortcutPreferences: ReturnType<typeof useShortcutPreferences>;
  workspaceEdits: WorkspaceEdits;
  agentCanvas: AssistantCanvasPort;
  canvasEditors: Omit<EditorProps, "area">;
  historyButtons: ReactNode;
  trialPanel: ReactNode;
  trialState: (TrialDisplay & { input: string; output?: string }) | undefined;
  setTrialDisplay: Dispatch<SetStateAction<TrialDisplay | undefined>>;
  renderModelCard: (model: NestedModel, inDashboard: boolean) => ReactNode;
  gestureHint: GestureHint | undefined;
  systemActive: boolean;
  presenting: boolean;
  canvasLens: CanvasLens;
  setCanvasLens: Dispatch<SetStateAction<CanvasLens>>;
  showMinimap: boolean;
  setShowMinimap: Dispatch<SetStateAction<boolean>>;
  hasSearchViews: boolean;
  quickDesignAvailable: boolean;
  hasBlueprintOrMission: boolean;
  setAddPalette: Dispatch<
    SetStateAction<{ open: boolean; at: { x: number; y: number } }>
  >;
  dropQuickDesignSpace: (explicitAt?: Point) => void;
  setCausalTarget: Dispatch<SetStateAction<string | undefined>>;
  setJointSolverOpen: Dispatch<SetStateAction<boolean>>;
  downloadDesignBrief: () => void;
  live:
    | {
        page: Page;
        version: RegionSession["document"];
        initial: string;
        draft?: ReturnType<typeof liveDesignSource>;
        resume?: LiveRequest;
        branchId?: string;
      }
    | undefined;
  setLive: Dispatch<
    SetStateAction<
      | {
          page: Page;
          version: RegionSession["document"];
          initial: string;
          draft?: ReturnType<typeof liveDesignSource>;
          resume?: LiveRequest;
          branchId?: string;
        }
      | undefined
    >
  >;
  liveSelection: string | undefined;
  toggleLive: () => void;
  placeSearch: (
    source: string | EngineeringProblem,
    trial?: Extract<SearchEdit, { kind: "place" }>["trial"],
  ) => void;
  connectLive: Dispatch<SetStateAction<LiveControls | undefined>>;
  compareArchitecture: Dispatch<
    SetStateAction<{ problem: EngineeringProblem; stress: boolean } | undefined>
  >;
  openAssistant: (at: Point, focus?: string[], question?: string) => boolean;
  guardLiveDesign: () => void;
  setMessage: (text: string) => void;
  showLiveInputs: Dispatch<SetStateAction<Record<string, number> | undefined>>;
  openLiveDesign: (id?: string, source?: string, branchId?: string) => void;
  trialFromProbe: ReturnType<typeof useCanvasExploration>["trialFromProbe"];
  setSelectionDetail: Dispatch<SetStateAction<CommandSelection | undefined>>;
  exploreDesigns: () => void;
  leaderRegion: string | undefined;
  commitSearch: (edit: SearchEdit) => void;
  seek: SearchMetric | undefined;
  setSeek: Dispatch<SetStateAction<SearchMetric | undefined>>;
  selected: string | undefined;
  selectedId: string | undefined;
  viewSelection: string | undefined;
  areaSelection: string | undefined;
  canvasSelection: string[];
  linked: CanvasLink | undefined;
  canLink: boolean;
  setCanvasLink: Dispatch<SetStateAction<CanvasLink | undefined>>;
  liveTrial: { source: string; inputs: Record<string, number> } | undefined;
  setLiveTrial: Dispatch<
    SetStateAction<
      { source: string; inputs: Record<string, number> } | undefined
    >
  >;
  commitWorksheetInputs: (
    inputs: Record<string, number>,
    sourceLabel?: string,
  ) => void;
  inspectorFocusId: string | undefined;
  actionMenu: ActionMenuLocation | undefined;
  actionTarget: (element: Element) => string | undefined;
  openActionMenu: (
    x: number,
    y: number,
    target?: string,
    kind?: "context" | "pie",
    chooseOverlap?: boolean,
    anchor?: DOMRect,
  ) => void;
  variation: ReturnType<typeof useCanvasExploration>["variation"];
  startVariation: ReturnType<typeof useCanvasExploration>["startVariation"];
  setXray: Dispatch<
    SetStateAction<{ temporary: boolean; initial?: string } | undefined>
  >;
  xray: { temporary: boolean; initial?: string } | undefined;
  xrayAvailable: boolean;
  xrayKey: boolean;
  setTraceRequest: Dispatch<SetStateAction<TraceRequest | undefined>>;
  setDrawingToolbar: Dispatch<SetStateAction<HTMLDivElement | null>>;
  openShortcuts: () => void;
  fitAll: () => void;
  fitSelectionIds: string[];
  fitSelection: (ids: readonly string[], compare?: boolean) => boolean | void;
  choosePlot: (source: string) => void;
  setLensId: Dispatch<SetStateAction<string | undefined>>;
  exploreFromInspector: (input: string, output: string) => void;
  begin: (id: string, span?: { start: number; end: number }) => void;
  openValueTrace: (id: string, symbol?: string) => void;
  pinResult: (id: string) => void;
  navigateAfterEditing: (navigate: () => void) => void;
  toggleModelFold: (id: string) => void;
  togglePlotMath: (id: string) => void;
  pinnedResults: string[];
  setPinnedResults: Dispatch<SetStateAction<string[]>>;
  previewInput: string | undefined;
  assistantOpen: boolean;
  setAssistantOpen: (open: boolean) => boolean;
  keepAssistantMounted: boolean;
  setKeepAssistantMounted: Dispatch<SetStateAction<boolean>>;
  assistantPresentation: {
    floating: boolean;
    minimized: boolean;
    readingExpanded: boolean;
  };
  setAssistantPresentation: Dispatch<
    SetStateAction<{
      floating: boolean;
      minimized: boolean;
      readingExpanded: boolean;
    }>
  >;
  externalReview: string | undefined;
  setAgentPreview: Dispatch<SetStateAction<Page | null | undefined>>;
  showDesign: (id: string) => void;
  revealCanvasObject: (
    id: string,
    input?: string,
    center?: boolean,
  ) => Promise<boolean>;
  assistantAnchor: Point & { focus?: string[]; question?: string };
  externalAgentSetupOpen: boolean;
  setExternalAgentSetupOpen: Dispatch<SetStateAction<boolean>>;
}

export function RegionsWorkspaceDock({
  children,
  topToolbar,
  canvas,
  reviewHost,
  actionPointer,
  lastCanvasPress,
  canvasProbes,
  searches,
  activePanel,
  liveAttention,
  assistantButton,
  externalAgentSetupTrigger,
  session,
  page,
  working,
  trialPage,
  accepted,
  p,
  acceptedDocument,
  artifacts,
  zoom,
  artifactMode,
  areaCanvasVisible,
  chrome,
  detachedPanels,
  shelf,
  designPanel,
  focusWorkspace,
  dashboard,
  activeTabId,
  comparedTab,
  tabViews,
  spatial,
  hierarchy,
  navigation,
  overlaps,
  shortcutPreferences,
  workspaceEdits,
  agentCanvas,
  canvasEditors,
  historyButtons,
  trialPanel,
  trialState,
  setTrialDisplay,
  renderModelCard,
  gestureHint,
  systemActive,
  presenting,
  canvasLens,
  setCanvasLens,
  showMinimap,
  setShowMinimap,
  hasSearchViews,
  quickDesignAvailable,
  hasBlueprintOrMission,
  setAddPalette,
  dropQuickDesignSpace,
  setCausalTarget,
  setJointSolverOpen,
  downloadDesignBrief,
  live,
  setLive,
  liveSelection,
  toggleLive,
  placeSearch,
  connectLive,
  compareArchitecture,
  openAssistant,
  guardLiveDesign,
  setMessage,
  showLiveInputs,
  openLiveDesign,
  trialFromProbe,
  setSelectionDetail,
  exploreDesigns,
  leaderRegion,
  commitSearch,
  seek,
  setSeek,
  selected,
  selectedId,
  viewSelection,
  areaSelection,
  canvasSelection,
  linked,
  canLink,
  setCanvasLink,
  liveTrial,
  setLiveTrial,
  commitWorksheetInputs,
  inspectorFocusId,
  actionMenu,
  actionTarget,
  openActionMenu,
  variation,
  startVariation,
  setXray,
  xray,
  xrayAvailable,
  xrayKey,
  setTraceRequest,
  setDrawingToolbar,
  openShortcuts,
  fitAll,
  fitSelectionIds,
  fitSelection,
  choosePlot,
  setLensId,
  exploreFromInspector,
  begin,
  openValueTrace,
  pinResult,
  navigateAfterEditing,
  toggleModelFold,
  togglePlotMath,
  pinnedResults,
  setPinnedResults,
  previewInput,
  assistantOpen,
  setAssistantOpen,
  keepAssistantMounted,
  setKeepAssistantMounted,
  assistantPresentation,
  setAssistantPresentation,
  externalReview,
  setAgentPreview,
  showDesign,
  revealCanvasObject,
  assistantAnchor,
  externalAgentSetupOpen,
  setExternalAgentSetupOpen,
}: RegionsWorkspaceDockProps) {
  return (
    <WorkspaceDock
      topToolbar={topToolbar}
      canvasShell={(shellChildren) => (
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
                      hasBlueprintOrMission && hasSearchViews ? "next" : "idle"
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
                                session.document.views.get(objective)?.reference
                                  .item ?? objective,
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
                                removeDiscovery(staged, problem, edit.remove);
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
                  key={activeTabId}
                  page={working}
                  ids={dashboard}
                  change={tabViews.setCards}
                  renderModel={(m) => renderModelCard(m, true)}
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
              {shellChildren}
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
      {children}
    </WorkspaceDock>
  );
}
