import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  GitCompareArrows,
  Plus,
  X,
} from "lucide-react";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import {
  architectureOptions,
  compareArchitecture,
  compareSavedArchitecture,
  type ArchitectureRoute,
} from "../designArchitecture";
import { project } from "../worksheetProjection";
import { fmt } from "./designFormatting";
import { ArchitectureGrid } from "./ArchitectureGrid";
import "../styles/designArchitecture.css";

type Props = {
  page: Page;
  problem: EngineeringProblem;
  stale: boolean;
  unsaved: boolean;
  close: () => void;
  save: (name: string, routes: ArchitectureRoute[]) => void;
};
type Options = ReturnType<typeof architectureOptions>;
type Comparison = ReturnType<typeof compareArchitecture>;
type Reading = Comparison["summary"]["before"];
const blank = { target: "", source: "" };
const verdict = (pass: boolean | null) =>
  pass === null ? "Unresolved" : pass ? "Pass" : "Fail";

export function RouteEditor({
  ports,
  routes,
  change,
}: {
  ports: Options["ports"];
  routes: ArchitectureRoute[];
  change: (rows: ArchitectureRoute[]) => void;
}) {
  const used = new Set(routes.map((r) => r.target));
  const groups = new Map<string, Options["ports"]>();
  for (const port of ports) {
    const list = groups.get(port.model) ?? [];
    list.push(port);
    groups.set(port.model, list);
  }
  return (
    <>
      {routes.map(({ target, source }, index) => {
        const port = ports.find((p) => p.id === target);
        const replace = (route: ArchitectureRoute) =>
          change(routes.map((r, i) => (i === index ? route : r)));
        return (
          <div key={index} className="da-route">
            <div className="dw-row">
              <label>
                Port {index + 1}
                <select
                  value={target}
                  aria-label={"Target port " + (index + 1)}
                  onChange={(e) =>
                    replace({ target: e.target.value, source: "" })
                  }
                >
                  <option value="">Choose a model port</option>
                  {[...groups].map(([id, items]) => (
                    <optgroup key={id} label={items[0].modelName}>
                      {items.map((p) => (
                        <option
                          key={p.id}
                          value={p.id}
                          disabled={
                            (!p.choices.length || used.has(p.id)) &&
                            target !== p.id
                          }
                        >
                          {p.name} · {p.role} {p.unit}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <button
                aria-label={"Remove route " + (index + 1)}
                onClick={() =>
                  change(
                    routes.length > 1
                      ? routes.filter((_, i) => i !== index)
                      : [blank],
                  )
                }
              >
                <X size={15} />
              </button>
            </div>
            {port && (
              <small>
                {port.modelName} · {port.current}
              </small>
            )}
            <div className="da-source">
              <ArrowDownRight size={17} aria-hidden />
              <label>
                Use value from
                <select
                  aria-label={"Source " + (index + 1)}
                  disabled={!port}
                  value={source}
                  onChange={(e) => replace({ target, source: e.target.value })}
                >
                  <option value="">Choose a compatible source</option>
                  {port?.choices.map((choice) => (
                    <option value={choice.id} key={choice.id}>
                      {choice.name} · {choice.value}
                      {choice.modelName ? " · " + choice.modelName : ""}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        );
      })}
      <button
        disabled={
          used.has("") ||
          !ports.some((port) => port.choices.length && !used.has(port.id))
        }
        onClick={() => change([...routes, blank])}
      >
        <Plus size={14} /> Add route
      </button>
    </>
  );
}

function GridReading({ reading }: { reading: Reading }) {
  const grid = reading.grid;
  if (!grid) return <>Unavailable</>;
  return (
    <>
      <b>
        {grid.passed} / {grid.total}
      </b>
      <span className="da-meter">
        <span style={{ width: (100 * grid.passed) / grid.total + "%" }} />
      </span>
      {!!grid.unresolved && <small>{grid.unresolved} unresolved</small>}
    </>
  );
}

function Score({ reading, index }: { reading: Reading; index: number }) {
  const { scores, worstCases, cases } = reading.baseline;
  const worst = worstCases[index];
  return (
    <>
      {fmt(scores[index])}
      {worst !== null && <small>{cases[worst].name}</small>}
    </>
  );
}

function ComparisonResults({
  comparison,
  page,
  from,
  to,
}: {
  comparison: Comparison;
  page: Page;
  from: string;
  to: string;
}) {
  const { goals, before, after, disconnected, gridIssue, changes } =
    comparison.summary;
  const [index, select] = useState<number>();
  const point = index === undefined ? undefined : comparison.point(index);
  const active = index ?? Math.max(0, changes?.states.search(/[+-]/) ?? 0);
  const p = project(page);
  const readings = [before, after];
  return (
    <div className="da-results">
      {disconnected.length > 0 && (
        <p className="da-warning" role="status">
          No longer driving the study ·{" "}
          {disconnected.map((d) => d.name).join(", ")}
        </p>
      )}
      <table aria-label="Architecture results">
        <thead>
          <tr>
            <th>At worksheet values</th>
            <th>{from}</th>
            <th>{to}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>Cases passing</th>
            {readings.map(({ baseline: b }, i) => (
              <td key={i} data-pass={b.pass === true}>
                <b>
                  {b.cases.filter((c) => c.pass).length} / {b.cases.length}
                </b>
                <small>
                  {verdict(b.pass)}
                  {b.outsideBounds.length > 0 ? " · outside bounds" : ""}
                </small>
              </td>
            ))}
          </tr>
          {goals.map((goal, i) => {
            const a = before.baseline.scores[i],
              b = after.baseline.scores[i];
            const improved =
              a === null || b === null || a === b
                ? undefined
                : goal.mode === "max"
                  ? b > a
                  : b < a;
            return (
              <tr key={goal.id}>
                <th>
                  {goal.name} {goal.unit}
                  <small>
                    {goal.mode === "target"
                      ? "Max. error from " + fmt(goal.target!)
                      : goal.mode === "max"
                        ? "Lowest value · maximize"
                        : "Highest value · minimize"}
                  </small>
                </th>
                <td>
                  <Score reading={before} index={i} />
                </td>
                <td data-pass={improved}>
                  <Score reading={after} index={i} />
                </td>
              </tr>
            );
          })}
        </tbody>
        {before.grid && after.grid && (
          <tbody>
            <tr>
              <th>
                Grid designs passing<small>Across every case</small>
              </th>
              <td>
                <GridReading reading={before} />
              </td>
              <td>
                <GridReading reading={after} />
              </td>
            </tr>
          </tbody>
        )}
      </table>
      {gridIssue && (
        <p className="da-warning">Grid unavailable · {gridIssue}</p>
      )}
      {changes && (
        <ArchitectureGrid changes={changes} index={active} select={select} />
      )}
      <div className="dw-row">
        <h3>
          Operating cases ·{" "}
          {point ? "Grid design " + (point.index + 1) : "Worksheet values"}
        </h3>
        {changes && (
          <button
            type="button"
            onClick={() => select(point ? undefined : active)}
          >
            {point ? "Use worksheet values" : "Inspect grid cases"}
          </button>
        )}
      </div>
      {(point?.before ?? before.baseline).cases.map((c, index) => {
        const cases = [c, (point?.after ?? after.baseline).cases[index]];
        return (
          <details
            key={index}
            className="da-case"
            open={cases.some((result) => !result.pass)}
          >
            <summary>
              {c.name}
              <span>
                <span data-pass={c.pass === true}>{verdict(c.pass)}</span>
                <ArrowRight size={13} aria-hidden />
                <span data-pass={cases[1].pass === true}>
                  {verdict(cases[1].pass)}
                </span>
              </span>
            </summary>
            <table aria-label={c.name + " comparison"}>
              <thead>
                <tr>
                  <th>Value</th>
                  <th>{from}</th>
                  <th>{to}</th>
                </tr>
              </thead>
              <tbody>
                {goals.map((g, i) => (
                  <tr key={g.id}>
                    <th>
                      {g.name} {g.unit}
                    </th>
                    {cases.map((a, k) => (
                      <td key={k}>{fmt(a.values[i])}</td>
                    ))}
                  </tr>
                ))}
                {c.checks.map((check, i) => (
                  <tr key={check.id}>
                    <th>
                      {p.texts[check.id]}
                      <small>Margin {check.unit}</small>
                    </th>
                    {cases.map((a, k) => {
                      const result = a.checks[i];
                      return (
                        <td key={k} data-pass={result.pass === true}>
                          {result.error ?? fmt(result.margin)}
                          <small>{verdict(result.pass)}</small>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {cases.some((a) => a.error) && (
                  <tr>
                    <th>Evaluation</th>
                    {cases.map((a, k) => (
                      <td key={k}>{a.error}</td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </details>
        );
      })}
    </div>
  );
}

function Workspace({ props, options }: { props: Props; options: Options }) {
  const { page, problem, unsaved, save } = props;
  const [scenario, select] = useState("");
  const [routes, set] = useState<ArchitectureRoute[]>([blank]);
  const [name, rename] = useState("");
  const [error, report] = useState("");
  const [result, show] = useState<Comparison>();
  const [swap, pick] = useState("");
  const saved = options.scenarios.find((s) => s.id === scenario);
  const other = options.scenarios.filter((s) => s.id !== options.active);
  const ready = !!saved || routes.every((r) => r.source && r.target);
  const output = useRef<HTMLDivElement>(null);
  const projection = project(page);
  function reset() {
    show(undefined);
    report("");
  }
  const compare = () => {
    try {
      reset();
      show(
        saved
          ? compareSavedArchitecture(page, problem.id, saved.id)
          : compareArchitecture(page, problem.id, routes),
      );
    } catch (e) {
      report((e as Error).message);
    }
  };
  useEffect(() => {
    const pane = output.current;
    if (!pane || (!result && !error)) return;
    pane.scrollTop = 0;
    pane.focus({ preventScroll: true });
    pane.scrollIntoView({ block: "start" });
  }, [result, error]);
  const canEdit = options.ports.some((p) => p.choices.length);
  return (
    <>
      <div className="da-columns">
        <div className="da-compose">
          <h3>{problem.name}</h3>
          <small>Comparing from {options.label}</small>
          {!!other.length && (
            <label>
              Compare with
              <select
                value={scenario}
                onChange={(e) => {
                  reset();
                  select(e.target.value);
                }}
              >
                <option value="">New architecture</option>
                <optgroup label="Saved scenarios">
                  {other.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
          )}
          {saved ? (
            <>
              <h3>Saved routes</h3>
              {!saved.routes.length && <p>No port overrides.</p>}
              {saved.routes.map((r) => (
                <div key={r.target} className="da-route">
                  {projection.statements.get(r.target)?.name ?? r.target} ←{" "}
                  {projection.statements.get(r.source)?.name ?? r.source}
                </div>
              ))}
              <small>Uses this scenario’s saved inputs and connections.</small>
            </>
          ) : canEdit ? (
            <>
              {!!options.swaps.length && (
                <label>
                  Component swap
                  <select
                    value={swap}
                    onChange={(e) => {
                      const value = e.target.value;
                      reset();
                      pick(value);
                      set(
                        value ? options.swaps[Number(value)].routes : [blank],
                      );
                    }}
                  >
                    <option value="">Custom routes</option>
                    {options.swaps.map((s, i) => (
                      <option key={i} value={i}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <small>
                Matching checks units. Verify the physical meaning of each
                connection, especially for unitless values.
              </small>
              <RouteEditor
                ports={options.ports}
                routes={routes}
                change={(next) => {
                  pick("");
                  set(next);
                  reset();
                }}
              />
            </>
          ) : (
            <p>
              Place another model or add a compatible worksheet quantity to
              connect to an exposed port.
            </p>
          )}
          <button className="ds-primary" disabled={!ready} onClick={compare}>
            Compare designs <ArrowRight size={15} />
          </button>
        </div>
        <div
          className="da-readout"
          ref={output}
          tabIndex={-1}
          role="region"
          aria-label="Architecture comparison"
        >
          <h3>System performance</h3>
          <small>
            Saved requirements and all cases · Excludes goal filters and
            uncertainty sampling.
          </small>
          {unsaved && (
            <p className="da-warning">
              Uses the saved study. Saving an architecture closes your unsaved
              preview.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {result ? (
            <ComparisonResults
              comparison={result}
              page={page}
              from={options.label}
              to={saved?.name ?? "Proposed"}
            />
          ) : (
            <div className="da-scope">
              <h3>Objectives</h3>
              {[
                problem.space.objective,
                ...(problem.space.objectives ?? []),
              ].map((g) => (
                <div className="dw-row" key={g.id}>
                  <span>{projection.statements.get(g.id)?.name}</span>
                  <b>
                    {g.mode === "target"
                      ? "Match " + fmt(g.target!)
                      : g.mode === "max"
                        ? "Maximize"
                        : "Minimize"}
                  </b>
                </div>
              ))}
              <h3>Cases</h3>
              <div>
                {["Nominal", ...problem.space.cases.map((c) => c.name)].join(
                  " · ",
                )}
              </div>
              {!!problem.space.requirements.length && (
                <>
                  <h3>Requirements</h3>
                  {problem.space.requirements.map((id) => (
                    <div key={id}>{projection.texts[id]}</div>
                  ))}
                </>
              )}
              <p>
                Compare to see limiting cases and the number of passing grid
                designs. The worksheet stays unchanged until you save.
              </p>
            </div>
          )}
        </div>
      </div>
      {result && !saved && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            try {
              save(name.trim(), routes);
            } catch (e) {
              report((e as Error).message);
            }
          }}
        >
          <label>
            Scenario name
            <input
              required
              maxLength={80}
              value={name}
              placeholder="Name this architecture"
              onChange={(e) => {
                rename(e.target.value);
                report("");
              }}
            />
          </label>
          <button className="ds-primary" disabled={!name.trim()}>
            Save and activate
          </button>
        </form>
      )}
    </>
  );
}

export function DesignArchitecture(props: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const setup = useMemo(() => {
    try {
      return { options: architectureOptions(props.page, props.problem.id) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [props.page, props.problem.id]);
  return (
    <dialog
      ref={ref}
      className="iv-dialog ds da"
      aria-label="Compare architectures"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.close();
      }}
    >
      <header className="dw-header">
        <GitCompareArrows size={19} aria-hidden />
        <strong>Compare architectures</strong>
        <button
          onClick={props.close}
          aria-label="Close architecture comparison"
        >
          <X size={16} />
        </button>
      </header>
      {props.stale || !setup.options ? (
        <p className="dw-notice" role="alert">
          {props.stale
            ? "The worksheet changed. Reopen Design Explorer."
            : setup.error}
        </p>
      ) : (
        <Workspace props={props} options={setup.options} />
      )}
    </dialog>
  );
}
