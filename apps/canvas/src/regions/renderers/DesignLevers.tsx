import { withLiveModels } from "../liveModelClient";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { scaleUnitValue, unscaleUnitValue } from "../../notebook/scientific";
import type {
  LeverOptions,
  LeverReading,
  LeverRow,
  findDesignLevers,
} from "../designLevers";
import type { LeverRequest, LeverReply } from "../designLevers.worker";
import type { ImprovementProps } from "./DesignImprovements";
import { display, fmt, shown } from "./designFormatting";
import { studyWorkerPage } from "./studyWorkerPage";
import "../styles/designLevers.css";

type Scan = ReturnType<typeof findDesignLevers>;
type Axis = ImprovementProps["inputs"][number];
type Props = {
  source: ImprovementProps;
  actions: (row: LeverRow, reading: LeverReading | null) => ReactNode;
};

function useScan(
  { page, space, stress, limits, result }: ImprovementProps,
  options?: LeverOptions,
) {
  const request = useMemo(
    () =>
      options &&
      ({
        page: studyWorkerPage(page),
        space,
        stress,
        limits,
        points: result.points,
        options,
      } satisfies LeverRequest),
    [page, space, stress, limits, result, options],
  );
  const [answer, set] = useState<{
    request: LeverRequest;
    reply: LeverReply;
  }>();
  useEffect(() => {
    if (!request) return;
    let worker: Worker | undefined,
      live = true;
    function finish(reply: LeverReply) {
      worker?.terminate();
      if (live && request) set({ request, reply });
      live = false;
    }
    try {
      worker = withLiveModels(
        new Worker(new URL("../designLevers.worker.ts", import.meta.url), {
          type: "module",
        }),
      );
      worker.onmessage = ({ data }: MessageEvent<LeverReply>) => finish(data);
      worker.onerror = worker.onmessageerror = () =>
        finish({
          error:
            "Could not evaluate other inputs. Reopen Design Explorer and try again.",
        });
      worker.postMessage(request);
    } catch (error) {
      finish({ error: (error as Error).message });
    }
    return () => {
      live = false;
      worker?.terminate();
    };
  }, [request]);
  return answer && answer.request === request ? answer.reply : undefined;
}

