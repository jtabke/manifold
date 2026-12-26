import {
  PYTHON_MODEL_WIDTH,
  addPythonModel,
  nextPythonPrefix,
} from "../pythonModel";
import type { PythonModelEntry } from "../pythonModelRunner";
import type {
  Dispatch,
  PointerEvent as ReactPointerEvent,
  RefObject,
  SetStateAction,
} from "react";
import { makeArtifact, type Artifact, type ArtifactFocus } from "../artifacts";
import { same } from "../../notebook/math";
import type { AssistantCanvasPort } from "../assistantCanvas";
import {
  activeExploration,
  explorationRange,
  type TrialTargetRequest,
} from "../assistantExploration";
import type { CanvasTheme } from "../canvasTheme";
import { buildDesignBriefHtml } from "../designBriefExport";
import {
  RegionSession,
  ancestors,
  positions,
  project,
  type Page,
  type Point,
} from "../document";
import { documentFilename } from "../documentTitle";
import { canVaryInput, proposeValue, responseFor } from "../exploration";
import { liveDesignSource } from "../liveDesignSource";
import type { LiveRequest } from "../liveDesign";
import { lastStudy } from "../renderers/liveBranchMemory";
import type { OutcomeTrial } from "../renderers/OutcomeGrip";
import {
  canvasScroll,
  canvasZoom,
  revealCanvasElement,
} from "../interaction/canvasViewport";
import type { CommandSelection } from "../interaction/commands";
import { isCanvasControlEvent, isDialogEvent } from "../interaction/modalInput";
import type { ShortcutAction } from "../interaction/shortcutBindings";
import type { useCanvasNavigation } from "../interaction/useCanvasNavigation";
import type { useRelationshipNavigation } from "../interaction/useRelationshipNavigation";
import { plotChoices } from "../linking";
import { modelParent } from "../models";
import { freeRegionPosition, regionAdvance } from "../pageLayout";
import { captureAssistantCanvas } from "../renderers/assistantCapture";
import type { BranchPeel } from "../renderers/CanvasSpatialHud";
import { xrayTarget } from "../renderers/CanvasXray";
import type { DataSelection } from "../renderers/DatasetViews";
import type { DesignPair } from "../renderers/DesignComparison";
import type { TrialDisplay } from "../renderers/FocusTrial";
import type { CanvasLink } from "../renderers/LinkedProbe";
import type { LiveAttention } from "../renderers/LiveDesign";
import type { CanvasLens } from "../renderers/TacticalHud";
import type { useWorksheetDensity } from "../renderers/WorkspaceModes";
import { frameBounds, type CanvasFrame } from "../selection";
import { zoomBand } from "../semanticZoom";
import type { ExternalComputeNodeSpec } from "../externalCompute";
import {
  syncScopedInstances,
  type SubsystemTemplate,
} from "../scopedInstances";
import { solveSizingClosure, type SizingClosureResult } from "../sizingClosure";
import { applyDslPatch } from "../systemDsl";
import type { DataReviewState } from "./useRegionsCanvasEvents";
import {
  CSV_BACKUP_NOTE,
  downloadJson,
  findLinkTargetAt,
  type LinkMenuState,
  type LinkTarget,
} from "./regionsHelpers";
import type { useCanvasExploration } from "./useCanvasExploration";
import {
  canvasObjectId,
  canvasObjectSelector,
  type useCanvasOverlaps,
} from "./useCanvasOverlaps";
import type { useCanvasScene } from "./useCanvasScene";
import type { useCanvasTabs } from "./useCanvasTabs";
import type { useCandidateShelf } from "./useCandidateShelf";
import type { useModels } from "./useModels";
import type { useShortcutPreferences } from "./useShortcutPreferences";
import {
  fileVersion,
  workspaceFilePicker,
  workspaceSavePicker,
  writeWorkspaceFile,
  type WorkspaceFileHandle,
} from "./workspaceFileLink";
import type { canvasWorkspace, WorkspaceEdits } from "./workspaceFiles";

export type InspectorTab = "system" | "selection" | "study" | "dsl" | "compute";

/** Find a clean, non-overlapping anchor in the given scope for inserting a new equation or card. */
export function findFreeEquationSpot(
  page: Page,
  scopeModelId?: string,
  height = 76,
): Point {
  const pos = positions(page);
  const scopeRegions = page.regions.filter(
    (r) => modelParent(page, r.id) === scopeModelId,
  );
  const obstacles = scopeRegions.map((r) => ({
    x: pos[r.id]?.x ?? 48,
    y: pos[r.id]?.y ?? 64,
    width: r.liveView ? r.liveView.width : 500,
    height: r.liveView ? r.liveView.height + 160 : regionAdvance(r.text),
  }));
  const anchor = scopeRegions.length
    ? {
        x: pos[scopeRegions[0].id]?.x ?? 48,
        y:
          Math.max(
            ...scopeRegions.map(
              (r) =>
                (pos[r.id]?.y ?? 64) +
                (r.liveView ? r.liveView.height + 160 : regionAdvance(r.text)),
            ),
          ) + 16,
      }
    : { x: 48, y: 64 };
  return freeRegionPosition(anchor, height, obstacles);
}

/** Synchronize definition-linked subsystem instances of a template atomically with Undo support. */
export function syncInspectorTemplate(
  session: RegionSession,
  template: SubsystemTemplate,
  options: { preserveInputOverrides?: boolean } | undefined,
  setMessage: (text: string) => void,
): { synced: string[]; updatedRegions: number } {
  const res = syncScopedInstances(session, template, options);
  const instanceLabel = res.synced.length === 1 ? "instance" : "instances";
  const regionLabel = res.updatedRegions === 1 ? "region" : "regions";
  setMessage(
    res.synced.length > 0
      ? `Synced ${res.synced.length} ${instanceLabel} (${res.updatedRegions} ${regionLabel}). Undo reverts.`
      : `Synced 0 instances (0 regions).`,
  );
  return {
    synced: res.synced,
    updatedRegions: res.updatedRegions,
  };
}

/** Place a reactive External Compute Node live view card onto the canvas atomically with Undo support. */
export function createInspectorExternalNode(deps: {
  session: RegionSession;
  scope: string | undefined;
  spec: ExternalComputeNodeSpec;
  title?: string;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  revealCommandObject: (id: string) => void;
  setMessage: (text: string) => void;
}): void {
  const cardTitle = (deps.title?.trim() || deps.spec.adapterId).slice(0, 160);
  const freePos = findFreeEquationSpot(deps.session.state, deps.scope, 320);
  try {
    const createdId = deps.session.atomic((staged) =>
      staged.createLiveView(
        {
          title: cardTitle,
          width: 420,
          height: 300,
          columns: 1,
          panels: [
            {
              id: "external-1",
              title: cardTitle,
              kind: "external",
              external: deps.spec,
            },
          ],
        },
        freePos,
        deps.scope,
      ),
    );
    deps.setSelected(createdId);
    deps.setCanvasSelection([createdId]);
    requestAnimationFrame(() => deps.revealCommandObject(createdId));
    deps.setMessage(
      `Placed reactive external compute node "${cardTitle}". Undo reverts.`,
    );
  } catch (err) {
    deps.setMessage((err as Error).message);
  }
}

