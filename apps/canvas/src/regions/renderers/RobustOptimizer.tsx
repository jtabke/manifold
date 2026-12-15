import { studySpace } from "../studySpace";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronRight, Sparkles, X } from "lucide-react";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import type { Page } from "../document";
import type {
  RobustnessRequest,
  robustnessInputs,
} from "../candidateRobustness";
import type {
  AssumptionRequest,
  RobustSearchRequest,
  robustSearch,
} from "../robustSearch";
import { project } from "../worksheetProjection";
import { responseQuantity } from "../responsePlot";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { scenarioPage } from "../designScenarios";
import { AssumptionDiscovery } from "./AssumptionDiscovery";
import { useRobustnessWork } from "./robustnessWork";
import "../styles/robustOptimizer.css";

type Shelf = ReturnType<typeof useCandidateShelf>;
type Inputs = ReturnType<typeof robustnessInputs>;
type Result = ReturnType<typeof robustSearch>;
type Props = {
  shelf: Shelf;
  trial?: Page;
  base?: RobustnessRequest;
  issue?: string;
  restore?: RobustSearchRequest | AssumptionRequest;
  options: Inputs;
  axes: DesignAxis[];
  edit: (axes: DesignAxis[]) => void;
  close: () => void;
};
export type DesignAxis = {
  input: string;
  label: string;
  unit: string;
  low: string;
  high: string;
};
function show(n: number | null, unit = "") {
  return n === null
    ? "Unresolved"
    : (Number(n.toPrecision(8)) + " " + unit).trim();
}
const read = (s: string) => (s.trim() ? Number(s) : NaN);

function prepare(
  axes: DesignAxis[],
  options: Inputs,
  from: string,
  base?: RobustnessRequest,
): { error?: string; request?: RobustSearchRequest } {
  if (!axes.length) return {};
  const inputs = [];
  for (const a of axes) {
    if (!options.inputs.some((v) => v.input === a.input && v.unit === a.unit))
      return {
        error:
          "Remove the unavailable input or changed unit for " + a.label + ".",
      };
    const low = read(a.low),
      high = read(a.high);
    if (
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      low >= high ||
      !Number.isFinite(high - low)
    )
      return { error: "Enter an increasing design range for " + a.label + "." };
    inputs.push({ input: a.input, unit: a.unit, low, high });
  }
  return base ? { request: { ...base, from, inputs } } : {};
}

function outcome(result: Result, request: RobustSearchRequest) {
  const { mode, target, label } = result.objective;
  const direction =
    request.target?.mode === "atMost" ? "min" : request.target ? "max" : mode;
  return direction === "target"
    ? "Minimize the largest deviation from " +
        show(target!, result.objective.unit)
    : direction === "max"
      ? "Maximize the lowest " + label
      : "Minimize the highest " + label;
}

function counts(score: Result["baseline"], request: RobustSearchRequest) {
  return (
    score.passed +
    "/" +
    request.samples +
    " draws" +
    (score.corners
      ? " · " +
        score.corners.passed +
        "/" +
        2 ** request.ranges.length +
        " extremes"
      : "") +
    (score.unresolved ? " · " + score.unresolved + " unresolved" : "")
  );
}

