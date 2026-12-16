import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import type { ArchitectureRequest } from "../designArchitecture";
import type {
  ArchitectureSearch,
  ArchitectureSearchResult as Result,
  ArchitectureRun,
} from "../architectureSearch";
import { designSpaceOptions, type DesignPoint } from "../designSpace";
import { project } from "../worksheetProjection";
import { display, fmt } from "./designFormatting";

type Goal = Result["goals"][number];
type Entry = { run: number; point: DesignPoint | null };
type Props = {
  page: Page;
  problem: EngineeringProblem;
  result: Result;
  search: ArchitectureSearch;
  systemNumbers?: number[];
  edit: () => void;
  save: (request: ArchitectureRequest) => void;
};
const label = (g: Goal) =>
  g.name +
  (g.mode === "target" ? " error" : "") +
  (g.unit ? " · " + g.unit : "") +
  (g.mode === "max" ? " ↑" : " ↓");
const color = (run: number) =>
  run === 0
    ? "var(--canvas-accent)"
    : run === 1
      ? "var(--graphite-green, var(--canvas-success))"
      : `hsl(${((run - 2) * 137 + 34) % 360} 84% 75%)`;
function scale(values: number[]) {
  let low = Infinity,
    high = -Infinity;
  for (const value of values) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const span = high - low;
  const pos = (v: number) =>
    low === high
      ? 0.5
      : Number.isFinite(span)
        ? (v - low) / span
        : (v / 2 - low / 2) / (high / 2 - low / 2);
  return { pos, low, high };
}
function runLabel(index: number, numbers?: number[]) {
  if (!numbers) return String(index + 1);
  return index === 0 ? "Baseline" : "System " + numbers[index];
}
function Chart({
  result,
  systemNumbers,
  current,
  index,
  pick,
}: {
  result: Result;
  systemNumbers?: number[];
  current: Entry;
  index: number;
  pick: (entry: Entry) => void;
}) {
  const { frontier, goals, runs } = result;
  const [x, setX] = useState(0);
  const [y, setY] = useState(goals.length > 1 ? 1 : -1);
  const chart = useMemo(() => {
    const entries = frontier.map((e) => ({ ...e, front: true }));
    const winners = new Set(frontier.map((e) => e.point));
    for (const [run, r] of runs.entries())
      if (r.best && !winners.has(r.best))
        entries.push({ run, point: r.best, front: false });
    const horiz = scale(entries.map((e) => e.point.scores[x]!));
    const ordinate = (e: (typeof entries)[number]) =>
      y < 0 ? (systemNumbers?.[e.run] ?? e.run + 1) : e.point.scores[y]!;
    const vertical = scale(entries.map(ordinate));
    const points = entries.map((e) => ({
      ...e,
      left: 3 + horiz.pos(e.point.scores[x]!) * 94,
      top: 96 - vertical.pos(ordinate(e)) * 92,
    }));
    const paths = new Map<number, string>();
    for (const p of points) {
      const d = "M" + p.left + " " + p.top + "h0";
      const key = p.front ? p.run : -1 - p.run;
      paths.set(key, (paths.get(key) ?? "") + d);
    }
    return { points, paths, horiz, vertical };
  }, [frontier, runs, x, y, systemNumbers]);
  if (!frontier.length)
    return (
      <p>
        No eligible designs found in this sample. Check rejected changes and the
        saved limits, or try a larger search.
      </p>
    );
  const { points, paths, horiz, vertical } = chart;
  const selected = points.find(
    (p) => p.run === current.run && p.point.index === current.point?.index,
  );
  const move = (d: number) =>
    pick(
      frontier[
        index === -1
          ? d > 0
            ? 0
            : frontier.length - 1
          : (index + frontier.length + d) % frontier.length
      ],
    );
  const choices = goals.map((g, i) => (
    <option key={g.id} value={i}>
      {label(g)}
    </option>
  ));
  return (
    <>
      <div className="dw-row ax-axes">
        <label>
          Y
          <select
            aria-label="Vertical axis"
            value={y}
            onChange={(e) => {
              const i = Number(e.target.value);
              if (i === x) setX(y);
              setY(i);
            }}
          >
            {goals.length === 1 ? (
              <option value={-1}>
                {systemNumbers
                  ? "System number (0 = baseline)"
                  : "Architecture number"}
              </option>
            ) : (
              choices
            )}
          </select>
        </label>
        <label>
          X
          <select
            aria-label="Horizontal axis"
            value={x}
            onChange={(e) => {
              const i = Number(e.target.value);
              if (i === y) setY(x);
              setX(i);
            }}
          >
            {choices}
          </select>
        </label>
      </div>
      <div className="ax-chart">
        <small>{fmt(vertical.high)}</small>
        <small>{vertical.low !== vertical.high && fmt(vertical.low)}</small>
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          tabIndex={0}
          role="group"
          aria-label="Combined Pareto frontier. Select a point or use arrow keys."
          onKeyDown={(e) => {
            if (
              ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                e.key,
              )
            ) {
              e.preventDefault();
              move(["ArrowLeft", "ArrowDown"].includes(e.key) ? -1 : 1);
            }
          }}
          onClick={(e) => {
            const b = e.currentTarget.getBoundingClientRect();
            const dist = (p: (typeof points)[number]) =>
              Math.hypot(
                e.clientX - b.left - (p.left * b.width) / 100,
                e.clientY - b.top - (p.top * b.height) / 100,
              );
            pick(points.reduce((a, b) => (dist(a) <= dist(b) ? a : b)));
          }}
        >
          {Array.from(paths, ([run, d]) => (
            <path
              key={run}
              d={d}
              fill="none"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
              strokeWidth="7"
              stroke={color(run >= 0 ? run : -1 - run)}
              opacity={run >= 0 ? 0.93 : 0.42}
            />
          ))}
          {selected && (
            <path
              d={"M" + selected.left + " " + selected.top + "h0"}
              stroke={color(selected.run)}
              strokeWidth={10}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {selected && (
          <i style={{ left: selected.left + "%", top: selected.top + "%" }} />
        )}
        <div className="dw-row">
          <small>{fmt(horiz.low)}</small>
          <small>{horiz.low !== horiz.high && fmt(horiz.high)}</small>
        </div>
      </div>
      <div className="dw-row">
        <small>
          {goals.length > 2 &&
            "All " + goals.length + " goals determine the frontier. "}
          Faint dots show off-frontier primary winners.
        </small>
        <div className="dw-actions">
          <button
            aria-label="Previous frontier design"
            onClick={() => move(-1)}
          >
            <ChevronLeft size={15} />
          </button>
          <span aria-live="polite">
            {index < 0 ? "Off frontier" : index + 1 + " / " + frontier.length}
          </span>
          <button aria-label="Next frontier design" onClick={() => move(1)}>
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </>
  );
}

function Inspector({
  page,
  problem,
  result,
  search,
  systemNumbers,
  save,
  current,
  index,
}: Props & { current: Entry; index: number }) {
  const run = result.runs[current.run],
    point = current.point;
  const projection = project(page);
  const { inputs } = useMemo(() => designSpaceOptions(page), [page]);
  const [name, rename] = useState("");
  const [error, report] = useState("");
  return (
    <aside>
      <h3>
        <span>
          {runLabel(current.run, systemNumbers)} · {run.name}
        </span>
      </h3>
      <small>
        {index >= 0
          ? "On the combined frontier"
          : point
            ? "Best eligible primary score"
            : "No eligible design"}
      </small>
      {run.error && <p role="alert">{run.error}</p>}
      {!!run.disconnected.length && (
        <p className="ax-warning">
          No longer driving the study ·{" "}
          {run.disconnected.map((d) => d.name).join(", ")}
        </p>
      )}
      {!!run.routes.length && (
        <details>
          <summary>Connections · {run.routes.length}</summary>
          {run.routes.map(({ target, source }) => (
            <div key={target}>
              {projection.statements.get(target)?.name ?? target} ←{" "}
              {projection.statements.get(source)?.name ?? source}
            </div>
          ))}
        </details>
      )}
      {point && (
        <>
          <h3>Worst cases</h3>
          {result.goals.map((g, i) => {
            const k = point.worstCases[i],
              v = point.stress?.limiting[i];
            return (
              <div key={g.id}>
                <div className="dw-row">
                  <span>{label(g)}</span>
                  <b>{fmt(point.scores[i])}</b>
                </div>
                <small>
                  {k !== null && point.cases[k].name}
                  {v && v.kind !== "baseline" && " · " + v.kind + " " + v.index}
                  {g.mode === "target" && " · target " + fmt(g.target!)}
                  {g.limit !== undefined && " · limit " + fmt(g.limit)}
                </small>
              </div>
            );
          })}
          <h3>Inputs</h3>
          {Object.keys(point.inputs).map((id) => {
            const axis = inputs.find((a) => a.id === id)!;
            return (
              <div className="dw-row" key={id}>
                <span>
                  {axis.name}
                  {!problem.space.variables.some((v) => v.id === id) && (
                    <small>System variable</small>
                  )}
                </span>
                <b>{display(point.inputs[id], axis)}</b>
              </div>
            );
          })}
          <h3>Case margins</h3>
          {point.cases.map((c, i) => (
            <details key={i}>
              <summary>{c.name} · Pass</summary>
              {c.checks.map((check) => (
                <div key={check.id} className="dw-row">
                  <span>
                    {projection.texts[check.id]}
                    {check.variation && check.variation.kind !== "baseline" && (
                      <small>
                        {check.variation.kind} {check.variation.index}
                      </small>
                    )}
                  </span>
                  <b>
                    {fmt(check.margin)} {check.unit}
                  </b>
                </div>
              ))}
              {result.goals.map((g, j) => (
                <div className="dw-row" key={g.id}>
                  <span>
                    {g.name} {g.unit}
                  </span>
                  <b>{fmt(c.values[j])}</b>
                </div>
              ))}
            </details>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                save({
                  problem: problem.id,
                  name: name.trim(),
                  routes: run.routes,
                  inputs: point.inputs,
                  ...(search.stress ? { stress: true } : {}),
                });
              } catch (e) {
                report((e as Error).message);
              }
            }}
          >
            <label>
              Scenario name
              <input
                maxLength={80}
                placeholder="Name this design"
                required
                value={name}
                onChange={(e) => {
                  rename(e.target.value);
                  report("");
                }}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button className="ds-primary" disabled={!name.trim()}>
              Save and activate
            </button>
          </form>
        </>
      )}
    </aside>
  );
}

function Coverage({ run }: { run: ArchitectureRun }) {
  return run.error ? (
    <small className="ax-warning">Rejected · {run.error}</small>
  ) : (
    <small>
      {run.passed} / {run.evaluated} pass
      {run.replayed > 0 && " · " + run.replayed + " paired checks"}
      {run.eligible !== run.passed && " · " + run.eligible + " eligible"} ·{" "}
      {run.localCount} on local frontier
      {run.unresolved > 0 && " · " + run.unresolved + " unresolved"}
    </small>
  );
}

export function ArchitectureFrontier(props: Props) {
  const { result, search, edit } = props;
  const { frontier, runs } = result;
  const [current, pick] = useState<Entry>(
    frontier[0] ?? { run: 0, point: runs[0].best },
  );
  const index = frontier.findIndex(
    (e) => e.run === current.run && e.point.index === current.point?.index,
  );
  return (
    <>
      <div className="dw-row ax-summary">
        <div>
          <strong>
            {frontier.length} designs on the combined Pareto frontier
          </strong>
          <small>
            {runs.length} architectures attempted ·{" "}
            {runs.reduce((n, r) => n + r.evaluated, 0)} evaluations including
            paired checks · all cases{search.stress ? " with deviations" : ""}{" "}
            and saved limits
          </small>
        </div>
        <button onClick={edit}>
          <SlidersHorizontal size={15} />
          Edit search
        </button>
      </div>
      <div className="ax-results">
        <div className="ax-stage">
          {result.truncated && (
            <p className="ax-warning">
              More combinations remain. Increase architecture attempts to
              explore further.
            </p>
          )}
          <Chart
            systemNumbers={props.systemNumbers}
            result={result}
            current={current}
            pick={pick}
            index={index}
          />
          <h3>
            Architectures <small>Combined frontier</small>
          </h3>
          {runs.map((run, i) => (
            <button
              className="ax-run"
              key={i}
              aria-pressed={current.run === i}
              onClick={() => pick({ run: i, point: run.best })}
            >
              <i style={{ background: color(i) }} />
              <span>
                {runLabel(i, props.systemNumbers)} · {run.name}
                <Coverage run={run} />
              </span>
              <b>{run.frontierCount}</b>
            </button>
          ))}
          <small>
            Paired checks replay promising inputs across systems with matching
            variables. Counts describe the evaluated designs only.
          </small>
        </div>
        <Inspector
          {...props}
          current={current}
          index={index}
          key={current.run + "-" + current.point?.index}
        />
      </div>
    </>
  );
}
