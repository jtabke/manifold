import { withLiveModels } from "../liveModelClient";
import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import type { Page } from "../document";
import type { DesignProblem } from "../designExplorer";
import type {
  DesignSpace,
  DesignSpaceResult,
  designSpaceOptions,
} from "../designSpace";
import type { DesignStress } from "../designStress";
import type {
  DesignChange,
  ImprovementOptions,
  findDesignImprovements,
} from "../designImprovements";
import type {
  ImprovementReply,
  ImprovementRequest,
} from "../designImprovements.worker";
import { studyWorkerPage } from "./studyWorkerPage";
import { display, fmt, shown } from "./designFormatting";
import { DesignLevers } from "./DesignLevers";
import type { LeverRow } from "../designLevers";
import "../styles/designImprovements.css";

type Scan = ReturnType<typeof findDesignImprovements>;
type Row = Scan["rows"][number];
type Axis = ReturnType<typeof designSpaceOptions>["inputs"][number];
export type ImprovementProps = {
  page: Page;
  space: DesignSpace;
  problem: DesignProblem;
  result: DesignSpaceResult;
  stress?: DesignStress;
  limits: Record<string, number>;
  inputs: Axis[];
  defaultName: string;
  stale: boolean;
  close: () => void;
  accept: (
    change: DesignChange | LeverRow,
    copyName: string,
    design?: { name: string; inputs: Record<string, number> },
  ) => void;
};

function useScan(
  { page, space, result, stress, limits, stale }: ImprovementProps,
  options?: ImprovementOptions,
) {
  const request = useMemo(
    () =>
      options && !stale
        ? ({
            // Replay the exact samples already on screen, including any extension.
            page: studyWorkerPage(page),
            space,
            points: result.points,
            stress,
            limits,
            options,
          } satisfies ImprovementRequest)
        : undefined,
    [page, space, result, stress, limits, stale, options],
  );
  const [answer, set] = useState<{
    request: ImprovementRequest;
    reply: ImprovementReply;
  }>();
  useEffect(() => {
    if (!request) return;
    let worker: Worker | undefined,
      live = true;
    const finish = (reply: ImprovementReply) => {
      worker?.terminate();
      if (live) set({ request, reply });
      live = false;
    };
    try {
      worker = withLiveModels(
        new Worker(
          new URL("../designImprovements.worker.ts", import.meta.url),
          { type: "module" },
        ),
      );
      worker.onmessage = ({ data }: MessageEvent<ImprovementReply>) =>
        finish(data);
      worker.onerror = worker.onmessageerror = () =>
        finish({
          error:
            "Could not test these changes. Reopen Design Explorer and try again.",
        });
      worker.postMessage(request);
    } catch (e) {
      finish({ error: (e as Error).message });
    }
    return () => {
      live = false;
      worker?.terminate();
    };
  }, [request]);
  return request && answer?.request === request ? answer.reply : undefined;
}

const labels = {
  lowerBound: "Lower bound",
  upperBound: "Upper bound",
  low: "Lower deviation",
  high: "Upper deviation",
  both: "Both deviations",
};
function describe(row: Row, axis: Axis) {
  const bound = row.kind === "lowerBound" || row.kind === "upperBound";
  const format = (range: Row["before"], number: (v: number) => string) => {
    if (row.kind === "both")
      return number(range.low) + " to " + number(range.high);
    const value =
      row.kind === "lowerBound" || row.kind === "low" ? range.low : range.high;
    return number(bound ? shown(value, axis) : value);
  };
  const change = (number: (v: number) => string) =>
    format(row.before, number) +
    " → " +
    format(row.after, number) +
    " " +
    axis.unit;
  return {
    label: axis.name + " · " + labels[row.kind],
    change: change(fmt),
    exact: change(String),
    amount:
      Number((row.fraction * 100).toPrecision(4)) +
      "% " +
      (bound ? "of the variable span added" : "tighter"),
  };
}

function proposalName(page: Page, label: string) {
  const base = ("What if · " + label).slice(0, 70);
  const names = new Set(page.contexts.map((c) => c.label.trim().toLowerCase()));
  let text = base;
  for (let i = 2; names.has(text.toLowerCase()); i++) text = base + " " + i;
  return text;
}

