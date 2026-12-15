import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronRight, Sparkles } from "lucide-react";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import type { Page } from "../document";
import type { robustnessInputs } from "../candidateRobustness";
import type {
  AssumptionRequest,
  RobustSearchRequest,
  discoverAssumptions,
} from "../robustSearch";
import { useRobustnessWork } from "./robustnessWork";
import "../styles/assumptionDiscovery.css";

type Result = ReturnType<typeof discoverAssumptions>;
type Inputs = ReturnType<typeof robustnessInputs>;
type Props = {
  shelf: ReturnType<typeof useCandidateShelf>;
  base?: RobustSearchRequest;
  restore?: AssumptionRequest;
  issue?: string;
  options: Inputs;
  trial?: Page;
  back: () => void;
  close: () => void;
};

const show = (n: number | null, unit = "") =>
  n === null ? "Unresolved" : [Number(n.toPrecision(8)), unit].join(" ").trim();

function Measurements({
  result,
  options,
}: {
  result: Result;
  options: Inputs;
}) {
  const { measurements, reference } = result;
  const changed = measurements.some((m) => m.scale !== null);
  if (!measurements.length)
    return <small>No uncertainty ranges could be tested.</small>;
  return (
    <section className="ad-measurements" aria-label="Measurement priorities">
      <strong>What to measure first</strong>
      <small>
        {changed
          ? "The smallest tested change that switched the verdict comes first."
          : "No change of verdict found by varying one uncertainty at a time."}{" "}
        Each test uses the same design from the original bounds.
      </small>
      {measurements.map((m) => {
        const a = options.inputs.find((v) => v.input === m.input)!;
        const amount = m.scale === null ? null : Math.abs(m.scale - 1) * 100;
        return (
          <details key={m.input}>
            <summary>
              <span>{a.label}</span>
              <b>
                {amount === null
                  ? m.worst === null
                    ? "Unresolved"
                    : "No switch"
                  : (amount < 0.01 ? "<0.01" : Number(amount.toPrecision(3))) +
                    "% " +
                    (reference.matched ? "wider" : "narrower")}
              </b>
            </summary>
            <div>
              Tested offsets {show(m.low)} to {show(m.high, a.unit)}
            </div>
            <div data-pass={m.matched}>
              Worst {result.objective.label}{" "}
              {show(m.worst, result.objective.unit)} ·{" "}
              {m.matched ? "Pass" : "No pass"}
            </div>
          </details>
        );
      })}
      <small>
        These are sensitivity tests. Changing a tolerance needs independent
        evidence.
      </small>
    </section>
  );
}

