import type { Point, RegionSession } from "./document.ts";
import {
  drawings,
  duplicateDrawings,
  deleteDrawings,
  editDrawings,
} from "./drawing.ts";
import { drawingGeometry } from "./drawingGeometry.ts";
import { detachMember } from "./canvasScene.ts";
import {
  DeletionBlocked,
  worksheetDeletionReferences,
  type DeletionBlocker,
} from "./deletionReferences.ts";

export function selectionEditReason(
  session: RegionSession,
  ids: readonly string[],
  drawingIds?: ReadonlyMap<string, unknown>,
) {
  return ids.some(
    (id) =>
      !session.state.regions.some((region) => region.id === id) &&
      !(drawingIds ??= drawingGeometry(drawings(session.document)).byId).has(
        id,
      ),
  )
    ? "Duplicate supports worksheet regions and drawings."
    : undefined;
}

export function selectionDeleteReason(
  session: RegionSession,
  ids: readonly string[],
  drawingIds?: ReadonlyMap<string, unknown>,
) {
  const plots = new Set(session.state.plots.map((plot) => plot.id));
  return selectionEditReason(
    session,
    ids.filter((id) => !plots.has(id)),
    drawingIds,
  )
    ? "Delete supports worksheet regions, drawings and live response plots. Use the object's own actions for other views."
    : undefined;
}

export function duplicateSelection(
  session: RegionSession,
  ids: readonly string[],
  placements: Record<string, Point>,
) {
  const reason = selectionEditReason(session, ids);
  if (reason) throw Error(reason);
  return session.atomic((staged) => [
    ...staged.duplicateRegions(ids, placements),
    ...duplicateDrawings(staged, [...ids]),
  ]);
}

export function selectionDeletionBlockers(
  session: RegionSession,
  ids: readonly string[],
): DeletionBlocker[] {
  const selected = new Set(ids);
  const blockers = worksheetDeletionReferences(
    session.state,
    session.artifacts,
    selected,
  );
  const entries = drawings(session.document);
  const areas = new Map(
    entries
      .filter((entry) => entry.mark.kind === "area" && selected.has(entry.id))
      .map((entry) => [entry.id, entry.mark.text || "Drawing area"]),
  );
  if (areas.size)
    for (const entry of entries) {
      const area = entry.mark.area?.item;
      if (!area || !areas.has(area) || selected.has(entry.id)) continue;
      blockers.push({
        id: entry.id,
        kind: "Drawing in area",
        label: entry.mark.text.slice(0, 80) || `${entry.mark.kind} drawing`,
        sources: [{ id: area, label: areas.get(area)! }],
        selectable: true,
      });
    }
  return blockers;
}

export function deleteSelection(
  session: RegionSession,
  ids: readonly string[],
) {
  const reason = selectionDeleteReason(session, ids);
  if (reason) throw Error(reason);
  if (!ids.length) return;
  const blockers = selectionDeletionBlockers(session, ids);
  if (blockers.length)
    throw new DeletionBlocked(
      blockers,
      blockers.every((blocker) => blocker.kind === "Drawing in area")
        ? "This drawing area still contains drawings. Review the references before deleting."
        : undefined,
    );
  const targets = new Set(ids);
  const plots = session.state.plots.filter((plot) => targets.has(plot.id));
  const regions = session.state.regions
    .filter((region) => targets.has(region.id))
    .map((region) => region.id);
  const marks = drawings(session.document)
    .filter((entry) => targets.has(entry.id))
    .map((entry) => entry.id);
  session.atomic((staged) => {
    // Live panels depend on both plots and worksheet regions.
    const views = staged.state.regions
      .filter((r) => r.liveView && targets.has(r.id))
      .map((r) => r.id);
    if (views.length) staged.deleteRegions(views);
    // Remove selected plot references before checking worksheet dependencies.
    for (const plot of plots) staged.deletePlot(plot.id);
    if (regions.length) {
      staged.deleteRegions(regions);
      if (
        staged.scene.groups.some((group) =>
          group.members.some((id) => regions.includes(id)),
        )
      )
        staged.setScene((scene) => ({
          ...scene,
          groups: regions.reduce(
            (groups, id) => detachMember(groups, id),
            scene.groups,
          ),
        }));
    }
    if (marks.length) deleteDrawings(staged, marks);
  });
}

/** Scene placements use visible bounds, while native drawings store a local-path translation. */
export function positionDrawings(
  session: RegionSession,
  placements: Record<string, Point>,
) {
  const entries = drawings(session.document),
    geometry = drawingGeometry(entries);
  placements = { ...placements };
  for (const area of entries.filter(
    (e) => e.mark.kind === "area" && placements[e.id],
  )) {
    const bounds = geometry.bounds(area),
      next = placements[area.id];
    for (const member of entries.filter(
      (e) => e.mark.area?.item === area.id && !placements[e.id],
    )) {
      const b = geometry.bounds(member);
      placements[member.id] = {
        x: b.x + next.x - bounds.x,
        y: b.y + next.y - bounds.y,
      };
    }
  }
  const ids = new Set(entries.filter((e) => placements[e.id]).map((e) => e.id));
  editDrawings(
    session,
    entries
      .filter((e) => ids.has(e.id))
      .map((entry) => {
        const bounds = geometry.bounds(entry),
          at = placements[entry.id];
        const detach =
          entry.mark.kind === "connector" &&
          (entry.mark.start || entry.mark.end) &&
          ![entry.mark.start, entry.mark.end].some(
            (anchor) => anchor && ids.has(anchor.target.item),
          );
        return {
          entry,
          at: {
            x: entry.view.x + at.x - bounds.x,
            y: entry.view.y + at.y - bounds.y,
          },
          ...(detach ? { mark: geometry.detachedMark(entry) } : {}),
        };
      }),
  );
}
