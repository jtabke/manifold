import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CrossoverPoint, CrossoverRequest } from "../candidateCrossover";
import type { InteractionMap } from "../candidateInteractions";
import { pointerValue, useValueGesture } from "../interaction/useValueGesture";
import "../styles/crossoverPlot.css";
import "../styles/interactionPlot.css";

type Props = {
  result: InteractionMap;
  request: CrossoverRequest;
  index: number;
  onIndex: (index: number) => void;
};

const height = 128;
const palette = ["var(--canvas-accent)", "var(--canvas-success)"];
const glyph = { 0: "A", 1: "B", tie: "=", unresolved: "×" };
const join = (...items: (string | undefined)[]) =>
  items.filter(Boolean).join(" ");

// Start compact, but never round a displayed difference or a missed target into a tie.
function formatted(n: number, ...nearby: (number | null | undefined)[]) {
  for (let digits = 6; digits < 17; digits++) {
    const rounded = Number(n.toPrecision(digits));
    if (
      Number.isFinite(rounded) &&
      !nearby.some(
        (v) =>
          v != null && v !== n && Number(v.toPrecision(digits)) === rounded,
      )
    )
      return String(rounded);
  }
  return String(n);
}

function leader(p: CrossoverPoint) {
  return (
    p.leader ??
    (p.readings.some((r) => r.value === null) ? "unresolved" : "tie")
  );
}

function readings(
  result: InteractionMap,
  request: CrossoverRequest,
  index: number,
) {
  const { target, mode } = request;
  const { readings } = result.points[index];
  return readings.map(({ value, pass, caseName, issue }, i) => {
    const label = result.designs[i].label;
    const actual =
      value === null
        ? "Unresolved"
        : formatted(value, readings[1 - i].value, target);
    const checks =
      pass === null ? "Checks unknown" : pass ? "Checks pass" : "Check failed";
    const met =
      target === undefined
        ? undefined
        : value === null
          ? null
          : mode === "max"
            ? value >= target
            : value <= target;
    const match =
      met === undefined
        ? undefined
        : met === null
          ? "Target unknown"
          : met
            ? "Target met"
            : "Target missed";
    const info = [
      i === 0 ? "A" : "B",
      label,
      join(actual, result.output.unit),
      caseName,
      checks,
      match,
      issue,
    ]
      .filter(Boolean)
      .join(" · ");
    return { label, actual, pass, checks, met, match, caseName, issue, info };
  });
}

function ticks(labels: string[], count: number) {
  const n = Math.max(2, Math.min(labels.length, count));
  return Array.from({ length: n }, (_, i) =>
    Math.round((i * (labels.length - 1)) / (n - 1)),
  );
}

