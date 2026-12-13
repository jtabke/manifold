import { useContext } from "react";
import type { Page } from "../document";
import { responsePath, type ProposedLine } from "../comparisonResponse";
import { responseQuantity, sameResponseUnits } from "../responsePlot";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import { project } from "../worksheetProjection";
import { ProposedCaption, ProposedPage } from "./ProposedPage";
import "../styles/proposedResponse.css";

export function proposedColor(color?: string) {
  return color
    ? `color-mix(in srgb, ${color} 62%, var(--proposed-ink))`
    : "var(--proposed-ink)";
}

export function ProposedResponse({
  lines,
  x,
  y,
  right,
  top,
  color,
  dim,
}: {
  lines: ProposedLine[];
  x: (n: number) => number;
  y: (n: number) => number;
  right: number;
  top: number;
  color?: (index: number) => string | undefined;
  dim?: (index: number) => boolean;
}) {
  const caption = useContext(ProposedCaption);
  if (!lines.length) return null;
  const letters = Array.from(caption);
  const key =
    letters.length > 11 ? letters.slice(0, 10).join("") + "…" : caption;
  return (
    <g className="proposed-response" pointerEvents="none" fill="none">
      {lines.map((line) => (
        <g
          key={line.id}
          opacity={dim?.(line.index) ? 0.26 : 1}
          stroke={proposedColor(color?.(line.index))}
        >
          {line.changedLimit && (
            <path
              d={responsePath(line.points, "limit", x, y)}
              strokeDasharray="2 4"
              strokeWidth="1.5"
            />
          )}
          <path
            data-proposed-curve={line.id}
            strokeWidth="3"
            strokeDasharray="10 5"
            d={responsePath(line.points, "y", x, y)}
          />
          {line.y !== undefined && (
            <circle
              data-proposed-point={line.id}
              cx={x(line.x)}
              cy={y(line.y)}
              r="6"
              strokeWidth="3"
              fill="var(--canvas-surface)"
            />
          )}
        </g>
      ))}
      <g transform={`translate(${right},${top})`}>
        <path
          d="M-116 -4h24"
          stroke="var(--proposed-ink)"
          strokeWidth="2.5"
          strokeDasharray="9 4"
        />
        <text x="-85" y="0" fill="var(--proposed-ink)" aria-label={caption}>
          {key}
        </text>
      </g>
    </g>
  );
}

export function ProposedOutputs({
  page,
  model,
  outputs,
}: {
  page: Page;
  model: string;
  outputs: string[];
}) {
  const proposed = useContext(ProposedPage);
  const caption = useContext(ProposedCaption);
  if (!proposed) return null;
  const match = proposed.models?.find((m) => m.id === model);
  if (!match) return null;
  const p = project(proposed),
    base = project(page);
  const updates = outputs.flatMap((id) => {
    if (!match.outputs.includes(id)) return [];
    const next = responseQuantity(p, id),
      now = responseQuantity(base, id);
    if (
      (!next && !now) ||
      (sameResponseUnits(next, now) && now?.value === next?.value)
    )
      return [];
    const label = p.statements.get(id)?.name || base.statements.get(id)?.name;
    const value = next
      ? displayWorksheetValue(
          next,
          proposed.regions.find((r) => r.id === id)?.displayUnit,
        )
      : "Unresolved";
    return [
      <span key={id} data-proposed-value={id}>
        {label} <strong>{value}</strong>
      </span>,
    ];
  });
  if (!updates.length) return null;
  return (
    <div
      role="group"
      className="proposed-outputs"
      aria-label={caption + " outputs"}
    >
      <span>{caption}</span>
      {updates.slice(0, 3)}
      {updates.length > 3 && <span>+{updates.length - 3} more</span>}
    </div>
  );
}
