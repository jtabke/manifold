import { useState, useMemo } from "react";
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  Network,
  Pause,
  Play,
  Radar,
  X,
} from "lucide-react";
import type { LiveRequest } from "../liveDesign";
import type {
  LiveDiscovery,
  DiscoveryPoint,
  DiscoveryRisk,
} from "../liveDiscovery";
import type { DiscoveryReply } from "../liveDiscovery.worker";
import type { Page } from "../document";
import type {
  EngineeringProblem,
  EngineeringProblemSettings,
} from "../engineeringProblems";
import type { DiscoveryView, SavedDiscovery } from "../savedDiscovery";
import { discoveryStatus } from "../savedDiscovery";
import { designSpaceOptions } from "../designSpaceInputs";
import { architectureSearchOptions } from "../architectureSearch";
import { liveAssumptions } from "../liveAssumptions";
import { LiveAssumptions } from "./LiveAssumptions";
import { fmt, display, shown } from "./designFormatting";
import "../styles/liveFindings.css";

export type DiscoveryEditPort = (
  study: string | EngineeringProblemSettings,
  live: LiveRequest,
  edit:
    | { name: string; id?: string; view?: DiscoveryView }
    | { remove: string },
  copySystemFrom?: string,
) => void;
type Props = {
  page: Page;
  problem: EngineeringProblem;
  request: LiveRequest;
  draft: boolean;
  enabled: boolean;
  toggle: () => void;
  reply?: DiscoveryReply;
  preview: (p?: DiscoveryPoint) => void;
  load: (p: DiscoveryPoint) => void;
  replay: (entry: SavedDiscovery) => void;
  edit: DiscoveryEditPort;
  architectures: () => void;
};
export function LiveFindings(props: Props) {
  const { page, problem, draft, reply, toggle, enabled, architectures } = props;
  const result = reply && "result" in reply ? reply.result : undefined;
  const [open, expand] = useState(true);
  const [memory, manage] = useState(false);
  const options = useMemo(() => {
    if (draft || !page.models?.length) return;
    try {
      return architectureSearchOptions(page, problem.id).moves;
    } catch {
      return [];
    }
  }, [page, problem, draft]);
  const count = problem.discoveries?.length;
  const [review, reviewInputs] = useState(false);
  const omitted = useMemo(
    () => (draft ? [] : liveAssumptions(page, problem)),
    [page, problem, draft],
  );
  return (
    <section className="lf" aria-label="Design discovery">
      <div className="lf-head">
        <button
          aria-label="Discovery findings"
          aria-expanded={open}
          onClick={() => expand(!open)}
        >
          <Radar size={16} /> Discovery{" "}
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <small role="status">
          {!enabled
            ? "Paused"
            : result
              ? result.evaluations + " tested"
              : reply
                ? "Stopped"
                : "Searching…"}
        </small>
        <span style={{ flex: 1 }} />
        {omitted.length > 0 && (
          <button
            aria-pressed={review}
            onClick={() => {
              reviewInputs(!review);
              manage(false);
            }}
          >
            Other inputs · {omitted.length}
          </button>
        )}
        {options && (
          <button
            onClick={architectures}
            title="Review proposed connections and search the saved study from the active worksheet"
            aria-label="Explore architectures"
          >
            <Network size={14} /> Architectures
            {options.length ? " · " + options.length : ""}
          </button>
        )}
        <button
          aria-label="Discovery notebook"
          title="Save or replay a discovery"
          aria-pressed={memory}
          onClick={() => {
            manage(!memory);
            reviewInputs(false);
          }}
        >
          <Bookmark size={14} />
          {count || "Save"}
        </button>
        <button
          aria-label={enabled ? "Pause discovery" : "Resume discovery"}
          title={enabled ? "Pause discovery" : "Resume discovery"}
          onClick={toggle}
        >
          {enabled ? <Pause size={13} /> : <Play size={13} />}
        </button>
      </div>
      {review && (
        <LiveAssumptions
          choices={omitted}
          request={props.request}
          problem={problem}
          edit={props.edit}
        />
      )}
      {memory && <Memory {...props} close={() => manage(false)} />}
      {enabled &&
        open &&
        reply &&
        ("error" in reply ? (
          <div role="alert">{reply.error}</div>
        ) : (
          <Findings {...props} data={reply.result} />
        ))}
    </section>
  );
}