function Proposal({
  row,
  axis,
  source,
}: {
  row: Row;
  axis: Axis;
  source: ImprovementProps;
}) {
  const { problem, limits } = source;
  const { label, change, exact, amount } = describe(row, axis);
  const { witness } = row;
  return (
    <section aria-label="Proposed change">
      <h3>{label}</h3>
      <div>
        <b className="di-change" title={exact}>
          {change}
        </b>
        <small>
          {amount} · {row.matched} of {row.tested} matched
          {row.unresolved > 0 ? " · " + row.unresolved + " unresolved" : ""}
        </small>
      </div>
      {witness ? (
        <>
          <div>
            <div className="dw-row">
              <b>One matching design</b>
              <small>From sample #{witness.index}</small>
            </div>
            {problem.goals.map((goal, i) => {
              const limit = limits[goal.id];
              const prior = source.result.points[witness.index].scores[i];
              return (
                <div className="ds-row" key={goal.id}>
                  <span>
                    {goal.name}
                    {goal.mode === "target" ? " error" : ""}
                    {limit !== undefined && (
                      <small>
                        Required {goal.mode === "max" ? "≥" : "≤"} {fmt(limit)}{" "}
                        {goal.unit}
                      </small>
                    )}
                  </span>
                  <span className="di-score">
                    <small>{fmt(prior)} →</small>
                    <b data-pass="true" title={String(witness.scores[i])}>
                      {fmt(witness.scores[i])} {goal.unit}
                    </b>
                  </span>
                </div>
              );
            })}
          </div>
          <details>
            <summary>Design inputs · {problem.variables.length}</summary>
            {problem.variables.map((v) => (
              <div key={v.id} className="dw-row">
                <span>{v.name}</span>
                <b>{display(witness.inputs[v.id], v)}</b>
              </div>
            ))}
          </details>
        </>
      ) : (
        <div>
          {row.tested === row.unresolved
            ? "No resolved result for this change."
            : "None of the resolved designs met all checks and filters with this change."}
        </div>
      )}
      <ProposalActions
        source={source}
        row={row}
        label={label}
        inputs={witness?.inputs}
      />
    </section>
  );
}

function ProposalActions({
  source,
  row,
  label,
  inputs,
}: {
  source: ImprovementProps;
  row: Row | LeverRow;
  label: string;
  inputs?: Record<string, number>;
}) {
  const { page, defaultName, accept } = source;
  const action = "kind" in row ? "Try change" : "Try input";
  const [copy, setCopy] = useState(defaultName);
  const [name, rename] = useState(() => proposalName(page, label));
  const [saving, save] = useState(false);
  const [error, report] = useState("");
  const submit = (keep: boolean) => {
    try {
      accept(
        row,
        copy.trim(),
        keep && inputs ? { name: name.trim(), inputs } : undefined,
      );
    } catch (e) {
      report((e as Error).message);
    }
  };
  return (
    <>
      {saving && inputs ? (
        <form
          className="ds-stack"
          onSubmit={(e) => {
            e.preventDefault();
            submit(true);
          }}
        >
          <label>
            New problem name
            <input
              value={copy}
              required
              maxLength={160}
              onChange={(e) => setCopy(e.target.value)}
            />
          </label>
          <label>
            Design name
            <input
              value={name}
              required
              maxLength={80}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <small>
            Save the study settings in a new problem and keep this exact design
            as a separate scenario.
          </small>
          <div className="dw-actions">
            <button
              type="button"
              onClick={() => {
                save(false);
                report("");
              }}
            >
              Back
            </button>
            <button
              type="submit"
              className="ds-primary"
              disabled={!copy.trim() || !name.trim()}
            >
              Save both
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="dw-actions">
            <button
              className="ds-primary"
              disabled={!row.tested}
              onClick={() => submit(false)}
            >
              {action}
            </button>
            {inputs && (
              <button onClick={() => save(true)}>Save copy &amp; design</button>
            )}
          </div>
          <small>
            {action} runs a new search in a temporary copy. It may sample
            different designs. The original stays unchanged.
          </small>
        </>
      )}
      {error && <div role="alert">{error}</div>}
    </>
  );
}

function Results({
  scan,
  axes,
  source,
}: {
  scan: Scan;
  axes: Map<string, Axis>;
  source: ImprovementProps;
}) {
  const [index, select] = useState(0);
  const row = scan.rows[index];
  const found = scan.rows.filter((r) => r.matched > 0).length;
  return (
    <>
      <div role="status">
        <b>
          {found
            ? found +
              " " +
              (found === 1
                ? "change yielded a match"
                : "changes yielded matches")
            : "No matching change found"}
        </b>
        <small>
          {scan.designs.toLocaleString()} designs tested ·{" "}
          {scan.evaluations.toLocaleString()} worksheet evaluations.
          {scan.partial &&
            " Some tests were unresolved or reached the evaluation budget."}
        </small>
      </div>
      {row && (
        <div className="di-results">
          <div>
            <div role="group" aria-label="Tested changes" className="di-list">
              {scan.rows.map((option, i) => {
                const { label, change } = describe(
                  option,
                  axes.get(option.input)!,
                );
                return (
                  <button
                    key={option.input + ":" + option.kind}
                    aria-pressed={i === index}
                    onClick={() => select(i)}
                  >
                    <span>
                      {label}
                      <small>{change}</small>
                    </span>
                    <b data-pass={option.matched > 0}>
                      {option.matched
                        ? option.matched + " / " + option.tested
                        : option.unresolved === option.tested
                          ? "Unresolved"
                          : "No match"}
                    </b>
                  </button>
                );
              })}
            </div>
            <small>
              Matches per test. Successful changes are ordered by relative size.
              The scan cannot prove a minimum.
            </small>
          </div>
          <Proposal
            key={index}
            source={source}
            row={row}
            axis={axes.get(row.input)!}
          />
        </div>
      )}
    </>
  );
}

