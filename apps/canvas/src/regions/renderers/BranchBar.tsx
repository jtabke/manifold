import { sameJson } from "../immutableJson";
import { useMemo, useState } from "react";
import {
  MessageSquarePlus,
  Pencil,
  GitBranchPlus,
  Route,
  SlidersHorizontal,
  Check,
} from "lucide-react";
import {
  branchContext,
  branchFamily,
  type BranchLocation,
} from "../liveBranches";
import {
  discoveryStatus,
  type DiscoveryView,
  type SavedDiscovery,
} from "../savedDiscovery";
import type { EngineeringProblem } from "../engineeringProblems";
import type { LiveRequest } from "../liveDesign";
import type { Page } from "../document";
import type { DesignPoint } from "../designSpace";
import { designSpaceOptions } from "../designSpaceInputs";
import { understandSystem } from "../systemUnderstanding";
import { fmt, display } from "./designFormatting";
import { BranchRuns } from "./BranchRuns";
import "../styles/branchBar.css";

export type Scope = "Design" | "System" | "Mission" | "Compare";
type Props = {
  page: Page;
  problem: EngineeringProblem;
  entry?: SavedDiscovery;
  request: LiveRequest;
  scope: Scope;
  point?: DesignPoint;
  navigate: (location: BranchLocation) => void;
};
type Actions = {
  view: DiscoveryView;
  draft: boolean;
  visit: (s: Scope) => void;
  run: (fn: () => void) => void;
  fork: () => void;
  ask: () => void;
  update: (name: string) => void;
  review: boolean;
  assumptions: () => void;
  architectures: () => void;
};

