import {
  composeWorkspace,
  type LayoutItem,
  type LayoutRole,
} from "./composeWorkspace.ts";
import { positions, type Point, type RegionSession } from "./document.ts";
import { project } from "./worksheetProjection.ts";
import { modelParent, worksheetMemberId } from "./models.ts";
import { plotMath } from "./plotMath.ts";
import { plotOutputs } from "./responsePlot.ts";
import { drawings } from "./drawing.ts";
import { drawingGeometry } from "./drawingGeometry.ts";
import { MODEL_RENDERER } from "./foundationModels.ts";
import { ANALYSIS_RENDERER } from "./modelAnalysis.ts";
import { OPTIMIZATION_RENDERER } from "./modelOptimization.ts";
import type { CanvasFrame } from "./selection.ts";
import { calculationLayout } from "./canvasScene.ts";

export type WorkspacePlan = {
  scope?: string;
  width: number;
  items: (LayoutItem & { label: string; folded?: true })[];
  placements: Record<string, Point>;
};

/** The renderer is an optional source of measurements, never of document IDs
 * or permissions. New objects in a staged batch don't have a DOM yet. */
export function workspaceGeometry(
  session: RegionSession,
  options: { scope?: string; width?: number; context?: unknown } = {},
) {
  const { scope } = options;
  const page = session.state;
  if (scope !== undefined && !page.models?.some((m) => m.id === scope))
    throw Error("Choose an existing worksheet model as the layout scope.");
  const context = options.context as
    | {
        viewport?: { width?: number; zoom?: number };
        frames?: CanvasFrame[];
      }
    | undefined;
  const viewport = context?.viewport;
  const available =
    viewport?.width && viewport.zoom
      ? viewport.width / viewport.zoom - 144
      : 1280;
  const width =
    options.width ?? Math.max(320, Math.min(5000, Math.floor(available)));
  if (!Number.isFinite(width) || width < 320 || width > 5000)
    throw Error("Choose a workspace width between 320 and 5000 canvas pixels.");
  const measured = new Map(
    (context?.frames ?? [])
      .filter(
        (f) =>
          [f.x, f.y, f.width, f.height].every(Number.isFinite) &&
          f.width > 0 &&
          f.height > 0,
      )
      .map((f) => [f.id, f]),
  );
  const scene = session.scene;
  const grouped = new Set(scene.groups.flatMap((g) => g.members));
  const closed = new Set(scene.closed);
  const automatic = new Set(page.autoLayout);
  const projection = project(page);
  const at = positions(page);
  const items: WorkspacePlan["items"] = [];
  const hidden = plotMath(page, scene).folded;
  const consumed = new Set<string>();
  const results = new Set(page.plots.flatMap(plotOutputs));
  for (const [id, bindings] of Object.entries(projection.bindings)) {
    const set = projection.kinds[id] === "constraint" ? results : consumed;
    for (const dep of Object.values(bindings)) set.add(dep);
  }
  for (const model of page.models ?? [])
    for (const id of model.outputs) results.add(id);
  const add = (
    id: string,
    label: string,
    role: LayoutRole,
    point: Point,
    width: number,
    height: number,
    placed = !!page.layout[id],
  ) => {
    const owner = worksheetMemberId(id, session.artifacts, scene.tools);
    if (modelParent(page, owner) !== scope || closed.has(id)) return;
    const folded = hidden.has(id);
    const frame = folded ? undefined : measured.get(id);
    const fixed =
      role === "obstacle" || grouped.has(id) || (placed && !automatic.has(id));
    // Auto-docked groups and flowing rows can have live offsets that aren't persisted.
    const pos = frame && (grouped.has(id) || !placed) ? frame : point;
    items.push({
      id,
      label,
      role: folded ? "detail" : role,
      ...(folded && { folded: true }),
      fixed,
      x: pos.x,
      y: pos.y,
      width: Math.ceil(frame?.width ?? width),
      height:
        Math.ceil(frame?.height ?? height) +
        (role === "response" && page.plots.some((p) => p.id === id) ? 24 : 0),
    });
  };
  for (const r of page.regions) {
    if (!r.text.trim() && !r.data && !r.external) continue;
    const id = r.id;
    const text = projection.texts[id] ?? r.text;
    const name = projection.statements.get(id)?.name;
    const kind = projection.kinds[id];
    const role =
      r.data || r.indexedCsv || r.external || r.liveView
        ? "obstacle"
        : kind === "constraint"
          ? "check"
          : kind === "quantity"
            ? "input"
            : kind === "equation" &&
                (results.has(id) ||
                  !consumed.has(id) ||
                  projection.errors.has(id))
              ? "result"
              : "detail";
    const label =
      r.data?.name || r.label || (role === "check" ? text : name || text);
    const estimate = Math.min(
      565,
      Math.max(
        role === "input" ? 180 : 260,
        text.length * 14 + (role === "input" ? 24 : 116),
      ),
    );
    add(
      id,
      label.slice(0, 96),
      role,
      at[id],
      r.liveView?.width ??
        r.equationWidth ??
        (r.indexedCsv ? 560 : r.data ? 500 : estimate),
      r.liveView?.height ??
        (r.indexedCsv
          ? 410
          : r.data
            ? 350
            : Math.max(72, text.split("\n").length * 30 + 32)),
    );
  }
  for (const plot of page.plots) {
    const name = (id: string) => projection.statements.get(id)?.name ?? "?";
    add(
      plot.id,
      `${name(plot.output)} vs ${name(plot.input)}`,
      "response",
      at[plot.id],
      plot.width,
      plot.height,
      !!plot.at,
    );
  }
  for (const m of page.models ?? []) {
    const folded = m.presentation?.folded;
    add(
      m.id,
      m.name,
      "response",
      page.layout[m.id] ?? { x: 120, y: 140 },
      folded ? 290 : 370,
      folded ? 300 : 200 + 42 * (m.inputs.length + m.outputs.length),
    );
  }
  for (const r of page.dataRelations ?? [])
    add(r.id, "Calculated data", "obstacle", at[r.id], 550, 470);
  for (const a of session.artifacts)
    for (const v of [a, ...(a.views ?? [])])
      add(v.id, "Checked calculation", "obstacle", v.at, v.width, v.height);
  for (const t of scene.tools)
    add(t.id, t.editor, "obstacle", t.at, t.width, t.height);
  if (!scope) {
    for (const [id, view] of session.document.views.entries()) {
      if (
        ![MODEL_RENDERER, ANALYSIS_RENDERER, OPTIMIZATION_RENDERER].includes(
          view.renderer,
        )
      )
        continue;
      add(id, "Model view", "obstacle", view, 546, 740, true);
    }
    for (const f of drawingGeometry(drawings(session.document)).frames)
      add(f.id, "Drawing", "obstacle", f, f.width, f.height, true);
  }
  // Compose around a stack as one fixed obstacle. Folded rows still have
  // authored coordinates but only their section headers occupy canvas space.
  const stackMembers = new Set<string>();
  const stacks: LayoutItem[] = [];
  for (const group of scene.groups) {
    if (!group.calculation) continue;
    const rows = items.filter((row) => group.members.includes(row.id));
    const stack = calculationLayout(
      group,
      rows.map((row) => ({ ...row, kind: "region" })),
    );
    if (!stack) continue;
    for (const row of rows) stackMembers.add(row.id);
    const { x, y, width, height } = stack.bounds;
    stacks.push({
      id: group.id,
      fixed: true,
      role: "obstacle",
      x: x - 12,
      y: y - 40,
      width: width + 24,
      height: height + 52,
    });
  }
  const standalone = items.filter((row) => !stackMembers.has(row.id));
  return { scope, width, items, standalone, stacks };
}

export function planWorkspace(
  session: RegionSession,
  options: { scope?: string; width?: number; context?: unknown } = {},
): WorkspacePlan {
  const { scope, width, items, standalone, stacks } = workspaceGeometry(
    session,
    options,
  );
  const origin = scope ? { x: 110, y: 130 } : session.state.origin;
  // Keep the visible layout compact and reserve space at the end for Show math.
  // Explicitly placed folded equations still protect their original locations.
  const proposed = composeWorkspace(
    [
      ...stacks,
      ...standalone.filter((i) => !i.folded),
      ...standalone.filter((i) => i.folded),
    ],
    { origin, width },
  );
  const placements: Record<string, Point> = {};
  for (const item of items) {
    const point = proposed[item.id];
    if (
      point &&
      (Math.abs(point.x - item.x) > 0.5 || Math.abs(point.y - item.y) > 0.5)
    )
      placements[item.id] = point;
  }
  return { scope, width, items, placements };
}
