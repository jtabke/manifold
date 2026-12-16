import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChartNoAxesCombined,
  GitCompareArrows,
  Network,
  Workflow,
  Copy,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { Page } from "../document";
import type { EngineeringProblemSettings } from "../engineeringProblems";
import {
  designSpaceOptions,
  evaluateDesignSpace,
  type DesignSpace,
} from "../designSpace";
import { designProblem } from "../designExplorer";
import { adaptiveCapacity, evaluateAdaptiveDesign } from "../adaptiveDesign";
import { suggestDesignSpace } from "../designSpaceStudy";
import { designPlotHost, suggestWorksheetSpace } from "../designExplorerSetup";
import { designGridIssue } from "../designSpaceInputs";
import { DesignArchitecture } from "./DesignArchitecture";
import type { ArchitectureRequest } from "../designArchitecture";
import { systemGraph, type SystemSpec } from "../systemGraph";
import { SystemGraphDialog } from "./SystemGraphDialog";
import { ArchitectureSearchDialog } from "./ArchitectureSearchDialog";
import { ProblemBaseline } from "./ProblemBaseline";
import { DesignImprovements } from "./DesignImprovements";
import { applyDesignChange } from "../designImprovements";
import { expandLever } from "../designLevers";
import { RobustDesignSetup } from "./RobustDesignSetup";
import { useRobustDesign } from "./robustDesignWork";
import type { DesignStress } from "../designStress";
import { DesignSetup } from "./DesignSetup";
import { ExplorerResults } from "./ExplorerResults";
import "../styles/designWorkbench.css";

type Action =
  | {
      kind: "problem";
      settings: EngineeringProblemSettings;
      copySystemFrom?: string;
      design?: string;
      stress?: boolean;
      inputs?: Record<string, number>;
    }
  | { kind: "system"; problem: string; spec: SystemSpec }
  | ({ kind: "architecture" } & ArchitectureRequest)
  | { kind: "remove"; id: string }
  | {
      kind: "plot";
      target: string | { output: string; input: string };
      space: DesignSpace;
      design?: string;
    };
type Props = {
  page: Page;
  live: (id: string) => void;
  source?: string;
  selection: string[];
  stale: boolean;
  commit: (action: Action) => void;
  close: () => void;
};
type Options = ReturnType<typeof designSpaceOptions>;
type Preview = "grid" | "current" | { budget: number; stress?: DesignStress };

