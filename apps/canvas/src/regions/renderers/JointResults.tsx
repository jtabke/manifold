import { Check, ChevronRight, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { jointPoints, type JointResult } from "../jointTarget";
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
function pair(a: number, b: number, unit: string, distinguish = true) {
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

function JointOption({
  result,
  index,
  context,
  onTry,
}: Props & { index: number }) {
  const solution = result.solutions[index];
  const { working, shelf } = context;
  const { scope } = shelf.trade;
  const points = useMemo(
    () => (scope ? jointPoints(working, solution) : undefined),
    [scope, working, solution],
  );
  const values = new Map(solution.values.map((v) => [v.input, v]));
  const outputs = new Map(solution.results.map((r) => [r.output, r]));
  const changed = result.inputs.some(
    ({ input, current }) => values.get(input)!.value !== current,
  );
  const [expanded, setExpanded] = useState(index === 0);
  const met = solution.results.filter((r) => r.met).length;
  return (
    <article
      className="tt-option jr-option"
      data-matched={solution.matched}
      aria-label={"Joint option " + (index + 1)}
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
          <b>{changed ? "Option 1" : "Current trial"}</b>
        )}
        <small data-status={solution.matched ? "passed" : "unknown"}>
          {met}/{result.goals.length}{" "}
          {result.goals.length === 1 ? "target" : "targets"} met
        </small>
        {changed && (
          <button
            type="button"
            className="tt-try"
            aria-label={"Try joint option " + (index + 1)}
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
                <th>Achieved</th>
              </tr>
            </thead>
            <tbody>
              {result.goals.map(
                ({ output, label, target, unit, tolerance }) => {
                  const { achieved, met } = outputs.get(output)!;
                  const [requested, actual] = pair(
                    target,
                    achieved,
                    unit,
                    !met,
                  );
                  return (
                    <tr key={output} className="jr-goal" data-met={met}>
                      <th scope="row">{label}</th>
                      <td title={target + " ± " + tolerance + " " + unit}>
                        {requested}
                      </td>
                      <td
                        data-status={met ? "passed" : "unknown"}
                        title={achieved + " " + unit}
                      >
                        {met ? (
                          <Check size={12} aria-label="Met" role="img" />
                        ) : (
                          <TriangleAlert
                            size={12}
                            aria-label="Missed"
                            role="img"
                          />
                        )}
                        {actual}
                      </td>
                    </tr>
                  );
                },
              )}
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
      <Margins checks={solution.checks} />
      {points && <StudyResult context={context} points={points} />}
    </article>
  );
}

export function JointResults(props: Props) {
  const { solutions } = props.result;
  return (
    <section className="trial-target joint-results" aria-label="Joint options">
      {!solutions.length ? (
        <p role="status">No resolved options found. Check the input ranges.</p>
      ) : (
        !solutions.some((s) => s.matched) && (
          <p role="status">
            No option met every target. Review the closest results or adjust the
            ranges.
          </p>
        )
      )}
      {solutions.length > 1 && (
        <div className="jr-count">
          {solutions.length} matches · Ranked by checks, then input changes
        </div>
      )}
      {solutions.map((_, index) => (
        <JointOption key={index} {...props} index={index} />
      ))}
    </section>
  );
}