export function BranchBar({
  page,
  problem,
  entry,
  request,
  view,
  draft,
  scope,
  visit,
  point,
  navigate,
  run,
  fork,
  ask,
  update,
  assumptions,
  review,
  architectures,
}: Props & Actions) {
  const [editing, edit] = useState(false);
  const [name, rename] = useState(entry?.name ?? "");
  const choices = useMemo(
    () =>
      branchFamily(page, problem).map(({ study, entry: d }) => ({
        study,
        d,
        ...discoveryStatus(page, study, d),
      })),
    [page, problem],
  );
  const parent = view.parent;
  const parentStudy = page.problems?.find((p) => p.id === parent?.problem);
  const current = choices.find((c) => c.d.id === entry?.id);
  const changed =
    entry &&
    (entry.name !== name.trim() ||
      !sameJson(entry.live, request) ||
      !sameJson(
        view,
        entry.view ?? {
          focus: {},
          order: problem.space.variables.map((v) => v.id),
        },
      ));
  const options = useMemo(() => designSpaceOptions(page), [page]);
  const i = [
    problem.space.objective,
    ...(problem.space.objectives ?? []),
  ].findIndex((g) => g.id === request.objective);
  const { bounds, cases } = branchContext(
    page,
    problem,
    request,
    point?.inputs,
    point?.worstCases[i],
  );
  const limiting = cases.find((c) => c.limiting);
  const drivers = new Set([
    ...(limiting?.inputs ?? []),
    ...bounds.map((b) => b.id),
  ]);
  const describe = Array.from(
    drivers,
    (id) => options.inputs.find((a) => a.id === id)?.name,
  ).join(", ");
  return (
    <div className="lb">
      <div className="ld-row">
        {!draft && choices.length > 0 && (
          <select
            aria-label="Switch branch"
            value={entry?.id ?? ""}
            onChange={(e) => {
              const c = choices.find((c) => c.d.id === e.target.value);
              navigate({ problem: c?.study.id ?? problem.id, entry: c?.d.id });
            }}
          >
            <option value="">Working design</option>
            {choices.map((c) => (
              <option
                key={c.d.id}
                value={c.d.id}
                disabled={c.status !== "ready"}
              >
                {c.study.id !== problem.id ? c.study.name + " / " : ""}
                {c.d.name}
                {c.status !== "ready" ? " · " + c.status : ""}
              </option>
            ))}
          </select>
        )}
        {entry && (
          <button
            title="Rename branch"
            aria-label="Rename branch"
            aria-pressed={editing}
            onClick={() => {
              edit(!editing);
              rename(entry.name);
            }}
          >
            <Pencil size={13} />
          </button>
        )}
        {parentStudy && (
          <button
            title={"Return to " + parentStudy.name}
            aria-label="Return to source branch"
            onClick={() =>
              navigate({ problem: parentStudy.id, entry: parent?.entry })
            }
          >
            ← Source
          </button>
        )}
        <button
          onClick={() => run(fork)}
          title="Save a new branch with the current view, inputs and search settings"
        >
          <GitBranchPlus size={14} /> Branch
        </button>
        {!draft && (
          <button
            onClick={assumptions}
            aria-pressed={review && scope === "Design"}
          >
            <SlidersHorizontal size={14} /> Assumptions
          </button>
        )}
        <button
          onClick={ask}
          aria-label="Ask agent to explore branches"
          title="Draft a question about other assumptions"
        >
          <MessageSquarePlus size={15} />
        </button>
        <select
          aria-label="Exploration level"
          value={scope}
          onChange={(e) => visit(e.target.value as Scope)}
        >
          <option>Design</option>
          {!draft && <option>System</option>}
          <option>Mission</option>
          {choices.length > 0 && <option>Compare</option>}
        </select>
      </div>
      {entry && (editing || changed) && (
        <div className="ld-row lb-current">
          {editing && (
            <input
              aria-label="Branch name"
              value={name}
              maxLength={160}
              onChange={(e) => rename(e.target.value)}
            />
          )}
          <small>{changed ? "Local changes" : "Saved"}</small>
          <button
            disabled={!name.trim() || !changed}
            onClick={() => run(() => update(name.trim()))}
            aria-label="Update branch"
          >
            <Check size={13} />
            Update
          </button>
        </div>
      )}
      {current?.issue && <small>{current.issue}</small>}
      {!draft && scope === "Design" && !review && !!drivers.size && (
        <button
          className="lb-hint"
          title={describe}
          aria-label="Review search boundaries"
          onClick={assumptions}
        >
          <Route size={13} />
          <span>
            {[
              bounds.length ? bounds.length + " at bounds" : "",
              limiting ? "Worst case · " + limiting.name : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <small>{describe}</small>
        </button>
      )}
      {scope === "System" && !!page.models?.length && (
        <button onClick={architectures}>Compare architectures ↗</button>
      )}
    </div>
  );
}

export function ScopePanel({
  page,
  problem,
  request,
  scope,
  point,
  navigate,
  workerPage,
  change,
}: Props & { workerPage: Page; change: (id: string) => void }) {
  const options = useMemo(() => designSpaceOptions(page), [page]);
  if (scope === "Compare")
    return <BranchRuns {...{ page, problem, navigate, workerPage }} />;
  if (scope === "System")
    return <System {...{ page, problem, change, request }} />;
  const goals = [problem.space.objective, ...(problem.space.objectives ?? [])];
  return (
    <section className="lb-scope" aria-label="Mission overview">
      <strong>Goals across {problem.space.cases.length + 1} cases</strong>
      {goals.map((g, i) => (
        <div className="ld-row" key={g.id}>
          <span>
            {options.outputs.find((o) => o.id === g.id)?.name}{" "}
            {g.mode === "target" ? "error" : g.mode}
          </span>
          <b>
            {fmt(point?.scores[i] ?? null)}{" "}
            {options.outputs.find((o) => o.id === g.id)?.unit}
          </b>
          <small>
            {request.limits[g.id] !== undefined
              ? (g.mode === "max" ? "≥ " : "≤ ") + fmt(request.limits[g.id])
              : "No limit"}
          </small>
        </div>
      ))}
      <small>
        {request.stress ? "Includes saved deviations" : "Deviations off"} ·
        Expand a case to trace its inputs and checks.
      </small>
      {point?.cases.map((c, j) => (
        <details
          key={j}
          open={
            point.worstCases[
              goals.findIndex((g) => g.id === request.objective)
            ] === j
          }
        >
          <summary>
            {c.name} ·{" "}
            {c.pass === null
              ? "Unresolved"
              : c.pass
                ? "Checks pass"
                : "Check failed"}
          </summary>
          {j > 0 &&
            Object.entries(problem.space.cases[j - 1].inputs).map(
              ([id, value]) => {
                const a = options.inputs.find((x) => x.id === id);
                return (
                  a && (
                    <button key={id} onClick={() => change(id)}>
                      {a.name} · {display(value, a)} ↗
                    </button>
                  )
                );
              },
            )}
          {c.checks.map((ch) => (
            <div key={ch.id} className="ld-row">
              <span>
                {options.requirements.find((r) => r.id === ch.id)?.text}
              </span>
              <small>
                {ch.pass == null ? "Unresolved" : ch.pass ? "Pass" : "Fail"}
              </small>
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}

function System({
  page,
  problem,
  request,
  change,
}: Pick<Props, "page" | "problem" | "request"> & {
  change: (id: string) => void;
}) {
  const graph = useMemo(() => {
    try {
      return understandSystem(page, problem.id, true);
    } catch (e) {
      return (e as Error).message;
    }
  }, [page, problem]);
  const [stack, trace] = useState([request.objective]);
  if (typeof graph === "string") return <p role="alert">{graph}</p>;
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const current = nodes.get(stack.at(-1)!);
  if (!current) return <small>Choose a connected goal to trace.</small>;
  const links = (ids: string[]) =>
    ids.map((id) => {
      const n = nodes.get(id);
      return (
        n && (
          <button key={id} onClick={() => trace([...stack, id])}>
            {n.name} <small>{n.reading}</small>
          </button>
        )
      );
    });
  return (
    <section aria-label="System dependencies" className="lb-scope">
      <div className="ld-row">
        <button
          disabled={stack.length === 1}
          onClick={() => trace(stack.slice(0, -1))}
        >
          ← Back
        </button>
        <strong>{current.model?.name ?? current.name}</strong>
        <small>Worksheet values · {current.roles.join(" · ")}</small>
      </div>
      <code>{current.text}</code>
      {current.axis && (
        <button className="ld-save" onClick={() => change(current.id)}>
          {current.roles.includes("variable")
            ? "Show on map"
            : "Review assumption"}
        </button>
      )}
      {!!current.inputs.length && (
        <div className="ld-row">
          <small>Inputs</small>
          {links(current.inputs)}
        </div>
      )}
      {!!current.consumers.length && (
        <div className="ld-row">
          <small>Drives</small>
          {links(current.consumers)}
        </div>
      )}
      <strong>Calculation groups</strong>
      <div className="ld-row">{links(graph.groups.map((g) => g.output))}</div>
      <strong>Upstream drivers</strong>
      <div className="ld-row">
        {links(
          graph.nodes
            .filter((n) => n.axis && n.impact.includes(request.objective))
            .map((n) => n.id),
        )}
      </div>
    </section>
  );
}
