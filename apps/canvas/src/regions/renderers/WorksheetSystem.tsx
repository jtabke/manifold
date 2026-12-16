import { useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  CornerDownRight,
} from "lucide-react";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import {
  understandSystem,
  type SystemUnderstanding as System,
  type SystemNode as Row,
} from "../systemUnderstanding";
import { fmt } from "./designFormatting";
import "../styles/worksheetSystem.css";

type Props = { page: Page; problem: EngineeringProblem; unsaved: boolean };
type Lookup = (id: string) => Row;

function reading(row: Row) {
  return row.preview === undefined ? (
    row.reading
  ) : (
    <>
      {row.reading} <span className="ws-changed">→ {row.preview}</span>
    </>
  );
}

function Change({
  before,
  after,
  unit,
}: {
  before: number | null;
  after?: number | null;
  unit: string;
}) {
  return (
    <span className="ws-reading">
      {fmt(before)}
      {after !== undefined && (
        <>
          {" "}
          <ArrowRight size={12} /> <b>{fmt(after)}</b>
        </>
      )}{" "}
      {unit}
    </span>
  );
}
const status = (value: boolean | null) =>
  value === null ? "Unresolved" : value ? "Pass" : "Fail";

function Consequences({
  problem,
  system,
  node,
  driver,
  page,
  preview,
}: Props & {
  system: System;
  node: Lookup;
  driver?: Row;
  preview: (result?: System) => void;
}) {
  const { probe } = system;
  const [error, report] = useState("");
  const { baseline, goals } = system;
  const modes = [problem.space.objective, ...(problem.space.objectives ?? [])];
  const axis = driver?.axis;
  const after = probe?.after;
  const names = (ids: string[]) =>
    ids.map((id) => node(id).name).join(" + ") || "Unresolved";
  return (
    <>
      {driver && axis && (
        <form
          className="ws-form"
          onReset={() => {
            preview(undefined);
            report("");
          }}
          onSubmit={(e) => {
            e.preventDefault();
            const value = (
              e.currentTarget.elements.namedItem("amount") as HTMLInputElement
            ).valueAsNumber;
            try {
              const result = understandSystem(page, problem.id, {
                input: driver.id,
                value: value * axis.scale + axis.offset,
              });
              preview(result);
            } catch (e) {
              report((e as Error).message);
            }
          }}
        >
          <label>
            What if · {driver.name}
            {axis.unit && " (" + axis.unit + ")"}
            <input
              type="number"
              step="any"
              name="amount"
              required
              defaultValue={(axis.value - axis.offset) / axis.scale}
              onChange={() => {
                preview(undefined);
                report("");
              }}
            />
          </label>
          <button type="submit" className="ds-primary">
            Preview
          </button>
          {axis.range && (
            <small>
              Study range · {fmt((axis.range.low - axis.offset) / axis.scale)}{" "}
              to {fmt((axis.range.high - axis.offset) / axis.scale)} {axis.unit}
            </small>
          )}
          {probe && (
            <button type="reset" style={{ gridColumn: 2 }}>
              Reset preview
            </button>
          )}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <h3>
        {probe ? "Current → Preview" : "Current worksheet"}{" "}
        <small>Worst across cases</small>
      </h3>
      {goals.map((id, i) => (
        <div key={id} className="ds-row">
          <span>
            {node(id).name}{" "}
            {modes[i].mode === "target"
              ? "error"
              : modes[i].mode === "max"
                ? "↑"
                : "↓"}
          </span>
          <Change
            before={baseline.scores[i]}
            after={after?.scores[i]}
            unit={node(id).unit}
          />
        </div>
      ))}
      {!!(after ?? baseline).outsideBounds.length && (
        <small className="sg-warning">
          Outside study bounds ·{" "}
          {(after ?? baseline).outsideBounds
            .map((id) => node(id)?.name ?? id)
            .join(", ")}
        </small>
      )}
      <h3>Operating cases</h3>
      <small>
        Worksheet checks only. Excludes stress sampling and score filters.
      </small>
      {baseline.cases.map((c, i) => {
        const trial = after?.cases[i];
        return (
          <details key={i} className="ws-case">
            <summary>
              {c.name}
              {probe?.overriddenCases.includes(c.name) &&
                " · Case overrides input"}
              <span data-result={status((trial ?? c).pass)}>
                {status(c.pass)}
                {trial && " → " + status(trial.pass)}
              </span>
              {system.selectors.map(({ id, kind, cases }) => {
                const next = probe?.selectors.find((s) => s.id === id);
                const before = names(cases[i]),
                  current = next && names(next.cases[i]);
                return (
                  <small key={id}>
                    {node(id).name} ·{" "}
                    {kind === "min" ? "Limited by" : "Maximum from"}{" "}
                    <b>{before}</b>
                    {current && current !== before && (
                      <>
                        {" "}
                        → <b>{current}</b>
                      </>
                    )}
                  </small>
                );
              })}
            </summary>
            {goals.map((id, j) => (
              <div className="ds-row" key={id}>
                {node(id).name}
                <Change
                  before={c.values[j]}
                  after={trial?.values[j]}
                  unit={node(id).unit}
                />
              </div>
            ))}
            {c.checks.map((check, j) => {
              const next = trial?.checks[j];
              return (
                <div className="ds-row" key={check.id}>
                  <span>
                    {node(check.id).text}
                    <small>
                      Margin · {status(check.pass)}
                      {next && " → " + status(next.pass)}
                    </small>
                  </span>
                  <Change
                    before={check.margin}
                    after={next?.margin}
                    unit={check.unit}
                  />
                  {(next?.error || check.error) && (
                    <small className="sg-warning">
                      {next?.error || check.error}
                    </small>
                  )}
                </div>
              );
            })}
            {(trial?.error || c.error) && (
              <small className="sg-warning">{trial?.error || c.error}</small>
            )}
          </details>
        );
      })}
    </>
  );
}

function Explore(props: Props & { system: System }) {
  const { page, problem, unsaved } = props;
  const [trial, preview] = useState<System>();
  const system = trial ?? props.system;
  const { nodes, goals, requirements, groups } = system;
  const drivers = nodes
    .filter((n) => !n.inputs.length && !n.roles.includes("requirement"))
    .sort((a, b) => b.impact.length - a.impact.length);
  const axes = drivers.filter((n) => n.axis);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const node: Lookup = (id) => byId.get(id)!;
  const [history, push] = useState([goals[0]]);
  const [input, setInput] = useState(
    (
      axes.find((n) => n.id === goals[0]) ??
      axes.find((n) => n.roles.includes("variable")) ??
      axes[0]
    )?.id,
  );
  const [tab, switchTab] = useState(groups.length ? "Branches" : "Drivers");
  const focus = node(history.at(-1)!);
  const downstream = focus.impact.filter((id) => id !== focus.id);
  const group = groups.find((g) => g.id === focus.group);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLElement>(null);
  function visit(id: string, back = false, fromPanel = false) {
    const item = node(id);
    if (back) push(history.slice(0, -1));
    else if (id !== focus.id) push([...history, id]);
    if (!fromPanel) left.current?.scrollIntoView({ block: "nearest" });
    if (left.current) left.current.scrollTop = 0;
    if (item.axis) {
      if (id !== input) preview(undefined);
      setInput(id);
      if (right.current) right.current.scrollTop = 0;
    }
  }
  function neighbors(name: string, ids: string[]) {
    if (!ids.length) return null;
    return (
      <div className="ws-side">
        <small>
          {name} · {ids.length}
        </small>
        <div key={focus.id}>
          {ids.map((id) => (
            <button key={id} onClick={() => visit(id)}>
              <strong>{node(id).name}</strong>
              <small>{reading(node(id))}</small>
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="sg-work ws">
        <div className="sg-view" ref={left}>
          <div className="dw-row">
            <div>
              <h3>{problem.name}</h3>
              <small>
                {page.contexts.find((c) => c.id === page.active)?.label} ·{" "}
                {nodes.length} worksheet rows
                {trial && (
                  <span className="ws-changed"> · Nominal preview</span>
                )}
              </small>
            </div>
            <div className="dw-actions ws-nav">
              <button
                aria-label="Back along path"
                disabled={history.length < 2}
                onClick={() => visit(history.at(-2)!, true)}
              >
                <ArrowLeft size={16} />
              </button>
              <select
                value={focus.id}
                aria-label="Trace worksheet row"
                onChange={(e) => visit(e.currentTarget.value)}
              >
                {(
                  [
                    ["Goals", goals],
                    ["Requirements", requirements],
                    [
                      "Other rows",
                      nodes
                        .map((n) => n.id)
                        .filter(
                          (id) =>
                            !goals.includes(id) && !requirements.includes(id),
                        ),
                    ],
                  ] as const
                ).map(
                  ([label, ids]) =>
                    ids.length > 0 && (
                      <optgroup label={label} key={label}>
                        {ids.map((id) => (
                          <option key={id} value={id}>
                            {node(id).name}
                          </option>
                        ))}
                      </optgroup>
                    ),
                )}
              </select>
            </div>
          </div>
          {unsaved && (
            <small className="sg-warning">
              Showing the saved problem. Unsaved changes are excluded.
            </small>
          )}
          <div
            className="sg-track ws-flow"
            role="group"
            aria-label="Direct worksheet connections"
          >
            {neighbors("Inputs", focus.inputs)}
            {!!focus.inputs.length && <ArrowRight size={17} />}
            <div className="ws-focus">
              <small>
                {[focus.model?.name, ...focus.roles]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <strong>{focus.name}</strong>
              <b>{reading(focus)}</b>
              {focus.name !== focus.text && <code>{focus.text}</code>}
              {focus.axis && (
                <button
                  onClick={() => right.current?.querySelector("input")?.focus()}
                >
                  What if <ChevronRight size={14} />
                </button>
              )}
            </div>
            {!!focus.consumers.length && <ArrowRight size={17} />}
            {neighbors("Used by", focus.consumers)}
          </div>
          {!!downstream.length && (
            <div className="ws-impact">
              <small>Drives</small>
              {downstream.map((id) => (
                <button key={id} onClick={() => visit(id)}>
                  {node(id).name}
                </button>
              ))}
            </div>
          )}
          <div
            className="dw-actions ds-switch"
            role="group"
            aria-label="Explore worksheet"
          >
            <button
              aria-pressed={tab === "Branches"}
              onClick={() => switchTab("Branches")}
            >
              Branches · {groups.length}
            </button>
            <button
              aria-pressed={tab === "Drivers"}
              onClick={() => switchTab("Drivers")}
            >
              Drivers · {drivers.length}
            </button>
          </div>
          {tab === "Branches" ? (
            <>
              <small>
                Inferred from the equations. Expand a branch to trace its inputs
                and calculations.
              </small>
              <div>
                {groups.map((g) => (
                  <details
                    key={g.id}
                    className="ws-branch"
                    data-current={group === g}
                  >
                    <summary>
                      {g.name}
                      <span>{reading(node(g.output))}</span>
                    </summary>
                    {g.inputs.length > 0 && (
                      <div className="ws-impact">
                        <small>Inputs</small>
                        {g.inputs.map((id) => (
                          <button key={id} onClick={() => visit(id)}>
                            {node(id).name}
                          </button>
                        ))}
                      </div>
                    )}
                    {g.members.map((id) => (
                      <button
                        key={id}
                        aria-pressed={id === focus.id}
                        onClick={() => visit(id)}
                      >
                        <CornerDownRight size={14} />
                        {node(id).text}
                        <small>{reading(node(id))}</small>
                      </button>
                    ))}
                  </details>
                ))}
                {!groups.length && (
                  <small>
                    These results come directly from worksheet inputs.
                  </small>
                )}
              </div>
            </>
          ) : (
            <>
              <small>
                Sorted by the number of goals and requirements each input feeds.
                Reach does not measure sensitivity.
              </small>
              <div>
                {drivers.map((d) => (
                  <button
                    className="ws-driver"
                    key={d.id}
                    aria-pressed={d.id === focus.id}
                    onClick={() => visit(d.id)}
                  >
                    <span>
                      {d.name}
                      <small>{d.roles.join(" · ")}</small>
                    </span>
                    <span>{reading(d)}</span>
                    <small>
                      {d.impact.length}{" "}
                      {d.impact.length === 1 ? "result" : "results"}
                    </small>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <aside ref={right}>
          {axes.length > 0 && (
            <select
              aria-label="Preview an input"
              value={input}
              onChange={(e) => visit(e.currentTarget.value, false, true)}
            >
              {axes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} · {n.reading}
                </option>
              ))}
            </select>
          )}
          <Consequences
            {...props}
            system={system}
            preview={preview}
            node={node}
            driver={node(input)}
            key={input}
          />
        </aside>
      </div>
      <footer className="dw-row">
        <small>Read-only · Previews leave the worksheet unchanged.</small>
      </footer>
    </>
  );
}

export function WorksheetSystem(props: Props) {
  const initial = useMemo(() => {
    try {
      return { system: understandSystem(props.page, props.problem.id, true) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [props.page, props.problem]);
  if (!initial.system)
    return (
      <p role="alert" className="dw-notice">
        {initial.error}
      </p>
    );
  return <Explore {...props} system={initial.system} />;
}
