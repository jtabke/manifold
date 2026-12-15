import { useMemo, useState } from "react";
import type { SampleOrigin } from "../adaptiveSampling";
import { designCheckAt, type DesignSpaceResult } from "../designSpace";
import { diagnoseDesign } from "../designDiagnosis";
import type { DesignProblem, DesignExploration } from "../designExplorer";
import { display, fmt } from "./designFormatting";

type Props = {
  problem: DesignProblem;
  result: DesignSpaceResult;
  matches: DesignExploration;
  selected: number;
  reference?: number;
  pick: (index: number) => void;
  compare: (index?: number) => void;
  refine?: () => void;
  origin?: SampleOrigin;
  asProblem: boolean;
  stale: boolean;
  keep: (name: string) => void;
};
const signed = (n: number) => (n > 0 ? "+" : "") + fmt(n);
const status = (pass: boolean | null) =>
  pass === null ? "Unresolved" : pass ? "Pass" : "Fail";

export function ExplorerInspector({
  problem,
  result,
  matches,
  selected,
  reference,
  pick,
  compare,
  refine,
  origin,
  asProblem,
  stale,
  keep,
}: Props) {
  const [name, setName] = useState<string>();
  const diagnosis = useMemo(
    () => diagnoseDesign(problem.space, result, selected),
    [problem, result, selected],
  );
  const point = result.points[selected];
  const sample = matches.points[selected];
  const base = reference === undefined ? undefined : matches.points[reference];
  const next = diagnosis.nearestPassing ?? diagnosis.nearMiss;
  const all = matches.caseIndex === -1;
  const matched = matches.ranked.includes(selected);
  const checks = problem.requirements.map((r) => ({
    r,
    check: designCheckAt(point, -1, r.id)!,
  }));
  return (
    <aside className="dw-side" aria-label="Design details">
      <section>
        <div className="dw-row">
          <h3>Design #{selected}</h3>
          <b className={point.pass ? "dw-good" : "dw-warn"}>
            {point.pass
              ? "Passes all cases"
              : point.pass === null
                ? "Unresolved"
                : "Fails checks"}
          </b>
        </div>
        <small>
          {origin && (
            <>
              {origin === "global"
                ? "Global sample"
                : origin === "refined"
                  ? "Refined sample"
                  : "Boundary sample"}{" "}
              ·{" "}
            </>
          )}
          {all ? "All cases" : sample.cases[0].name} ·{" "}
          {matched
            ? "Matches filters"
            : sample.pass
              ? "Outside filters"
              : status(sample.pass)}
        </small>
        <div className="dw-actions">
          <button
            onClick={() =>
              compare(reference === selected ? undefined : selected)
            }
          >
            {reference === selected ? "Clear reference" : "Set reference"}
          </button>
          {reference !== undefined && reference !== selected && (
            <button onClick={() => pick(reference)}>Go to #{reference}</button>
          )}
        </div>
        {point.pass && (
          <div className="dw-actions">
            {name === undefined ? (
              <button disabled={stale} onClick={() => setName("")}>
                Keep as design
              </button>
            ) : (
              <form
                key={selected}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim()) keep(name.trim());
                }}
              >
                <input
                  aria-label="Design name"
                  placeholder="Design name"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <button disabled={stale || !name.trim()} type="submit">
                  Save {asProblem ? "problem" : "study"} &amp; design #
                  {selected}
                </button>
                <button type="button" onClick={() => setName(undefined)}>
                  Cancel
                </button>
              </form>
            )}
          </div>
        )}
      </section>
      <section>
        <h3>
          {all ? "Worst scores" : "Case scores"}{" "}
          {base && <small>Δ vs #{base.index}</small>}
        </h3>
        {problem.goals.map((g, i) => {
          const v = sample.scores[i],
            before = base?.scores[i];
          const k = sample.worstCases[i];
          return (
            <div className="dw-reading" key={g.id}>
              <div className="dw-row">
                <span>
                  {g.name}
                  {g.mode === "target" ? " error" : ""}
                </span>
                <b>
                  {fmt(v)} {g.unit}
                </b>
              </div>
              <div className="dw-row">
                <small>
                  {k === null ? "Unavailable" : sample.cases[k].name}
                </small>
                {v !== null && before != null && (
                  <small>
                    Δ {signed(v - before)} {g.unit}
                  </small>
                )}
              </div>
            </div>
          );
        })}
        {problem.variables.map((v) => (
          <div className="dw-reading" key={v.id}>
            <div className="dw-row">
              <span>{v.name}</span>
              <b>{display(point.inputs[v.id], v)}</b>
            </div>
            {base && (
              <div className="dw-row">
                <small>Input change</small>
                <small>
                  Δ {signed((point.inputs[v.id] - base.inputs[v.id]) / v.scale)}{" "}
                  {v.unit}
                </small>
              </div>
            )}
          </div>
        ))}
      </section>
      {!!checks.length && (
        <section>
          <h3>All-case margins</h3>
          {checks
            .sort((a, b) => Number(!!a.check.pass) - Number(!!b.check.pass))
            .map(({ r, check }) => {
              const worst = point.cases.find((c) => c.checks.includes(check))!;
              return (
                <details key={r.id}>
                  <summary>
                    {r.text}
                    <div className="dw-row">
                      <small>{worst.name}</small>
                      <small className={check.pass ? "dw-good" : "dw-warn"}>
                        {status(check.pass)}{" "}
                        {check.margin !== null
                          ? signed(check.margin) + " " + check.unit
                          : ""}
                      </small>
                    </div>
                  </summary>
                  {point.cases.map((c, i) => {
                    const reading = c.checks.find((v) => v.id === r.id)!;
                    return (
                      <div className="dw-row" key={i}>
                        <span>{c.name}</span>
                        <span>
                          {status(reading.pass)}{" "}
                          {reading.margin !== null
                            ? signed(reading.margin) + " " + reading.unit
                            : reading.error}
                        </span>
                      </div>
                    );
                  })}
                </details>
              );
            })}
        </section>
      )}
      {!!diagnosis.unresolved.length && (
        <section>
          <h3>Unresolved cases</h3>
          {diagnosis.unresolved.map((u) => (
            <div key={u.caseIndex}>
              {point.cases[u.caseIndex].name} ·{" "}
              {u.error ?? "Review missing checks"}
            </div>
          ))}
        </section>
      )}
      <section>
        <h3>Next move</h3>
        {(!matched || (origin && selected !== matches.ranked[0])) &&
          !!matches.ranked.length && (
            <button onClick={() => pick(matches.ranked[0])}>
              Inspect top match #{matches.ranked[0]}
            </button>
          )}
        {next && next.index !== selected && (
          <>
            <small>
              {next.changes
                .map((c) => {
                  const axis = problem.variables.find((a) => a.id === c.id)!;
                  return axis.name + " → " + display(c.to, axis);
                })
                .join(" · ")}
            </small>
            <button onClick={() => pick(next.index)}>
              {diagnosis.nearestPassing
                ? "Nearest all-case pass"
                : "Inspect near miss"}{" "}
              #{next.index}
            </button>
          </>
        )}
        {origin ? (
          <small>
            Keep a passing design to save its exact inputs as a scenario.
          </small>
        ) : refine ? (
          <button onClick={refine}>Refine around #{selected}</button>
        ) : (
          <small>
            No additional grid points fit this search. Adjust the ranges or
            sample counts in Edit problem.
          </small>
        )}
      </section>
    </aside>
  );
}
