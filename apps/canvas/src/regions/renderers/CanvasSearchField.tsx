import { memo, useId, useRef, useState } from "react";
import {
  pointerValue,
  useValueGesture,
  type PointerValue,
} from "../interaction/useValueGesture";
import type { Cell } from "../liveDesign.worker";
import { fmt } from "./designFormatting";
import { linkedScale } from "./linkedScale";
import "../styles/canvasSearchField.css";

type Axis = {
  name: string;
  unit: string;
  low: number;
  high: number;
  scale: number;
  offset: number;
};
type Position = [number, number];
type Field = {
  size: number;
  cells: (Cell | undefined)[];
  better: "higher" | "lower";
  limit?: number;
};
type Props = Field & {
  x: Axis;
  y: Axis;
  cursor: Position;
  pin?: Position;
  linked?: Position;
  label?: { score?: number | null; match?: boolean };
  finding?: Position;
  overlay?: Position[];
  move: (x: number, y: number) => void;
  compact: boolean;
  scoreUnit?: string;
  axisControl: (i: number) => React.ReactNode;
};

const title = (a: Axis) => (a.unit ? a.name + " (" + a.unit + ")" : a.name);
const display = (a: Axis, value: number) => (value - a.offset) / a.scale;
const label = (a: Axis, value: number) =>
  (fmt(display(a, value)) + " " + a.unit).trim();
// Keep sampled positions bit-for-bit consistent with the field worker.
const sample = (a: Axis, k: number, last: number) =>
  k === last ? a.high : a.low + (a.high - a.low) * (k / last);

function ticks(axis: Axis) {
  const values = [0, 1, 2, 3, 4].map((i) => display(axis, sample(axis, i, 4)));
  for (let p = 4; p <= 17; p++) {
    const labels = values.map((v) => String(Number(v.toPrecision(p))));
    if (new Set(labels).size === values.length) return labels;
  }
  return values.map(String);
}

// The worker can omit the selected goal limit so it can be scrubbed locally.
function status(c: Cell | undefined, { better, limit }: Field) {
  if (!c) return "Pending";
  if (c.pass === null || c.score === null) return "Unresolved";
  if (!c.pass) return "Failed check";
  if (
    !c.match ||
    (limit !== undefined &&
      (better === "higher" ? c.score < limit : c.score > limit))
  )
    return "Outside limits";
  return "Match";
}

const Samples = memo(function Samples(field: Field) {
  const { size, cells, better } = field;
  const last = size - 1;
  const hatch = useId();
  const bands = new Map<number, string>();
  let low = Infinity,
    high = -Infinity;
  for (const c of cells) {
    if (c?.pass == null || c.score === null) continue;
    low = Math.min(low, c.score);
    high = Math.max(high, c.score);
  }
  const scale = linkedScale(low, high, false);
  let boundary = "",
    hits = "",
    misses = "";
  const missed = (i: number) => {
    const state = status(cells[i], field);
    return state === "Outside limits" || state === "Failed check";
  };
  for (const [i, c] of cells.entries()) {
    if (!c) continue;
    const x = i % size,
      y = last - Math.floor(i / size);
    const box = "M" + (x - 0.5) + " " + (y - 0.5) + "h1v1h-1Z";
    let band = -1;
    if (c.pass !== null && c.score !== null) {
      const t = scale?.fraction(c.score) ?? 0.5;
      const match = status(c, field) === "Match";
      band =
        Math.round(12 * (better === "higher" ? t : 1 - t)) + (match ? 13 : 0);
      const dot = "M" + x + " " + y + "h0";
      if (match) {
        hits += dot;
        // Outline shared footprint edges only. Never interpolate a threshold
        // crossing or draw one against a pending or unresolved neighbor.
        if (x && missed(i - 1))
          boundary += "M" + (x - 0.5) + " " + (y - 0.5) + "v1";
        if (x < last && missed(i + 1))
          boundary += "M" + (x + 0.5) + " " + (y - 0.5) + "v1";
        if (y && missed(i + size))
          boundary += "M" + (x - 0.5) + " " + (y - 0.5) + "h1";
        if (y < last && missed(i - size))
          boundary += "M" + (x - 0.5) + " " + (y + 0.5) + "h1";
      } else misses += dot;
    }
    bands.set(band, (bands.get(band) ?? "") + box);
  }
  const viewBox = "0 0 " + last + " " + last;
  return (
    <>
      <svg
        className="csf-samples"
        aria-hidden="true"
        viewBox={viewBox}
        preserveAspectRatio="none"
      >
        <defs>
          <pattern
            id={hatch}
            width={10}
            height={10}
            patternUnits="userSpaceOnUse"
            patternTransform={`scale(${last / 500} ${last / 200})`}
          >
            <path
              d="M0 10L10 0"
              stroke="var(--canvas-warning)"
              strokeWidth="2"
              opacity=".55"
            />
          </pattern>
        </defs>
        <g shapeRendering="crispEdges">
          {Array.from(bands, ([band, d]) => (
            <path
              key={band}
              d={d}
              fill={
                band < 0
                  ? "url(#" + hatch + ")"
                  : band >= 13
                    ? "var(--canvas-success)"
                    : "var(--canvas-muted)"
              }
              fillOpacity={
                band < 0
                  ? 1
                  : band >= 13
                    ? 0.16 + (band - 13) * 0.02
                    : 0.035 + band * 0.014
              }
            />
          ))}
        </g>
        <path
          d={boundary}
          stroke="var(--canvas-success)"
          opacity=".75"
          vectorEffect="non-scaling-stroke"
          strokeLinecap="square"
        />
      </svg>
      <svg
        aria-hidden="true"
        className="csf-points"
        viewBox={viewBox}
        preserveAspectRatio="none"
        strokeLinecap="round"
      >
        <path
          d={misses}
          stroke="var(--canvas-muted)"
          opacity=".55"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={hits}
          stroke="var(--canvas-success)"
          strokeWidth="3.25"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </>
  );
});

