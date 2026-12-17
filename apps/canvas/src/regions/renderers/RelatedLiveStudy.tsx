import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import type { LiveRequest } from "../liveDesign";
import type { LiveJob } from "../liveDesign.worker";
import { relatedLiveStudies, sameDesignRequest } from "../relatedLiveStudies";
import { useLiveProbe } from "./liveDesignWork";
import { fmt } from "./designFormatting";

type Props = {
  page: Page;
  workerPage: Page;
  problem: EngineeringProblem;
  objective: string;
  inputs?: LiveRequest["inputs"];
  unit: string;
  open: (id: string, request?: LiveRequest) => void;
};
export function RelatedLiveStudy({
  page,
  problem,
  workerPage,
  objective,
  inputs,
  unit,
  open,
}: Props) {
  const choices = useMemo(
    () =>
      relatedLiveStudies(page, problem).filter(
        (p) => p.objective === objective,
      ),
    [page, problem, objective],
  );
  const [picked, pick] = useState("");
  const choice = choices.find((c) => c.id === picked) ?? choices[0];
  const study = page.problems?.find((p) => p.id === choice?.id);
  const preview = useMemo(() => {
    if (!study || !inputs) return;
    try {
      const request = sameDesignRequest(page, study, objective, inputs);
      if (!request) return { issue: "Different bounds or fixed inputs" };
      return { job: { page: workerPage, problem: study, request } };
    } catch (e) {
      return { issue: (e as Error).message };
    }
  }, [page, workerPage, study, objective, inputs]);
  if (!study || !choice) return null;
  return (
    <section aria-label="Related study" className="ld-related">
      <div className="ld-row">
        <small>
          {problem.space.cases.length
            ? "Draft · " + (1 + problem.space.cases.length) + " cases"
            : "Draft · nominal only"}
        </small>
        <select
          aria-label="Compare saved study"
          value={choice.id}
          onChange={(e) => pick(e.target.value)}
        >
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <small>
          {choice.cases} {choice.cases === 1 ? "case" : "cases"} ·{" "}
          {choice.deviations} deviations
        </small>
      </div>
      {preview?.job ? (
        <Comparison job={preview.job} unit={unit} open={open} />
      ) : (
        <div className="ld-row">
          <small>{preview?.issue ?? "Waiting for trial…"}</small>
          {preview?.issue && (
            <button onClick={() => open(choice.id)}>
              Start from worksheet
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function Comparison({
  job,
  unit,
  open,
}: {
  job: LiveJob;
  unit: string;
  open: Props["open"];
}) {
  const read = useLiveProbe(job);
  const { problem, request } = job;
  const goals = [problem.space.objective, ...(problem.space.objectives ?? [])];
  const i = goals.findIndex((g) => g.id === request.objective);
  const g = goals[i];
  const limit = request.limits[g.id];
  const result = read?.reading?.result;
  const exact =
    result &&
    Object.entries(request.inputs).every(
      ([id, v]) => result.point.inputs[id] === v,
    );
  const score = result?.point.scores[i];
  return (
    <div className="ld-row">
      {exact && result ? (
        <>
          <span>
            Same design · {g.mode === "target" ? "worst error" : "worst score"}{" "}
            <strong>
              {fmt(score ?? null)} {unit}
            </strong>{" "}
            {limit !== undefined && (g.mode === "max" ? " ≥ " : " ≤ ")}
            {limit !== undefined && fmt(limit)}
          </span>
          <b data-ok={result.match}>
            {result.point.pass === null
              ? "Unresolved"
              : !result.point.pass
                ? "Check failed"
                : !result.match
                  ? "Outside limits"
                  : Object.keys(request.limits).length
                    ? "Meets limits"
                    : "Checks pass"}
          </b>
        </>
      ) : (
        <small>
          {read?.error ??
            (result ? "Precision mismatch" : "Testing same inputs…")}
        </small>
      )}
      <button disabled={!exact} onClick={() => open(problem.id, request)}>
        Explore study <ArrowUpRight size={13} />
      </button>
    </div>
  );
}
