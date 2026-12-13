import { useLayoutEffect, useMemo } from "react";
import { useValueGesture } from "../interaction/useValueGesture";
import type { ParameterControl } from "../modelParameterControls";
import { worksheetInputUnit } from "../worksheetInputUnit";
import type { Scrub } from "./Interactions";
import type { Statement } from "../../notebook/math";

const precision = (value: number) => Number(value.toPrecision(5));

/** A second input for the existing numeric gesture. Each drag or held key
 * previews the worksheet, then finishes or reverts once through the same owner. */
export function ParameterSlider({
  control,
  scrub,
  statement,
  label,
}: {
  control: ParameterControl;
  scrub: Scrub;
  statement: Statement;
  label: string;
}) {
  const unit = worksheetInputUnit(statement, scrub.quantity);
  // The projected value changes while dragging. Keep the track anchored to the
  // accepted version until the gesture has finished, including a held key.
  const range = useMemo(
    () =>
      scrub.range ?? {
        low: unit.toBase(control.low),
        high: unit.toBase(control.high),
        step: control.step * unit.scale,
      },
    [scrub.version, control.input, scrub.range],
  );
  const { low, high, step } = range;
  const value = scrub.quantity.value;
  const bound = (n: number) => Math.max(low, Math.min(high, n));
  const nudge = (start: number, ticks: number, fine: boolean) =>
    bound(
      scrub.worksheet?.nudge(start, step, ticks, fine) ??
        start + (ticks * step) / (fine ? 10 : 1),
    );
  const gesture = useValueGesture<
    { left: number; width: number; start: number },
    number
  >({
    preview: ({ left, width, start }, x, target) => {
      const fraction = Math.min(1, Math.max(0, (x - left) / width));
      const next =
        fraction === 0
          ? low
          : fraction === 1
            ? high
            : nudge(
                start,
                Math.round((low + fraction * (high - low) - start) / step),
                false,
              );
      scrub.explore(next, target);
    },
    finish: scrub.finish,
    revert: scrub.revert,
  });
  useLayoutEffect(() => () => gesture.cancel(), [scrub.version, control.input]);
  const position = (bound(value) - low) / (high - low);
  const min = precision(unit.fromBase(low)),
    max = precision(unit.fromBase(high));
  return (
    <div className="mx-slider-row">
      <span aria-hidden="true">{min}</span>
      <div
        className="mx-slider"
        tabIndex={0}
        role="slider"
        data-canvas-controls=""
        aria-label={`Adjust ${label}`}
        title={`${min} – ${max} ${unit.label} · Arrow keys to adjust · Shift for fine steps`}
        aria-valuemin={unit.fromBase(low)}
        aria-valuemax={unit.fromBase(high)}
        aria-valuenow={unit.fromBase(value)}
        aria-valuetext={unit.format(value)}
        onPointerDown={(e) => {
          const { left, width } = e.currentTarget.getBoundingClientRect();
          if (!width || !gesture.startPointer(e, { left, width, start: value }))
            return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          gesture.movePointer(e, e.clientX);
        }}
        onPointerMove={(e) => gesture.movePointer(e, e.clientX)}
        onPointerUp={(e) => gesture.finishPointer(e, e.clientX)}
        onLostPointerCapture={gesture.cancel}
        onPointerCancel={gesture.cancel}
        onBlur={() => gesture.cancel()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          const ticks = (
            {
              ArrowLeft: -1,
              ArrowDown: -1,
              ArrowRight: 1,
              ArrowUp: 1,
              PageUp: 10,
              PageDown: -10,
              Home: 0,
              End: 0,
            } as Record<string, number>
          )[e.key];
          if (typeof ticks !== "number") return;
          e.preventDefault();
          e.stopPropagation();
          if (!gesture.startKey(e.key)) return;
          scrub.explore(
            e.key === "Home"
              ? low
              : e.key === "End"
                ? high
                : nudge(value, ticks, e.shiftKey),
            e.currentTarget,
          );
        }}
        onKeyUp={(e) => gesture.finishKey(e.key)}
      >
        <span style={{ width: position * 100 + "%" }} />
      </div>
      <span aria-hidden="true">{max}</span>
    </div>
  );
}
