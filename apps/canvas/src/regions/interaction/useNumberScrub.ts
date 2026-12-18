/** Number representations delegate input to a stable element; AST leaves own no gesture state. */
import {
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type FocusEvent,
} from "react";
import type { Quantity } from "../../notebook/math";
import type { VariationRange, worksheetScrub } from "../exploration";
import { pointerValue, useValueGesture } from "./useValueGesture";

export type Scrub = {
  quantity: Quantity;
  version: unknown;
  range?: VariationRange;
  /** Worksheet handles use decimal ticks. Other numeric controls keep continuous drag. */
  worksheet?: ReturnType<typeof worksheetScrub>;
  explore: (value: number, anchor?: Element) => void;
  finish: () => void;
  revert: () => void;
};
export type NumberInput = {
  scrub?: Scrub;
  edit?: (anchor?: Element, point?: { x: number; y: number }) => void;
};
export const numberScrubAttributes = (
  name: string,
  scrub?: Scrub,
  title?: string,
) => ({
  role: "button",
  tabIndex: 0,
  "aria-label": name,
  className: `er-number ${scrub ? "er-scrubbable" : ""}`,
  title: title || (scrub ? "Drag to vary · click to edit" : "Click to edit"),
});

export function useNumberScrub(options: {
  read: (control: Element) => NumberInput | undefined;
}) {
  const latest = useRef(options);
  latest.current = options;
  const active = useRef<
    { control: Element; version: unknown; revert: () => void } | undefined
  >(undefined);
  const click = useRef<{ port: NumberInput; control: Element } | undefined>(
    undefined,
  );
  // Logical focus outlives a completed key cycle and survives replacement of its leaf.
  const focused = useRef<Element | undefined>(undefined);
  const suppress = useRef(false);
  const readActive = () =>
    active.current && latest.current.read(active.current.control);
  const dragTick = 5;
  const gesture = useValueGesture<{
    x: number;
    start: number;
    step: number;
    worksheet?: Scrub["worksheet"];
  }>({
    preview: ({ x, start, step, worksheet }, sample, anchor) => {
      const scrub = readActive()?.scrub;
      if (!scrub || scrub.version !== active.current?.version) return;
      const dx = sample.clientX - x;
      const value = worksheet
        ? worksheet.nudge(
            start,
            step,
            Math.trunc(dx / dragTick),
            sample.shiftKey,
          )
        : start + dx * (sample.shiftKey ? step / 10 : step);
      scrub.explore(value, anchor);
    },
    finish: () => {
      const activeInput = active.current;
      const scrub = readActive()?.scrub;
      active.current = undefined;
      if (scrub && scrub.version === activeInput?.version) scrub.finish();
      else activeInput?.revert();
    },
    revert: () => {
      const revert = readActive()?.scrub?.revert || active.current?.revert;
      active.current = undefined;
      click.current = undefined;
      suppress.current = true;
      revert?.();
    },
  });
  useLayoutEffect(() => {
    const scrub = readActive()?.scrub;
    if (active.current && (!scrub || scrub.version !== active.current.version))
      gesture.cancel();
  });
  return {
    cancel() {
      gesture.cancel();
      focused.current = undefined;
    },
    events: {
      onPointerDown(event: PointerEvent<Element>) {
        if (active.current) {
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        const control = event.target as Element,
          port = latest.current.read(control);
        if (!port?.scrub) return false;
        const { quantity, range, worksheet } = port.scrub;
        const start = quantity.value;
        const base = quantity.absolute ? start - 273.15 : start;
        if (
          !gesture.startPointer(event, {
            x: event.clientX,
            start,
            step:
              range?.step || worksheet?.step || Math.abs(base) / 180 || 0.01,
            worksheet,
          })
        )
          return false;
        active.current = {
          control,
          version: port.scrub.version,
          revert: port.scrub.revert,
        };
        focused.current = control;
        suppress.current = true;
        click.current = undefined;
        // Focus/capture belong to the stable host, never the replaceable MathML leaf.
        event.preventDefault();
        (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        return true;
      },
      onPointerMove(event: PointerEvent<Element>) {
        const input = gesture.pointer(event);
        if (!input) return false;
        event.stopPropagation();
        const port = readActive();
        if (!port?.scrub) {
          gesture.cancel(event);
          return true;
        }
        if (
          !input.moved &&
          Math.abs(event.clientX - input.data.x) <
            (input.data.worksheet ? dragTick : 4)
        )
          return true;
        gesture.movePointer(event, pointerValue(event));
        return true;
      },
      onPointerUp(event: PointerEvent<Element>) {
        const input = gesture.pointer(event);
        if (!input) return false;
        event.stopPropagation();
        const crossedThreshold =
          Math.abs(event.clientX - input.data.x) >=
          (input.data.worksheet ? dragTick : 4);
        suppress.current = input.moved || crossedThreshold;
        const port = readActive();
        if (!suppress.current && port)
          click.current = { port, control: active.current!.control };
        gesture.finishPointer(event, pointerValue(event), crossedThreshold);
        active.current = undefined;
        return true;
      },
      onPointerCancel: gesture.cancel,
      onLostPointerCapture: gesture.cancel,
      onBlur(event: FocusEvent<Element>) {
        // Only the deliberate leaf-to-host handoff retains ownership. Navigation to any
        // other element, including another descendant of this row, ends held input.
        if (event.relatedTarget === event.currentTarget) return;
        gesture.cancel();
        focused.current = undefined;
      },
      onClick(event: MouseEvent<Element>) {
        if (suppress.current) {
          suppress.current = false;
          click.current = undefined;
          // A keyboard/assistive-technology click is independent of the last pointer.
          if (event.detail !== 0) {
            event.preventDefault();
            event.stopPropagation();
            return true;
          }
        }
        const control = click.current?.control || (event.target as Element);
        const port = click.current?.port || latest.current.read(control);
        click.current = undefined;
        if (!port?.edit) return false;
        event.stopPropagation();
        port.edit(control, { x: event.clientX, y: event.clientY });
        return true;
      },
      onKeyDown(event: KeyboardEvent<Element>) {
        if (event.key === "Tab") {
          gesture.cancel();
          focused.current = undefined;
          return false; // Preserve the browser's sequential focus navigation.
        }
        const target = event.target as Element,
          direct = latest.current.read(target),
          control = direct
            ? target
            : active.current?.control || focused.current,
          port = direct || (control && latest.current.read(control));
        if (port?.scrub && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
          event.preventDefault();
          event.stopPropagation();
          if (!gesture.startKey(event.key)) return true;
          focused.current = control;
          active.current ??= {
            control: control!,
            version: port.scrub.version,
            revert: port.scrub.revert,
          };
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
          const { quantity: q, range, worksheet } = port.scrub;
          const base = q.absolute ? q.value - 273.15 : q.value;
          const step =
            range?.step || worksheet?.step || Math.abs(base) / 100 || 0.01;
          const direction = event.key === "ArrowRight" ? 1 : -1;
          const value = worksheet
            ? worksheet.nudge(q.value, step, direction, event.shiftKey)
            : q.value + direction * step * (event.shiftKey ? 0.1 : 1);
          port.scrub.explore(value, event.currentTarget);
          return true;
        }
        if (event.key === "Enter" && port?.edit) {
          event.preventDefault();
          event.stopPropagation();
          gesture.cancel();
          port.edit(event.currentTarget);
          return true;
        }
        if (event.key === "Escape" && port?.scrub) {
          const wasActive = !!active.current;
          gesture.cancel();
          port.scrub.revert();
          if (wasActive) {
            event.preventDefault();
            event.stopPropagation();
          }
          return true;
        }
        return false;
      },
      onKeyUp(event: KeyboardEvent<Element>) {
        if (!active.current || !["ArrowLeft", "ArrowRight"].includes(event.key))
          return;
        event.stopPropagation();
        gesture.finishKey(event.key);
      },
    },
  };
}
