import { useId, useMemo, useState, type PointerEvent } from "react";
import { csvBinRows, csvChart } from "../csvVisualization";
import type { CsvData } from "../dataSources";
import type { CsvVisualization } from "../visualization";
import { autoScale } from "./linkedScale";

export const csvFmt = (n: number) => String(Number(n.toPrecision(5)));
export const csvShort = (s: string, n = 22) =>
  s.length > n ? s.slice(0, n - 1) + "…" : s;
const left = 64,
  right = 467,
  top = 12,
  bottom = 192,
  width = right - left,
  height = bottom - top;
type Chart = ReturnType<typeof csvChart>;

export function csvSeriesSegment(
  kind: CsvVisualization["kind"],
  items: readonly { row?: number }[],
  i: number,
  x: number,
  y: number,
  base: number,
) {
  const row = items[i].row;
  const start = i === 0 || row !== items[i - 1].row! + 1;
  const end = i === items.length - 1 || row !== items[i + 1].row! - 1;
  const line = start
    ? `M${x} ${y}`
    : kind === "step"
      ? `H${x}V${y}`
      : `L${x} ${y}`;
  const area =
    kind === "area"
      ? `${start ? `M${x} ${base}` : ""}L${x} ${y}${end ? `V${base}Z` : ""}`
      : "";
  return { line, area, isolated: start && end };
}

export function csvXTicks({
  items,
  kind,
  xScale,
  left,
  slot,
  width,
  maxCategoryTicks,
}: {
  items: readonly { x: number | string; end?: number }[];
  kind: CsvVisualization["kind"];
  xScale?: ReturnType<typeof autoScale>;
  left: number;
  slot: number;
  width: number;
  maxCategoryTicks: number;
}) {
  if (xScale) {
    return xScale.ticks(5).map((n) => ({
      at: left + width * xScale.fraction(n),
      label: csvFmt(n),
    }));
  }
  const count = Math.min(items.length, maxCategoryTicks);
  if (kind === "bar") {
    return Array.from({ length: count }, (_, j) => {
      const i = Math.round(((items.length - 1) * j) / Math.max(1, count - 1));
      return {
        at: left + (i + 0.5) * slot,
        label: csvShort(String(items[i].x), 9),
      };
    });
  }
  return Array.from({ length: count + 1 }, (_, j) => {
    const i = Math.round((items.length * j) / count);
    return {
      at: left + slot * i,
      label: csvFmt(
        i === items.length ? items.at(-1)!.end! : Number(items[i].x),
      ),
    };
  });
}

export function csvSvgPoint(e: PointerEvent<SVGSVGElement>) {
  const transform = e.currentTarget.getScreenCTM();
  if (!transform) return;
  return new DOMPoint(e.clientX, e.clientY).matrixTransform(
    transform.inverse(),
  );
}

export function csvNearestPointIndex(
  points: readonly { x: number; y: number }[],
  x: number,
  y?: number,
) {
  let min = Infinity,
    best = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      d = (p.x - x) ** 2 + (y === undefined ? 0 : (p.y - y) ** 2);
    if (d < min) {
      min = d;
      best = i;
    }
  }
  return best;
}

export function csvSliderKeyIndex(key: string, index: number, length: number) {
  const next =
    key === "ArrowLeft" || key === "ArrowDown"
      ? index - 1
      : key === "ArrowRight" || key === "ArrowUp"
        ? index + 1
        : key === "Home"
          ? 0
          : key === "End"
            ? length - 1
            : undefined;
  return next === undefined
    ? undefined
    : Math.max(0, Math.min(length - 1, next));
}

