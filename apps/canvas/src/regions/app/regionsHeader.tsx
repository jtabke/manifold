import type { SystemHealth } from "./regionsHelpers";
import { summarizeContextHierarchy } from "../contextHierarchy";
import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  Code2,
  Compass,
  Cpu,
  Download,
  FileInput,
  FilePlus2,
  GitBranch,
  GitCompareArrows,
  Layers,
  LayoutGrid,
  Link2,
  PanelRightOpen,
  Presentation,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import type { Artifact } from "../artifacts";
import {
  CANVAS_THEMES,
  themeAppearance,
  type CanvasTheme,
} from "../canvasTheme";
import type { Page, Point, RegionSession } from "../document";
import { responseFor } from "../exploration";
import {
  CANVAS_ZOOM_SPEEDS,
  isCanvasZoomSpeed,
} from "../interaction/canvasZoomSpeed";
import type { useCanvasNavigation } from "../interaction/useCanvasNavigation";
import { PHYSICS_BLOCK_LIBRARY } from "../physicsLibrary";
import { CanvasCommandMenu } from "../renderers/CanvasCommandMenu";
import { CanvasDocumentTitle } from "../renderers/CanvasDocumentTitle";
import type { DesignPair } from "../renderers/DesignComparison";
import { WorkspaceControls } from "../renderers/WorkspaceDock";
import {
  WorkspaceModes,
  type useWorksheetDensity,
} from "../renderers/WorkspaceModes";
import type { InitialWorkspace } from "./canvasBootstrap";
import type { InspectorTab } from "./regionsActions";
import type { useCanvasScene } from "./useCanvasScene";
import type { useLinkedWorkspaceFile } from "./useLinkedWorkspaceFile";
import type { useModels } from "./useModels";
import type { useShortcutPreferences } from "./useShortcutPreferences";
import type { useWorkspaceChrome } from "./useWorkspaceChrome";
import type { canvasWorkspace, createEditBuffers } from "./workspaceFiles";

