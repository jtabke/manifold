import { withLiveModels } from "../liveModelClient";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Network, Workflow, X } from "lucide-react";
import type { Page } from "../document";
import type { EngineeringProblem } from "../engineeringProblems";
import {
  architectureOptions,
  type ArchitectureRequest,
  type ArchitectureRoute,
} from "../designArchitecture";
import {
  architectureSearchOptions,
  type ArchitectureMove,
  type ArchitectureSearch,
  type ArchitectureSearchOptions,
} from "../architectureSearch";
import { defaultSynthesisPlan } from "../systemSynthesis";
import { SystemSynthesis } from "./SystemSynthesis";
import type {
  SynthesisPlan,
  SynthesisResult,
  SynthesisCandidate,
} from "../systemSynthesis";
import type {
  SearchPlan,
  SearchReply,
  SearchTask,
} from "../architectureSearch.worker";
import { project } from "../worksheetProjection";
import { studyWorkerPage } from "./studyWorkerPage";
import { RouteEditor } from "./DesignArchitecture";
import { ArchitectureFrontier } from "./ArchitectureFrontier";
import "../styles/architectureSearch.css";

type Props = {
  page: Page;
  problem: EngineeringProblem;
  stale: boolean;
  unsaved: boolean;
  startStressed?: boolean;
  close: () => void;
  save: (request: ArchitectureRequest) => void;
};

function CustomMove({
  page,
  problem,
  add,
}: {
  page: Page;
  problem: string;
  add: (move: ArchitectureMove) => void;
}) {
  const { ports } = useMemo(
    () => architectureOptions(page, problem),
    [page, problem],
  );
  const [routes, set] = useState<ArchitectureRoute[]>([
    { target: "", source: "" },
  ]);
  const [name, rename] = useState("");
  return (
    <div className="ax-custom">
      <label>
        Change name
        <input
          value={name}
          placeholder="e.g. Controller and drive"
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <RouteEditor ports={ports} routes={routes} change={set} />
      <button
        className="ds-primary"
        disabled={!name.trim() || routes.some((r) => !r.target || !r.source)}
        onClick={() => add({ name: name.trim(), routes })}
      >
        Include change
      </button>
    </div>
  );
}