/** Place a Python model as a block, with its inputs, results and limits. */
export function placePythonModel(
  session: RegionSession,
  entry: PythonModelEntry,
  at: Point,
  scope: string | undefined,
): { id?: string; message: string } {
  if (!entry.declaration)
    return { message: entry.error ?? "This model cannot be added." };
  try {
    const prefix = nextPythonPrefix(session.state, entry.declaration);
    let place = { x: at.x - PYTHON_MODEL_WIDTH / 2, y: at.y + 70 };
    const blocks = session.state.regions.flatMap((r) => {
      if (!r.liveView?.panels.some((p) => p.kind === "external")) return [];
      const pos = session.state.layout[r.id];
      return pos ? [{ x: pos.x, y: pos.y, h: r.liveView.height ?? 480 }] : [];
    });
    const cardX = place.x + 300;
    if (
      blocks.some(
        (b) => Math.abs(b.x - cardX) < 460 && Math.abs(b.y - place.y) < b.h,
      )
    ) {
      place = {
        x: place.x,
        y: Math.max(...blocks.map((b) => b.y + b.h)) + 60,
      };
    }
    const added = addPythonModel(session, {
      model: entry.id,
      declaration: entry.declaration,
      ...(prefix ? { prefix } : {}),
      at: place,
      scope,
    });
    return {
      id: added.view,
      message: `Added ${entry.declaration.name}. Press Run on the block to compute its results.`,
    };
  } catch (err) {
    return { message: (err as Error).message };
  }
}

/** Apply declarative System DSL onto the live session atomically with Undo support. */
export function applyInspectorDsl(
  session: RegionSession,
  source: string,
  setMessage: (text: string) => void,
): { updated: string[]; added: string[]; unchanged: number } {
  const res = applyDslPatch(session, source);
  const changed = res.updated.length + res.added.length;
  setMessage(
    changed > 0
      ? `Applied DSL patch (${res.updated.length} updated, ${res.added.length} added, ${res.unchanged} unchanged). Undo reverts.`
      : `DSL matches canvas (${res.unchanged} unchanged).`,
  );
  return {
    updated: res.updated,
    added: res.added,
    unchanged: res.unchanged,
  };
}

/** Insert a new equation region from the inspector dock at a clean free position with single-step Undo. */
export function insertInspectorEquation(deps: {
  session: RegionSession;
  scope: string | undefined;
  text: string;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  revealCommandObject: (id: string) => void;
  setMessage: (text: string) => void;
}): void {
  const trimmed = deps.text.trim();
  if (!trimmed) return;
  const at = findFreeEquationSpot(deps.session.state, deps.scope);
  let createdId: string | undefined;
  let writeError: string | undefined;
  deps.session.atomic((staged) => {
    const id = staged.create(at, deps.scope);
    const res = staged.write(id, trimmed);
    createdId = id;
    if (!res.ok) writeError = res.error;
  });
  if (createdId) {
    const id = createdId;
    deps.setSelected(id);
    deps.setCanvasSelection([id]);
    requestAnimationFrame(() => deps.revealCommandObject(id));
  }
  deps.setMessage(
    writeError
      ? writeError
      : `Inserted "${trimmed.slice(0, 60)}" onto the canvas. Undo reverts.`,
  );
}

export function createCommitWorksheetInputsAction(deps: {
  session: RegionSession;
  accepted: ReturnType<typeof project>;
  setLiveTrial: Dispatch<
    SetStateAction<
      { source: string; inputs: Record<string, number> } | undefined
    >
  >;
  setMessage: (text: string) => void;
}) {
  return (inputs: Record<string, number>, sourceLabel = "Canvas action") => {
    const valid = Object.entries(inputs).filter(
      ([id, val]) =>
        Number.isFinite(val) &&
        canVaryInput(deps.session.state, deps.accepted, id),
    );
    if (!valid.length) return;
    try {
      deps.session.atomic((staged) => {
        for (const [id, val] of valid) {
          const cleanVal =
            String(val).length > 8 ? Number(val.toPrecision(4)) : val;
          const prop = proposeValue(staged.state, id, cleanVal);
          staged.write(id, prop.text);
        }
      });
      deps.setLiveTrial(undefined);
      deps.setMessage(
        `Committed ${valid.length} input${valid.length === 1 ? "" : "s"} from ${sourceLabel}. Undo reverts.`,
      );
    } catch (err) {
      deps.setMessage((err as Error).message);
    }
  };
}

