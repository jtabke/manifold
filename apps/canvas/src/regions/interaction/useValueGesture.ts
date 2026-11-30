/** Transient numeric input only. Completion delegates acceptance to the existing exploration owner. */
import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { isDialogEvent } from "./modalInput";

type PointerInput<T> = {
  kind: "pointer";
  id: number;
  target: Element;
  data: T;
  moved: boolean;
};
type Input<T> = PointerInput<T> | { kind: "keyboard"; key: string };
type Cancellation = Event | { pointerId?: number };

export type PointerValue = Pick<
  ReactPointerEvent<Element>,
  "clientX" | "clientY" | "shiftKey"
>;
export const pointerValue = ({ clientX, clientY, shiftKey }: PointerValue) => ({
  clientX,
  clientY,
  shiftKey,
});

export function useValueGesture<T, Value = PointerValue>(options: {
  preview: (data: T, value: Value, target: Element, final: boolean) => void;
  finish: () => void;
  revert: () => void;
  cancelKey?: (event: KeyboardEvent) => boolean;
}) {
  // Undefined is idle; a pointer and keyboard can never own this input simultaneously.
  const input = useRef<Input<T> | undefined>(undefined);
  const latest = useRef(options);
  latest.current = options;
  const [moving, setMoving] = useState(false);
  const frame = useRef<number | undefined>(undefined);
  const pending = useRef<{ value: Value } | undefined>(undefined);
  const clearFrame = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    pending.current = undefined;
  };
  const clear = () => {
    clearFrame();
    input.current = undefined;
    setMoving(false);
  };
  const cancel = (event?: Cancellation) => {
    const active = input.current;
    if (!active) return;
    if (
      event &&
      "pointerId" in event &&
      (active.kind !== "pointer" || event.pointerId !== active.id)
    )
      return;
    clear();
    // Clear ownership before release: synchronous capture loss is cancellation, not completion.
    if (active.kind === "pointer" && active.target.hasPointerCapture(active.id))
      active.target.releasePointerCapture(active.id);
    latest.current.revert();
  };
  useLayoutEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!input.current || isDialogEvent(event)) return;
      if (event.key === "Escape" || latest.current.cancelKey?.(event)) {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }
    };
    const visibility = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", visibility);
      cancel();
    };
  }, []);
  const pointer = (event?: { pointerId: number }) => {
    const active = input.current;
    return active?.kind === "pointer" &&
      (!event || active.id === event.pointerId)
      ? active
      : undefined;
  };
  return {
    moving,
    startPointer(event: ReactPointerEvent<Element>, data: T) {
      if (event.button !== 0 || input.current) return false;
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      input.current = {
        kind: "pointer",
        id: event.pointerId,
        target: event.currentTarget,
        data,
        moved: false,
      };
      return true;
    },
    pointer,
    movePointer(event: { pointerId: number }, value: Value) {
      const active = pointer(event);
      if (!active) return;
      if (!active.moved) {
        active.moved = true;
        setMoving(true);
      }
      pending.current = { value };
      if (frame.current !== undefined) return;
      frame.current = requestAnimationFrame(() => {
        const next = pending.current;
        frame.current = undefined;
        pending.current = undefined;
        if (input.current === active && next)
          latest.current.preview(active.data, next.value, active.target, false);
      });
    },
    finishPointer(
      event: { pointerId: number },
      value: Value,
      crossedThreshold = false,
    ) {
      const active = pointer(event);
      if (!active) return;
      clear();
      // Let native pointer-up release capture; early release can retarget the ensuing click.
      if (active.moved || crossedThreshold) {
        latest.current.preview(active.data, value, active.target, true);
        latest.current.finish();
      }
    },
    startKey(key: string) {
      if (input.current?.kind === "pointer") return false;
      input.current = { kind: "keyboard", key };
      return true;
    },
    finishKey(key: string) {
      const active = input.current;
      if (active?.kind !== "keyboard" || active.key !== key) return;
      clear();
      latest.current.finish();
    },
    cancel,
  };
}
