import { useLayoutEffect, useMemo, useState } from "react";
import { ChevronRight, Scale } from "lucide-react";
import type { JointRequest, JointResult, JointSolution } from "../jointTarget";
import type { FocusTrialContext } from "./FocusTrial";
import { limiting, pair } from "./JointResults";
import { Margins } from "./TargetChecks";
import { useJointWork } from "./jointWork";

// Keep the original draft for Back to trial. Only the verified input
// assignments cross into the trial, never a change to a requirement.
export function Tradeoffs({
  context,
  request,
  baseline,
  onTry,
}: {
  context: FocusTrialContext;
  request: JointRequest;
  baseline: JointResult;
  onTry: (solution: JointSolution) => void;
}) {
  const [open, setOpen] = useState(false);
  const job = useMemo(
    () => (open ? { ...request, tradeoffs: true as const } : undefined),
    [open, request],
  );
  const answer = useJointWork(context.working, job, baseline);
  const { findingTradeoffs } = context.shelf;
  useLayoutEffect(() => {
    findingTradeoffs.current = open;
    return () => {
      findingTradeoffs.current = false;
    };
  }, [open, findingTradeoffs]);
  const result = answer?.tradeoffs;
  return (
    <section className="trial-target jt-tradeoffs" aria-label="Goal tradeoffs">
      <button
        className="jt-find"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Scale size={14} /> {open ? "Hide compromises" : "Find compromises"}
      </button>
      {open &&
        (answer?.error ? (
          <p role="alert">{answer.error}</p>
        ) : !result ? (
          <p role="status">
            Testing one goal at a time…{" "}
            {answer?.progress !== undefined &&
              `${answer.progress}/${answer.total}`}
          </p>
        ) : !result.rows.length ? (
          <p role="status">
            No single change found. Try unlocking an input or checking its
            range.
          </p>
        ) : (
          <>
            <p>
              Each option relaxes one goal and meets the others
              {baseline.study
                ? " in every selected case, including study checks"
                : ""}
              . Smaller changes may work. Choose <strong>Try</strong> to preview
              the inputs without changing your goals.
            </p>
            {result.rows.map(({ output, goal, solution }) => {
              const original = baseline.goals.find((g) => g.output === output)!;
              const exact = original.mode === "target";
              const from = exact ? original.tolerance : original.target;
              const to = exact ? goal.tolerance! : goal.target;
              const symbol = exact
                ? "±"
                : original.mode === "atLeast"
                  ? "≥"
                  : "≤";
              const [before, after] = pair(from, to, original.unit);
              return (
                <article
                  key={output}
                  className="tt-option"
                  data-output={output}
                >
                  <div className="tt-line">
                    <div
                      title={
                        symbol +
                        from +
                        " → " +
                        symbol +
                        to +
                        " " +
                        original.unit
                      }
                    >
                      <strong>{original.label}</strong> {symbol}
                      {before} →{" "}
                      <b>
                        {symbol}
                        {after}
                      </b>
                    </div>
                    <button
                      className="tt-try"
                      aria-label={"Try relaxing " + original.label}
                      onClick={() => onTry(solution)}
                    >
                      Try <ChevronRight size={12} />
                    </button>
                  </div>
                  {baseline.goals.map((g, i) => {
                    const { reading, name } = limiting(g, solution, i);
                    return (
                      <div className="jt-proposal" key={g.output}>
                        <span>
                          {g.label}
                          {name && " · " + name}
                        </span>
                        <span>
                          {reading.achieved === null
                            ? "Unresolved"
                            : pair(
                                g.target,
                                reading.achieved,
                                g.unit,
                                g.output === output,
                              )[1]}
                        </span>
                      </div>
                    );
                  })}
                  <div className="jt-changes">
                    {solution.values.map(({ input, value, text }, i) => {
                      const { label, current, unit } = baseline.inputs[i];
                      return (
                        <span key={input} title={text}>
                          {label}{" "}
                          <strong>{pair(current, value, unit)[1]}</strong>
                        </span>
                      );
                    })}
                  </div>
                  <Margins checks={solution.checks} />
                </article>
              );
            })}
          </>
        ))}
    </section>
  );
}
