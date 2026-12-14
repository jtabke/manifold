import { useRef } from "react";
import { candidateQuantity } from "../candidateDesigns";
import type { Page } from "../document";
import { responseQuantity, sameResponseUnits } from "../responsePlot";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { project } from "../worksheetProjection";
import type { CandidateLinkState } from "./CandidateLink";
import "../styles/candidateMarks.css";

type Props = {
  link: CandidateLinkState;
  page: Page;
  input: string;
  outputs: string[];
  x: (base: number) => number;
  y: (value: number) => number;
  bounds: [left: number, top: number, right: number, bottom: number];
  surface?: boolean;
  operating?: { x: number; y?: number };
  clearProbe?: () => void;
};

// A candidate is a solved design, not another sample of the current sweep.
// Use the chart's transforms and clip at its bounds, never snap to a sample.
export function CandidateMarks({
  link,
  page,
  input,
  outputs,
  x,
  y,
  bounds,
  surface,
  operating,
  clearProbe,
}: Props) {
  const last = useRef<string | undefined>(undefined);
  const p = project(page);
  const horizontal = responseQuantity(p, input);
  const axis = responseQuantity(p, outputs[0]);
  if (!horizontal || !axis) return null;
  const inputUnit = worksheetInputUnit(p.statements.get(input), horizontal);
  const vertical =
    surface && worksheetInputUnit(p.statements.get(outputs[0]), axis);
  const unit = page.regions.find((r) => r.id === outputs[0])?.displayUnit;
  const name = (id: string) => p.statements.get(id)?.name || p.texts[id];
  const [left, top, right, bottom] = bounds;
  const positions = new Map<string, string[]>();
  const marks = link.points.flatMap((point) => {
    if (point.trial) return [];
    const a = candidateQuantity(link.page, point.id, input);
    if (!a || !sameResponseUnits(a, horizontal)) return [];
    const px = x(a.value);
    if (!(px >= left && px <= right)) return [];
    return outputs.flatMap((output) => {
      const b = candidateQuantity(link.page, point.id, output);
      if (!b || !sameResponseUnits(b, axis)) return [];
      const py = y(!surface && b.absolute ? b.value - 273.15 : b.value);
      if (!(py >= top && py <= bottom)) return [];
      const key = px + "," + py;
      const group = positions.get(key) ?? [];
      if (!positions.has(key)) positions.set(key, group);
      if (!group.includes(point.id)) group.push(point.id);
      const value = vertical
        ? vertical.format(b.value)
        : displayWorksheetValue(b, unit);
      const details =
        name(input) +
        " = " +
        inputUnit.format(a.value) +
        " · " +
        name(output) +
        " = " +
        value;
      // Leave the native operating point draggable when a design coincides.
      const current = responseQuantity(p, output);
      const coincident = operating
        ? px === operating.x && py === operating.y
        : a.value === horizontal.value && b.value === current?.value;
      return [{ point, output, px, py, details, group, coincident }];
    });
  });
  return marks.map(({ point, output, px, py, details, group, coincident }) => {
    const { id, label, status } = point;
    const title = [
      label,
      link.scopeName
        ? status + " in " + link.scopeName + " · Worksheet coordinates"
        : status,
      details,
      surface
        ? "Candidate projection · Map colors hold other inputs fixed"
        : "Full design · Other inputs may differ from the curve",
      group.length > 1 ? group.length + " designs here · Click to cycle" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const key = JSON.stringify([id, output]);
    const radius = coincident ? 14 : 9;
    const button = (
      <button
        key={key}
        type="button"
        data-canvas-controls=""
        data-candidate-mark={id}
        data-coincident={coincident || undefined}
        data-status={status}
        data-output={output}
        aria-label={title}
        aria-pressed={link.selected === id}
        title={title}
        style={surface ? { left: px + "%", top: py + "%" } : undefined}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerMove={(e) => e.stopPropagation()}
        onPointerEnter={() => {
          clearProbe?.();
          link.hover(id);
        }}
        onPointerLeave={() => link.hover()}
        onFocus={(e) => {
          e.stopPropagation();
          if (e.currentTarget.matches(":focus-visible")) link.hover(id);
        }}
        onBlur={() => link.hover()}
        onClick={(e) => {
          e.stopPropagation();
          const previous = last.current ? group.indexOf(last.current) : -1;
          const next =
            e.detail && previous >= 0
              ? group[(previous + 1) % group.length]
              : id;
          last.current = next;
          link.select(next);
          if (e.detail) link.hover(next);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      />
    );
    return surface ? (
      button
    ) : (
      <foreignObject
        key={key}
        x={px - radius}
        y={py - radius}
        width={2 * radius}
        height={2 * radius}
        pointerEvents="none"
      >
        {button}
      </foreignObject>
    );
  });
}
