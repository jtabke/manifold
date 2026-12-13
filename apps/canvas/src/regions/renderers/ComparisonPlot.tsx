import { memo, useMemo } from "react";
import { unitLabel } from "../../notebook/math";
import type { Page, Plot } from "../document";
import {
  plotOutputs,
  RESPONSE_COLORS,
  responseQuantity,
  sameResponseUnits,
  scaledResponsePlot,
} from "../responsePlot";
import {
  displayWorksheetValue,
  preferredWorksheetUnit,
} from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { project, worksheetProjection } from "../worksheetProjection";

const format = (n: number) => Number(n.toPrecision(4));

/** Read the very same sweep and display units as the editable response. */
export const ComparisonPlot = memo(function ComparisonPlot({
  page,
  plot,
}: {
  page: Page;
  plot: Plot;
}) {
  const p = project(page);
  const outputs = plotOutputs(plot);
  const input = responseQuantity(p, plot.input);
  const { low, high } = scaledResponsePlot(page, plot);
  const readSweep = useMemo(() => worksheetProjection.createSweepView(), []);
  const series = readSweep(page, { input: plot.input, outputs, low, high }, [
    page.active,
  ]);
  const axis = responseQuantity(p, plot.output) ?? series[0]?.unit;
  const lines = series.filter((s) => sameResponseUnits(axis, s.unit));
  const values = lines.flatMap((s) =>
    s.points.flatMap((pt) =>
      [pt.y, pt.limit].filter(
        (n): n is number => n !== undefined && Number.isFinite(n),
      ),
    ),
  );
  if (!input || !axis || !values.length)
    return <span>Response unavailable</span>;
  const name = (id: string) => {
    const statement = p.statements.get(id);
    return statement?.anonymous
      ? p.texts[id]
      : (statement?.name ?? "Unavailable");
  };
  const unit = (id: string) =>
    page.regions.find((r) => r.id === id)?.displayUnit;
  const display = preferredWorksheetUnit(axis, unit(plot.output));
  const yTick = (n: number) =>
    format(display?.fromBase(axis.absolute ? n + 273.15 : n) ?? n);
  const xUnit = worksheetInputUnit(p.statements.get(plot.input), input);
  const color = (i: number) =>
    plot.lineColors?.[outputs[i]] ?? RESPONSE_COLORS[i];
  for (const { index } of lines) {
    const q = responseQuantity(p, outputs[index]);
    if (q && sameResponseUnits(q, axis))
      values.push(q.absolute ? q.value - 273.15 : q.value);
  }
  const min = Math.min(...values),
    max = Math.max(...values);
  const fraction = (n: number, a: number, b: number) =>
    a === b
      ? 0.5
      : Number.isFinite(b - a)
        ? (n - a) / (b - a)
        : (n / 2 - a / 2) / (b / 2 - a / 2);
  const x = (v: number) => 71 + 350 * fraction(v, low, high);
  const y = (v: number) => 168 - 130 * fraction(v, min, max);
  return (
    <div className="cc-plot">
      <div>
        {outputs.map((id, i) => {
          const q = responseQuantity(p, id);
          return (
            <span key={id} style={{ color: color(i) }}>
              {name(id)} ={" "}
              {q && sameResponseUnits(q, axis)
                ? displayWorksheetValue(q, unit(id))
                : "Unavailable"}
            </span>
          );
        })}
      </div>
      <svg viewBox="0 0 450 220" aria-hidden="true">
        <path
          d="M71 22V184H421"
          fill="none"
          stroke="currentColor"
          opacity={0.45}
        />
        <text x={71} y={15}>
          {display?.label ?? unitLabel(axis)}
        </text>
        <text x={61} y={max === min ? 107 : 42} textAnchor="end">
          {yTick(max)}
        </text>
        {max !== min && (
          <text x={61} y={172} textAnchor="end">
            {yTick(min)}
          </text>
        )}
        <text x={71} y={202}>
          {format(xUnit.fromBase(low))}
        </text>
        <text x={421} y={202} textAnchor="end">
          {format(xUnit.fromBase(high))}
        </text>
        <text x={246} y={213} textAnchor="middle">
          {name(plot.input)} {xUnit.label && `(${xUnit.label})`}
        </text>
        {lines.map(({ index, points }) => {
          const path = (field: "y" | "limit") => {
            let start = true;
            return points
              .map((pt) => {
                const value = pt[field];
                if (value === undefined || !Number.isFinite(value)) {
                  start = true;
                  return "";
                }
                const cmd = start ? "M" : "L";
                start = false;
                return `${cmd}${x(pt.x)} ${y(value)}`;
              })
              .join(" ");
          };
          const q = responseQuantity(p, outputs[index]);
          return (
            <g key={index} stroke={color(index)} fill="none">
              {points.some((pt) => pt.limit !== undefined) && (
                <path d={path("limit")} strokeDasharray="5 4" />
              )}
              <path
                d={path("y")}
                strokeWidth="2"
                strokeDasharray={["none", "7 3", "2 3", "7 3 2 3"][index]}
              />
              {q && sameResponseUnits(q, axis) && (
                <circle
                  cx={x(input.value)}
                  cy={y(q.absolute ? q.value - 273.15 : q.value)}
                  r="4"
                  fill={color(index)}
                />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
});