// One path per layer keeps all observations accessible, including dense
// runs. Line and area segments stop at the first missing source row.
function geometry(chart: Chart) {
  const { items, kind } = chart;
  const bars = kind === "bar" || kind === "histogram";
  const values = items.map((p) => p.y);
  if (bars || kind === "area") values.push(0);
  const yScale = autoScale(values, false)!;
  const y = (v: number) => top + height * (1 - yScale.fraction(v));
  const xScale = bars
    ? undefined
    : autoScale(
        items.map((p) => Number(p.x)),
        false,
      );
  const x = (v: number) => left + width * xScale!.fraction(v);
  const slot = width / items.length;
  const base = y(0);
  const points = items.map((p, i) => ({
    x: bars ? left + (i + 0.5) * slot : x(Number(p.x)),
    y: y(p.y),
    row: p.row,
  }));
  const series: string[] = [],
    fill: string[] = [],
    dots: string[] = [];
  const radius = items.length > 250 ? 1.6 : 3.1;
  points.forEach(({ x, y }, i) => {
    if (bars) {
      const w = slot * (kind === "histogram" ? 0.97 : 0.79);
      if (y !== base) series.push(`M${x - w / 2} ${base}V${y}h${w}V${base}Z`);
      return;
    }
    if (kind !== "scatter") {
      const { line, area, isolated } = csvSeriesSegment(
        kind,
        points,
        i,
        x,
        y,
        base,
      );
      series.push(line);
      if (area) fill.push(area);
      if (items.length > 150 && !isolated) return;
    }
    dots.push(
      `M${x - radius} ${y}a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 ${-2 * radius} 0`,
    );
  });
  const xTicks = csvXTicks({
    items,
    kind,
    xScale,
    left,
    slot,
    width,
    maxCategoryTicks: 5,
  });
  return {
    bars,
    points,
    base,
    series: series.join(""),
    fill: fill.join(""),
    dots: dots.join(""),
    xTicks,
    yTicks: yScale
      .ticks(5)
      .filter((n) => kind !== "histogram" || Number.isInteger(n))
      .map((n) => ({ at: y(n), label: csvFmt(n) })),
  };
}

