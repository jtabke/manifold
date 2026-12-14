import type { CandidateLinkState } from "./CandidateLink";
import { CandidateMarks } from "./CandidateMarks";
import { LinkedPlot } from "./LinkedPlot";
import { memo, useContext, useId, useMemo, type ReactNode } from "react";
import { unitLabel } from "../../notebook/math";
import type { Page, Plot } from "../document";
import {
  plotOutputs,
  linkedRenderer,
  scaledResponsePlot,
  RESPONSE_COLORS,
  responseQuantity,
  sameResponseUnits,
} from "../responsePlot";
import {
  displayWorksheetValue,
  preferredWorksheetUnit,
} from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { project } from "../worksheetProjection";
import { createResponseView, responsePath } from "../comparisonResponse";
import { ProposedResponse } from "./ProposedResponse";
import { ProposedPage } from "./ProposedPage";

const format = (n: number) => Number(n.toPrecision(4));

/** Read the very same sweep and display units as the editable response. */
export const ComparisonPlot = memo(function ComparisonPlot({
  page,
  plot,
  inspect,
  primary,
  candidates,
  action,
}: {
  page: Page;
  plot: Plot;
  inspect?: (id: string) => void;
  primary?: string;
  candidates?: CandidateLinkState;
  action?: ReactNode;
}) {
  const p = project(page);
  const gradient = useId();
  const linked = linkedRenderer(plot);
  const outputs = plotOutputs(plot);
  const input = responseQuantity(p, plot.input);
  const proposed = useContext(ProposedPage);
  const readView = useMemo(createResponseView, []);
  const {
    domain: { low, high },
    series: lines,
    values,
    axis,
    overlays,
  } = linked
    ? {
        domain: scaledResponsePlot(page, plot),
        series: [],
        values: [] as number[],
        axis: responseQuantity(p, plot.output),
        overlays: [],
      }
    : readView(page, plot, [page.active], inspect ? proposed : undefined);
  if (!input || (!linked && (!axis || !values.length)))
    return (
      <>
        <span>Response unavailable</span>
        {action}
      </>
    );
  const name = (id: string) => {
    const statement = p.statements.get(id);
    return statement?.anonymous
      ? p.texts[id]
      : (statement?.name ?? "Unavailable");
  };
  const unit = (id: string) =>
    page.regions.find((r) => r.id === id)?.displayUnit;
  const display = axis && preferredWorksheetUnit(axis, unit(plot.output));
  const yTick = (n: number) =>
    format(display?.fromBase(axis?.absolute ? n + 273.15 : n) ?? n);
  const xUnit = worksheetInputUnit(p.statements.get(plot.input), input);
  const color = (i: number) =>
    plot.lineColors?.[outputs[i]] ??
    `var(--response-default-${i}, ${RESPONSE_COLORS[i % RESPONSE_COLORS.length]})`;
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
  const lead = primary && outputs.includes(primary) ? primary : plot.output;
  const sorted = inspect
    ? [lead, ...outputs.filter((id) => id !== lead)]
    : outputs;
  return (
    <div className={inspect ? "cc-plot mx-chart" : "cc-plot"}>
      <div className="mx-chart-heading">
        <div className="mx-chart-values">
          {sorted.map((id) => {
            const i = outputs.indexOf(id);
            const q = responseQuantity(p, id);
            const reading =
              q &&
              (plot.view?.layout ||
                plot.view?.designs ||
                sameResponseUnits(q, axis))
                ? displayWorksheetValue(q, unit(id))
                : "Unavailable";
            if (inspect)
              return (
                <button
                  key={id}
                  type="button"
                  className="mx-chart-value"
                  style={{ color: color(i) }}
                  onClick={() => inspect(id)}
                  aria-label={`Inspect model output ${name(id)}`}
                >
                  <span>{name(id)} =</span> <strong>{reading}</strong>
                </button>
              );
            return (
              <span key={id} style={{ color: color(i) }}>
                {name(id)} = {reading}
              </span>
            );
          })}
        </div>
        {action}
      </div>
      {linked ? (
        <LinkedPlot
          compact
          candidates={candidates}
          page={page}
          plot={scaledResponsePlot(page, plot)}
          contexts={[page.active]}
          proposed={inspect ? proposed : undefined}
        />
      ) : (
        <svg viewBox="0 0 450 220" aria-hidden={candidates ? undefined : true}>
          {inspect && (
            <>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor={color(0)} stopOpacity=".23" />
                  <stop offset="1" stopColor={color(0)} stopOpacity=".01" />
                </linearGradient>
              </defs>
              <path
                d="M71 38H421M71 103H421M71 168H421"
                stroke="currentColor"
                opacity=".13"
              />
              <path
                d={`M${x(input.value)} 24V184`}
                stroke="currentColor"
                opacity=".38"
                strokeDasharray="4 4"
              />
            </>
          )}
          <path
            d="M71 22V184H421"
            fill="none"
            stroke="currentColor"
            opacity={0.45}
          />
          <text x={71} y={15}>
            {display?.label ?? unitLabel(axis!)}
          </text>
          <text x={61} y={max === min ? 107 : 42} textAnchor="end">
            {yTick(max)}
          </text>
          {inspect && max !== min && (
            <text x={61} y={107} textAnchor="end">
              {yTick(min / 2 + max / 2)}
            </text>
          )}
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
            const q = responseQuantity(p, outputs[index]);
            const trace = responsePath(points, "y", x, y);
            return (
              <g key={index} stroke={color(index)} fill="none">
                {inspect &&
                  lines.length === 1 &&
                  points.length > 1 &&
                  points.every((pt) => Number.isFinite(pt.y)) && (
                    <path
                      d={`${trace}L${x(points.at(-1)!.x)} 184L${x(points[0].x)} 184Z`}
                      fill={`url(#${gradient})`}
                      stroke="none"
                    />
                  )}
                {points.some((pt) => pt.limit !== undefined) && (
                  <path
                    d={responsePath(points, "limit", x, y)}
                    strokeDasharray="5 4"
                  />
                )}
                <path
                  d={trace}
                  strokeWidth={inspect ? 3 : 2}
                  strokeDasharray={["none", "7 3", "2 3", "7 3 2 3"][index]}
                />
                {q && sameResponseUnits(q, axis) && (
                  <circle
                    cx={x(input.value)}
                    cy={y(q.absolute ? q.value - 273.15 : q.value)}
                    r={inspect ? 6 : 4}
                    fill={color(index)}
                    stroke={inspect ? "var(--canvas-surface)" : undefined}
                    strokeWidth={inspect ? 2 : undefined}
                  />
                )}
              </g>
            );
          })}
          {overlays.length > 0 && (
            <ProposedResponse
              lines={overlays}
              x={x}
              y={y}
              top={15}
              right={421}
              color={outputs.length > 1 ? color : undefined}
            />
          )}
          {candidates && (
            <CandidateMarks
              link={candidates}
              page={page}
              input={plot.input}
              outputs={outputs}
              x={x}
              y={(v) => (min === max && v !== min ? NaN : y(v))}
              bounds={[71, 22, 421, 184]}
            />
          )}
        </svg>
      )}
    </div>
  );
});
