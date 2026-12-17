import { memo, useId, useRef } from "react";
import { pointerValue, useValueGesture } from "../interaction/useValueGesture";
import { linkedScale } from "./linkedScale";
import { fmt } from "./designFormatting";
import "../styles/liveDesignMap.css";

type Axis = {
  name: string;
  unit: string;
  low: number;
  high: number;
  scale: number;
  offset: number;
};
type Sample = {
  match: boolean;
  score: number | null;
  pass: boolean | null;
};
type Position = [number, number];
type Field = {
  size: number;
  cells: (Sample | undefined)[];
  better: "higher" | "lower";
};
type Props = Field & {
  x: Axis;
  y: Axis;
  cursor: Position;
  pin?: Position;
  finding?: Position;
  overlay?: Position[];
  extend?: (axis: 0 | 1, value: number) => void;
  move: (x: number, y: number) => void;
};

const unit = (axis: Axis, value: number) => (value - axis.offset) / axis.scale;
const label = (axis: Axis, value: number) =>
  (fmt(unit(axis, value)) + " " + axis.unit).trim();
function ticks(axis: Axis) {
  const scale = linkedScale(axis.low, axis.high, false)!;
  const values = [0, 0.25, 0.5, 0.75, 1].map((t) => unit(axis, scale.value(t)));
  // Zoomed axes can have the same first few significant digits.
  for (let p = 5; p <= 17; p++) {
    const labels = values.map((v) => String(Number(v.toPrecision(p))));
    if (new Set(labels).size === values.length) return labels;
  }
  return values.map(String);
}

// Paint each nearest-sample footprint up to its halfway edges. Outer samples
// sit exactly on their bounds and get half a cell. Never infer a crossing
// between two samples. The small dots locate the tested matches.
const Samples = memo(function Samples({ cells, size, better }: Field) {
  const hatch = useId();
  const span = Math.max(1, size - 1);
  const colors = new Map<number, string>();
  let low = Infinity,
    high = -Infinity;
  for (const cell of cells) {
    if (cell?.pass == null || cell.score === null) continue;
    low = Math.min(low, cell.score);
    high = Math.max(high, cell.score);
  }
  const scale = linkedScale(low, high, false);
  let matches = "";
  for (const [index, cell] of cells.entries()) {
    if (!cell) continue;
    const x = index % size;
    const y = span - Math.floor(index / size);
    const box = "M" + (x - 0.5) + " " + (y - 0.5) + "h1v1h-1Z";
    let bin = -1;
    if (cell.pass !== null && cell.score !== null) {
      const fraction = scale?.fraction(cell.score) ?? 0.5;
      const ratio = better === "higher" ? fraction : 1 - fraction;
      bin = Math.round(ratio * 10) + (cell.match ? 11 : 0);
      if (cell.match) matches += "M" + x + " " + y + "h0";
    }
    colors.set(bin, (colors.get(bin) ?? "") + box);
  }
  const viewBox = "0 0 " + span + " " + span;
  return (
    <>
      <svg
        className="ldm-samples"
        aria-hidden="true"
        viewBox={viewBox}
        preserveAspectRatio="none"
      >
        <defs>
          <pattern
            id={hatch}
            width={span / 36}
            height={span / 36}
            patternUnits="userSpaceOnUse"
            viewBox="0 0 10 10"
            preserveAspectRatio="none"
          >
            <path
              d="M0 10L10 0"
              stroke="var(--canvas-warning)"
              strokeWidth="2"
              opacity=".5"
            />
          </pattern>
        </defs>
        <g shapeRendering="crispEdges">
          {Array.from(colors, ([bin, d]) => (
            <path
              key={bin}
              d={d}
              fill={
                bin === -1
                  ? "url(#" + hatch + ")"
                  : bin >= 11
                    ? "var(--canvas-success)"
                    : "var(--canvas-muted)"
              }
              fillOpacity={
                bin === -1
                  ? 1
                  : bin >= 11
                    ? 0.23 + (bin - 11) * 0.025
                    : 0.06 + bin * 0.019
              }
            />
          ))}
        </g>
      </svg>
      <svg
        className="ldm-matches"
        aria-hidden="true"
        viewBox={viewBox}
        preserveAspectRatio="none"
      >
        <path
          d={matches}
          stroke="var(--canvas-success)"
          strokeWidth="3"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </>
  );
});