function Proposal({
  result,
  request,
  inputs,
  preview,
  ask,
}: {
  inputs: Inputs["inputs"];
  result: Result;
  request: RobustSearchRequest;
  preview: (index: number) => void;
  ask: () => void;
}) {
  const [index, pick] = useState(0);
  const { baseline, objective, options } = result;
  const option = options[index] ?? options[0];
  const unit = objective.unit;
  const label = (id: string) =>
    inputs.find((a) => a.input === id)?.label ?? "Unavailable input";
  return (
    <>
      <div className="rb-flex">
        <strong>{result.designs} design evaluations</strong>
        <button onClick={ask} aria-label="Ask about robust optimization">
          <Sparkles size={13} />
          Ask
        </button>
      </div>
      {option ? (
        <>
          <div className="ro-scores">
            <small>
              Worst {objective.label}
              {unit ? " · " + unit : ""}
            </small>
            <div>
              <span>{show(baseline.worst)}</span>
              <ArrowRight size={16} />
              <b data-pass={option.matched}>{show(option.worst)}</b>
            </div>
          </div>
          <div className="ro-verdict" data-pass={option.matched}>
            {option.matched ? "Passes all tests" : "Still misses or unresolved"}{" "}
            · {counts(option, request)}
          </div>
          {option.limiting && (
            <div className="ro-limit">
              {option.limiting.name} ·{" "}
              {option.limiting.kind === "baseline"
                ? "Baseline"
                : (option.limiting.kind === "draw" ? "Draw " : "Extreme ") +
                  option.limiting.index}
            </div>
          )}
          {options.length > 1 && (
            <div
              className="ro-tabs"
              role="group"
              aria-label="Optimization options"
            >
              {options.map((o, i) => (
                <button
                  key={i}
                  aria-label={"Inspect optimized design " + (i + 1)}
                  title={
                    "Distance from start in units of each design range · " +
                    show(o.movement)
                  }
                  aria-pressed={index === i}
                  onClick={() => pick(i)}
                >
                  {i === 0
                    ? "Best found"
                    : i === options.length - 1
                      ? "Least change"
                      : "Less change"}{" "}
                  <b>{show(o.worst)}</b>
                </button>
              ))}
            </div>
          )}
          <div className="ro-values">
            <small>Input</small>
            <small>Start</small>
            <small>Proposed</small>
            {option.values.map((v) => {
              const a = result.inputs.find((x) => x.input === v.input)!;
              return (
                <div className="ro-value" key={v.input}>
                  <span>
                    {a.label}
                    {a.unit ? " · " + a.unit : ""}
                  </span>
                  <span title={String(a.current)}>{show(a.current)}</span>
                  <b title={v.text}>{show(v.value)}</b>
                </div>
              );
            })}
          </div>
          <button
            className="ro-try"
            onClick={() => preview(index)}
            aria-label={"Try optimized design " + (index + 1)}
          >
            Try design <ChevronRight size={14} />
          </button>
          <details className="ro-revert" open>
            <summary>What if one change is reversed?</summary>
            {option.contributions.map((c) => (
              <div key={c.input} data-pass={c.matched}>
                <span>{label(c.input)}</span>
                <b>
                  {show(c.worst, unit)} · {c.matched ? "Pass" : "No pass"}
                </b>
              </div>
            ))}
            {option.contributions.length <
              option.values.filter(
                (v, i) => v.value !== result.inputs[i].current,
              ).length && (
              <small>
                Search budget reached. Some reversals were skipped.{" "}
              </small>
            )}
            <small>
              Each row restores one starting value and keeps the other changes.
              Effects can overlap.
            </small>
          </details>
          {option.limiting && option.limiting.deviations.length > 0 && (
            <details>
              <summary>Limiting deviations</summary>
              {option.limiting.deviations.map((d) => {
                const r = request.ranges.find((v) => v.input === d.input)!;
                return (
                  <div key={d.input}>
                    {label(d.input)} {d.value > 0 ? "+" : ""}
                    {show(d.value, r.unit)}
                  </div>
                );
              })}
            </details>
          )}
        </>
      ) : (
        <>
          <b>No improvement found</b>
          <span>
            Starting worst {objective.label} · {show(baseline.worst, unit)}
          </span>
          <small>{counts(baseline, request)}</small>
          <span>
            Try other inputs or ranges. This search can miss alternatives.
          </span>
        </>
      )}
      <small>
        {outcome(result, request)}. Results cover only the tested conditions.
      </small>
    </>
  );
}

