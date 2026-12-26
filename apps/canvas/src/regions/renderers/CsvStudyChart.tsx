import { useMemo, useState, type PointerEvent } from "react";
import { csvStudySeries, csvStudyTitle, type CsvStudyView } from "../csvStudy";
import { numericCell, readCsv, type CsvData } from "../dataSources";
import { autoScale } from "./linkedScale";

const left = 52,
  right = 435,
  top = 13,
  bottom = 168,
  width = right - left,
  height = bottom - top;
const format = (n: number) => String(Number(n.toPrecision(5)));
const color = (layer: number) =>
  ["var(--canvas-accent)", "#42b9a9", "#e1a252", "#719fe2"][layer] ??
  `hsl(${layer * 137.5},65%,60%)`;
const ramp = (t: number) => `hsl(${179 + 102 * t},65%,${42 + 28 * t}%)`;
type Mark = {
  x: number;
  y: number;
  rows: number[];
  layer: number;
  label: string;
  ink: string;
  r: number;
};

function mapping(data: CsvData, index?: number) {
  if (index === undefined) return;
  const { rows, headers } = readCsv(data);
  const values = rows.map((r) =>
    numericCell(r[index]) ? Number(r[index]) : NaN,
  );
  const valid = values.filter(Number.isFinite);
  const low = Math.min(...valid),
    high = Math.max(...valid);
  return {
    label: headers[index],
    low,
    high,
    fraction(row: number) {
      const value = values[row - 1];
      return Number.isFinite(value)
        ? low === high
          ? 0.5
          : (value - low) / (high - low)
        : undefined;
    },
  };
}

function geometry(data: CsvData, view: CsvStudyView) {
  const series = csvStudySeries(data, view);
  const { kind } = view;
  const { items, xLabel } = series[0].chart;
  const bars = kind === "bar" || kind === "histogram";
  const hues = mapping(data, view.colorColumn),
    sizes = mapping(data, view.sizeColumn);
  const extents = (values: number[]) => [
    Math.min(...values),
    Math.max(...values),
  ];
  const ys = autoScale(
    [
      ...series.flatMap(({ chart }) => extents(chart.items.map((i) => i.y))),
      ...(bars || kind === "area" ? [0] : []),
    ],
    false,
  )!;
  const xs = bars
    ? undefined
    : autoScale(
        series.flatMap(({ chart }) =>
          extents(chart.items.map((i) => Number(i.x))),
        ),
        false,
      );
  const y = (v: number) => bottom - height * ys.fraction(v);
  const base = y(0);
  const slot = width / items.length;
  const x = (v: number) => left + width * xs!.fraction(v);
  const points: Mark[] = [];
  const layers = series.map(({ chart, members }, layer) => {
    let line = "",
      area = "";
    chart.items.forEach((item, i) => {
      const row = item.row!;
      const px = bars ? left + slot * (i + 0.5) : x(Number(item.x));
      const py = y(item.y);
      const first = i === 0 || row !== chart.items[i - 1].row! + 1;
      const last =
        i === chart.items.length - 1 || row !== chart.items[i + 1].row! - 1;
      if (!bars && kind !== "scatter") {
        line += first
          ? `M${px} ${py}`
          : kind === "step"
            ? `H${px}V${py}`
            : `L${px} ${py}`;
        if (kind === "area")
          area +=
            (first ? `M${px} ${base}` : "") +
            `L${px} ${py}` +
            (last ? `V${base}Z` : "");
      }
      const hue = hues?.fraction(row),
        size = sizes?.fraction(row);
      const ink = hues
        ? hue === undefined
          ? "var(--canvas-muted)"
          : ramp(Math.round(hue * 32) / 32)
        : color(layer);
      const r =
        size === undefined
          ? chart.items.length > 500
            ? 1.8
            : 3.5
          : Math.sqrt(4 + 77 * size);
      const label = members
        ? `[${format(Number(item.x))}, ${format(item.end!)}${i === items.length - 1 ? "]" : ")"} · ${item.y} rows`
        : `Row ${row} · ${typeof item.x === "number" ? format(item.x) : item.x.slice(0, 80)} → ${format(item.y)} ${chart.yLabel}`;
      points.push({
        x: px,
        y: py,
        layer,
        label,
        rows: members ? members[i] : [row],
        ink,
        r,
      });
    });
    return { label: chart.yLabel, line, area, skipped: chart.skipped };
  });
  const count = Math.min(items.length, 4);
  const xTicks = xs
    ? xs.ticks(5).map((n) => ({ at: x(n), text: format(n) }))
    : kind === "bar"
      ? Array.from({ length: count }, (_, j) => {
          const i = Math.round(
              (j * (items.length - 1)) / Math.max(1, count - 1),
            ),
            label = String(items[i].x);
          return {
            at: points[i].x,
            text: label.length > 9 ? label.slice(0, 8) + "…" : label,
          };
        })
      : Array.from({ length: count + 1 }, (_, j) => {
          const i = Math.round((j * items.length) / count);
          return {
            at: left + i * slot,
            text: format(
              i === items.length ? items.at(-1)!.end! : Number(items[i].x),
            ),
          };
        });
  return {
    points,
    layers,
    xLabel,
    xTicks,
    hues,
    sizes,
    bars,
    slot,
    base,
    y,
    yTicks: ys.ticks(4),
  };
}