export function LiveDesignMap({
  x,
  y,
  size,
  cells,
  better,
  cursor,
  pin,
  finding,
  overlay,
  extend,
  move,
}: Props) {
  const horizontal = linkedScale(x.low, x.high, false)!;
  const vertical = linkedScale(y.low, y.high, false)!;
  const initial = useRef(cursor);
  const drag = useValueGesture<DOMRect>({
    preview: (bounds, input, _target, final) => {
      if (final && extend) {
        const dx = input.clientX - bounds.left,
          dy = bounds.bottom - input.clientY;
        const extraX = Math.max(-dx, dx - bounds.width),
          extraY = Math.max(-dy, dy - bounds.height);
        if (Math.max(extraX, extraY) > 12) {
          const horizontal = extraX >= extraY;
          const a = horizontal ? x : y;
          const value =
            a.low +
            (a.high - a.low) *
              (horizontal ? dx / bounds.width : dy / bounds.height);
          if (Number.isFinite(value)) extend(horizontal ? 0 : 1, value);
        }
      }
      const u = Math.max(
        0,
        Math.min(1, (input.clientX - bounds.left) / bounds.width),
      );
      const v = Math.max(
        0,
        Math.min(1, 1 - (input.clientY - bounds.top) / bounds.height),
      );
      // Match the worker's coordinates exactly when picking a tested point.
      // Shift lets the user explore right up to the dot without snapping.
      const last = size - 1;
      const col = Math.round(u * last),
        row = Math.round(v * last);
      if (
        last > 0 &&
        !input.shiftKey &&
        cells[row * size + col]?.match &&
        Math.hypot(
          (u - col / last) * bounds.width,
          (v - row / last) * bounds.height,
        ) <= 5
      ) {
        const at = (a: Axis, n: number) =>
          n === last ? a.high : a.low + (a.high - a.low) * (n / last);
        move(at(x, col), at(y, row));
      } else move(horizontal.value(u), vertical.value(v));
    },
    finish: () => {},
    revert: () => move(...initial.current),
  });
  const position = ([u, v]: Position) => ({
    left: horizontal.fraction(u) * 100 + "%",
    top: (1 - vertical.fraction(v)) * 100 + "%",
  });
  const here = position(cursor);
  const ghost =
    pin && horizontal.contains(pin[0]) && vertical.contains(pin[1])
      ? position(pin)
      : undefined;
  const horizontalTicks = ticks(x);
  return (
    <div className="ldm-map">
      <div className="ldm-label" title={y.name}>
        <span>↑ {y.name}</span>
        <b>{label(y, cursor[1])}</b>
      </div>
      <div className="ldm-y" aria-hidden="true">
        {ticks(y)
          .reverse()
          .map((t, i) => (
            <span key={i} title={t}>
              {t}
            </span>
          ))}
      </div>
      <div
        className="ldm-field"
        role="group"
        aria-label="Design field"
        aria-description={
          x.name +
          " " +
          label(x, cursor[0]) +
          ", " +
          y.name +
          " " +
          label(y, cursor[1]) +
          ". Click, drag or use arrow keys. Hold Shift for fine steps or to bypass snapping."
        }
        tabIndex={0}
        onPointerDown={(e) => {
          if (
            !e.isPrimary ||
            !drag.startPointer(e, e.currentTarget.getBoundingClientRect())
          )
            return;
          initial.current = cursor;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          drag.movePointer(e, pointerValue(e));
        }}
        onPointerMove={(e) => {
          if (!drag.pointer(e)) return;
          e.stopPropagation();
          drag.movePointer(e, pointerValue(e));
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          drag.finishPointer(e, pointerValue(e), true);
        }}
        onPointerCancel={drag.cancel}
        onLostPointerCapture={drag.cancel}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape" && drag.pointer()) {
            e.preventDefault();
            e.stopPropagation();
            drag.cancel();
            return;
          }
          const dx =
            Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
          const dy =
            Number(e.key === "ArrowUp") - Number(e.key === "ArrowDown");
          if (!dx && !dy) return;
          e.preventDefault();
          e.stopPropagation();
          if (drag.pointer()) return;
          const step = (e.shiftKey ? 0.1 : 1) / Math.max(1, size - 1);
          move(
            dx
              ? horizontal.value(horizontal.fraction(cursor[0]) + step * dx)
              : cursor[0],
            dy
              ? vertical.value(vertical.fraction(cursor[1]) + step * dy)
              : cursor[1],
          );
        }}
      >
        <Samples size={size} cells={cells} better={better} />
        {overlay && (
          <svg
            className="ldm-matches ldm-overlay"
            aria-hidden="true"
            fill="none"
            stroke="var(--canvas-accent)"
            opacity=".8"
          >
            {overlay.map(([u, v], i) => {
              if (!horizontal.contains(u) || !vertical.contains(v)) return null;
              const { left, top } = position([u, v]);
              return <circle key={i} cx={left} cy={top} r="4" />;
            })}
          </svg>
        )}
        <svg aria-hidden="true" className="ldm-guides">
          <line x1={here.left} x2={here.left} y2="100%" />
          <line y1={here.top} y2={here.top} x2="100%" />
          {ghost && (
            <line
              x1={ghost.left}
              y1={ghost.top}
              x2={here.left}
              y2={here.top}
              className="ldm-link"
            />
          )}
        </svg>
        {ghost && <span className="ldm-pin" style={ghost} />}
        <span className="ldm-cursor" style={here} />
        {finding &&
          horizontal.contains(finding[0]) &&
          vertical.contains(finding[1]) && (
            <span
              aria-hidden="true"
              className="ldm-finding"
              style={position(finding)}
            />
          )}
      </div>
      <div
        className="ldm-x"
        data-long={horizontalTicks.some((t) => t.length > 7)}
        aria-hidden="true"
      >
        {horizontalTicks.map((t, i) => (
          <span title={t} key={i} style={{ left: i * 25 + "%" }}>
            {t}
          </span>
        ))}
      </div>
      <div className="ldm-label" title={x.name}>
        <span>→ {x.name}</span>
        <b>{label(x, cursor[0])}</b>
      </div>
    </div>
  );
}
