import { useState, type KeyboardEvent, type PointerEvent } from "react";
import "../styles/plotProbe.css";

export function usePlotProbe(count: number) {
  const [hover, setHover] = useState<number>();
  const [keyboard, setKeyboard] = useState<number>();
  const active = hover ?? keyboard;
  const index =
    active === undefined || !count ? undefined : Math.min(active, count - 1);
  const focus = () => {
    if (count) setKeyboard(Math.floor(count / 2));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!count || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
      return;
    e.preventDefault();
    e.stopPropagation();
    setHover(undefined);
    const from = index ?? Math.floor(count / 2);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? count - 1
          : from + (e.key === "ArrowLeft" ? -1 : 1);
    setKeyboard(Math.max(0, Math.min(count - 1, next)));
  };
  return {
    index,
    setHover,
    keyboard: keyboard !== undefined,
    focus,
    blur: () => setKeyboard(undefined),
    onKeyDown,
  };
}

/** Samples are ordered by x. Do not imply data outside the sampled interval. */
export function nearestPlotSample<T>(
  points: readonly T[],
  value: number,
  x: (p: T) => number,
) {
  if (
    !points.length ||
    !Number.isFinite(value) ||
    value < x(points[0]) ||
    value > x(points[points.length - 1])
  )
    return;
  let low = 0,
    high = points.length - 1;
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2);
    if (x(points[mid]) < value) low = mid;
    else high = mid;
  }
  return Math.abs(value - x(points[low])) <= Math.abs(x(points[high]) - value)
    ? low
    : high;
}

export function plotPointer(e: PointerEvent<SVGSVGElement>) {
  const matrix = e.currentTarget.getScreenCTM();
  return (
    matrix &&
    new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
  );
}

type ProbeValue = { label: string; value: string };

export function PlotProbeReadout({
  probe,
  input,
  outputs = [],
}: {
  probe: ReturnType<typeof usePlotProbe>;
  input?: ProbeValue;
  outputs?: readonly ProbeValue[];
}) {
  return (
    <div className="er-plot-probe" data-canvas-controls>
      <button
        type="button"
        title="Hover over the plot or use Left and Right to step through samples"
        aria-label="Read plot samples with the arrow keys"
        onFocus={probe.focus}
        onClick={(e) => e.currentTarget.focus()}
        onBlur={probe.blur}
        onKeyDown={probe.onKeyDown}
      >
        Read points
      </button>
      <div
        className="er-plot-probe-values"
        aria-live={probe.keyboard ? "polite" : "off"}
      >
        {input &&
          [input, ...outputs]
            .map(({ label, value }) => `${label} ${value}`)
            .join("; ")}
      </div>
    </div>
  );
}

type AxisOutput = { y: number; axisValue: string; color?: string };
export type ProbeOutput = ProbeValue & AxisOutput;
const clamp = (n: number, low: number, high: number) =>
  Math.max(low, Math.min(high, n));

function AxisBadge({
  axis,
  x,
  y,
  width,
  height,
  value,
  color,
  fontSize = 11,
}: {
  axis: "x" | "y";
  x: number;
  y: number;
  width: number;
  height: number;
  value: string;
  color?: string;
  fontSize?: number;
}) {
  return (
    <g className={`er-probe-axis er-probe-axis-${axis}`}>
      <rect
        x={x}
        y={y - height / 2}
        width={width}
        height={height}
        rx={4}
        style={{ stroke: color }}
      />
      <text
        x={x + width / 2}
        y={y}
        textAnchor="middle"
        dominantBaseline="central"
        style={{ fontSize }}
      >
        {value}
      </text>
    </g>
  );
}

export function PlotProbeGuide({
  x,
  xValue,
  left,
  right,
  top,
  bottom,
  outputs,
}: {
  x: number;
  xValue: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  outputs: readonly AxisOutput[];
}) {
  const xWidth = Math.max(26, xValue.length * 7 + 12);
  const xBadge = clamp(x - xWidth / 2, 3, right + 20 - xWidth);
  // Give coincident values one badge, then separate nearby badges without moving
  // their sample markers. A short leader connects each badge to its true y.
  const distinct = new Map<string, AxisOutput>();
  for (const output of outputs) {
    const existing = distinct.get(output.axisValue);
    distinct.set(
      output.axisValue,
      existing ? { ...existing, color: undefined } : output,
    );
  }
  const sorted = [...distinct.values()].sort((a, b) => a.y - b.y);
  const upper = top - 7,
    lower = bottom + 7;
  const spacing =
    sorted.length > 1
      ? Math.min(19, (lower - upper) / (sorted.length - 1))
      : 19;
  const badgeHeight = Math.min(17, spacing - 1);
  const centers: number[] = [];
  sorted.forEach(({ y }, i) => {
    centers.push(
      Math.max(clamp(y, upper, lower), i ? centers[i - 1] + spacing : upper),
    );
  });
  for (let i = centers.length - 1; i >= 0; i--)
    centers[i] = Math.min(
      centers[i],
      i === centers.length - 1 ? lower : centers[i + 1] - spacing,
    );
  const tagRight = left - 6;

  return (
    <g className="er-plot-probe-guide" aria-hidden="true" pointerEvents="none">
      <line x1={x} x2={x} y1={top} y2={bottom + 11} />
      {sorted.map(({ y, axisValue, color }, i) => {
        const width = Math.min(
          tagRight - 2,
          Math.max(26, axisValue.length * 7 + 12),
        );
        const fontSize = Math.min(
          11,
          badgeHeight - 2,
          (width - 7) / (axisValue.length * 0.61),
        );
        return (
          <g key={axisValue}>
            <path
              d={`M${tagRight},${centers[i]} L${left},${y} H${x}`}
              style={{ stroke: color }}
            />
            <AxisBadge
              axis="y"
              x={tagRight - width}
              y={centers[i]}
              width={width}
              height={badgeHeight}
              value={axisValue}
              color={color}
              fontSize={fontSize}
            />
          </g>
        );
      })}
      {outputs.map(({ y, color }, index) => (
        <circle key={index} cx={x} cy={y} r={4} style={{ stroke: color }} />
      ))}
      <AxisBadge
        axis="x"
        x={xBadge}
        y={bottom + 20}
        width={xWidth}
        height={18}
        value={xValue}
      />
    </g>
  );
}