// Group observations into a few SVG paths. Each point retains source row IDs
// for pointer, keyboard and selection even on large or coincident datasets.
function glyph(x: number, y: number, r: number, i: number) {
  // Match marker areas across layers when size is a data channel.
  const radius = (Math.sqrt(Math.PI) * r) / 2;
  const diagonal = radius * Math.SQRT2;
  if (i % 3 === 1)
    return `M${x - radius} ${y - radius}h${2 * radius}v${2 * radius}h${-2 * radius}Z`;
  if (i % 3 === 2)
    return `M${x - diagonal} ${y}l${diagonal} -${diagonal}l${diagonal} ${diagonal}l-${diagonal} ${diagonal}Z`;
  return `M${x - r} ${y}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0`;
}
function paths(g: ReturnType<typeof geometry>, selected: Set<number>) {
  const groups = new Map<string, string[]>();
  const active = selected.size > 0;
  const add = (ink: string, path: string) => {
    if (!groups.has(ink)) groups.set(ink, []);
    groups.get(ink)!.push(path);
  };
  const w = g.slot * 0.86;
  let highlighted = 0;
  for (const { x, y, rows, ink, r, layer } of g.points) {
    const n = active ? rows.filter((row) => selected.has(row)).length : 0;
    highlighted += n;
    if (g.bars) {
      const bar = (py: number) =>
        `M${x - w / 2} ${g.base}V${py}h${w}V${g.base}Z`;
      if (n !== rows.length) add("dim " + ink, bar(y));
      if (n) add("lit " + ink, bar(n === rows.length ? y : g.y(n)));
    } else {
      add((n ? "lit " : "dim ") + ink, glyph(x, y, r, layer));
    }
  }
  return {
    highlighted,
    render: [...groups]
      .sort(([k], [b]) => k.slice(0, 3).localeCompare(b.slice(0, 3)))
      .map(([key, parts]) => (
        <path
          key={key}
          d={parts.join("")}
          fill={key.slice(4)}
          opacity={active && key.startsWith("dim") ? 0.18 : 0.92}
        />
      )),
  };
}

