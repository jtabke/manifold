import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeftRight,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  CornerUpRight,
} from "lucide-react";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import type { TradePoint } from "../candidateTradeSpace";
import { CaseStrip, CheckInspector, CheckList } from "./CandidateStudy";
import { useCandidateLink } from "./CandidateLink";
import { autoScale } from "./linkedScale";
import "../styles/tradeSpace.css";

type Shelf = ReturnType<typeof useCandidateShelf>;
type Metric = Shelf["trade"]["metrics"][number];
const caption = (metric: Metric) =>
  [metric.label, metric.unit].filter(Boolean).join(" · ");
const number = (v: number, digits = 6) => String(Number(v.toPrecision(digits)));
const statuses = {
  frontier: "Pareto frontier",
  dominated: "Dominated",
  failed: "Failed",
  unresolved: "Unresolved",
};

function Scatter({
  points,
  x,
  y,
  selectedId,
}: {
  points: TradePoint[];
  x: Metric;
  y: Metric;
  selectedId: string;
}) {
  const link = useCandidateLink()!;
  const host = useRef<HTMLDivElement>(null);
  const [{ width, height }, resize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      resize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  const visible = points.flatMap((p) =>
    p.x === undefined || p.y === undefined ? [] : [{ ...p, x: p.x, y: p.y }],
  );
  const xs = autoScale(
      visible.map((p) => p.x),
      false,
    ),
    ys = autoScale(
      visible.map((p) => p.y),
      false,
    );
  if (!xs || !ys)
    return (
      <div ref={host} className="ts-chart">
        No designs with both values. Choose other axes or inspect the unresolved
        values.
      </div>
    );
  const yTicks = ys.ticks(Math.max(3, Math.floor(height / 42)));
  const left = 32 + Math.max(...yTicks.map((n) => number(n).length)) * 6;
  const X = (n: number) => left + xs.fraction(n) * (width - left - 27);
  const Y = (n: number) => 16 + (1 - ys.fraction(n)) * (height - 59);
  const line = visible
    .filter((p) => p.status === "frontier")
    .sort((a, b) => a.x - b.x);
  const focus = visible.find((p) => p.id === link.selected);
  const better =
    focus?.dominatedBy && visible.find((p) => p.id === focus.dominatedBy);
  const grouped = new Map<string, typeof visible>();
  for (const p of visible) {
    const key = p.x + "," + p.y;
    const group = grouped.get(key) ?? [];
    group.push(p);
    grouped.set(key, group);
  }
  return (
    <div className="ts-chart" ref={host} onPointerLeave={() => link.hover()}>
      {width > 0 && height > 0 && (
        <>
          <svg width={width} height={height} aria-hidden="true">
            {xs.ticks(Math.max(3, Math.floor((width - left) / 80))).map((n) => (
              <g key={n} transform={`translate(${X(n)},0)`}>
                <line y1={10} y2={height - 36} />
                <text textAnchor="middle" y={height - 21}>
                  {number(n)}
                </text>
              </g>
            ))}
            {yTicks.map((n) => (
              <g key={n} transform={`translate(0,${Y(n)})`}>
                <line x1={left - 7} x2={width - 16} />
                <text textAnchor="end" x={left - 13} y={4}>
                  {number(n)}
                </text>
              </g>
            ))}
            <text
              className="ts-label"
              textAnchor="middle"
              x={(width + left - 27) / 2}
              y={height - 4}
            >
              {caption(x)}
            </text>
            <text
              className="ts-label"
              textAnchor="middle"
              transform={`translate(12,${(height - 25) / 2}) rotate(-90)`}
            >
              {caption(y)}
            </text>
            {focus && better && (
              <path
                stroke="var(--canvas-accent)"
                fill="none"
                strokeDasharray="2 3"
                d={`M${X(focus.x)},${Y(focus.y)}H${X(better.x)}V${Y(better.y)}`}
              />
            )}
            <polyline
              points={line.map((p) => [X(p.x), Y(p.y)].join(",")).join(" ")}
              stroke="var(--canvas-success)"
              strokeWidth={1.6}
              fill="none"
              strokeDasharray="5 4"
            />
          </svg>
          {[...grouped].map(([key, group]) => {
            const index = group.findIndex((p) => p.id === link.selected);
            const p = group[index < 0 ? 0 : index],
              px = X(p.x),
              py = Y(p.y);
            const selected = index >= 0;
            const current = group.findIndex((point) => point.id === selectedId);
            const next = group[(current + 1) % group.length];
            const label = group
              .map((p) => p.label + " · " + statuses[p.status])
              .join("\n");
            return (
              <button
                key={key}
                className="ts-mark"
                data-status={p.status}
                data-trial={p.trial}
                data-point={p.id}
                style={{ left: px, top: py }}
                aria-label={"Inspect " + next.label}
                aria-pressed={current >= 0}
                data-highlighted={selected}
                title={
                  label +
                  "\n" +
                  number(p.x) +
                  " " +
                  x.unit +
                  " · " +
                  number(p.y) +
                  " " +
                  y.unit
                }
                onPointerEnter={() => link.hover(p.id)}
                onPointerLeave={() => link.hover()}
                onClick={() => {
                  link.hover();
                  link.select(next.id);
                }}
              >
                <i />
                {!selected && group.length > 1 && <small>{group.length}</small>}
                {selected && (
                  <span
                    style={{
                      [px > width / 2 ? "right" : "left"]: 26,
                      top: py > height - 68 ? -12 : 7,
                    }}
                  >
                    {p.label}
                    {group.length > 1 &&
                      " · " + (index + 1) + "/" + group.length}
                  </span>
                )}
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}

export function TradeSpace({
  shelf,
  report,
}: {
  shelf: Shelf;
  report: (message: string) => void;
}) {
  const { metrics, analysis, setGoals, selected, select } = shelf.trade;
  const { trade } = shelf;
  const detail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (detail.current) detail.current.scrollTop = 0;
  }, [trade.check?.id, selected?.id]);
  if (trade.issue) return <p role="alert">{trade.issue}</p>;
  if (!analysis || !selected)
    return (
      <p>
        Resolve two worksheet inputs or results to compare designs on a chart.
      </p>
    );
  const { goals, points, frontier } = analysis;
  const axes = {
    x: metrics.find((m) => m.id === goals.x)!,
    y: metrics.find((m) => m.id === goals.y)!,
  };
  const swap = () =>
    setGoals({
      x: goals.y,
      y: goals.x,
      xMode: goals.yMode,
      yMode: goals.xMode,
    });
  const axis = (key: "x" | "y") => {
    const mode = key === "x" ? "xMode" : "yMode";
    const name = key.toUpperCase();
    return (
      <div className="ts-axis">
        <b>{name}</b>
        <select
          aria-label={name + " metric"}
          value={goals[key]}
          title={caption(axes[key])}
          onChange={(e) =>
            e.target.value === goals[key === "x" ? "y" : "x"]
              ? swap()
              : setGoals({ ...goals, [key]: e.target.value })
          }
        >
          {metrics.map((m) => (
            <option key={m.id} value={m.id}>
              {caption(m)}
            </option>
          ))}
        </select>
        <select
          aria-label={name + " objective"}
          value={goals[mode]}
          onChange={(e) => setGoals({ ...goals, [mode]: e.target.value })}
        >
          <option value="min">Min ↓</option>
          <option value="max">Max ↑</option>
        </select>
      </div>
    );
  };
  const witness = points.find((p) => p.id === selected.dominatedBy);
  const priority = (c: TradePoint["checks"][number]) =>
    c.pass === false ? 0 : c.pass === undefined ? 1 : c.binding ? 2 : 3;
  const checks = [...selected.checks].sort((a, b) => priority(a) - priority(b));
  const failed = checks.filter((c) => c.pass === false).length;
  const navigate = (step: number) => {
    const i = frontier.indexOf(selected.id);
    select(
      frontier[
        ((i < 0 && step < 0 ? 0 : i) + step + frontier.length) % frontier.length
      ],
    );
  };
  function delta(from: number, to: number) {
    const difference = to - from;
    if (!Number.isFinite(difference)) return "→ " + number(to);
    return difference === 0
      ? "equal"
      : (difference > 0 ? "+" : "") + number(difference, 5);
  }
  const run = (action: (id: string) => void) => {
    try {
      action(selected.id);
      report("");
    } catch (e) {
      report((e as Error).message);
    }
  };
  return (
    <>
      <CaseStrip trade={trade} />
      <div className="ts-layout" data-study={!!trade.scope}>
        <div className="ts-plot">
          <div className="ts-axes">
            {axis("x")}
            <button title="Swap axes" aria-label="Swap axes" onClick={swap}>
              <ArrowLeftRight size={14} />
            </button>
            {axis("y")}
          </div>
          <Scatter points={points} selectedId={selected.id} {...axes} />
          <div className="ts-legend">
            {!frontier.length && trade.scope ? (
              <div className="ts-none">
                No qualifying designs
                {trade.scope.caseIndex !== 0 &&
                  !!analysis.cases?.[0]?.passed && (
                    <button
                      onClick={() =>
                        trade.setScope({
                          plot: trade.scope!.plot,
                          caseIndex: 0,
                        })
                      }
                    >
                      Show nominal
                    </button>
                  )}
              </div>
            ) : (
              <div title="Passing designs where no other passing design improves one goal without worsening the other. Lines connect evaluated designs only.">
                <button
                  aria-label="Previous frontier design"
                  disabled={!frontier.length}
                  onClick={() => navigate(-1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <span data-status="frontier">
                  <i /> Pareto frontier · {frontier.length}
                </span>
                <button
                  aria-label="Next frontier design"
                  disabled={!frontier.length}
                  onClick={() => navigate(1)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
            {(["dominated", "failed", "unresolved"] as const).map((s) => {
              const n = points.filter((p) => p.status === s).length;
              return (
                n > 0 && (
                  <span data-status={s} key={s}>
                    <i />
                    {n} {statuses[s].toLowerCase()}
                  </span>
                )
              );
            })}
          </div>
        </div>
        <div ref={detail} className="ts-detail" data-status={selected.status}>
          <select
            aria-label="Selected candidate"
            value={selected.id}
            onChange={(e) => select(e.target.value)}
          >
            {points.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
                {p.active ? " · Working" : p.trial ? " · Live" : ""}
              </option>
            ))}
          </select>
          {trade.check ? (
            <CheckInspector shelf={shelf} report={report} />
          ) : (
            <>
              <div className="ts-summary" aria-live="polite">
                {witness ? (
                  <>
                    Dominated by{" "}
                    <button onClick={() => select(witness.id)}>
                      {witness.label} ↗
                    </button>
                  </>
                ) : selected.status === "failed" ? (
                  <>
                    {failed} failed {failed === 1 ? "check" : "checks"}
                  </>
                ) : (
                  statuses[selected.status]
                )}
              </div>
              {selected.cases && (
                <small className="ts-coverage">
                  {selected.cases.filter((c) => c.pass).length}/
                  {selected.cases.length} cases pass ·{" "}
                  {trade.scope?.caseIndex === "all"
                    ? "Worst value per goal"
                    : trade.scopeName}
                </small>
              )}
              {witness && <small>Change to match {witness.label}</small>}
              <dl>
                {(["x", "y"] as const).map((k) => (
                  <div key={k}>
                    <dt>
                      {axes[k].label}
                      {trade.scope?.caseIndex === "all" && (
                        <small>
                          {
                            selected.cases?.find(
                              (c) =>
                                c.caseIndex ===
                                selected[k === "x" ? "xCase" : "yCase"],
                            )?.name
                          }
                        </small>
                      )}
                    </dt>
                    <dd title={String(selected[k] ?? "")}>
                      {selected[k] === undefined
                        ? selected[k === "x" ? "xError" : "yError"]
                        : number(selected[k]) + " " + axes[k].unit}
                      {witness && (
                        <span className="ts-delta">
                          {delta(selected[k]!, witness[k]!)}
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              {!selected.trial && (
                <div className="ts-actions">
                  <button
                    aria-label={"Explore candidate " + selected.label}
                    onClick={() => run(shelf.explore)}
                  >
                    <CornerUpRight size={14} /> Explore
                  </button>
                  {points.some((p) => p.trial) && (
                    <button
                      aria-label={"Use " + selected.label + " as reference"}
                      aria-pressed={shelf.referenceId === selected.id}
                      onClick={() => run(shelf.reference)}
                    >
                      <Bookmark size={14} /> Reference
                    </button>
                  )}
                </div>
              )}
              <CheckList trade={trade} checks={checks} />
            </>
          )}
        </div>
      </div>
    </>
  );
}
