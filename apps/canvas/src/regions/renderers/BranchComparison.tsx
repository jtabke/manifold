import { useMemo, useState } from "react";
import {
  branchField,
  branchReference,
  branchReplay,
  type BranchParent,
} from "../branchComparison";
import {
  branchDeltaPills,
  branchDeltas,
  branchDeltaSummary,
} from "../branchDeltas";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import { sameJson } from "../immutableJson";
import type { LiveRequest } from "../liveDesign";
import type { LiveJob } from "../liveDesign.worker";
import { fmt } from "./designFormatting";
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
  return branchDeltaSummary(page, original, problem);
}

export type EnvelopeSegment = [[number, number], [number, number]];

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
  const deltas = useMemo(
    () => (original ? branchDeltas(page, original, problem) : []),
    [original, page, problem],
  );
  const pills = useMemo(() => branchDeltaPills(deltas), [deltas]);
  const differences = useMemo(() => deltas.map((d) => d.detail), [deltas]);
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
  // Outline the parent's feasible footprint edges in axis coordinates so
  // branches show how much design room an assumption change opened up.
  const overlayEnvelope = useMemo<EnvelopeSegment[] | undefined>(() => {
    if (!map || !job || map.error) return;
    const { size, axes } = job.field;
    if (axes.length !== 2 || size < 2) return;
    const [ax, ay] = axes;
    const last = size - 1;
    const at = (a: typeof ax, k: number) =>
      a.low + (a.high - a.low) * (Math.max(0, Math.min(last, k)) / last);
    const segments: EnvelopeSegment[] = [];
    const hit = (col: number, row: number) =>
      col >= 0 &&
      col < size &&
      row >= 0 &&
      row < size &&
      !!map.cells[row * size + col]?.match;
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (!hit(col, row)) continue;
        const x0 = at(ax, col - 0.5);
        const x1 = at(ax, col + 0.5);
        const y0 = at(ay, row - 0.5);
        const y1 = at(ay, row + 0.5);
        if (!hit(col - 1, row))
          segments.push([
            [x0, y0],
            [x0, y1],
          ]);
        if (!hit(col + 1, row))
          segments.push([
            [x1, y0],
            [x1, y1],
          ]);
        if (!hit(col, row - 1))
          segments.push([
            [x0, y0],
            [x1, y0],
          ]);
        if (!hit(col, row + 1))
          segments.push([
            [x0, y1],
            [x1, y1],
          ]);
      }
    }
    return segments;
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
  return { panel, overlay, overlayEnvelope, deltas, pills, original };
}