// One tile per evaluated pair. Equal pitch by sample index keeps irregular
// grids and near-coincident reference samples reachable without interpolation.
function grid(result: InteractionMap, width: number) {
  const { xs, ys, points } = result;
  const labels = (values: number[]) =>
    values.map((v, i) => formatted(v, values[i - 1], values[i + 1]));
  const xLabels = labels(xs),
    yLabels = labels(ys);
  const labelWidth = (values: string[]) =>
    Math.max(...values.map((s) => s.length)) * 7;
  const left = Math.min(width * 0.3, labelWidth(yLabels) + 9);
  const dx = (width - left) / xs.length,
    dy = height / ys.length;
  const x = (i: number) => left + (i + 0.5) * dx;
  const y = (i: number) => height - (i + 0.5) * dy;
  const gap = Math.min(2, dx * 0.14, dy * 0.14);
  const letters = dx >= 15 && dy >= 13;
  const symbol = dx >= 7 && dy >= 6;
  // Keep both ends when possible, then fit the middle labels as a group.
  const xTicks = () => {
    const count = Math.floor((width - left) / (labelWidth(xLabels) + 8));
    for (let n = Math.max(2, Math.min(xs.length, count)); n >= 2; n--) {
      const positions = ticks(xLabels, n).map((i) => {
        const half = xLabels[i].length * 3.5;
        const center = Math.max(left + half, Math.min(x(i), width - half));
        return { i, center, half };
      });
      if (
        positions.every(
          ({ center, half }, i) =>
            !i ||
            center - half >=
              positions[i - 1].center + positions[i - 1].half + 5,
        )
      )
        return positions;
    }
    return [];
  };
  const layer = (
    <>
      {ticks(yLabels, 6).map((i) => (
        <text
          key={i}
          x={left - 7}
          y={Math.min(height - 3, Math.max(10, y(i) + 3.5))}
          textAnchor="end"
        >
          {yLabels[i].length * 7 <= left - 5 ? yLabels[i] : ""}
        </text>
      ))}
      {xTicks().map(({ i, center }) => (
        <text key={i} x={center} y={height + 14} textAnchor="middle">
          {xLabels[i]}
        </text>
      ))}
      {points.map((p, i) => {
        const status = leader(p);
        const color =
          p.leader === null ? "var(--canvas-muted)" : palette[p.leader];
        return (
          <g
            key={i}
            transform={`translate(${x(i % xs.length)} ${y(Math.floor(i / xs.length))})`}
            fill={color}
          >
            <rect
              x={-(dx - gap) / 2}
              y={-(dy - gap) / 2}
              width={dx - gap}
              height={dy - gap}
              rx={gap}
              opacity={
                status === "unresolved"
                  ? 0.05
                  : status === "tie"
                    ? 0.15
                    : letters
                      ? 0.22
                      : 0.48
              }
            />
            {letters ? (
              <text textAnchor="middle" y={3.7} fill={color}>
                {glyph[status]}
              </text>
            ) : symbol ? (
              status === 0 ? (
                <circle r={1.7} />
              ) : status === 1 ? (
                <path d="M0 -2.4L2.4 0L0 2.4L-2.4 0Z" />
              ) : (
                <path
                  d={status === "tie" ? "M-2 0h4" : "M-2 -2l4 4m0 -4l-4 4"}
                  stroke={color}
                />
              )
            ) : null}
          </g>
        );
      })}
    </>
  );
  const clamp = (i: number, n: number) => Math.min(Math.max(i, 0), n - 1);
  const at = (col: number, row: number) =>
    clamp(row, ys.length) * xs.length + clamp(col, xs.length);
  return {
    layer,
    x,
    y,
    dx,
    dy,
    xLabels,
    yLabels,
    at,
    nearest: (px: number, py: number) =>
      at(Math.floor((px - left) / dx), ys.length - 1 - Math.floor(py / dy)),
  };
}

