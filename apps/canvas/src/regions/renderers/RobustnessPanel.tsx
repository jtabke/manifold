import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Sparkles, X, ArrowUpRight, SlidersHorizontal } from "lucide-react";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import type { TradeScope } from "../candidateCases";
import type { Page } from "../document";
import {
  robustnessInputs,
  robustnessSampleLimit,
  type candidateRobustness,
  type RobustnessRequest,
} from "../candidateRobustness";
import { useRobustnessWork, type RobustnessDraft } from "./robustnessWork";
import "../styles/robustness.css";
import { RobustOptimizer, type DesignAxis } from "./RobustOptimizer";

type Shelf = ReturnType<typeof useCandidateShelf>;
type Options = ReturnType<typeof robustnessInputs>;
type Result = ReturnType<typeof candidateRobustness>;
type Row = Result["rows"][number];
type Props = {
  shelf: Shelf;
  trial?: Page;
  study: NonNullable<Shelf["trade"]["study"]>;
  scope: TradeScope;
  report: (s: string) => void;
};
const format = (v: number | null) =>
  v === null ? "—" : String(Number(v.toPrecision(6)));
const num = (s: string) => (s.trim() ? Number(s) : NaN);
const caption = (v: { label: string; unit: string }) =>
  [v.label, v.unit].filter(Boolean).join(" · ");

function prepare(
  d: RobustnessDraft,
  scope: TradeScope,
  o: Options,
  auto: number,
): { request?: RobustnessRequest; error?: string } {
  if (!d.ranges.length) return {};
  const { objective } = o;
  if (d.mode !== "checks" && !Number.isFinite(num(d.target)))
    return { error: "Enter a target for " + objective.label + "." };
  if (d.mode !== "checks" && d.targetUnit !== objective.unit)
    return { error: "The display unit changed. Enter the target again." };
  for (const r of d.ranges) {
    const input = o.inputs.find((a) => a.input === r.input);
    if (!input || input.unit !== r.unit)
      return {
        error:
          "An input or unit changed. Remove that range and select it again.",
      };
    const low = num(r.low),
      high = num(r.high);
    if (
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      low >= high ||
      low > 0 ||
      high < 0
    )
      return {
        error:
          "Enter increasing deviations that include zero for " +
          input.label +
          ".",
      };
  }
  const samples = d.samples === "" ? auto : num(d.samples);
  const seed = num(d.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295)
    return { error: "Enter a whole seed from 0 to 4294967295." };
  if (!Number.isInteger(samples) || samples < 2)
    return {
      error:
        auto < 2
          ? d.corners
            ? "Turn off Test extremes or compare fewer designs, inputs or cases to fit the evaluation budget."
            : "Choose fewer candidates, cases or inputs to fit two draws."
          : "Use at least two whole draws.",
    };
  return {
    request: {
      ...scope,
      output: objective.output,
      samples,
      seed,
      ...(d.corners ? { corners: true } : {}),
      ranges: d.ranges.map(({ input, low, high, unit }) => ({
        input,
        low: num(low),
        high: num(high),
        unit,
      })),
      ...(d.mode !== "checks"
        ? {
            target: {
              value: num(d.target),
              unit: objective.unit,
              mode: d.mode,
            },
          }
        : {}),
    },
  };
}

