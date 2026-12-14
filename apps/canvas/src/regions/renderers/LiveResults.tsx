import { useMemo, useRef, useState } from "react";
import type { Page } from "../document";
import { liveTable, type LiveTable } from "../liveTable";
import type { LiveView, LivePanel } from "../liveView";
import { autoScale } from "./linkedScale";
import { columnLabels } from "./LiveQueryEditor";
import { CustomVisual } from "./CustomVisual";
import { ArrowLeft, ArrowRight } from "lucide-react";

type Sources = LiveTable["rows"][number]["sources"];
type TablePanel = Extract<LivePanel, { query: unknown }>;
type Props = {
  page: Page;
  panel: TablePanel;
  selection: LiveView["selection"];
  select: (sources: Sources) => void;
};
const compact = (n: number) => String(Number(n.toPrecision(6)));
const format = (n: number | string | null) =>
  typeof n === "number" ? compact(n) : (n ?? "—");
function chartGeometry(
  rows: LiveTable["rows"],
  kind: LivePanel["kind"],
  x: number,
  y: number,
) {
  const bars = kind === "bar";
  const points = rows.flatMap(({ values, sources }, i) => {
    const a = values[x],
      b = values[y];
    if (a == null || typeof b !== "number" || (!bars && typeof a !== "number"))
      return [];
    return [{ a, b, i, sources }];
  });
  const ys = autoScale(
    [...points.map((pt) => pt.b), ...(bars ? [0] : [])],
    false,
  );
  const xs = bars
    ? undefined
    : autoScale(
        points.map((pt) => Number(pt.a)),
        false,
      );
  if (!points.length || !ys || (!bars && !xs)) return;
  const px = (n: number) => 60 + 350 * xs!.fraction(n),
    py = (n: number) => 150 - 137 * ys.fraction(n);
  const step = 350 / points.length;
  const marks = points.map(({ a, b, sources, i }, j) => ({
    x: bars ? 60 + step * (j + 0.5) : px(Number(a)),
    y: py(b),
    label: format(a) + " → " + format(b),
    i,
    sources,
  }));
  const labels = bars
    ? marks.flatMap((m, i) =>
        i % Math.ceil(marks.length / 4) === 0
          ? [{ x: m.x, text: format(points[i].a).slice(0, 9) }]
          : [],
      )
    : xs!.ticks(5).map((v) => ({ x: px(v), text: compact(v) }));

  const line =
    kind === "line"
      ? marks
          .map(
            (m, j) =>
              (j > 0 && marks[j - 1].i === m.i - 1 ? "L" : "M") +
              m.x +
              "," +
              m.y,
          )
          .join("")
      : undefined;
  // Large series share a path while retaining an index for every original
  // observation. Probe in plot coordinates even on a zoomed canvas.
  const dense =
    marks.length > 700
      ? denseSeries(marks, bars ? py(0) : undefined)
      : undefined;
  return { marks, labels, ys, bars, py, step, dense, line };
}

