import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLayoutEffect, useMemo, useState, type PointerEvent } from "react";
import type { BoundaryPoint, BoundaryResult } from "../jointBoundary";
import type { JointRequest, JointResult, JointSolution } from "../jointTarget";
import type { NecessaryBounds } from "../necessaryBounds";
import type { FocusTrialContext, TrialDisplay } from "./FocusTrial";
import { JointOption, limiting } from "./JointResults";
import { LimitExplanation, narrowed, shown } from "./LimitExplanation";
import { useJointWork } from "./jointWork";
import { fraction } from "./surfaceGeometry";

type Props = {
  context: FocusTrialContext;
  request: JointRequest;
  baseline: JointResult;
  necessary?: NecessaryBounds;
  axis?: string;
  setAxis: (id: string) => void;
  controls: ReturnType<typeof useBoundaryControls>;
  onTry: (s: JointSolution) => void;
  setValid: (v: boolean) => void;
};
type Metric = {
  id: string;
  label: string;
  unit: string;
  target?: number;
  read: (s: JointSolution) => number | null;
};
function metrics(baseline: JointResult, axis: string): Metric[] {
  return [
    ...baseline.goals.map((g, i) => ({
      id: g.output,
      label: (baseline.study ? "Worst " : "") + g.label,
      unit: g.unit,
      target: g.target,
      read: (s: JointSolution) => limiting(g, s, i).reading.achieved,
    })),
    ...baseline.inputs
      .filter((a) => a.input !== axis)
      .map((a) => ({
        id: a.input,
        label: a.label,
        unit: a.unit,
        read: (s: JointSolution) =>
          s.values.find((v) => v.input === a.input)?.value ?? null,
      })),
  ];
}

const status = (point: BoundaryPoint) =>
  !point.solution ? "Unresolved" : point.solution.matched ? "Match" : "Miss";