function Outcome({
  result,
  base,
  ask,
  preview,
}: {
  result: Result;
  base: RobustSearchRequest;
  ask: () => void;
  preview: (alternative?: Result["alternatives"][number]) => void;
}) {
  const { objective, reference, alternatives } = result;
  const [index, pick] = useState(0);
  const choice = alternatives[index];
  const axis = choice && result.inputs.find((a) => a.input === choice.input);
  const score = choice ?? reference;
  const difference =
    base.target && score.worst !== null
      ? score.worst - base.target.value
      : undefined;
  return (
    <>
      <div className="rb-flex">
        <strong>
          {choice
            ? "A passing alternative"
            : reference.matched
              ? "Within bounds"
              : "No passing alternative found"}
        </strong>
        <button aria-label="Ask about assumptions" onClick={ask}>
          <Sparkles size={13} /> Ask
        </button>
      </div>
      {alternatives.length > 1 && (
        <div
          className="ro-tabs"
          role="group"
          aria-label="Alternative design limits"
        >
          {alternatives.map((a, i) => (
            <button key={i} aria-pressed={i === index} onClick={() => pick(i)}>
              {result.inputs.find((x) => x.input === a.input)?.label}{" "}
              {a.side === "high" ? "max" : "min"}
            </button>
          ))}
        </div>
      )}
      {axis && choice && (
        <div className="ad-shift">
          <small>
            {choice.side === "high" ? "Raise" : "Lower"} the {axis.label}{" "}
            {choice.side === "high" ? "maximum" : "minimum"}
          </small>
          <div>
            {show(choice.before)} <ArrowRight size={14} />{" "}
            <strong title={String(choice.after)}>
              {show(choice.after, axis.unit)}
            </strong>
          </div>
        </div>
      )}
      <div className="ro-scores">
        <small>
          Worst {objective.label}
          {objective.unit && " · " + objective.unit}
        </small>
        <div>
          {choice && (
            <>
              <span data-pass={reference.matched}>{show(reference.worst)}</span>
              <ArrowRight size={16} />
            </>
          )}
          <b data-pass={score.matched} title={String(score.worst ?? "")}>
            {show(score.worst)}
          </b>
        </div>
      </div>
      <div className="ro-verdict" data-pass={score.matched}>
        {difference !== undefined && Number.isFinite(difference) && (
          <span>
            {difference === 0
              ? "At target"
              : show(
                  Number(Math.abs(difference).toPrecision(4)),
                  objective.unit,
                ) + (difference > 0 ? " above target" : " below target")}{" "}
            ·{" "}
          </span>
        )}
        {score.matched ? "Passes all tests" : "Misses or unresolved"} ·{" "}
        {score.passed}/{base.samples} draws
        {score.corners &&
          " · " +
            score.corners.passed +
            "/" +
            2 ** base.ranges.length +
            " extremes"}
      </div>
      {score.limiting && score.worst !== null && (
        <small className="ro-limit">Limited by {score.limiting.name}</small>
      )}
      <div className="ro-values">
        <small>Input</small>
        <small>{choice ? "Within bounds" : "Start"}</small>
        <small>{choice ? "Alternative" : "Within bounds"}</small>
        {score.values.map((v, i) => {
          const a = result.inputs[i];
          const before = choice ? reference.values[i].value : a.current;
          return (
            <div className="ro-value" key={v.input}>
              <span>
                {a.label}
                {a.unit ? " · " + a.unit : ""}
              </span>
              <span title={String(before)}>{show(before)}</span>
              <b title={v.text}>{show(v.value)}</b>
            </div>
          );
        })}
      </div>
      <div className="ro-actions">
        {choice && (
          <button
            className="ro-try"
            aria-label={"Try alternative " + (index + 1)}
            onClick={() => preview(choice)}
          >
            Try alternative <ChevronRight size={14} />
          </button>
        )}
        <button aria-label="Try reference design" onClick={() => preview()}>
          Try within bounds
        </button>
      </div>
      <small>
        {choice
          ? "Only the highlighted design limit moves. Other inputs may adjust within their bounds. Preview leaves the limits unchanged."
          : reference.matched
            ? "The original limits work for this design. Check which deviations could change that."
            : "The search can miss solutions. Try a larger range or review which inputs can change."}
      </small>
      {result.partial && (
        <div role="status" className="ad-partial">
          Partial results. Some probes could not be tested.
        </div>
      )}
      <small>
        {result.evaluations.toLocaleString()} case evaluations · Tested
        conditions only
      </small>
    </>
  );
}

