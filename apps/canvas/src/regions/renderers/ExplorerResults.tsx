import { useMemo, useState } from "react";
import { SlidersHorizontal, Save, X } from "lucide-react";
import { type DesignSpace, type DesignSpaceResult } from "../designSpace";
import type { evaluateAdaptiveDesign } from "../adaptiveDesign";
import {
  exploreDesigns,
  type DesignProblem,
  type DesignExploration,
} from "../designExplorer";
import { diagnoseDesign } from "../designDiagnosis";
import { refinement } from "../designRefinement";
import { display, fmt, shown } from "./designFormatting";
import { ExplorerChart } from "./ExplorerChart";
import { ExplorerInspector } from "./ExplorerInspector";

type Sampling = ReturnType<typeof evaluateAdaptiveDesign>["adaptive"];
type Props = {
  problem: DesignProblem;
  result: DesignSpaceResult;
  adaptive?: Sampling;
  canGrid: boolean;
  sample?: (space: DesignSpace) => void;
  robust?: (space: DesignSpace) => void;
  improve?: (space: DesignSpace) => void;
  cancelExtension?: () => void;
  extend: (budget: number) => void;
  asProblem: boolean;
  checkCurrent?: (space: DesignSpace) => void;
  limits: Record<string, number>;
  setLimits: (limits: Record<string, number>) => void;
  saveWithPlot?: (space: DesignSpace) => void;
  stale: boolean;
  edit: (space: DesignSpace) => void;
  change: (space: DesignSpace) => void;
  mark: () => void;
  save: (
    space: DesignSpace,
    name?: string,
    inputs?: Record<string, number>,
  ) => void;
};
type Context = {
  problem: DesignProblem;
  matches: DesignExploration;
  result: DesignSpaceResult;
  adaptive?: Sampling;
};
type Limit = (id: string, value: number | undefined) => void;
type Variable = DesignProblem["variables"][number];
function interval(axis: Variable, lo: number, hi: number) {
  return lo === hi
    ? display(lo, axis)
    : fmt(shown(lo, axis)) + " – " + display(hi, axis);
}
function ProblemPanel({
  problem,
  matches,
  result,
  adaptive,
  pick,
  limits,
  limit,
  reset,
}: Context & {
  pick: (index: number) => void;
  limits: Record<string, number>;
  limit: Limit;
  reset: () => void;
}) {
  const names = new Map(
    [...problem.variables, ...problem.assumptions].map((a) => [a.id, a.name]),
  );
  const drivers = (ids: string[]) =>
    ids.map((id) => names.get(id)).join(", ") || "No editable inputs";
  return (
    <aside className="dw-side" aria-label="Design problem">
      <section>
        <div className="dw-row">
          <h3>Objectives</h3>
          <button disabled={!Object.keys(limits).length} onClick={reset}>
            Reset filters
          </button>
        </div>
        {problem.goals.map((g, i) => {
          const range = matches.goals[i];
          const value = limits[g.id];
          const best = range.bestMatch;
          const target = g.mode === "target";
          const label = target
            ? "Max error"
            : g.mode === "max"
              ? "Minimum"
              : "Maximum";
          return (
            <div key={g.id} className="dw-goal">
              <div className="dw-row">
                <b>
                  {g.name} {g.unit}
                </b>
                <small>
                  {target
                    ? "Target " + fmt(g.target!)
                    : g.mode === "max"
                      ? "Maximize ↑"
                      : "Minimize ↓"}
                </small>
              </div>
              <div className="dw-row dw-filter">
                <label>
                  {label}
                  <input
                    type="number"
                    step="any"
                    placeholder="Any"
                    min={target ? 0 : undefined}
                    aria-label={g.name + " " + label.toLowerCase()}
                    value={value ?? ""}
                    onChange={(e) => {
                      const n = e.currentTarget.valueAsNumber;
                      if (e.currentTarget.value === "") limit(g.id, undefined);
                      else if (Number.isFinite(n) && (!target || n >= 0))
                        limit(g.id, n);
                    }}
                  />
                </label>
                <button
                  aria-label={"Clear " + g.name + " filter"}
                  disabled={value === undefined}
                  onClick={() => limit(g.id, undefined)}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="dw-row dw-best">
                <details>
                  <summary>
                    {range.low === null
                      ? "No passes"
                      : value !== undefined
                        ? range.excluded + " excluded"
                        : fmt(range.low) + " – " + fmt(range.high)}{" "}
                    · {g.inputs.length} drivers
                  </summary>
                  {drivers(g.inputs)}
                </details>
                {best && (
                  <button
                    aria-label={"Inspect best " + g.name + " match"}
                    title={
                      "Best matching " +
                      (target ? "absolute error for " : "") +
                      g.name +
                      " · " +
                      fmt(best.score) +
                      " " +
                      g.unit
                    }
                    onClick={() => pick(best.index)}
                  >
                    Best #{best.index}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </section>
      <section>
        <h3>Variables</h3>
        {problem.variables.map((v, i) => {
          const range = matches.variables[i];
          const effect = result.sensitivity[i];
          const coverage = adaptive?.coverage[i];
          return (
            <details key={v.id}>
              <summary>
                <b>{v.name}</b> · {interval(v, v.low, v.high)}
                {range.low !== null && range.high !== null && (
                  <small className="dw-good">
                    Matches · {interval(v, range.low, range.high)}
                  </small>
                )}
              </summary>
              Baseline {display(v.value, v)}.{" "}
              {coverage ? (
                <>
                  {coverage.distinct} distinct values sampled across the
                  continuous range.
                  {coverage.gap && (
                    <div>
                      Widest unsampled interval ·{" "}
                      {interval(v, coverage.gap.low, coverage.gap.high)}
                    </div>
                  )}
                  <div>
                    Coverage is for this input alone. Combinations with other
                    inputs can still be unexplored.
                  </div>
                </>
              ) : (
                <>
                  {v.steps} samples. Largest {problem.goals[0].name} span with
                  other inputs fixed: {fmt(effect.span)} {problem.goals[0].unit}
                  . All-case feasibility changes across {effect.switches} of{" "}
                  {effect.pairs} adjacent pairs.
                </>
              )}
            </details>
          );
        })}
      </section>
      <section>
        <h3>
          Requirements <small>{problem.requirements.length}</small>
        </h3>
        {problem.requirements.map((r, i) => (
          <details key={r.id}>
            <summary>{r.text}</summary>
            {result.failures[i].failed} designs fail in at least one case ·{" "}
            {result.failures[i].unresolved} with missing checks. Inputs:{" "}
            {drivers(r.inputs)}.
          </details>
        ))}
      </section>
      <section>
        <h3>
          Assumptions <small>{problem.assumptions.length}</small>
        </h3>
        {problem.assumptions.map((a) => (
          <details key={a.id}>
            <summary>
              {a.name} · {display(a.value, a)}{" "}
              {a.constant
                ? "· constant"
                : a.cases.length
                  ? "· varies by case"
                  : ""}
            </summary>
            {a.cases.map((i) => (
              <div key={i}>
                {problem.cases[i].name} ·{" "}
                {display(problem.cases[i].inputs[a.id], a)}
              </div>
            ))}
            {a.uncertainty && !adaptive?.stress && (
              <div>
                Uncertainty · {display(a.uncertainty.low, a)} –{" "}
                {display(a.uncertainty.high, a)}
              </div>
            )}
            Affects{" "}
            {[
              ...problem.goals
                .filter((g) => g.inputs.includes(a.id))
                .map((g) => g.name),
              ...problem.requirements
                .filter((r) => r.inputs.includes(a.id))
                .map((r) => r.text),
            ].join(", ") || "no selected outputs"}
            .
          </details>
        ))}
        {problem.uncertainty && !adaptive?.stress && (
          <small>
            Uncertainty configured for {problem.uncertainty.samples} trials.
            Only named cases and nominal values are evaluated here.
          </small>
        )}
      </section>
    </aside>
  );
}

function Guidance({
  problem,
  matches,
  result,
  limit,
  reset,
  changeCase,
  improve,
}: Context & {
  improve?: () => void;
  limit: Limit;
  reset: () => void;
  changeCase: (i: number) => void;
}) {
  const { caseIndex, passed, ranked } = matches;
  const conflict = useMemo(
    () =>
      result.ranked.length
        ? null
        : diagnoseDesign(problem.space, result, 0).conflict,
    [result, problem],
  );
  const split = conflict?.separation;
  const axis = problem.variables.find((v) => v.id === split?.id);
  const alternative = result.cases.findIndex(
    (c, i) => i !== caseIndex && c.passed > 0,
  );
  const find = improve && (
    <button className="dw-primary" onClick={improve}>
      Find improvements
    </button>
  );
  if (passed && !ranked.length)
    return (
      <div className="dw-hint" role="status">
        <b>No designs meet these filters.</b> {passed} pass the checks before
        filtering.
        <div className="dw-actions">
          {find}
          {matches.goals.map(
            ({ id, relief }, i) =>
              relief !== null && (
                <button key={id} onClick={() => limit(id, relief)}>
                  Set {problem.goals[i].name}{" "}
                  {problem.goals[i].mode === "target" ? "error " : ""}
                  {problem.goals[i].mode === "max" ? "≥" : "≤"} {fmt(relief)}{" "}
                  {problem.goals[i].unit}
                </button>
              ),
          )}
          <button onClick={reset}>Clear all filters</button>
        </div>
      </div>
    );
  if (ranked.length)
    return find ? (
      <div className="dw-hint">
        <b>No sampled design meets the checks and filters across all cases.</b>
        <div className="dw-actions">
          {find}
          <button onClick={() => changeCase(-1)}>View all cases</button>
        </div>
      </div>
    ) : null;
  return (
    <div className="dw-hint">
      <b>
        No samples pass{" "}
        {caseIndex === -1 ? "all cases" : result.cases[caseIndex].name}.
      </b>{" "}
      {conflict && caseIndex === -1 ? (
        <>
          {split && axis
            ? "The passing ranges for " +
              axis.name +
              " do not overlap among the samples."
            : "Together these checks exclude every sample."}
          {conflict.rows.map((r, i) => (
            <div className="dw-row" key={i}>
              <span>
                {result.cases[r.caseIndex].name} ·{" "}
                {problem.requirements.find((c) => c.id === r.id)?.text}
              </span>
              <b>
                {split && axis
                  ? interval(axis, split.ranges[i].low, split.ranges[i].high)
                  : r.failed + " fail"}
              </b>
            </div>
          ))}
        </>
      ) : matches.unresolved ? (
        "Resolve missing values before drawing conclusions."
      ) : (
        "Inspect the margins or edit the search ranges."
      )}
      <div className="dw-actions">
        {find}
        {alternative >= 0 && (
          <button onClick={() => changeCase(alternative)}>
            Explore {result.cases[alternative].name} ·{" "}
            {result.cases[alternative].passed} pass
          </button>
        )}
      </div>
    </div>
  );
}

function Samples({
  problem,
  matches,
  result,
  adaptive,
  pick,
  selected,
  selection,
  group,
}: Context & {
  pick: (index: number) => void;
  selected: number;
  selection?: number[];
  group: (indices: number[]) => void;
}) {
  const [view, setView] = useState("frontier");
  const [offset, move] = useState(0);
  const boundary = useMemo(
    () =>
      adaptive?.origins.flatMap((origin, i) =>
        origin === "boundary" ? [i] : [],
      ) ?? [],
    [adaptive],
  );
  const near = matches.nearMisses.length > 0;
  const tab =
    view === "group" && selection?.length
      ? "group"
      : view === "boundary" && boundary.length
        ? "boundary"
        : near
          ? "near"
          : view === "all"
            ? "all"
            : "frontier";
  const rows =
    tab === "group"
      ? selection!
      : tab === "boundary"
        ? boundary
        : tab === "near"
          ? matches.nearMisses
          : tab === "all"
            ? matches.ranked
            : matches.frontier;
  const pageSize = 12;
  const start = offset >= rows.length ? 0 : offset;
  const choose = (v: string) => {
    setView(v);
    move(0);
  };
  if (!rows.length && !selection?.length && !boundary.length) return null;
  return (
    <section className="dw-samples" aria-label="Sample list">
      <div className="dw-row">
        <div className="dw-actions">
          {near ? (
            <button
              aria-pressed={tab === "near"}
              onClick={() => choose("near")}
            >
              Near misses
            </button>
          ) : (
            <>
              <button
                aria-pressed={tab === "frontier"}
                onClick={() => choose("frontier")}
              >
                Pareto · {matches.frontier.length}
              </button>
              <button
                aria-pressed={tab === "all"}
                onClick={() => choose("all")}
              >
                Matches · {matches.ranked.length}
              </button>
            </>
          )}
          {!!boundary.length && (
            <button
              aria-pressed={tab === "boundary"}
              onClick={() => choose("boundary")}
            >
              Boundary · {boundary.length}
            </button>
          )}
          {!!selection?.length && (
            <button
              aria-pressed={tab === "group"}
              onClick={() => choose("group")}
            >
              Group · {selection.length}
            </button>
          )}
        </div>
        {tab === "group" ? (
          <button
            onClick={() => {
              group([]);
              choose("frontier");
            }}
          >
            Clear group
          </button>
        ) : (
          !near &&
          tab !== "boundary" &&
          !!rows.length && (
            <button
              onClick={() => {
                group(rows);
                choose("group");
              }}
            >
              {selection?.length
                ? "Replace group"
                : "Group " + (tab === "all" ? "matches" : "frontier")}
            </button>
          )
        )}
      </div>
      <small>
        {tab === "group"
          ? adaptive
            ? "This group stays fixed as you add samples. It lasts only for this preview."
            : "Fixed selection, independent of filters. Save the study to retain it."
          : tab === "boundary"
            ? "Samples between passing and failing designs across all cases, including points outside your filters."
            : near
              ? "Ordered by normalized shortfalls. These designs fail the checks."
              : tab === "frontier"
                ? "No other match improves a goal without giving up another."
                : "Sorted by objectives in priority order."}
      </small>
      {!!rows.length && (
        <div className="dw-table">
          <table>
            <thead>
              <tr>
                <th>Design</th>
                {problem.goals.map((g) => (
                  <th key={g.id}>
                    {g.name}
                    {g.mode === "target" ? " error" : ""} {g.unit}
                  </th>
                ))}
                <th>All cases</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(start, start + pageSize).map((i) => (
                <tr key={i} data-held={i === selected} onClick={() => pick(i)}>
                  <td>
                    <button aria-pressed={i === selected}>#{i}</button>
                  </td>
                  {matches.points[i].scores.map((s, j) => (
                    <td key={j}>{fmt(s)}</td>
                  ))}
                  <td>
                    {result.points[i].pass === null
                      ? "Unknown"
                      : result.points[i].pass
                        ? "Pass"
                        : "Fail"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > pageSize && (
        <div className="dw-actions">
          <button disabled={!start} onClick={() => move(start - pageSize)}>
            Previous
          </button>
          {start + 1}–{Math.min(rows.length, start + pageSize)} of {rows.length}
          <button
            disabled={start + pageSize >= rows.length}
            onClick={() => move(start + pageSize)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}

function AdaptiveProgress({
  stats,
  extend,
  cancelExtension,
  grid,
}: {
  stats: Sampling;
  cancelExtension?: () => void;
  extend: (budget: number) => void;
  grid?: () => void;
}) {
  const next = Math.min(stats.maximum, stats.budget * 2);
  const count = stats.origins.length;
  return (
    <section className="dw-row dw-adaptive" aria-label="Adaptive sampling">
      <details>
        <summary>
          <b>{stats.stress ? "Robust" : "Adaptive"}</b>{" "}
          <span aria-live="polite">
            · {count.toLocaleString()} designs ·{" "}
            {stats.evaluations.toLocaleString()} evaluations
            {stats.stress && (
              <>
                {" "}
                · Worst of baseline, {stats.stress.samples} draws
                {stats.stress.corners
                  ? " and " + 2 ** stats.stress.ranges.length + " corners"
                  : ""}{" "}
                per case
              </>
            )}
          </span>
        </summary>
        <div>
          {stats.global} across the bounds · {stats.refined} near promising
          designs · {stats.boundary} near pass/fail boundaries.
        </div>
        <div>
          Sampling follows all cases and objectives. Filters change which
          samples you see. Untested regions may contain better designs.
        </div>
        <div>
          Up to {stats.maximum.toLocaleString()} designs fit this preview.
          Samples and references stay here until you leave adaptive search.
        </div>
      </details>
      <div className="dw-actions">
        {grid && <button onClick={grid}>Grid search</button>}
        {cancelExtension ? (
          <>
            <span role="status">Testing more designs…</span>
            <button onClick={cancelExtension}>Cancel search</button>
          </>
        ) : stats.exhausted || next <= stats.budget ? (
          <span>
            {stats.exhausted
              ? "No more distinct samples found"
              : "Preview budget reached"}
          </span>
        ) : (
          <button aria-label="More samples" onClick={() => extend(next)}>
            More samples <b>+{(next - stats.budget).toLocaleString()}</b>
          </button>
        )}
      </div>
    </section>
  );
}

export function ExplorerResults({
  problem,
  result,
  adaptive,
  canGrid,
  sample,
  robust,
  improve,
  cancelExtension,
  extend,
  asProblem,
  checkCurrent,
  limits,
  setLimits,
  saveWithPlot,
  stale,
  edit,
  change,
  mark,
  save,
}: Props) {
  const { space } = problem;
  const [panel, show] = useState("chart");
  const [caseIndex, changeCase] = useState(space.focus?.caseIndex ?? -1);

  const filters = useMemo(() => ({ limits, caseIndex }), [limits, caseIndex]);
  const matches = useMemo(
    () => exploreDesigns(problem, result, filters),
    [problem, result, filters],
  );
  // A case lens can match the filters even when the same designs miss
  // them in another case. Improvement tests always cover every case.
  const needsImprovement = useMemo(
    () =>
      improve &&
      !stale &&
      !(
        caseIndex === -1 ? matches : exploreDesigns(problem, result, { limits })
      ).ranked.length,
    [improve, stale, caseIndex, matches, problem, result, limits],
  );
  const [selected, pick] = useState(
    (adaptive ? matches.ranked[0] : space.selected) ??
      result.ranked[0] ??
      matches.nearMisses[0] ??
      0,
  );
  const [reference, compare] = useState(adaptive ? undefined : space.reference);
  const [selection, group] = useState(adaptive ? undefined : space.selection);
  const context = { problem, matches, result, adaptive };
  const reset = () => setLimits({});
  const limit: Limit = (id, value) => {
    const next = { ...limits };
    if (value === undefined) delete next[id];
    else next[id] = value;
    setLimits(next);
  };
  const current: DesignSpace = {
    ...space,
    focus: {
      view: space.focus?.view ?? (problem.goals.length > 1 ? "linked" : "map"),
      ...(space.focus?.check ? { check: space.focus.check } : {}),
      ...(caseIndex >= 0 ? { caseIndex } : {}),
    },
  };
  // Only grid indices belong to the saved study. More adaptive samples append
  // to the same sequence and keep their own transient selection and group.
  if (!adaptive) {
    current.selected = selected;
    if (reference === undefined) delete current.reference;
    else current.reference = reference;
    if (!selection?.length) delete current.selection;
    else current.selection = selection;
  }
  const proposal = adaptive ? undefined : refinement(current, result, true);
  const refine = () => {
    if (!proposal) return;
    const { total, ...patch } = proposal;
    const next = { ...current, ...patch };
    pick(next.selected);
    compare(next.reference);
    group(next.selection);
    change(next);
  };
  const select = (i: number) => {
    mark();
    pick(i);
  };
  const focus = (i: number) => {
    mark();
    changeCase(i);
  };
  return (
    <div className="dw-body" data-panel={panel}>
      <div className="dw-nav" role="group" aria-label="Explorer panels">
        <button aria-pressed={panel === "chart"} onClick={() => show("chart")}>
          Chart · {matches.ranked.length}
        </button>
        <button
          aria-pressed={panel === "filters"}
          onClick={() => show("filters")}
        >
          Problem
        </button>
        <button
          aria-pressed={panel === "details"}
          onClick={() => show("details")}
        >
          Design #{selected}
        </button>
      </div>
      <ProblemPanel
        {...context}
        limits={limits}
        limit={limit}
        reset={reset}
        pick={(i) => {
          select(i);
          show("details");
        }}
      />
      <main className="dw-stage">
        <div className="dw-row dw-controls">
          <select
            aria-label="Explore case"
            value={caseIndex}
            onChange={(e) => focus(Number(e.target.value))}
          >
            <option value={-1}>All cases · {result.cases.length}</option>
            {result.cases.map((c, i) => (
              <option key={i} value={i}>
                {c.name} · {c.passed} pass
              </option>
            ))}
          </select>
          <div className="dw-actions">
            {sample && (!adaptive || adaptive.stress) && (
              <button onClick={() => sample(current)}>Adaptive search</button>
            )}
            {robust && (
              <button onClick={() => robust(current)}>
                {adaptive?.stress ? "Edit deviations" : "Robust search"}
              </button>
            )}
            <button onClick={() => edit(current)}>
              <SlidersHorizontal size={14} /> Edit problem
            </button>
            {saveWithPlot && (
              <button
                disabled={stale}
                title="Create a response plot instead of a named problem. Filters are temporary on plots."
                onClick={() => saveWithPlot(current)}
              >
                Save with plot
              </button>
            )}
            <button
              className="dw-primary"
              disabled={stale}
              onClick={() => save(current)}
            >
              <Save size={14} /> {asProblem ? "Save problem" : "Save study"}
            </button>
          </div>
        </div>
        {adaptive && (
          <AdaptiveProgress
            stats={adaptive}
            cancelExtension={cancelExtension}
            extend={extend}
            grid={canGrid ? () => change(current) : undefined}
          />
        )}
        <div className="dw-counts" aria-live="polite">
          <span>
            <b>{matches.total.toLocaleString()}</b>Samples
          </span>
          <span>
            <b>{matches.passed.toLocaleString()}</b>Passed
          </span>
          <span>
            <b className={matches.ranked.length ? "dw-good" : undefined}>
              {matches.ranked.length.toLocaleString()}
            </b>
            Matches
          </span>
          <span>
            <b>{matches.frontier.length.toLocaleString()}</b>Pareto
          </span>
          <span>
            <b className={matches.matchesAll ? "dw-good" : "dw-warn"}>
              {matches.matchesAll.toLocaleString()}
            </b>
            Pass all & match
          </span>
        </div>
        <div className="dw-meter" aria-hidden="true">
          <div
            style={{ width: (matches.passed / matches.total) * 100 + "%" }}
          />
          <div
            style={{
              width: (matches.ranked.length / matches.total) * 100 + "%",
            }}
          />
        </div>
        <ExplorerChart
          {...context}
          filters={filters}
          selected={selected}
          reference={reference}
          onSelect={select}
          onLimit={limit}
        />
        <Guidance
          {...context}
          limit={limit}
          reset={reset}
          changeCase={focus}
          improve={
            needsImprovement && improve ? () => improve(current) : undefined
          }
        />
        <div className="dw-caption">
          <span>
            {matches.failed.toLocaleString()} failed · {matches.unresolved}{" "}
            unresolved · {matches.excluded} filtered out.
          </span>
          {improve &&
            !needsImprovement &&
            !stale &&
            Object.keys(limits).length > 0 && (
              <button onClick={() => improve(current)}>
                Find improvements
              </button>
            )}
          {checkCurrent && (
            <button onClick={() => checkCurrent(current)}>
              Check current design
            </button>
          )}
          {caseIndex >= 0 && result.cases.length > 1 && (
            <button onClick={() => focus(-1)}>
              {matches.passesAll
                ? "Check all cases"
                : "Why none pass all cases"}
            </button>
          )}
        </div>
        <Samples
          {...context}
          pick={select}
          selected={selected}
          selection={selection}
          group={(indices) => {
            mark();
            group(indices);
          }}
        />
      </main>
      <ExplorerInspector
        {...context}
        selected={selected}
        reference={reference}
        pick={select}
        compare={(index) => {
          mark();
          compare(index);
        }}
        stale={stale}
        refine={proposal ? refine : undefined}
        asProblem={asProblem}
        origin={adaptive?.origins[selected]}
        plan={adaptive?.stress}
        keep={(name) =>
          save(
            current,
            name,
            adaptive ? result.points[selected].inputs : undefined,
          )
        }
      />
    </div>
  );
}
