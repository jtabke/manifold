import { useLayoutEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  ChevronRight,
  Grid2X2,
  X,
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
import { InteractionPlot } from "./InteractionPlot";
import type { InteractionMap } from "../candidateInteractions";
import type { CrossoverReply } from "../crossover.worker";
import {
  InteractionFindings,
  matches,
  discoveries,
  cell,
  inputName,
  type Inputs,
  type Finding,
} from "./InteractionFindings";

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

type FocusCell = { input: string; second: string; x: number; y: number };
function Readings({
  focus,
  result,
  request,
  shelf,
  active = shelf?.crossover,
  note,
  scan,
  inputs = [],
  open,
  restoreHeld,
}: {
  result: Result | InteractionMap;
  focus?: FocusCell;
  scan?: CrossoverReply;
  inputs?: Inputs;
  open?: (f: Finding) => void;
  restoreHeld?: (input: string, value: number, match: Finding) => void;
  request: Request;
  shelf?: Shelf;
  active?: Shelf["crossover"];
  note?: string;
}) {
  const [cursor, move] = useState<number>();
  const [error, report] = useState("");
  const map = "xs" in result ? result : undefined;
  const match = discoveries(scan).find((f) => matches(request, f));
  const initial = useMemo(() => {
    if ("events" in result)
      return firstEvent(result)?.left ?? Math.floor(result.points.length / 2);
    const { xs, ys, reference } = result;
    const opposite = (length: number, i: number) =>
      i * 2 < length ? length - 1 : 0;
    return (
      (focus &&
      focus.input === request.input &&
      focus.second === request.second?.input
        ? cell(result, focus.x, focus.y)
        : undefined) ??
      (match && cell(result, match.x, match.y)) ??
      opposite(ys.length, reference.y) * xs.length +
        opposite(xs.length, reference.x)
    );
  }, [result, match, focus, request]);
  const index =
    cursor === undefined ? initial : Math.min(cursor, result.points.length - 1);
  const point = result.points[index];
  const y = map?.ys[Math.floor(index / map.xs.length)];
  const setCapture = shelf?.setCapture;
  useLayoutEffect(() => {
    if (!active) return;
    active.current = { request, value: point.value, y };
    return () => {
      active.current = undefined;
    };
  }, [active, request, point, y]);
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
        {"xs" in result ? (
          <InteractionPlot
            result={result}
            request={request}
            index={index}
            onIndex={step}
          />
        ) : (
          <CrossoverPlot
            result={result}
            request={request}
            index={index}
            onIndex={step}
          />
        )}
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
                    shelf.tryCrossover(i, request, point.value, y);
                  } catch (e) {
                    report((e as Error).message);
                  }
                }}
              >
                Try {i === 0 ? "A" : "B"} <ArrowRight size={12} />
              </button>
            ))}
        </div>
        {!shelf &&
          request.held?.map((h) => (
            <small key={h.input}>
              Held · {inputName(inputs, h.input)} {show(h.value)} {h.unit}{" "}
            </small>
          ))}
        {note && <p className="il-note">{note}</p>}
        {error && <div role="alert">{error}</div>}
      </div>
      <div className="cx-notes">
        <div className="cx-heading">
          <strong>{map ? "Combined effects" : "Observed changes"}</strong>
          {shelf && (
            <button
              aria-label="Ask about crossovers"
              onClick={() =>
                shelf.ask(
                  [
                    request.input,
                    ...(request.second ? [request.second.input] : []),
                    ...(request.held ?? []).map((h) => h.input),
                    request.output,
                  ],
                  map
                    ? "Inspect the exact selected map cell and held inputs. Check the baseline and smaller combinations via interactions and combinations. Separate head-to-head rank, requirements and target. Explain the decision and the next measurement. Leave the worksheet unchanged."
                    : "Inspect the live crossover comparison and its selected value. Compare both sides of each important switch, distinguish checks from the target and explain what to measure next. Leave the worksheet unchanged.",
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
          evaluations.{" "}
          {!map &&
            "Intervals bracket observed changes. Other changes may be missed."}
        </small>
        {!!result.overrides.length && (
          <small className="cx-alert">
            Input fixed by {result.overrides.join(", ")}.
          </small>
        )}
        {"xs" in result ? (
          <InteractionFindings
            map={result}
            reply={scan}
            match={match}
            inputs={inputs}
            open={open}
            jump={step}
            index={index}
            restoreHeld={restoreHeld}
          />
        ) : (
          <EventList result={result} index={index} jump={step} />
        )}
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
  const { input, unit, samples, second, held, low, high, ...common } = request;
  const scan = useCrossovers(shelf.page, second ? [common] : [])?.get(
    JSON.stringify(common),
  );
  const inputs = useMemo(
    () =>
      second
        ? crossoverOptions(shelf.page, request.plot, request.output).inputs
        : [],
    [shelf.page, second, request.plot, request.output],
  );
  const result = reply?.result ?? reply?.map;
  return result ? (
    <Readings
      active={shelf.crossover}
      request={request}
      result={result}
      scan={scan}
      inputs={inputs}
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

function draft(a: NonNullable<Request["second"]>) {
  return {
    input: a.input,
    unit: a.unit,
    low: String(a.low),
    high: String(a.high),
    samples: String(a.samples),
  };
}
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
  const [second, setSecond] = useState<
    (Bounds & { samples: string }) | undefined
  >(() => (restore?.second ? draft(restore.second) : undefined));
  type Held = { input: string; unit: string; value: string };
  const pins = (r?: Request): Held[] =>
    (r?.held ?? []).map((h) => ({ ...h, value: String(h.value) }));
  const [held, setHeld] = useState(() => pins(restore));
  const [focus, setFocus] = useState<FocusCell>();
  const [revision, bump] = useState(0);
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
  const discover = ready && inputs.length > 1 && !paused;
  const interactions = useCrossovers(
    page,
    discover ? [common] : [],
    trial,
  )?.get(JSON.stringify(common));
  const combined = discoveries(interactions);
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
  const size = Math.min(17, Math.floor(Math.sqrt(limit)));
  const countText = samples || String(second ? size : Math.min(41, limit));
  const raw =
    ready && trade.cross && current
      ? {
          ...common,
          input: current.input,
          unit: current.unit,
          low: number(low),
          high: number(high),
          samples: number(countText),
          ...(second
            ? {
                second: {
                  ...second,
                  low: number(second.low),
                  high: number(second.high),
                  samples: number(second.samples),
                },
                ...(held.length
                  ? {
                      held: held.map((h) => ({ ...h, value: number(h.value) })),
                    }
                  : {}),
              }
            : {}),
        }
      : undefined;
  const signature = JSON.stringify(raw);
  const request = useMemo(() => raw, [signature]);
  const reply = useCrossovers(page, request ? [request] : [], trial)?.get(
    signature,
  );
  const result = reply?.result ?? reply?.map;
  function openFinding(f: Finding) {
    const r = f.request;
    setFocus(undefined);
    select(pair);
    setAxis(r.input);
    setBounds(draft(r));
    setSamples(String(r.samples));
    setSecond(draft(r.second));
    setHeld(pins(r));
    bump((i) => i + 1);
    trade.setCross(true);
  }
  // Keep the sampled coordinates intact while editing any other input.
  // A comparison with a different cell could suggest a spurious reversal.
  function retain(match?: Finding) {
    const point = shelf.crossover.current;
    if (!point?.request.second || point.y === undefined) return;
    setFocus({
      input: point.request.input,
      second: point.request.second.input,
      x: match?.x ?? point.value,
      y: match?.y ?? point.y,
    });
  }
  function rotate(input: string, horizontal: boolean) {
    const at = shelf.crossover.current;
    const from = held.find((h) => h.input === input);
    const a = inputs.find((i) => i.input === input);
    if (!at?.request.second || at.y === undefined || !from || !a) return;
    const old = horizontal ? at.request : at.request.second;
    const value = number(from.value);
    const finite = Number.isFinite(value);
    const next = draft({
      ...a,
      ...(finite && value !== a.current
        ? { low: Math.min(a.current, value), high: Math.max(a.current, value) }
        : {}),
      samples: old.samples,
    });
    setHeld(
      held.map((h) =>
        h === from
          ? {
              input: old.input,
              unit: old.unit,
              value: String(horizontal ? at.value : at.y),
            }
          : h,
      ),
    );
    if (horizontal) {
      setAxis(input);
      setBounds(next);
    } else setSecond(next);
    setFocus(
      finite
        ? {
            input: horizontal ? input : at.request.input,
            second: horizontal ? at.request.second.input : input,
            x: horizontal ? value : at.value,
            y: horizontal ? at.y : value,
          }
        : undefined,
    );
  }
  function rotations(horizontal: boolean) {
    return second && reply?.map && held.length ? (
      <optgroup label={"Swap with held input · " + (horizontal ? "X" : "Y")}>
        {held.map((h) => (
          <option key={h.input} value={h.input}>
            {inputName(inputs, h.input)} {h.unit}
          </option>
        ))}
      </optgroup>
    ) : null;
  }
  function editHeld(input: string, value: string, match?: Finding) {
    retain(match);
    setHeld((values) =>
      values.map((h) => (h.input === input ? { ...h, value } : h)),
    );
  }
  function chooseSecond(id: string) {
    setFocus(undefined);
    const next = inputs.find((a) => a.input === id);
    if (!second || !next) setSamples("");
    if (!next) setHeld([]);
    setSecond(next ? draft({ ...next, samples: size }) : undefined);
  }
  function openMap() {
    if (combined.length) return openFinding(combined[0]);
    const first = lead?.r.input ?? current.input;
    choose(first);
    chooseSecond(inputs.find((i) => i.input !== first)!.input);
  }
  function choose(input: string) {
    setFocus(undefined);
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
          onClick={() => {
            if (second) chooseSecond("");
            choose(lead?.r.input ?? current?.input ?? "");
          }}
        >
          <ArrowRightLeft size={14} />
          <strong>Crossovers</strong>
          <span>{issue ?? summary}</span>
          <ChevronRight size={13} />
        </button>
        {ready && inputs.length > 1 && (
          <button
            className="ix-open"
            aria-label="Explore interactions"
            onClick={openMap}
            title={
              interactions?.error ??
              "Look for changes that only happen together"
            }
          >
            <Grid2X2 size={14} />
            Interactions{combined.length ? " · " + combined.length : ""}
          </button>
        )}
        {ready &&
          !paused &&
          (progress < requests.length || (discover && !interactions)) && (
            <button onClick={() => pause(true)}>Pause</button>
          )}
        {paused && <button onClick={() => pause(false)}>Resume</button>}
      </div>
    ) : null;
  const update = (low: string, high: string) =>
    setBounds({ low, high, input: current.input, unit: current.unit });
  return (
    <section
      className="cx-view"
      data-map={!!second}
      aria-label="Design crossovers"
    >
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
      {second && (
        <div className="ix-hold">
          <select
            aria-label="Hold another input"
            value=""
            onChange={(e) => {
              retain();
              const a = inputs.find((i) => i.input === e.target.value);
              if (a)
                setHeld([
                  ...held,
                  { input: a.input, unit: a.unit, value: String(a.current) },
                ]);
            }}
          >
            <option value="">+ Hold another input</option>
            {inputs
              .filter(
                (a) =>
                  a.input !== current?.input &&
                  a.input !== second.input &&
                  !held.some((h) => h.input === a.input),
              )
              .map((a) => (
                <option key={a.input} value={a.input}>
                  {a.label} {a.unit}
                </option>
              ))}
          </select>
          {held.length === 0 && (
            <small>Hold more assumptions fixed across the map.</small>
          )}
          {held.map((h) => {
            const name = inputName(inputs, h.input);
            return (
              <label key={h.input}>
                {name}
                <input
                  type="number"
                  step="any"
                  aria-label={"Held " + name}
                  value={h.value}
                  onChange={(e) => editHeld(h.input, e.target.value)}
                />
                {h.unit}
                <button
                  aria-label={"Release " + name}
                  onClick={() => {
                    retain();
                    setHeld(held.filter((v) => v.input !== h.input));
                  }}
                >
                  <X size={13} />
                </button>
              </label>
            );
          })}
        </div>
      )}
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
              chooseSecond("");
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
            onChange={(e) =>
              held.some((h) => h.input === e.target.value)
                ? rotate(e.target.value, true)
                : choose(e.target.value)
            }
          >
            {rotations(true)}
            {inputs
              .filter(
                (d) =>
                  d.input !== second?.input &&
                  !held.some((h) => h.input === d.input),
              )
              .map((d) => (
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
          {inputs.length > 1 && (
            <select
              aria-label="Second shared input"
              value={second?.input ?? ""}
              onChange={(e) =>
                held.some((h) => h.input === e.target.value)
                  ? rotate(e.target.value, false)
                  : chooseSecond(e.target.value)
              }
            >
              <option value="">+ Map a second input</option>
              {rotations(false)}
              {inputs
                .filter(
                  (d) =>
                    d.input !== current?.input &&
                    !held.some((h) => h.input === d.input),
                )
                .map((d) => (
                  <option key={d.input} value={d.input}>
                    {d.label} {d.unit}
                  </option>
                ))}
            </select>
          )}
          {second ? (
            <>
              <div className="cx-fields">
                <input
                  type="number"
                  step="any"
                  aria-label="Second minimum"
                  value={second.low}
                  onChange={(e) =>
                    setSecond({ ...second, low: e.target.value })
                  }
                />
                to
                <input
                  type="number"
                  step="any"
                  aria-label="Second maximum"
                  value={second.high}
                  onChange={(e) =>
                    setSecond({ ...second, high: e.target.value })
                  }
                />
              </div>
              <label className="ix-size">
                Grid
                <input
                  type="number"
                  min={2}
                  aria-label="Map columns"
                  value={samples}
                  placeholder={String(size)}
                  onChange={(e) => setSamples(e.target.value)}
                />{" "}
                ×
                <input
                  type="number"
                  min={2}
                  aria-label="Map rows"
                  value={second.samples}
                  onChange={(e) =>
                    setSecond({ ...second, samples: e.target.value })
                  }
                />
              </label>
            </>
          ) : (
            <>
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
            </>
          )}
        </div>
        {issue || reply?.error || !result || !request ? (
          <p role="status">{issue ?? reply?.error ?? "Refining comparison…"}</p>
        ) : (
          <Readings
            key={signature + revision}
            request={request}
            result={result}
            scan={interactions}
            inputs={inputs}
            open={openFinding}
            focus={focus}
            restoreHeld={(id, v, f) => editHeld(id, String(v), f)}
            shelf={shelf}
          />
        )}
      </div>
      <div className="cx-discovery">
        {inputs.length > 1 && (
          <button
            className="ix-open"
            aria-label={
              second ? "Return to single input" : "Explore interactions"
            }
            onClick={() => (second ? chooseSecond("") : openMap())}
          >
            <Grid2X2 size={13} />
            {second
              ? "Single input"
              : "Interactions" +
                (combined.length ? " · " + combined.length : "")}
          </button>
        )}
        <strong>Input scan</strong>
        {paused || progress < requests.length || (discover && !interactions) ? (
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
            aria-pressed={!second && current?.input === r.input}
            onClick={() => {
              if (second) chooseSecond("");
              choose(r.input);
            }}
          >
            {result.input.label} · {titles[event.kind]}
          </button>
        ))}
        {!findings.length && <span>{issue ?? summary}</span>}
      </div>
    </section>
  );
}
