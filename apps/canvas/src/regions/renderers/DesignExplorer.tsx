import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChartNoAxesCombined,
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
import { ProblemBaseline } from "./ProblemBaseline";
import { DesignSetup } from "./DesignSetup";
import { ExplorerResults } from "./ExplorerResults";
import "../styles/designWorkbench.css";

type Action =
  | {
      kind: "problem";
      settings: EngineeringProblemSettings;
      design?: string;
      inputs?: Record<string, number>;
    }
  | { kind: "remove"; id: string }
  | {
      kind: "plot";
      target: string | { output: string; input: string };
      space: DesignSpace;
      design?: string;
    };
type Props = {
  page: Page;
  source?: string;
  selection: string[];
  stale: boolean;
  commit: (action: Action) => void;
  close: () => void;
};
type Options = ReturnType<typeof designSpaceOptions>;
type Preview = "grid" | "current" | { budget: number };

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
  const [space, setSpace] = useState(saved?.space ?? plot?.study?.space);
  const [limits, setLimits] = useState(saved?.limits ?? {});
  const [preview, setPreview] = useState<Preview>("grid");
  const [editing, edit] = useState(!space);
  const [error, report] = useState("");
  const [mode, choose] = useState<"normal" | "copy" | "rename" | "remove">(
    "normal",
  );
  const [name, rename] = useState(saved?.name ?? "");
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
        const result = evaluateAdaptiveDesign(page, space, preview.budget);
        return { problem, issue, result, adaptive: result.adaptive };
      }
      const result =
        issue || preview === "current"
          ? undefined
          : evaluateDesignSpace(page, space);
      return { problem, issue, result };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [space, page, preview]);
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
    edit(false);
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
      settings: {
        ...(saved && mode !== "copy" ? { id: saved.id } : {}),
        name: title,
        space: s,
        limits: retainedLimits(s),
      },
      design,
      inputs,
    });
  };
  const disabled = stale || mode === "remove";
  const setup = calculation?.problem?.space ?? start;
  const form = editing || !calculation?.problem;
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
              {calculation?.adaptive && !form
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
              rename(saved?.name ?? "");
              if (plot) setPreview("grid");
              choose("normal");
              report("");
            }}
          >
            Cancel
          </button>
        )}
      </div>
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
                checkCurrent={asProblem ? (s) => run(s, "current") : undefined}
                saveProblem={
                  asProblem && !disabled ? (s) => save(s) : undefined
                }
                cancel={() => (calculation?.problem ? edit(false) : close())}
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
      ) : !calculation.result ? (
        <ProblemBaseline
          page={page}
          problem={calculation.problem}
          issue={calculation.issue}
          stale={disabled}
          edit={() => edit(true)}
          search={() => setPreview("grid")}
          sample={() => sample(calculation.problem.space)}
          save={() => save(calculation.problem.space)}
        />
      ) : (
        <ExplorerResults
          key={calculation.adaptive ? "adaptive" : "grid"}
          problem={calculation.problem}
          result={calculation.result}
          adaptive={calculation.adaptive}
          canGrid={!calculation.issue}
          sample={asProblem ? sample : undefined}
          extend={(budget) => setPreview({ budget })}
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
            setSpace(s);
            report("");
            edit(true);
          }}
          change={run}
          mark={mark}
          save={save}
          checkCurrent={asProblem ? (s) => run(s, "current") : undefined}
        />
      )}
    </>
  );
}
