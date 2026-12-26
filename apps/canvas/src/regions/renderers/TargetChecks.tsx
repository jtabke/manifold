import { useMemo } from "react";
import { candidateCases } from "../candidateCases";
import { previewValues } from "../exploration";
import type { TargetSolution } from "../trialTarget";
import type { FocusTrialContext } from "./FocusTrial";

export function Margins({ checks }: { checks: TargetSolution["checks"] }) {
  if (!checks.length) return <small>No worksheet checks</small>;
  const failed = checks.filter((c) => c.pass === false);
  const unknown = checks.filter((c) => c.pass === undefined);
  return (
    <details className="tt-checks">
      <summary
        data-status={
          failed.length ? "failed" : unknown.length ? "unknown" : "passed"
        }
      >
        Worksheet ·{" "}
        {failed.length
          ? failed.length + " failed"
          : unknown.length
            ? unknown.length + " unresolved"
            : checks.length + " passed"}
        {failed.length > 0 && " · " + (failed[0].margin ?? failed[0].label)}
      </summary>
      {[...failed, ...unknown, ...checks.filter((c) => c.pass)].map((c) => (
        <div
          key={c.id}
          data-status={
            c.pass === false ? "failed" : c.pass ? "passed" : "unknown"
          }
        >
          <span>{c.label}</span>
          <span>{c.error ?? c.margin ?? "Unknown"}</span>
        </div>
      ))}
    </details>
  );
}

// A goal always targets the worksheet. The shelf's independent test scope
// evaluates the exact proposed design without adding it to the comparison.
export function StudyResult({
  context,
  points,
}: {
  context: FocusTrialContext;
  points: { input: string; value: number }[];
}) {
  const { page, working, shelf } = context;
  const { analysis, scope } = shelf.trade;
  const result = useMemo(() => {
    if (!analysis || !scope) return;
    try {
      const trial = previewValues(working, points);
      const [point] = candidateCases(
        page,
        [{ id: "trial", trial: true }],
        analysis.goals,
        scope,
        [(n) => n, (n) => n],
        trial,
      ).evaluations;
      return point.cases;
    } catch {
      return undefined;
    }
  }, [page, working, analysis, scope, points]);
  if (!scope || !analysis) return null;
  if (!result) return <small>Study unavailable</small>;
  const fail =
    result.find((c) => c.pass === false) ??
    result.find((c) => c.pass === undefined);
  return (
    <details className="tt-checks tt-study">
      <summary
        data-status={
          !fail ? "passed" : fail.pass === false ? "failed" : "unknown"
        }
      >
        {result.filter((c) => c.pass).length}/{result.length} cases pass
        {fail &&
          " · " + fail.name + (fail.pass === false ? " failed" : " unresolved")}
      </summary>
      {result.map((c) => (
        <div
          key={c.caseIndex}
          data-status={
            c.pass === undefined ? "unknown" : c.pass ? "passed" : "failed"
          }
        >
          <span>{c.name}</span>
          <span>
            {c.pass
              ? "Passed"
              : c.checks
                  .filter((k) => k.pass === false)
                  .map((k) => k.label + " · " + (k.margin ?? "Failed"))
                  .join(", ") || (c.pass === false ? "Failed" : "Unresolved")}
          </span>
        </div>
      ))}
    </details>
  );
}
