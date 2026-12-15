import { studySpace } from "../studySpace";
import { useState } from "react";
import { ChevronRight, LockOpen } from "lucide-react";
import type { Page } from "../document";
import type { SensitivityRow } from "../jointSensitivity";
import type { JointResult, JointSolution } from "../jointTarget";
import { comparison, limiting, pair } from "./JointResults";
import { SensitivityProbes } from "./SensitivityProbes";
import { Margins } from "./TargetChecks";
import "../styles/sensitivityResults.css";

type Props = {
  page: Page;
  result: JointResult;
  rows: SensitivityRow[];
  onTry: (row: SensitivityRow) => void;
  onUnlock: (row: SensitivityRow, trace?: boolean) => void;
};

function Score({ solution }: { solution?: JointSolution }) {
  if (!solution) return <span>No option found</span>;
  const { cases, results } = solution;
  return (
    <span data-status={solution.matched ? "passed" : "unknown"}>
      {cases
        ? `${cases.filter((c) => c.pass).length}/${cases.length} ${cases.length === 1 ? "case passes" : "cases pass"}`
        : `${results.filter((r) => r.met).length}/${results.length} ${results.length === 1 ? "goal met" : "goals met"}`}
    </span>
  );
}

function MissingCases({
  solution,
  result,
}: {
  solution: JointSolution;
  result: JointResult;
}) {
  const missed = solution.cases?.filter((c) => !c.pass);
  if (!missed?.length) return null;
  return (
    <details className="sr-misses">
      <summary>
        {missed.length === 1 ? "Missed case" : "Missed cases"} ·{" "}
        {missed.map((c) => c.name).join(", ")}
      </summary>
      {missed.map((c) => (
        <div key={c.caseIndex}>
          <strong>{c.name}</strong>
          {c.error && <div>{c.error}</div>}
          {c.results.map((r, i) => {
            if (r.met) return null;
            const goal = result.goals[i];
            const { requested, actual } = comparison(goal, r);
            return (
              <div key={r.output}>
                {goal.label} {requested} · {actual}
              </div>
            );
          })}
          {c.checks
            .filter((k) => !k.pass)
            .map((k) => (
              <div key={k.id}>
                {k.label} ·{" "}
                {k.error ??
                  k.margin ??
                  (k.pass === false ? "Failed" : "Unresolved")}
              </div>
            ))}
        </div>
      ))}
    </details>
  );
}

