import {
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import "../styles/designGesture.css";

export type BrushControls = {
  brushMode: boolean;
  brush: (indices: number[]) => void;
  peek?: (index?: number) => void;
  previewIndex?: number;
};

export type Position = { u: number; v: number };
type Box = { left: number; top: number; right: number; bottom: number };

type Pointer = PointerEvent<HTMLDivElement>;
type Gesture = {
  id: number;
  origin: Position;
  original: number;
  last: number;
  marking: boolean;
};

const clamp = (x: number) => Math.max(0, Math.min(x, 100));

// Both plots can be zoomed inside a pinned view. Use viewport coordinates
// and the painted bounds, independent of the worksheet's current scale.
function relative(e: Pointer) {
  const rect = e.currentTarget.getBoundingClientRect();
  return {
    u: clamp((100 * (e.clientX - rect.left)) / rect.width),
    v: clamp((100 * (e.clientY - rect.top)) / rect.height),
    width: rect.width,
    height: rect.height,
  };
}
function bounds(a: Position, b: Position): Box {
  return {
    left: Math.min(a.u, b.u),
    right: Math.max(a.u, b.u),
    top: Math.min(a.v, b.v),
    bottom: Math.max(a.v, b.v),
  };
}

export function useDesignGesture({
  index,
  selection,
  brush,
  brushMode,
  pick,
  hit,
  within,
  peek,
  previewIndex,
  visible = true,
  oneAxis = false,
}: BrushControls & {
  index: number;
  selection?: number[];
  pick: (index: number) => void;
  hit: (p: ReturnType<typeof relative>) => number;
  within: (area: Box) => number[];
  visible?: boolean;
  oneAxis?: boolean;
}) {
  const gesture = useRef<Gesture | null>(null);
  const [area, draw] = useState<Box>();
  function sample(g: Gesture, p: ReturnType<typeof relative>, initial = false) {
    const next = hit(p);
    // Clicking the existing probe also activates its pinned view's readouts.
    if (next === g.last && !initial) return;
    g.last = next;
    pick(next);
  }
  function finish(el: HTMLDivElement, g: Gesture) {
    gesture.current = null;
    if (el.hasPointerCapture(g.id)) el.releasePointerCapture(g.id);
    draw(undefined);
  }
  function abort(el: HTMLDivElement, g: Gesture) {
    finish(el, g);
    if (g.last !== g.original) pick(g.original);
  }
  function cancel(e: Pointer) {
    const g = gesture.current;
    if (g?.id === e.pointerId) abort(e.currentTarget, g);
    else if (!g) peek?.();
  }
  return {
    handlers: {
      onPointerDown(e: Pointer) {
        e.stopPropagation();
        if (e.button !== 0 || !e.isPrimary || gesture.current) return;
        e.preventDefault();
        const el = e.currentTarget;
        el.focus({ preventScroll: true });
        el.setPointerCapture(e.pointerId);
        const origin = relative(e);
        const g = {
          id: e.pointerId,
          origin,
          original: index,
          last: index,
          marking: brushMode || e.shiftKey,
        };
        gesture.current = g;
        peek?.();
        if (g.marking) draw(bounds(origin, origin));
        else sample(g, origin, true);
      },
      onPointerMove(e: Pointer) {
        const g = gesture.current;
        if (!g) {
          if (!peek || e.pointerType === "touch" || !e.isPrimary) return;
          // A pointer crossing a chart during a drag elsewhere isn't probing it.
          const next =
            brushMode || e.shiftKey || e.buttons ? undefined : hit(relative(e));
          const preview = next === index ? undefined : next;
          if (preview !== previewIndex) peek(preview);
          return;
        }
        if (e.pointerId !== g.id) return;
        e.stopPropagation();
        const p = relative(e);
        if (g.marking) draw(bounds(g.origin, p));
        else sample(g, p);
      },
      onPointerLeave() {
        peek?.();
      },
      onPointerUp(e: Pointer) {
        const g = gesture.current;
        if (!g || g.id !== e.pointerId) return;
        e.stopPropagation();
        const p = relative(e);
        finish(e.currentTarget, g);
        if (!g.marking) return sample(g, p);
        const box = bounds(g.origin, p);
        // A click in brush mode selects the same point as a probe click.
        const tap =
          ((box.right - box.left) * p.width) / 100 < 3 &&
          ((box.bottom - box.top) * p.height) / 100 < 3;
        brush(tap ? [hit(p)] : within(box));
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onClick(e: MouseEvent) {
        e.stopPropagation();
      },
      onDoubleClick(e: MouseEvent) {
        e.stopPropagation();
      },
      onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
        const g = gesture.current;
        if (g) {
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Escape") abort(e.currentTarget, g);
        } else if (e.key === " " && visible) {
          e.preventDefault();
          e.stopPropagation();
          if (e.repeat) return;
          peek?.();
          const next = new Set(selection);
          if (!next.delete(index)) next.add(index);
          brush([...next].sort((a, b) => a - b));
        }
      },
    },
    rectangle: area && (
      <div
        className="ds-brush-rect"
        aria-hidden="true"
        style={{
          left: area.left + "%",
          top: oneAxis ? 0 : area.top + "%",
          width: area.right - area.left + "%",
          height: oneAxis ? "100%" : area.bottom - area.top + "%",
        }}
      />
    ),
  };
}

export function PreviewMarker({ u, v, index }: Position & { index: number }) {
  return (
    <span
      role="img"
      className="ds-preview-marker"
      aria-label={"Preview · point #" + index}
    >
      <span style={{ left: u + "%" }} />
      <span style={{ top: v + "%" }} />
      <b style={{ left: u + "%", top: v + "%" }} />
    </span>
  );
}

export function ReferenceMarker({ u, v, index }: Position & { index: number }) {
  return (
    <span
      role="img"
      className="ds-reference"
      aria-label={"Reference A · point #" + index}
      style={{ left: u + "%", top: v + "%" }}
    >
      <b
        style={{
          [u > 92 ? "right" : "left"]: 12,
          [v > 85 ? "bottom" : "top"]: v < 15 || v > 85 ? 9 : -1,
        }}
      >
        A
      </b>
    </span>
  );
}
