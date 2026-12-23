import { withLiveModels } from "../liveModelClient";
import { useMemo, useState, useEffect } from "react";
import { branchFamily, type BranchLocation } from "../liveBranches";
import { discoveryStatus } from "../savedDiscovery";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import type { LiveReply } from "../liveDesign.worker";
import { designSpaceOptions } from "../designSpaceInputs";
import { branchReplay } from "../branchComparison";
import { changes } from "./BranchComparison";
import { display, fmt } from "./designFormatting";

// Re-evaluate rather than ranking old receipts. Stop queued and active work
// on exit. A bounded worker pool keeps all branches available on large sheets.
export function BranchRuns({
  page,
  workerPage,
  problem,
  navigate,
}: {
  page: Page;
  workerPage: Page;
  problem: EngineeringProblem;
  navigate: (target: BranchLocation) => void;
}) {
  const jobs = useMemo(
    () =>
      branchFamily(page, problem).map(({ study, entry }) => {
        const status = discoveryStatus(page, study, entry);
        const source = entry.view?.parent;
        const replay =
          source && status.status === "ready"
            ? branchReplay(page, study, entry.live, source)
            : undefined;
        return { study, entry, ...status, replay };
      }),
    [page, problem],
  );
  const [scores, publish] = useState<Record<string, string>>({});
  const options = useMemo(() => designSpaceOptions(page), [page]);
  useEffect(() => {
    const queue = jobs
      .filter((j) => j.status === "ready")
      .flatMap(({ study, entry, replay }) => [
        { study, request: entry.live, id: entry.id },
        ...(replay && "original" in replay
          ? [
              {
                study: replay.original,
                request: replay.request,
                id: entry.id + "/source",
              },
            ]
          : []),
      ]);
    const workers: Worker[] = [];
    let stopped = false;
    function start() {
      if (!queue.length) return;
      let worker: Worker;
      try {
        worker = withLiveModels(
          new Worker(new URL("../liveDesign.worker.ts", import.meta.url), {
            type: "module",
          }),
        );
      } catch {
        for (const j of queue.splice(0))
          publish((old) => ({ ...old, [j.id]: "Worker unavailable" }));
        return;
      }
      workers.push(worker);
      function next() {
        if (stopped) return;
        const job = queue.shift();
        if (!job) {
          worker.terminate();
          return;
        }
        const { study, id, request } = job;
        function finish(text: string) {
          if (stopped) return;
          publish((old) => ({ ...old, [id]: text }));
          next();
        }
        worker.onmessage = ({ data }: MessageEvent<LiveReply>) => {
          if ("result" in data) {
            const i = [
              study.space.objective,
              ...(study.space.objectives ?? []),
            ].findIndex((g) => g.id === request.objective);
            const r = data.result;
            finish(
              fmt(r.point.scores[i]) +
                " · " +
                (r.point.pass === null
                  ? "Unresolved"
                  : r.match
                    ? "Meets limits"
                    : r.point.pass
                      ? "Outside limits"
                      : "Failed checks"),
            );
          } else finish("error" in data ? data.error : "Unavailable");
        };
        worker.onerror = worker.onmessageerror = () => {
          worker.terminate();
          if (!stopped) {
            publish((old) => ({ ...old, [id]: "Worker unavailable" }));
            start();
          }
        };
        worker.postMessage({ page: workerPage, problem: study, request });
      }
      next();
    }
    start();
    start();
    return () => {
      stopped = true;
      for (const worker of workers) worker.terminate();
    };
  }, [jobs, workerPage]);
  return (
    <section className="lb-scope" aria-label="Compare saved branches">
      <strong>Saved branches · {jobs.length}</strong>
      <small>
        Each row uses its saved inputs. Local changes are excluded. Auto inputs
        are solved again under each set of cases and limits.
      </small>
      <div className="lb-table">
        <div className="lb-head">
          <span>Branch</span>
          <span>Own cases</span>
          <span>Source cases</span>
          <span />
        </div>
        {jobs.map(({ study, entry, status, issue, replay }) => {
          const goal = options.outputs.find(
            (o) => o.id === entry.live.objective,
          );
          const details =
            replay && "original" in replay
              ? changes(page, replay.original, study)
              : [];
          function read(key: string) {
            const text = scores[key];
            if (!text) return <small>Solving…</small>;
            const [value, result] = text.split(" · ");
            return (
              <div>
                <b>{value}</b>
                <small data-pass={result === "Meets limits"}>{result}</small>
              </div>
            );
          }
          return (
            <div key={entry.id} className="lb-result">
              <div>
                <b>{entry.name}</b>
                <small>
                  {goal?.name} {goal?.unit} · {study.space.cases.length + 1}{" "}
                  cases · {entry.live.stress ? "Stress on" : "Stress off"}
                </small>
              </div>
              {issue ? <small>{issue}</small> : read(entry.id)}
              {replay ? (
                "issue" in replay ? (
                  <small>{replay.issue}</small>
                ) : (
                  read(entry.id + "/source")
                )
              ) : (
                <small>—</small>
              )}
              <button
                disabled={status !== "ready"}
                aria-label={"Open " + entry.name}
                onClick={() => navigate({ problem: study.id, entry: entry.id })}
              >
                Open
              </button>
              <details>
                <summary>
                  {details.length
                    ? details.length + " changes to cases or ranges"
                    : "Study settings"}
                </summary>
                <small>
                  {study.name}
                  {replay &&
                    "original" in replay &&
                    " · Source " + replay.original.name}
                </small>
                {details.map((text, i) => (
                  <span key={i}>{text}</span>
                ))}
                {Object.entries(entry.live.inputs).map(([id, value]) => {
                  const a = options.inputs.find((o) => o.id === id);
                  return (
                    a && (
                      <span key={id}>
                        {a.name} ·{" "}
                        {entry.live.free.includes(id) ? "Auto from " : ""}
                        {display(value, a)}
                      </span>
                    )
                  );
                })}
              </details>
            </div>
          );
        })}
      </div>
    </section>
  );
}
