import { memo, useId, useRef, useState } from "react";
import {
  pointerValue,
  useValueGesture,
  type PointerValue,
} from "../interaction/useValueGesture";
import type { Cell } from "../liveDesign.worker";
import type { EnvelopeSegment } from "./BranchComparison";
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
  focusCheck?: number;
};
type Props = Field & {
  x: Axis;
  y: Axis;
  cursor: Position;
  pin?: Position;
  linked?: Position;
  linkedAxes?: { x?: number; y?: number };
  preview?: Position;
  label?: { score?: number | null; match?: boolean };
  finding?: Position;
  overlay?: Position[];
  overlayEnvelope?: EnvelopeSegment[];
  checkLabels?: readonly string[];
  scoreRange?: [number, number];
  currentScore?: number | null;
  onLimit?: (value?: number) => void;
  onInspectWall?: (checkIndex?: number) => void;
  move: (x: number, y: number) => void;
  compact: boolean;
  scoreUnit?: string;
  scoreScale?: number;
  scoreOffset?: number;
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

const Samples = memo(function Samples(
  field: Field & { onInspectWall?: (checkIndex?: number) => void },
) {
  const { size, cells, better, focusCheck, onInspectWall } = field;
  const last = size - 1;
  const hatch = useId();
  const divergedHatch = useId();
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
    checkWall = "",
    focusWall = "",
    hits = "",
    misses = "",
    failures = "";
  const stateAt = (i: number) => status(cells[i], field);
  const focusPasses = (i: number) => {
    if (focusCheck === undefined) return undefined;
    const m = cells[i]?.margins[focusCheck];
    return m == null ? undefined : m >= 0;
  };
  for (const [i, c] of cells.entries()) {
    if (!c) continue;
    const x = i % size,
      y = last - Math.floor(i / size);
    const box = "M" + (x - 0.5) + " " + (y - 0.5) + "h1v1h-1Z";
    let band = c.diverged ? -2 : -1;
    const cellState = stateAt(i);
    if (c.pass !== null && c.score !== null) {
      const t = scale?.fraction(c.score) ?? 0.5;
      const ratio = Math.round(12 * (better === "higher" ? t : 1 - t));
      const match = cellState === "Match";
      // 0..12 = outside goal limit, 13..25 = match, 26..38 = failed check
      band = match
        ? ratio + 13
        : cellState === "Failed check"
          ? ratio + 26
          : ratio;
      const dot = "M" + x + " " + y + "h0";
      if (match) {
        hits += dot;
        // Outline shared footprint edges only. Never interpolate a threshold
        // crossing or draw one against a pending or unresolved neighbor.
        const edge = (neighbor: number, seg: string) => {
          const ns = stateAt(neighbor);
          if (ns === "Failed check") checkWall += seg;
          else if (ns === "Outside limits") boundary += seg;
        };
        if (x) edge(i - 1, "M" + (x - 0.5) + " " + (y - 0.5) + "v1");
        if (x < last) edge(i + 1, "M" + (x + 0.5) + " " + (y - 0.5) + "v1");
        if (y) edge(i + size, "M" + (x - 0.5) + " " + (y - 0.5) + "h1");
        if (y < last) edge(i - size, "M" + (x - 0.5) + " " + (y + 0.5) + "h1");
      } else if (cellState === "Failed check") {
        failures += dot;
      } else {
        misses += dot;
        // Also mark physics check wall between passing-physics outside-limit
        // cells and failed-check cells so constraint walls remain visible.
        if (x && stateAt(i - 1) === "Failed check")
          checkWall += "M" + (x - 0.5) + " " + (y - 0.5) + "v1";
        if (x < last && stateAt(i + 1) === "Failed check")
          checkWall += "M" + (x + 0.5) + " " + (y - 0.5) + "v1";
        if (y && stateAt(i + size) === "Failed check")
          checkWall += "M" + (x - 0.5) + " " + (y - 0.5) + "h1";
        if (y < last && stateAt(i - size) === "Failed check")
          checkWall += "M" + (x - 0.5) + " " + (y + 0.5) + "h1";
      }
      if (focusCheck !== undefined && focusPasses(i) === true) {
        if (x && focusPasses(i - 1) === false)
          focusWall += "M" + (x - 0.5) + " " + (y - 0.5) + "v1";
        if (x < last && focusPasses(i + 1) === false)
          focusWall += "M" + (x + 0.5) + " " + (y - 0.5) + "v1";
        if (y && focusPasses(i + size) === false)
          focusWall += "M" + (x - 0.5) + " " + (y - 0.5) + "h1";
        if (y < last && focusPasses(i - size) === false)
          focusWall += "M" + (x - 0.5) + " " + (y + 0.5) + "h1";
      }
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
          <pattern
            id={divergedHatch}
            width={10}
            height={10}
            patternUnits="userSpaceOnUse"
            patternTransform={`scale(${last / 500} ${last / 200})`}
          >
            <path
              d="M0 10L10 0M-2 2L2 -2M8 12L12 8"
              stroke="var(--canvas-danger)"
              strokeWidth="2.2"
              opacity=".68"
            />
          </pattern>
        </defs>
        <g shapeRendering="crispEdges">
          {Array.from(bands, ([band, d]) => (
            <path
              key={band}
              d={d}
              fill={
                band === -2
                  ? "url(#" + divergedHatch + ")"
                  : band < 0
                    ? "url(#" + hatch + ")"
                    : band >= 26
                      ? "var(--canvas-danger)"
                      : band >= 13
                        ? "var(--canvas-success)"
                        : "var(--canvas-muted)"
              }
              fillOpacity={
                band < 0
                  ? 1
                  : band >= 26
                    ? 0.08 + (band - 26) * 0.012
                    : band >= 13
                      ? 0.16 + (band - 13) * 0.02
                      : 0.035 + band * 0.014
              }
            />
          ))}
        </g>
        {boundary && (
          <path
            d={boundary}
            className="csf-wall-goal"
            stroke="var(--canvas-success)"
            strokeWidth="1.5"
            opacity=".82"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="square"
          />
        )}
        {checkWall && (
          <g className="csf-wall-group">
            <path
              d={checkWall}
              className="csf-wall-check"
              stroke="var(--canvas-danger)"
              strokeWidth="1.75"
              opacity=".85"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="square"
            />
            {onInspectWall && (
              <path
                d={checkWall}
                className="csf-wall-hit"
                fill="none"
                stroke="transparent"
                strokeWidth="12"
                vectorEffect="non-scaling-stroke"
                onPointerDown={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onInspectWall(focusCheck);
                }}
              >
                <title>
                  Constraint failure wall · Click to inspect margin and levers
                </title>
              </path>
            )}
          </g>
        )}
        {focusWall && (
          <path
            d={focusWall}
            className="csf-wall-focus"
            stroke="var(--canvas-warning)"
            strokeWidth="2.5"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="square"
          />
        )}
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
        {failures && (
          <path
            d={failures}
            stroke="var(--canvas-danger)"
            opacity=".65"
            strokeWidth="1.75"
            vectorEffect="non-scaling-stroke"
          />
        )}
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
    overlayEnvelope,
    linkedAxes,
    preview,
    focusCheck,
    checkLabels,
    scoreRange,
    currentScore,
    onLimit,
    onInspectWall,
    move,
    better,
    limit,
    compact,
    scoreUnit,
    scoreScale = 1,
    scoreOffset = 0,
  } = props;
  const fmtDisp = (v: number) => fmt((v - scoreOffset) / scoreScale);
  const horizontal = linkedScale(x.low, x.high, false)!;
  const vertical = linkedScale(y.low, y.high, false)!;
  const last = size - 1;
  const initial = useRef(cursor);
  const initialLimit = useRef(limit);
  const [hover, setHover] = useState<number>();
  const [dragging, setDragging] = useState(false);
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
    finish: () => setDragging(false),
    revert: () => {
      setDragging(false);
      move(...initial.current);
    },
  });
  const railScale =
    scoreRange && scoreRange[1] > scoreRange[0]
      ? linkedScale(scoreRange[0], scoreRange[1], false)
      : undefined;
  const railDrag = useValueGesture<DOMRect>({
    preview(bounds, e) {
      if (!railScale || !onLimit) return;
      const frac = Math.max(
        0,
        Math.min(1, (bounds.bottom - e.clientY) / bounds.height),
      );
      const val = railScale.value(frac);
      onLimit(Number(val.toPrecision(5)));
    },
    finish: () => {},
    revert: () => onLimit?.(initialLimit.current),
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
    suggestion = position(finding),
    leverPreview = position(preview);
  const sharedX =
    !shared && linkedAxes?.x !== undefined && horizontal.contains(linkedAxes.x)
      ? horizontal.fraction(linkedAxes.x) * 100 + "%"
      : undefined;
  const sharedY =
    !shared && linkedAxes?.y !== undefined && vertical.contains(linkedAxes.y)
      ? (1 - vertical.fraction(linkedAxes.y)) * 100 + "%"
      : undefined;
  const marker =
    shared ??
    (sharedX && here
      ? { left: sharedX, top: here.top }
      : sharedY && here
        ? { left: here.left, top: sharedY }
        : here);
  const hovered =
    hover !== undefined && hover < size * size ? hover : undefined;
  const col = (hovered ?? 0) % size,
    row = Math.floor((hovered ?? 0) / size);
  const cell = hovered === undefined ? undefined : cells[hovered];
  const state = status(cell, props);
  const failedLabel =
    cell?.failed !== undefined ? checkLabels?.[cell.failed] : undefined;
  const failedMargin =
    cell?.failed !== undefined ? cell.margins[cell.failed] : undefined;
  // Diegetic CAD HUD: compute real uphill gradient compass vector and nearest
  // constraint-failure wall clearance from evaluated grid samples.
  let compass: { angle: number; length: number } | undefined;
  let wallClearance:
    | { x2: string; y2: string; label: string; check?: number }
    | undefined;
  if (here && last > 0 && cells.length >= size * size) {
    const cu = horizontal.fraction(cursor[0]);
    const cv = vertical.fraction(cursor[1]);
    const cCol = Math.max(0, Math.min(last, Math.round(cu * last)));
    const cRow = Math.max(0, Math.min(last, Math.round(cv * last)));
    const center = cells[cRow * size + cCol];
    const baseScore = currentScore ?? center?.score ?? null;
    if (baseScore !== null) {
      let gx = 0;
      let gy = 0;
      let maxGain = 0;
      const sign = better === "higher" ? 1 : -1;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const nr = cRow + dr;
          const nc = cCol + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) continue;
          const nb = cells[nr * size + nc];
          if (!nb || nb.score === null || nb.pass === false) continue;
          const gain = sign * (nb.score - baseScore);
          if (gain > 0) {
            const dist = Math.hypot(dc, dr);
            gx += (dc / dist) * gain;
            gy += (dr / dist) * gain;
            maxGain = Math.max(maxGain, gain);
          }
        }
      }
      const mag = Math.hypot(gx, gy);
      if (mag > 0 && maxGain > 1e-9) {
        const spanScore =
          scoreRange && scoreRange[1] > scoreRange[0]
            ? scoreRange[1] - scoreRange[0]
            : Math.abs(baseScore) || 1;
        // Screen Y points downward so negate gy.
        compass = {
          angle: (Math.atan2(-gy, gx) * 180) / Math.PI,
          length: Math.max(20, Math.min(36, 20 + (maxGain / spanScore) * 42)),
        };
      }
    }
    if (center?.pass !== false) {
      let bestDist = Infinity;
      let bestWall: { col: number; row: number } | undefined;
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (cells[r * size + c]?.pass !== false) continue;
          const d = Math.hypot(c / last - cu, r / last - cv);
          if (d < bestDist) {
            bestDist = d;
            bestWall = { col: c, row: r };
          }
        }
      }
      if (bestWall && bestDist > 0.04) {
        const wx = sample(x, bestWall.col, last);
        const wy = sample(y, bestWall.row, last);
        const dxDisp = Math.abs(display(x, cursor[0]) - display(x, wx));
        const dyDisp = Math.abs(display(y, cursor[1]) - display(y, wy));
        const dxNorm = Math.abs(bestWall.col / last - cu);
        const dyNorm = Math.abs(bestWall.row / last - cv);
        const dominant =
          dxNorm >= dyNorm
            ? `${x.name} ${fmt(Number(dxDisp.toPrecision(3)))}${x.unit ? " " + x.unit : ""}`
            : `${y.name} ${fmt(Number(dyDisp.toPrecision(3)))}${y.unit ? " " + y.unit : ""}`;
        wallClearance = {
          x2: (bestWall.col / last) * 100 + "%",
          y2: (1 - bestWall.row / last) * 100 + "%",
          label: "Δ " + dominant + " to wall",
          check: cells[bestWall.row * size + bestWall.col]?.failed,
        };
      }
    }
  }
  const hasRail = !!(railScale && onLimit && !compact);
  const railLimitPct =
    railScale && limit !== undefined
      ? Math.max(0, Math.min(100, (1 - railScale.fraction(limit)) * 100))
      : undefined;
  const railScorePct =
    railScale && currentScore != null
      ? Math.max(0, Math.min(100, (1 - railScale.fraction(currentScore)) * 100))
      : undefined;
  const labels = ticks(x);
  return (
    <div
      className="csf"
      data-compact={compact}
      data-rail={hasRail || undefined}
      data-dragging={dragging || undefined}
      data-canvas-controls=""
    >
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
          setDragging(true);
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
        <Samples
          size={size}
          cells={cells}
          better={better}
          limit={limit}
          focusCheck={focusCheck}
          onInspectWall={onInspectWall}
        />
        <svg
          aria-hidden="true"
          className="csf-guides"
          fill="none"
          stroke="var(--canvas-accent)"
        >
          {!!overlayEnvelope?.length && (
            <g
              className="csf-envelope"
              strokeDasharray="4 3"
              strokeWidth="1.5"
              opacity=".72"
            >
              {overlayEnvelope.map(([a, b], i) => {
                const pa = position(a);
                const pb = position(b);
                return pa && pb ? (
                  <line
                    key={"e" + i}
                    x1={pa.left}
                    y1={pa.top}
                    x2={pb.left}
                    y2={pb.top}
                  />
                ) : null;
              })}
            </g>
          )}
          {overlay?.map((point, i) => {
            const p = position(point);
            return p ? (
              <circle key={i} cx={p.left} cy={p.top} r="3.5" opacity=".7" />
            ) : null;
          })}
          {sharedX && (
            <line
              className="csf-shared-axis"
              x1={sharedX}
              x2={sharedX}
              y1="0%"
              y2="100%"
              strokeDasharray="4 3"
              strokeWidth="1.5"
              opacity=".85"
            />
          )}
          {sharedY && (
            <line
              className="csf-shared-axis"
              x1="0%"
              x2="100%"
              y1={sharedY}
              y2={sharedY}
              strokeDasharray="4 3"
              strokeWidth="1.5"
              opacity=".85"
            />
          )}
          {leverPreview && here && (
            <line
              className="csf-preview-link"
              stroke="var(--canvas-success)"
              strokeDasharray="3 3"
              strokeWidth="1.75"
              x1={here.left}
              y1={here.top}
              x2={leverPreview.left}
              y2={leverPreview.top}
            />
          )}
          {wallClearance && here && (
            <g className="csf-clearance">
              <line
                x1={here.left}
                y1={here.top}
                x2={wallClearance.x2}
                y2={wallClearance.y2}
                stroke="var(--canvas-danger)"
                strokeDasharray="2 3"
                strokeWidth="1.25"
              />
              <circle
                cx={wallClearance.x2}
                cy={wallClearance.y2}
                r="3"
                fill="var(--canvas-danger)"
                stroke="none"
              />
            </g>
          )}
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
        {leverPreview && (
          <span
            className="csf-preview"
            style={leverPreview}
            aria-hidden="true"
          />
        )}
        {reference && <span className="csf-pin" style={reference} />}
        {compass && here && (
          <span
            className="csf-compass"
            aria-hidden="true"
            style={{
              left: here.left,
              top: here.top,
              width: compass.length + "px",
              transform: `translate(0, -50%) rotate(${compass.angle}deg)`,
            }}
          />
        )}
        {wallClearance && here && (
          <button
            type="button"
            className="csf-clearance-tag"
            title="Click to inspect this constraint wall and levers"
            style={{
              left:
                (parseFloat(here.left) + parseFloat(wallClearance.x2)) / 2 +
                "%",
              top:
                (parseFloat(here.top) + parseFloat(wallClearance.y2)) / 2 + "%",
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onInspectWall?.(wallClearance.check);
            }}
          >
            {wallClearance.label}
          </button>
        )}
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
                : fmtDisp(props.label.score) + " " + (scoreUnit ?? "")}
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
                  {fmtDisp(cell.score)} {scoreUnit}
                </strong>
              )}
              {failedLabel && (
                <span className="csf-tooltip-fail">
                  {failedLabel}
                  {failedMargin != null && " (" + fmt(failedMargin) + ")"}
                </span>
              )}
              <span>
                {label(x, sample(x, col, last))} ·{" "}
                {label(y, sample(y, row, last))}
              </span>
            </div>
          </div>
        )}
      </div>
      {hasRail && railScale && scoreRange && (
        <div
          className="csf-rail"
          role="slider"
          tabIndex={0}
          aria-label="Drag goal"
          aria-orientation="vertical"
          aria-valuemin={scoreRange[0]}
          aria-valuemax={scoreRange[1]}
          aria-valuenow={limit ?? currentScore ?? scoreRange[0]}
          aria-valuetext={
            limit !== undefined
              ? `${better === "higher" ? "≥" : "≤"} ${fmtDisp(limit)} ${scoreUnit ?? ""}`.trim()
              : "No target limit"
          }
          title="Drag vertically to set goal threshold · Double-click to clear"
          onPointerDown={(e) => {
            if (
              !e.isPrimary ||
              !railDrag.startPointer(e, e.currentTarget.getBoundingClientRect())
            )
              return;
            initialLimit.current = limit;
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.focus({ preventScroll: true });
            railDrag.movePointer(e, pointerValue(e));
          }}
          onPointerMove={(e) => {
            if (!railDrag.pointer(e)) return;
            e.stopPropagation();
            railDrag.movePointer(e, pointerValue(e));
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            railDrag.finishPointer(e, pointerValue(e), true);
          }}
          onPointerCancel={railDrag.cancel}
          onLostPointerCapture={railDrag.cancel}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onLimit?.(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Backspace" || e.key === "Delete") {
              e.preventDefault();
              e.stopPropagation();
              onLimit?.(undefined);
              return;
            }
            const dir =
              Number(e.key === "ArrowUp") - Number(e.key === "ArrowDown");
            if (!dir) return;
            e.preventDefault();
            e.stopPropagation();
            const base = limit ?? currentScore ?? scoreRange[0];
            const step =
              (scoreRange[1] - scoreRange[0]) * (e.shiftKey ? 0.005 : 0.03);
            const next = Math.max(
              scoreRange[0],
              Math.min(scoreRange[1], base + dir * step),
            );
            onLimit?.(Number(next.toPrecision(5)));
          }}
        >
          <div className="csf-rail-track">
            {railLimitPct !== undefined && (
              <div
                className="csf-rail-pass"
                style={
                  better === "higher"
                    ? { top: 0, height: railLimitPct + "%" }
                    : { top: railLimitPct + "%", bottom: 0 }
                }
              />
            )}
            {railScorePct !== undefined && (
              <span
                className="csf-rail-score"
                style={{ top: railScorePct + "%" }}
              />
            )}
            <span
              className="csf-rail-handle"
              data-active={limit !== undefined || undefined}
              style={{
                top: (railLimitPct ?? railScorePct ?? 50) + "%",
              }}
            />
          </div>
        </div>
      )}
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
