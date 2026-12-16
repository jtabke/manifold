import { useLayoutEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  ChevronRight,
  Sparkles,
} from "lucide-react";
import {
  crossoverOptions,
  crossoverSampleLimit,
  type CrossoverRequest as Request,
  type CrossoverResult as Result,
  type CrossoverEvent,
} from "../candidateCrossover";
import { candidateHeaders } from "../candidateDesigns";
import type { Page } from "../document";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import { studySpace } from "../studySpace";
import { responseQuantity } from "../responsePlot";
import { project } from "../worksheetProjection";
import { preferredWorksheetUnit } from "../worksheetDisplayUnit";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { useCrossovers } from "./useCrossovers";
import { CrossoverPlot } from "./CrossoverPlot";
import "../styles/crossoverLens.css";

type Shelf = ReturnType<typeof useCandidateShelf>;
const titles = {
  lead: "Lead changes",
  check: "Check changes",
  target: "Target crossed",
  case: "Limiting case changes",
};
const rank = { lead: 0, target: 1, check: 2, case: 3 };
const show = (v: number) => String(Number(v.toPrecision(6)));
const number = (s: string) => (s.trim() ? Number(s) : NaN);

function firstEvent(r: Result) {
  return r.events.reduce<CrossoverEvent | undefined>(
    (best, e) => (!best || rank[e.kind] < rank[best.kind] ? e : best),
    undefined,
  );
}

function describeSwitch(result: Result, event: CrossoverEvent) {
  const { input, output, points } = result;
  const left = points[event.left].value,
    right = points[event.right].value;
  const range =
    show(left) === show(right) ? [left, right] : [show(left), show(right)];
  const what =
    event.kind === "lead" || event.kind === "target"
      ? " for " + output.label
      : "";
  return (
    input.label +
    " " +
    range.join("–") +
    (input.unit ? " " + input.unit : "") +
    " · " +
    titles[event.kind].toLowerCase() +
    what
  );
}

