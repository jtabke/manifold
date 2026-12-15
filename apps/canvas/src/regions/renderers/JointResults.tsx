import { studySpace } from "../studySpace";
import { limitingCase } from "../sensitivityProbes";
import { Check, ChevronRight, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { jointPoints, type JointResult } from "../jointTarget";
import { project } from "../worksheetProjection";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { responseQuantity } from "../responsePlot";
import type { FocusTrialContext } from "./FocusTrial";
import { Margins, StudyResult } from "./TargetChecks";
import "../styles/trialTarget.css";
import "../styles/jointResults.css";

type Props = {
  result: JointResult;
  context: FocusTrialContext;
  onTry: (index: number) => void;
};

// Do not round a missed target to the same number as the requested value.
// The full-precision reading and assignment stay available on hover.
export function pair(a: number, b: number, unit: string, distinguish = true) {
  const show = (n: number, digits: number) =>
    (Number(n.toPrecision(digits)) + " " + unit).trim();
  let digits = 7;
  while (
    distinguish &&
    a !== b &&
    digits < 17 &&
    show(a, digits) === show(b, digits)
  )
    digits++;
  return [show(a, digits), show(b, digits)];
}

type Goal = JointResult["goals"][number];
type Option = JointResult["solutions"][number];
type Cases = NonNullable<Option["cases"]>;
type Reading = Cases[number]["results"][number];

export function comparison(goal: Goal, reading: Reading) {
  const { unit, target, mode } = goal;
  const prefix = mode === "atLeast" ? "≥ " : mode === "atMost" ? "≤ " : "";
  const [wanted, actual] = pair(
    target,
    reading.achieved ?? target,
    unit,
    !reading.met,
  );
  return {
    requested: prefix + wanted,
    actual: reading.achieved === null ? "Unresolved" : actual,
  };
}

// Each goal has its own limiting case. An unavailable reading must take
// precedence over a passing number in an otherwise successful design.
export function limiting(goal: Goal, solution: Option, index: number) {
  if (!solution.cases) return { reading: solution.results[index] };
  const worst = limitingCase(goal, solution.cases, index);
  return { reading: worst.results[index], name: worst.name };
}

function unresolved(c: Cases[number]) {
  return (
    !!c.error ||
    c.results.some((r) => r.achieved === null) ||
    c.checks.some((k) => k.pass === undefined)
  );
}

function CaseDetails({
  cases,
  context,
  result,
}: {
  cases: Cases;
  context: FocusTrialContext;
  result: JointResult;
}) {
  const [open, setOpen] = useState(false);
  const { working } = context;
  const space = studySpace(working, result.study?.plot);
  const p = useMemo(() => project(working), [working]);
  const failed = cases.find((c) => !c.pass);
  const check = failed?.checks.find((c) => c.pass === false);
  return (
    <details
      className="jr-cases"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary data-status={failed ? "unknown" : undefined}>
        Case details
        {failed &&
          " · " +
            failed.name +
            " · " +
            (check?.margin ??
              check?.label ??
              (unresolved(failed) ? "Unresolved" : "Target missed"))}
      </summary>
      {open &&
        cases.map((c) => {
          const fixed = Object.entries(
            space?.cases[c.caseIndex - 1]?.inputs ?? {},
          ).map(([id, value]) => {
            const q = responseQuantity(p, id);
            const statement = p.statements.get(id);
            return q && statement
              ? statement.name +
                  " = " +
                  worksheetInputUnit(statement, q).format(value)
              : id;
          });
          return (
            <section
              className="jr-case"
              key={c.caseIndex}
              data-case-index={c.caseIndex}
            >
              <div>
                <strong>{c.name}</strong>
                <b data-status={c.pass ? "passed" : "unknown"}>
                  {c.pass ? "Passed" : unresolved(c) ? "Unresolved" : "Failed"}
                </b>
              </div>
              {fixed.length > 0 && (
                <small>Fixed by case · {fixed.join(", ")}</small>
              )}
              {c.error && <p role="status">{c.error}</p>}
              {result.goals.map((g, i) => {
                const reading = c.results[i];
                const { requested, actual } = comparison(g, reading);
                return (
                  <div key={g.output}>
                    <span>
                      {g.label} {requested}
                    </span>
                    <span data-status={reading.met ? "passed" : "unknown"}>
                      {reading.met || reading.achieved === null
                        ? ""
                        : "Missed · "}
                      {actual}
                    </span>
                  </div>
                );
              })}
              {c.checks.map((k) => (
                <div key={k.id}>
                  <span>{k.label}</span>
                  <span
                    data-status={
                      k.pass === false
                        ? "failed"
                        : k.pass
                          ? "passed"
                          : "unknown"
                    }
                  >
                    {k.error ??
                      k.margin ??
                      (k.pass === false
                        ? "Failed"
                        : k.pass
                          ? "Passed"
                          : "Unresolved")}
                  </span>
                </div>
              ))}
            </section>
          );
        })}
    </details>
  );
}

export function JointOption({
  result,
  index,
  context,
  onTry,
  boundary,
}: Props & { index: number; boundary?: boolean }) {
  const solution = result.solutions[index];
  const { working, shelf } = context;
  const { scope } = shelf.trade;
  const points = useMemo(
    () =>
      scope && !solution.cases ? jointPoints(working, solution) : undefined,
    [scope, working, solution],
  );
  const values = new Map(solution.values.map((v) => [v.input, v]));
  const { cases } = solution;
  const changed = result.inputs.some(
    ({ input, current }) => values.get(input)!.value !== current,
  );
  const [expanded, setExpanded] = useState(index === 0);
  const met = solution.results.filter((r) => r.met).length;
  return (
    <article
      className="tt-option jr-option"
      data-matched={solution.matched}
      aria-label={
        boundary ? "Selected boundary point" : "Joint option " + (index + 1)
      }
    >
      <div className="tt-line jr-header">
        {result.solutions.length > 1 ? (
          <button
            className="jr-toggle"
            aria-expanded={expanded}
            aria-label={"Compare joint option " + (index + 1)}
            onClick={() => setExpanded(!expanded)}
          >
            <ChevronRight size={13} />
            <b>{changed ? "Option " + (index + 1) : "Current trial"}</b>
          </button>
        ) : (
          <b>
            {boundary
              ? solution.matched
                ? "Match"
                : "Miss"
              : changed
                ? "Option 1"
                : "Current trial"}
          </b>
        )}
        <small data-status={solution.matched ? "passed" : "unknown"}>
          {cases
            ? cases.filter((c) => c.pass).length +
              "/" +
              cases.length +
              (cases.length === 1 ? " case passes" : " cases pass")
            : met +
              "/" +
              result.goals.length +
              (result.goals.length === 1 ? " target met" : " targets met")}
        </small>
        {changed && (
          <button
            type="button"
            className="tt-try"
            aria-label={
              boundary
                ? "Try boundary point"
                : "Try joint option " + (index + 1)
            }
            onClick={() => onTry(index)}
          >
            Try <ChevronRight size={13} />
          </button>
        )}
      </div>
      {!expanded ? (
        <div className="jr-summary">
          {result.inputs.map(({ input, label, unit, current }) => {
            const { value, text } = values.get(input)!;
            return current === value ? null : (
              <span key={input} title={text}>
                {label} <b>{pair(current, value, unit)[1]}</b>
              </span>
            );
          })}
        </div>
      ) : (
        <>
          <table aria-label="Target comparison">
            <thead>
              <tr>
                <th>Output</th>
                <th>Target</th>
                <th>{cases ? "Worst case" : "Achieved"}</th>
              </tr>
            </thead>
            <tbody>
              {result.goals.map((goal, i) => {
                const { output, label, target, unit, tolerance } = goal;
                const { reading, name } = limiting(goal, solution, i);
                const { achieved, met } = reading;
                const { requested, actual } = comparison(goal, reading);
                return (
                  <tr key={output} className="jr-goal" data-met={met}>
                    <th scope="row">{label}</th>
                    <td
                      title={
                        tolerance
                          ? target + " ± " + tolerance + " " + unit
                          : requested
                      }
                    >
                      {requested}
                    </td>
                    <td
                      data-status={met ? "passed" : "unknown"}
                      title={
                        achieved === null ? undefined : achieved + " " + unit
                      }
                    >
                      {met ? (
                        <Check size={12} aria-label="Met" role="img" />
                      ) : (
                        <TriangleAlert
                          size={12}
                          aria-label={
                            achieved === null ? "Unresolved" : "Missed"
                          }
                          role="img"
                        />
                      )}
                      {actual}
                      {name && <small className="jr-limiting">{name}</small>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <table aria-label="Input changes">
            <thead>
              <tr>
                <th>Input</th>
                <th>Trial</th>
                <th>Proposed</th>
              </tr>
            </thead>
            <tbody>
              {result.inputs.map(({ input, label, current, unit }) => {
                const { value, text } = values.get(input)!;
                const [before, after] = pair(current, value, unit);
                return (
                  <tr key={input} className="jr-input">
                    <th scope="row">{label}</th>
                    <td title={current + " " + unit}>{before}</td>
                    <td title={text}>{after}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      {cases && <CaseDetails cases={cases} result={result} context={context} />}
      <Margins checks={solution.checks} />
      {points && <StudyResult context={context} points={points} />}
    </article>
  );
}

export function JointResults(props: Props) {
  const { solutions } = props.result;
  const matches = solutions.filter((s) => s.matched).length;
  return (
    <section className="trial-target joint-results" aria-label="Joint options">
      {!solutions.length ? (
        <p role="status">No resolved options found. Check the input ranges.</p>
      ) : (
        !matches && (
          <p role="status">
            {props.result.study
              ? "No option passed every selected case. Review the limiting results and checks."
              : "No option met every target. Review the closest results or adjust the ranges."}
          </p>
        )
      )}
      {solutions.length > 1 && (
        <div className="jr-count">
          {matches} {matches === 1 ? "match" : "matches"}
          {!props.result.study && " · Ranked by checks, then input changes"}
        </div>
      )}
      {solutions.map((_, index) => (
        <JointOption key={index} {...props} index={index} />
      ))}
    </section>
  );
}
