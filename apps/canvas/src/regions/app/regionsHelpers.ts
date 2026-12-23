import { quantityLiteral } from "../../notebook/math";
import { makeArtifact, type Artifact } from "../artifacts";
import type { CanvasTool } from "../canvasScene";
import {
  RegionSession,
  ancestors,
  project,
  type ConnectionEdit,
  type Page,
  type Point,
} from "../document";
import { connectionChoices, planConnection } from "../linking";
import { freeRegionPosition, regionAdvance } from "../pageLayout";
import type { BranchPeel } from "../renderers/CanvasSpatialHud";
import type { DataSelection } from "../renderers/DatasetViews";
import type { CanvasLink } from "../renderers/LinkedProbe";
import { responseQuantity, sameResponseUnits } from "../responsePlot";
import { frameBounds, type CanvasFrame, type CanvasRect } from "../selection";
import { placeInvestigation } from "../systemPresentation";
import { createUnifiedEvaluator } from "../unifiedSystem";
import { affectedRows } from "../worksheetProjection";

export type LinkTarget = {
  region?: string;
  artifact?: string;
  view?: string;
  symbol?: string;
  unsupported?: string;
};

export type LinkReview = {
  label: string;
  edit?: ConnectionEdit;
  artifact?: Artifact;
  error?: string;
};

export type LinkMenuState = {
  source: string;
  at: Point;
  mode: "actions" | "inspect" | "review" | "choose" | "plot";
  target?: LinkTarget;
};

export type SystemHealth = {
  /** Some checks used an approximation of a slow model. */
  approximate?: boolean;
  total: number;
  passed: number;
  failing: number;
  pass: boolean;
};

export type ClosureCandidate = {
  inputId: string;
  targetId: string;
  inputName: string;
  targetName: string;
};

export type GestureHint = {
  text: string;
  active?: boolean;
};

export const noSelection: readonly string[] = Object.freeze([]);

export const CSV_BACKUP_NOTE =
  "Keep the original CSV files with this workspace. Local tables need Refresh in a different browser.";

export const FILE_LINK_NOTICES = {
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
} as const;

export function downloadJson(blob: Blob, filename: string) {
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

export function fitSystemZoom() {
  return Math.max(
    0.35,
    Math.min(
      1,
      (window.innerWidth - 80) / 1680,
      (window.innerHeight - 130) / 900,
    ),
  );
}

export function computeFlowPlaces(
  basePlaces: Record<string, Point>,
  dataSelection: DataSelection | undefined,
  page: Page,
  editing: string | undefined,
): Record<string, Point> {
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
}

export function computeAttachmentAt({
  anchor,
  attachmentManual,
  expansionId,
  inlineAttachment,
  page,
  basePlaces,
}: {
  anchor: Point | "" | undefined;
  attachmentManual: Point | undefined | false;
  expansionId: string | undefined;
  inlineAttachment: boolean;
  page: Page;
  basePlaces: Record<string, Point>;
}): Point {
  if (!anchor) return { x: 110, y: 110 };
  if (attachmentManual) return attachmentManual;
  return {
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
  };
}

export function computeEffectivePlaces({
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
  step,
}: {
  flowPlaces: Record<string, Point>;
  inlineAttachment: boolean;
  page: Page;
  basePlaces: Record<string, Point>;
  anchor: Point | "" | undefined;
  attachmentAnchor: string | undefined;
  attachmentHeight: number;
  expansionId: string | undefined;
  focusedInput: string | undefined;
  artifactMode: boolean;
  artifactFrames: readonly { at: Point; width: number; height: number }[];
  regionHeights: Record<string, number>;
  step: number;
}): Record<string, Point> {
  const places = { ...flowPlaces };
  if (inlineAttachment && anchor) {
    for (const region of page.regions)
      if (
        region.id !== attachmentAnchor &&
        !page.layout[region.id] &&
        basePlaces[region.id].y > anchor.y
      )
        places[region.id] = {
          ...places[region.id],
          y: places[region.id].y + attachmentHeight + (expansionId ? 100 : 25),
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
          height: regionAdvance(r.text, regionHeights[r.id], step) - 16,
        })),
    ];
    let nextY = page.origin.y;
    for (const r of page.regions) {
      if (page.layout[r.id]) continue;
      const height = regionAdvance(r.text, regionHeights[r.id], step);
      places[r.id] = freeRegionPosition(
        { ...places[r.id], y: Math.max(places[r.id].y, nextY) },
        height,
        occupied,
      );
      nextY = places[r.id].y + height;
    }
  }
  return places;
}