export function createWorkspaceFileActions(deps: {
  session: RegionSession;
  page: Page;
  workspace: ReturnType<typeof canvasWorkspace>;
  workspaceEdits: WorkspaceEdits;
  workspaceFile: RefObject<HTMLInputElement | null>;
  artifactMode: boolean;
  linkedTitle: string | undefined;
  localCsv: boolean;
  savePicker: ReturnType<typeof workspaceSavePicker>;
  setMessage: (text: string) => void;
}) {
  const saveWorkspaceFile = async (
    mode: "save" | "download" | "rescue" = "save",
  ) => {
    const filename = () =>
      mode === "rescue"
        ? "manifold-saved-workspace.manifold"
        : documentFilename(deps.session.state.title ?? deps.linkedTitle);
    const picker = mode === "download" ? undefined : deps.savePicker;
    let destination: FileSystemFileHandle | undefined;
    try {
      const result = await deps.workspace.export(
        mode === "rescue" ? "rescue" : deps.workspaceEdits,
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
        deps.setMessage("Finish or cancel pending edits before continuing.");
      else if (result === "saved")
        deps.setMessage(
          deps.localCsv
            ? (destination
                ? "Workspace saved. "
                : "Workspace download started. ") + CSV_BACKUP_NOTE
            : destination
              ? `Workspace saved to ${destination.name}. Further edits autosave only in this browser.`
              : "Workspace download started. Keep the .manifold file as a backup or to open on another device. Further edits autosave only in this browser, not to that file.",
        );
    } catch (error) {
      deps.setMessage(
        `Could not save workspace file: ${(error as Error).message}`,
      );
    }
  };

  const downloadJsonCanvas = () => {
    try {
      const map = deps.workspace.exportJsonCanvas(deps.workspaceEdits);
      downloadJson(
        new Blob([map.text], { type: "application/json" }),
        map.filename,
      );
      deps.setMessage(
        `JSON Canvas map downloaded (${map.nodeCount} ${map.nodeCount === 1 ? "card" : "cards"}). It contains worksheet text only. Use .manifold to save the full workspace.`,
      );
    } catch (error) {
      deps.setMessage(
        `Could not export JSON Canvas map: ${(error as Error).message}`,
      );
    }
  };

  const downloadDesignBrief = () => {
    try {
      const name =
        deps.session.state.title ?? deps.linkedTitle ?? "Manifold Design Brief";
      const html = buildDesignBriefHtml(deps.page, name);
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "manifold-design-brief";
      downloadJson(
        new Blob([html], { type: "text/html;charset=utf-8" }),
        `${slug}-brief.html`,
      );
      deps.setMessage(
        `Exported standalone HTML design brief (${slug}-brief.html).`,
      );
    } catch (error) {
      deps.setMessage(
        `Could not export HTML design brief: ${(error as Error).message}`,
      );
    }
  };

  const openWorkspace = async (file: File, handle?: WorkspaceFileHandle) => {
    try {
      const search = await deps.workspace.open(
        file,
        deps.workspaceEdits,
        handle && { handle, version: fileVersion(file) },
      );
      if (search) window.location.href = search;
      else deps.setMessage("Finish or cancel pending edits before continuing.");
    } catch (error) {
      deps.setMessage(`Could not open workspace: ${(error as Error).message}`);
    }
  };

  const pickWorkspace = async () => {
    const picker = deps.artifactMode ? workspaceFilePicker() : undefined;
    if (!picker) {
      deps.workspaceFile.current?.click();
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
        deps.workspaceFile.current?.click();
      else if (name !== "AbortError")
        deps.setMessage(`Could not open workspace: ${message}`);
    }
  };

  const newCanvas = async () => {
    try {
      const search = await deps.workspace.newCanvas(deps.workspaceEdits);
      if (search) window.location.href = search;
      else deps.setMessage("Finish or cancel pending edits before continuing.");
    } catch (error) {
      deps.setMessage((error as Error).message);
    }
  };

  return {
    saveWorkspaceFile,
    downloadJsonCanvas,
    downloadDesignBrief,
    openWorkspace,
    pickWorkspace,
    newCanvas,
  };
}

export function createCanvasActionTargetHelpers(
  page: Page,
  artifacts: readonly Artifact[],
  tools: readonly { id: string; object: string }[],
) {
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
      tools.find((t) => t.id === hit.dataset.toolId)?.object ||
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

  return { fitObjectId, actionTarget, actionDetail };
}

export function createArtifactAction(deps: {
  artifactMode: boolean;
  exploration: unknown;
  finishCommandEdit: () => boolean;
  session: RegionSession;
  page: Page;
  artifacts: Artifact[];
  viewportWidth: number;
  canvas: RefObject<HTMLDivElement | null>;
  zoom: number;
  readCanvasFrames: (ids?: ReadonlySet<string>) => CanvasFrame[];
  hierarchyScope: string | undefined;
  setPalette: Dispatch<SetStateAction<"slash" | "search" | undefined>>;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  setArtifactFocus: Dispatch<SetStateAction<ArtifactFocus | undefined>>;
  setLinkMenu: Dispatch<
    SetStateAction<
      | {
          source: string;
          at: Point;
          mode: "actions" | "inspect" | "review" | "choose" | "plot";
          target?: LinkTarget;
        }
      | undefined
    >
  >;
  setMessage: (text: string) => void;
}) {
  return (outputId: string, inputId: string, request?: string) => {
    if (!deps.artifactMode) return;
    if (deps.exploration) {
      deps.setMessage("Accept or revert the current preview before plotting.");
      return;
    }
    if (!deps.finishCommandEdit()) return;
    try {
      if (deps.session.artifacts.length >= 16)
        throw Error("This workspace supports up to 16 checked plots.");
      const current = deps.session.state;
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
        deps.viewportWidth < 1100
          ? { x: at.x, y: at.y + 125 + deps.artifacts.length * 480 }
          : { x: at.x + 555, y: at.y + deps.artifacts.length * 480 };
      for (const frame of deps
        .readCanvasFrames()
        .filter(
          (f) =>
            !deps.page.regions.some(
              (r) => r.id === f.id && !r.data && !deps.page.layout[r.id],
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
            (deps.canvas.current?.clientWidth || deps.viewportWidth) /
              deps.zoom +
              canvasScroll(deps.canvas.current).x / deps.zoom
          )
            spot.x = frame.x + frame.width + 55;
          else spot.y = frame.y + frame.height + 45;
      deps.session.atomic((staged) => {
        staged.setArtifacts((items) => [...items, { ...a, at: spot }]);
        staged.addModelMember(deps.hierarchyScope, a.id);
      });
      deps.setPalette(undefined);
      deps.setTerm(undefined);
      deps.setOverlay("none");
      deps.setArtifactFocus({ id: a.id, target: "point", view: a.id });
      deps.setLinkMenu(undefined);
      return a.id;
    } catch (e) {
      deps.setMessage((e as Error).message);
      deps.setPalette(undefined);
    }
  };
}

export function createViewportFitActions(deps: {
  revealAreaCanvas: RefObject<(() => void) | undefined>;
  systemActive: boolean;
  readCanvasFrames: (ids?: ReadonlySet<string>) => CanvasFrame[];
  page: Page;
  canvas: RefObject<HTMLDivElement | null>;
  drawingFrames: readonly CanvasFrame[];
  spatial: ReturnType<typeof useCanvasScene>;
  foldedRows: ReadonlySet<string>;
  hierarchy: ReturnType<typeof useModels>;
  places: Record<string, Point>;
  attachmentAnchor: string | undefined;
  attachmentId: string;
  attachmentAt: Point;
  attachmentHeight: number;
  inspectorDocked: boolean;
  zoom: number;
  navigation: ReturnType<typeof useCanvasNavigation>;
}) {
  const fitAll = () => {
    deps.revealAreaCanvas.current?.();
    requestAnimationFrame(() => {
      const bounds = deps.systemActive
          ? frameBounds([
              ...deps
                .readCanvasFrames()
                .filter((f) => deps.page.models?.some((m) => m.id === f.id)),
              {
                id: "$system",
                kind: "plot",
                x: 40,
                y: 90,
                width:
                  deps.canvas.current?.querySelector<HTMLElement>(
                    "[data-system-overview]",
                  )?.offsetWidth || 1600,
                height:
                  deps.canvas.current?.querySelector<HTMLElement>(
                    "[data-system-overview]",
                  )?.offsetHeight || 850,
              },
            ])
          : frameBounds([
              ...deps.drawingFrames,
              ...deps.spatial.frames
                .filter(
                  (f) =>
                    !deps.foldedRows.has(f.id) &&
                    deps.hierarchy.visible(f.id) &&
                    !deps.spatial.closed.has(f.id),
                )
                .map((f) => ({ ...f, ...deps.places[f.id] })),
              ...(deps.attachmentAnchor
                ? [
                    {
                      id: deps.attachmentId,
                      kind: "plot" as const,
                      ...deps.attachmentAt,
                      width: 600,
                      height: deps.attachmentHeight,
                    },
                  ]
                : []),
            ]),
        viewport = deps.canvas.current;
      if (!bounds || !viewport) return;
      const dockReserve =
          deps.inspectorDocked && viewport.clientWidth > 760 ? 428 : 0,
        usableWidth = Math.max(240, viewport.clientWidth - dockReserve),
        z = Math.max(
          0.1,
          Math.min(
            1,
            (usableWidth - 96) / bounds.width,
            (viewport.clientHeight - 152) / bounds.height,
          ),
        );
      deps.navigation.frame(z, bounds.x * z - 48, bounds.y * z - 104);
    });
  };

  const fitSelection = (ids: readonly string[], compare = false) => {
    const viewport = deps.canvas.current;
    if (!viewport?.clientWidth || !viewport.clientHeight) return;
    const bounds = frameBounds(deps.readCanvasFrames(new Set(ids)));
    if (!bounds) return;
    const dockReserve =
      deps.inspectorDocked && viewport.clientWidth > 760 ? 428 : 0;
    const usableWidth = Math.max(240, viewport.clientWidth - dockReserve);
    const z = Math.max(
      0.1,
      Math.min(
        compare ? deps.zoom : 2,
        (usableWidth - 120) / bounds.width,
        (viewport.clientHeight - 120) / bounds.height,
      ),
    );
    if (compare && z < 0.6) return;
    deps.navigation.frame(
      z,
      (bounds.x + bounds.width / 2) * z - usableWidth / 2,
      (bounds.y + bounds.height / 2) * z - viewport.clientHeight / 2,
    );
    return true;
  };

  return { fitAll, fitSelection };
}

export function createRevealCanvasObjectAction(deps: {
  session: RegionSession;
  revealAreaCanvas: RefObject<(() => void) | undefined>;
  relationshipNav: ReturnType<typeof useRelationshipNavigation>;
  foldedRows: ReadonlySet<string>;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  hierarchy: ReturnType<typeof useModels>;
  spatial: ReturnType<typeof useCanvasScene>;
  canvas: RefObject<HTMLDivElement | null>;
}) {
  return async (id: string, input?: string, center = false) => {
    const views = [...deps.session.document.views.entries()]
      .filter(([, view]) => view.reference.item === id)
      .map(([viewId]) => viewId);
    const targets = [
      id,
      ...views,
      ...(
        deps.session.artifacts.find((artifact) => artifact.id === id)?.views ??
        []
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
    deps.revealAreaCanvas.current?.();
    if (deps.relationshipNav.focus) deps.relationshipNav.restore();
    if (deps.foldedRows.has(id)) deps.setSelected(id);
    if (!deps.hierarchy.visible(id)) deps.hierarchy.reveal(id);
    const group = deps.spatial.scene.groups.find((group) =>
      group.members.some((member) => targets.includes(member)),
    );
    if (group && !deps.spatial.revealMember(id))
      deps.spatial.focusObject(group.id);
    // Scope/workspace changes publish before their DOM and camera updates.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const element = [
      ...(deps.canvas.current?.querySelectorAll(selectors) || []),
    ]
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
}

export function createBranchPeelHandler(deps: {
  page: Page;
  canvasProbes: RefObject<Map<string, CanvasLink>>;
  canvas: RefObject<HTMLDivElement | null>;
  zoom: number;
  setBranchPeel: Dispatch<SetStateAction<BranchPeel | undefined>>;
}) {
  return (e: ReactPointerEvent, sourceId: string) => {
    const view = deps.page.regions.find((r) => r.id === sourceId)?.liveView;
    const origin = deps.page.layout[sourceId];
    const probe = deps.canvasProbes.current.get(sourceId);
    const el = deps.canvas.current;
    if (!view || !origin || !probe?.forkAt || !el) return;
    e.preventDefault();
    e.stopPropagation();
    const scale = canvasZoom(el, deps.zoom);
    const rect = el.getBoundingClientRect();
    const scroll = canvasScroll(el);
    const grabX = (e.clientX - rect.left + scroll.x) / scale - origin.x;
    const grabY = (e.clientY - rect.top + scroll.y) / scale - origin.y;
    let currentAt = { x: origin.x + 24, y: origin.y + 24 };
    deps.setBranchPeel({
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
      const s = canvasZoom(el, deps.zoom);
      const sc = canvasScroll(el);
      const r = el.getBoundingClientRect();
      currentAt = {
        x: Math.max(0, Math.round((ev.clientX - r.left + sc.x) / s - grabX)),
        y: Math.max(0, Math.round((ev.clientY - r.top + sc.y) / s - grabY)),
      };
      deps.setBranchPeel((prev) => (prev ? { ...prev, at: currentAt } : prev));
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey, true);
      deps.setBranchPeel(undefined);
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
}

export function createSocketGestureHandler(deps: {
  page: Page;
  canvas: RefObject<HTMLDivElement | null>;
  zoom: number;
  setSocketWire: Dispatch<
    SetStateAction<
      { x1: number; y1: number; x2: number; y2: number } | undefined
    >
  >;
  setSizingClosure: Dispatch<SetStateAction<SizingClosureResult | undefined>>;
  setMessage: (text: string) => void;
  placeSearch: (sourceId: string) => void;
}) {
  return (fromId: string, e: ReactPointerEvent) => {
    if (!e.isPrimary || e.button !== 0 || !deps.canvas.current) return;
    e.preventDefault();
    e.stopPropagation();
    const pos = positions(deps.page)[fromId];
    if (!pos) return;
    const rect = deps.canvas.current.getBoundingClientRect();
    const scroll = canvasScroll(deps.canvas.current);
    const toWorld = (cx: number, cy: number) => ({
      x: (cx - rect.left + scroll.x) / deps.zoom,
      y: (cy - rect.top + scroll.y) / deps.zoom,
    });
    const startPt = toWorld(e.clientX, e.clientY);
    const startClient = { x: e.clientX, y: e.clientY };
    deps.setSocketWire({
      x1: startPt.x,
      y1: startPt.y,
      x2: startPt.x,
      y2: startPt.y,
    });
    const onMove = (me: PointerEvent) => {
      const pt = toWorld(me.clientX, me.clientY);
      deps.setSocketWire({ x1: startPt.x, y1: startPt.y, x2: pt.x, y2: pt.y });
    };
    const cleanup = () => {
      deps.setSocketWire(undefined);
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
          deps.setSizingClosure(
            solveSizingClosure(deps.page, { inputId: hit, targetId: fromId }),
          );
          return;
        } catch (err) {
          deps.setMessage((err as Error).message);
          return;
        }
      }
      if (moved < 10) {
        deps.placeSearch(fromId);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey, true);
  };
}

export function createCanvasPointerHandlers(deps: {
  dataGesture: RefObject<
    | {
        pointer: number;
        dataset: string;
        columns: number[];
        start: Point;
        client: Point;
        moved: boolean;
      }
    | undefined
  >;
  linkGesture: RefObject<
    | {
        pointer: number;
        source: string;
        start: Point;
        client: Point;
        moved: boolean;
      }
    | undefined
  >;
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  suppressCanvasClick: RefObject<boolean>;
  linkPreviewFrame: {
    schedule: (
      payload: Pick<
        globalThis.PointerEvent,
        "pointerId" | "clientX" | "clientY"
      >,
    ) => void;
    cancel: () => void;
  };
  setDataDrag: Dispatch<
    SetStateAction<{ start: Point; end: Point; target?: string } | undefined>
  >;
  setLinkDrag: Dispatch<
    SetStateAction<
      | { source: string; start: Point; end: Point; target?: LinkTarget }
      | undefined
    >
  >;
  setLinkMenu: Dispatch<
    SetStateAction<
      | {
          source: string;
          at: Point;
          mode: "actions" | "inspect" | "review" | "choose" | "plot";
          target?: LinkTarget;
        }
      | undefined
    >
  >;
  accepted: ReturnType<typeof project>;
  dataSelection: DataSelection | undefined;
  openDataReview: (
    dataset: string,
    columns: number[],
    rows: number[],
    output?: string,
    at?: Point,
  ) => void;
  setMessage: (text: string) => void;
  canvasPoint: (clientX: number, clientY: number) => Point;
}) {
  return {
    move(event: globalThis.PointerEvent) {
      const data = deps.dataGesture.current,
        link = deps.linkGesture.current,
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
        deps.setCanvasSelection([]);
        deps.setSelected(link.source);
        deps.setTerm(undefined);
        deps.setOverlay("none");
      }
      gesture.moved = true;
      deps.suppressCanvasClick.current = true;
      deps.linkPreviewFrame.schedule({
        pointerId: event.pointerId,
        clientX: event.clientX,
        clientY: event.clientY,
      });
    },
    up(event: globalThis.PointerEvent) {
      const dg = deps.dataGesture.current;
      if (dg && dg.pointer !== event.pointerId) return;
      if (dg) deps.linkPreviewFrame.cancel();
      deps.dataGesture.current = undefined;
      if (dg?.moved) {
        deps.setDataDrag(undefined);
        deps.suppressCanvasClick.current = true;
        const target = findLinkTargetAt(event.clientX, event.clientY)?.region;
        if (target && deps.accepted.kinds[target] === "equation")
          deps.openDataReview(
            dg.dataset,
            dg.columns,
            deps.dataSelection?.dataset === dg.dataset
              ? deps.dataSelection.rows
              : [],
            target,
          );
        else
          deps.setMessage(
            "Drop selected columns onto a mathematical relationship.",
          );
        return;
      }
      const g = deps.linkGesture.current;
      if (g && g.pointer !== event.pointerId) return;
      if (g) deps.linkPreviewFrame.cancel();
      deps.linkGesture.current = undefined;
      if (!g?.moved) return;
      deps.suppressCanvasClick.current = true;
      const target = findLinkTargetAt(event.clientX, event.clientY);
      deps.setLinkDrag(undefined);
      if (target?.region === g.source) return;
      deps.setLinkMenu({
        source: g.source,
        at: deps.canvasPoint(event.clientX, event.clientY),
        mode: target ? "review" : "actions",
        target,
      });
    },
    cancel(event: Event) {
      const gesture = deps.dataGesture.current || deps.linkGesture.current;
      if (
        gesture &&
        "pointerId" in event &&
        event.pointerId !== gesture.pointer
      )
        return;
      deps.linkPreviewFrame.cancel();
      deps.dataGesture.current = undefined;
      deps.setDataDrag(undefined);
      deps.linkGesture.current = undefined;
      deps.setLinkDrag(undefined);
    },
  };
}

export function createFileShortcutHandler(deps: {
  lensId: string | undefined;
  presenting: boolean;
  actionMenu: unknown;
  saveWorkspaceFile: () => Promise<void>;
  pickWorkspace: () => Promise<void>;
}) {
  return (event: KeyboardEvent) => {
    if (
      deps.lensId ||
      deps.presenting ||
      isDialogEvent(event) ||
      deps.actionMenu
    )
      return;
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
        if (event.key.toLowerCase() === "s") void deps.saveWorkspaceFile();
        else void deps.pickWorkspace();
      }
    }
  };
}

export function createCanvasKeyHandler(deps: {
  actionMenu: unknown;
  xrayAvailable: boolean;
  xray: { temporary: boolean; initial?: string } | undefined;
  setXray: Dispatch<
    SetStateAction<{ temporary: boolean; initial?: string } | undefined>
  >;
  xrayKey: boolean;
  actionPointer: RefObject<Point | undefined>;
  canvas: RefObject<HTMLDivElement | null>;
  canvasSelection: string[];
  setCanvasSelection: Dispatch<SetStateAction<string[]>>;
  viewSelection: string | undefined;
  selected: string | undefined;
  setSelected: Dispatch<SetStateAction<string | undefined>>;
  selectedId: string | undefined;
  dashboard: string[] | undefined;
  shortcutPreferences: ReturnType<typeof useShortcutPreferences>;
  performShortcut: (action: ShortcutAction) => void;
  fitObjectId: (element: Element) => string | undefined;
  overlaps: ReturnType<typeof useCanvasOverlaps>;
  actionTarget: (element: Element) => string | undefined;
  actionDetail: (
    element: Element,
    owner?: string,
  ) => CommandSelection | undefined;
  setSelectionDetail: Dispatch<SetStateAction<CommandSelection | undefined>>;
  openActionMenu: (
    x: number,
    y: number,
    target?: string,
    mode?: "pie" | "context",
    held?: boolean,
  ) => void;
  paletteOpen: (kind: "slash" | "search") => void;
  editing: string | undefined;
  palette: "slash" | "search" | undefined;
  setPalette: Dispatch<SetStateAction<"slash" | "search" | undefined>>;
  presenting: boolean;
  setCanvasLens: Dispatch<SetStateAction<CanvasLens>>;
  setShowMinimap: Dispatch<SetStateAction<boolean>>;
  navigation: ReturnType<typeof useCanvasNavigation>;
  duplicateSelected: () => void;
  gestureActive: boolean;
  marqueeGesture: RefObject<
    { pointerId: number; previous: string[] } | undefined
  >;
  marqueeFrame: { cancel: () => void };
  setMarquee: Dispatch<SetStateAction<boolean>>;
  spatial: ReturnType<typeof useCanvasScene>;
  deleteSelected: () => void;
  nudgeSelection: (delta: Point) => void;
  concept: string | undefined;
  setConcept: Dispatch<SetStateAction<string | undefined>>;
  referenceEditor: string | undefined;
  history: boolean;
  setHistory: Dispatch<SetStateAction<boolean>>;
  systemActive: boolean;
  exploration: unknown;
  dataReview: unknown;
  setDataReview: Dispatch<SetStateAction<DataReviewState | undefined>>;
  dataDrag: unknown;
  setDataDrag: Dispatch<
    SetStateAction<{ start: Point; end: Point; target?: string } | undefined>
  >;
  dataSelection: unknown;
  setDataSelection: Dispatch<SetStateAction<DataSelection | undefined>>;
  dataGesture: RefObject<unknown>;
  linkGesture: RefObject<unknown>;
  linkDrag: unknown;
  setLinkDrag: Dispatch<
    SetStateAction<
      | { source: string; start: Point; end: Point; target?: LinkTarget }
      | undefined
    >
  >;
  linkMenu: unknown;
  setLinkMenu: Dispatch<SetStateAction<LinkMenuState | undefined>>;
  linkPreviewFrame: { cancel: () => void };
  suppressCanvasClick: RefObject<boolean>;
  fresh: (at?: Point, text?: string) => void;
  writingPoint: () => Point;
  session: RegionSession;
  relationshipNav: ReturnType<typeof useRelationshipNavigation>;
  reviewMode: boolean;
  setReviewMode: Dispatch<SetStateAction<boolean>>;
  linked: unknown;
  setCanvasLink: Dispatch<SetStateAction<CanvasLink | undefined>>;
  liveTrial: unknown;
  setLiveTrial: Dispatch<
    SetStateAction<
      { source: string; inputs: Record<string, number> } | undefined
    >
  >;
  causalTarget: string | undefined;
  setCausalTarget: Dispatch<SetStateAction<string | undefined>>;
  jointSolverOpen: boolean;
  setJointSolverOpen: Dispatch<SetStateAction<boolean>>;
  inspectorOpen: boolean;
  setInspectorOpen: Dispatch<SetStateAction<boolean>>;
  setInspectorTab: Dispatch<SetStateAction<InspectorTab>>;
  setInspectorFocusId: Dispatch<SetStateAction<string | undefined>>;
  term: string | undefined;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  valueTrace: unknown;
  closeValueTrace: () => void;
  trialState: (TrialDisplay & { input: string; output?: string }) | undefined;
  setTrialDisplay: Dispatch<SetStateAction<TrialDisplay | undefined>>;
  shelfBack: (() => void) | undefined;
  revertExploration: () => void;
  artifactFocus: ArtifactFocus | undefined;
  setArtifactFocus: Dispatch<SetStateAction<ArtifactFocus | undefined>>;
  trialsExpand: boolean;
  overlay: "none" | "dependencies" | "requirements";
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  page: Page;
  hierarchy: ReturnType<typeof useModels>;
  begin: (id: string, span?: { start: number; end: number }) => void;
  places: Record<string, Point>;
}) {
  return (event: KeyboardEvent) => {
    // Trace has no private edit history: configured workspace shortcuts (in
    // particular Undo) still apply, but object keys like Delete must not.
    const inTrace =
      event.target instanceof Element &&
      !!event.target.closest(".er-trace-tray");
    const target = event.target instanceof Element ? event.target : null;
    if (!target || deps.actionMenu) return;
    if (
      deps.xrayAvailable &&
      !event.defaultPrevented &&
      !event.isComposing &&
      !isDialogEvent(event) &&
      !target.closest(
        "input,textarea,select,[contenteditable=true],[role=menu],.mw-area:not([data-editor=canvas])",
      )
    ) {
      if (event.key === "Escape" && deps.xray) {
        event.preventDefault();
        deps.setXray(undefined);
        return;
      }
      if (
        event.key === "F8" &&
        deps.xrayKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.shiftKey
      ) {
        event.preventDefault();
        if (!event.repeat && !deps.xray) {
          const at = deps.actionPointer.current;
          const hit = at && document.elementFromPoint(at.x, at.y);
          const pointed =
            hit && deps.canvas.current?.contains(hit)
              ? xrayTarget(hit)
              : undefined;
          deps.setXray({
            temporary: true,
            initial:
              pointed ??
              deps.canvasSelection[0] ??
              deps.viewSelection ??
              deps.selected,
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
      deps.dashboard &&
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
    const shortcut = deps.shortcutPreferences.resolve(event);
    if (shortcut && !(deps.dashboard && shortcut === "canvas.fit")) {
      event.preventDefault();
      deps.performShortcut(shortcut);
      return;
    }
    if (inTrace || deps.dashboard) return;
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
      const rect = deps.canvas.current?.getBoundingClientRect();
      if (rect) {
        const focusedObject = deps.fitObjectId(target);
        const point = (event.code !== "Space" &&
          focusedObject &&
          deps.overlaps.keyboardPoint(focusedObject)) ||
          deps.actionPointer.current || {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          };
        const hit = document.elementFromPoint(point.x, point.y);
        if (hit && deps.actionTarget(hit))
          deps.setSelectionDetail(
            deps.actionDetail(hit, deps.actionTarget(hit)),
          );
        deps.openActionMenu(
          point.x,
          point.y,
          (hit && deps.actionTarget(hit)) || deps.selected,
          event.code === "Space" ? "pie" : "context",
          event.code === "Space",
        );
      }
      return;
    }
    if (!active && event.key === "Escape" && deps.overlaps.picked) {
      deps.overlaps.clear();
      return;
    }
    // Editor-specific search stays fixed; only canvas bindings are configurable.
    if (
      active &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "k"
    ) {
      event.preventDefault();
      deps.paletteOpen("search");
      return;
    }
    // Tactical Lens (Alt+1..4 or bare 1..4 when a card is selected) & Minimap (Alt+M / M).
    if (
      !deps.editing &&
      !deps.palette &&
      !deps.presenting &&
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
      const allowBare = !!(deps.selected || deps.canvasSelection.length);
      if (lensMap[digit] && (event.altKey || allowBare)) {
        event.preventDefault();
        deps.setCanvasLens(lensMap[digit]);
        return;
      }
      if (
        (event.key === "m" || event.key === "M" || event.code === "KeyM") &&
        (event.altKey || allowBare)
      ) {
        event.preventDefault();
        deps.setShowMinimap((prev) => !prev);
        return;
      }
    }
    if (active || deps.navigation.hand) return;
    if (
      deps.canvasSelection.length &&
      !event.altKey &&
      !event.defaultPrevented
    ) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
        event.preventDefault();
        deps.duplicateSelected();
        return;
      }
      if (
        deleteKey &&
        !deps.editing &&
        !deps.gestureActive &&
        !deps.marqueeGesture.current &&
        !deps.spatial.moving()
      ) {
        event.preventDefault();
        if (!event.repeat) deps.deleteSelected();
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
        deps.nudgeSelection({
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
    const canAuthor =
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.isComposing &&
      !event.defaultPrevented &&
      !(event.target as HTMLElement).closest(
        "button,a,summary,[role=button]",
      ) &&
      !deps.editing &&
      !deps.palette &&
      !deps.presenting &&
      !deps.reviewMode &&
      !deps.concept &&
      !deps.referenceEditor &&
      !deps.history &&
      !deps.systemActive &&
      !deps.exploration &&
      !deps.dataReview &&
      !deps.linkMenu &&
      !deps.navigation.className;
    if (
      canAuthor &&
      event.key.length === 1 &&
      event.key !== " " &&
      event.key !== "/" &&
      !deps.selected &&
      !deps.canvasSelection.length
    ) {
      event.preventDefault();
      deps.fresh(deps.writingPoint(), event.key);
      return;
    }
    if (canAuthor && event.key === "/") {
      event.preventDefault();
      deps.paletteOpen("slash");
      return;
    }
    if (event.key === "Escape" && !event.defaultPrevented) {
      if (deps.session.foundation.preview()) {
        deps.session.cancelPreview();
        return;
      }
      if (deps.relationshipNav.focus) {
        event.preventDefault();
        deps.relationshipNav.restore();
        return;
      }
      if (deps.relationshipNav.trace) {
        deps.relationshipNav.setTrace(false);
        return;
      }
      if (
        deps.dataGesture.current ||
        (!deps.linkGesture.current &&
          (deps.dataReview || deps.dataDrag || deps.dataSelection))
      ) {
        deps.linkPreviewFrame.cancel();
        deps.dataGesture.current = undefined;
        deps.setDataDrag(undefined);
        deps.setDataReview(undefined);
        deps.setDataSelection(undefined);
        deps.suppressCanvasClick.current = true;
        return;
      }
      if (deps.linkGesture.current || deps.linkDrag || deps.linkMenu) {
        deps.linkPreviewFrame.cancel();
        deps.linkGesture.current = undefined;
        deps.setLinkDrag(undefined);
        deps.setLinkMenu(undefined);
        deps.suppressCanvasClick.current = true;
        return;
      }
      if (
        deps.spatial.focus &&
        !deps.exploration &&
        !deps.palette &&
        !deps.term
      ) {
        deps.spatial.restoreFocus();
        return;
      }
      if (deps.marqueeGesture.current) {
        deps.marqueeFrame.cancel();
        const gesture = deps.marqueeGesture.current;
        deps.setCanvasSelection(gesture.previous);
        deps.marqueeGesture.current = undefined;
        deps.setMarquee(false);
        deps.suppressCanvasClick.current = true;
        if (deps.canvas.current?.hasPointerCapture(gesture.pointerId))
          deps.canvas.current.releasePointerCapture(gesture.pointerId);
        return;
      }
      if (deps.reviewMode && !deps.palette && !deps.term && !active) {
        event.preventDefault();
        deps.setReviewMode(false);
        return;
      }
      if (
        (deps.linked ||
          deps.liveTrial ||
          deps.causalTarget ||
          deps.jointSolverOpen ||
          deps.inspectorOpen) &&
        !deps.palette &&
        !deps.term &&
        !active
      ) {
        event.preventDefault();
        deps.setCanvasLink(undefined);
        deps.setLiveTrial(undefined);
        deps.setCausalTarget(undefined);
        deps.setJointSolverOpen(false);
        deps.setInspectorOpen(false);
        deps.setInspectorTab("selection");
        deps.setInspectorFocusId(undefined);
        return;
      }
      if (deps.valueTrace && !deps.exploration && !deps.palette) {
        deps.closeValueTrace();
        return;
      }
      if (deps.canvasSelection.length) {
        deps.setCanvasSelection([]);
        deps.setSelected(undefined);
        return;
      }
      if (deps.exploration) {
        if (deps.trialState?.view === "Target")
          deps.setTrialDisplay({
            ...deps.trialState,
            view: "Plot",
            target: undefined,
          });
        else if (deps.shelfBack) deps.shelfBack();
        else deps.revertExploration();
        return;
      }
      if (deps.artifactFocus) {
        deps.setArtifactFocus(undefined);
        return;
      }
      if (deps.palette) deps.setPalette(undefined);
      else if (deps.term) deps.setTerm(undefined);
      else if (deps.trialsExpand && deps.overlay !== "none")
        deps.setOverlay("none");
      else if (deps.concept) deps.setConcept(undefined);
      else if (deps.history) deps.setHistory(false);
      else deps.setSelected(undefined);
    }
    if (canAuthor && event.key === "Enter") {
      event.preventDefault();
      if (
        deps.selected &&
        deps.page.models?.some((model) => model.id === deps.selected)
      )
        deps.hierarchy.go(deps.selected);
      else if (deps.selectedId || deps.selected)
        deps.begin(deps.selectedId || deps.selected!);
      else deps.fresh();
    }
    if (
      ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.isComposing &&
      !event.defaultPrevented &&
      !deps.systemActive &&
      deps.selected &&
      deps.places[deps.selected]
    ) {
      event.preventDefault();
      const point = deps.places[deps.selected],
        step = event.shiftKey ? 20 : 5;
      deps.session.move(deps.selected, {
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
}

export function createAgentCanvasPort(deps: {
  session: RegionSession;
  page: Page;
  acceptedDocument: RegionSession["document"];
  workspaceEdits: WorkspaceEdits;
  exploration: ReturnType<typeof useCanvasExploration>["exploration"];
  variation: ReturnType<typeof useCanvasExploration>["variation"];
  gestureActive: boolean;
  spatial: ReturnType<typeof useCanvasScene>;
  dashboard: string[] | undefined;
  reviewHost: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLDivElement | null>;
  setTrialDisplay: Dispatch<SetStateAction<TrialDisplay | undefined>>;
  setSelectionDetail: Dispatch<SetStateAction<CommandSelection | undefined>>;
  startVariation: ReturnType<typeof useCanvasExploration>["startVariation"];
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
  shelf: ReturnType<typeof useCandidateShelf>;
  pullAttention: RefObject<TrialTargetRequest | undefined>;
  snapshot: unknown;
  liveAttention: RefObject<LiveAttention | undefined>;
  liveVersion: RegionSession["document"] | undefined;
  searchAttention: () => LiveAttention | undefined;
  theme: CanvasTheme;
  comparingBaseline: boolean;
  focusWorkspace: boolean;
  designPanel: boolean;
  trialState: (TrialDisplay & { input: string; output?: string }) | undefined;
  canvasSelection: string[];
  areaSelection: string | undefined;
  selected: string | undefined;
  selectedId: string | undefined;
  tabViews: ReturnType<typeof useCanvasTabs>;
  agentPreview: Page | null | undefined;
  pair: DesignPair | undefined;
  zoom: number;
  canvasLens: CanvasLens;
  showMinimap: boolean;
  density: ReturnType<typeof useWorksheetDensity>;
  presenting: boolean;
  inspectorId: string | undefined;
  lensId: string | undefined;
  lensView: RefObject<{ id: string; direction: string } | null>;
  overlay: "none" | "dependencies" | "requirements";
  expansionId: string | undefined;
  hierarchy: ReturnType<typeof useModels>;
  assistantPoint: Point;
  navigation: ReturnType<typeof useCanvasNavigation>;
}): AssistantCanvasPort {
  return {
    startExploration: (offer) => {
      if (
        deps.session.document.id !== offer.documentId ||
        deps.session.state.active !== offer.contextId
      )
        return "The worksheet changed. Ask for a fresh exploration.";
      if (
        deps.workspaceEdits.read().editing ||
        deps.exploration ||
        deps.gestureActive ||
        deps.spatial.moving() ||
        deps.session.foundation.preview()
      )
        return "Finish or cancel the current edit or preview first.";
      const id = CSS.escape(offer.input);
      const root = deps.dashboard
        ? deps.reviewHost.current?.querySelector(".canvas-dashboard-pane")
        : deps.canvas.current;
      const anchor =
        root?.querySelector(
          `[data-quantity-id="${id}"],[data-region-id="${id}"] .er-number`,
        ) ?? undefined;
      const { range, unit } = explorationRange(deps.page, offer);
      const others = offer.trial?.others?.map((o) => {
        const { range, unit } = explorationRange(deps.page, o);
        return {
          input: o.input,
          value: unit.toBase(o.value),
          range,
          focusRange: true,
          reference:
            o.reference === undefined ? undefined : unit.toBase(o.reference),
        };
      });
      deps.setTrialDisplay({
        input: offer.input,
        output: offer.response?.output,
      });
      deps.setSelectionDetail(undefined);
      deps.startVariation(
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
        deps.assistantPresentation.floating ||
        deps.assistantPresentation.readingExpanded
      )
        deps.setAssistantPresentation((value) => ({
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
      ...(deps.shelf.target.current
        ? "goals" in deps.shelf.target.current
          ? {
              jointTarget: deps.shelf.findingTradeoffs.current
                ? { ...deps.shelf.target.current, tradeoffs: true }
                : deps.shelf.target.current,
            }
          : { trialTarget: deps.shelf.target.current }
        : deps.pullAttention.current && deps.snapshot
          ? { trialTarget: deps.pullAttention.current }
          : {}),
      ...(deps.shelf.boundary.current
        ? {
            jointBoundary: deps.shelf.boundary.current.request,
            ...(deps.shelf.boundary.current.point
              ? { boundaryPoint: deps.shelf.boundary.current.point }
              : {}),
          }
        : {}),
      ...(deps.shelf.sensitivity.current
        ? { jointSensitivity: deps.shelf.sensitivity.current }
        : {}),
      ...(deps.liveAttention.current &&
      deps.liveVersion === deps.acceptedDocument
        ? { liveDesign: deps.liveAttention.current }
        : deps.searchAttention()
          ? { liveDesign: deps.searchAttention() }
          : {}),
      ...(deps.shelf.attention
        ? {
            candidateShelf: {
              ...deps.shelf.attention,
              ...(deps.shelf.crossover.current
                ? {
                    crossover: deps.shelf.crossover.current.request,
                    crossoverValue: deps.shelf.crossover.current.value,
                    crossoverY: deps.shelf.crossover.current.y,
                  }
                : {}),
              ...(!deps.shelf.view.library && deps.shelf.assumptions.current
                ? { assumptionDiscovery: deps.shelf.assumptions.current }
                : {}),
              ...(!deps.shelf.view.library && deps.shelf.robustRequest.current
                ? { robustSearch: deps.shelf.robustRequest.current }
                : {}),
              ...(!deps.shelf.view.library && deps.shelf.robustness.current
                ? { robustness: deps.shelf.robustness.current }
                : {}),
            },
          }
        : {}),
      theme: deps.theme,
      ...(deps.comparingBaseline && {
        comparingBaseline: deps.comparingBaseline,
      }),
      workspaceStyle: deps.focusWorkspace ? "focus" : "standard",
      ...(deps.variation && deps.exploration
        ? {
            exploration: activeExploration(
              deps.page,
              deps.exploration.input,
              deps.exploration.value,
              deps.variation.range,
              deps.designPanel
                ? {
                    ...deps.trialState,
                    reference: deps.variation.reference,
                    others: deps.variation.others,
                  }
                : undefined,
            ),
          }
        : {}),
      selection: [
        ...new Set(
          (deps.canvasSelection.length
            ? deps.canvasSelection
            : [deps.areaSelection || deps.selected || deps.selectedId]
          ).filter((id): id is string => !!id),
        ),
      ],
      tabs: {
        active: deps.tabViews.tabs.active,
        compare: deps.tabViews.tabs.compare,
        items: deps.tabViews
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
                      deps.page.models?.some((m) => m.id === key),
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
          deps.agentPreview === undefined
            ? (deps.pair ?? null)
            : deps.agentPreview
              ? "proposal"
              : null,
        zoomBand: zoomBand(deps.zoom),
        canvasLens: deps.canvasLens,
        minimap: deps.showMinimap,
        density: deps.density.density,
        mode: deps.presenting
          ? "present"
          : deps.focusWorkspace
            ? "explore"
            : "worksheet",
        inspector: deps.inspectorId ?? null,
        relationshipLens: deps.lensId ? deps.lensView.current : null,
        overlay: deps.overlay,
        dependencyRoot:
          deps.overlay === "dependencies"
            ? (deps.selectedId ?? deps.expansionId ?? null)
            : null,
        detailOverrides: deps.hierarchy.detail,
      },
      point: deps.assistantPoint,
      scope: deps.hierarchy.scope,
      viewport: {
        scroll: canvasScroll(deps.canvas.current),
        zoom: canvasZoom(deps.canvas.current, deps.zoom),
        zoomSpeed: deps.navigation.zoomSpeed,
        width: deps.canvas.current?.clientWidth,
        height: deps.canvas.current?.clientHeight,
      },
      frames: deps.spatial.frames,
    }),
    capture: async (args) => {
      if (deps.dashboard)
        throw Error(
          "Dashboard capture is unavailable. Use inspect_canvas with the active tab ID in tabIds to inspect models and connections.",
        );
      const root = deps.canvas.current;
      if (!root) throw Error("Canvas is not visible");
      const expected = deps.session.document;
      const image = await captureAssistantCanvas(
        root,
        deps.zoom,
        expected.id,
        args,
      );
      if (deps.session.document !== expected)
        throw Error("Canvas changed during capture; inspect it again");
      return image;
    },
  };
}

export function createSystemInputWriter(
  session: RegionSession,
  page: Page,
  artifacts: Artifact[],
): (id: string, value: string) => string | undefined {
  return (id, value) => {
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
}

export function createBranchForAction(deps: {
  exploration: unknown;
  page: Page;
  accepted: ReturnType<typeof project>;
  session: RegionSession;
  artifactMode: boolean;
  quiet: boolean;
  setComparison: Dispatch<
    SetStateAction<
      { context: string; output: string; input?: string } | undefined
    >
  >;
  setCompare: Dispatch<SetStateAction<boolean>>;
  setOverlay: Dispatch<
    SetStateAction<"none" | "dependencies" | "requirements">
  >;
  setPalette: Dispatch<SetStateAction<"slash" | "search" | undefined>>;
  setTerm: Dispatch<SetStateAction<string | undefined>>;
  setMessage: (text: string) => void;
}) {
  return (focus?: string) => {
    if (deps.exploration) {
      deps.setMessage(
        "Accept or revert the preview before creating an alternative.",
      );
      return;
    }
    if (
      !deps.page.regions.some(
        (r) =>
          deps.accepted.kinds[r.id] === "quantity" &&
          !deps.accepted.errors.has(r.id),
      )
    ) {
      deps.setMessage(
        "Define an assigned quantity before trying an alternative.",
      );
      return;
    }
    const output =
      focus && deps.accepted.kinds[focus] === "equation"
        ? focus
        : responseFor(deps.page, focus || "")?.output ||
          deps.page.regions.find(
            (r) => deps.accepted.kinds[r.id] === "equation",
          )?.id;
    const context = deps.session.atomic((staged) => {
      const context = staged.branch();
      if (output && deps.artifactMode)
        staged.setArtifacts((items) =>
          items.map((item) =>
            item.output === output
              ? { ...item, compareContext: deps.page.active, comparing: true }
              : item,
          ),
        );
      return context;
    });
    const input =
      focus && deps.accepted.kinds[focus] === "quantity"
        ? focus
        : output && responseFor(deps.page, output)?.input;
    if (output)
      deps.setComparison({ context, output, input: input || undefined });
    deps.setCompare(!deps.quiet);
    deps.setOverlay("none");
    deps.setPalette(undefined);
    deps.setTerm(undefined);
    deps.setMessage("");
  };
}

export function createLiveDesignActions(deps: {
  session: RegionSession;
  page: Page;
  p: ReturnType<typeof project>;
  acceptedDocument: RegionSession["document"];
  exploration: unknown;
  beforeModelAction: () => boolean;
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
  openExplorer: Dispatch<
    SetStateAction<
      | {
          page: Page;
          version: RegionSession["document"];
          source?: string;
          selection: string[];
        }
      | undefined
    >
  >;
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
  selectedPlotId: string | undefined;
  selectedId: string | undefined;
  canvasSelection: string[];
  setMessage: (text: string) => void;
}) {
  const openLiveDesign = (id?: string, source?: string, branchId?: string) => {
    if (
      deps.exploration ||
      !deps.beforeModelAction() ||
      deps.session.document !== deps.acceptedDocument
    ) {
      deps.setMessage(
        "Finish the current edit or trial before opening live design.",
      );
      return;
    }
    if (source) {
      try {
        const draft = liveDesignSource(deps.page, source);
        deps.setLive({
          page: deps.page,
          version: deps.acceptedDocument,
          initial: source,
          draft,
        });
      } catch (e) {
        deps.setMessage((e as Error).message);
      }
      return;
    }
    const initial =
      deps.page.problems?.find((p) => p.id === id)?.id ??
      lastStudy(deps.page) ??
      deps.page.problems?.at(-1)?.id;
    if (initial)
      deps.setLive({
        page: deps.page,
        version: deps.acceptedDocument,
        initial,
        ...(branchId && { branchId }),
      });
    else deps.setLive(undefined);
  };

  const guardLiveDesign = () => {
    if (
      !deps.live ||
      deps.session.document !== deps.live.version ||
      deps.session.state !== deps.live.page ||
      deps.exploration ||
      !deps.beforeModelAction() ||
      deps.session.document !== deps.live.version ||
      deps.session.state !== deps.live.page
    )
      throw Error("Finish any edit or trial and reload this study.");
  };

  const exploreDesigns = () => {
    if (
      deps.exploration ||
      !deps.beforeModelAction() ||
      deps.session.document !== deps.acceptedDocument
    ) {
      deps.setMessage(
        "Finish the current edit or trial before exploring designs.",
      );
      return;
    }
    deps.openExplorer({
      page: deps.page,
      version: deps.acceptedDocument,
      source: deps.selectedPlotId ?? deps.selectedId ?? undefined,
      selection: deps.canvasSelection.filter((id) => deps.p.statements.has(id)),
    });
  };

  const investigate = (id: string) => {
    if (
      !deps.beforeModelAction() ||
      deps.session.document !== deps.acceptedDocument ||
      deps.exploration
    ) {
      deps.setMessage(
        "Finish the current edit or exploration before investigating.",
      );
      return;
    }
    deps.openStudy({ id, page: deps.page, version: deps.acceptedDocument });
  };

  return { openLiveDesign, guardLiveDesign, exploreDesigns, investigate };
}

export function createOutcomeTrialBuilder(deps: {
  trialsScrub: boolean;
  editing: string | undefined;
  measurementTrial: boolean;
  gestureActive: boolean;
  exploration: unknown;
  snapshot: ReturnType<typeof useCanvasExploration>["snapshot"];
  acceptedDocument: RegionSession["document"];
  comparingBaseline: boolean;
  variation: ReturnType<typeof useCanvasExploration>["variation"];
  workspaceEdits: WorkspaceEdits;
  spatial: ReturnType<typeof useCanvasScene>;
  session: RegionSession;
  trialFromProbe: ReturnType<typeof useCanvasExploration>["trialFromProbe"];
  trialDisplay: TrialDisplay | undefined;
  trialState: (TrialDisplay & { input: string; output?: string }) | undefined;
  setTrialDisplay: Dispatch<SetStateAction<TrialDisplay | undefined>>;
  designPanel: boolean;
  canvas: RefObject<HTMLDivElement | null>;
  resumeTrial: ReturnType<typeof useCanvasExploration>["resumeTrial"];
  revertExploration: ReturnType<
    typeof useCanvasExploration
  >["revertExploration"];
}): (driver: string) => OutcomeTrial | undefined {
  return (driver) => {
    if (
      !deps.trialsScrub ||
      deps.editing ||
      deps.measurementTrial ||
      deps.gestureActive ||
      (deps.exploration && !deps.snapshot)
    )
      return;
    return {
      version: deps.acceptedDocument,
      active: !!deps.snapshot,
      comparing: deps.comparingBaseline,
      range:
        deps.variation?.input === driver
          ? deps.variation.range
          : deps.variation?.others?.find((a) => a.input === driver)?.range,
      preview: ({ input, output, low, high }, value, anchor, moving) => {
        if (
          deps.workspaceEdits.read().editing ||
          deps.spatial.moving() ||
          deps.session.foundation.preview()
        )
          throw Error("Finish the current edit before trying a result.");
        deps.trialFromProbe([{ input, value }], { low, high, anchor });
        deps.setTrialDisplay({
          input,
          output,
          referenceId: deps.trialState?.referenceId,
          origin: deps.trialState?.origin ?? "plot",
          minimized: moving && (!deps.snapshot || deps.trialState?.minimized),
        });
        // Opening the trial can shrink the canvas. Keep the grip in place
        // through release and reveal the plot if its right edge was clipped.
        if (
          !moving &&
          (deps.designPanel ||
            (deps.variation && deps.variation.input !== input))
        ) {
          requestAnimationFrame(() => {
            const frame = deps.canvas.current;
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
        if (deps.session.document !== deps.acceptedDocument) return;
        if (deps.snapshot) deps.resumeTrial(deps.snapshot);
        else deps.revertExploration();
        deps.setTrialDisplay(deps.trialDisplay);
      },
    };
  };
}
