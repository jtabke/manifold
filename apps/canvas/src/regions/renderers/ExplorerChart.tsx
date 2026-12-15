import { useMemo, useState, type MouseEvent } from "react";
import type {
  DesignExploration,
  DesignExplorerFilters,
  DesignProblem,
} from "../designExplorer";
import type { DesignSpaceResult } from "../designSpace";
import { fmt, shown } from "./designFormatting";
import "../styles/explorerChart.css";

type Props = {
  problem: DesignProblem;
  result: DesignSpaceResult;
  matches: DesignExploration;
  filters: DesignExplorerFilters;
  selected: number;
  reference?: number;
  onSelect: (index: number) => void;
  onLimit: (id: string, value: number | undefined) => void;
};

const compact = (n: number | null) =>
  n === null ? "—" : String(+n.toPrecision(5));
const clamp = (n: number) => Math.max(0, Math.min(n, 1));

// Scale to the whole sampled domain. Keeping excluded lines in the domain
// prevents the handles and the selected profile from jumping during a drag.
function layout(problem: DesignProblem, points: DesignExploration["points"]) {
  const columns = [
    ...problem.variables.map((v) => ({
      ...v,
      mode: "input" as const,
      caption: "Input",
      values: points.map((p): number | null => shown(p.inputs[v.id], v)),
    })),
    ...problem.goals.map((g, i) => ({
      ...g,
      caption:
        g.mode === "target"
          ? "Error from " + compact(g.target!)
          : g.mode === "min"
            ? "Minimize"
            : "Maximize",
      values: points.map((p) => p.scores[i]),
    })),
  ];
  const axes = columns.map((column) => {
    const resolved = column.values.filter(
      (v): v is number => v !== null && Number.isFinite(v),
    );
    const low = resolved.length ? Math.min(...resolved) : null;
    const high = resolved.length ? Math.max(...resolved) : null;
    const ascending = column.mode === "min" || column.mode === "target";
    const [top, bottom] = ascending ? [low, high] : [high, low];
    function position(value: number | null) {
      if (
        value === null ||
        top === null ||
        bottom === null ||
        !Number.isFinite(value)
      )
        return null;
      if (top === bottom) return 0.5;
      // Opposite finite extremes may overflow their difference.
      const k = Number.isFinite(bottom - top) ? 1 : 0.5;
      return (k * value - k * top) / (k * bottom - k * top);
    }
    return { ...column, top, bottom, position, ascending };
  });
  const rows = points.map(({ index }) => {
    const heights = axes.map((a) => a.position(a.values[index]));
    // Break the stroke at an unresolved coordinate. A straight connection
    // across it would imply a value for that objective.
    let path = "";
    heights.forEach((h, i) => {
      if (h !== null)
        path +=
          (heights[i - 1] == null ? "M" : "L") +
          i +
          " " +
          Math.round(h * 10000);
    });
    return { heights, path };
  });
  return { axes, rows };
}

type Axis = ReturnType<typeof layout>["axes"][number];
type Rows = ReturnType<typeof layout>["rows"];

function Limit({
  axis,
  limit,
  change,
}: {
  axis: Axis;
  limit?: number;
  change: Props["onLimit"];
}) {
  const { id, name, top, bottom } = axis;
  if (top === null || bottom === null || top === bottom) return null;
  const y = limit === undefined ? 1 : axis.position(limit)!;
  const label =
    limit === undefined
      ? "No limit"
      : (axis.ascending ? "≤ " : "≥ ") + fmt(limit) + " " + axis.unit;
  return (
    <div className="dx-limit" data-active={limit !== undefined}>
      {limit !== undefined && (
        <div className="dx-accepted" style={{ height: clamp(y) * 100 + "%" }} />
      )}
      <div className="dx-handle" style={{ top: clamp(y) * 100 + "%" }}>
        {y < 0 ? "↑" : y > 1 ? "↓" : "="}
      </div>
      <input
        type="range"
        aria-label={name + " limit"}
        aria-orientation="vertical"
        aria-valuetext={label}
        title={
          name +
          " · " +
          label +
          ". Drag up to tighten. Double-click or press Delete to clear."
        }
        min={0}
        max={1000}
        value={Math.round((1 - clamp(y)) * 1000)}
        onChange={(e) => {
          const t = e.currentTarget.valueAsNumber / 1000;
          change(id, t === 0 ? undefined : top * t + bottom * (1 - t));
        }}
        onDoubleClick={() => change(id, undefined)}
        onKeyDown={(e) => {
          if (e.key === "Delete" || e.key === "Backspace") {
            e.preventDefault();
            change(id, undefined);
          }
          e.stopPropagation();
        }}
      />
    </div>
  );
}

