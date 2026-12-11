import { isCanvasControlEvent } from "./modalInput";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type PointerEvent as ReactPointerEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { flushSync } from "react-dom";
import { useFrameTask } from "./frameTask";
import {
  CANVAS_ZOOM_SPEEDS,
  CANVAS_ZOOM_SPEED_STORAGE,
  isCanvasZoomSpeed,
  type CanvasZoomSpeed,
} from "./canvasZoomSpeed";
import {
  attachCanvasViewport,
  displayCanvasZoom,
  canvasScroll,
  scrollCanvasTo,
  scrollCanvasBy,
} from "./canvasViewport";

const editable = "input,textarea,select,[contenteditable=true]";
const clampZoom = (value: number) => Math.min(2, Math.max(0.1, value));
const detailLevel = (zoom: number) => (zoom < 0.65 ? 0 : zoom <= 1.2 ? 1 : 2);
export type ZoomDisplay = {
  read: () => number;
  subscribe: (listener: () => void) => () => void;
};

// Camera gestures never write to the document, object positions or Undo history.
export function useCanvasNavigation(
  canvas: RefObject<HTMLDivElement | null>,
  zoom: number,
  setZoom: (zoom: number) => void,
  enabled: boolean,
  fit: () => void,
) {
  const [zoomSpeed, changeZoomSpeed] = useState<CanvasZoomSpeed>(() => {
    try {
      const saved = localStorage.getItem(CANVAS_ZOOM_SPEED_STORAGE);
      if (isCanvasZoomSpeed(saved)) return saved;
    } catch {
      // Private storage may be unavailable.
    }
    return "standard";
  });
  const setZoomSpeed = (value: CanvasZoomSpeed) => {
    changeZoomSpeed(value);
    try {
      localStorage.setItem(CANVAS_ZOOM_SPEED_STORAGE, value);
    } catch {
      // The preference is still in effect for this tab.
    }
  };
  const [hand, setHand] = useState(false);
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const [display] = useState(() => {
    let value = zoom;
    const listeners = new Set<() => void>();
    return {
      read: () => value,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      publish: (next: number) => {
        if (next === value) return;
        value = next;
        for (const listener of listeners) listener();
      },
    };
  });
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const current = useRef({ zoom, setZoom, fit, zoomSpeed });
  current.current = { zoom, setZoom, fit, zoomSpeed };
  const held = useRef(false);
  const spaceConsumed = useRef(false);
  const middleTap = useRef<{ x: number; y: number; time: number } | undefined>(
    undefined,
  );
  const gesture = useRef<
    | {
        pointer: number;
        button: number;
        startX: number;
        startY: number;
        moved: boolean;
        x: number;
        y: number;
        left: number;
        top: number;
      }
    | undefined
  >(undefined);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const ignoreClick = useRef(false);
  const pending = useRef<
    { zoom: number; at?: { x: number; y: number } } | undefined
  >(undefined);
  const zoomFrame = useFrameTask(() => {
    const next = pending.current;
    if (!next) return;
    const node = canvas.current;
    if (!node) return;
    displayCanvasZoom(node, next.zoom);
    if (next.at) {
      scrollCanvasTo(node, { left: next.at.x, top: next.at.y });
      next.at = undefined; // From here, the DOM owns the displayed scroll.
    }
    display.publish(next.zoom);
    if (gesture.current) {
      gesture.current.left = canvasScroll(node).x;
      gesture.current.top = canvasScroll(node).y;
    }
    // Only semantic-detail transitions need the scene, not every camera frame.
    if (detailLevel(next.zoom) !== detailLevel(current.current.zoom))
      settleZoom();
  });
  const settleZoom = useCallback(() => {
    const next = pending.current,
      node = canvas.current;
    if (!next || !node) return;
    pending.current = undefined;
    zoomFrame.cancel();
    clearTimeout(idle.current);
    // New object gestures must see the displayed camera in their React closures.
    // This is a boundary commit, never the continuous zoom rendering path.
    flushSync(() => current.current.setZoom(next.zoom));
    displayCanvasZoom(node, next.zoom);
    // An unpainted frame still needs its anchor. Never replay a painted one
    // over a newer native scroll or reference reveal at the start of a drag.
    if (next.at) scrollCanvasTo(node, { left: next.at.x, top: next.at.y });
    display.publish(next.zoom);
    if (gesture.current) {
      gesture.current.left = canvasScroll(node).x;
      gesture.current.top = canvasScroll(node).y;
    }
  }, [canvas, display, zoomFrame]);
  useEffect(
    () => () => {
      clearTimeout(idle.current);
      pending.current = undefined;
      zoomFrame.cancel();
    },
    [zoomFrame],
  );
  useLayoutEffect(() => {
    if (canvas.current) attachCanvasViewport(canvas.current);
  }, [canvas, enabled]);

  useLayoutEffect(() => {
    // Fit/named views supersede any not-yet-settled wheel request.
    pending.current = undefined;
    zoomFrame.cancel();
    clearTimeout(idle.current);
    if (canvas.current) displayCanvasZoom(canvas.current, zoom);
    display.publish(zoom);
  }, [canvas, zoom, zoomFrame, display]);

  const zoomAt = useCallback(
    (value: number, x?: number, y?: number) => {
      const node = canvas.current;
      if (!node) return;
      const before = pending.current?.zoom ?? current.current.zoom,
        at = pending.current?.at ?? canvasScroll(node);
      const next = clampZoom(value);
      if (next === before) return;
      const px = x ?? node.clientWidth / 2,
        py = y ?? node.clientHeight / 2,
        ratio = next / before;
      pending.current = {
        zoom: next,
        at: { x: (at.x + px) * ratio - px, y: (at.y + py) * ratio - py },
      };
      zoomFrame.schedule(undefined);
      clearTimeout(idle.current);
      idle.current = setTimeout(settleZoom, 120);
    },
    [canvas, zoomFrame, settleZoom],
  );
  const resetZoom = () => zoomAt(1);
  const frame = (zoom: number, x: number, y: number) => {
    pending.current = { zoom, at: { x, y } };
    settleZoom();
  };
  const zoomBy = useCallback(
    (direction: -1 | 1) =>
      zoomAt(
        (pending.current?.zoom ?? current.current.zoom) *
          CANVAS_ZOOM_SPEEDS[current.current.zoomSpeed].step ** direction,
      ),
    [zoomAt],
  );
  const end = useCallback(() => {
    const g = gesture.current;
    gesture.current = undefined;
    if (g) middleTap.current = undefined;
    if (g && canvas.current?.hasPointerCapture(g.pointer))
      canvas.current.releasePointerCapture(g.pointer);
    setPanning(false);
  }, [canvas]);

  useEffect(() => {
    const node = canvas.current;
    if (!enabled || !node) return;
    const wheel = (e: WheelEvent) => {
      const mode = e.deltaMode;
      const explicitZoom = e.ctrlKey || e.metaKey;
      // Let tables and editors scroll locally unless zoom was explicitly requested.
      if (!explicitZoom) {
        const hasY = !!e.deltaY;
        const hasX = !!(e.deltaX || e.shiftKey);
        for (
          let child = e.target as HTMLElement | null;
          child && child !== node;
          child = child.parentElement
        ) {
          const canScrollY =
            hasY && child.scrollHeight > child.clientHeight + 1;
          const canScrollX = hasX && child.scrollWidth > child.clientWidth + 1;
          if (!canScrollY && !canScrollX) continue;
          const css = getComputedStyle(child);
          if (
            (canScrollY && /(auto|scroll)/.test(css.overflowY)) ||
            (canScrollX && /(auto|scroll)/.test(css.overflowX))
          )
            return;
        }
      }
      // The web has no wheel device flag. Line/page units and legacy wheel
      // ticks are useful hints for a notched wheel. Prefer pan for ambiguous
      // pixel input, and always keep two-axis movement available for trackpads.
      const ticks = (e as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY;
      const notched = mode !== 0 || (!!ticks && ticks % 120 === 0);
      if (explicitZoom || (notched && !e.shiftKey && e.deltaY && !e.deltaX)) {
        e.preventDefault();
        const rect = node.getBoundingClientRect(),
          unit = mode === 1 ? 16 : mode === 2 ? node.clientHeight : 1,
          delta = Math.max(-240, Math.min(240, e.deltaY * unit));
        zoomAt(
          (pending.current?.zoom ?? current.current.zoom) *
            CANVAS_ZOOM_SPEEDS[current.current.zoomSpeed].wheel **
              (-delta / 100),
          e.clientX - rect.left,
          e.clientY - rect.top,
        );
        return;
      }
      e.preventDefault();
      settleZoom();
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX,
        dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      scrollCanvasBy(
        node,
        dx * (mode === 1 ? 16 : mode === 2 ? node.clientWidth : 1),
        dy * (mode === 1 ? 16 : mode === 2 ? node.clientHeight : 1),
      );
      if (gesture.current) {
        gesture.current.left = canvasScroll(node).x;
        gesture.current.top = canvasScroll(node).y;
      }
    };
    // Safari can deliver trackpad pinch as a GestureEvent instead of Ctrl+wheel.
    let pinchStart: number | undefined;
    const startPinch = (e: Event) => {
      e.preventDefault();
      pinchStart = pending.current?.zoom ?? current.current.zoom;
    };
    const changePinch = (event: Event) => {
      const e = event as MouseEvent & { scale: number };
      if (
        pinchStart === undefined ||
        !(e.scale > 0) ||
        !Number.isFinite(e.scale)
      )
        return;
      e.preventDefault();
      const rect = node.getBoundingClientRect();
      zoomAt(pinchStart * e.scale, e.clientX - rect.left, e.clientY - rect.top);
    };
    const endPinch = () => {
      pinchStart = undefined;
    };
    const reset = () => {
      endPinch();
      held.current = false;
      touches.current.clear();
      middleTap.current = undefined;
      setSpace(false);
      end();
    };
    const stop = () => {
      settleZoom();
      reset();
    };
    const keydown = (e: KeyboardEvent) => {
      settleZoom();
      if (isCanvasControlEvent(e)) return;
      if ((e.target as Element).closest(editable)) return;
      // Shift+Space belongs to the pie menu; unmodified Space still pans.
      if (e.shiftKey && e.code === "Space") return;
      if (e.code === "Space" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (!(e.target as Element).closest("button,a,[role=button],summary"))
          e.preventDefault();
        held.current = true;
        setSpace(true);
      }
      if (["+", "=", "-"].includes(e.key) && !e.altKey) {
        e.preventDefault();
        zoomBy(e.key === "-" ? -1 : 1);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "0") {
        e.preventDefault();
        zoomAt(1);
      }
      if (e.key === "Escape" && (gesture.current || hand)) {
        e.preventDefault();
        e.stopPropagation();
        reset();
        setHand(false);
      }
    };
    const keyup = (e: KeyboardEvent) => {
      if (isCanvasControlEvent(e)) {
        held.current = false;
        spaceConsumed.current = false;
        setSpace(false);
        return;
      }
      if (e.code === "Space") {
        if (spaceConsumed.current) {
          e.preventDefault();
          e.stopPropagation();
          spaceConsumed.current = false;
        }
        held.current = false;
        setSpace(false);
      }
    };
    const visibility = () => {
      if (document.hidden) stop();
    };
    node.addEventListener("wheel", wheel, { passive: false });
    node.addEventListener("gesturestart", startPinch, { passive: false });
    node.addEventListener("gesturechange", changePinch, { passive: false });
    node.addEventListener("gestureend", endPinch);
    // Settle before React dispatches a new object gesture, so its coordinates
    // and closures use the displayed camera rather than a pending wheel value.
    window.addEventListener("pointerdown", settleZoom, true);
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("blur", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      node.removeEventListener("wheel", wheel);
      node.removeEventListener("gesturestart", startPinch);
      node.removeEventListener("gesturechange", changePinch);
      node.removeEventListener("gestureend", endPinch);
      window.removeEventListener("pointerdown", settleZoom, true);
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("keyup", keyup, true);
      window.removeEventListener("blur", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", visibility);
      reset();
    };
  }, [canvas, enabled, end, hand, zoomAt, zoomBy, settleZoom]);

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    ignoreClick.current = false;
    if (e.button !== 1) middleTap.current = undefined;
    if (!enabled || gesture.current) return false;
    if (e.pointerType === "touch") {
      if (
        (e.target as Element).closest(
          "button,a,input,textarea,select,[contenteditable=true],[data-dimension-handle]",
        )
      )
        return false;
      e.preventDefault();
      e.stopPropagation();
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      ignoreClick.current = true;
      setPanning(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      return true;
    }
    if (
      e.button !== 1 &&
      !(
        e.button === 0 &&
        (hand || held.current) &&
        !(e.target as Element).closest(editable)
      )
    )
      return false;
    e.preventDefault();
    e.stopPropagation();
    gesture.current = {
      pointer: e.pointerId,
      button: e.button,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      x: e.clientX,
      y: e.clientY,
      left: canvasScroll(e.currentTarget).x,
      top: canvasScroll(e.currentTarget).y,
    };
    ignoreClick.current = true;
    if (held.current) spaceConsumed.current = true;
    setPanning(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    return true;
  };
  const panPendingZoom = (node: HTMLElement, dx: number, dy: number) => {
    const next = pending.current;
    if (!next) return false;
    const at = next.at ?? canvasScroll(node);
    next.at = { x: at.x + dx, y: at.y + dy };
    zoomFrame.schedule(undefined);
    clearTimeout(idle.current);
    idle.current = setTimeout(settleZoom, 120);
    return true;
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (touches.current.has(e.pointerId)) {
      e.preventDefault();
      e.stopPropagation();
      const before = [...touches.current.values()].slice(0, 2);
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = [...touches.current.values()].slice(0, 2);
      const center = (points: { x: number; y: number }[]) => ({
        x: points.reduce((n, p) => n + p.x, 0) / points.length,
        y: points.reduce((n, p) => n + p.y, 0) / points.length,
      });
      const a = center(before),
        b = center(after);
      if (!panPendingZoom(e.currentTarget, a.x - b.x, a.y - b.y))
        scrollCanvasBy(e.currentTarget, a.x - b.x, a.y - b.y);
      if (before.length === 2 && after.length === 2) {
        const oldDistance = Math.hypot(
          before[0].x - before[1].x,
          before[0].y - before[1].y,
        );
        const newDistance = Math.hypot(
          after[0].x - after[1].x,
          after[0].y - after[1].y,
        );
        const rect = e.currentTarget.getBoundingClientRect();
        if (oldDistance > 5 && newDistance > 5)
          zoomAt(
            ((pending.current?.zoom ?? current.current.zoom) * newDistance) /
              oldDistance,
            b.x - rect.left,
            b.y - rect.top,
          );
      }
      return true;
    }
    const g = gesture.current;
    if (!g || e.pointerId !== g.pointer) return false;
    e.preventDefault();
    e.stopPropagation();
    if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > 4)
      g.moved = true;
    const node = e.currentTarget;
    if (!panPendingZoom(node, g.x - e.clientX, g.y - e.clientY)) {
      g.left -= e.clientX - g.x;
      g.top -= e.clientY - g.y;
      scrollCanvasTo(node, { left: g.left, top: g.top });
    }
    g.x = e.clientX;
    g.y = e.clientY;
    return true;
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (touches.current.delete(e.pointerId)) {
      settleZoom();
      e.preventDefault();
      e.stopPropagation();
      setPanning(touches.current.size > 0);
      return true;
    }
    const g = gesture.current;
    if (!g || e.pointerId !== g.pointer) return false;
    e.preventDefault();
    e.stopPropagation();
    const previous = middleTap.current;
    end();
    if (g.button === 1 && !g.moved && e.type !== "pointercancel") {
      if (
        previous &&
        e.timeStamp - previous.time <= 400 &&
        Math.hypot(e.clientX - previous.x, e.clientY - previous.y) <= 5
      ) {
        current.current.fit();
      } else {
        middleTap.current = { x: e.clientX, y: e.clientY, time: e.timeStamp };
      }
    }
    return true;
  };
  const click = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 1 && (!ignoreClick.current || e.detail === 0))
      return false;
    ignoreClick.current = false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  return {
    hand,
    setHand,
    zoomBy,
    resetZoom,
    frame,
    zoomSpeed,
    setZoomSpeed,
    display,
    down,
    move,
    up,
    click,
    end,
    className: panning ? "is-panning" : hand || space ? "is-pan-ready" : "",
  };
}