function Goals({
  solution,
  result,
}: {
  solution: JointSolution;
  result: JointResult;
}) {
  const original = result.solutions[0];
  return (
    <table className="sr-goals" aria-label="Goal comparison">
      <thead>
        <tr>
          <th>{solution.cases ? "Worst by goal" : "Goal"}</th>
          <th>Original</th>
          <th>Proposed</th>
        </tr>
      </thead>
      <tbody>
        {result.goals.map((goal, i) => {
          const before = original && limiting(goal, original, i);
          const { reading, name } = limiting(goal, solution, i);
          const { requested, actual } = comparison(goal, reading);
          return (
            <tr key={goal.output}>
              <th scope="row">
                {goal.label}
                <small>
                  {requested}
                  {goal.tolerance > 0 && " ± " + goal.tolerance}
                </small>
              </th>
              <td>
                {before ? comparison(goal, before.reading).actual : "—"}
                <small>{before?.name}</small>
              </td>
              <td
                data-status={reading.met ? "passed" : "unknown"}
                title={reading.achieved?.toString()}
              >
                {actual}
                <small>
                  {!reading.met && reading.achieved !== null && "Missed"}
                  {!reading.met && reading.achieved !== null && name && " · "}
                  {name}
                </small>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// A signed difference compares the first goal's readings, even if the
// limiting case changed. Never treat a larger value as inherently better.
function delta(before?: number | null, after?: number | null) {
  if (before == null || after == null || before === after) return "";
  // Suppress solver jitter when both readings display as the same value.
  if (before.toPrecision(7) === after.toPrecision(7)) return "";
  const d = after - before;
  if (!Number.isFinite(d)) return "";
  return " (" + (d > 0 ? "+" : "") + Number(d.toPrecision(4)) + ")";
}

function Row({
  page,
  result,
  row,
  onTry,
  onUnlock,
}: Omit<Props, "rows"> & { row: SensitivityRow }) {
  const [open, setOpen] = useState(false);
  const { axes, solution } = row;
  const names = axes.map((a) => a.label).join(" + ");
  const values = new Map(solution?.values.map((v) => [v.input, v]));
  const space = studySpace(page, result.study?.plot);
  const overrides = (input: string) =>
    solution?.cases?.filter((c) =>
      Object.hasOwn(space?.cases[c.caseIndex - 1]?.inputs ?? {}, input),
    ) ?? [];
  function change() {
    if (!solution) return "Review ranges";
    const count = solution.cases?.length;
    if (count && axes.every((a) => overrides(a.input).length === count))
      return "Fixed in every case";
    if (axes.length > 1) {
      const changed = axes.filter(
        (a) => a.current !== values.get(a.input)?.value,
      );
      return changed.length + " of " + axes.length + " inputs changed";
    }
    const { current, input, unit } = axes[0];
    const [from, to] = pair(current, values.get(input)!.value, "");
    return (
      (from === to ? "Unchanged · " + from : from + " → " + to) + " " + unit
    );
  }
  const goal = result.goals[0];
  const original = result.solutions[0];
  const before = original && limiting(goal, original, 0).reading;
  const reading = solution && limiting(goal, solution, 0).reading;
  const inputs = [...axes, ...result.inputs];
  const canTry =
    solution && inputs.some((a) => a.current !== values.get(a.input)?.value);
  return (
    <details
      className="sr-row"
      data-matched={solution?.matched ?? false}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <ChevronRight size={14} aria-hidden="true" />
        <strong>{names}</strong>
        <Score solution={solution} />
        <small>{change()}</small>
        {reading && (
          <small>
            {comparison(goal, reading).actual}
            {delta(before?.achieved, reading.achieved)}
          </small>
        )}
      </summary>
      {open && (
        <div className="sr-detail">
          {solution && <Goals solution={solution} result={result} />}
          {inputs.map(({ input, current, unit, label, low, high }, index) => {
            const proposed = values.get(input);
            const [from, to] = pair(current, proposed?.value ?? current, unit);
            const fixed = overrides(input);
            return (
              <div key={input} className="sr-input">
                <span>{label}</span>
                <span title={proposed?.text}>
                  {from}
                  {proposed && proposed.value !== current && (
                    <>
                      {" "}
                      → <b>{to}</b>
                    </>
                  )}
                </span>
                {index < axes.length && (
                  <small>
                    Range {pair(low, high, "").join(" – ")} {unit}
                  </small>
                )}
                {!!fixed.length && (
                  <small>
                    Fixed by case · {fixed.map((c) => c.name).join(", ")}
                  </small>
                )}
              </div>
            );
          })}
          <div className="sr-actions">
            <button
              type="button"
              aria-label={"Unlock comparison " + names}
              onClick={() => onUnlock(row)}
            >
              <LockOpen size={13} /> Unlock{" "}
              {axes.length === 1 ? "input" : "group"}
            </button>
            <button
              type="button"
              aria-label={"Trace limits for " + names}
              title="Unlock and explore the limits of this design"
              onClick={() => onUnlock(row, true)}
            >
              Trace limits
            </button>
            {canTry && (
              <button
                type="button"
                className="sr-try"
                aria-label={"Try comparison " + names}
                onClick={() => onTry(row)}
              >
                Try <ChevronRight size={13} />
              </button>
            )}
          </div>
          {solution && (
            <>
              <MissingCases solution={solution} result={result} />
              <Margins checks={solution.checks} />
            </>
          )}
          {axes.length === 1 && <SensitivityProbes row={row} result={result} />}
        </div>
      )}
    </details>
  );
}

export function SensitivityResults({ rows, ...props }: Props) {
  const { result } = props;
  const original = result.solutions[0];
  const goal = result.goals[0];
  const start = original && limiting(goal, original, 0);
  return (
    <section
      className="trial-target sensitivity-results"
      aria-label="Assumption comparisons"
    >
      <div className="sr-original">
        <strong>Original search</strong>
        <Score solution={original} />
        <small>
          {result.study && "Worst "}
          {goal.label}
        </small>
        <small>
          {start ? comparison(goal, start.reading).actual : "—"}
          {start?.name && " · " + start.name}
        </small>
      </div>
      {rows.map((row) => (
        <Row
          key={JSON.stringify(row.axes.map((a) => a.input))}
          row={row}
          {...props}
        />
      ))}
      <small className="sr-note">
        Matches rank by how little the extra inputs moved relative to their
        ranges.
        {result.study
          ? " Other options rank by cases passed, then fewest missed goals and checks."
          : " Other options rank by goals met."}
      </small>
    </section>
  );
}