function locate(bounds: DOMRect, e: PointerValue, last: number) {
  const u = Math.max(0, Math.min(1, (e.clientX - bounds.left) / bounds.width));
  const v = Math.max(
    0,
    Math.min(1, (bounds.bottom - e.clientY) / bounds.height),
  );
  return { u, v, col: Math.round(u * last), row: Math.round(v * last) };
}

export function CanvasSearchField(props: Props) {
  const {
    x,
    y,
    size,
    cells,
    cursor,
    pin,
    finding,
    overlay,
    move,
    better,
    limit,
    compact,
    scoreUnit,
  } = props;
  const horizontal = linkedScale(x.low, x.high, false)!;
  const vertical = linkedScale(y.low, y.high, false)!;
  const last = size - 1;
  const initial = useRef(cursor);
  const [hover, setHover] = useState<number>();
  const drag = useValueGesture<DOMRect>({
    preview(bounds, e) {
      const { u, v, col, row } = locate(bounds, e, last);
      const near =
        Math.hypot(
          (u - col / last) * bounds.width,
          (v - row / last) * bounds.height,
        ) <= 6;
      if (!e.shiftKey && near && cells[row * size + col])
        move(sample(x, col, last), sample(y, row, last));
      else move(horizontal.value(u), vertical.value(v));
    },
    finish: () => {},
    revert: () => move(...initial.current),
  });
  function position(point?: Position) {
    if (
      !point ||
      !horizontal.contains(point[0]) ||
      !vertical.contains(point[1])
    )
      return;
    return {
      left: horizontal.fraction(point[0]) * 100 + "%",
      top: (1 - vertical.fraction(point[1])) * 100 + "%",
    };
  }
  const here = position(cursor),
    shared = position(props.linked),
    reference = position(pin),
    suggestion = position(finding);
  const marker = shared ?? here;
  const hovered =
    hover !== undefined && hover < size * size ? hover : undefined;
  const col = (hovered ?? 0) % size,
    row = Math.floor((hovered ?? 0) / size);
  const cell = hovered === undefined ? undefined : cells[hovered];
  const state = status(cell, props);
  const labels = ticks(x);
  return (
    <div className="csf" data-compact={compact} data-canvas-controls="">
      <span className="csf-axis csf-y" title={title(y)}>
        {props.axisControl(1)}
      </span>
      <div className="csf-y-ticks" aria-hidden="true">
        {ticks(y)
          .reverse()
          .map((t, i) => (
            <span key={i} title={t}>
              {t}
            </span>
          ))}
      </div>
      <div
        className="csf-field"
        role="group"
        aria-label="Design field"
        aria-description={`${x.name} ${label(x, cursor[0])}, ${y.name} ${label(y, cursor[1])}. Click, drag or use arrow keys. Hold Shift for fine steps or to bypass snapping.`}
        tabIndex={0}
        onPointerDown={(e) => {
          if (
            !e.isPrimary ||
            !drag.startPointer(e, e.currentTarget.getBoundingClientRect())
          )
            return;
          initial.current = cursor;
          setHover(undefined);
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          drag.movePointer(e, pointerValue(e));
        }}
        onPointerMove={(e) => {
          if (!e.isPrimary) return;
          e.stopPropagation();
          if (drag.pointer(e)) drag.movePointer(e, pointerValue(e));
          else if (!e.buttons && e.pointerType !== "touch") {
            const { col, row } = locate(
              e.currentTarget.getBoundingClientRect(),
              e,
              last,
            );
            setHover(row * size + col);
          }
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerUp={(e) => {
          e.stopPropagation();
          drag.finishPointer(e, pointerValue(e), true);
        }}
        onPointerCancel={drag.cancel}
        onLostPointerCapture={drag.cancel}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") setHover(undefined);
          const dx =
            Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft");
          const dy =
            Number(e.key === "ArrowUp") - Number(e.key === "ArrowDown");
          if (!dx && !dy) return;
          e.preventDefault();
          e.stopPropagation();
          if (drag.pointer()) return;
          setHover(undefined);
          const step = (e.shiftKey ? 0.1 : 1) / last;
          move(
            dx
              ? horizontal.value(horizontal.fraction(cursor[0]) + dx * step)
              : cursor[0],
            dy
              ? vertical.value(vertical.fraction(cursor[1]) + dy * step)
              : cursor[1],
          );
        }}
      >
        <Samples size={size} cells={cells} better={better} limit={limit} />
        <svg
          aria-hidden="true"
          className="csf-guides"
          fill="none"
          stroke="var(--canvas-accent)"
        >
          {overlay?.map((point, i) => {
            const p = position(point);
            return p ? (
              <circle key={i} cx={p.left} cy={p.top} r="4" opacity=".85" />
            ) : null;
          })}
          {here && (
            <g strokeDasharray="3 4" opacity=".75">
              <line x1={here.left} x2={here.left} y2="100%" />
              <line y1={here.top} y2={here.top} x2="100%" />
              {reference && (
                <line
                  stroke="var(--canvas-text)"
                  strokeWidth="1.5"
                  x1={reference.left}
                  y1={reference.top}
                  x2={here.left}
                  y2={here.top}
                />
              )}
            </g>
          )}
        </svg>
        {shared && (
          <span className="csf-linked" style={shared} aria-hidden="true" />
        )}
        {reference && <span className="csf-pin" style={reference} />}
        {here && <span className="csf-cursor" style={here} />}
        {suggestion && <span className="csf-finding" style={suggestion} />}
        {props.label && marker && hovered === undefined && (
          <span className="csf-reading" aria-hidden="true" style={marker}>
            <span
              data-left={parseFloat(marker.left) > 50}
              data-above={parseFloat(marker.top) > 50}
              data-match={props.label.match}
            >
              {props.label.score == null
                ? "…"
                : fmt(props.label.score) + " " + (scoreUnit ?? "")}
            </span>
          </span>
        )}
        {hovered !== undefined && (
          <div
            className="csf-probe"
            aria-hidden="true"
            style={{
              left: (col / last) * 100 + "%",
              top: (1 - row / last) * 100 + "%",
            }}
          >
            <div
              className="csf-tooltip"
              data-left={col > last / 2}
              data-above={row < last / 2}
            >
              <span data-state={state}>{state}</span>
              {cell?.score != null && (
                <strong>
                  {fmt(cell.score)} {scoreUnit}
                </strong>
              )}
              <span>
                {label(x, sample(x, col, last))} ·{" "}
                {label(y, sample(y, row, last))}
              </span>
            </div>
          </div>
        )}
      </div>
      <div
        className="csf-x-ticks"
        data-long={labels.some((t) => t.length > 7)}
        aria-hidden="true"
      >
        {labels.map((t, i) => (
          <span key={i} style={{ left: i * 25 + "%" }} title={t}>
            {t}
          </span>
        ))}
      </div>
      <span className="csf-axis csf-x" title={title(x)}>
        {props.axisControl(0)}
      </span>
    </div>
  );
}