export function DesignExplorer(props: Props) {
  const { page, source, selection, close } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const options = useMemo(() => designSpaceOptions(page), [page]);
  const [id, setId] = useState(() =>
    selection.length > 1
      ? ""
      : (page.plots.find((p) => p.id === source)?.id ??
        page.problems?.[0]?.id ??
        page.plots.find((p) => p.study?.space)?.id ??
        page.plots[0]?.id ??
        ""),
  );
  const [dirty, mark] = useState(false);
  const [switchTo, request] = useState<string>();
  const choose = (next: string) => {
    setId(next);
    mark(false);
    request(undefined);
  };
  const switchStudy = (next: string) => (dirty ? request(next) : choose(next));
  const name = (id: string) =>
    options.outputs.find((o) => o.id === id)?.name ?? "Unresolved";
  return (
    <dialog
      className="iv-dialog dw"
      ref={dialog}
      aria-label="Design Explorer"
      data-canvas-controls=""
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.stopPropagation()}
    >
      <header className="dw-header">
        <ChartNoAxesCombined size={21} />
        <strong>Design Explorer</strong>
        {(!!page.plots.length || !!page.problems?.length) && (
          <select
            aria-label="Design study"
            value={id}
            onChange={(e) => switchStudy(e.target.value)}
          >
            <option value="">New problem</option>
            {!!page.problems?.length && (
              <optgroup label="Engineering problems">
                {page.problems.map((problem) => (
                  <option key={problem.id} value={problem.id}>
                    {problem.name}
                  </option>
                ))}
              </optgroup>
            )}
            {!!page.plots.length && (
              <optgroup label="Response plots">
                {page.plots.map((p, i) => (
                  <option key={p.id} value={p.id}>
                    {p.study?.space ? "Study" : "Plot"} {i + 1} ·{" "}
                    {name(p.output)} / {name(p.input)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
        {page.problems?.some((p) => p.id === id) && !dirty && !props.stale && (
          <button
            onClick={() => props.live(id)}
            title="Explore this study on the canvas"
          >
            Live design
          </button>
        )}
        {id && (
          <button
            title="New problem"
            aria-label="New problem"
            onClick={() => switchStudy("")}
          >
            <Plus size={16} />
          </button>
        )}
        <button aria-label="Close Design Explorer" onClick={close}>
          <X size={17} />
        </button>
      </header>
      {switchTo !== undefined && (
        <div role="alert" className="dw-row dw-notice">
          Discard this preview and switch studies?
          <button onClick={() => choose(switchTo)}>Discard and switch</button>
          <button onClick={() => request(undefined)}>Stay</button>
        </div>
      )}
      {props.stale && (
        <div role="alert" className="dw-notice">
          The worksheet changed. Reopen Design Explorer to use the latest
          values.
        </div>
      )}
      <Study
        key={id}
        {...props}
        options={options}
        id={id}
        mark={() => mark(true)}
      />
    </dialog>
  );
}

function Study({
  page,
  source,
  selection,
  options,
  id,
  mark,
  commit,
  close,
  stale,
}: Props & { options: Options; id: string; mark: () => void }) {
  const plot = page.plots.find((p) => p.id === id);
  const saved = page.problems?.find((p) => p.id === id);
  const systemIssues = useMemo(
    () => (saved?.system ? systemGraph(page, saved.id).issues : []),
    [page, saved],
  );
  const [space, setSpace] = useState(saved?.space ?? plot?.study?.space);
  const [limits, setLimits] = useState(saved?.limits ?? {});
  const [preview, setPreview] = useState<Preview>("grid");
  const [stress, setStress] = useState(saved?.stress);
  const [configuration, configure] = useState<DesignSpace>();
  const [editing, edit] = useState<DesignSpace>();
  const [architecture, showArchitecture] = useState<
    "compare" | "search" | "system"
  >();
  const [improving, improve] = useState<DesignSpace>();
  const active = typeof preview === "object" ? preview.stress : undefined;
  const budget = typeof preview === "object" ? preview.budget : undefined;
  const work = useRobustDesign(page, space, stale ? undefined : active, budget);
  const problemError = work && "error" in work ? work.error : undefined;
  const robustResult = work && "result" in work ? work.result : undefined;
  const pending =
    !!active && !problemError && robustResult?.adaptive.budget !== budget;
  const [error, report] = useState("");
  const [mode, choose] = useState<"normal" | "copy" | "rename" | "remove">(
    "normal",
  );
  const [name, rename] = useState(saved?.name ?? "");
  const [original, restore] = useState<{
    space: DesignSpace;
    stress: typeof stress;
    limits: typeof limits;
    name: string;
    mode: typeof mode;
    preview: Preview;
  }>();
  const [revision, revise] = useState(0);
  const [start] = useState(() => {
    if (plot) {
      try {
        const suggested = suggestDesignSpace(page, plot);
        if (suggested) return suggested;
      } catch {
        /* A stale plot can still host a new worksheet search. */
      }
    }
    return suggestWorksheetSpace(
      page,
      options,
      selection.length > 1 ? selection : source,
    );
  });
  const calculation = useMemo(() => {
    if (!space) return;
    try {
      const problem = designProblem(page, space);
      const issue = designGridIssue(space);
      if (typeof preview === "object") {
        const samples = preview.stress
          ? robustResult
          : evaluateAdaptiveDesign(page, space, preview.budget);
        return { problem, issue, result: samples, adaptive: samples?.adaptive };
      }
      const result =
        issue || preview === "current"
          ? undefined
          : evaluateDesignSpace(page, space);
      return { problem, issue, result };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [space, page, preview, robustResult]);
  const host = useMemo(
    () => (!id && space ? designPlotHost(page, space) : undefined),
    [page, id, space],
  );
  const asProblem = !plot || mode === "copy";
  const suggestedName = (draft = space) => {
    const goal = draft?.objective.id ?? start?.objective.id;
    const base = (
      saved?.name
        ? saved.name + " copy"
        : (options.outputs.find((o) => o.id === goal)?.name ?? "Design") +
          " study"
    ).slice(0, 150);
    const names = new Set(page.problems?.map((p) => p.name.toLowerCase()));
    let next = base;
    for (let i = 2; names.has(next.toLowerCase()); i++) next = base + " " + i;
    return next;
  };
  const submit = (action: Action) => {
    try {
      commit(action);
      close();
    } catch (e) {
      report((e as Error).message);
    }
  };
  // A threshold only keeps its meaning while the same score is in use.
  const retainedLimits = (s: DesignSpace) => {
    const goals = [s.objective, ...(s.objectives ?? [])];
    return Object.fromEntries(
      Object.entries(limits).filter(([key]) => {
        const before = calculation?.problem?.goals.find((g) => g.id === key);
        return (
          before &&
          goals.some(
            (g) =>
              g.id === key &&
              g.mode === before.mode &&
              g.target === before.target,
          )
        );
      }),
    );
  };
  const run = (s: DesignSpace, next: Preview = "grid") => {
    mark();
    report("");
    setLimits(retainedLimits(s));
    setSpace(s);
    setPreview(next);
    edit(undefined);
  };
  const sample = (s: DesignSpace) =>
    run(s, { budget: Math.min(128, adaptiveCapacity(s)) });
  const save = (
    s: DesignSpace,
    design?: string,
    inputs?: Record<string, number>,
  ) => {
    if (!asProblem)
      return submit({ kind: "plot", target: id, space: s, design });
    const title = name.trim() || (!id ? suggestedName(s) : "");
    if (!title) {
      report("Enter a problem name.");
      return;
    }
    submit({
      kind: "problem",
      ...(saved?.system && mode === "copy" ? { copySystemFrom: saved.id } : {}),
      settings: {
        ...(saved && mode !== "copy" ? { id: saved.id } : {}),
        name: title,
        space: s,
        limits: retainedLimits(s),
        ...(stress ? { stress } : {}),
      },
      design,
      inputs,
      ...(active && inputs ? { stress: true } : {}),
    });
  };
  const architectureDialog =
    saved && architecture
      ? {
          page,
          problem: saved,
          stale,
          unsaved:
            saved.space !== space ||
            (saved.limits !== limits &&
              (!!saved.limits || !!Object.keys(limits).length)) ||
            stress !== saved.stress,
          close: () => showArchitecture(undefined),
        }
      : undefined;
  const saveArchitecture = (request: ArchitectureRequest) => {
    commit({ kind: "architecture", ...request });
    close();
  };
  const disabled = stale || mode === "remove" || pending;
  const setup = editing ?? calculation?.problem?.space ?? start;
  const form = !!editing || !calculation?.problem;
  return (
    <>
      <div className="dw-problem">
        {mode === "remove" && saved ? (
          <>
            <span>
              Remove “{saved.name}”
              {saved.investigations?.length
                ? " and its " +
                  saved.investigations.length +
                  " saved investigations"
                : ""}
              ? Worksheet equations and saved designs stay.
            </span>
            <button
              disabled={stale}
              onClick={() => submit({ kind: "remove", id })}
            >
              Confirm removal
            </button>
          </>
        ) : (
          <>
            {(!id || mode === "copy" || mode === "rename") && (
              <label>
                Problem name
                <input
                  aria-label="Problem name"
                  maxLength={160}
                  placeholder={suggestedName()}
                  value={name}
                  onChange={(e) => {
                    rename(e.target.value);
                    mark();
                    report("");
                  }}
                />
              </label>
            )}
            {mode === "normal" && saved && (
              <button
                disabled={disabled}
                onClick={() => showArchitecture("system")}
              >
                <Workflow size={14} /> System graph
              </button>
            )}
            {mode === "normal" && saved && !form && !!page.models?.length && (
              <>
                <button
                  disabled={disabled}
                  onClick={() => showArchitecture("search")}
                >
                  <Network size={14} /> Search architectures
                </button>
                <button
                  disabled={disabled}
                  onClick={() => showArchitecture("compare")}
                >
                  <GitCompareArrows size={14} /> Compare architectures
                </button>
              </>
            )}
            {mode === "normal" && saved && (
              <button onClick={() => choose("rename")}>
                <Pencil size={13} />
                Rename
              </button>
            )}
            {mode === "normal" && id && !form && (
              <button
                onClick={() => {
                  rename(suggestedName());
                  choose("copy");
                }}
              >
                <Copy size={14} />
                {saved ? "Save a copy" : "Save as problem"}
              </button>
            )}
            {mode === "normal" && saved && (
              <button disabled={stale} onClick={() => choose("remove")}>
                <Trash2 size={13} />
                Remove
              </button>
            )}
            <small>
              {original
                ? "What-if copy · The source problem stays unchanged."
                : asProblem && stress && !active
                  ? "Deviations configured · Run robust search to include them."
                  : calculation?.adaptive && !form
                    ? "Adaptive samples are temporary. Keep a design to save its inputs."
                    : mode === "copy"
                      ? "Save the current setup and filters independently."
                      : plot
                        ? "Plot study · Save as a problem to remember filters."
                        : "Saved problems include filters, cases and references."}
            </small>
          </>
        )}
        {mode !== "normal" && (
          <button
            onClick={() => {
              if (original) {
                rename(original.name);
                setSpace(original.space);
                setLimits(original.limits);
                setStress(original.stress);
                setPreview(original.preview);
                choose(original.mode);
                revise((n) => n + 1);
                edit(undefined);
                restore(undefined);
                report("");
                return;
              }
              rename(saved?.name ?? "");
              if (plot) {
                setPreview("grid");
                setStress(undefined);
              }
              choose("normal");
              report("");
            }}
          >
            {original ? "Back to original" : "Cancel"}
          </button>
        )}
      </div>
      {!!systemIssues.length && (
        <div className="dw-notice" role="status">
          System graph · {systemIssues.join(" ")} Worksheet scores below still
          describe the current equations.
        </div>
      )}
      {error && (
        <div className="dw-notice" role="alert">
          {error}
        </div>
      )}
      {form ? (
        <div className="dw-setup ds" onChange={mark}>
          <h2>Define the design problem</h2>
          {calculation?.error && (
            <p role="alert">
              {calculation.error} Review the suggested replacement below.
            </p>
          )}
          {setup ? (
            <>
              <p>
                {selection.length > 1 && !id
                  ? "Review the suggested roles for your selection. "
                  : ""}
                Search a preview of the current worksheet. Save when ready.
              </p>
              <DesignSetup
                page={page}
                options={options}
                initial={setup}
                run={run}
                sample={asProblem ? sample : undefined}
                robust={asProblem ? configure : undefined}
                checkCurrent={asProblem ? (s) => run(s, "current") : undefined}
                saveProblem={
                  asProblem && !disabled ? (s) => save(s) : undefined
                }
                cancel={() =>
                  calculation?.problem ? edit(undefined) : close()
                }
              />
            </>
          ) : (
            <p>
              Add an editable input to the worksheet first. For example, enter{" "}
              <code>length = 2 m</code> and <code>area = length^2</code> in
              separate regions.
            </p>
          )}
        </div>
      ) : active && !calculation.result ? (
        <div className="dw-setup ds">
          <h2>Robust search</h2>
          {problemError ? (
            <p role="alert">{problemError}</p>
          ) : (
            !stale && (
              <p role="status">
                Testing up to {budget} designs across {active.samples} draws
                {active.corners ? " and all corners" : ""} per case…
              </p>
            )
          )}
          <div className="dw-actions">
            {problemError && (
              <button onClick={() => configure(calculation.problem.space)}>
                Edit deviations
              </button>
            )}
            <button onClick={() => setPreview("current")}>
              {problemError || stale
                ? "Back to current design"
                : "Cancel search"}
            </button>
          </div>
        </div>
      ) : !calculation.result ? (
        <ProblemBaseline
          page={page}
          problem={calculation.problem}
          issue={calculation.issue}
          stale={disabled}
          edit={() => edit(calculation.problem.space)}
          search={() => setPreview("grid")}
          sample={() => sample(calculation.problem.space)}
          robust={
            asProblem ? () => configure(calculation.problem.space) : undefined
          }
          save={() => save(calculation.problem.space)}
        />
      ) : (
        <ExplorerResults
          key={
            revision +
            (active ? "robust" : calculation.adaptive ? "adaptive" : "grid")
          }
          problem={calculation.problem}
          result={calculation.result}
          adaptive={calculation.adaptive}
          improve={calculation.adaptive && asProblem ? improve : undefined}
          canGrid={!calculation.issue}
          sample={asProblem ? sample : undefined}
          robust={asProblem ? configure : undefined}
          extend={(budget) => setPreview({ budget, stress: active })}
          cancelExtension={pending ? () => setPreview("current") : undefined}
          stale={disabled}
          asProblem={asProblem}
          limits={limits}
          setLimits={(next) => {
            mark();
            setLimits(next);
          }}
          saveWithPlot={
            host && !calculation.adaptive
              ? (s) => submit({ kind: "plot", target: host, space: s })
              : undefined
          }
          edit={(s) => {
            report("");
            edit(s);
          }}
          change={run}
          mark={mark}
          save={save}
          checkCurrent={asProblem ? (s) => run(s, "current") : undefined}
        />
      )}
      {architectureDialog &&
        (architecture === "system" ? (
          <SystemGraphDialog
            {...architectureDialog}
            saveDesign={saveArchitecture}
            save={(spec) => {
              commit({
                kind: "system",
                problem: architectureDialog.problem.id,
                spec,
              });
              close();
            }}
          />
        ) : architecture === "search" ? (
          <ArchitectureSearchDialog
            {...architectureDialog}
            save={saveArchitecture}
          />
        ) : (
          <DesignArchitecture
            {...architectureDialog}
            save={(name, routes) =>
              saveArchitecture({
                problem: architectureDialog.problem.id,
                name,
                routes,
              })
            }
          />
        ))}
      {improving && calculation?.result && calculation.adaptive && (
        <DesignImprovements
          page={page}
          space={improving}
          problem={calculation.problem}
          result={calculation.result}
          limits={limits}
          stress={active}
          stale={disabled}
          inputs={options.inputs}
          defaultName={suggestedName(improving)}
          close={() => improve(undefined)}
          accept={(change, copyName, design) => {
            const next =
              "kind" in change
                ? applyDesignChange(improving, active, change)
                : { space: expandLever(improving, change), stress: active };
            const plan = next.stress ?? stress;
            // A case lens can hide the conditions tested during the scan.
            const updated = { ...next.space };
            if (updated.focus) {
              updated.focus = { ...updated.focus };
              delete updated.focus.caseIndex;
            }
            if (design) {
              // Let validation errors reach the active dialog. A successful
              // save creates both records via the ordinary atomic command.
              commit({
                kind: "problem",
                ...(saved?.system ? { copySystemFrom: saved.id } : {}),
                settings: {
                  name: copyName,
                  space: updated,
                  limits,
                  ...(plan ? { stress: plan } : {}),
                },
                design: design.name,
                inputs: design.inputs,
                ...(active ? { stress: true } : {}),
              });
              close();
              return;
            }
            restore(
              original ?? {
                space: improving,
                stress,
                limits,
                name,
                mode,
                preview,
              },
            );
            rename(copyName);
            choose("copy");
            improve(undefined);
            setStress(plan);
            revise((n) => n + 1);
            run(updated, {
              budget: Math.min(
                calculation.adaptive!.budget,
                adaptiveCapacity(updated, next.stress),
              ),
              stress: next.stress,
            });
          }}
        />
      )}
      {configuration && (
        <RobustDesignSetup
          page={page}
          space={configuration}
          inputs={options.inputs}
          initial={stress}
          stale={stale}
          cancel={() => configure(undefined)}
          run={(settings, budget) => {
            setStress(settings);
            configure(undefined);
            run(configuration, { budget, stress: settings });
          }}
          clear={() => {
            mark();
            setStress(undefined);
            configure(undefined);
            report("");
            if (active) setPreview("current");
          }}
        />
      )}
    </>
  );
}