export interface RegionsHeaderProps {
  /** Present when the document has an answer page. */
  view?: {
    showing: "answer" | "working";
    show: (view: "answer" | "working") => void;
  };
  theme: CanvasTheme;
  chooseTheme: (theme: CanvasTheme) => void;
  workspaceFile: RefObject<HTMLInputElement | null>;
  csvFile: RefObject<HTMLInputElement | null>;
  topToolbar: RefObject<HTMLDivElement | null>;
  assistantButton: RefObject<HTMLButtonElement | null>;
  canvas: RefObject<HTMLDivElement | null>;
  lastCanvasPress: RefObject<{ id?: string; point: Point } | undefined>;
  actionPointer: RefObject<Point | undefined>;
  revealAreaCanvas: RefObject<(() => void) | undefined>;
  fitAllRef: RefObject<() => void>;
  externalAgentSetupTrigger: RefObject<HTMLButtonElement | null>;
  session: RegionSession;
  page: Page;
  title: string;
  editBuffers: ReturnType<typeof createEditBuffers>;
  artifactMode: boolean;
  artifacts: Artifact[];
  browserSaveStatus: string;
  localCsv: boolean;
  csvBackupNote: string;
  workspace: ReturnType<typeof canvasWorkspace>;
  saved: InitialWorkspace;
  storageError: string;
  fileLinkNotice: string;
  fileLink: ReturnType<typeof useLinkedWorkspaceFile>;
  density: ReturnType<typeof useWorksheetDensity>;
  focusWorkspace: boolean;
  toggleWorkspace: () => void;
  editing: string | undefined;
  exploration: unknown;
  gestureActive: boolean;
  setPresenting: Dispatch<SetStateAction<boolean>>;
  selectedId: string | undefined;
  setLensId: Dispatch<SetStateAction<string | undefined>>;
  liveSelection: unknown;
  live: unknown;
  toggleLive: () => void;
  exploreDesigns: () => void;
  chrome: ReturnType<typeof useWorkspaceChrome>;
  organizeWorkspace: () => void;
  dashboard: string[] | undefined;
  presenting: boolean;
  navigation: ReturnType<typeof useCanvasNavigation>;
  overlay: "none" | "dependencies" | "requirements";
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  spatial: ReturnType<typeof useCanvasScene>;
  hierarchy: ReturnType<typeof useModels>;
  systemActive: boolean;
  closeSystem: () => void;
  openSystem: () => void;
  contexts: Page["contexts"];
  switchScenario: (id: string) => void;
  pair: DesignPair | undefined;
  setDesigns: Dispatch<SetStateAction<DesignPair | undefined>>;
  compare: boolean;
  setCompare: Dispatch<SetStateAction<boolean>>;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  comparison: { context: string; output: string; input?: string } | undefined;
  comparisonContext: string | undefined;
  setComparison: Dispatch<
    SetStateAction<
      { context: string; output: string; input?: string } | undefined
    >
  >;
  systemHealth: SystemHealth | null;
  jointSolverOpen: boolean;
  setJointSolverOpen: Dispatch<SetStateAction<boolean>>;
  causalTarget: string | undefined;
  setCausalTarget: Dispatch<SetStateAction<string | undefined>>;
  inspectorOpen: boolean;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
  openInspectorTab: (tab: InspectorTab) => void;
  setMcpStatusHost: Dispatch<SetStateAction<HTMLDivElement | null>>;
  reviewMode: boolean;
  setReviewMode: Dispatch<SetStateAction<boolean>>;
  paletteOpen: (mode: "slash" | "search") => void;
  shortcutPreferences: ReturnType<typeof useShortcutPreferences>;
  savePicker: unknown;
  saveWorkspaceFile: (mode?: "rescue") => Promise<void>;
  openAssistant: (at: Point, focus?: string[], question?: string) => boolean;
  setExternalAgentSetupOpen: Dispatch<SetStateAction<boolean>>;
  newCanvas: () => Promise<void>;
  pickWorkspace: () => Promise<void>;
  openWorkspace: (file: File) => Promise<void>;
  downloadJsonCanvas: () => void;
  downloadDesignBrief: () => void;
  resumeFileUpdates: () => Promise<void>;
  linkCsv: () => Promise<void>;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setMessage: (text: string) => void;
  setLiveTrial: Dispatch<
    SetStateAction<
      { source: string; inputs: Record<string, number> } | undefined
    >
  >;
  viewName: string;
  setViewName: Dispatch<SetStateAction<string>>;
}

