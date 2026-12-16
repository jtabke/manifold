import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CrossoverRequest, CrossoverResult } from "../candidateCrossover";
import { useValueGesture } from "../interaction/useValueGesture";
import { autoScale, linkedScale } from "./linkedScale";
import "../styles/crossoverPlot.css";

type Props = {
  result: CrossoverResult;
  request: CrossoverRequest;
  index: number;
  onIndex: (index: number) => void;
};

const top = 15,
  bottom = 128,
  height = 153;
const color = ["var(--canvas-accent)", "var(--canvas-success)"];
const format = (value: number, digits = 6) => {
  const rounded = Number(value.toPrecision(digits));
  return String(Number.isFinite(rounded) ? rounded : value);
};

// Keep close neighbors and near-threshold readings visibly distinct.
function distinct(value: number, neighbors: (number | null | undefined)[]) {
  let digits = 6;
  while (
    digits < 17 &&
    neighbors.some(
      (v) =>
        v != null && v !== value && format(v, digits) === format(value, digits),
    )
  )
    digits++;
  return format(value, digits);
}

function geometry(result: CrossoverResult, width: number, target?: number) {
  const { points } = result;
  const horizontal = linkedScale(
    points[0].value,
    points[points.length - 1].value,
    false,
  )!;
  let low = target ?? Infinity,
    high = target ?? -Infinity;
  for (const { readings } of points) {
    for (const { value } of readings)
      if (value !== null) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
  }
  const vertical = autoScale([low, high], false);
  const y = (value: number) =>
    bottom - (bottom - top) * vertical!.fraction(value);
  const yTicks = vertical?.ticks(5) ?? [];
  const yLabels = yTicks.map((value) => distinct(value, yTicks));
  const left = Math.max(26, ...yLabels.map((label) => label.length * 7 + 12));
  const right = width - 13;
  const x = (value: number) =>
    left + (right - left) * horizontal.fraction(value);
  const xTicks = horizontal.ticks(Math.max(2, Math.floor((right - left) / 62)));
  let labelEnd = -Infinity;
  const positions = points.map((p) => x(p.value));
  // Split paths at unresolved samples. Round caps give isolated resolved
  // readings a mark without drawing across their missing neighbors.
  const paths = color.map((_, i) => {
    let open = false;
    return points
      .map(({ readings }, j) => {
        const { value } = readings[i];
        if (value === null) {
          open = false;
          return "";
        }
        const pos = positions[j] + "," + y(value);
        const segment = open ? "L" + pos : "M" + pos + "l0,0";
        open = true;
        return segment;
      })
      .join("");
  });
  const nearest = (at: number) => {
    let lo = 0,
      hi = positions.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (at <= (positions[mid] + positions[mid + 1]) / 2) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  const layer = (
    <>
      {yTicks.map((v, i) => (
        <g key={i} transform={`translate(0 ${y(v)})`}>
          <line x1={left} x2={right} stroke="var(--canvas-border)" />
          <text x={left - 8} y={4} textAnchor="end">
            {yLabels[i]}
          </text>
        </g>
      ))}
      {xTicks.map((v, i) => {
        const label = distinct(v, xTicks);
        const half = label.length * 3.4;
        const at = Math.max(half + 2, Math.min(width - half - 2, x(v)));
        const showLabel = at - half >= labelEnd + 6;
        if (showLabel) labelEnd = at + half;
        return (
          <g key={i}>
            <line
              x1={x(v)}
              x2={x(v)}
              y1={top}
              y2={bottom}
              stroke="var(--canvas-border)"
              opacity={0.5}
            />
            {showLabel && (
              <text x={at} y={bottom + 17} textAnchor="middle">
                {label}
              </text>
            )}
          </g>
        );
      })}
      {result.events.map((event, i) => {
        if (event.kind !== "lead") return null;
        const a = positions[event.left],
          b = positions[event.right],
          center = (a + b) / 2;
        return (
          <g key={i} className="cross-switch" fill="var(--canvas-warning)">
            <rect
              x={a - 2}
              y={top}
              width={b - a + 4}
              height={bottom - top}
              opacity={0.13}
            />
            <path d={`M${center - 4},5h8l-4,6Z`} />
          </g>
        );
      })}
      {target !== undefined && (
        <line
          className="cross-target"
          x1={left}
          x2={right}
          y1={y(target)}
          y2={y(target)}
          stroke="var(--canvas-warning)"
          strokeDasharray="5 4"
          strokeWidth={1.3}
        />
      )}
      {paths.map((d, i) => (
        <path
          className="cross-line"
          key={i}
          d={d}
          stroke={color[i]}
          strokeDasharray={i === 1 ? "10 5" : undefined}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2.2}
        />
      ))}
      {!paths.some(Boolean) && (
        <text x={width / 2} y={72} textAnchor="middle">
          No resolved samples
        </text>
      )}
    </>
  );
  return { layer, positions, nearest, y };
}