function denseSeries(marks: { x: number; y: number }[], baseline?: number) {
  const bins = new Map<number, number[]>();
  const paths = marks.map(({ x, y }, i) => {
    const band = Math.floor(x / 8);
    const bin = bins.get(band);
    if (bin) bin.push(i);
    else bins.set(band, [i]);
    return (
      "M" + x + "," + y + (baseline === undefined ? "h0.001" : "V" + baseline)
    );
  });
  function nearest(e: React.MouseEvent<SVGRectElement>) {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse(),
    );
    let best: number | undefined,
      distance = 64;
    const band = Math.floor(p.x / 8);
    for (let b = band - 1; b <= band + 1; b++) {
      for (const i of bins.get(b) ?? []) {
        const m = marks[i];
        const y =
          baseline === undefined
            ? m.y
            : Math.min(
                Math.max(baseline, m.y),
                Math.max(Math.min(baseline, m.y), p.y),
              );
        const d = (m.x - p.x) ** 2 + (y - p.y) ** 2;
        if (d < distance) {
          distance = d;
          best = i;
        }
      }
    }
    return best;
  }
  return { nearest, paths, path: paths.join("") };
}
export function LiveResults({ page, panel, selection, select }: Props) {
  const [slice, go] = useState(0);
  // Browser click coordinates round to whole CSS pixels. Preserve the
  // fractional pointer position so a dense click selects the hovered mark.
  const hit = useRef<{ index?: number } | undefined>(undefined);
  const [probe, setProbe] = useState<{
    index: number;
    selection: Props["selection"];
  }>();
  const cursor = (index: number) => setProbe({ index, selection });
  const { query, kind } = panel;
  const x = "x" in panel ? (panel.x ?? 0) : 0;
  const y = "y" in panel ? (panel.y ?? 1) : 1;
  const result = useMemo(() => {
    try {
      return liveTable(page, query);
    } catch (e) {
      return (e as Error).message;
    }
  }, [page, query]);
  const geometry = useMemo(
    () =>
      kind === "table" || kind === "custom" || typeof result === "string"
        ? undefined
        : chartGeometry(result.rows, kind, x, y),
    [result, kind, x, y],
  );
  if (typeof result === "string") return <span role="alert">{result}</span>;
  const { rows } = result;
  const columns = columnLabels(result);
  const key = ({ id, row }: Sources[number]) => id + "~" + row;
  const marked = new Set(selection?.map(key));
  const selected = (sources: Sources) =>
    sources.some((item) => marked.has(key(item)));
  const related = selection?.some(
    (item) => item.id === query.source || item.id === query.join?.source,
  );
  const choose = (sources: Sources, extend: boolean) => {
    const all = sources.every((item) => marked.has(key(item)));
    if (!extend)
      return select(all && sources.length === marked.size ? [] : sources);
    const previous = selection ?? [];
    if (all) {
      const remove = new Set(sources.map(key));
      select(previous.filter((item) => !remove.has(key(item))));
    } else
      select([
        ...previous,
        ...sources.filter((item) => !marked.has(key(item))),
      ]);
  };
  const names = new Map(
    page.regions.filter((r) => r.data).map((r) => [r.id, r.data!.name]),
  );
  const origin = (sources: Sources) =>
    sources
      .slice(0, 5)
      .map((s) => (names.get(s.id) ?? s.id) + " · row " + s.row)
      .join(", ") + (sources.length > 5 ? "…" : "");
  if (!rows.length) return <small>No matching rows</small>;
  if (kind === "custom")
    return (
      <CustomVisual
        table={result}
        spec={panel.visual}
        selection={selection}
        select={choose}
      />
    );
  if (kind === "table") {
    const size = 25,
      start = Math.min(slice, Math.floor((rows.length - 1) / size)) * size;
    const match = related ? rows.findIndex((row) => selected(row.sources)) : -1;
    return (
      <>
        <div className="lv-table">
          <table>
            <thead>
              <tr>
                <th>Row</th>
                {columns.map((name, i) => (
                  <th key={i}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(start, start + size).map(({ values, sources }, i) => (
                <tr
                  key={i}
                  data-calculated-row={start + i}
                  data-chosen={selected(sources)}
                  title={origin(sources)}
                  onClick={(e) => choose(sources, e.shiftKey)}
                >
                  <th>
                    <button
                      aria-label={"Select " + origin(sources)}
                      aria-pressed={selected(sources)}
                      title="Click to select. Shift-click to toggle."
                    >
                      {sources[0]?.row}
                      {sources.length > 1 ? " +" + (sources.length - 1) : ""}
                    </button>
                  </th>
                  {values.map((v, j) => (
                    <td key={j} title={String(v ?? "Missing")}>
                      {format(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="lv-pages">
          <span>
            {rows.length > size
              ? start + 1 + "–" + Math.min(rows.length, start + size) + " of "
              : ""}
            {rows.length} {rows.length === 1 ? "row" : "rows"}
          </span>
          {match >= 0 && (match < start || match >= start + size) && (
            <button onClick={() => go(Math.floor(match / size))}>
              Show selection
            </button>
          )}
          {rows.length > size && (
            <>
              <button
                aria-label="Previous rows"
                disabled={!start}
                onClick={() => go(start / size - 1)}
              >
                <ArrowLeft size={13} />
              </button>
              <button
                aria-label="Next rows"
                disabled={start + size >= rows.length}
                onClick={() => go(start / size + 1)}
              >
                <ArrowRight size={13} />
              </button>
            </>
          )}
        </div>
      </>
    );
  }
  if (!geometry) return <small>No numeric observations for these axes</small>;
  const { marks, labels, ys, bars, py, step, dense, line } = geometry;
  const match = related
    ? marks.findIndex((mark) => selected(mark.sources))
    : -1;
  const focus =
    probe && probe.selection === selection ? probe.index : Math.max(0, match);
  const index = Math.min(focus, marks.length - 1),
    active = marks[index];
  return (
    <div className="lv-chart">
      <small>{columns[y]}</small>
      <svg
        viewBox="0 0 435 180"
        tabIndex={0}
        role="group"
        aria-label={
          columns[y] +
          " by " +
          columns[x] +
          ". Arrow keys inspect points. Enter selects. Shift+Enter toggles."
        }
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft")
            cursor(
              Math.max(
                0,
                Math.min(
                  index + (e.key === "ArrowRight" ? 1 : -1),
                  marks.length - 1,
                ),
              ),
            );
          else if (e.key === "Home") cursor(0);
          else if (e.key === "End") cursor(marks.length - 1);
          else if (e.key === "Enter" || e.key === " ")
            choose(active.sources, e.shiftKey);
          else return;
          e.preventDefault();
        }}
      >
        {ys.ticks(5).map((n) => (
          <g key={n}>
            <path stroke="var(--canvas-border)" d={"M60 " + py(n) + "H410"} />
            <text x={53} y={py(n) + 4} textAnchor="end">
              {compact(n)}
            </text>
          </g>
        ))}
        {labels.map(({ x, text }, i) => (
          <text key={i} x={x} y={170} textAnchor="middle">
            {text}
          </text>
        ))}
        {kind === "line" && (
          <path
            fill="none"
            stroke="var(--canvas-accent)"
            strokeWidth={2}
            d={line}
          />
        )}
        {dense ? (
          <g>
            <path
              fill="none"
              stroke="var(--canvas-accent)"
              opacity={related ? 0.24 : 1}
              strokeLinecap={bars ? "butt" : "round"}
              strokeWidth={bars ? step * 0.76 : 3}
              d={dense.path}
            />
            {match >= 0 && (
              <path
                fill="none"
                stroke="var(--canvas-success)"
                strokeLinecap={bars ? "butt" : "round"}
                strokeWidth={bars ? Math.max(1, step * 0.76) : 6}
                d={dense.paths
                  .filter((_, i) => selected(marks[i].sources))
                  .join("")}
              />
            )}
            <rect
              data-dense-count={marks.length}
              x={52}
              y={5}
              width={366}
              height={153}
              fill="transparent"
              cursor="crosshair"
              onPointerMove={(e) => {
                const at = dense.nearest(e);
                if (at !== undefined && at !== index) cursor(at);
              }}
              onPointerUp={(e) => {
                hit.current = { index: dense.nearest(e) };
              }}
              onClick={(e) => {
                const at = hit.current ? hit.current.index : dense.nearest(e);
                hit.current = undefined;
                if (at !== undefined) choose(marks[at].sources, e.shiftKey);
              }}
            >
              <title>
                {active.label} · {origin(active.sources)}
              </title>
            </rect>
          </g>
        ) : (
          marks.map((m, i) => {
            const chosen = selected(m.sources);
            return (
              <g
                key={m.i}
                data-point={m.i}
                data-calculated-row={m.i}
                data-chosen={chosen}
                opacity={related && !chosen ? 0.24 : 1}
                onPointerEnter={() => cursor(i)}
                onClick={(e) => choose(m.sources, e.shiftKey)}
              >
                <title>
                  {m.label} · {origin(m.sources)}
                </title>
                {bars ? (
                  <rect
                    x={m.x - step * 0.38}
                    y={Math.min(py(0), m.y)}
                    width={step * 0.76}
                    height={Math.max(0.6, Math.abs(py(0) - m.y))}
                    rx={2}
                  />
                ) : (
                  <circle
                    cx={m.x}
                    cy={m.y}
                    r={chosen ? 5 : marks.length > 300 ? 2 : 3.5}
                  />
                )}
              </g>
            );
          })
        )}
        {(!bars || dense) && (
          <circle
            className={dense ? "lv-probe" : "lv-focus"}
            cx={active.x}
            cy={active.y}
            r={7}
            fill="none"
            stroke="currentColor"
            pointerEvents="none"
          />
        )}
      </svg>
      <small>{columns[x]}</small>
      <button
        className="lv-point"
        data-calculated-row={active.i}
        title={origin(active.sources)}
        onClick={(e) => choose(active.sources, e.shiftKey)}
      >
        Row {active.sources[0]?.row} · {active.label}
      </button>
      {related && match < 0 ? (
        <small>Selection has no matching point</small>
      ) : (
        marks.length !== rows.length && (
          <small>
            {rows.length - marks.length} missing{" "}
            {rows.length - marks.length === 1 ? "pair" : "pairs"}
          </small>
        )
      )}
    </div>
  );
}