type Range = {
  axis: Axis;
  enabled: boolean;
  low: string;
  high: string;
  proposed: LeverRow;
};
function initialRanges(scan: Scan, inputs: Axis[]): Range[] {
  const byID = new Map(inputs.map((a) => [a.id, a]));
  return scan.rows.map((proposed) => {
    const axis = byID.get(proposed.input)!;
    return {
      axis,
      enabled: true,
      proposed,
      low: String(unscaleUnitValue(proposed.low - axis.offset, axis.scale)),
      high: String(unscaleUnitValue(proposed.high - axis.offset, axis.scale)),
    };
  });
}
function bound(row: Range, key: "low" | "high") {
  if (!row[key].trim()) return NaN;
  const value = Number(row[key]);
  const { axis, proposed } = row;
  // Preserve original base values when the display conversion rounds.
  for (const base of [proposed[key], proposed.current])
    if (unscaleUnitValue(base - axis.offset, axis.scale) === value) return base;
  return scaleUnitValue(value, axis.scale) + axis.offset;
}
function Settings({
  defaults,
  run,
}: {
  defaults: Range[];
  run: (options?: LeverOptions) => void;
}) {
  const [ranges, set] = useState(defaults);
  const settings = useRef<HTMLDetailsElement>(null);
  const update = (next: Range[]) => {
    set(next);
    run(undefined);
  };
  const selected = ranges.filter((r) => r.enabled);
  const bounds = selected.map((r) => ({
    input: r.axis.id,
    low: bound(r, "low"),
    high: bound(r, "high"),
  }));
  const valid =
    bounds.length > 0 &&
    bounds.every(
      ({ low, high }, i) =>
        Number.isFinite(high - low) &&
        low < high &&
        low <= selected[i].proposed.current &&
        high >= selected[i].proposed.current,
    );
  return (
    <details ref={settings} className="di-options">
      <summary>Input ranges · {selected.length} selected</summary>
      <form
        className="ds-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          run({ inputs: bounds.map((b) => b.input), ranges: bounds });
          settings.current!.open = false;
        }}
      >
        <div className="dw-row">
          <small>Include the current value in each range.</small>
          <div className="dw-actions">
            <button type="button" onClick={() => update(defaults)}>
              Reset ranges
            </button>
            <button
              type="button"
              onClick={() =>
                update(ranges.map((r) => ({ ...r, enabled: false })))
              }
            >
              Clear selection
            </button>
          </div>
        </div>
        <div className="dl-ranges">
          {ranges.map((r, i) => {
            const edit = (patch: Partial<Range>) =>
              update(ranges.map((v, j) => (i === j ? { ...v, ...patch } : v)));
            const name = r.axis.name;
            return (
              <div className="dl-range" key={r.axis.id}>
                <label>
                  <input
                    aria-label={"Test " + name}
                    type="checkbox"
                    checked={r.enabled}
                    onChange={(e) => edit({ enabled: e.target.checked })}
                  />
                  <span>
                    {name}
                    <small>{display(r.proposed.current, r.axis)}</small>
                  </span>
                </label>
                {(["low", "high"] as const).map((k) => (
                  <label key={k}>
                    {k === "low" ? "Lower" : "Upper"} {r.axis.unit}
                    <input
                      aria-label={
                        name + (k === "low" ? " lower bound" : " upper bound")
                      }
                      type="number"
                      step="any"
                      required
                      disabled={!r.enabled}
                      value={r[k]}
                      onChange={(e) => edit({ [k]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
            );
          })}
        </div>
        {!valid && (
          <small role="alert">
            {!bounds.length
              ? "Choose at least one input."
              : "Enter increasing bounds around each current value."}
          </small>
        )}
        <div>
          <button type="submit" className="ds-primary" disabled={!valid}>
            Run scan
          </button>
        </div>
      </form>
    </details>
  );
}

function caseLabel(
  source: ImprovementProps,
  reading: LeverReading,
  index: number,
) {
  const limiting = reading.limiting[index];
  const ci = limiting?.caseIndex ?? reading.worstCases[index];
  if (ci === null) return "Unresolved";
  const name = source.problem.cases[ci].name;
  return !limiting || limiting.kind === "baseline"
    ? name
    : name + " · " + limiting.kind + " " + limiting.index;
}
function change(from: number, to: number, axis: Axis) {
  const first = shown(from, axis),
    second = shown(to, axis);
  return first !== second && fmt(first) === fmt(second)
    ? first + " → " + second + " " + axis.unit
    : fmt(first) + " → " + display(to, axis);
}

function Goals({
  source,
  reading,
  baseline,
  reset,
}: {
  source: ImprovementProps;
  reading: LeverReading;
  baseline: LeverReading | null;
  reset?: LeverReading | null;
}) {
  const { problem, limits } = source;
  return (
    <div className="dl-goals">
      {problem.goals.map((goal, i) => {
        const limit = limits[goal.id];
        if (limit === undefined) return null;
        const value = reading.scores[i];
        const margin =
          value === null
            ? null
            : goal.mode === "max"
              ? value - limit
              : limit - value;
        const rows = [
          ["Original best", baseline],
          ["Expanded", reading],
          ...(reset ? [["Reset", reset] as const] : []),
        ] as const;
        return (
          <div key={goal.id}>
            <div className="dw-row">
              <b>
                {goal.name}
                {goal.mode === "target" ? " error" : ""}{" "}
                {goal.mode === "max" ? "≥" : "≤"} {fmt(limit)} {goal.unit}
              </b>
              {margin !== null && (
                <b data-pass={margin >= 0}>
                  {margin < 0 ? "Short by " : "Margin "}
                  {fmt(Math.abs(margin))} {goal.unit}
                </b>
              )}
            </div>
            <div className="dl-values">
              {rows.map(([label, r]) => {
                const score = r?.scores[i] ?? null;
                const meets =
                  score !== null &&
                  (goal.mode === "max" ? score >= limit : score <= limit);
                // A rounded near miss should never look equal to the target.
                const close =
                  score !== null &&
                  [limit, ...rows.map(([, v]) => v?.scores[i])].some(
                    (v) => v != null && score !== v && fmt(score) === fmt(v),
                  );
                return (
                  <div
                    key={label}
                    title={
                      r
                        ? String(score) + " · " + caseLabel(source, r, i)
                        : undefined
                    }
                  >
                    <small>{label}</small>
                    <b data-pass={score === null ? undefined : meets}>
                      {score === null
                        ? "—"
                        : close
                          ? String(score)
                          : fmt(score)}
                    </b>
                  </div>
                );
              })}
            </div>
            <small>
              Limiting case ·{" "}
              {baseline &&
              caseLabel(source, baseline, i) !== caseLabel(source, reading, i)
                ? caseLabel(source, baseline, i) + " → "
                : ""}
              {caseLabel(source, reading, i)}
            </small>
          </div>
        );
      })}
    </div>
  );
}

function Detail({
  source,
  actions,
  row,
  axis,
  baseline,
}: Props & { row: LeverRow; axis: Axis; baseline: LeverReading | null }) {
  const [near, selectNear] = useState(false);
  const { best, nearest } = row;
  const reading = near ? nearest : best;
  const others = source.problem.variables.filter(
    (v) => reading?.inputs[v.id] !== baseline?.inputs[v.id],
  );
  const alternate =
    nearest && best && nearest.inputs[row.input] !== best.inputs[row.input];
  return (
    <section aria-label="Expanded design">
      <h3>
        {row.name}
        <small>
          {row.matched}/{row.tested} matches
          {row.unresolved ? " · " + row.unresolved + " unresolved" : ""}
        </small>
      </h3>
      {alternate && (
        <div
          role="group"
          aria-label="Expanded design choices"
          className="dw-actions ds-switch"
        >
          <button aria-pressed={!near} onClick={() => selectNear(false)}>
            Best score
          </button>
          <button aria-pressed={near} onClick={() => selectNear(true)}>
            Closest match
          </button>
        </div>
      )}
      {reading ? (
        <>
          <div>
            <b
              className="di-change"
              title={String(shown(reading.inputs[row.input], axis))}
            >
              {change(row.current, reading.inputs[row.input], axis)}
            </b>
            <small>
              {near
                ? "Smallest tested change to this input among matches."
                : "Strongest sample with this additional input."}{" "}
              {reading.pass === true
                ? "Checks pass."
                : reading.pass === false
                  ? "A check fails."
                  : "Checks unresolved."}
            </small>
          </div>
          <Goals
            source={source}
            reading={reading}
            baseline={baseline}
            reset={near ? undefined : row.reset}
          />
          {!near && (
            <small>
              {row.reset
                ? "Restoring only " +
                  row.name +
                  " to " +
                  display(row.current, axis) +
                  (row.reset.match
                    ? " meets all limits and checks."
                    : row.reset.pass === null || row.reset.scores.includes(null)
                      ? " leaves unresolved results."
                      : reading.match
                        ? " loses the match."
                        : " also misses the requirements.")
                : "Reset comparison unavailable."}
            </small>
          )}
          <div>
            <b>{baseline ? "Other changes" : "Other inputs"}</b>
            {others.map((v) => (
              <div className="ds-row" key={v.id}>
                <span>{v.name}</span>
                <b title={String(shown(reading.inputs[v.id], v))}>
                  {baseline
                    ? change(baseline.inputs[v.id], reading.inputs[v.id], v)
                    : display(reading.inputs[v.id], v)}
                </b>
              </div>
            ))}
            {!others.length && (
              <small>All original variables stay at their prior values.</small>
            )}
          </div>
          <details>
            <summary>All goals and design inputs</summary>
            {source.problem.goals.map((g, i) => (
              <div key={g.id} className="dw-row">
                <span>
                  {g.name}
                  {g.mode === "target" ? " error" : ""}
                </span>
                <b>
                  {fmt(reading.scores[i])} {g.unit}
                </b>
              </div>
            ))}
            {[axis, ...source.problem.variables].map((v) => (
              <div key={v.id} className="dw-row">
                <span>{v.name}</span>
                <b title={String(shown(reading.inputs[v.id], v))}>
                  {display(reading.inputs[v.id], v)}
                </b>
              </div>
            ))}
          </details>
        </>
      ) : (
        <small>
          {row.tested
            ? "No resolved design for this input."
            : "This input was outside the evaluation budget. Try a smaller selection."}
        </small>
      )}
      <div className="ds-stack" key={String(near)}>
        {actions(row, reading)}
      </div>
    </section>
  );
}

function Results({ source, actions, scan }: Props & { scan: Scan }) {
  const [index, select] = useState(0);
  const row = scan.rows[index];
  const count = scan.rows.filter((r) => r.matched > 0).length;
  const axes = new Map(source.inputs.map((a) => [a.id, a]));
  if (!row)
    return (
      <div role="status">
        No other editable inputs drive the selected goals or checks. Variables,
        constants, case overrides and uncertainty axes are excluded.
      </div>
    );
  return (
    <>
      <div role="status">
        <b>
          {count
            ? count +
              " of " +
              scan.rows.length +
              (scan.rows.length === 1 ? " input" : " inputs") +
              " yielded a match"
            : "No matching design found in these ranges"}
        </b>
        <small>
          {scan.baselineMatches} original matches ·{" "}
          {scan.designs.toLocaleString()} designs tested ·{" "}
          {scan.evaluations.toLocaleString()} evaluations
          {scan.partial ? " · Partial scan. Try fewer inputs." : ""}
        </small>
      </div>
      <div className="di-results dl-results">
        <div>
          <div
            className="di-list"
            role="group"
            aria-label="Other inputs tested"
          >
            {scan.rows.map((r, i) => {
              const axis = axes.get(r.input)!;
              return (
                <button
                  key={r.input}
                  aria-pressed={i === index}
                  onClick={() => select(i)}
                >
                  <span>
                    {r.name}
                    <small>
                      {r.best
                        ? change(r.current, r.best.inputs[r.input], axis)
                        : display(r.current, axis)}
                    </small>
                  </span>
                  <b data-pass={!!r.matched}>
                    {r.matched
                      ? "Match"
                      : !r.tested
                        ? "Untested"
                        : !r.best
                          ? "Unresolved"
                          : "No match"}
                  </b>
                </button>
              );
            })}
          </div>
          <small>
            Each trial adds one input and retunes the original variables. Check
            the proposed range against measurements.
          </small>
        </div>
        <Detail
          key={row.input}
          source={source}
          actions={actions}
          row={row}
          axis={axes.get(row.input)!}
          baseline={scan.baseline}
        />
      </div>
    </>
  );
}

function Scans({ source, actions, initial }: Props & { initial: Scan }) {
  const [options, run] = useState<LeverOptions | null | undefined>(null);
  const reply = useScan(source, options ?? undefined);
  const defaults = useMemo(
    () => initialRanges(initial, source.inputs),
    [initial, source.inputs],
  );
  return (
    <>
      {!!defaults.length && <Settings defaults={defaults} run={run} />}
      {options === null ? (
        <Results source={source} actions={actions} scan={initial} />
      ) : options === undefined ? (
        <small>Run the scan to test these settings.</small>
      ) : !reply ? (
        <div role="status" className="dw-row">
          Testing other inputs…
          <button onClick={() => run(undefined)}>Cancel scan</button>
        </div>
      ) : "error" in reply ? (
        <div role="alert">{reply.error}</div>
      ) : (
        <Results source={source} actions={actions} scan={reply.result} />
      )}
    </>
  );
}

const initialOptions: LeverOptions = {};
export function DesignLevers(props: Props) {
  const { source } = props;
  const reply = useScan(source, initialOptions);
  return (
    <>
      <div>
        Explore inputs held fixed by this search. Keep the same limits, checks
        and{" "}
        {source.problem.cases.length === 1
          ? "nominal case"
          : source.problem.cases.length + " cases"}
        {source.stress ? " including saved deviations" : ""}.
      </div>
      {!reply ? (
        <div role="status" className="dw-row">
          Testing other inputs…
          <button onClick={source.close}>Cancel scan</button>
        </div>
      ) : "error" in reply ? (
        <div role="alert">{reply.error}</div>
      ) : (
        <Scans {...props} initial={reply.result} />
      )}
    </>
  );
}