export function CrossoverPlot({ result, request, index, onIndex }: Props) {
  const { points, input, output, designs } = result;
  const { mode, target } = request;
  const chart = useRef<HTMLDivElement>(null);
  const [width, resize] = useState(320);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) resize(entry.contentRect.width);
    });
    observer.observe(chart.current!);
    return () => observer.disconnect();
  }, []);
  const { layer, positions, nearest, y } = useMemo(
    () => geometry(result, width, target),
    [result, width, target],
  );
  const previous = useRef(index);
  const drag = useValueGesture<undefined, number>({
    preview: (_, clientX, element) =>
      onIndex(nearest(clientX - element.getBoundingClientRect().left)),
    finish: () => {},
    revert: () => onIndex(previous.current),
  });
  const point = points[index];
  const x = positions[index];
  const value = distinct(point.value, [
    points[index - 1]?.value,
    points[index + 1]?.value,
  ]);
  const current = [input.label, value, input.unit].filter(Boolean).join(" ");
  const objective = [output.label, output.unit].filter(Boolean).join(" · ");
  const goal =
    target !== undefined ? (mode === "max" ? "≥ " : "≤ ") + target : undefined;
  const readings = point.readings.map(({ value, caseName, pass, issue }, i) => {
    const met =
      target === undefined
        ? undefined
        : value === null
          ? null
          : mode === "max"
            ? value >= target
            : value <= target;
    const actual =
      value === null
        ? "Unresolved"
        : distinct(value, [point.readings[1 - i].value, target]);
    const checks =
      pass === null ? "Checks unknown" : pass ? "Checks pass" : "Check failed";
    const match =
      met === undefined
        ? undefined
        : met === null
          ? "Target unknown"
          : met
            ? "Target met"
            : "Target missed";
    const label = designs[i].label;
    const rank =
      i === point.leader ? (mode === "max" ? "Higher" : "Lower") : undefined;
    const info = [label, actual, rank, caseName, checks, match, issue]
      .filter(Boolean)
      .join(" · ");
    return {
      actual,
      rank,
      caseName,
      pass,
      issue,
      met,
      match,
      checks,
      label,
      info,
    };
  });
  return (
    <div className="cross-plot">
      <div className="cross-axis">
        <span title={objective}>{objective}</span>
        {goal && (
          <span className="cross-goal" title={goal}>
            Target {goal}
          </span>
        )}
        <strong title={current}>{current}</strong>
      </div>
      <div
        className="cross-slider"
        ref={chart}
        role="slider"
        tabIndex={0}
        aria-label={"Compare designs across " + input.label}
        aria-valuemin={points[0].value}
        aria-valuemax={points.at(-1)!.value}
        aria-valuenow={point.value}
        aria-valuetext={[
          current,
          objective,
          goal,
          ...readings.map((r) => r.info),
        ]
          .filter(Boolean)
          .join(". ")}
        data-index={index}
        title="Drag to compare · Arrow keys to step between samples · Esc to cancel a drag"
        onPointerDown={(e) => {
          if (!e.isPrimary || !drag.startPointer(e, undefined)) return;
          previous.current = index;
          e.currentTarget.focus({ preventScroll: true });
          drag.movePointer(e, e.clientX);
        }}
        onPointerMove={(e) => drag.movePointer(e, e.clientX)}
        onPointerUp={(e) => drag.finishPointer(e, e.clientX)}
        onPointerCancel={drag.cancel}
        onLostPointerCapture={drag.cancel}
        onKeyDown={(e) => {
          let next;
          switch (e.key) {
            case "ArrowLeft":
            case "ArrowDown":
              next = index - 1;
              break;
            case "ArrowRight":
            case "ArrowUp":
              next = index + 1;
              break;
            case "Home":
              next = 0;
              break;
            case "End":
              next = points.length - 1;
              break;
            default:
              return;
          }
          e.preventDefault();
          e.stopPropagation();
          if (!drag.pointer())
            onIndex(Math.max(0, Math.min(next, points.length - 1)));
        }}
      >
        <svg width="100%" height={height} aria-hidden="true">
          {layer}
          <line
            x1={x}
            x2={x}
            y1={top - 1}
            y2={bottom + 2}
            stroke="var(--canvas-text)"
            opacity={0.75}
          />
          {point.readings.map(
            ({ value }, i) =>
              value !== null && (
                <g
                  key={i}
                  transform={`translate(${x},${y(value)})`}
                  fill={color[i]}
                  stroke="var(--canvas-bg)"
                  strokeWidth={1.8}
                >
                  <circle r={10} opacity={0.16} stroke="none" />
                  {i === 0 ? (
                    <circle r={5} />
                  ) : (
                    <path d="M0,-5.5L5.5,0L0,5.5L-5.5,0Z" />
                  )}
                </g>
              ),
          )}
        </svg>
      </div>
      <div className="cross-readings">
        {readings.map(
          (
            {
              actual,
              rank,
              caseName,
              pass,
              issue,
              met,
              match,
              checks,
              label,
              info,
            },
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
                {rank && <em>{rank}</em>}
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