function Memory({
  page,
  problem,
  draft,
  request,
  replay,
  edit,
  close,
}: Props & { close: () => void }) {
  const [name, rename] = useState("");
  const [studyName, renameStudy] = useState(problem.name);
  const [error, report] = useState("");
  const entries = useMemo(
    () =>
      problem.discoveries?.map((entry) => ({
        ...entry,
        ...discoveryStatus(page, problem, entry),
      })),
    [page, problem],
  );
  function change(action: Parameters<DiscoveryEditPort>[2]) {
    try {
      edit(
        draft
          ? { name: studyName, space: problem.space, limits: request.limits }
          : problem.id,
        request,
        action,
      );
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <div className="lf-memory">
      <small>
        Save this search to rerun on the worksheet. Results are recalculated
        each time.
      </small>
      <form
        className="ld-row"
        onSubmit={(e) => {
          e.preventDefault();
          change({ name });
        }}
      >
        {draft && (
          <input
            aria-label="Discovery study name"
            placeholder="Study name"
            value={studyName}
            maxLength={160}
            onChange={(e) => renameStudy(e.target.value)}
          />
        )}
        <input
          aria-label="Discovery name"
          placeholder="Discovery name"
          maxLength={160}
          value={name}
          onChange={(e) => rename(e.target.value)}
        />
        <button
          className="ld-save"
          disabled={!name.trim() || (draft && !studyName.trim())}
        >
          {draft ? "Save study and discovery" : "Save discovery"}
        </button>
      </form>
      {error && <div role="alert">{error}</div>}
      {entries?.map((item) => (
        <div key={item.id} className="ld-row">
          <strong>{item.name}</strong>
          <small>{item.issue ?? "Ready"}</small>
          <button
            disabled={item.status === "unavailable"}
            onClick={() => {
              replay(item);
              close();
            }}
          >
            Rerun
          </button>
          <button
            onClick={() => change({ name: item.name, id: item.id })}
            title="Replace this saved request with current controls"
          >
            Update
          </button>
          <button
            aria-label={"Remove " + item.name}
            onClick={() => change({ remove: item.id })}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

function Findings({
  data,
  page,
  request,
  problem,
  load,
  preview,
}: Props & { data: LiveDiscovery }) {
  const { current, risks, improvements } = data;
  const [tab, choose] = useState(risks.length ? "risks" : "better");
  const [more, show] = useState(false);
  const axes = useMemo(() => designSpaceOptions(page), [page]);
  const vars = new Map(axes.inputs.map((v) => [v.id, v]));
  const goals = [problem.space.objective, ...(problem.space.objectives ?? [])];
  const goal = axes.outputs.find((g) => g.id === request.objective)!;
  const names = (ids: string[]) =>
    ids
      .map(
        (id) =>
          vars.get(id)?.name ??
          axes.outputs.find((g) => g.id === id)?.name ??
          axes.requirements.find((c) => c.id === id)?.text ??
          id,
      )
      .join(", ");
  const value = (id: string, p: DiscoveryPoint) =>
    display(p.inputs[id], vars.get(id)!).trim();
  function scoreText(score: number | null, id: string) {
    const target = request.limits[id];
    if (
      score !== null &&
      target !== undefined &&
      score !== target &&
      fmt(score) === fmt(target)
    )
      return (score < target ? "< " : "> ") + fmt(target);
    return fmt(score);
  }
  function precise(id: string, p: DiscoveryPoint) {
    const a = vars.get(id)!;
    return (shown(p.inputs[id], a) + " " + a.unit).trim();
  }
  const outcome = (p: DiscoveryPoint) =>
    p.pass === null
      ? "Unresolved"
      : !p.pass
        ? "Failed checks"
        : !p.match
          ? "Misses limits"
          : Object.keys(request.limits).length
            ? "Meets limits"
            : "Checks pass";
  const caseName = (p: DiscoveryPoint) =>
    p.caseIndex == null
      ? ""
      : p.caseIndex === 0
        ? "Nominal"
        : problem.space.cases[p.caseIndex - 1]?.name;
  const rows =
    tab === "risks"
      ? risks.map((r) => ({ p: r.outside, risk: r }))
      : improvements.map((p) => ({ p, risk: undefined }));
  const reasons = [...current.failed, ...current.missed];
  function item(p: DiscoveryPoint, index: number, risk?: DiscoveryRisk) {
    const ids = risk ? [risk.id] : p.changed;
    const axis = ids[0];
    const delta = axis
      ? vars.get(axis)!.name +
        " " +
        value(axis, current) +
        " → " +
        value(axis, p)
      : "Trial";
    const label =
      ids.length > 1 ? delta + " + " + (ids.length - 1) + " more" : delta;
    const cause = [...p.failed, ...p.missed];
    return (
      <details
        className="lf-item"
        key={tab + index}
        onMouseLeave={() => preview()}
        onBlur={() => preview()}
      >
        <summary onMouseEnter={() => preview(p)} onFocus={() => preview(p)}>
          <ChevronRight size={13} />
          <span
            title={ids
              .map((id) => vars.get(id)!.name + " " + precise(id, p))
              .join(", ")}
          >
            {label}
          </span>
          {risk && (
            <small>
              <i className="lf-distance" aria-hidden="true">
                <i style={{ width: 100 * risk.distance + "%" }} />
              </i>
              {Number((100 * risk.distance).toPrecision(3))}% of range
            </small>
          )}
          <b data-ok={p.match} title={String(p.score ?? "")}>
            {!p.match && "Miss · "}
            {scoreText(p.score, goal.id)} {goal.unit}
          </b>
        </summary>
        <div className="lf-evidence">
          <div>
            <b data-ok={p.match}>{outcome(p)}</b>{" "}
            {cause.length > 0 && " · " + names(cause)}
          </div>
          {risk && (
            <div>
              Tested match at {precise(risk.id, risk.inside)}. Miss at{" "}
              {precise(risk.id, p)} with other inputs held.{" "}
              <button
                type="button"
                onFocus={() => preview(risk.inside)}
                onMouseEnter={() => preview(risk.inside)}
                onClick={() => load(risk.inside)}
              >
                Explore match
              </button>
            </div>
          )}
          {p.changed.map((id) => (
            <div className="lf-change" key={id}>
              <span>{vars.get(id)!.name}</span>
              <span>
                {value(id, current)} → {value(id, p)}
              </span>
            </div>
          ))}
          {goals.map((g, i) => (
            <div className="lf-change" key={g.id}>
              <span>
                {names([g.id])}
                {g.mode === "target" ? " error" : ""}
              </span>
              <span>
                {scoreText(current.scores[i], g.id)} →{" "}
                {scoreText(p.scores[i], g.id)}{" "}
                {axes.outputs.find((a) => a.id === g.id)?.unit}
              </span>
            </div>
          ))}
          <div className="ld-row">
            <small>
              {caseName(p)}{" "}
              {p.variation &&
                p.variation.kind !== "baseline" &&
                " · " + p.variation.kind + " " + p.variation.index}
            </small>
            <button
              onMouseEnter={() => preview(p)}
              onFocus={() => preview(p)}
              onClick={() => load(p)}
            >
              Explore point
            </button>
          </div>
          {risk?.rebalanced && (
            <div className="ld-row">
              <small>
                After rebalancing · {fmt(risk.rebalanced.score)} ·{" "}
                {outcome(risk.rebalanced)}
              </small>
              <button
                onFocus={() => preview(risk.rebalanced)}
                onMouseEnter={() => preview(risk.rebalanced)}
                onClick={() => load(risk.rebalanced!)}
              >
                Explore rebalance
              </button>
            </div>
          )}
        </div>
      </details>
    );
  }
  return (
    <>
      {reasons.length > 0 && (
        <div className="lf-blocker">Current miss · {names(reasons)}</div>
      )}
      <div className="ld-row lf-tabs">
        <button
          aria-pressed={tab === "better"}
          onClick={() => {
            choose("better");
            show(false);
          }}
        >
          Improvements · {improvements.length}
        </button>
        <button
          aria-pressed={tab === "risks"}
          onClick={() => {
            choose("risks");
            show(false);
          }}
        >
          What to verify · {risks.length}
        </button>
        <small>
          {goal.name}{" "}
          {goals.find((g) => g.id === goal.id)?.mode === "target"
            ? "error"
            : ""}{" "}
          · {fmt(current.score)} {goal.unit}
        </small>
      </div>
      {!rows.length && (
        <small>
          {tab === "risks"
            ? current.match
              ? "No isolated miss found in the tested ranges."
              : "Start from a match to test where the decision changes."
            : "No better passing point in this sample."}
        </small>
      )}
      {rows
        .slice(0, more ? undefined : 2)
        .map(({ p, risk }, i) => item(p, i, risk))}
      <div className="ld-row lf-note">
        {rows.length > 2 && (
          <button onClick={() => show(!more)}>
            {more ? "Show fewer" : "Show " + (rows.length - 2) + " more"}
          </button>
        )}
        <details>
          <summary>
            Search evidence · {data.tested.length} of{" "}
            {problem.space.variables.length} inputs probed
          </summary>
          <small>
            {data.evaluations} of {data.budget} evaluations ·{" "}
            {data.currentEvaluations} for the starting point · {data.unresolved}{" "}
            unresolved probes · {1 + problem.space.cases.length} operating cases
            {request.stress &&
              problem.stress &&
              " · " +
                problem.stress.samples +
                " draws · seed " +
                problem.stress.seed +
                (problem.stress.corners ? " · corners included" : "")}
            .{" "}
            {data.untested.length > 0 &&
              "No isolated probe for " + names(data.untested) + ". "}
            Discovery tests changes to held and Auto inputs within their ranges.
            Verification ranks observed misses by movement across the input
            range. These samples estimate sensitivity, not probability or a
            guaranteed boundary. Explore a point to hold its tested values.
          </small>
        </details>
      </div>
    </>
  );
}