export function RobustnessPanel(props: Props) {
  const { shelf, scope } = props;
  const { page, variations } = shelf;
  const initial = useMemo<RobustnessDraft>(
    () => ({
      plot: scope.plot,
      ranges: [],
      samples: "",
      seed: String(
        page.plots.find((p) => p.id === scope.plot)?.study?.space?.uncertainty
          ?.seed ?? 1,
      ),
      mode: "checks",
      target: "",
    }),
    [page, scope.plot],
  );
  const draft = variations?.plot === scope.plot ? variations : initial;
  const discovery = useMemo(() => {
    try {
      return { options: robustnessInputs(page, scope.plot, draft.output) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [page, scope.plot, draft.output]);
  return (
    <section className="rb-panel" aria-label="Candidate robustness">
      {discovery.options ? (
        <Comparison
          key={scope.plot}
          {...props}
          options={discovery.options}
          draft={draft}
        />
      ) : (
        <div className="cs-error" role="alert">
          {discovery.error}
          <button onClick={() => shelf.editVariations(undefined)}>
            Reset inputs
          </button>
        </div>
      )}
    </section>
  );
}

function Comparison({
  shelf,
  trial,
  study,
  scope,
  report,
  options,
  draft,
}: Props & { options: Options; draft: RobustnessDraft }) {
  const { ids, page, editVariations, trade, robustness } = shelf;
  const saved = shelf.replay?.entry.request;
  const [restore, setRestore] = useState(() =>
    saved &&
    !shelf.replay?.compare &&
    saved.plot === scope.plot &&
    "from" in saved
      ? saved
      : undefined,
  );
  const [optimizing, optimize] = useState(!!restore);
  const [axes, editAxes] = useState<DesignAxis[]>(
    () =>
      restore?.inputs.map((a) => ({
        input: a.input,
        label:
          options.inputs.find((v) => v.input === a.input)?.label ??
          "Unavailable",
        unit: a.unit ?? "",
        low: String(a.low),
        high: String(a.high),
      })) ?? [],
  );
  const { ranges } = draft;
  const { inputs, outputs, objective } = options;
  const count = ids.length + Number(!!trial);
  const limit = (count: number) =>
    robustnessSampleLimit(
      count,
      scope.caseIndex === "all" ? study.cases.length : 1,
      ranges.length || 1,
      study.requirements.length,
      draft.corners,
    );
  // Keep the same draws when a search result joins the comparison as a trial.
  const withTrial = limit(ids.length + 1);
  const auto = Math.min(
    withTrial >= 2 || trial ? withTrial : limit(count),
    128,
  );
  const { request, error } = useMemo(
    () => prepare(draft, scope, options, auto),
    [draft, scope, options, auto],
  );
  const reply = useRobustnessWork(page, ids, request, trial);
  const result = reply && "result" in reply ? reply.result : undefined;
  const issue = error ?? (reply && "error" in reply ? reply.error : undefined);
  useLayoutEffect(() => {
    robustness.current = result ? request : undefined;
    return () => {
      robustness.current = undefined;
    };
  }, [robustness, request, result]);
  const { setCapture } = shelf;
  useLayoutEffect(() => {
    if (optimizing) return;
    setCapture(result ? request : undefined);
    return () => setCapture(undefined);
  }, [result, request, optimizing, setCapture]);
  const edit = (next: Partial<RobustnessDraft>) =>
    editVariations({ ...draft, ...next });
  const available = inputs.filter(
    (a) => !ranges.some((r) => r.input === a.input),
  );
  const selected = result?.rows.find((r) => r.id === trade.selectedId);
  const detail = useRef<HTMLDivElement>(null);
  const ranked = useMemo(
    () =>
      result?.rows
        .slice()
        .sort(
          (a, b) =>
            b.passed - a.passed ||
            a.unresolved - b.unresolved ||
            (b.corners?.passed ?? 0) - (a.corners?.passed ?? 0),
        ),
    [result],
  );
  const inspect = (id: string) => {
    trade.select(id);
    const pane = detail.current;
    if (pane) {
      pane.scrollTop = 0;
      if (pane.parentElement!.clientWidth <= 720)
        pane.scrollIntoView({ block: "nearest" });
    }
  };
  const add = (id: string) => {
    const a = available.find((i) => i.input === id);
    if (!a) return;
    const delta = Number((Math.abs(a.current) * 0.01 || 1).toPrecision(5));
    edit({
      ranges: [
        ...ranges,
        { input: id, unit: a.unit, low: String(-delta), high: String(delta) },
      ],
    });
  };
  return (
    <>
      <div className="rb-setup">
        <div className="rb-flex">
          <strong>
            <SlidersHorizontal size={13} />
            Test variations
          </strong>
          <select
            aria-label="Robustness case"
            value={scope.caseIndex}
            onChange={(e) =>
              trade.setScope({
                ...scope,
                caseIndex:
                  e.target.value === "all" ? "all" : Number(e.target.value),
              })
            }
          >
            <option value="all">All {study.cases.length} cases</option>
            {study.cases.map((c) => (
              <option key={c.caseIndex} value={c.caseIndex}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="rb-fields">
          <select
            aria-label="Robustness output"
            value={objective.output}
            onChange={(e) =>
              edit({ output: e.target.value, target: "", mode: "checks" })
            }
          >
            {outputs.map((o) => (
              <option key={o.output} value={o.output}>
                {caption(o)}
              </option>
            ))}
          </select>
          <select
            aria-label="Robustness goal"
            value={draft.mode}
            onChange={(e) =>
              edit({ mode: e.target.value as RobustnessDraft["mode"] })
            }
          >
            <option value="checks">Checks only</option>
            <option value="atLeast">≥ At least</option>
            <option value="atMost">≤ At most</option>
          </select>
          {draft.mode !== "checks" && (
            <input
              type="number"
              step="any"
              aria-label="Robustness target"
              placeholder="Target"
              value={draft.target}
              onChange={(e) =>
                edit({ target: e.target.value, targetUnit: objective.unit })
              }
            />
          )}
        </div>
        {ranges.length > 0 && (
          <div className="rb-range rb-labels">
            <span>Deviation</span>
            <span>Lower</span>
            <span>Upper</span>
          </div>
        )}
        {ranges.map((r) => {
          const a = inputs.find((i) => i.input === r.input);
          const label = a?.label ?? "Unavailable";
          return (
            <div key={r.input} className="rb-range">
              <span title={a ? caption(a) : r.input}>
                {a ? caption(a) : label}
              </span>
              {(["low", "high"] as const).map((k) => (
                <input
                  key={k}
                  type="number"
                  step="any"
                  aria-label={
                    label + (k === "low" ? " lower" : " upper") + " deviation"
                  }
                  value={r[k]}
                  onChange={(e) =>
                    edit({
                      ranges: ranges.map((item) =>
                        r === item ? { ...r, [k]: e.target.value } : item,
                      ),
                    })
                  }
                />
              ))}
              <button
                aria-label={"Remove deviation for " + label}
                onClick={() =>
                  edit({ ranges: ranges.filter((item) => r !== item) })
                }
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
        <select
          className="rb-add"
          aria-label="Add uncertain input"
          value=""
          disabled={!available.length}
          onChange={(e) => add(e.target.value)}
        >
          <option value="">+ Add uncertain input</option>
          {available.map((a) => (
            <option key={a.input} value={a.input}>
              {caption(a)}
            </option>
          ))}
        </select>
        <div className="rb-fields">
          <label>
            Draws
            <input
              type="number"
              min={2}
              step={1}
              placeholder={"Auto · " + auto}
              value={draft.samples}
              onChange={(e) => edit({ samples: e.target.value })}
            />
          </label>
          <label>
            Seed
            <input
              type="number"
              min={0}
              step={1}
              value={draft.seed}
              onChange={(e) => edit({ seed: e.target.value })}
            />
          </label>
        </div>
        <label
          className="rb-extremes"
          title="Check every combination of lower and upper deviations separately from the draws."
        >
          <input
            type="checkbox"
            checked={draft.corners ?? false}
            onChange={(e) => edit({ corners: e.target.checked })}
          />
          Test extremes
          {ranges.length > 0 && ranges.length < 20 && (
            <span> · {2 ** ranges.length} combinations</span>
          )}
        </label>
        <small>
          Offsets apply after case overrides. Starting ranges are examples. Each
          design gets the same independent uniform draws.
        </small>
        {issue && <div role="alert">{issue}</div>}
      </div>
      {optimizing ? (
        <RobustOptimizer
          axes={axes}
          edit={editAxes}
          shelf={shelf}
          trial={trial}
          base={result ? request : undefined}
          issue={issue}
          options={options}
          restore={restore}
          close={() => {
            setRestore(undefined);
            optimize(false);
          }}
        />
      ) : ranked && selected && result && request ? (
        <>
          <div className="rb-compare">
            <div className="rb-heading">
              <button
                className="ro-optimize"
                aria-pressed="false"
                onClick={() => optimize(true)}
              >
                Optimize design
              </button>
              <span>
                {request.corners ? "Draws · Extremes" : "Passing draws"}
              </span>
            </div>
            <div className="rb-ranking">
              {ranked.map((r) => (
                <button
                  key={r.id}
                  aria-pressed={r.id === selected.id}
                  aria-label={"Inspect robustness of " + r.label}
                  onClick={() => inspect(r.id)}
                >
                  <span title={r.label}>{r.label}</span>
                  <span
                    className="rb-track"
                    title={
                      r.failed + " failed · " + r.unresolved + " unresolved"
                    }
                  >
                    <i
                      style={{ width: (r.passed / result.samples) * 100 + "%" }}
                    />
                    <i
                      style={{
                        width: (r.unresolved / result.samples) * 100 + "%",
                      }}
                    />
                  </span>
                  <b>
                    {r.passed}/{result.samples}
                    {r.corners && (
                      <span
                        className="rb-count"
                        data-pass={
                          r.corners.failed === 0 && r.corners.unresolved === 0
                        }
                      >
                        {" "}
                        · {r.corners.passed}/{2 ** ranges.length}
                      </span>
                    )}
                  </b>
                </button>
              ))}
            </div>
            <small>Sample counts only. They do not predict reliability.</small>
          </div>
          <div className="rb-detail" ref={detail}>
            <Detail
              key={selected.id}
              row={selected}
              options={options}
              shelf={shelf}
              request={request}
              report={report}
            />
          </div>
        </>
      ) : (
        <div className="rb-empty" role="status">
          {issue ? (
            "Review the settings to resume the comparison."
          ) : request ? (
            "Testing " + count + " designs…"
          ) : (
            <>
              <b>Which designs still pass when inputs vary?</b>
              <span>
                Add an input and enter deviations around each design. Use
                negative values below the original and positive values above it.
              </span>
            </>
          )}
        </div>
      )}
    </>
  );
}

function Detail({
  row,
  options,
  shelf,
  request,
  report,
}: {
  row: Row;
  options: Options;
  shelf: Shelf;
  request: RobustnessRequest;
  report: Props["report"];
}) {
  const { objective, inputs } = options;
  const { worst, baseline, corners } = row;
  const name = (id: string) => inputs.find((a) => a.input === id)!;
  const describe = (v: {
    name: string;
    pass: boolean | null;
    value: number;
    deviations: { input: string; value: number }[];
  }) => (
    <div className="rb-worst">
      Worst {objective.label} · {format(v.value)} {objective.unit}
      <br />
      {v.name} · {v.pass === null ? "Unresolved" : v.pass ? "Pass" : "Fail"}
      <br />
      {v.deviations
        .map(
          (d) =>
            name(d.input).label +
            " " +
            (d.value > 0 ? "+" : "") +
            format(d.value) +
            " " +
            name(d.input).unit,
        )
        .join(" · ")}
    </div>
  );
  const explore = (input: string) => {
    try {
      shelf.explore(row.id, input);
      report("");
    } catch (e) {
      report((e as Error).message);
    }
  };
  const ask = () =>
    shelf.ask(
      [objective.output, ...request.ranges.map((r) => r.input)],
      "Compare " +
        row.label +
        " against the visible designs using the robustness settings on the candidate shelf. Inspect the same draws and cases. Report any endpoint tests separately. Explain which deviations change the pass decision, what to measure first and which assumptions still need evidence. Leave the worksheet unchanged.",
    );
  return (
    <>
      <div className="rb-flex">
        <strong>{row.label}</strong>
        <button aria-label="Ask about robustness" onClick={ask}>
          <Sparkles size={13} />
          Ask
        </button>
      </div>
      <div className="rb-tally">
        <b>{row.passed} pass</b>
        <span>{row.failed} fail</span>
        <span>{row.unresolved} unresolved</span>
      </div>
      {corners && (
        <details
          className="rb-corners"
          data-pass={!corners.failed && !corners.unresolved}
        >
          <summary>
            Extremes · {corners.passed} pass · {corners.failed} fail
            {corners.unresolved
              ? " · " + corners.unresolved + " unresolved"
              : ""}
          </summary>
          {corners.worst && describe(corners.worst)}
          <small>
            Every endpoint combination was checked. Interior values can behave
            differently.
          </small>
        </details>
      )}
      <div className="rb-metric">
        {caption(objective)} · Baseline {format(baseline.value)} (
        {baseline.pass === null
          ? "unresolved"
          : baseline.pass
            ? "pass"
            : "fail"}
        )
      </div>
      <div className="rb-stats">
        {(
          [
            ["P05", row.p05],
            ["Median", row.p50],
            ["P95", row.p95],
          ] as const
        ).map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{format(v)}</b>
          </div>
        ))}
      </div>
      {row.resolved < request.samples && (
        <small>{row.resolved} draws with all readings</small>
      )}
      <strong>Measurement priority</strong>
      <small>
        {row.drivers[0]?.flips
          ? "Draws that switched pass or fail when only this offset was removed."
          : corners?.failed && row.passed === request.samples
            ? "All draws passed. Check the failed extremes before relying on these ranges."
            : "No observed pass or fail switches when removing one offset at a time."}
      </small>
      {row.drivers.map((d) => (
        <div className="rb-driver" key={d.input}>
          <div className="rb-flex">
            <button
              onClick={() => explore(d.input)}
              aria-label={
                "Explore " + name(d.input).label + " for " + row.label
              }
            >
              {name(d.input).label}
              <ArrowUpRight size={12} />
            </button>
            <b>{d.flips} changed</b>
          </div>
          <small>
            {d.rescued} fail → pass · {d.lost} pass → fail
            {d.unresolved ? " · " + d.unresolved + " unresolved" : ""}
          </small>
        </div>
      ))}
      <details>
        <summary>
          Case results{worst ? " · Worst draw " + worst.draw : ""}
        </summary>
        {worst && describe(worst)}
        {row.cases.map((c) => (
          <div key={c.caseIndex}>
            {c.name} · {c.passed} pass · {c.failed} fail · {c.unresolved}{" "}
            unresolved
          </div>
        ))}
      </details>
    </>
  );
}