export function InteractionPlot({ result, request, index, onIndex }: Props) {
  const { xs, ys, input, second, output, reference, points } = result;
  const chart = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(320);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) resize(entry.contentRect.width);
    });
    observer.observe(chart.current!);
    return () => observer.disconnect();
  }, []);
  const { layer, x, y, dx, dy, xLabels, yLabels, at, nearest } = useMemo(
    () => grid(result, width),
    [result, width],
  );
  const start = useRef(index);
  const drag = useValueGesture<undefined>({
    preview: (_, { clientX, clientY }, element) => {
      const box = element.getBoundingClientRect();
      onIndex(nearest(clientX - box.left, clientY - box.top));
    },
    finish: () => {},
    revert: () => onIndex(start.current),
  });
  const col = index % xs.length,
    row = Math.floor(index / xs.length);
  const corners = [
    ["reference", "Reference", at(reference.x, reference.y)],
    ["x", input.label + " only", at(col, reference.y)],
    ["y", second.label + " only", at(reference.x, row)],
    ["both", "Both", index],
  ] as const;
  const current = readings(result, request, index);
  const describe = (i: number) =>
    [
      join(input.label, String(xs[i % xs.length]), input.unit),
      join(second.label, String(ys[Math.floor(i / xs.length)]), second.unit),
      points[i].leader === null
        ? leader(points[i]) === "tie"
          ? "Equal readings"
          : "Unresolved comparison"
        : (points[i].leader === 0 ? "A" : "B") + " leads on " + output.label,
      ...readings(result, request, i).map((r) => r.info),
    ].join(". ");
  const cellId = useId() + "-" + index;
  const goal =
    request.target === undefined
      ? ""
      : "Target " + (request.mode === "max" ? "≥ " : "≤ ") + request.target;
  const instructions =
    "One tile per sample · Dashed reference and solid selection · Drag or use arrow keys to compare · Esc cancels a drag";
  const focusWidth = Math.max(5, dx - 2),
    focusHeight = Math.max(5, dy - 2);
  return (
    <div className="cross-plot interaction-plot">
      <div className="interaction-axes">
        {(
          [
            [second, "↑", yLabels[row]],
            [input, "→", xLabels[col]],
          ] as const
        ).map((a, i) => {
          const [axis, arrow, v] = a;
          return (
            <span
              key={i}
              title={join(
                axis.label,
                String(i === 0 ? ys[row] : xs[col]),
                axis.unit,
              )}
            >
              <b>{arrow}</b>
              <span>{axis.label}</span> <strong>{join(v, axis.unit)}</strong>
            </span>
          );
        })}
      </div>
      <div
        className="interaction-grid"
        ref={chart}
        role="grid"
        tabIndex={0}
        aria-label={
          "Compare designs across " + input.label + " and " + second.label
        }
        aria-colcount={xs.length}
        aria-rowcount={ys.length}
        aria-activedescendant={cellId}
        data-index={index}
        data-x={xs[col]}
        data-y={ys[row]}
        aria-description={instructions}
        title={instructions}
        onPointerDown={(e) => {
          if (!e.isPrimary || !drag.startPointer(e, undefined)) return;
          start.current = index;
          e.currentTarget.focus({ preventScroll: true });
          drag.movePointer(e, pointerValue(e));
        }}
        onPointerMove={(e) => drag.movePointer(e, pointerValue(e))}
        onPointerUp={(e) => drag.finishPointer(e, pointerValue(e))}
        onPointerCancel={drag.cancel}
        onLostPointerCapture={drag.cancel}
        onKeyDown={(e) => {
          let next;
          switch (e.key) {
            case "ArrowLeft":
              next = at(col - 1, row);
              break;
            case "ArrowRight":
              next = at(col + 1, row);
              break;
            case "ArrowUp":
              next = at(col, row + 1);
              break;
            case "ArrowDown":
              next = at(col, row - 1);
              break;
            case "Home":
              next = e.ctrlKey ? 0 : at(0, row);
              break;
            case "End":
              next = e.ctrlKey ? points.length - 1 : at(xs.length - 1, row);
              break;
            default:
              return;
          }
          e.preventDefault();
          e.stopPropagation();
          if (!drag.pointer()) onIndex(next);
        }}
      >
        <div
          role="row"
          className="interaction-active"
          aria-rowindex={ys.length - row}
        >
          <span
            role="gridcell"
            id={cellId}
            aria-selected="true"
            aria-colindex={col + 1}
          >
            {describe(index)}
          </span>
        </div>
        <svg width="100%" height={height + 18} aria-hidden="true">
          {layer}
          <g fill="none" stroke="var(--canvas-text)">
            {dx >= 2 &&
              dy >= 2 &&
              col !== reference.x &&
              row !== reference.y && (
                <rect
                  x={Math.min(x(col), x(reference.x)) - dx / 2 + 1}
                  y={Math.min(y(row), y(reference.y)) - dy / 2 + 1}
                  width={(Math.abs(col - reference.x) + 1) * dx - 2}
                  height={(Math.abs(row - reference.y) + 1) * dy - 2}
                  rx={3}
                  strokeDasharray="2 4"
                  opacity={0.6}
                />
              )}
            <rect
              x={x(reference.x) - focusWidth / 2}
              y={y(reference.y) - focusHeight / 2}
              width={focusWidth}
              height={focusHeight}
              rx={3}
              strokeDasharray="3 3"
            />
            <rect
              x={x(col) - focusWidth / 2}
              y={y(row) - focusHeight / 2}
              width={focusWidth}
              height={focusHeight}
              rx={3}
              strokeWidth={2}
            />
          </g>
        </svg>
      </div>
      <div
        className="interaction-corners"
        role="group"
        aria-label="Leader by input combination"
      >
        {corners.map(([kind, label, i]) => {
          const status = leader(points[i]),
            title = describe(i);
          return (
            <span
              key={kind}
              data-corner={kind}
              data-leader={status}
              title={title}
              role="group"
              aria-label={label + ". " + title}
            >
              <span>{label}</span>
              <b>{glyph[status]}</b>
            </span>
          );
        })}
      </div>
      <div className="interaction-metric">
        <span>
          {join(
            request.mode === "max" ? "Higher" : "Lower",
            output.label,
            output.unit,
          )}
        </span>
        {goal && <span>{goal}</span>}
      </div>
      <div className="cross-readings">
        {current.map(
          (
            { actual, caseName, pass, checks, met, match, issue, info, label },
            i,
          ) => (
            <div
              key={i}
              className="cross-reading"
              data-design={i}
              data-pass={String(pass)}
              data-met={met === undefined ? undefined : String(met)}
              title={info}
            >
              <div className="cross-name">
                <i aria-hidden="true" />
                <strong>{i === 0 ? "A" : "B"}</strong>
                <span>{label}</span>
              </div>
              <div className="cross-value">
                <b>{actual}</b>
                <span>{caseName}</span>
              </div>
              <div className="cross-status">
                <span>{checks}</span>
                {match && <span>{match}</span>}
              </div>
              {issue && <div className="cross-issue">{issue}</div>}
            </div>
          ),
        )}
      </div>
    </div>
  );
}
