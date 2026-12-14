import { useLayoutEffect, useRef, type RefObject } from "react";
import type { AssistantProposal } from "../assistant";
import type { AssistantReviewChange } from "../assistantReview";
import type { RegionSession } from "../document";
import { canvasZoom } from "../interaction/canvasViewport";
import { modelParent, modelPath } from "../models";
import { plotMath } from "../plotMath";

const attributes = [
  "region-id",
  "plot-id",
  "model-id",
  "independent-model",
  "drawing-id",
  "view-id",
  "group-id",
  "model-analysis",
  "artifact-id",
  "tool-id",
  "xray-source",
].map((name) => "data-" + name);
const selector = attributes.map((a) => "[" + a + "]").join(",");

// A pinned readout can stand in for an offscreen source. Index the rendered
// objects once per layout pass instead of querying the DOM per dependency.
function targets(root: Element, bounds: DOMRect, ids: Set<string>) {
  const nodes = new Map<string, Element>();
  for (const el of root.querySelectorAll(selector)) {
    if (el.getAttribute("data-comparison") === "true") continue;
    for (const attr of attributes) {
      const id = el.getAttribute(attr);
      if (!id || !ids.has(id) || !el.getClientRects().length) continue;
      const previous = nodes.get(id);
      if (
        previous &&
        intersects(previous.getBoundingClientRect(), bounds) &&
        (attr === "data-xray-source" ||
          !previous.hasAttribute("data-xray-source"))
      )
        continue;
      const node = el.querySelector(":scope > .er-math-line") ?? el;
      if (!previous || intersects(node.getBoundingClientRect(), bounds))
        nodes.set(id, node);
    }
  }
  return nodes;
}

type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom">;
const intersects = (a: Box, b: Box) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

function comparison(c: AssistantReviewChange) {
  if (c.before === null) return "+ " + (c.after || c.label);
  if (c.after === null) return "Remove " + c.label;
  if (c.effect && (c.kind === "plot" || c.kind === "worksheet model")) {
    const [before] = c.before.split(" · ");
    const [after] = c.after.split(" · ");
    if (before !== after) return before + " → " + after;
  }
  const value = (s: string) =>
    c.kind === "input" && s.split("=")[0].trim() === c.label && s.includes("=")
      ? s.slice(s.indexOf("=") + 1).trim()
      : s;
  return value(c.before) + " → " + value(c.after);
}