export function RobustOptimizer({
  shelf,
  trial,
  base,
  restore,
  issue,
  options,
  axes,
  edit,
  close,
}: Props) {
  const { trade, page, ids, robustRequest } = shelf;
  const from = trade.selectedId;
  const [discovery, restoreDiscovery] = useState(() =>
    restore && "expansion" in restore ? restore : undefined,
  );
  const [diagnosing, diagnose] = useState(!!discovery);
  const [sent, run] = useState<RobustSearchRequest>();
  const [notice, report] = useState("");
  const pane = useRef<HTMLDivElement>(null);
  const { request, error } = useMemo(
    () => prepare(axes, options, from, base),
    [axes, options, from, base],
  );
  const launch = useRef(!!restore && !discovery);
  useLayoutEffect(() => {
    if (launch.current && request) {
      launch.current = false;
      run(request);
    }
  }, [request]);
  const active = sent === request ? sent : undefined;
  const reply = useRobustnessWork(page, ids, active, trial);
  const result =
    reply && "optimization" in reply ? reply.optimization : undefined;
  const failure =
    error ?? (reply && "error" in reply ? reply.error : undefined);
  const running = !!active && !reply;
  useLayoutEffect(() => {
    report("");
    robustRequest.current = result && !diagnosing ? active : undefined;
    if (pane.current) {
      pane.current.scrollTop = 0;
      if (
        result &&
        pane.current.parentElement!.scrollHeight >
          pane.current.parentElement!.clientHeight
      )
        pane.current.scrollIntoView({ block: "start" });
    }
    return () => {
      robustRequest.current = undefined;
    };
  }, [result, active, robustRequest, diagnosing]);
  const { setCapture } = shelf;
  useLayoutEffect(() => {
    if (diagnosing) return;
    setCapture(result ? active : undefined);
    return () => setCapture(undefined);
  }, [result, active, diagnosing, setCapture]);
  if (diagnosing)
    return (
      <AssumptionDiscovery
        shelf={shelf}
        trial={trial}
        options={options}
        base={request}
        issue={error ?? issue}
        restore={discovery}
        back={() => {
          restoreDiscovery(undefined);
          diagnose(false);
        }}
        close={close}
      />
    );
  const source = from === "trial" ? trial! : scenarioPage(page, from);
  const available = options.inputs.filter(
    (a) => !axes.some((v) => v.input === a.input),
  );
  const add = (input: string) => {
    const a = available.find((o) => o.input === input);
    if (!a) return;
    const p = project(page);
    const unit = worksheetInputUnit(
      p.statements.get(input),
      responseQuantity(p, input)!,
    );
    const q = responseQuantity(project(source), input);
    const center = q ? unit.fromBase(q.value) : a.current;
    const span = Math.abs(center) * 0.1 || 1;
    const saved = studySpace(page, trade.scope?.plot)?.variables.find(
      (v) => v.id === input,
    );
    const low = saved
      ? unit.fromBase(saved.low)
      : Number((center - span).toPrecision(10));
    const high = saved
      ? unit.fromBase(saved.high)
      : Number((center + span).toPrecision(10));
    edit([
      ...axes,
      {
        input,
        label: a.label,
        unit: a.unit,
        low: String(low),
        high: String(high),
      },
    ]);
  };
  const preview = (index: number) => {
    if (!active || !result) return;
    try {
      shelf.tryRobust(active, result.options[index]);
      close();
    } catch (e) {
      report((e as Error).message);
    }
  };
  const ask = () =>
    shelf.ask(
      [options.objective.output, ...axes.map((a) => a.input)],
      "Review the robust optimization on the candidate shelf. Compare the best option with smaller changes, identify the limiting cases and explain which changes matter when reversed. Leave the worksheet unchanged.",
    );
  return (
    <section className="ro-layout" aria-label="Robust optimization">
      <div className="ro-setup">
        <div className="rb-flex">
          <button className="ro-optimize" aria-pressed="true" onClick={close}>
            Optimize design
          </button>
          <button onClick={close}>Compare</button>
        </div>
        <label>
          Start from
          <select
            aria-label="Starting design"
            value={from}
            onChange={(e) => trade.select(e.target.value)}
          >
            {trial && <option value="trial">Trial</option>}
            {ids.map((id) => (
              <option key={id} value={id}>
                {page.contexts.find((c) => c.id === id)?.label}
              </option>
            ))}
          </select>
        </label>
        <strong>Design inputs</strong>
        <small>
          Set the values the search can change. Deviations still apply around
          each design.
        </small>
        {!!axes.length && (
          <div className="ro-row">
            <small>Input</small>
            <small>Min</small>
            <small>Max</small>
          </div>
        )}
        {axes.map((a) => (
          <div key={a.input} className="ro-row">
            <span>
              {a.label}
              {a.unit ? " · " + a.unit : ""}
            </span>
            {(["low", "high"] as const).map((k) => (
              <input
                key={k}
                aria-label={
                  a.label +
                  (k === "low" ? " design minimum" : " design maximum")
                }
                type="number"
                step="any"
                value={a[k]}
                onChange={(e) =>
                  edit(
                    axes.map((v) =>
                      v === a ? { ...v, [k]: e.target.value } : v,
                    ),
                  )
                }
              />
            ))}
            <button
              onClick={() => edit(axes.filter((v) => v !== a))}
              aria-label={"Remove design input " + a.label}
            >
              <X size={14} />
            </button>
          </div>
        ))}
        <select
          className="rb-add"
          value=""
          aria-label="Add design input"
          disabled={!available.length}
          onChange={(e) => add(e.target.value)}
        >
          <option value="">+ Add design input</option>
          {available.map((a) => (
            <option key={a.input} value={a.input}>
              {a.label}
              {a.unit ? " · " + a.unit : ""}
            </option>
          ))}
        </select>
        <div className="ro-actions">
          {running ? (
            <button onClick={() => run(undefined)}>Cancel search</button>
          ) : (
            <button
              className="ro-search"
              disabled={!request || !!issue || !!result}
              onClick={() => {
                run(request);
              }}
            >
              Search designs <ArrowRight size={14} />
            </button>
          )}
          {!running && (
            <button
              className="ro-discover"
              disabled={!request || !!issue}
              onClick={() => diagnose(true)}
            >
              Explore assumptions <ChevronRight size={14} />
            </button>
          )}
        </div>
        {failure && <div role="alert">{failure}</div>}
        {base && (
          <small>
            {base.samples} draws
            {base.corners
              ? " + " + 2 ** base.ranges.length + " extremes"
              : ""}{" "}
            · {trade.scopeName}
          </small>
        )}
      </div>
      <div className="rb-detail ro-result" ref={pane}>
        {result && active ? (
          <Proposal
            key={JSON.stringify(active)}
            inputs={options.inputs}
            result={result}
            request={active}
            preview={preview}
            ask={ask}
          />
        ) : (
          <div className="ro-prompt" role="status">
            <b>
              {running
                ? "Searching designs…"
                : issue
                  ? "Review the variation settings"
                  : "Which changes protect the most margin?"}
            </b>
            <span>
              {running
                ? "Checking the same conditions for every design."
                : "The search compares each design’s least favorable " +
                  options.objective.label +
                  " and checks all selected requirements."}
            </span>
          </div>
        )}
        {notice && <div role="alert">{notice}</div>}
      </div>
    </section>
  );
}