function nearest(event: MouseEvent, rows: Rows) {
  const box = event.currentTarget.getBoundingClientRect();
  const x =
    clamp((event.clientX - box.left) / box.width) *
    (rows[0].heights.length - 1);
  const y = (event.clientY - box.top) / box.height;
  const i = Math.floor(x),
    t = x - i;
  let distance = 12 / box.height,
    index: number | undefined;
  rows.forEach(({ heights }, j) => {
    const a = heights[i],
      b = heights[i + 1];
    if (a === null || (t > 0 && b == null)) return;
    const delta = Math.abs(a + t * ((b ?? a) - a) - y);
    if (delta < distance) {
      distance = delta;
      index = j;
    }
  });
  return index;
}

function goalLimit({ limits }: DesignExplorerFilters, axis: Axis) {
  return axis.mode !== "input" && limits && Object.hasOwn(limits, axis.id)
    ? limits[axis.id]
    : undefined;
}

export function ExplorerChart({
  problem,
  result,
  matches,
  filters,
  selected,
  reference,
  onSelect,
  onLimit,
}: Props) {
  const [hover, setHover] = useState<number>();
  const { axes, rows } = useMemo(
    () => layout(problem, matches.points),
    [problem, matches.points],
  );
  // Batch by tone, so even a large grid only needs a few SVG paths.
  const layers = useMemo(() => {
    const ranked = new Set(matches.ranked),
      front = new Set(matches.frontier);
    return [
      {
        title: "Other samples",
        tone: "context",
        path: rows
          .filter((_, i) => !ranked.has(i))
          .map((row) => row.path)
          .join(""),
      },
      {
        title: "Matches",
        tone: "matches",
        path: matches.ranked
          .filter((i) => !front.has(i))
          .map((i) => rows[i].path)
          .join(""),
      },
      {
        title: "Frontier",
        tone: "frontier",
        path: matches.frontier.map((i) => rows[i].path).join(""),
      },
      {
        title: "Near miss",
        tone: "near",
        path: rows[matches.nearMisses[0]]?.path,
      },
    ].filter((layer) => layer.path);
  }, [matches, rows]);
  if (!rows[selected]) return <div>No design selected</div>;
  const index = hover !== undefined && rows[hover] ? hover : selected;
  const probing = index !== selected;
  const cols = {
    gridTemplateColumns: "repeat(" + axes.length + ",minmax(0,1fr))",
  };
  const verdict = matches.points[index].pass;
  return (
    <div className="dx-chart" role="group" aria-label="Design profiles">
      <div className="dx-legend">
        {layers.map(({ title, tone }) => (
          <span key={tone} className={"dx-" + tone}>
            {title}
          </span>
        ))}
        {reference !== undefined && (
          <span className="dx-reference">Reference #{reference}</span>
        )}
        <span className={probing ? "dx-hover" : "dx-selected"}>
          {probing ? "Preview" : "Selected"} #{index} ·{" "}
          {verdict === null
            ? "Unresolved"
            : verdict
              ? result.points[index].pass
                ? "Pass"
                : "Case pass only"
              : "Fail"}
        </span>
      </div>
      <div className="dx-scroll">
        <div style={{ minWidth: axes.length * 108 }}>
          <div className="dx-head" style={cols}>
            {axes.map((a) => (
              <div
                key={a.mode + a.id}
                title={a.caption + " · " + a.name + " " + a.unit}
              >
                <div>{a.caption}</div>
                <b>{a.name}</b>
                <div
                  className={probing ? "dx-hover" : "dx-selected"}
                  title={fmt(a.values[index]) + " " + a.unit}
                >
                  {compact(a.values[index])} {a.unit}
                </div>
              </div>
            ))}
          </div>
          <div className="dx-labels" style={cols}>
            {axes.map((a) => (
              <div key={a.mode + a.id} title={fmt(a.top)}>
                {compact(a.top)}
              </div>
            ))}
          </div>
          <div className="dx-frame">
            <div
              className="dx-plot"
              style={{ marginInline: 50 / axes.length + "%" }}
              tabIndex={0}
              role="slider"
              aria-label="Inspect design"
              aria-valuemin={0}
              aria-valuemax={rows.length - 1}
              aria-valuenow={selected}
              aria-valuetext={
                "Design " +
                selected +
                ". " +
                axes
                  .map(
                    (a) =>
                      a.name +
                      " " +
                      a.caption +
                      " " +
                      fmt(a.values[selected]) +
                      " " +
                      a.unit,
                  )
                  .join(", ")
              }
              onKeyDown={(e) => {
                const next: Record<string, number> = {
                  ArrowDown: selected - 1,
                  ArrowLeft: selected - 1,
                  ArrowUp: selected + 1,
                  ArrowRight: selected + 1,
                  Home: 0,
                  End: rows.length - 1,
                };
                if (!Object.hasOwn(next, e.key)) return;
                e.preventDefault();
                e.stopPropagation();
                setHover(undefined);
                if (rows[next[e.key]]) onSelect(next[e.key]);
              }}
              onPointerMove={(e) => {
                if (e.pointerType !== "touch") setHover(nearest(e, rows));
              }}
              onPointerLeave={() => setHover(undefined)}
              onClick={(e) => {
                const i = nearest(e, rows);
                if (i !== undefined) {
                  setHover(undefined);
                  onSelect(i);
                }
              }}
            >
              <svg
                viewBox={"0 0 " + (axes.length - 1) + " 10000"}
                preserveAspectRatio="none"
                aria-hidden
              >
                {layers.map((l) => (
                  <path key={l.tone} className={"dx-" + l.tone} d={l.path} />
                ))}
                {reference !== undefined && (
                  <path className="dx-reference" d={rows[reference]?.path} />
                )}
                <path className="dx-outline" d={rows[selected].path} />
                <path className="dx-selected" d={rows[selected].path} />
                {probing && (
                  <>
                    <path className="dx-outline" d={rows[index].path} />
                    <path className="dx-hover" d={rows[index].path} />
                  </>
                )}
              </svg>
            </div>
            <div className="dx-axes" style={cols}>
              {axes.map((a, i) => {
                const h = rows[index].heights[i];
                return (
                  <div key={a.mode + a.id}>
                    {h !== null && (
                      <div
                        className={
                          "dx-dot " + (probing ? "dx-hover" : "dx-selected")
                        }
                        style={{ top: h * 100 + "%" }}
                      />
                    )}
                    {a.mode !== "input" && (
                      <Limit
                        axis={a}
                        limit={goalLimit(filters, a)}
                        change={onLimit}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="dx-labels" style={cols}>
            {axes.map((a) => {
              const limit = goalLimit(filters, a);
              return (
                <div key={a.mode + a.id} title={fmt(a.bottom)}>
                  {compact(a.bottom)}
                  {limit !== undefined && (
                    <div className="dx-selected" title={fmt(limit)}>
                      {a.ascending ? "≤ " : "≥ "}
                      {compact(limit)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div>
        Higher is better on each goal. Drag a handle up to filter or
        double-click to clear. Select a line or use arrow keys.
      </div>
    </div>
  );
}