function EventList({
  result,
  index,
  jump,
}: {
  result: Result;
  index: number;
  jump: (i: number) => void;
}) {
  const events = useMemo(
    () => [...result.events].sort((a, b) => rank[a.kind] - rank[b.kind]),
    [result],
  );
  if (!events.length)
    return (
      <p>No switch observed at these samples. Try another range or input.</p>
    );
  return (
    <div className="cx-events" aria-label="Observed changes">
      {events.map(({ kind, design, left, right }) => {
        const a = result.points[left],
          b = result.points[right];
        const name = design === undefined ? "" : design === 0 ? "A · " : "B · ";
        const title = name + titles[kind];
        const same = show(a.value) === show(b.value);
        return (
          <div key={[kind, design, left].join("/")} data-kind={kind}>
            <strong>{title}</strong>
            <div>
              {[left, right].map((i) => (
                <button
                  key={i}
                  aria-pressed={i === index}
                  title={
                    String(result.points[i].value) + " " + result.input.unit
                  }
                  aria-label={title + " at " + result.points[i].value}
                  onClick={() => jump(i)}
                >
                  {same
                    ? String(result.points[i].value)
                    : show(result.points[i].value)}
                </button>
              ))}
              {result.input.unit}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Readings({
  result,
  request,
  shelf,
  active = shelf?.crossover,
  note,
}: {
  result: Result;
  request: Request;
  shelf?: Shelf;
  active?: Shelf["crossover"];
  note?: string;
}) {
  const [cursor, move] = useState<number>();
  const [error, report] = useState("");
  const initial = useMemo(
    () => firstEvent(result)?.left ?? Math.floor(result.points.length / 2),
    [result],
  );
  const index =
    cursor === undefined ? initial : Math.min(cursor, result.points.length - 1);
  const point = result.points[index];
  const setCapture = shelf?.setCapture;
  useLayoutEffect(() => {
    if (!active) return;
    active.current = { request, value: point.value };
    return () => {
      active.current = undefined;
    };
  }, [active, request, point]);
  useLayoutEffect(() => {
    setCapture?.(request);
    return () => setCapture?.(undefined);
  }, [request, setCapture]);
  const step = (n: number) => {
    report("");
    move(n);
  };
  const { leader } = point;
  const [a, b] = point.readings.map((r) => r.value);
  const gap = a === null || b === null ? undefined : Math.abs(a - b);
  const margin =
    gap !== undefined && Number.isFinite(gap)
      ? " by " + show(gap) + " " + result.output.unit
      : "";

  return (
    <>
      <div className="cx-graphic">
        <CrossoverPlot
          result={result}
          request={request}
          index={index}
          onIndex={step}
        />
        <div className="cx-bottom">
          <span>
            {leader !== null
              ? (leader === 0 ? "A" : "B") +
                " leads on " +
                result.output.label +
                margin
              : point.readings.some((r) => r.value === null)
                ? "Unresolved comparison"
                : "Equal readings"}
          </span>
          {shelf &&
            ([0, 1] as const).map((i) => (
              <button
                key={i}
                title="Preview this design and shared input on the worksheet. Case overrides stay in the study."
                onClick={() => {
                  try {
                    report("");
                    shelf.tryCrossover(i, request, point.value);
                  } catch (e) {
                    report((e as Error).message);
                  }
                }}
              >
                Try {i === 0 ? "A" : "B"} <ArrowRight size={12} />
              </button>
            ))}
        </div>
        {note && <p className="il-note">{note}</p>}
        {error && <div role="alert">{error}</div>}
      </div>
      <div className="cx-notes">
        <div className="cx-heading">
          <strong>Observed changes</strong>
          {shelf && (
            <button
              aria-label="Ask about crossovers"
              onClick={() =>
                shelf.ask(
                  [request.input, request.output],
                  "Inspect the live crossover comparison and its selected value. Compare both sides of each important switch, distinguish checks from the target and explain what to measure next. Leave the worksheet unchanged.",
                )
              }
            >
              <Sparkles size={13} />
              Ask
            </button>
          )}
        </div>
        <small>
          {result.points.length} samples · {result.evaluations} case
          evaluations. Intervals bracket observed changes. Other changes may be
          missed.
        </small>
        {!!result.overrides.length && (
          <small className="cx-alert">
            Input fixed by {result.overrides.join(", ")}.
          </small>
        )}
        <EventList result={result} index={index} jump={step} />
      </div>
    </>
  );
}

export function CrossoverPreview({
  shelf,
  request,
  note,
}: {
  shelf: Shelf;
  request: Request;
  note?: string;
}) {
  const reply = useCrossovers(shelf.page, [request])?.get(
    JSON.stringify(request),
  );
  return reply?.result ? (
    <Readings
      active={shelf.crossover}
      request={request}
      result={reply.result}
      note={note}
    />
  ) : (
    <p role="status">{reply?.error ?? "Replaying crossover…"}</p>
  );
}

function defaults(page: Page, plot: string, output: string) {
  const space = studySpace(page, plot)!;
  const goal = [space.objective, ...(space.objectives ?? [])].find(
    (o) => o.id === output,
  );
  const mode = goal?.mode === "min" ? "min" : "max";
  const limit = page.problems?.find((p) => p.id === plot)?.limits?.[output];
  const p = project(page),
    q = responseQuantity(p, output);
  if (!q || !goal || goal.mode === "target" || limit === undefined)
    return { mode, target: "" } as const;
  const unit =
    preferredWorksheetUnit(
      q,
      page.regions.find((r) => r.id === output)?.displayUnit,
    ) ??
    worksheetInputUnit(
      p.kinds[output] === "quantity" ? p.statements.get(output) : undefined,
      q,
    );
  return { mode, target: String(unit.fromBase(limit)) } as const;
}

type Bounds = { input: string; unit: string; low: string; high: string };

export function CrossoverLens({ shelf }: { shelf: Shelf }) {
  const { trade, page, ids, visibleTrial: trial } = shelf;
  const scope = trade.scope!,
    study = trade.study!;
  const saved = shelf.replay?.entry.request;
  const restore =
    saved && "pair" in saved && saved.plot === scope.plot ? saved : undefined;
  const space = studySpace(page, scope.plot)!;
  const limits = page.problems?.find((p) => p.id === scope.plot)?.limits;
  const start =
    [space.objective, ...(space.objectives ?? [])].find(
      (g) => g.mode !== "target" && limits?.[g.id] !== undefined,
    ) ?? space.objective;
  const [output, setOutput] = useState(restore?.output ?? start.id);
  const [mode, setMode] = useState<Request["mode"]>(
    () => restore?.mode ?? defaults(page, scope.plot, output).mode,
  );
  const [target, setTarget] = useState(() =>
    restore
      ? String(restore.target ?? "")
      : defaults(page, scope.plot, output).target,
  );
  const [samples, setSamples] = useState(
    restore ? String(restore.samples) : "",
  );
  const [chosen, select] = useState<Request["pair"] | undefined>(restore?.pair);
  const [axis, setAxis] = useState<string | undefined>(restore?.input);
  const [bounds, setBounds] = useState<Bounds | undefined>(() =>
    restore
      ? {
          input: restore.input,
          unit: restore.unit,
          low: String(restore.low),
          high: String(restore.high),
        }
      : undefined,
  );
  const [paused, pause] = useState(false);
  const designs = candidateHeaders(page, ids, trial);
  const a = designs.find((d) => d.id === trade.selectedId) ?? designs[0];
  const b = designs.find((d) => d.id !== a.id);
  const pair: Request["pair"] =
    chosen && chosen.every((id) => designs.some((d) => d.id === id))
      ? chosen
      : [a.id, b?.id ?? ""];
  const { options, error } = useMemo(() => {
    try {
      return { options: crossoverOptions(page, scope.plot, output) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [page, scope.plot, output]);
  const limit = crossoverSampleLimit(
    scope.caseIndex === "all" ? study.cases.length : 1,
    study.requirements.length,
  );
  const count = Math.min(limit, 9);
  const inputs = options?.inputs ?? [];
  const common = {
    plot: scope.plot,
    caseIndex: scope.caseIndex,
    pair,
    output,
    outputUnit: options?.output.unit,
    mode,
    ...(target !== "" ? { target: number(target) } : {}),
  };
  const ready =
    !!b &&
    !!inputs.length &&
    count >= 2 &&
    (target === "" || Number.isFinite(number(target)));
  const requests: Request[] =
    !ready || paused
      ? []
      : inputs.map(({ input, unit, low, high }) => ({
          ...common,
          input,
          unit,
          low,
          high,
          samples: count,
        }));
  const scan = useCrossovers(page, requests, trial);
  const findings = requests
    .flatMap((r) => {
      const result = scan?.get(JSON.stringify(r))?.result;
      const event = result && firstEvent(result);
      return event && result ? [{ result, event, r }] : [];
    })
    .sort((u, v) => rank[u.event.kind] - rank[v.event.kind]);
  const lead = findings[0];
  const current = inputs.find((d) => d.input === axis) ?? inputs[0];
  const custom =
    bounds?.input === current?.input && bounds?.unit === current?.unit
      ? bounds
      : undefined;
  const low = custom?.low ?? String(current?.low ?? ""),
    high = custom?.high ?? String(current?.high ?? "");
  const countText = samples || String(Math.min(41, limit));
  const raw =
    ready && trade.cross && current
      ? {
          ...common,
          input: current.input,
          unit: current.unit,
          low: number(low),
          high: number(high),
          samples: number(countText),
        }
      : undefined;
  const signature = JSON.stringify(raw);
  const request = useMemo(() => raw, [signature]);
  const reply = useCrossovers(page, request ? [request] : [], trial)?.get(
    signature,
  );
  function choose(input: string) {
    select(pair);
    setAxis(input);
    if (input !== axis) setBounds(undefined);
    trade.setCross(true);
  }
  const issue =
    error ??
    (!b
      ? "Compare two designs to find crossovers."
      : !inputs.length
        ? "No editable inputs behind this result or its checks."
        : limit < 2
          ? "Choose fewer cases."
          : !ready
            ? "Enter a finite target."
            : undefined);
  const progress = scan?.size ?? 0;
  const failures = scan ? [...scan.values()].filter((r) => r.error).length : 0;
  const summary = lead
    ? describeSwitch(lead.result, lead.event)
    : paused
      ? "Scan paused"
      : progress < requests.length
        ? "Scanning " + progress + " / " + requests.length + " inputs…"
        : failures
          ? "Could not compare " + failures + " inputs"
          : "No switches observed across " + progress + " inputs";
  if (!trade.cross)
    return b ? (
      <div className="cx-discovery">
        <button
          aria-label="Explore crossovers"
          title={
            pair
              .map((id) => designs.find((d) => d.id === id)?.label)
              .join(" vs ") +
            " · " +
            (issue ?? summary)
          }
          onClick={() => choose(lead?.r.input ?? current?.input ?? "")}
        >
          <ArrowRightLeft size={14} />
          <strong>Crossovers</strong>
          <span>{issue ?? summary}</span>
          <ChevronRight size={13} />
        </button>
        {ready && progress < requests.length && (
          <button onClick={() => pause(true)}>Pause</button>
        )}
        {paused && <button onClick={() => pause(false)}>Resume</button>}
      </div>
    ) : null;
  const update = (low: string, high: string) =>
    setBounds({ low, high, input: current.input, unit: current.unit });
  return (
    <section className="cx-view" aria-label="Design crossovers">
      <div className="cx-bar">
        <button onClick={() => trade.setCross(false)}>
          <ArrowLeft size={13} />
          Trade space
        </button>
        <select
          aria-label="Crossover case"
          value={scope.caseIndex}
          onChange={(e) =>
            trade.setScope({
              ...scope,
              caseIndex:
                e.target.value === "all" ? "all" : Number(e.target.value),
            })
          }
        >
          <option value="all">Worst across cases</option>
          {study.cases.map((c) => (
            <option key={c.caseIndex} value={c.caseIndex}>
              {c.name}
            </option>
          ))}
        </select>
        {([0, 1] as const).map((i) => (
          <label key={i}>
            {i === 0 ? "A" : "B"}
            <select
              aria-label={i === 0 ? "Design A" : "Design B"}
              value={pair[i]}
              onChange={(e) => {
                const next = [...pair] as Request["pair"];
                if (e.target.value === pair[1 - i]) next[1 - i] = pair[i];
                next[i] = e.target.value;
                select(next);
              }}
            >
              {designs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="cx-body">
        <div className="cx-controls">
          <strong>Compare</strong>
          <select
            aria-label="Crossover result"
            value={output}
            onChange={(e) => {
              const id = e.target.value;
              setOutput(id);
              setAxis(undefined);
              setBounds(undefined);
              const next = defaults(page, scope.plot, id);
              setMode(next.mode);
              setTarget(next.target);
            }}
          >
            {trade.metrics.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label} {m.unit}
              </option>
            ))}
          </select>
          <div className="cx-fields">
            <select
              aria-label="Crossover objective"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as Request["mode"]);
                setTarget("");
              }}
            >
              <option value="max">Max ↑</option>
              <option value="min">Min ↓</option>
            </select>
            <input
              aria-label="Crossover target"
              type="number"
              step="any"
              placeholder="Target"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
          </div>
          <strong>Vary together</strong>
          <select
            aria-label="Shared input"
            value={current?.input ?? ""}
            onChange={(e) => choose(e.target.value)}
          >
            {inputs.map((d) => (
              <option key={d.input} value={d.input}>
                {d.label} {d.unit}
              </option>
            ))}
          </select>
          {current && (
            <div className="cx-fields">
              <input
                type="number"
                step="any"
                aria-label="Sweep minimum"
                value={low}
                onChange={(e) => update(e.target.value, high)}
              />
              to
              <input
                type="number"
                step="any"
                aria-label="Sweep maximum"
                value={high}
                onChange={(e) => update(low, e.target.value)}
              />
            </div>
          )}
          <label>
            Initial samples
            <input
              aria-label="Initial samples"
              type="number"
              min={2}
              max={limit}
              value={samples}
              placeholder={String(Math.min(41, limit))}
              onChange={(e) => setSamples(e.target.value)}
            />
          </label>
          <small>
            {space.variables.some((v) => v.id === current?.input)
              ? "Study range"
              : "Suggested range"}
            {custom ? " · edited" : ""} · {current?.unit || "unitless"}
          </small>
        </div>
        {issue || reply?.error || !reply?.result || !request ? (
          <p role="status">{issue ?? reply?.error ?? "Refining comparison…"}</p>
        ) : (
          <Readings
            key={signature}
            request={request}
            result={reply.result}
            shelf={shelf}
          />
        )}
      </div>
      <div className="cx-discovery">
        <strong>Input scan</strong>
        {paused || progress < requests.length ? (
          <button
            aria-label={paused ? "Resume input scan" : "Pause input scan"}
            onClick={() => pause(!paused)}
          >
            {paused ? "Resume" : progress + "/" + requests.length}
          </button>
        ) : (
          ready && (
            <span>
              {progress}/{requests.length}
            </span>
          )
        )}
        {findings.map(({ r, result, event }) => (
          <button
            key={r.input}
            title={describeSwitch(result, event)}
            aria-pressed={current?.input === r.input}
            onClick={() => choose(r.input)}
          >
            {result.input.label} · {titles[event.kind]}
          </button>
        ))}
        {!findings.length && <span>{issue ?? summary}</span>}
      </div>
    </section>
  );
}
