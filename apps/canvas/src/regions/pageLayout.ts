import type { Document } from "@manifold/foundation";
import { modelParent } from "./models.ts";
import type { Page, Point } from "./document.ts";
export const REGION_STEP = 72;
/** Room for a normal math line or the authored note’s wrapped lines, plus breathing space. */
export function regionAdvance(text: string, height = 0, step = REGION_STEP) {
  return Math.max(step, text.split("\n").length * 29 + 24, height + 16);
}
/** Find space for a new authored line, leaving every occupied rectangle untouched. */
export function freeRegionPosition(
  at: Point,
  height: number,
  occupied: readonly (Point & { width: number; height: number })[],
): Point {
  let y = at.y;
  for (const box of [...occupied].sort((a, b) => a.y - b.y))
    if (
      at.x < box.x + box.width &&
      at.x + 500 > box.x &&
      y < box.y + box.height + 16 &&
      y + height > box.y
    )
      y = box.y + box.height + 16;
  return { x: at.x, y };
}
export function positions(
  page: Page,
  heights: Readonly<Record<string, number>> = {},
  step = REGION_STEP,
): Record<string, Point> {
  let y = page.origin.y;
  const out: Record<string, Point> = {};
  for (const r of page.regions) {
    if (page.layout[r.id]) out[r.id] = page.layout[r.id];
    else {
      out[r.id] = { x: page.origin.x, y };
    }
    // Moving one region leaves the other authored lines in their flow slots.
    y += regionAdvance(
      r.text,
      Object.hasOwn(heights, r.id) ? heights[r.id] : 0,
      step,
    );
  }
  for (const plot of page.plots)
    out[plot.id] = plot.at || {
      x: (out[plot.output]?.x || page.origin.x) + 555,
      y: out[plot.output]?.y || page.origin.y,
    };
  for (const relation of page.dataRelations || [])
    out[relation.id] = page.layout[relation.id] || { x: 650, y: 420 };
  return out;
}

/** Conservative footprints for new worksheet models and cross-model plots.
 * Contents of sibling scopes are not visible obstacles on this canvas. */
export function worksheetObstacles(
  page: Page,
  document: Document,
  scope?: string,
) {
  const boxes = Object.entries({ ...positions(page), ...page.layout }).flatMap(
    ([key, at]) => {
      if (modelParent(page, key) !== scope) return [];
      const plot = page.plots.find((plot) => plot.id === key);
      return [
        {
          ...at,
          width: plot?.width ?? 500,
          height:
            plot?.height ??
            (page.models?.some((m) => m.id === key) ? 320 : REGION_STEP),
        },
      ];
    },
  );
  if (!scope)
    for (const [, view] of document.views.entries()) {
      if (
        view.renderer.startsWith("canvas-region") ||
        view.renderer.startsWith("canvas-layout")
      )
        continue;
      boxes.push({ x: view.x, y: view.y, width: 400, height: 320 });
    }
  return boxes;
}
