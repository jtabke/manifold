import { useLayoutEffect, useRef, useState } from "react";
import { useValueGesture } from "../interaction/useValueGesture";
import type { TargetDriver } from "../trialTarget";
import { autoScale, linkedScale } from "./linkedScale";
import "../styles/targetChart.css";

type Props = {
  driver: TargetDriver;
  unit: string;
  current?: number;
  target: number;
  onChange: (target: number) => void;
};

const top = 18,
  bottom = 122,
  height = 165;
const label = (v: number, precision = 6) =>
  String(Number(v.toPrecision(precision)));

// A zoomed range can be small compared with the absolute values of the ticks.
function tickLabels(values: number[]) {
  let digits = 5;
  let labels = values.map((v) => label(v, digits));
  while (digits < 17 && new Set(labels).size !== values.length) {
    digits++;
    labels = values.map((v) => label(v, digits));
  }
  return values.map((value, i) => ({ value, text: labels[i] }));
}

// All coordinates are in display units. Keep the viewport anchored to the
// response so the scale stays put while dragging or typing an external goal.
export function TargetChart({
  driver,
  unit,
  current,
  target,
  onChange,
}: Props) {
  const chart = useRef<SVGSVGElement>(null);
  const [width, resize] = useState(360);
  const horizontal = linkedScale(driver.low, driver.high, false);
  const values = driver.samples.flatMap((p) => (p.y === null ? [] : [p.y]));
  const vertical = autoScale(values, false);
  const available = !!horizontal && !!vertical;
  useLayoutEffect(() => {
    if (!chart.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) resize(entry.contentRect.width);
    });
    observer.observe(chart.current);
    return () => observer.disconnect();
  }, [available]);
  const prior = useRef(target);
  const drag = useValueGesture<undefined, number>({
    preview: (_, n) => onChange(n),
    finish: () => {},
    revert: () => onChange(prior.current),
  });
  if (!horizontal || !vertical)
    return <p className="tv-empty">No resolved samples in this range.</p>;
  const low = Math.min(...values),
    high = Math.max(...values);
  const ticks = tickLabels(vertical.ticks(5));
  const left = Math.min(
    width * 0.35,
    Math.max(...ticks.map((t) => t.text.length)) * 6.5 + 14,
  );
  const right = width - 26;
  const x = (v: number) => left + (right - left) * horizontal.fraction(v);
  const y = (v: number) => bottom - (bottom - top) * vertical.fraction(v);
  const xTicks = tickLabels(horizontal.ticks(width < 340 ? 4 : 6));
  const xLabelWidth = Math.max(...xTicks.map((t) => t.text.length)) * 6.5;
  const sparse = xTicks.some(
    (t, i) => i > 0 && x(t.value) - x(xTicks[i - 1].value) < xLabelWidth + 8,
  );
  // Round pointer noise only when it is negligible at this zoom. Preserve
  // exact endpoints (which may be tangencies) and the pre-drag value on Esc.
  const snap = (v: number) => {
    if (v <= low) return low;
    if (v >= high) return high;
    const rounded = Number(v.toPrecision(7));
    return rounded > low &&
      rounded < high &&
      Math.abs(rounded - v) < (high - low) * 1e-6
      ? rounded
      : v;
  };
  const read = (clientY: number) => {
    const rect = chart.current!.getBoundingClientRect();
    const local = ((clientY - rect.top) * height) / rect.height;
    return snap(vertical.value((bottom - local) / (bottom - top)));
  };
  const curve = driver.samples
    .map(({ x: v, y: w }, i) =>
      w === null
        ? ""
        : (i && driver.samples[i - 1].y !== null ? "L" : "M") +
          x(v) +
          "," +
          y(w),
    )
    .join("");
  const now = current ?? driver.samples.find((p) => p.x === driver.current)?.y;
  const targetY = y(Math.max(vertical.low, Math.min(vertical.high, target)));
  const inView = vertical.contains(target);
  const inputLabel =
    driver.label + (driver.unit ? " (" + driver.unit + ")" : "");
  return (
    <svg
      ref={chart}
      className="target-chart"
      width="100%"
      height={height}
      role="slider"
      tabIndex={0}
      aria-label={"Output target on " + driver.label + " curve"}
      aria-orientation="vertical"
      aria-valuemin={Math.min(target, low)}
      aria-valuemax={Math.max(target, high)}
      aria-valuenow={target}
      aria-valuetext={(label(target) + " " + unit).trim()}
      onPointerDown={(e) => {
        if (drag.startPointer(e, undefined)) {
          prior.current = target;
          drag.movePointer(e, read(e.clientY));
        }
      }}
      onPointerMove={(e) => {
        if (drag.pointer(e)) drag.movePointer(e, read(e.clientY));
      }}
      onPointerUp={(e) => drag.finishPointer(e, read(e.clientY), true)}
      onPointerCancel={drag.cancel}
      onLostPointerCapture={drag.cancel}
      onKeyDown={(e) => {
        const direction =
          e.key === "ArrowUp" || e.key === "ArrowRight"
            ? 1
            : e.key === "ArrowDown" || e.key === "ArrowLeft"
              ? -1
              : 0;
        if (!direction && e.key !== "Home" && e.key !== "End") return;
        e.preventDefault();
        e.stopPropagation();
        if (drag.pointer()) return;
        const next = vertical.value(
          vertical.fraction(target) + direction * (e.shiftKey ? 0.001 : 0.01),
        );
        onChange(e.key === "Home" ? low : e.key === "End" ? high : snap(next));
      }}
    >
      <title>
        Drag vertically to set a target · Arrow keys to step · Shift for fine
        steps
      </title>
      <text x={3} y={10}>
        {unit}
      </text>
      {ticks.map(({ value: t, text }) => (
        <g key={t}>
          <path
            d={"M" + left + " " + y(t) + "H" + right}
            stroke="var(--canvas-border)"
            opacity={t === 0 ? 1 : 0.55}
          />
          <text x={left - 8} y={y(t) + 4} textAnchor="end">
            {text}
          </text>
        </g>
      ))}
      {xTicks
        .filter((_, i) => !sparse || i === 0 || i === xTicks.length - 1)
        .map(({ value: t, text }) => (
          <text
            key={t}
            x={x(t)}
            y={140}
            textAnchor={
              x(t) > width - text.length * 3.5
                ? "end"
                : x(t) < text.length * 3.5
                  ? "start"
                  : "middle"
            }
          >
            {text}
          </text>
        ))}
      <text x={(left + right) / 2} y={159} textAnchor="middle">
        {inputLabel}
      </text>
      <path className="tc-curve" d={curve} />
      {horizontal.contains(driver.current) &&
        now != null &&
        vertical.contains(now) && (
          <circle className="tc-now" cx={x(driver.current)} cy={y(now)} r={6} />
        )}
      {inView && (
        <line
          className="tc-target"
          x1={left}
          x2={right + 8}
          y1={targetY}
          y2={targetY}
        />
      )}
      {driver.solutions.map(({ value, achieved, checks }) => {
        const state = checks.some((c) => c.pass === false)
          ? "fail"
          : checks.length && checks.every((c) => c.pass === true)
            ? "pass"
            : "unresolved";
        return (
          horizontal.contains(value) &&
          vertical.contains(achieved) && (
            <g key={value}>
              <line
                x1={x(value)}
                x2={x(value)}
                y1={y(achieved)}
                y2={bottom}
                stroke="var(--canvas-muted)"
                strokeDasharray="2 4"
                opacity={0.7}
              />
              <circle
                className="tc-hit"
                data-status={state}
                cx={x(value)}
                cy={y(achieved)}
                r={4.5}
              >
                <title>
                  {driver.label} = {label(value)} {driver.unit}
                </title>
              </circle>
            </g>
          )
        );
      })}
      <g
        className="tc-handle"
        transform={`translate(${right + 12},${targetY})`}
      >
        <circle r={8} />
        <path
          d={
            inView
              ? "M-3 -1.5 H3 M-3 1.5 H3"
              : target > high
                ? "M-3 1 L0 -2 L3 1"
                : "M-3 -1 L0 2 L3 -1"
          }
        />
      </g>
    </svg>
  );
}