// The layer is outside the worksheet, history, and canvas image capture.
// Only the comparison labels catch clicks. Editing remains available below.
export function ProposalHighlights({
  session,
  changes,
  selected,
  scope,
  proposal,
  anchors,
  showProposed,
  onSelect,
}: {
  session: RegionSession;
  changes: AssistantReviewChange[];
  selected: number;
  scope?: string;
  proposal: AssistantProposal;
  anchors: RefObject<Map<string, Element>>;
  showProposed: boolean;
  onSelect: (index: number) => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const page = session.state;
  useLayoutEffect(() => {
    const overlay = layer.current!;
    const panes = overlay.closest(".canvas-panes")!;
    const panel =
      overlay.parentElement!.querySelector<HTMLElement>(".ar-panel")!;
    const math = plotMath(page, session.scene);
    const modelChanges = proposal.diff.canvas.worksheetModels;
    const items = changes.map((c, i) => {
      const owners = modelPath(page, modelParent(page, c.id))
        .reverse()
        .map((m) => m.id);
      if (math.folded.has(c.id)) {
        for (const [id, ids] of math.equations)
          if (ids.includes(c.id)) owners.unshift(id);
      }
      const newOwner =
        c.before === null
          ? modelChanges.find((m) => m.after?.members.includes(c.id))?.id
          : undefined;
      return { c, i, owners, newOwner };
    });
    // Keep the selected row visible even when many changes share one card.
    if (selected > 0) items.unshift(...items.splice(selected, 1));
    const ids = new Set(items.flatMap(({ c, owners }) => [c.id, ...owners]));
    const markers = new Map<string, HTMLDivElement>();
    function makeMarker(c: AssistantReviewChange, i: number) {
      const marker = document.createElement("div");
      marker.className = "ar-marker";
      marker.dataset.agentHighlight = c.id;
      marker.dataset.active = String(i === selected);
      marker.dataset.change =
        c.before === null ? "add" : c.after === null ? "remove" : "edit";
      marker.dataset.effect = String(!!c.effect);
      const badge = document.createElement("button");
      badge.type = "button";
      badge.tabIndex = -1;
      badge.dataset.changeIndex = String(i);
      badge.setAttribute("aria-label", "Inspect proposed change to " + c.label);
      badge.title =
        c.label + " · " + (c.before ?? "New") + " → " + (c.after ?? "Removed");
      const number = document.createElement("b");
      number.textContent = String(i + 1);
      const detail = document.createElement("span");
      detail.textContent = comparison(c);
      const extra = document.createElement("small");
      badge.append(number, detail, extra);
      marker.append(badge);
      markers.set(c.id, marker);
      overlay.append(marker);
      return marker;
    }
    let frame = 0;
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(position);
    };
    const resize = new ResizeObserver(schedule);
    const tracked = new Set<Element>();
    function position() {
      frame = 0;
      const dashboard = panes.querySelector(".canvas-dashboard-pane");
      const root =
        dashboard ?? panes.querySelector(".canvas-primary .er-canvas");
      anchors.current.clear();
      if (!root) {
        overlay.hidden = true;
        return;
      }
      overlay.hidden = false;
      const bounds = root.getBoundingClientRect(),
        base = panes.getBoundingClientRect();
      const paper = dashboard
        ? null
        : root.querySelector<HTMLElement>(".er-paper");
      const origin = paper?.getBoundingClientRect();
      const scale = canvasZoom(paper?.closest(".er-canvas") ?? null, 1);
      const nodes = targets(root, bounds, ids);
      const next = new Set<Element>([root, panel]);
      const groups = new Map<
        Element | string,
        {
          item: (typeof items)[number];
          rect: DOMRect;
          count: number;
          failed: boolean;
        }
      >();
      for (const item of items) {
        const { c, owners, newOwner } = item;
        let target = nodes.get(c.id);
        if (!target) {
          for (const owner of owners) {
            target = nodes.get(owner);
            if (target) break;
          }
        }
        if (target && c.input)
          target =
            target.querySelector(
              `[data-model-input="${CSS.escape(c.input)}"]`,
            ) ?? target;
        if (target) anchors.current.set(c.id, target);
        const group = groups.get(target ?? c.id);
        if (group) {
          group.count++;
          group.failed ||= !!c.failedCheck;
          continue;
        }
        let rect: DOMRect;
        if (target) {
          rect = target.getBoundingClientRect();
          if (!rect.width && !rect.height) continue;
          next.add(target);
        } else if (c.before === null && c.at && origin && scope === newOwner) {
          rect = new DOMRect(
            origin.left + c.at.x * scale,
            origin.top + c.at.y * scale,
            1,
            1,
          );
        } else continue;
        groups.set(target ?? c.id, {
          item,
          rect,
          count: 1,
          failed: !!c.failedCheck,
        });
      }
      Object.assign(overlay.style, {
        left: bounds.left - base.left + "px",
        top: bounds.top - base.top + "px",
        width: bounds.width + "px",
        height: bounds.height + "px",
      });
      const remaining = new Set(markers.keys());
      // Measure the same anchors on both sides of the comparison so
      // switching modes doesn't move the toggle away from the pointer.
      const visible = [...groups.values()].filter(({ rect }) =>
        intersects(rect, bounds),
      );
      const badges: { marker: HTMLElement; rect: DOMRect }[] = [];
      for (const {
        item: { c, i },
        rect,
        count,
        failed,
      } of showProposed ? visible : []) {
        const marker = markers.get(c.id) ?? makeMarker(c, i);
        remaining.delete(c.id);
        marker.dataset.failed = String(failed);
        marker.querySelector("small")!.textContent =
          count > 1 ? "+" + (count - 1) + " more" : "";
        Object.assign(marker.style, {
          left: rect.left - bounds.left - 4 + "px",
          top: rect.top - bounds.top - 4 + "px",
          width: rect.width + 8 + "px",
          height: rect.height + 8 + "px",
        });
        badges.push({ marker, rect });
      }
      for (const id of remaining) {
        markers.get(id)?.remove();
        markers.delete(id);
      }
      // Reserve space for labels in priority order. Close neighbours keep
      // their outlines and remain reachable in the review when space runs out.
      const occupied: Box[] = [];
      const sizes = badges.map(({ marker }) =>
        marker.firstElementChild!.getBoundingClientRect(),
      );
      badges.forEach(({ marker, rect }, i) => {
        const badge = marker.firstElementChild as HTMLElement;
        const { width, height } = sizes[i];
        const y = Math.max(
          bounds.top + 2,
          rect.top - (marker.dataset.change === "add" ? 0 : height + 5),
        );
        const x = Math.min(
          Math.max(bounds.left + 2, rect.left - 4),
          bounds.right - width - 2,
        );
        const options = [
          [x, y],
          [x, y + height / 2],
          [x, rect.bottom + 6],
          [rect.right + 8, Math.max(bounds.top + 2, rect.top)],
        ];
        const position = options.find(
          ([left, top]) =>
            left + width <= bounds.right &&
            top + height <= bounds.bottom &&
            !badges.some(
              (other) =>
                other.rect !== rect &&
                intersects(other.rect, {
                  left,
                  top,
                  right: left + width,
                  bottom: top + height,
                }) &&
                !(
                  other.rect.left <= rect.left &&
                  other.rect.top <= rect.top &&
                  other.rect.right >= rect.right &&
                  other.rect.bottom >= rect.bottom
                ),
            ) &&
            !occupied.some((a) =>
              intersects(a, {
                left,
                top,
                right: left + width,
                bottom: top + height,
              }),
            ),
        );
        badge.style.visibility = position ? "visible" : "hidden";
        if (!position) return;
        const [left, top] = position;
        occupied.push({
          left,
          top,
          right: left + width + 3,
          bottom: top + height + 3,
        });
        badge.style.left = left - rect.left + 2 + "px";
        badge.style.top = top - rect.top + 2 + "px";
      });
      const anchor = visible[0]?.rect;
      // Keep a single affected card visible alongside its details when space
      // permits. With multiple targets, leave the review at the canvas edge.
      const width = panel.offsetWidth;
      const beside =
        anchor &&
        visible.length === 1 &&
        anchor.bottom > bounds.top &&
        anchor.top < bounds.bottom &&
        anchor.right > bounds.left &&
        anchor.left < bounds.right;
      const x =
        beside && anchor
          ? anchor.right + width + 44 <= bounds.right
            ? anchor.right + 22
            : anchor.left - width - 44 >= bounds.left
              ? anchor.left - width - 22
              : undefined
          : undefined;
      if (x !== undefined && anchor) {
        panel.style.position = "absolute";
        panel.style.margin = "0";
        panel.style.left = x - base.left + "px";
        panel.style.top =
          Math.max(
            12,
            Math.min(
              anchor.top - base.top,
              base.height - panel.offsetHeight - 14,
            ),
          ) + "px";
      } else {
        panel.style.position =
          panel.style.margin =
          panel.style.left =
          panel.style.top =
            "";
      }
      for (const el of tracked)
        if (!next.has(el)) {
          resize.unobserve(el);
          tracked.delete(el);
        }
      for (const el of next)
        if (!tracked.has(el)) {
          resize.observe(el);
          tracked.add(el);
        }
    }
    const observer = new MutationObserver((records) => {
      if (records.some((r) => !overlay.parentElement?.contains(r.target)))
        schedule();
    });
    observer.observe(panes, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class", "hidden"],
    });
    panes.addEventListener("scroll", schedule, true);
    panes.addEventListener("canvaszoom", schedule, true);
    position();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      panes.removeEventListener("scroll", schedule, true);
      panes.removeEventListener("canvaszoom", schedule, true);
      overlay.replaceChildren();
      anchors.current.clear();
      panel.style.position =
        panel.style.margin =
        panel.style.left =
        panel.style.top =
          "";
    };
  }, [
    changes,
    selected,
    session,
    page,
    scope,
    proposal.diff,
    anchors,
    showProposed,
  ]);
  return (
    <div
      ref={layer}
      className="ar-highlights"
      data-canvas-controls=""
      onClick={(event) => {
        const button = (event.target as Element).closest<HTMLElement>(
          "[data-change-index]",
        );
        if (button) onSelect(Number(button.dataset.changeIndex));
      }}
    />
  );
}