export function AssumptionDiscovery({
  shelf,
  restore,
  base,
  issue,
  options,
  trial,
  back,
  close,
}: Props) {
  const { page, ids, assumptions } = shelf;
  const initialPercent = restore
    ? String(Number((restore.expansion * 100).toPrecision(15)))
    : "10";
  const [percent, setPercent] = useState(initialPercent);
  const [sent, run] = useState<AssumptionRequest>();
  const [notice, report] = useState("");
  const panel = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const request = useMemo(() => {
    const expansion =
      restore && percent === initialPercent
        ? restore.expansion
        : Number(percent) / 100;
    if (!base || !Number.isFinite(expansion) || expansion <= 0) return;
    return { ...base, expansion };
  }, [base, percent, restore, initialPercent]);
  const launch = useRef(!!restore);
  useLayoutEffect(() => {
    if (launch.current && request) {
      launch.current = false;
      run(request);
    }
  }, [request]);
  const active = request === sent ? sent : undefined;
  const reply = useRobustnessWork(page, ids, active, trial);
  const running = !!active && !reply;
  const result = reply && "discovery" in reply ? reply.discovery : undefined;
  const error = !base
    ? issue
    : !request
      ? "Enter a positive percentage."
      : reply && "error" in reply
        ? reply.error
        : undefined;
  const { setCapture } = shelf;
  useLayoutEffect(() => {
    assumptions.current = result ? active : undefined;
    setCapture(assumptions.current);
    report("");
    if (result) pane.current?.scrollIntoView({ block: "nearest" });
    return () => {
      assumptions.current = undefined;
      setCapture(undefined);
    };
  }, [result, active, assumptions, setCapture]);
  useLayoutEffect(() => {
    panel.current?.scrollIntoView({ block: "start" });
  }, []);
  const preview = (alternative?: Result["alternatives"][number]) => {
    if (!active || !result) return;
    try {
      shelf.tryRobust(
        active,
        alternative ?? result.reference,
        alternative?.input,
      );
      close();
    } catch (e) {
      report((e as Error).message);
    }
  };
  const ask = () =>
    shelf.ask(
      [
        ...new Set([
          options.objective.output,
          ...(base?.inputs ?? []).map((a) => a.input),
          ...(base?.ranges ?? []).map((r) => r.input),
        ]),
      ],
      "Review assumption discovery on the candidate shelf. Compare the best design within bounds with any alternatives. Explain the smallest tested change and which uncertainty to measure first. Keep the requirements and worksheet unchanged.",
    );
  return (
    <section
      className="ro-layout ad-layout"
      aria-label="Assumption discovery"
      ref={panel}
    >
      <div className="ro-setup">
        <div className="rb-flex">
          <button onClick={back} aria-label="Back to optimization">
            <ArrowLeft size={14} /> Optimize
          </button>
          <strong>Assumptions</strong>
        </div>
        <div className="ad-controls">
          <label>
            Extra range (%)
            <input
              type="number"
              step="any"
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
            />
          </label>
          {running ? (
            <button onClick={() => run(undefined)}>Cancel check</button>
          ) : (
            <button
              className="ro-search"
              disabled={!request || !!result}
              onClick={() => run(request)}
            >
              Check assumptions
            </button>
          )}
        </div>
        {error && <div role="alert">{error}</div>}
        {result ? (
          <Measurements result={result} options={options} />
        ) : !base ? (
          <small>Waiting for valid variation settings.</small>
        ) : (
          <>
            <small>
              If no design passes, extend one limit at a time by up to this
              fraction of its range. Retest the same requirements, draws and
              cases.
            </small>
            <div className="ro-values">
              <small>Design input</small>
              <small>Min</small>
              <small>Max</small>
              {base.inputs.map((a) => (
                <div className="ro-value" key={a.input}>
                  <span>
                    {options.inputs.find((v) => v.input === a.input)?.label}
                    {a.unit ? " · " + a.unit : ""}
                  </span>
                  <span>{show(a.low)}</span>
                  <b>{show(a.high)}</b>
                </div>
              ))}
            </div>
            <small>
              Start from{" "}
              {base.from === "trial"
                ? "Trial"
                : page.contexts.find((c) => c.id === base.from)?.label}{" "}
              · {shelf.trade.scopeName}
            </small>
          </>
        )}
      </div>
      <div className="rb-detail ro-result" ref={pane}>
        {result && base ? (
          <Outcome result={result} base={base} ask={ask} preview={preview} />
        ) : (
          <div className="ro-prompt" role="status">
            <b>{running ? "Checking assumptions…" : "Which limits matter?"}</b>
            <span>
              {running
                ? "Testing designs and individual deviations against the same target."
                : "Find an alternative that passes or see how much uncertainty changes the verdict. Your model stays unchanged."}
            </span>
          </div>
        )}
        {notice && <div role="alert">{notice}</div>}
      </div>
    </section>
  );
}
