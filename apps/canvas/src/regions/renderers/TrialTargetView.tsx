import { useLayoutEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ChevronRight,
  RotateCcw,
  SlidersHorizontal,
  Target,
} from "lucide-react";
import {
  trialTarget,
  trialTargetInputs,
  type TargetDriver,
  type TargetSolution,
} from "../trialTarget";
import { project } from "../worksheetProjection";
import { responseQuantity } from "../responsePlot";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { validBounds } from "../plotView";
import type { TrialTargetRequest } from "../assistantExploration";
import { previewValues, type VariationRange } from "../exploration";
import { candidateCases } from "../candidateCases";
import type { FocusTrialContext } from "./FocusTrial";
import { TargetChart } from "./TargetChart";
import "../styles/trialTarget.css";

type Bounds = TrialTargetRequest["inputs"][number];
type Props = {
  output: string;
  context: FocusTrialContext;
  range: VariationRange;
  setValid: (ready: boolean) => void;
};
const short = (n: number) => String(Number(n.toPrecision(7)));

function SearchRange({
  bounds,
  apply,
}: {
  bounds: Bounds;
  apply: (b: Bounds) => void;
}) {
  const [low, setLow] = useState(String(bounds.low));
  const [high, setHigh] = useState(String(bounds.high));
  const valid =
    !!low.trim() && !!high.trim() && validBounds(Number(low), Number(high));
  return (
    <form
      className="tt-range"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) apply({ ...bounds, low: Number(low), high: Number(high) });
      }}
    >
      <label>
        Minimum
        <input
          type="number"
          step="any"
          aria-label="Target input minimum"
          value={low}
          onChange={(e) => setLow(e.target.value)}
        />
      </label>
      <label>
        Maximum
        <input
          type="number"
          step="any"
          aria-label="Target input maximum"
          value={high}
          onChange={(e) => setHigh(e.target.value)}
        />
      </label>
      <span>{bounds.unit}</span>
      <button disabled={!valid}>Search</button>
      {!valid && <small role="alert">Enter an increasing range.</small>}
    </form>
  );
}

function Margins({ solution }: { solution: TargetSolution }) {
  const { checks } = solution;
  if (!checks.length) return <small>No worksheet checks</small>;
  const failed = checks.filter((c) => c.pass === false);
  const unknown = checks.filter((c) => c.pass === undefined);
  return (
    <details className="tt-checks">
      <summary
        data-status={
          failed.length ? "failed" : unknown.length ? "unknown" : "passed"
        }
      >
        Worksheet ·{" "}
        {failed.length
          ? failed.length + " failed"
          : unknown.length
            ? unknown.length + " unresolved"
            : checks.length + " passed"}
        {failed.length > 0 && " · " + (failed[0].margin ?? failed[0].label)}
      </summary>
      {[...failed, ...unknown, ...checks.filter((c) => c.pass)].map((c) => (
        <div
          key={c.id}
          data-status={
            c.pass === false ? "failed" : c.pass ? "passed" : "unknown"
          }
        >
          <span>{c.label}</span>
          <span>{c.error ?? c.margin ?? "Unknown"}</span>
        </div>
      ))}
    </details>
  );
}

// A goal always targets the worksheet. The shelf's independent test scope
// evaluates the exact proposed design without adding it to the comparison.
function StudyResult({
  context,
  input,
  value,
}: {
  context: FocusTrialContext;
  input: string;
  value: number;
}) {
  const { page, working, shelf } = context;
  const { analysis, scope } = shelf.trade;
  const result = useMemo(() => {
    if (!analysis || !scope) return;
    try {
      const trial = previewValues(working, [{ input, value }]);
      const [point] = candidateCases(
        page,
        [{ id: "trial", trial: true }],
        analysis.goals,
        scope,
        [(n) => n, (n) => n],
        trial,
      ).evaluations;
      return point.cases;
    } catch {
      return undefined;
    }
  }, [page, working, analysis, scope, input, value]);
  if (!scope || !analysis) return null;
  if (!result) return <small>Study unavailable</small>;
  const fail =
    result.find((c) => c.pass === false) ??
    result.find((c) => c.pass === undefined);
  return (
    <details className="tt-checks tt-study">
      <summary data-status={fail ? "unknown" : "passed"}>
        {result.filter((c) => c.pass).length}/{result.length} cases pass
        {fail &&
          " · " + fail.name + (fail.pass === false ? " failed" : " unresolved")}
      </summary>
      {result.map((c) => (
        <div
          key={c.caseIndex}
          data-status={
            c.pass === undefined ? "unknown" : c.pass ? "passed" : "failed"
          }
        >
          <span>{c.name}</span>
          <span>
            {c.pass
              ? "Passed"
              : c.checks
                  .filter((k) => k.pass === false)
                  .map((k) => k.label + " · " + (k.margin ?? "Failed"))
                  .join(", ") || (c.pass === false ? "Failed" : "Unresolved")}
          </span>
        </div>
      ))}
    </details>
  );
}

