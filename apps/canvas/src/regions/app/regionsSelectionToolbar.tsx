import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import {
  ChartNoAxesCombined,
  Crosshair,
  GitBranch,
  GitCompareArrows,
  GripVertical,
  Layers,
  LayoutGrid,
  Link2,
  PenTool,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { buildDefaultCrossoverSpec } from "../architectureTrade";
import {
  positions,
  type Page,
  type Point,
  type RegionSession,
  type project,
} from "../document";
import { resolveCanvasTransforms } from "../canvasTransforms";
import { TransformMenu } from "../renderers/TransformMenu";
import {
  commandSubject,
  type CanvasCommand,
  type CommandContext,
} from "../interaction/commands";
import { constraintSearchSource } from "../liveDesignSource";
import type { LivePanel } from "../liveView";
import { buildDefaultMissionSpec } from "../missionProfile";
import { CanvasSelectionToolbar } from "../renderers/CanvasSelectionToolbar";
import type { CanvasLink } from "../renderers/LinkedProbe";
import { SeekOnCanvas, type SearchMetric } from "../renderers/SeekOnCanvas";
import type { CanvasFrame, CanvasRect } from "../selection";
import { solveSizingClosure, type SizingClosureResult } from "../sizingClosure";
import type { useCanvasScene } from "./useCanvasScene";
import type { useModels } from "./useModels";

export interface RegionsSelectionToolbarProps {
  bounds: CanvasRect;
  spatial: ReturnType<typeof useCanvasScene>;
  hiddenObjects: ReadonlySet<string>;
  canvas: RefObject<HTMLDivElement | null>;
  zoom: number;
  page: Page;
  accepted: ReturnType<typeof project>;
  session: RegionSession;
  hierarchy: ReturnType<typeof useModels>;
  canvasSelection: string[];
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setAreaSelection: Dispatch<SetStateAction<string | undefined>>;
  setSeek: Dispatch<SetStateAction<SearchMetric | undefined>>;
  setSizingClosure: Dispatch<SetStateAction<SizingClosureResult | undefined>>;
  setCausalTarget: Dispatch<SetStateAction<string | undefined>>;
  setMessage: (text: string) => void;
  quickContext: CommandContext | undefined;
  quickCommands: CanvasCommand[];
  quickPlot: Page["plots"][number] | undefined | "";
  single: string | undefined;
  singleSearch:
    | { id: string; title: string; probe: CanvasLink | undefined }
    | undefined;
  searchesSelected: boolean;
  selectedFrames: CanvasFrame[];
  canLink: boolean;
  linked: CanvasLink | undefined;
  closureCandidate:
    | {
        inputId: string;
        targetId: string;
        inputName: string;
        targetName: string;
      }
    | undefined;
  selectionEdits: ReactNode;
  selectionDelete: ReactNode;
  selectionDuplicate: ReactNode;
  foldSelection: boolean;
  revealCanvasObject: (
    id: string,
    target?: string,
    center?: boolean,
  ) => Promise<boolean>;
  linkSelected: () => void;
  executeCommand: (command: CanvasCommand) => void;
  placeSearch: (source: string) => void;
  openLiveDesign: (id?: string, source?: string, branchId?: string) => void;
  createLiveView: (ids: readonly string[]) => void;
  groupSelection: () => void;
  fitSelection: (ids: readonly string[], compare?: boolean) => void;
  organizeSelection: () => void;
  pickConnection: (source?: string, target?: string) => void;
  prepareModel: (members: string[]) => void;
  markupTargetId?: string;
  setMarkupTargetId?: Dispatch<SetStateAction<string | undefined>>;
  openAssistant: (
    at: Point,
    focus?: string[],
    question?: string,
    submit?: boolean,
  ) => boolean;
}

export function RegionsSelectionToolbar({
  bounds,
  spatial,
  hiddenObjects,
  canvas,
  zoom,
  page,
  accepted,
  session,
  hierarchy,
  canvasSelection,
  setCanvasSelection,
  setSelected,
  setAreaSelection,
  setSeek,
  setSizingClosure,
  setCausalTarget,
  setMessage,
  quickContext,
  quickCommands,
  quickPlot,
  single,
  singleSearch,
  searchesSelected,
  selectedFrames,
  canLink,
  linked,
  closureCandidate,
  selectionEdits,
  selectionDelete,
  selectionDuplicate,
  foldSelection,
  revealCanvasObject,
  linkSelected,
  executeCommand,
  placeSearch,
  openLiveDesign,
  createLiveView,
  groupSelection,
  fitSelection,
  organizeSelection,
  pickConnection,
  prepareModel,
  markupTargetId,
  setMarkupTargetId,
  openAssistant,
}: RegionsSelectionToolbarProps) {
  const transformContext = resolveCanvasTransforms(
    session.document,
    page,
    canvasSelection,
  );
  const selectedSearchSources = () =>
    canvasSelection
      .map(
        (rid) =>
          page.regions
            .find((r) => r.id === rid)
            ?.liveView?.panels.find((p) => p.kind === "search")?.source,
      )
      .filter((id): id is string => !!id);

  const placeSearchLiveView = (
    title: string,
    width: number,
    height: number,
    makePanel: (id: string) => LivePanel,
    offset: { x: number; y: number },
    message: string,
  ) => {
    try {
      const anchor = positions(page)[canvasSelection[0]] ?? { x: 80, y: 80 };
      const id = session.createLiveView(
        {
          title,
          width,
          height,
          columns: 1,
          panels: [makePanel(`panel-${crypto.randomUUID()}`)],
        },
        { x: anchor.x + offset.x, y: anchor.y + offset.y },
        hierarchy.scope,
      );
      setSelected(id);
      setMessage(message);
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  return (
    <CanvasSelectionToolbar
      bounds={bounds}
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
            spatial.start(canvasSelection[0], e, false, canvasSelection);
          }}
        >
          <GripVertical size={15} />
        </button>
      )}
      <span aria-live="polite">
        {quickContext
          ? quickContext.target.symbol ||
            accepted.statements.get(quickContext.target.id || "")?.name ||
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
              void revealCanvasObject(destination.region, undefined, true);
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
              const spec = buildDefaultCrossoverSpec(
                page,
                selectedSearchSources(),
              );
              if (!spec) {
                setMessage("Select 2+ compatible search spaces to overlay.");
                return;
              }
              placeSearchLiveView(
                "Architecture Crossover",
                620,
                390,
                (id) => ({
                  id,
                  title: "Architecture Crossover",
                  kind: "crossover",
                  crossover: spec,
                }),
                { x: 0, y: 540 },
                "Placed live multi-architecture crossover curve.",
              );
            }}
          >
            <Layers size={14} /> Overlay curve
          </button>
          <button
            aria-label="Place executive decision matrix"
            title="Rank all saved studies, subsystem variants, and CSV catalogs together on the canvas"
            onClick={() => {
              const firstProb =
                selectedSearchSources()[0] ?? page.problems?.[0]?.id;
              if (!firstProb) {
                setMessage("Save a study first to build a matrix.");
                return;
              }
              placeSearchLiveView(
                "Executive Decision Matrix",
                720,
                430,
                (id) => ({
                  id,
                  title: "Executive Decision Matrix",
                  kind: "matrix",
                  matrix: {
                    problemId: firstProb,
                    includeStudies: true,
                    includeVariants: true,
                    includeCatalog: true,
                  },
                }),
                { x: 660, y: 0 },
                "Placed live Executive Decision Matrix.",
              );
            }}
          >
            Matrix
          </button>
          <button
            aria-label="Place chained mission timeline"
            title="Add a chained multi-segment mission profile tracking fuel burn, battery SoC, voltage sag, and motor thermal rise"
            onClick={() =>
              placeSearchLiveView(
                "Mission Timeline",
                840,
                455,
                (id) => ({
                  id,
                  title: "Chained Mission Profile",
                  kind: "mission",
                  mission: buildDefaultMissionSpec(page),
                }),
                { x: 0, y: 540 },
                "Placed live Chained Mission Timeline.",
              )
            }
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
              onClick={() => singleSearch.probe?.commands?.optimize?.()}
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
            onClick={() => singleSearch.probe?.commands?.openDrivers()}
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
            ["quantity", "equation"].includes(quickContext.target.kind) &&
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
      {single &&
        setMarkupTargetId &&
        !single.startsWith("image-") &&
        !single.startsWith("drawing-") && (
          <button
            type="button"
            aria-label="Mark up selected object"
            aria-pressed={markupTargetId === single}
            title="Sketch attached local-space markup over this object"
            onClick={() =>
              setMarkupTargetId((prev) =>
                prev === single ? undefined : single,
              )
            }
          >
            <PenTool size={13} />
            <span>{markupTargetId === single ? "Done" : "Mark up"}</span>
          </button>
        )}
      {canvasSelection.length > 0 && (
        <TransformMenu
          transforms={transformContext.suggestedTransforms}
          onSelect={(transform) => {
            openAssistant(
              { x: bounds.x + bounds.width + 20, y: bounds.y },
              [...transformContext.focusIds],
              transform.prompt || undefined,
              transform.autoSubmit,
            );
          }}
        />
      )}
      <details className="er-selection-more">
        <summary>More</summary>
        <div className="er-selection-more-actions">
          <button
            data-command-id="selection.fit"
            onClick={(event) => {
              const more = event.currentTarget.closest("details");
              more?.querySelector("summary")?.focus({ preventScroll: true });
              if (more) more.open = false;
              fitSelection(canvasSelection);
            }}
          >
            Fit selection
          </button>
          {(quickContext || singleSearch) && !quickPlot && selectionEdits}
          {foldSelection && selectionDuplicate}
          {selectedFrames.length > 1 && (
            <button onClick={organizeSelection}>
              <LayoutGrid size={14} /> Organize
            </button>
          )}
          <button
            disabled={
              !canvasSelection.some((id) => accepted.statements.has(id))
            }
            onClick={() => {
              const source =
                canvasSelection.length === 2
                  ? canvasSelection.find(
                      (id) =>
                        accepted.statements.get(id)?.relation === "=" &&
                        !accepted.errors.has(id),
                    )
                  : undefined;
              pickConnection(
                source,
                source
                  ? canvasSelection.find((id) => id !== source)
                  : undefined,
              );
            }}
          >
            <Link2 size={13} />
            Connect
          </button>
          <button
            disabled={selectedFrames.some((f) => f.kind === "drawing")}
            title={
              selectedFrames.some((f) => f.kind === "drawing")
                ? "Engineering models use worksheet objects, not decorative drawings."
                : undefined
            }
            onClick={() => prepareModel(selectedFrames.map((f) => f.id))}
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
  );
}