export function CsvChart({
  chart,
  data,
  view,
  sampled,
  selectedRow,
  reveal,
}: {
  selectedRow?: number;
  reveal?: (row: number) => void;
} & (
  | { chart: Chart; data: CsvData; view: CsvVisualization; sampled?: false }
  | {
      chart: Chart & { kind: "scatter" };
      data?: never;
      view?: never;
      sampled: true;
    }
)) {
  const { kind, items, xLabel, yLabel, skipped, totalRows } = chart;
  const g = useMemo(() => geometry(chart), [chart]);
  const [reading, read] = useState<number>();
  const [bin, setBin] = useState<number>();
  const [member, setMember] = useState(0);
  const gradient = useId();
  const selected =
    selectedRow !== undefined
      ? items.findIndex((p) => p.row === selectedRow + 1)
      : -1;
  const index = Math.min(items.length - 1, reading ?? Math.max(0, selected));
  const point = g.points[index],
    item = items[index];
  const histogram = kind === "histogram";
  const rows = useMemo(
    () =>
      bin !== undefined && histogram && data && view && bin < items.length
        ? csvBinRows(data, view, bin)
        : [],
    [bin, data, view, items.length, histogram],
  );
  const currentMember = Math.max(0, Math.min(member, rows.length - 1));
  const text = histogram
    ? `[${csvFmt(Number(item.x))}, ${csvFmt(item.end!)}${index === items.length - 1 ? "]" : ")"} · ${item.y} records`
    : `Row ${item.row} · ${item.x} → ${item.y}`;
  function nearest(e: PointerEvent<SVGSVGElement>) {
    const pos = csvSvgPoint(e);
    if (!pos) return;
    const { x, y } = pos;
    if (x < left || x > right || y < top || y > bottom) return;
    if (g.bars)
      return Math.min(
        items.length - 1,
        Math.floor(((x - left) / width) * items.length),
      );
    return csvNearestPointIndex(g.points, x, y);
  }
  function inspect(i: number) {
    const row = items[i]?.row;
    if (!reveal) return;
    if (row !== undefined) reveal(row - 1);
    else if (items[i]?.y) {
      setBin(i);
      setMember(0);
    }
  }
  return (
    <div className="csv-viz" data-csv-kind={kind} data-canvas-controls="">
      <div className="csv-viz-caption">
        <strong title={yLabel}>{yLabel}</strong>
        <small>
          {sampled ? (
            <>
              {items.length.toLocaleString()}{" "}
              {items.length + skipped < totalRows ? "sampled" : "shown"} of{" "}
              {totalRows.toLocaleString()} rows
              {skipped > 0 ? " · " + skipped.toLocaleString() + " skipped" : ""}
            </>
          ) : (
            <>
              {totalRows - skipped}{" "}
              {skipped ? "shown · " + skipped + " skipped" : "records"}
            </>
          )}
        </small>
      </div>
      <svg
        viewBox="0 0 480 234"
        role="slider"
        aria-label={
          sampled
            ? "Inspect sampled points"
            : `Inspect ${kind} chart of ${yLabel} by ${xLabel}`
        }
        aria-valuemin={1}
        aria-valuemax={items.length}
        aria-valuenow={index + 1}
        aria-valuetext={text}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            inspect(index);
            return;
          }
          const next = csvSliderKeyIndex(e.key, index, items.length);
          if (next !== undefined) {
            e.preventDefault();
            read(next);
          }
        }}
        onPointerMove={(e) => {
          const i = nearest(e);
          if (i !== undefined) read(i);
        }}
        onPointerUp={(e) => {
          if (e.button === 0) {
            const i = nearest(e);
            if (i !== undefined) {
              read(i);
              inspect(i);
            }
          }
        }}
      >
        <defs>
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity=".45" />
            <stop offset="100%" stopColor="currentColor" stopOpacity=".12" />
          </linearGradient>
        </defs>
        {g.yTicks.map(({ at, label }, i) => (
          <g key={i}>
            <path d={`M${left} ${at}H${right}`} className="csv-viz-grid" />
            <text x={left - 7} y={at + 4} textAnchor="end">
              {label}
            </text>
          </g>
        ))}
        {g.xTicks.map(({ at, label }, i) => (
          <text
            key={i}
            x={at}
            y={bottom + 16}
            textAnchor={
              at > right - 25 ? "end" : at < left + 25 ? "start" : "middle"
            }
          >
            {label}
          </text>
        ))}
        <text x={(right + left) / 2} y="228" textAnchor="middle">
          {csvShort(xLabel, 54)}
          <title>{xLabel}</title>
        </text>
        {g.base >= top && g.base <= bottom && (
          <path
            d={`M${left} ${g.base}H${right}`}
            stroke="var(--canvas-muted)"
            opacity=".55"
          />
        )}
        {g.fill && <path d={g.fill} fill={`url(#${gradient})`} />}
        {g.series && (
          <path
            d={g.series}
            fill={g.bars ? "currentColor" : "none"}
            stroke={g.bars ? "none" : "currentColor"}
            strokeWidth="2"
            opacity={g.bars ? 0.78 : 1}
          />
        )}
        {g.dots && <path d={g.dots} fill="currentColor" />}
        <line
          x1={point.x}
          x2={point.x}
          y1={top}
          y2={bottom}
          stroke="var(--canvas-muted)"
          strokeDasharray="3 3"
        />
        <circle
          cx={point.x}
          cy={point.y}
          r="4"
          fill="var(--canvas-surface)"
          stroke="currentColor"
          strokeWidth={2}
        />
      </svg>
      <div className="csv-viz-note">
        <span title={text}>{text}</span>
        {reveal && (
          <button
            disabled={histogram && !item.y}
            onClick={() => inspect(index)}
          >
            {histogram ? "Inspect bin" : "Show row"}
          </button>
        )}
      </div>
      {reveal && rows.length > 0 && (
        <div className="csv-viz-note">
          <span>
            Bin {bin! + 1} · {currentMember + 1} of {rows.length}
          </span>
          <button
            disabled={!currentMember}
            onClick={() => setMember(currentMember - 1)}
          >
            Previous
          </button>
          <button
            disabled={currentMember + 1 >= rows.length}
            onClick={() => setMember(currentMember + 1)}
          >
            Next
          </button>
          <button onClick={() => reveal(rows[currentMember] - 1)}>
            Show row {rows[currentMember]}
          </button>
        </div>
      )}
    </div>
  );
}
