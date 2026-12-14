import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import type {
  DesignPoint,
  DesignSpace,
  DesignSpaceResult,
  designSpaceOptions,
} from "../designSpace";
import { fmt } from "./designFormatting";
import {
  ReferenceMarker,
  useDesignGesture,
  type BrushControls,
  type Position,
} from "./DesignGesture";
import "../styles/designTradeoffs.css";

type Context = {
  space: DesignSpace;
  options: ReturnType<typeof designSpaceOptions>;
};
type Goal = DesignSpace["objective"];
type Comparison = Pick<DesignSpaceResult, "points" | "ranked" | "frontier">;
type Output = Context["options"]["outputs"][number];
const label = (o: Output) => o.name + (o.unit ? " (" + o.unit + ")" : "");

export function AdditionalGoals({
  space,
  options,
  change,
}: Context & { change: (space: DesignSpace) => void }) {
  const goals = space.objectives ?? [];
  const used = new Set([space.objective, ...goals].map((o) => o.id));
  const available = options.outputs.filter((o) => !used.has(o.id));
  const literals = new Set(options.inputs.map((a) => a.id));
  const suggestion = available.find((o) => !literals.has(o.id)) ?? available[0];
  const set = (objectives: Goal[]) =>
    change({
      ...space,
      objectives: objectives.length ? objectives : undefined,
    });
  return (
    <>
      {goals.map((goal, i) => {
        const name = "Objective " + (i + 2);
        const current = options.outputs.find((o) => o.id === goal.id);
        const edit = (id: string, mode: Goal["mode"], target?: number) =>
          set(
            goals.map((o, j) =>
              j === i
                ? { id, mode, ...(mode === "target" ? { target } : {}) }
                : o,
            ),
          );
        return (
          <div className="ds-line" key={goal.id}>
            <select
              aria-label={name + " direction"}
              value={goal.mode}
              onChange={(e) =>
                edit(goal.id, e.target.value as Goal["mode"], current?.value)
              }
            >
              <option value="max">Maximize</option>
              <option value="min">Minimize</option>
              <option value="target">Match target</option>
            </select>
            <select
              aria-label={name + " output"}
              value={goal.id}
              onChange={(e) => {
                const id = e.target.value;
                edit(
                  id,
                  goal.mode,
                  options.outputs.find((o) => o.id === id)?.value,
                );
              }}
            >
              {!current && <option value={goal.id}>Unavailable</option>}
              {options.outputs
                .filter((o) => o.id === goal.id || !used.has(o.id))
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {label(o)}
                  </option>
                ))}
            </select>
            {goal.mode === "target" && (
              <input
                type="number"
                step="any"
                required
                aria-label={name + " target"}
                defaultValue={goal.target}
                onChange={(e) =>
                  edit(goal.id, goal.mode, e.currentTarget.valueAsNumber)
                }
              />
            )}
            <button
              aria-label={"Remove objective " + (i + 2)}
              onClick={() => set(goals.filter((g) => g !== goal))}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
      <button
        disabled={!suggestion}
        onClick={() => set([...goals, { id: suggestion.id, mode: "min" }])}
      >
        <Plus size={14} /> Add objective
      </button>
      {goals.length > 0 && (
        <small>
          Compare trade-offs on the Pareto frontier. Each goal uses its own
          worst case.
        </small>
      )}
    </>
  );
}

function scale(values: number[]) {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low;
  const position = (n: number) => {
    if (low === high) return 50;
    const fraction = Number.isFinite(span)
      ? (n - low) / span
      : (n / 2 - low / 2) / (high / 2 - low / 2);
    return 4 + 92 * fraction;
  };
  return { low, high, position };
}

function projectScores(
  result: Comparison,
  x: number,
  y: number,
  showFailed: boolean,
) {
  const front = new Set(result.frontier);
  const points = result.points.filter(
    (p) =>
      (p.pass || (showFailed && p.pass === false)) &&
      p.scores[x] !== null &&
      p.scores[y] !== null,
  );
  const horizontal = scale(points.map((p) => p.scores[x]!));
  const vertical = scale(points.map((p) => p.scores[y]!));
  const paths = { failed: "", other: "", frontier: "" };
  const dots = points
    .map((p) => {
      const u = horizontal.position(p.scores[x]!);
      const v = 100 - vertical.position(p.scores[y]!);
      const group = front.has(p.index)
        ? "frontier"
        : p.pass
          ? "other"
          : "failed";
      // Batch dots by series so even a large grid needs just three SVG paths.
      paths[group] += "M" + u.toFixed(4) + " " + v.toFixed(4) + "h0";
      return { index: p.index, u, v, group };
    })
    .sort((a, b) => a.u - b.u || a.v - b.v || a.index - b.index);
  const frontier = dots.filter((d) => d.group === "frontier");
  return { dots, frontier, paths, horizontal, vertical };
}

type Dot = ReturnType<typeof projectScores>["dots"][number];
function nearest(
  { u, v, width, height }: Position & { width: number; height: number },
  dots: Dot[],
) {
  let distance = Infinity;
  let closest = dots[0];
  for (const dot of dots) {
    const dx = (u - dot.u) * width;
    const dy = (v - dot.v) * height;
    const next = dx * dx + dy * dy;
    if (next < distance || (next === distance && dot.group === "frontier")) {
      distance = next;
      closest = dot;
    }
  }
  return closest;
}

export function TradeoffChart({
  space,
  options,
  point,
  result,
  pick,
  caseName,
  brushMode,
  brush,
}: Context &
  BrushControls & {
    point: DesignPoint;
    result: Comparison;
    pick: (index: number) => void;
    caseName?: string;
  }) {
  const goals = [space.objective, ...(space.objectives ?? [])];
  const outputs = goals.map((g) => options.outputs.find((o) => o.id === g.id)!);
  const [[x, y], axes] = useState([0, 1]);
  const [includeFailed, show] = useState(false);
  const showFailed = includeFailed || !result.frontier.length;
  const [hint, preview] = useState<number>();
  const { dots, frontier, paths, horizontal, vertical } = useMemo(
    () => projectScores(result, x, y, showFailed),
    [result, x, y, showFailed],
  );
  const current = dots.find((d) => d.index === point.index);
  const hover =
    hint === undefined || hint === point.index
      ? undefined
      : dots.find((d) => d.index === hint);
  const reference =
    space.reference === undefined
      ? undefined
      : dots.find((d) => d.index === space.reference);
  const marked = useMemo(() => {
    if (!space.selection?.length) return "";
    const ids = new Set(space.selection);
    return dots
      .filter((d) => ids.has(d.index))
      .map((d) => "M" + d.u.toFixed(4) + " " + d.v.toFixed(4) + "h0")
      .join("");
  }, [dots, space.selection]);
  const { handlers, rectangle } = useDesignGesture({
    index: point.index,
    selection: space.selection,
    brushMode,
    brush,
    pick,
    visible: !!current,
    hit: (p) => nearest(p, dots).index,
    hover: preview,
    within: ({ left, top, right, bottom }) =>
      dots
        .filter(
          (d) => d.u >= left && d.u <= right && d.v >= top && d.v <= bottom,
        )
        .map((d) => d.index)
        .sort((a, b) => a - b),
  });
  const title = (i: number) => {
    const g = goals[i];
    return (
      (g.mode === "target"
        ? "Absolute error · "
        : g.mode === "max"
          ? "Max · "
          : "Min · ") + label(outputs[i])
    );
  };
  const score = (p: DesignPoint, i: number) =>
    fmt(p.scores[i]) + (p.scores[i] === null ? "" : " " + outputs[i].unit);
  const failed = result.points.some((p) => p.pass === false);
  const move = (key: string) => {
    const list =
      !frontier.length || key === "ArrowUp" || key === "ArrowDown"
        ? dots
        : frontier;
    const at = list.findIndex((d) => d.index === point.index);
    const forward = key === "ArrowRight" || key === "ArrowDown";
    if (key === "Home" || (at < 0 && forward)) return pick(list[0].index);
    if (key === "End" || at < 0) return pick(list[list.length - 1].index);
    const next = (at + (forward ? 1 : -1) + list.length) % list.length;
    pick(list[next].index);
  };
  return (
    <section aria-label="Objective trade-offs">
      <h3>
        Pareto frontier{caseName && " · " + caseName}{" "}
        <small>
          {frontier.length} of {result.ranked.length} eligible designs
          {caseName && " in this case"}
        </small>
      </h3>
      {goals.length > 2 && (
        <div className="ds-line">
          {[x, y].map((idx, i) => (
            <select
              key={i}
              aria-label={i ? "Vertical objective" : "Horizontal objective"}
              value={idx}
              onChange={(e) => {
                const next = Number(e.target.value);
                axes(next === (i ? x : y) ? [y, x] : i ? [x, next] : [next, y]);
              }}
            >
              {goals.map((g, j) => (
                <option key={g.id} value={j}>
                  {title(j)}
                </option>
              ))}
            </select>
          ))}
        </div>
      )}
      {dots.length ? (
        <div className="ds-trade">
          <small>{title(y)}</small>
          <div className="ds-trade-y">
            {vertical.high !== vertical.low && (
              <span>{fmt(vertical.high)}</span>
            )}
            <span>{fmt(vertical.low)}</span>
          </div>
          <div
            role="group"
            tabIndex={0}
            className="ds-trade-plot"
            aria-label="Trade-off plot"
            aria-description="Use left and right for the frontier, up and down for visible points. Shift-drag to select a region. Space toggles a point."
            {...handlers}
            onKeyDown={(e) => {
              handlers.onKeyDown(e);
              if (e.defaultPrevented) return;
              if (
                ![
                  "ArrowLeft",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowDown",
                  "Home",
                  "End",
                ].includes(e.key)
              )
                return;
              e.preventDefault();
              e.stopPropagation();
              preview(undefined);
              move(e.key);
            }}
          >
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              width="100%"
              height="100%"
              aria-hidden="true"
            >
              {marked && <path className="ds-brushed" d={marked} />}
              <path className="ds-trade-failed" d={paths.failed} />
              <path className="ds-trade-other" d={paths.other} />
              <path className="ds-trade-front" d={paths.frontier} />
            </svg>
            {rectangle}
            {reference && <ReferenceMarker {...reference} />}
            {current && (
              <i style={{ left: current.u + "%", top: current.v + "%" }} />
            )}
            {hover && (
              <i
                className="ds-trade-hover"
                style={{ left: hover.u + "%", top: hover.v + "%" }}
              />
            )}
            {hover && (
              <div
                className="ds-trade-tip"
                style={{
                  [hover.u > 50 ? "right" : "left"]:
                    (hover.u > 50 ? 100 - hover.u : hover.u) + "%",
                  [hover.v > 50 ? "bottom" : "top"]:
                    (hover.v > 50 ? 100 - hover.v : hover.v) + "%",
                }}
              >
                #{hover.index} · {score(result.points[hover.index], x)} ·{" "}
                {score(result.points[hover.index], y)}
              </div>
            )}
          </div>
          <div className="ds-trade-x">
            <span>{fmt(horizontal.low)}</span>
            {horizontal.high !== horizontal.low && (
              <span>{fmt(horizontal.high)}</span>
            )}
          </div>
          <small>{title(x)}</small>
        </div>
      ) : (
        <small>No samples with both scores available in this view.</small>
      )}
      <div className="ds-legend">
        <span className="ds-trade-front">Frontier</span>
        <span>Other eligible</span>
        {failed && (
          <label>
            <input
              type="checkbox"
              checked={showFailed}
              disabled={!frontier.length}
              onChange={(e) => show(e.target.checked)}
            />{" "}
            <span data-pass="false">Show failed</span>
          </label>
        )}
      </div>
      <small aria-live="polite">
        #{point.index} ·{" "}
        {current?.group === "frontier"
          ? "On frontier"
          : point.pass
            ? "Dominated"
            : point.pass === null
              ? "Unresolved"
              : "Failed checks"}
        {goals.length > 2 && " · All goals count"}
        {space.reference !== undefined &&
          !reference &&
          " · A hidden in this view"}
        {caseName && " · Keep requires every case"}
        {!!dots.length &&
          (brushMode
            ? " · Drag to select"
            : frontier.length
              ? " · ← → frontier, ↑ ↓ samples"
              : " · ↑ ↓ samples")}
      </small>
    </section>
  );
}
