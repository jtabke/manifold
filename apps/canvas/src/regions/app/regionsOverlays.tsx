import {
  lazy,
  Suspense,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import { ArrowUpRight, X } from "lucide-react";
import { display, type Quantity } from "../../notebook/math";
import { buildDefaultCrossoverSpec } from "../architectureTrade";
import type { ModelSource } from "../authoredModels";
import { setCalculationGroup } from "../calculationGroup";
import type { CanvasGroup } from "../canvasScene";
import { buildDefaultSynthesizerSpec } from "../catalogSynthesizer";
import { readCsv } from "../dataSources";
import type { DeletionBlocker } from "../deletionReferences";
import {
  keepDesignPoint,
  keepProblemDesign,
  keepProblemPoint,
  setDesignSpace,
} from "../designSpaceEdits";
import {
  positions,
  type Page,
  type Point,
  type RegionSession,
  type project,
} from "../document";
import {
  removeEngineeringProblem,
  saveEngineeringProblem,
  type EngineeringProblem,
} from "../engineeringProblems";
import type { Exploration } from "../exploration";
import {
  canvasScroll as viewportScroll,
  revealCanvasElement,
} from "../interaction/canvasViewport";
import {
  resolveCommands,
  type CanvasCommand,
  type CommandContext,
  type CommandRequest,
  type CommandSelection,
  type CommandTarget,
} from "../interaction/commands";
import type { LiveRequest } from "../liveDesign";
import type { liveDesignSource } from "../liveDesignSource";
import { buildDefaultMissionSpec } from "../missionProfile";
import type { NestedModel } from "../models";
import { buildDefaultBlueprintSpec } from "../parametricBlueprint";
import { CalculationEditor } from "../renderers/CalculationEditor";
import {
  CanvasActionMenu,
  type ActionMenuLocation,
  type CanvasAction,
} from "../renderers/CanvasActionMenu";
import CanvasCleanupDialog from "../renderers/CanvasCleanupDialog";
import { ResultInspector } from "../renderers/CanvasInspector";
import {
  CanvasWireOverlay,
  type usePortWireDrag,
} from "../renderers/CanvasWireOverlay";
import { CommandPalette } from "../renderers/CommandPalette";
import { compactContextActions } from "../renderers/commandPresentation";
import { ExternalReferenceEditor } from "../renderers/ExternalReferenceView";
import { InlineExploration, InlineRecovery } from "../renderers/Interactions";
import { ModelConnection, ModelReview } from "../renderers/ModelViews";
import { OrganizeWorkspaceDialog } from "../renderers/OrganizeWorkspaceDialog";
import { concepts } from "../renderers/paletteConcepts";
import { PlotModelReview, type PlotReview } from "../renderers/PlotModelReview";
import { PngBackgroundDialog } from "../renderers/PngBackgroundDialog";
import { RelationshipLens } from "../renderers/RelationshipLens";
import type { PngBackground } from "../renderers/selectionPng";
import { responseQuantity } from "../responsePlot";
import { PYTHON_MODEL_WIDTH, addPythonModel } from "../pythonModel";
import type { ExternalComputeNodeSpec } from "../externalCompute";
import type { SubsystemTemplate } from "../scopedInstances";
import { populateStarterWorkbench } from "../starterWorkbenches";
import { systemGraph } from "../systemGraph";
import type { WorkspacePlan } from "../workspaceLayout";
import type { InitialWorkspace } from "./canvasBootstrap";
import type { InspectorTab } from "./regionsActions";
import { canvasSelectorFor } from "./useCanvasOverlaps";
import type { useCanvasScene } from "./useCanvasScene";
import type { useCanvasTabs } from "./useCanvasTabs";
import type { useDatasetStates } from "./useDatasetStates";
import type { useLinkedWorkspaceFile } from "./useLinkedWorkspaceFile";
import type { useModels } from "./useModels";
import type { useShortcutPreferences } from "./useShortcutPreferences";
import type { canvasWorkspace, createEditBuffers } from "./workspaceFiles";

const label = (name: string) => (name === "T_inf" ? "T∞" : name);

const ModelDefinitionEditor = lazy(() =>
  import("../renderers/ModelDefinitionEditor").then((m) => ({
    default: m.ModelDefinitionEditor,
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

export type RegionsLiveState = {
  page: Page;
  version: RegionSession["document"];
  initial: string;
  draft?: ReturnType<typeof liveDesignSource>;
  resume?: LiveRequest;
  branchId?: string;
};

export type RegionsExplorerState = {
  page: Page;
  version: RegionSession["document"];
  source?: string;
  selection: string[];
};

export type RegionsFeedbackState = {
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

export interface RegionsTopModalsProps {
  session: RegionSession;
  page: Page;
  acceptedDocument: RegionSession["document"];
  canvas: RefObject<HTMLDivElement | null>;
  revealAreaCanvas: RefObject<(() => void) | undefined>;
  zoom: number;
  editBuffers: ReturnType<typeof createEditBuffers>;
  hierarchy: ReturnType<typeof useModels>;
  actionMenu: ActionMenuLocation | undefined;
  setActionMenu: Dispatch<SetStateAction<ActionMenuLocation | undefined>>;
  choosingOverlap: boolean;
  menuSubject: string;
  overlapChoices: CanvasAction[];
  primaryMenuItems: CanvasAction[];
  overlapActions: CanvasAction[];
  menuContext: CommandContext | undefined;
  listActions: CanvasAction[];
  paletteOpen: (mode: "slash" | "search") => void;
  authoringModel: { source: ModelSource; at: Point } | undefined;
  setAuthoringModel: Dispatch<
    SetStateAction<{ source: ModelSource; at: Point } | undefined>
  >;
  revealCommandObject: (id: string) => void;
  referenceEditor: string | undefined;
  setReferenceEditor: Dispatch<SetStateAction<string | undefined>>;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  liveArchitecture:
    | { problem: EngineeringProblem; stress: boolean }
    | undefined;
  compareArchitecture: Dispatch<
    SetStateAction<{ problem: EngineeringProblem; stress: boolean } | undefined>
  >;
  live: RegionsLiveState | undefined;
  setLive: Dispatch<SetStateAction<RegionsLiveState | undefined>>;
  guardLiveDesign: () => void;
  explorer: RegionsExplorerState | undefined;
  openExplorer: Dispatch<SetStateAction<RegionsExplorerState | undefined>>;
  openLiveDesign: (id?: string, source?: string, branchId?: string) => void;
  beforeModelAction: () => boolean;
}

export function RegionsTopModals({
  session,
  page,
  acceptedDocument,
  canvas,
  revealAreaCanvas,
  zoom,
  editBuffers,
  hierarchy,
  actionMenu,
  setActionMenu,
  choosingOverlap,
  menuSubject,
  overlapChoices,
  primaryMenuItems,
  overlapActions,
  menuContext,
  listActions,
  paletteOpen,
  authoringModel,
  setAuthoringModel,
  revealCommandObject,
  referenceEditor,
  setReferenceEditor,
  setSelected,
  setCanvasSelection,
  liveArchitecture,
  compareArchitecture,
  live,
  setLive,
  guardLiveDesign,
  explorer,
  openExplorer,
  openLiveDesign,
  beforeModelAction,
}: RegionsTopModalsProps) {
  return (
    <>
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
                requestAnimationFrame(() => revealCommandObject(id + ":view"));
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
    </>
  );
}

export interface RegionsOverlaysProps {
  session: RegionSession;
  page: Page;
  working: Page;
  p: ReturnType<typeof project>;
  accepted: ReturnType<typeof project>;
  title: string;
  spatial: ReturnType<typeof useCanvasScene>;
  hierarchy: ReturnType<typeof useModels>;
  tabViews: ReturnType<typeof useCanvasTabs>;
  workspace: ReturnType<typeof canvasWorkspace>;
  saved: InitialWorkspace;
  fileLink: ReturnType<typeof useLinkedWorkspaceFile>;
  shortcutPreferences: ReturnType<typeof useShortcutPreferences>;
  canvas: RefObject<HTMLDivElement | null>;
  csvFile: RefObject<HTMLInputElement | null>;
  editor: RefObject<HTMLTextAreaElement | null>;
  fitAllRef: RefObject<() => void>;
  revealAreaCanvas: RefObject<(() => void) | undefined>;
  lensView: RefObject<{ id: string; direction: string } | null>;
  designPanel: boolean;
  trialPanel: ReactNode;
  variation: unknown;
  explicit: boolean;
  exploration: Exploration | undefined;
  pointControls: unknown;
  explorationAnchor: Element | undefined;
  gestureActive: boolean;
  acceptExploration: () => void;
  revertExploration: () => void;
  lastEdit:
    | {
        page: Page;
        input: string;
        previous: Quantity;
        anchor?: Element;
      }
    | undefined;
  undo: (source?: "workspace" | "artifact" | "recovery") => void;
  term: string | undefined;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  selectedId: string | undefined;
  selected: string | undefined;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  viewSelection: string | undefined;
  canvasSelection: string[];
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  setSelectionDetail: Dispatch<SetStateAction<CommandSelection | undefined>>;
  setAreaSelection: Dispatch<SetStateAction<string | undefined>>;
  trialsExpand: boolean;
  refs: readonly string[];
  begin: (id: string, span?: { start: number; end: number }) => void;
  commandContextFor: (
    id?: string,
    detail?: CommandSelection,
    selection?: string[],
  ) => CommandContext;
  dispatchCommand: (command: CommandRequest) => void;
  executeCommand: (command: CanvasCommand) => void;
  branch: () => void;
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  palette: "slash" | "search" | undefined;
  setPalette: Dispatch<SetStateAction<"slash" | "search" | undefined>>;
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  closePalette: () => void;
  globalCommands: CanvasCommand[];
  selectedCommands: CanvasCommand[];
  editing: string | undefined;
  fresh: (at?: Point, initialText?: string) => void;
  setConcept: Dispatch<SetStateAction<string | undefined>>;
  concept: string | undefined;
  requestedConnection: CanvasCommand | undefined;
  requestedPlot: CanvasCommand | undefined;
  selectedContext: CommandContext | undefined;
  paletteCommands: CanvasCommand[];
  recentCommands: string[];
  dashboard: string[] | undefined;
  navigateAfterEditing: (action: () => void) => void;
  reviewMode: boolean;
  setReviewMode: Dispatch<SetStateAction<boolean>>;
  switchScenario: (id: string) => void;
  plotReview: PlotReview | undefined;
  setPlotReview: Dispatch<SetStateAction<PlotReview | undefined>>;
  modelPlacement: (members: string[], preferred?: Point) => Point;
  revealCommandObject: (id: string) => void;
  modelReview:
    | { members: string[]; existing?: NestedModel; folded?: boolean }
    | undefined;
  setModelReview: Dispatch<
    SetStateAction<
      | { members: string[]; existing?: NestedModel; folded?: boolean }
      | undefined
    >
  >;
  datasetStates: ReturnType<typeof useDatasetStates>;
  hierarchyRepresentations: { id: string; input: string; output: string }[];
  modelConnection: string | undefined;
  setModelConnection: Dispatch<SetStateAction<string | undefined>>;
  modelConnectionTarget: string | undefined;
  setModelConnectionTarget: Dispatch<SetStateAction<string | undefined>>;
  wireDrag: ReturnType<typeof usePortWireDrag>["wireDrag"];
  causalTarget: string | undefined;
  setCausalTarget: Dispatch<SetStateAction<string | undefined>>;
  jointSolverOpen: boolean;
  setJointSolverOpen: Dispatch<SetStateAction<boolean>>;
  inspectorOpen: boolean;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
  inspectorTab: InspectorTab;
  setInspectorTab: Dispatch<SetStateAction<InspectorTab>>;
  openInspectorTab: (tab: InspectorTab) => void;
  onApplyDsl: (source: string) => {
    updated: string[];
    added: string[];
    unchanged: number;
  };
  onInsertEquation: (text: string) => void;
  onSyncTemplate: (
    template: SubsystemTemplate,
    options?: { preserveInputOverrides?: boolean },
  ) => { synced: string[]; updatedRegions: number };
  onCreateExternalNode: (spec: ExternalComputeNodeSpec, title?: string) => void;
  setInspectorFocusId: Dispatch<SetStateAction<string | undefined>>;
  liveTrial: { source: string; inputs: Record<string, number> } | undefined;
  setLiveTrial: Dispatch<
    SetStateAction<
      { source: string; inputs: Record<string, number> } | undefined
    >
  >;
  commitWorksheetInputs: (
    inputs: Record<string, number>,
    label?: string,
  ) => void;
  commitLiveTrial: () => void;
  canvasPoint: (clientX: number, clientY: number) => Point;
  linked: unknown;
  live: unknown;
  presenting: boolean;
  setPresenting: Dispatch<SetStateAction<boolean>>;
  systemActive: boolean;
  agentPreview: Page | null | undefined;
  explorer: RegionsExplorerState | undefined;
  assistantOpen: boolean;
  addPalette: { open: boolean; at: Point; query?: string };
  setAddPalette: Dispatch<
    SetStateAction<{ open: boolean; at: Point; query?: string }>
  >;
  dropQuickDesignSpace: (explicitAt?: Point) => void;
  downloadDesignBrief: () => void;
  message: string;
  setMessage: (text: string) => void;
  visibleFileNotice: string | false;
  feedback: RegionsFeedbackState;
  setFeedback: Dispatch<SetStateAction<RegionsFeedbackState>>;
  deletion: RegionsFeedbackState["deletion"];
  showDeletionBlocker: (blocker: DeletionBlocker) => Promise<void>;
  sameDeletionSelection: boolean | undefined;
  addDeletionBlocker: (id: string) => void;
  resumeFileUpdates: () => Promise<void>;
  setFileNoticeDismissed: Dispatch<SetStateAction<boolean>>;
  storageError: string;
  saveWorkspaceFile: (mode?: "rescue") => Promise<void>;
  saveLocal: () => Promise<boolean>;
  pngTarget: CommandTarget | undefined;
  setPngTarget: Dispatch<SetStateAction<CommandTarget | undefined>>;
  exportPng: (target: CommandTarget, background: PngBackground) => void;
  inspectorId: string | undefined;
  inspectResultId: Dispatch<SetStateAction<string | undefined>>;
  openValueTrace: (id: string, symbol?: string) => void;
  pinResult: (id: string) => void;
  choosePlot: (id: string) => void;
  lensId: string | undefined;
  setLensId: Dispatch<SetStateAction<string | undefined>>;
  exploreFromInspector: (input: string, output: string) => void;
  calculationEdit:
    | {
        group: CanvasGroup;
        page: Page;
        document: RegionSession["document"];
      }
    | undefined;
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
  layoutReview:
    | { plan: WorkspacePlan; document: RegionSession["document"] }
    | undefined;
  setLayoutReview: Dispatch<
    SetStateAction<
      { plan: WorkspacePlan; document: RegionSession["document"] } | undefined
    >
  >;
  cleanupOpen: boolean;
  setCleanupOpen: Dispatch<SetStateAction<boolean>>;
  history: boolean;
  setHistory: Dispatch<SetStateAction<boolean>>;
  shortcutsOpen: boolean;
  setShortcutsOpen: Dispatch<SetStateAction<boolean>>;
}

export function RegionsOverlays({
  session,
  page,
  working,
  p,
  accepted,
  title,
  spatial,
  hierarchy,
  tabViews,
  workspace,
  saved,
  fileLink,
  shortcutPreferences,
  canvas,
  csvFile,
  editor,
  fitAllRef,
  revealAreaCanvas,
  lensView,
  designPanel,
  trialPanel,
  variation,
  explicit,
  exploration,
  pointControls,
  explorationAnchor,
  gestureActive,
  acceptExploration,
  revertExploration,
  lastEdit,
  undo,
  term,
  setTerm,
  selectedId,
  selected,
  setSelected,
  viewSelection,
  canvasSelection,
  setCanvasSelection,
  setSelectionDetail,
  setAreaSelection,
  trialsExpand,
  refs,
  begin,
  commandContextFor,
  dispatchCommand,
  executeCommand,
  branch,
  setOverlay,
  palette,
  setPalette,
  query,
  setQuery,
  closePalette,
  globalCommands,
  selectedCommands,
  editing,
  fresh,
  setConcept,
  concept,
  requestedConnection,
  requestedPlot,
  selectedContext,
  paletteCommands,
  recentCommands,
  dashboard,
  navigateAfterEditing,
  reviewMode,
  setReviewMode,
  switchScenario,
  plotReview,
  setPlotReview,
  modelPlacement,
  revealCommandObject,
  modelReview,
  setModelReview,
  datasetStates,
  hierarchyRepresentations,
  modelConnection,
  setModelConnection,
  modelConnectionTarget,
  setModelConnectionTarget,
  wireDrag,
  causalTarget,
  setCausalTarget,
  jointSolverOpen,
  setJointSolverOpen,
  inspectorOpen,
  setInspectorOpen,
  inspectorTab,
  setInspectorTab,
  openInspectorTab,
  onApplyDsl,
  onInsertEquation,
  onSyncTemplate,
  onCreateExternalNode,
  setInspectorFocusId,
  liveTrial,
  setLiveTrial,
  commitWorksheetInputs,
  commitLiveTrial,
  canvasPoint,
  linked,
  live,
  presenting,
  setPresenting,
  systemActive,
  agentPreview,
  explorer,
  assistantOpen,
  addPalette,
  setAddPalette,
  dropQuickDesignSpace,
  downloadDesignBrief,
  message,
  setMessage,
  visibleFileNotice,
  feedback,
  setFeedback,
  deletion,
  showDeletionBlocker,
  sameDeletionSelection,
  addDeletionBlocker,
  resumeFileUpdates,
  setFileNoticeDismissed,
  storageError,
  saveWorkspaceFile,
  saveLocal,
  pngTarget,
  setPngTarget,
  exportPng,
  inspectorId,
  inspectResultId,
  openValueTrace,
  pinResult,
  choosePlot,
  lensId,
  setLensId,
  exploreFromInspector,
  calculationEdit,
  setCalculationEdit,
  closeValueTrace,
  layoutReview,
  setLayoutReview,
  cleanupOpen,
  setCleanupOpen,
  history,
  setHistory,
  shortcutsOpen,
  setShortcutsOpen,
}: RegionsOverlaysProps) {
  return (
    <>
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
        !(
          pointControls &&
          (pointControls as { input?: string }).input === exploration.input
        ) && (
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
        !(
          pointControls &&
          (pointControls as { input?: string }).input === lastEdit.input
        ) && (
          <InlineRecovery
            anchor={lastEdit.anchor}
            input={lastEdit.input}
            previous={lastEdit.previous}
            undo={() => undo("recovery")}
          />
        )}
      {term && selectedId && !trialsExpand && (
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
              else setMessage("Select a resolved equation to plot a response.");
              return;
            }
            if (["Equation", "Quantity", "Constraint", "Note"].includes(name)) {
              if (editing) requestAnimationFrame(() => editor.current?.focus());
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
            onOpenDsl: () => openInspectorTab("dsl"),
            onOpenStudy: () => openInspectorTab("study"),
            onOpenCompute: () => openInspectorTab("compute"),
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
            const at = modelPlacement(plan.members, positions(page)[plan.plot]);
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
            What must remain consistent when this object appears as notation, a
            curve, or a physical representation?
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
              causalTarget
                ? "selection"
                : jointSolverOpen && !inspectorOpen
                  ? "system"
                  : inspectorTab
            }
            onClose={() => {
              setCausalTarget(undefined);
              setJointSolverOpen(false);
              setInspectorOpen(false);
              setInspectorTab("selection");
              setInspectorFocusId(undefined);
            }}
            onApplyDsl={onApplyDsl}
            onInsertEquation={onInsertEquation}
            onSyncTemplate={onSyncTemplate}
            onCreateExternalNode={onCreateExternalNode}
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
            onSetQuantitySpec={(regionId, spec) =>
              session.setQuantitySpec(regionId, spec)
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
        !explorer &&
        !assistantOpen &&
        !inspectorOpen && (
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
            initialQuery={addPalette.query}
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
            onAddPythonModel={(entry) => {
              if (!entry.declaration) {
                setMessage(entry.error ?? "This model cannot be added.");
                return;
              }
              try {
                const pointer = canvasPoint(addPalette.at.x, addPalette.at.y);
                const added = addPythonModel(session, {
                  model: entry.id,
                  declaration: entry.declaration,
                  at: {
                    x: pointer.x - PYTHON_MODEL_WIDTH / 2,
                    y: pointer.y + 70,
                  },
                  scope: hierarchy.scope,
                });
                setSelected(added.view);
                setMessage(
                  `Added ${entry.declaration.name}. Press Run on the block to compute its results.`,
                );
              } catch (err) {
                setMessage((err as Error).message);
              }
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
                      const pt = canvasPoint(addPalette.at.x, addPalette.at.y);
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
            message && feedback.at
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
              <button onClick={() => void saveLocal()}>Retry local save</button>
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
    </>
  );
}