export function RegionsHeader({
  view,
  theme,
  chooseTheme,
  workspaceFile,
  csvFile,
  topToolbar,
  assistantButton,
  canvas,
  lastCanvasPress,
  actionPointer,
  revealAreaCanvas,
  fitAllRef,
  externalAgentSetupTrigger,
  session,
  page,
  title,
  editBuffers,
  artifactMode,
  artifacts,
  browserSaveStatus,
  localCsv,
  csvBackupNote,
  workspace,
  saved,
  storageError,
  fileLinkNotice,
  fileLink,
  density,
  focusWorkspace,
  toggleWorkspace,
  editing,
  exploration,
  gestureActive,
  setPresenting,
  selectedId,
  setLensId,
  liveSelection,
  live,
  toggleLive,
  exploreDesigns,
  chrome,
  organizeWorkspace,
  dashboard,
  presenting,
  navigation,
  overlay,
  setOverlay,
  spatial,
  hierarchy,
  systemActive,
  closeSystem,
  openSystem,
  contexts,
  switchScenario,
  pair,
  setDesigns,
  compare,
  setCompare,
  setTerm,
  comparison,
  comparisonContext,
  setComparison,
  systemHealth,
  jointSolverOpen,
  setJointSolverOpen,
  causalTarget,
  setCausalTarget,
  inspectorOpen,
  setInspectorOpen,
  openInspectorTab,
  setMcpStatusHost,
  reviewMode,
  setReviewMode,
  paletteOpen,
  shortcutPreferences,
  savePicker,
  saveWorkspaceFile,
  openAssistant,
  setExternalAgentSetupOpen,
  newCanvas,
  pickWorkspace,
  openWorkspace,
  downloadJsonCanvas,
  downloadDesignBrief,
  resumeFileUpdates,
  linkCsv,
  setSelected,
  setMessage,
  setLiveTrial,
  viewName,
  setViewName,
}: RegionsHeaderProps) {
  return (
    <>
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
          {(!!page.problems?.length || !!liveSelection || !!live) && (
            <button aria-pressed={!!live} onClick={toggleLive}>
              <ChartNoAxesCombined size={16} />
              <span>Live design</span>
            </button>
          )}
          <button onClick={exploreDesigns}>
            <ChartNoAxesCombined size={16} />
            <span>Design Explorer</span>
          </button>
          <span className="er-command-heading">Engineering Inspector</span>
          <button type="button" onClick={() => openInspectorTab("dsl")}>
            <Code2 size={16} />
            <span>Live System DSL (Code ↔ Canvas)</span>
          </button>
          <button type="button" onClick={() => openInspectorTab("study")}>
            <Compass size={16} />
            <span>Unified Study (Pareto / Yield)</span>
          </button>
          <button type="button" onClick={() => openInspectorTab("compute")}>
            <Cpu size={16} />
            <span>External Compute Adapters</span>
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
        {view && (
          <div className="er-view-switch" role="group" aria-label="View">
            {(["answer", "working"] as const).map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={view.showing === name}
                onClick={() => view.show(name)}
              >
                {name === "answer" ? "Answer" : "Working"}
              </button>
            ))}
          </div>
        )}
        {contexts.length === 1 && page.regions.length > 0 && (
          <button
            type="button"
            className="er-corner-add"
            data-add-corner=""
            title="Branch a corner-case operating scenario (e.g. Hot-High, Peak Load, EOL) to check the same design under other conditions, with Baseline ghost overlays"
            onClick={() => {
              const id = session.branch({ inherit: true });
              setMessage(
                "Created corner scenario — edit inputs to compare against Baseline with live ghost overlays.",
              );
              if (id) setLiveTrial(undefined);
            }}
          >
            <GitBranch size={13} aria-hidden="true" />
            <span>+ Condition</span>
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
                  session.branch({ inherit: true });
                  setLiveTrial(undefined);
                  setMessage(
                    "Created corner scenario — edit inputs to compare against Baseline.",
                  );
                }}
              >
                +
              </button>
              {(() => {
                const activeNode = summarizeContextHierarchy(
                  page,
                ).contexts.find((node) => node.isActive && !node.isBaseline);
                if (!activeNode) return null;
                return (
                  <span
                    className="er-context-inheritance"
                    data-has-overrides={
                      activeNode.overrideCount > 0 ? "true" : "false"
                    }
                    title={
                      activeNode.quantities
                        .filter((q) => q.status === "overridden")
                        .map((q) => `${q.symbol}: ${q.overrideText}`)
                        .join(" · ") || "All quantities inherited from baseline"
                    }
                  >
                    {activeNode.overrideCount} overridden ·{" "}
                    {activeNode.inheritedCount} inherited
                  </span>
                );
              })()}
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
                ? `All ${systemHealth.total} checks pass. Open the details.`
                : `${systemHealth.failing} of ${systemHealth.total} checks fail. Look for a fix.`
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
                ? `${systemHealth.approximate ? "≈ " : ""}${systemHealth.passed}/${systemHealth.total} checks`
                : `${systemHealth.failing} ${systemHealth.failing === 1 ? "check fails" : "checks fail"} · Fix`}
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
              aria-pressed={inspectorOpen || jointSolverOpen || !!causalTarget}
              onClick={() => {
                if (inspectorOpen || jointSolverOpen || causalTarget) {
                  setInspectorOpen(false);
                  setJointSolverOpen(false);
                  setCausalTarget(undefined);
                } else {
                  openInspectorTab("selection");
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
    </>
  );
}