function Profile({
  result,
  metric,
  index,
  pick,
}: {
  result: BoundaryResult;
  metric: Metric;
  index: number;
  pick: (i: number) => void;
}) {
  const { axis, points, necessary } = result;
  const ys = points.map((p) => (p.solution ? metric.read(p.solution) : null));
  const values = ys.filter((v): v is number => v !== null);
  if (metric.target !== undefined) values.push(metric.target);
  const low = values.length ? Math.min(...values) : 0;
  const high = values.length ? Math.max(...values) : 1;
  const x = (n: number) => 49 + fraction(n, axis.low, axis.high) * 262;
  const y = (n: number) => 116 - 102 * fraction(n, low, high);
  const point = points[index];
  const active = ys[index];
  const bound = necessary?.bounds.find((b) => b.input === axis.input);
  const excluded = necessary?.conflict
    ? [[axis.low, axis.high]]
    : bound
      ? [
          [axis.low, bound.low],
          [bound.high, axis.high],
        ].filter(([l, h]) => h > l)
      : [];
  const select = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const client = (320 * (e.clientX - rect.left)) / rect.width;
    let next = 0;
    for (let i = 1; i < points.length; i++) {
      if (
        Math.abs(x(points[i].value) - client) <
        Math.abs(x(points[next].value) - client)
      )
        next = i;
    }
    pick(next);
  };
  const nav = (i: number) => pick(Math.max(0, Math.min(points.length - 1, i)));
  const selection =
    shown(point.value, axis.unit, 9) +
    " · " +
    (active == null ? "Unresolved" : shown(active, metric.unit)) +
    " · " +
    status(point);
  return (
    <>
      <div className="bl-legend">
        <span>● Match</span>
        <span>× Miss</span>
        {excluded.length > 0 && (
          <span>
            <i /> Ruled out
          </span>
        )}
        {metric.target !== undefined && <span>┄ Goal</span>}
      </div>
      <svg
        className="bl-chart"
        viewBox="0 0 320 140"
        role="slider"
        tabIndex={0}
        aria-label={"Trace " + axis.label}
        aria-valuemin={0}
        aria-valuemax={points.length - 1}
        aria-valuenow={index}
        aria-valuetext={selection}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          select(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) select(e);
        }}
        onKeyDown={(e) => {
          switch (e.key) {
            case "Home":
              nav(0);
              break;
            case "End":
              nav(points.length - 1);
              break;
            case "ArrowLeft":
            case "ArrowDown":
              nav(index - 1);
              break;
            case "ArrowRight":
            case "ArrowUp":
              nav(index + 1);
              break;
            default:
              return;
          }
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {excluded.map(([start, end], i) => (
          <rect
            key={i}
            x={x(start)}
            y={8}
            width={x(end) - x(start)}
            height={114}
            className="bl-excluded"
          />
        ))}
        {[14, 65, 116].map((pos) => (
          <line
            key={pos}
            x1="49"
            x2="311"
            y1={pos}
            y2={pos}
            className="bl-grid"
          />
        ))}
        {values.length > 0 &&
          [...new Set([high, low])].map((v) => (
            <text key={v} x={44} y={y(v) + 3} textAnchor="end">
              {shown(v, "", 4)}
            </text>
          ))}
        <text x={48} y={136}>
          {shown(axis.low, "", 5)}
        </text>
        <text x={312} y={136} textAnchor="end">
          {shown(axis.high, "", 5)}
        </text>
        {metric.target !== undefined && (
          <line
            className="bl-target"
            x1="49"
            x2="311"
            y1={y(metric.target)}
            y2={y(metric.target)}
          />
        )}
        <line
          x1={x(point.value)}
          x2={x(point.value)}
          y1={6}
          y2={122}
          className="bl-cursor"
        />
        {points.map((p, i) => {
          const v = ys[i];
          return (
            <g
              key={i}
              transform={
                "translate(" +
                x(p.value) +
                "," +
                (v === null ? 120 : y(v)) +
                ")"
              }
            >
              {v === null ? (
                <rect x="-2" y="-2" width="4" height="4" fill="currentColor" />
              ) : p.solution?.matched ? (
                <circle r="3.1" className="bl-pass" />
              ) : (
                <path
                  d="M-2.7 -2.7L2.7 2.7M2.7 -2.7L-2.7 2.7"
                  className="bl-miss"
                />
              )}
            </g>
          );
        })}
        <circle
          cx={x(point.value)}
          cy={active === null ? 120 : y(active)}
          r={6}
          className="bl-ring"
        />
      </svg>
      <div className="bl-select">
        <button
          aria-label="Previous sample"
          disabled={index === 0}
          onClick={() => nav(index - 1)}
        >
          <ChevronLeft size={15} />
        </button>
        <select
          aria-label="Boundary sample"
          title={String(point.value)}
          value={index}
          onChange={(e) => nav(Number(e.target.value))}
        >
          {points.map((p, i) => (
            <option value={i} key={i} title={String(p.value)}>
              {shown(p.value, axis.unit, 9)} · {status(p)}
            </option>
          ))}
        </select>
        <strong>
          {active === null ? "Unresolved" : shown(active, metric.unit)}
        </strong>
        <button
          aria-label="Next sample"
          disabled={index === points.length - 1}
          onClick={() => nav(index + 1)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
    </>
  );
}

function firstIndex(points: BoundaryPoint[], value?: number) {
  const saved = points.findIndex((p) => p.value === value);
  if (saved !== -1) return saved;
  const match = points.findIndex((p) => p.solution?.matched);
  if (match !== -1) return match;
  return Math.max(
    0,
    points.findIndex((p) => !!p.solution),
  );
}
function label(name: string, unit: string) {
  return name + (unit ? " · " + unit : "");
}

export function useBoundaryControls(restored?: TrialDisplay["boundary"]) {
  const [samples, adjust] = useState(String(restored?.samples ?? 9));
  const [metricId, select] = useState(restored?.metric);
  const [cursor, pick] = useState<{ input: string; value: number } | undefined>(
    restored?.value === undefined
      ? undefined
      : { input: restored.axis, value: restored.value },
  );
  return { samples, adjust, metricId, select, cursor, pick };
}

export function BoundaryView({
  context,
  request,
  baseline,
  necessary,
  axis,
  setAxis,
  controls,
  onTry,
  setValid,
}: Props) {
  const { working, shelf } = context;
  const { samples, adjust, metricId, select, cursor, pick } = controls;
  const narrowedAxes = narrowed(necessary, baseline.inputs);
  const initial = narrowedAxes.find(
    ({ a, bound }) => a.current < bound.low || a.current > bound.high,
  );
  const driver =
    baseline.inputs.find((a) => a.input === axis) ??
    initial?.a ??
    baseline.inputs[0];
  const choices = metrics(baseline, driver.input);
  const metric = choices.find((c) => c.id === metricId) ?? choices[0];
  const count = Number(samples);
  const valid = Number.isInteger(count) && count >= 2 && count <= 100;
  const draft = useMemo(
    () =>
      valid ? { ...request, axis: driver.input, samples: count } : undefined,
    [request, driver.input, count, valid],
  );
  const answer = useJointWork(working, draft, baseline);
  const profile = answer?.boundary;
  const points = profile?.points ?? [];
  const index = firstIndex(
    points,
    cursor?.input === driver.input ? cursor.value : undefined,
  );
  const point = points[index];
  const move = (i: number) =>
    pick({ input: driver.input, value: points[i].value });
  const first = points.findIndex((p) => p.solution?.matched);
  const last = points.reduce(
    (end, p, i) => (p.solution?.matched ? i : end),
    -1,
  );
  const ready = answer?.error ? undefined : draft;
  useLayoutEffect(() => {
    setValid(!!ready);
    shelf.boundary.current = ready
      ? {
          request: ready,
          ...(point
            ? { point: { value: point.value, metric: metric.id } }
            : {}),
        }
      : undefined;
    return () => {
      shelf.boundary.current = undefined;
      setValid(true);
    };
  }, [shelf.boundary, setValid, ready, point, metric.id]);
  const conclusion = profile ? profile.necessary : necessary;
  const bound = conclusion?.bounds.find((b) => b.input === driver.input);
  const gaps: string[] = [];
  if (bound && first >= 0) {
    for (const [limit, match] of [
      [bound.low, points[first].value],
      [bound.high, points[last].value],
    ]) {
      if (
        limit > driver.low &&
        limit < driver.high &&
        Math.abs(limit - match) > (driver.high - driver.low) * 1e-8
      ) {
        gaps.push(
          [Math.min(limit, match), Math.max(limit, match)]
            .map((v) => shown(v, driver.unit, 9))
            .join(" to "),
        );
      }
    }
  }
  return (
    <section
      className="trial-target joint-results bl-panel"
      aria-label="Feasibility limits"
    >
      <div className="bl-fields">
        <label>
          Vary
          <select
            aria-label="Boundary input"
            value={driver.input}
            onChange={(e) => setAxis(e.target.value)}
          >
            {baseline.inputs.map((a) => (
              <option key={a.input} value={a.input}>
                {label(a.label, a.unit)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Show
          <select
            aria-label="Boundary metric"
            value={metric.id}
            onChange={(e) => select(e.target.value)}
          >
            {choices.map((m) => (
              <option key={m.id} value={m.id}>
                {label(m.label, m.unit)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Samples
          <input
            type="number"
            aria-label="Boundary samples"
            min="2"
            max="100"
            step="1"
            value={samples}
            onChange={(e) => adjust(e.target.value)}
          />
        </label>
      </div>
      {conclusion && (
        <LimitExplanation
          page={working}
          result={baseline}
          necessary={conclusion}
          axis={driver.input}
        />
      )}
      {!valid ? (
        <p role="alert">Choose 2–100 whole samples.</p>
      ) : answer?.error ? (
        <p role="alert">{answer.error}</p>
      ) : !profile ? (
        <div role="status" className="bl-progress">
          Retuning other inputs…{" "}
          {answer?.progress !== undefined && (
            <progress value={answer.progress} max={answer.total} />
          )}
        </div>
      ) : point ? (
        <>
          <Profile result={profile} metric={metric} index={index} pick={move} />
          <div className="bl-jumps">
            {first < 0 ? (
              <span>No sampled match</span>
            ) : (
              <>
                <button onClick={() => move(first)}>
                  Lowest match · {shown(points[first].value, driver.unit, 9)}
                </button>
                {first !== last && (
                  <button onClick={() => move(last)}>
                    Highest · {shown(points[last].value, driver.unit, 9)}
                  </button>
                )}
              </>
            )}
          </div>
          {gaps.length > 0 && (
            <small>
              <b>Still unresolved</b> · {gaps.join(" and ")} between the
              equation limits and sampled matches.
            </small>
          )}
          <small>
            {points.length} points including refinements. Other free inputs are
            retuned at each point. A miss can hide a solution.
          </small>
          {point.solution ? (
            <JointOption
              boundary
              index={0}
              context={context}
              result={{ ...baseline, solutions: [point.solution] }}
              onTry={() => onTry(point.solution!)}
            />
          ) : (
            <p role="status">No verified reading at this input.</p>
          )}
        </>
      ) : (
        <p role="status">No samples available. Review the search ranges.</p>
      )}
    </section>
  );
}