export function TrialTargetView({ output, context, range, setValid }: Props) {
  const { working, display, shelf, others } = context;
  const saved = display.target?.output === output ? display.target : undefined;
  const [field, edit] = useState<string | undefined>(
    saved ? String(saved.target) : undefined,
  );
  const [chosen, choose] = useState(saved?.inputs[0]?.input ?? display.input);
  const [custom, customize] = useState<Bounds[]>(saved?.inputs ?? []);
  const [editing, expand] = useState(false);
  const [issue, report] = useState("");
  const available = useMemo(() => {
    const p = project(working);
    const active = [{ input: display.input, range }, ...(others ?? [])];
    const options = trialTargetInputs(working, output).map((d) => {
      const unit = worksheetInputUnit(
        p.statements.get(d.input),
        responseQuantity(p, d.input)!,
      );
      const existing = custom.find(
        (b) => b.input === d.input && b.unit === unit.label,
      );
      const axis = active.find((a) => a.input === d.input);
      const prior = axis?.range ?? d;
      const bounds = existing ?? {
        input: d.input,
        low: unit.fromBase(prior.low),
        high: unit.fromBase(prior.high),
        unit: unit.label,
      };
      return {
        bounds,
        inTrial: !!axis,
        label:
          working.regions.find((r) => r.id === d.input)?.label ||
          p.statements.get(d.input)!.name,
        unit,
        domain: existing
          ? {
              input: d.input,
              low: unit.toBase(existing.low),
              high: unit.toBase(existing.high),
            }
          : { input: d.input, low: prior.low, high: prior.high },
      };
    });
    return options.sort(
      (a, b) =>
        Number(b.bounds.input === display.input) -
        Number(a.bounds.input === display.input),
    );
  }, [working, output, range, others, display.input, custom]);
  const active =
    available.find((d) => d.bounds.input === chosen) ?? available[0];
  const [all, includeAll] = useState(saved?.inputs.length === available.length);
  // Search the trial axes first. The selector can add any upstream input
  // individually, without enumerating a model's constants during every drag.
  const inputs = useMemo(
    () =>
      active
        ? [
            active,
            ...available.filter((d) => d !== active && (all || d.inTrial)),
          ]
        : [],
    [active, available, all],
  );

  const invalid =
    field !== undefined && (!field.trim() || !Number.isFinite(Number(field)));
  const { result, error } = useMemo(() => {
    try {
      if (!inputs.length)
        return { error: "No editable inputs drive this result." };
      return {
        result: trialTarget(
          working,
          output,
          field === undefined || invalid ? undefined : Number(field),
          inputs.map((d) => d.domain),
        ),
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [working, output, field, inputs, invalid]);
  const draft = useMemo(
    () =>
      result && !invalid
        ? {
            output,
            target: result.target,
            unit: result.unit,
            inputs: inputs.map((d) => d.bounds),
          }
        : undefined,
    [result, output, invalid, inputs],
  );
  useLayoutEffect(() => {
    setValid(!!draft);
    shelf.target.current = draft;
    return () => {
      shelf.target.current = undefined;
    };
  }, [shelf.target, draft, setValid]);
  const driver = result?.drivers[0];
  const converted = useMemo(() => {
    if (!driver) return;
    const { fromBase } = active.unit;
    return {
      ...driver,
      low: fromBase(driver.low),
      high: fromBase(driver.high),
      current: fromBase(driver.current),
      samples: driver.samples.map((p) => ({ ...p, x: fromBase(p.x) })),
      solutions: driver.solutions.map((s) => ({
        ...s,
        value: fromBase(s.value),
      })),
    };
  }, [active, driver]);
  function change(text?: string) {
    edit(text);
    report("");
  }
  function pick(input: string) {
    choose(input);
    expand(false);
    report("");
  }
  function attempt(d: TargetDriver, s: TargetSolution) {
    if (!draft) return;
    try {
      shelf.tryTarget(d.input, s.value, draft);
    } catch (e) {
      report((e as Error).message);
    }
  }
  const rows =
    result?.drivers.flatMap((d, i) =>
      d.solutions
        .filter((s) => s.value !== d.current)
        .map((s) => ({ d, s, unit: inputs[i].unit })),
    ) ?? [];
  return (
    <section className="trial-target" aria-label="Target a result">
      <div className="tt-goal">
        <Target size={15} /> <label htmlFor="trial-target-value">Target</label>
        <input
          id="trial-target-value"
          aria-label="Output target"
          type="number"
          step="any"
          value={field ?? (result ? short(result.current) : "")}
          onChange={(e) => change(e.target.value)}
        />
        <b>{result?.unit}</b>
        <button
          title="Reset target to trial result"
          aria-label="Reset output target"
          onClick={() => change()}
        >
          <RotateCcw size={14} />
        </button>
      </div>
      {active && (
        <div className="tt-axis">
          <span>Vary</span>
          <select
            aria-label="Target input"
            value={active.bounds.input}
            onChange={(e) => pick(e.target.value)}
          >
            {available.map((d) => (
              <option key={d.bounds.input} value={d.bounds.input}>
                {d.label}
              </option>
            ))}
          </select>
          <button
            aria-label="Edit target input range"
            aria-expanded={editing}
            onClick={() => expand(!editing)}
          >
            <SlidersHorizontal size={13} /> Range
          </button>
        </div>
      )}
      {editing && active && (
        <SearchRange
          key={active.bounds.input}
          bounds={active.bounds}
          apply={(b) => {
            customize((old) => [...old.filter((r) => r.input !== b.input), b]);
            expand(false);
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {result && driver && converted && (
        <>
          <TargetChart
            key={driver.input}
            driver={converted}
            unit={result.unit}
            current={result.current}
            target={result.target}
            onChange={(n) =>
              change(n === result.current ? undefined : String(n))
            }
          />
          {invalid ? (
            <p role="alert">Enter a finite result.</p>
          ) : (
            <>
              <div className="tt-caption">
                <strong>
                  {rows.length
                    ? rows.length + (rows.length === 1 ? " option" : " options")
                    : result.target === result.current
                      ? "Drag the target line or enter a value"
                      : "No changes found"}
                </strong>
                {available.some((d) => !d.inTrial && d !== active) ? (
                  <button
                    className="tt-more"
                    aria-pressed={all}
                    onClick={() => includeAll(!all)}
                  >
                    {all
                      ? "Focus on trial inputs"
                      : "Compare all " + available.length + " inputs"}
                  </button>
                ) : (
                  <span>One input at a time</span>
                )}
              </div>
              {driver.error && <p role="status">{driver.error}</p>}
              {!driver.solutions.length && !driver.error && (
                <p role="status">
                  No match found for {driver.label} in this range.
                </p>
              )}
              {issue && <p role="alert">{issue}</p>}
              {rows.map(({ d, s, unit }, i) => (
                <div
                  className="tt-option"
                  data-selected={d.input === driver.input}
                  key={d.input + ":" + i}
                >
                  <div className="tt-line">
                    <button
                      className="tt-name"
                      aria-label={"Show " + d.label + " curve"}
                      aria-pressed={d.input === driver.input}
                      onClick={() => pick(d.input)}
                    >
                      {d.label}
                    </button>
                    <span>{unit.format(d.current)}</span>
                    <ArrowRight size={13} />
                    <strong title={s.text}>{unit.format(s.value)}</strong>
                    <button
                      className="tt-try"
                      aria-label={
                        "Try " + d.label + " at " + unit.format(s.value)
                      }
                      onClick={() => attempt(d, s)}
                    >
                      Try <ChevronRight size={13} />
                    </button>
                  </div>
                  <Margins solution={s} />
                  {shelf.trade.scope && (
                    <StudyResult
                      context={context}
                      input={d.input}
                      value={s.value}
                    />
                  )}
                </div>
              ))}
              {result.drivers.some((d) => d.error && d !== driver) && (
                <details className="tt-errors">
                  <summary>Some inputs could not be solved</summary>
                  {result.drivers
                    .filter((d) => d.error && d !== driver)
                    .map((d) => (
                      <p key={d.input}>
                        {d.label} · {d.error}
                      </p>
                    ))}
                </details>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
