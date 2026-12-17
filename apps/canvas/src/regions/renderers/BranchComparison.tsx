import { useMemo, useState } from "react";
import {
  branchField,
  branchReference,
  branchReplay,
  type BranchParent,
} from "../branchComparison";
import { designSpaceOptions } from "../designSpaceInputs";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import { sameJson } from "../immutableJson";
import type { LiveRequest } from "../liveDesign";
import type { LiveJob } from "../liveDesign.worker";
import { display, fmt } from "./designFormatting";
import { useLiveProbe, useLiveField } from "./liveDesignWork";
import "../styles/branchComparison.css";

type Options = {
  page: Page;
  workerPage: Page;
  problem: EngineeringProblem;
  request: LiveRequest;
  parent?: BranchParent;
  score?: number | null;
  unit: string;
  field?: LiveJob;
};

type Reference = ReturnType<typeof branchReplay>;
type ProbeProps = { page: Page; study: Reference; unit: string };
function Probe({ page, study, unit }: ProbeProps) {
  return "issue" in study ? (
    <small>{study.issue}</small>
  ) : (
    <Reading
      page={page}
      problem={study.original}
      request={study.request}
      unit={unit}
    />
  );
}

function Reading({
  page,
  problem,
  request,
  unit,
}: Pick<LiveJob, "page" | "problem" | "request"> & { unit: string }) {
  const job = useMemo(
    () => ({ page, problem, request }),
    [page, problem, request],
  );
  const read = useLiveProbe(job);
  const result = read?.reading?.result;
  if (!result) return <small>{read?.error ?? "Testing…"}</small>;
  const goal = [
    problem.space.objective,
    ...(problem.space.objectives ?? []),
  ].findIndex((g) => g.id === request.objective);
  const score = result.point.scores[goal];
  if (score == null || result.point.pass === null)
    return <small>Unresolved</small>;
  return (
    <b data-match={result.match}>
      {fmt(score)} {unit} ·{" "}
      {result.match ? "Pass" : result.point.pass ? "Miss" : "Check failed"}
    </b>
  );
}

export function changes(
  page: Page,
  original: EngineeringProblem,
  problem: EngineeringProblem,
) {
  const available = designSpaceOptions(page);
  const labels = new Map(available.inputs.map((a) => [a.id, a]));
  const lines: string[] = [];
  const before = original.space,
    after = problem.space;
  for (const v of after.variables) {
    const a = labels.get(v.id);
    if (!a) continue;
    const old = before.variables.find((b) => b.id === v.id);
    if (old && old.low === v.low && old.high === v.high) continue;
    const range = (r: typeof v) =>
      display(r.low, a) + " – " + display(r.high, a);
    lines.push(
      a.name + " · " + (old ? range(old) : "Fixed") + " → " + range(v),
    );
  }
  const matched = new Set<(typeof before.cases)[number]>();
  for (const [i, c] of after.cases.entries()) {
    const old =
      before.cases.find((o) => o.name === c.name) ??
      (before.cases.length === after.cases.length &&
      !after.cases.some((o) => o.name === before.cases[i].name)
        ? before.cases[i]
        : undefined);
    if (!old) {
      lines.push(c.name + " · Added case");
      continue;
    }
    matched.add(old);
    if (old.name !== c.name) lines.push(old.name + " → " + c.name);
    for (const id of new Set([
      ...Object.keys(c.inputs),
      ...Object.keys(old.inputs),
    ])) {
      if (c.inputs[id] === old.inputs[id]) continue;
      const a = labels.get(id);
      if (!a) continue;
      const value = (v?: number) =>
        v === undefined ? "Worksheet" : display(v, a);
      lines.push(
        c.name +
          " · " +
          a.name +
          " " +
          value(old.inputs[id]) +
          " → " +
          value(c.inputs[id]),
      );
    }
  }
  for (const c of before.cases) {
    if (!matched.has(c)) lines.push(c.name + " · Removed case");
  }
  return lines;
}

export function useBranchComparison({
  page,
  workerPage,
  problem,
  request,
  parent: source,
  score,
  field,
  unit,
}: Options) {
  const [show, toggle] = useState(true);
  // Stable requests let the field finish while the cursor moves between cells.
  const reference = useMemo(
    () => source && branchReference(page, problem, request.objective, source),
    [page, problem, request.objective, source],
  );
  const original =
    reference && "original" in reference ? reference.original : undefined;
  const differences = useMemo(
    () => (original ? changes(page, original, problem) : []),
    [original, page, problem],
  );
  const replay = useMemo(
    () => source && branchReplay(page, problem, request, source),
    [page, problem, request, source],
  );
  const scope = useMemo(
    () =>
      source && field?.field?.axes.length === 2
        ? branchField(page, problem, field.request, source, field.field)
        : undefined,
    [page, problem, field, source],
  );
  const job = useMemo(
    () =>
      scope && "original" in scope && show
        ? {
            page: workerPage,
            problem: scope.original,
            request: scope.request,
            field: scope.field,
          }
        : undefined,
    [scope, workerPage, show],
  );
  const map = useLiveField(job);
  const overlay = useMemo(() => {
    if (!map || !job || map.error) return;
    const [x, y] = job.field.axes;
    return map.cells.flatMap((c) =>
      c?.match ? [[c.inputs[x.id], c.inputs[y.id]] as [number, number]] : [],
    );
  }, [map, job]);
  if (!source || !reference || !replay) return {};
  if ("issue" in reference) return { panel: <small>{reference.issue}</small> };
  const same = !("issue" in replay) && sameJson(replay.request, source.live);
  const { live } = source;
  const limit = live.limits[live.objective];
  const panel = (
    <section className="ld-compare" aria-label="Branch comparison">
      <div className="ld-row">
        <details>
          <summary>
            Reference <Probe page={workerPage} study={reference} unit={unit} />
          </summary>
          <div className="ld-compare-info">
            <b>{reference.original.name}</b>
            <small>
              Recomputed on this worksheet ·{" "}
              {1 + reference.original.space.cases.length} cases · Stress{" "}
              {live.stress ? "on" : "off"}
              {limit !== undefined ? " · Limit " + fmt(limit) + " " + unit : ""}
            </small>
            <small>
              Current score {score == null ? "—" : fmt(score) + " " + unit}.
              Replay uses the reference cases, ranges and limits with the
              current held inputs.
              {request.free.length ? " Auto inputs are solved again." : ""}
            </small>
            {differences.map((s, i) => (
              <span key={i}>{s}</span>
            ))}
          </div>
        </details>
        {!same && (
          <span>
            Trial in reference{" "}
            <Probe page={workerPage} study={replay} unit={unit} />
          </span>
        )}
        {scope && !("issue" in scope) && (
          <button
            type="button"
            aria-label="Overlay reference matches"
            aria-pressed={show}
            onClick={() => toggle(!show)}
          >
            <i aria-hidden="true" />
            Reference matches{" "}
            {show
              ? map?.error
                ? ""
                : overlay === undefined
                  ? "…"
                  : overlay.length + " / " + map!.cells.filter(Boolean).length
              : ""}
          </button>
        )}
      </div>
      {scope &&
        show &&
        ("issue" in scope ? (
          (!("issue" in replay) || replay.issue !== scope.issue) && (
            <small>{scope.issue}</small>
          )
        ) : map?.error ? (
          <small>{map.error}</small>
        ) : (
          scope.partial && <small>Rings cover the shared ranges only.</small>
        ))}
    </section>
  );
  return { panel, overlay };
}
