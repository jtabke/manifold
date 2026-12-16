import { useRef, useState } from "react";
import { useShortcutMatcher } from "../app/useShortcutPreferences";
import { useValueGesture } from "../interaction/useValueGesture";
import { pair } from "./JointResults";
import { linkedScale } from "./linkedScale";
import "../styles/goalRail.css";

type Props = {
  label: string;
  unit: string;
  current: number;
  target: number;
  caseName?: string;
  achieved?: number;
  met?: boolean;
  mode: "target" | "atLeast" | "atMost";
  onChange: (value: number) => void;
};

// These are viewport edges, not limits on an outcome. Leave room to move
// even when the starting design already meets the requested value.
function viewport(current: number, target: number, achieved = current) {
  const low = Math.min(current, target, achieved);
  const high = Math.max(current, target, achieved);
  const pad = Math.max(Math.abs(current) / 4, high / 4 - low / 4) || 1;
  return linkedScale(
    Math.max(-Number.MAX_VALUE, low - pad),
    Math.min(Number.MAX_VALUE, high + pad),
    false,
  );
}

type Drag = { origin: number; width: number; start: number };

export function GoalRail({
  label,
  unit,
  current,
  target,
  caseName = "Nominal",
  achieved,
  met,
  mode,
  onChange,
}: Props) {
  const match = useShortcutMatcher();
  const [frozen, freeze] = useState<ReturnType<typeof viewport>>();
  const scale = frozen ?? viewport(current, target, achieved);
  const before = useRef(target);
  // Scale the endpoints separately so large opposite signs do not overflow.
  const shift = (start: number, fraction: number) => {
    if (!scale || fraction === 0) return start;
    const value = start + (scale.high * fraction - scale.low * fraction);
    if (!Number.isFinite(value)) return start;
    const rounded = Number(value.toPrecision(12));
    return Number.isFinite(rounded) ? rounded : value;
  };
  const move = (value: number) => {
    if (value !== target) onChange(value);
  };
  const gesture = useValueGesture<Drag, number>({
    preview: ({ origin, width, start }, x) =>
      move(shift(start, (x - origin) / width)),
    finish: () => freeze(undefined),
    revert: () => {
      freeze(undefined);
      move(before.current);
    },
    cancelKey: (event) =>
      ["canvas.undo", "canvas.redo"].includes(match(event) ?? ""),
  });
  if (!scale) return null;
  const position = (v: number) =>
    Math.max(0, Math.min(1, scale.fraction(v))) * 100 + "%";
  const relation = mode === "atLeast" ? "≥ " : mode === "atMost" ? "≤ " : "";
  const gap = achieved === undefined ? undefined : Math.abs(achieved - target);
  const reading =
    achieved === undefined
      ? met === false
        ? "Unresolved"
        : undefined
      : pair(target, achieved, unit, !met)[1] +
        (met
          ? " ✓"
          : gap && Number.isFinite(gap)
            ? " · " +
              Number(gap.toPrecision(3)) +
              (achieved < target ? " low" : " high")
            : "");
  const status = reading ? caseName + " " + reading : "Drag to adjust";
  return (
    <div className="jt-rail" data-met={met}>
      <div
        className="jt-rail-slider"
        role="slider"
        tabIndex={0}
        data-canvas-controls=""
        aria-label={"Adjust target for " + label}
        aria-valuemin={Math.min(scale.low, target)}
        aria-valuemax={Math.max(scale.high, target)}
        aria-valuenow={target}
        aria-valuetext={relation + target + " " + unit + " · " + status}
        title={
          "Drag the ring or use arrow keys · Shift for fine steps · Esc to cancel\nCurrent tick · " +
          current +
          " " +
          unit +
          (achieved === undefined
            ? ""
            : "\nResult dot · " + caseName + " " + achieved + " " + unit)
        }
        onPointerDown={(e) => {
          if (!e.isPrimary || frozen) return;
          const { left, width } = e.currentTarget.getBoundingClientRect();
          const center = left + width * scale.fraction(target);
          // Grab the ring without snapping its center to the pointer.
          const origin = Math.abs(e.clientX - center) < 10 ? e.clientX : center;
          if (
            !width ||
            !gesture.startPointer(e, {
              origin,
              width: e.shiftKey ? width * 10 : width,
              start: target,
            })
          )
            return;
          e.preventDefault();
          before.current = target;
          freeze(scale);
          e.currentTarget.focus({ preventScroll: true });
          gesture.movePointer(e, e.clientX);
        }}
        onPointerMove={(e) => gesture.movePointer(e, e.clientX)}
        onPointerUp={(e) => gesture.finishPointer(e, e.clientX)}
        onLostPointerCapture={gesture.cancel}
        onPointerCancel={gesture.cancel}
        onBlur={() => gesture.cancel()}
        onKeyDown={(e) => {
          const direction =
            e.key === "ArrowLeft" || e.key === "ArrowDown"
              ? -1
              : e.key === "ArrowRight" || e.key === "ArrowUp"
                ? 1
                : 0;
          if (!direction && e.key !== "Home" && e.key !== "End") return;
          e.preventDefault();
          e.stopPropagation();
          if (!gesture.startKey(e.key)) return;
          if (!frozen) {
            before.current = target;
            freeze(scale);
          }
          move(
            e.key === "Home"
              ? scale.low
              : e.key === "End"
                ? scale.high
                : shift(target, direction * (e.shiftKey ? 0.001 : 0.01)),
          );
        }}
        onKeyUp={(e) => gesture.finishKey(e.key)}
      >
        <span className="jt-rail-track" aria-hidden="true">
          <span
            className="jt-rail-path"
            style={{
              left: position(Math.min(current, target)),
              right: "calc(100% - " + position(Math.max(current, target)) + ")",
            }}
          />
          <span className="jt-rail-now" style={{ left: position(current) }} />
          <span className="jt-rail-thumb" style={{ left: position(target) }} />
          {achieved !== undefined && scale.contains(achieved) && (
            <span
              className="jt-rail-dot"
              style={{ left: position(achieved) }}
            />
          )}
        </span>
      </div>
      <small aria-hidden="true" title={status}>
        {reading ? (
          <>
            <span>{caseName}</span>
            {reading}
          </>
        ) : (
          status
        )}
      </small>
    </div>
  );
}