export function formatObjectLabel(
  id: string,
  page: Page,
  p: ReturnType<typeof project>,
  tools: readonly CanvasTool[],
  artifacts: readonly Artifact[],
): string {
  const region = page.regions.find((r) => r.id === id),
    tool = tools.find((t) => t.id === id),
    plot = page.plots.find((item) => item.id === id),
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
  return page.models?.find((m) => m.id === id)?.name || `View ${id.slice(-8)}`;
}

export function computeModelPlacement(
  frames: readonly CanvasFrame[],
  members: readonly string[],
  canonical: (id: string) => string,
  preferred?: Point,
): Point {
  const inside = new Set(members);
  const bounds = frameBounds(frames.filter((f) => inside.has(canonical(f.id))));
  const anchor = preferred ?? { x: bounds?.x ?? 120, y: bounds?.y ?? 140 };
  const obstacles = frames.filter((f) => !inside.has(canonical(f.id)));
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
}

export function computeDataRelationsState(
  page: Page,
  accepted: ReturnType<typeof project>,
  activeData: DataSelection | undefined,
) {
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
  return {
    scalarData,
    scalarDataIds,
    relatedData,
    dataSymbols,
    dataRelatedIds,
  };
}

export function computeInternalInvestigationPlacement(
  page: Page,
  hierarchyScope: string | undefined,
  places: Record<string, Point>,
  p: ReturnType<typeof project>,
  getFrame: (id: string) => CanvasFrame | undefined,
): Point {
  const internalRegions = (
    page.models?.find((m) => m.id === hierarchyScope)?.members || []
  ).flatMap((id) => {
    const region = page.regions.find((r) => r.id === id);
    if (!region) return [];
    const measured = getFrame(id);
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
  return placeInvestigation(internalOrigin, internalRegions, {
    width: 520,
    height: 520,
  });
}

export function computeCanvasSize({
  page,
  places,
  modelAt,
  artifactFrames,
  modelFrames,
  drawingBounds,
  tools,
  attachmentAnchor,
  attachmentAt,
  attachmentHeight,
  internalInvestigation,
  internalAt,
  canvasClientWidth,
  canvasClientHeight,
  zoom,
}: {
  page: Page;
  places: Record<string, Point>;
  modelAt: (id: string) => Point;
  artifactFrames: readonly { at: Point; width: number; height: number }[];
  modelFrames: readonly { x: number; y: number }[];
  drawingBounds: CanvasRect | undefined;
  tools: readonly CanvasTool[];
  attachmentAnchor: string | undefined;
  attachmentAt: Point;
  attachmentHeight: number;
  internalInvestigation: boolean;
  internalAt: Point;
  canvasClientWidth: number | undefined;
  canvasClientHeight: number | undefined;
  zoom: number;
}): { width: number; height: number } {
  const width =
    Math.max(
      1100,
      ...(page.models || []).map((m) => modelAt(m.id).x + 420),
      ...page.regions.map((r) => places[r.id].x + 550),
      ...page.plots.map((plot) => places[plot.id].x + plot.width + 70),
      ...(page.dataRelations || []).map((r) => places[r.id].x + 650),
      ...artifactFrames.map((a) => a.at.x + a.width + 70),
      ...modelFrames.map((v) => v.x + 560),
      drawingBounds ? drawingBounds.x + drawingBounds.width + 70 : 0,
      ...tools.map((t) => t.at.x + t.width + 70),
      ...(attachmentAnchor ? [attachmentAt.x + 650] : []),
      ...(internalInvestigation ? [internalAt.x + 560] : []),
    ) +
    (canvasClientWidth || 850) / zoom;
  const height =
    Math.max(
      850,
      ...(page.models || []).map((m) => modelAt(m.id).y + 650),
      ...page.regions.map((r) => places[r.id].y + 200),
      ...page.plots.map((plot) => places[plot.id].y + plot.height + 100),
      ...(page.dataRelations || []).map((r) => places[r.id].y + 600),
      ...artifactFrames.map((a) => a.at.y + a.height + 100),
      ...modelFrames.map((v) => v.y + 740),
      drawingBounds ? drawingBounds.y + drawingBounds.height + 70 : 0,
      ...tools.map((t) => t.at.y + t.height + 100),
      ...(attachmentAnchor ? [attachmentAt.y + attachmentHeight + 80] : []),
      ...(internalInvestigation ? [internalAt.y + 600] : []),
    ) +
    (canvasClientHeight || 800) / zoom;
  return { width, height };
}

export function findLinkTargetAt(x: number, y: number): LinkTarget | undefined {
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
        hit?.closest("[data-symbol]")?.getAttribute("data-symbol") || undefined,
    };
  return {
    unsupported:
      "This plot does not declare this linking interaction. Connect to its equation instead.",
  };
}

export function computeLinkReview(
  page: Page,
  accepted: ReturnType<typeof project>,
  artifacts: readonly Artifact[],
  linkingSource: string | undefined,
  linkingTarget: LinkTarget | undefined,
): LinkReview | undefined {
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
}

export function computeConnectionPreview(
  page: Page,
  sessionDocument: RegionSession["document"],
  artifacts: Artifact[],
  linkReview: LinkReview | undefined,
) {
  if (!linkReview?.edit) return;
  const draftSession = new RegionSession(
    page,
    () => [],
    sessionDocument,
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
}

export function computeConnectionNodes(
  page: Page,
  accepted: ReturnType<typeof project>,
  linkMenu: LinkMenuState | undefined,
): { id: string; relation: string }[] {
  if (linkMenu?.mode !== "inspect") return [];
  return [
    ...Object.values(accepted.bindings[linkMenu.source] || {}).map((id) => ({
      id,
      relation: "Input",
    })),
    ...page.regions
      .filter(
        (r) =>
          Object.values(accepted.bindings[r.id] || {}).includes(
            linkMenu.source,
          ) ||
          (!accepted.statements.has(r.id) &&
            Object.entries(page.links?.[r.id] || {}).some(
              ([name, id]) =>
                id === linkMenu.source && accepted.texts[r.id].includes(name),
            )),
      )
      .map((r) => ({
        id: r.id,
        relation:
          accepted.kinds[r.id] === "constraint" ? "Requirement" : "Used by",
      })),
  ].filter((v, i, all) => all.findIndex((w) => w.id === v.id) === i);
}

export function findRequestedLink(
  palette: "slash" | "search" | undefined,
  query: string,
  page: Page,
  accepted: ReturnType<typeof project>,
) {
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
}

export function computeSystemHealth(
  page: Page,
  liveTrialInputs: Record<string, number> | undefined,
): SystemHealth | null {
  if (!page.regions.length) return null;
  try {
    const ev = createUnifiedEvaluator(page, {
      includeGeometry: true,
      includeTransient: true,
      allScenarios: page.contexts.length > 1,
    }).evaluate(liveTrialInputs);
    if (ev.gates.length === 0) return null;
    return {
      total: ev.gates.length,
      passed: ev.gates.length - ev.violatedCount,
      failing: ev.violatedCount,
      pass: ev.pass,
      ...(ev.gates.some((g) => g.approximate) ? { approximate: true } : {}),
    };
  } catch {
    return null;
  }
}

export function computeLeaderRegion(
  probes: ReadonlyMap<string, CanvasLink>,
): string | undefined {
  let bestId: string | undefined;
  let bestVal = -Infinity;
  let goalKey: string | undefined;
  for (const [id, probe] of probes) {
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
}

export function computeClosureCandidate(
  canvasSelection: readonly string[],
  accepted: ReturnType<typeof project>,
): ClosureCandidate | undefined {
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
}

export function computeGestureHint({
  dashboard,
  systemActive,
  presenting,
  branchPeel,
  altHeld,
  hasSearchViews,
  searchesSelected,
  singleSearch,
  selected,
  probes,
  canvasSelectionCount,
}: {
  dashboard: unknown;
  systemActive: boolean;
  presenting: boolean;
  branchPeel: BranchPeel | undefined;
  altHeld: boolean;
  hasSearchViews: boolean;
  searchesSelected: boolean;
  singleSearch: unknown;
  selected: string | undefined;
  probes: ReadonlyMap<string, CanvasLink>;
  canvasSelectionCount: number;
}): GestureHint | undefined {
  if (dashboard || systemActive || presenting) return undefined;
  if (branchPeel)
    return {
      text: "Drop anywhere on canvas to fork independent branch · Esc cancels",
      active: true,
    };
  if (altHeld && hasSearchViews)
    return {
      text: "Alt held · Drag card header to peel branch · Hover another space to compare deltas",
      active: true,
    };
  if (searchesSelected)
    return {
      text: "Linked comparison active · Drag either probe to compare live · Esc unlink",
      active: true,
    };
  if (singleSearch || (selected && probes.has(selected)))
    return {
      text: "Drag probe · Drag right rail or T for target · Click red wall to inspect · Right-click / Space pie · Alt+Drag peel",
    };
  if (hasSearchViews)
    return {
      text: "Shift+A Add · Shift+Click two spaces to compare · Alt+Hover deltas · 1–4 lenses · M minimap",
    };
  if (selected || canvasSelectionCount)
    return {
      text: "Shift+Space radial pie · Right-click actions · Drag values to scrub",
    };
  return undefined;
}
