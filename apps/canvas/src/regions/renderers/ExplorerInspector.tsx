import { StressNeighbors } from "./StressNeighbors";
import { useMemo, useState } from "react";
import {
  stressWitnesses,
  type DesignStress,
  type Variation,
  type DesignStressResult,
} from "../designStress";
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
  plan?: DesignStress;
  asProblem: boolean;
  stale: boolean;
  keep: (name: string) => void;
};
const signed = (n: number) => (n > 0 ? "+" : "") + fmt(n);
const status = (pass: boolean | null) =>
  pass === null ? "Unresolved" : pass ? "Pass" : "Fail";

const variation = (v?: Variation | null) =>
  !v
    ? ""
    : v.kind === "baseline"
      ? " · Baseline"
      : " · " + (v.kind === "draw" ? "Draw" : "Corner") + " #" + v.index;

function StressChecks({ stress }: { stress: DesignStressResult }) {
  return (
    <section aria-label="Checks under variation">
      <h3>Checks under variation</h3>
      <div className="dw-row">
        <span>Baseline</span>
        <b className={stress.baselinePass ? "dw-good" : "dw-warn"}>
          {status(stress.baselinePass)}
        </b>
      </div>
      {(["draws", "corners"] as const).map((key) => {
        const { passed, failed, unresolved } = stress[key];
        const count = passed + failed + unresolved;
        return (
          count > 0 && (
            <div className="dw-row" key={key}>
              <span>{key === "draws" ? "Draws" : "Corners"}</span>
              <b className={count === passed ? "dw-good" : "dw-warn"}>
                {passed}/{count} pass
                {unresolved > 0 ? " · " + unresolved + " unresolved" : ""}
              </b>
            </div>
          )
        );
      })}
      <small>Across all cases, before objective filters.</small>
    </section>
  );
}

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
  plan,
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
  const offsets = useMemo(
    () => (plan ? stressWitnesses(plan, point) : []),
    [plan, point],
  );
  const names = new Map(
    [...problem.variables, ...problem.assumptions].map((axis) => [
      axis.id,
      axis.name,
    ]),
  );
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
      {point.stress && <StressChecks stress={point.stress} />}
      {!!offsets.length && (
        <section>
          <details>
            <summary>Limiting deviations</summary>
            <small>Offsets from each case’s inputs</small>
            {offsets.map(({ kind, index, offsets }) => (
              <div key={kind + index} className="dw-reading">
                <b>
                  {kind === "draw" ? "Draw" : "Corner"} #{index}
                </b>
                {offsets.map(({ input, unit, delta }) => (
                  <div key={input} className="dw-row">
                    <span>{names.get(input) ?? input}</span>
                    <span>
                      {signed(delta)} {unit}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </details>
        </section>
      )}
      {point.stress && (
        <StressNeighbors
          problem={problem}
          result={result}
          matches={matches}
          selected={selected}
          pick={pick}
        />
      )}
      <section>
        <h3>
          {all
            ? "Worst scores"
            : point.stress
              ? "Worst case scores"
              : "Case scores"}{" "}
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
                  {k !== null && variation(sample.cases[k].goalVariations?.[i])}
                </small>
                {v !== null && before != null && (
                  <small>
                    Δ {signed(v - before)} {g.unit}
                  </small>
                )}
              </div>
              {all && point.stress && (
                <small>
                  Baseline · {fmt(point.stress.baselineScores[i])} {g.unit}
                </small>
              )}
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
                      <small>
                        {worst.name}
                        {variation(check.variation)}
                      </small>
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
                        <span>
                          {c.name}
                          {variation(reading.variation)}
                        </span>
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