export function DesignImprovements(props: ImprovementProps) {
  const { space, inputs, stress, stale, close } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const settings = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const variable = new Set(space.variables.map((v) => v.id));
  const uncertain = new Set(stress?.ranges.map((r) => r.input));
  const axes = new Map(
    inputs
      .filter((v) => variable.has(v.id) || uncertain.has(v.id))
      .map((v) => [v.id, v]),
  );
  const [enabled, setEnabled] = useState(() => new Set(axes.keys()));
  const [amount, setAmount] = useState("10");
  const [plan, run] = useState<ImprovementOptions | undefined>({});
  const [other, showOther] = useState(false);
  const answer = useScan(props, other ? undefined : plan);
  const expansion = amount.trim() ? Number(amount) / 100 : NaN;
  const eligible = (id: string) =>
    uncertain.has(id) || (expansion > 0 && variable.has(id));
  const selected = Array.from(enabled).filter(eligible);
  const valid =
    Number.isFinite(expansion) && expansion >= 0 && selected.length > 0;
  return (
    <dialog
      ref={dialog}
      className="iv-dialog ds di"
      aria-label="Find improvements"
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
    >
      <header className="dw-header">
        <strong>Find improvements</strong>
        <button aria-label="Close improvements" onClick={close}>
          <X size={16} />
        </button>
      </header>
      <div
        className="dw-actions ds-switch dl-switch"
        role="group"
        aria-label="Improvement options"
      >
        <button aria-pressed={!other} onClick={() => showOther(false)}>
          Bounds &amp; deviations
        </button>
        <button aria-pressed={other} onClick={() => showOther(true)}>
          Other inputs
        </button>
      </div>
      <div className="di-body" key={String(other)}>
        {stale ? (
          <div role="alert">The worksheet changed. Reopen Design Explorer.</div>
        ) : other ? (
          Object.keys(props.limits).length ? (
            <DesignLevers
              source={props}
              actions={(row, reading) => (
                <ProposalActions
                  source={props}
                  row={row}
                  label={row.name}
                  inputs={reading?.match ? reading.inputs : undefined}
                />
              )}
            />
          ) : (
            <div role="status">
              Set a goal limit in Design Explorer to see which other inputs
              could help you meet it.
            </div>
          )
        ) : (
          <>
            <div>
              Test one assumption at a time across{" "}
              {space.cases.length
                ? "all " + (space.cases.length + 1) + " cases"
                : "the nominal case"}
              . Checks and goal filters stay fixed. Verify each proposed change
              before relying on it.
            </div>
            <details ref={settings} className="di-options">
              <summary>
                Scan settings · {selected.length}{" "}
                {selected.length === 1 ? "input" : "inputs"} · {amount || "—"}%
                expansion{stress ? " · tighter deviations" : ""}
              </summary>
              <form
                className="ds-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!valid) return;
                  run({ expansion, inputs: selected });
                  settings.current!.open = false;
                }}
              >
                <label>
                  Maximum expansion (% of variable span)
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={amount}
                    onChange={(e) => {
                      run(undefined);
                      setAmount(e.target.value);
                    }}
                  />
                </label>
                <small>
                  Probe lower and upper bounds separately.
                  {stress &&
                    " Set expansion to zero to test only tighter deviations."}
                </small>
                <div className="dw-row">
                  <b>Inputs to test</b>
                  <div className="dw-actions">
                    <button
                      type="button"
                      onClick={() => {
                        run(undefined);
                        setEnabled(new Set(axes.keys()));
                      }}
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        run(undefined);
                        setEnabled(new Set());
                      }}
                    >
                      Clear selection
                    </button>
                  </div>
                </div>
                <div className="di-inputs">
                  {Array.from(axes.values(), (a) => (
                    <label key={a.id}>
                      <input
                        type="checkbox"
                        aria-label={"Test " + a.name}
                        disabled={!eligible(a.id)}
                        checked={eligible(a.id) && enabled.has(a.id)}
                        onChange={(e) => {
                          const next = new Set(enabled);
                          if (e.target.checked) next.add(a.id);
                          else next.delete(a.id);
                          setEnabled(next);
                          run(undefined);
                        }}
                      />
                      <span>
                        {a.name}
                        <small>
                          {variable.has(a.id)
                            ? uncertain.has(a.id)
                              ? expansion > 0
                                ? "Bounds & deviations"
                                : "Deviations"
                              : "Bounds"
                            : "Deviations"}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
                {!valid && (
                  <small role="alert">
                    Select an input with a deviation or allow a positive
                    expansion for a variable.
                  </small>
                )}
                <div>
                  <button
                    type="submit"
                    className="ds-primary"
                    disabled={!valid}
                  >
                    Run scan
                  </button>
                </div>
              </form>
            </details>
            {!plan ? (
              <small>Run the scan to test these settings.</small>
            ) : !answer ? (
              <div role="status" className="dw-row">
                Testing changes…<button onClick={close}>Cancel scan</button>
              </div>
            ) : "error" in answer ? (
              <div role="alert">{answer.error}</div>
            ) : (
              <Results scan={answer.result} axes={axes} source={props} />
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