function Search({
  page,
  problem,
  unsaved,
  startStressed,
  save,
  options,
}: Props & { options: ArchitectureSearchOptions }) {
  const [moves, update] = useState(options.moves);
  const [editing, edit] = useState(false);
  const [excluded, exclude] = useState(new Set<ArchitectureMove>());
  const [stress, check] = useState(!!startStressed && !!options.stressCapacity);
  const capacity = stress ? (options.stressCapacity ?? 0) : options.capacity;
  const [budget, setBudget] = useState(String(Math.min(capacity, 128)));
  const [max, setMax] = useState("16");
  const [search, start] = useState<{
    request: ArchitectureSearch;
    systemNumbers?: number[];
  }>();
  const [reply, answer] = useState<SearchReply>();
  const [task, launch] = useState<SearchTask>();
  const [generating, mode] = useState(false);
  const [plan, configure] = useState<SynthesisPlan>(() =>
    defaultSynthesisPlan(options.synthesis),
  );
  const [generated, show] = useState<SynthesisResult>();
  const [choices, choose] = useState<SynthesisCandidate[]>([]);
  const [generationError, report] = useState("");
  const projection = project(page);
  const selected = moves.filter((m) => !excluded.has(m));
  const settings = useRef<HTMLFormElement>(null);
  const [panel, setPanel] = useState<"settings" | "results">("settings");
  useEffect(() => {
    if (!task) return;
    let worker: Worker | undefined;
    let current = true;
    const fail = (error: string) => {
      if (current) {
        if ("synthesis" in task) report(error);
        else answer({ error });
        launch(undefined);
      }
      worker?.terminate();
    };
    try {
      worker = withLiveModels(
        new Worker(
          new URL("../architectureSearch.worker.ts", import.meta.url),
          { type: "module" },
        ),
      );
      worker.onmessage = ({ data }: MessageEvent<SearchReply>) => {
        if (!current) return;
        if ("error" in data) return fail(data.error);
        if ("synthesis" in data) {
          show(data.synthesis);
          choose(data.synthesis.candidates);
        } else answer(data);
        if (!("completed" in data)) launch(undefined);
      };
      worker.onerror = worker.onmessageerror = () =>
        fail(
          "Could not run the search. Review the saved problem and try again.",
        );
      worker.postMessage({
        page: {
          ...studyWorkerPage(page),
          models: page.models,
          contexts: page.contexts,
          problems: [problem],
        },
        problem: problem.id,
        ...task,
      } satisfies SearchPlan);
    } catch (e) {
      fail((e as Error).message);
    }
    return () => {
      current = false;
      worker?.terminate();
    };
  }, [page, problem, task]);
  const pending = task && "search" in task;
  const preparing = !!task && "synthesis" in task;
  const result = reply && "result" in reply ? reply.result : undefined;
  if (search && result && panel === "results")
    return (
      <ArchitectureFrontier
        page={page}
        problem={problem}
        search={search.request}
        systemNumbers={search.systemNumbers}
        result={result}
        save={save}
        edit={() => setPanel("settings")}
      />
    );
  return (
    <>
      <div className={"ax-config" + (generating ? " ax-generate" : "")}>
        <div>
          <div
            className="dw-actions ds-switch ax-modes"
            role="group"
            aria-label="Architecture source"
          >
            <button
              aria-pressed={!generating}
              disabled={!!task}
              onClick={() => mode(false)}
            >
              Explore changes
            </button>
            <button
              aria-pressed={generating}
              disabled={!!task}
              onClick={() => mode(true)}
            >
              <Workflow size={15} /> Generate systems
            </button>
          </div>
          {generating ? (
            <SystemSynthesis
              page={page}
              options={options.synthesis}
              plan={plan}
              change={(next) => {
                configure(next);
                report("");
              }}
              pending={preparing}
              disabled={!!pending}
              error={generationError}
              result={generated}
              selected={choices}
              select={choose}
              edit={() => {
                show(undefined);
                choose([]);
              }}
              generate={() => {
                report("");
                launch({ synthesis: plan });
              }}
            />
          ) : (
            <>
              <h3>
                Changes to explore{" "}
                <span>
                  {selected.length} of {moves.length}
                </span>
              </h3>
              <small>
                Test these changes separately and in combination. Check their
                physical meaning. Group connections that must change together.
              </small>
              <fieldset disabled={!!pending}>
                {!!moves.length && (
                  <div className="dw-actions">
                    <button onClick={() => exclude(new Set())}>All</button>
                    <button onClick={() => exclude(new Set(moves))}>
                      None
                    </button>
                  </div>
                )}
                {moves.map((m, i) => (
                  <div key={i} className="ax-move">
                    <label>
                      <input
                        type="checkbox"
                        checked={!excluded.has(m)}
                        onChange={(e) => {
                          const next = new Set(excluded);
                          if (e.target.checked) next.delete(m);
                          else next.add(m);
                          exclude(next);
                        }}
                      />
                      {m.name}
                    </label>
                    <details>
                      <summary>
                        {m.routes.length}{" "}
                        {m.routes.length === 1 ? "connection" : "connections"}
                      </summary>
                      {m.routes.map(({ source, target }) => (
                        <div key={target}>
                          {projection.statements.get(target)?.name ?? target} ←{" "}
                          {projection.statements.get(source)?.name ?? source}
                        </div>
                      ))}
                    </details>
                  </div>
                ))}
                {!moves.length && (
                  <p>
                    No automatic matches. Place another component or connect an
                    existing worksheet quantity below.
                  </p>
                )}
                <button onClick={() => edit(!editing)}>
                  {editing ? "Cancel change" : "Add custom change"}
                </button>
                {editing && (
                  <CustomMove
                    page={page}
                    problem={problem.id}
                    add={(m) => {
                      update([...moves, m]);
                      edit(false);
                    }}
                  />
                )}
              </fieldset>
            </>
          )}
        </div>
        <section>
          <h3>{problem.name}</h3>
          <small>
            Start from {page.contexts.find((c) => c.id === page.active)?.label}.
            Use the saved goals and limits{" "}
            {problem.space.cases.length
              ? "across all " +
                (problem.space.cases.length + 1) +
                " operating cases, including nominal."
              : "at nominal conditions."}{" "}
            {generating
              ? "Optimize each proposal independently."
              : "Scenario routes use the active inputs."}
          </small>
          {unsaved && (
            <p className="ax-warning">
              This search uses the saved study. Saving a design will close the
              unsaved preview.
            </p>
          )}
          <form
            ref={settings}
            onSubmit={(e) => {
              e.preventDefault();
              if (generating && (!choices.length || preparing)) return;
              answer(undefined);
              setPanel("results");
              const request: ArchitectureSearch = {
                budget: Number(budget),
                maxArchitectures: generating ? choices.length + 1 : Number(max),
                moves: generating
                  ? choices.map(({ name, routes }) => ({ name, routes }))
                  : selected,
                ...(generating ? { independent: true } : {}),
                ...(stress ? { stress: true } : {}),
              };
              // Snapshot the reviewed numbers. Editing the next generation
              // must not relabel the previous results.
              const selectedSystems = new Set(choices);
              const systemNumbers =
                generating && generated
                  ? [
                      0,
                      ...generated.candidates.flatMap((c, i) =>
                        selectedSystems.has(c) ? [i + 1] : [],
                      ),
                    ]
                  : undefined;
              start({ request, systemNumbers });
              launch({ search: request });
            }}
          >
            <fieldset disabled={!!pending}>
              {generating ? (
                <div className="ax-ready">
                  <strong>
                    {generated
                      ? choices.length + " selected"
                      : "Optimization settings"}
                  </strong>
                  <small>
                    {choices.length
                      ? "Plus the active design for comparison."
                      : "Select proposals to compare with the active design."}
                  </small>
                </div>
              ) : (
                <>
                  <label>
                    Architecture attempts
                    <input
                      type="number"
                      min={1}
                      required
                      value={max}
                      onChange={(e) => setMax(e.target.value)}
                    />
                  </label>
                  <small>
                    Includes the active design and rejected combinations.
                  </small>
                </>
              )}
              <label>
                Adaptive samples per architecture
                <input
                  type="number"
                  min={1}
                  max={capacity}
                  required
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                />
              </label>
              <small>
                Up to {capacity} samples each, plus paired checks at promising
                inputs.
              </small>
              {problem.stress && (
                <label className="ds-check">
                  <input
                    type="checkbox"
                    disabled={!options.stressCapacity}
                    checked={stress}
                    onChange={(e) => {
                      check(e.target.checked);
                      if (
                        e.target.checked &&
                        Number(budget) > options.stressCapacity!
                      )
                        setBudget(String(options.stressCapacity));
                    }}
                  />
                  Include saved deviations
                </label>
              )}
            </fieldset>
          </form>
          {!generating && (!selected.length || Number(max) === 1) && (
            <small className="ax-warning">
              Only the active architecture will be optimized.
            </small>
          )}
          {reply && "error" in reply && <p role="alert">{reply.error}</p>}
          {pending && (
            <p role="status">
              Searching · {reply && "completed" in reply ? reply.completed : 0}{" "}
              architectures tested…
            </p>
          )}
        </section>
      </div>
      <footer className="dw-row">
        {preparing ? (
          <small role="status">Generating systems…</small>
        ) : (
          <small>Search leaves the worksheet unchanged.</small>
        )}
        <div className="dw-actions">
          {result && !preparing && (
            <button onClick={() => setPanel("results")}>
              Previous results
            </button>
          )}
          {preparing ? (
            <button onClick={() => launch(undefined)}>Cancel generation</button>
          ) : generating && !generated ? (
            <button
              className="ds-primary"
              type="submit"
              key="build"
              form="ax-synthesis"
              disabled={!plan.targets?.length}
            >
              <Workflow size={15} /> Build proposals
            </button>
          ) : pending ? (
            <button
              onClick={() => {
                launch(undefined);
                start(undefined);
                answer(undefined);
              }}
            >
              Cancel search
            </button>
          ) : (
            <button
              className="ds-primary"
              disabled={generating ? !choices.length : editing}
              onClick={() => settings.current?.requestSubmit()}
            >
              {generating ? "Optimize selected" : "Run search"}{" "}
              <ArrowRight size={15} />
            </button>
          )}
        </div>
      </footer>
    </>
  );
}

export function ArchitectureSearchDialog(props: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const setup = useMemo(() => {
    try {
      return {
        options: architectureSearchOptions(props.page, props.problem.id),
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [props.page, props.problem.id]);
  return (
    <dialog
      ref={ref}
      className="iv-dialog ds ax"
      aria-label="Search architectures"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        props.close();
      }}
    >
      <header className="dw-header">
        <Network size={19} />
        <strong>Search architectures</strong>
        <button aria-label="Close architecture search" onClick={props.close}>
          <X size={16} />
        </button>
      </header>
      {props.stale || !setup.options ? (
        <p role="alert" className="dw-notice">
          {props.stale
            ? "The worksheet changed. Reopen Design Explorer."
            : setup.error}
        </p>
      ) : (
        <Search {...props} options={setup.options} />
      )}
    </dialog>
  );
}
