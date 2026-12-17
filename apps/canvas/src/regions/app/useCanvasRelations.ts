import { useLayoutEffect, useMemo, type RefObject } from "react";
import type { Page } from "../document";
import { canvasRelations } from "../canvasRelations";
import { canvasObjectId, canvasObjectSelector } from "./useCanvasOverlaps";

// Hover is transient. Mark only the painted shells, without invalidating
// the entire worksheet or rerunning a search on every pointer movement.
export function useCanvasRelations(
  canvas: RefObject<HTMLDivElement | null>,
  page: Page,
  selected: string | undefined,
  enabled: boolean,
  scope?: string,
) {
  const relations = useMemo(() => canvasRelations(page), [page]);
  useLayoutEffect(() => {
    const host = canvas.current;
    if (!host || !enabled) return;
    const marked = new Set<HTMLElement>();
    function clear() {
      for (const node of marked) {
        delete node.dataset.studyRole;
        delete node.dataset.studyCheck;
      }
      marked.clear();
    }
    const paint = (id?: string) => {
      clear();
      if (!id) return;
      const related = relations(id);
      if (!related?.length) return;
      const entries = new Map(related.map((r) => [r.id, r]));
      for (const element of host.querySelectorAll<HTMLElement>(
        canvasObjectSelector,
      )) {
        const key = canvasObjectId(element);
        const entry = key && entries.get(key);
        if (!entry) continue;
        element.dataset.studyRole = entry.role;
        if ("pass" in entry) element.dataset.studyCheck = String(entry.pass);
        marked.add(element);
      }
    };
    let timer: number | undefined;
    let over: string | undefined;
    const hover = (id?: string) => {
      if (id === over) return;
      over = id;
      window.clearTimeout(timer);
      if (id) timer = window.setTimeout(() => paint(id), 140);
      else paint(selected);
    };
    const point = (event: PointerEvent) => {
      if (
        event.pointerType === "touch" ||
        event.buttons ||
        !(event.target instanceof Element)
      )
        return;
      hover(canvasObjectId(event.target));
    };
    const leave = () => hover(undefined);
    paint(selected);
    host.addEventListener("pointerover", point, true);
    host.addEventListener("pointerleave", leave);
    return () => {
      window.clearTimeout(timer);
      host.removeEventListener("pointerover", point, true);
      host.removeEventListener("pointerleave", leave);
      clear();
    };
  }, [canvas, relations, selected, enabled, scope]);
}