type Props = {
  data: CsvData;
  view: CsvStudyView;
  selected: Set<number>;
  notes: Map<number, string>;
  select: (rows: number[], append: boolean) => void;
};
export function CsvStudyChart({ data, view, selected, select, notes }: Props) {
  const title = csvStudyTitle(data, view);
  const g = useMemo(() => geometry(data, view), [data, view]);
  const marks = useMemo(() => paths(g, selected), [g, selected]);
  const notePath = useMemo(
    () =>
      notes.size
        ? g.points
            .filter((p) => p.rows.some((r) => notes.has(r)))
            .map(({ x, y, r }) => `M${x} ${y - r - 1}l-3 -5h6Z`)
            .join("")
        : "",
    [notes, g],
  );
  const [cursor, setCursor] = useState(0);
  const [over, hover] = useState(false);
  const [brush, setBrush] = useState<{
    start: number;
    end: number;
    pointer: number;
  }>();
  const index = Math.min(cursor, g.points.length - 1);
  const point = g.points[index];
  const note = point.rows.find((row) => notes.has(row));
  const readout =
    note === undefined ? point.label : point.label + " · " + notes.get(note);
  function hit(e: PointerEvent<SVGSVGElement>) {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return;
    const pos = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse(),
    );
    const x = Math.max(left, Math.min(right, pos.x));
    let nearest = 0,
      best = Infinity;
    g.points.forEach((p, i) => {
      const distance = (x - p.x) ** 2 + (g.bars ? 0 : (pos.y - p.y) ** 2);
      if (distance < best) {
        best = distance;
        nearest = i;
      }
    });
    setCursor(nearest);
    return { x, nearest };
  }
  const key = (i: number) => Math.max(0, Math.min(g.points.length - 1, i));
  const range = (a: number, b: number) =>
    g.points
      .filter((p) => p.x >= Math.min(a, b) && p.x <= Math.max(a, b))
      .flatMap((p) => p.rows);
  return (
    <div
      className="cs-plot"
      data-csv-study-kind={view.kind}
      data-highlighted-marks={marks.highlighted}
    >
      <div className="cs-legends">
        {g.layers.map(({ label, skipped }, i) => (
          <span key={i}>
            <i
              data-layer={i % 3}
              style={{ background: g.hues ? "var(--canvas-muted)" : color(i) }}
            />
            {label}
            {skipped > 0 && <small>{skipped} skipped</small>}
          </span>
        ))}
      </div>
      <svg
        viewBox="0 0 450 212"
        role="slider"
        aria-label={title}
        aria-valuemin={1}
        aria-valuemax={g.points.length}
        aria-valuenow={index + 1}
        aria-valuetext={readout}
        tabIndex={0}
        onKeyDown={(e) => {
          const delta =
            e.key === "ArrowLeft" || e.key === "ArrowDown"
              ? -1
              : e.key === "ArrowUp" || e.key === "ArrowRight"
                ? 1
                : 0;
          if (delta || e.key === "Home" || e.key === "End")
            setCursor(
              key(
                delta
                  ? index + delta
                  : e.key === "End"
                    ? g.points.length - 1
                    : 0,
              ),
            );
          else if (e.key === "Enter" || e.key === " ")
            select(point.rows, e.shiftKey || e.ctrlKey || e.metaKey);
          else return;
          e.preventDefault();
        }}
        onFocus={() => hover(true)}
        onBlur={() => hover(false)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const at = hit(e);
          if (!at) return;
          hover(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          setBrush({ start: at.x, end: at.x, pointer: e.pointerId });
        }}
        onPointerMove={(e) => {
          if (!e.isPrimary) return;
          const at = hit(e);
          if (!at) return;
          hover(true);
          if (brush && brush.pointer === e.pointerId)
            setBrush({ ...brush, end: at.x });
        }}
        onPointerUp={(e) => {
          if (!brush || brush.pointer !== e.pointerId) return;
          const at = hit(e);
          if (at)
            select(
              Math.abs(at.x - brush.start) < 3
                ? g.points[at.nearest].rows
                : range(brush.start, at.x),
              e.shiftKey || e.ctrlKey || e.metaKey,
            );
          setBrush(undefined);
        }}
        onLostPointerCapture={() => setBrush(undefined)}
        onPointerLeave={() => {
          if (!brush) hover(false);
        }}
      >
        {g.yTicks.map((v) => (
          <g key={v}>
            <path
              d={`M${left} ${g.y(v)}H${right}`}
              stroke="var(--canvas-border)"
            />
            <text x={left - 6} y={g.y(v) + 4} textAnchor="end">
              {format(v)}
            </text>
          </g>
        ))}
        {g.xTicks.map(({ at, text }, i) => (
          <text
            key={i}
            x={at}
            y={bottom + 16}
            textAnchor={
              at > right - 20 ? "end" : at < left + 20 ? "start" : "middle"
            }
          >
            {text}
          </text>
        ))}
        <text x={(left + right) / 2} y={204} textAnchor="middle">
          {g.xLabel.length > 52 ? g.xLabel.slice(0, 51) + "…" : g.xLabel}
          <title>{g.xLabel}</title>
        </text>
        {g.layers.map(({ line, area }, i) => (
          <g key={i} opacity={selected.size ? 0.35 : 1}>
            {area && <path d={area} fill={color(i)} opacity=".22" />}
            {line && (
              <path d={line} stroke={color(i)} fill="none" strokeWidth="1.8" />
            )}
          </g>
        ))}
        {marks.render}
        {notePath && (
          <path data-annotation="" d={notePath} fill="var(--canvas-text)" />
        )}
        {over && (
          <circle
            cx={point.x}
            cy={point.y}
            r={point.r + 3}
            fill="none"
            stroke="var(--canvas-text)"
            strokeWidth="1.5"
          />
        )}
        {brush && (
          <rect
            x={Math.min(brush.start, brush.end)}
            y={top}
            width={Math.abs(brush.end - brush.start)}
            height={height}
            fill="var(--canvas-accent)"
            fillOpacity=".22"
            stroke="var(--canvas-accent)"
          />
        )}
      </svg>
      {g.hues && (
        <div className="cs-mapping">
          {g.hues.label} · {format(g.hues.low)}{" "}
          <i
            style={{
              background: `linear-gradient(to right,${ramp(0)},${ramp(0.5)},${ramp(1)})`,
            }}
          />
          {format(g.hues.high)}
        </div>
      )}
      {g.sizes && (
        <div className="cs-mapping">
          {g.sizes.label} · {format(g.sizes.low)} ● → ⬤ {format(g.sizes.high)}
        </div>
      )}
      <div className="cs-readout" title={readout}>
        {over ? readout : "Drag across a range or choose a mark"}
      </div>
    </div>
  );
}
