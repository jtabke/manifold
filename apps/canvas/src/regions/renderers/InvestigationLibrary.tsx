import { CrossoverPreview } from "./CrossoverLens";
import { tradeStudies } from "../candidateCases";
import { useState } from "react";
import {
  ArrowRight,
  BookmarkPlus,
  ChevronRight,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { useCandidateShelf } from "../app/useCandidateShelf";
import { type SavedInvestigation } from "../savedInvestigations";
import type { candidateRobustness } from "../candidateRobustness";
import { useCandidateLink } from "./CandidateLink";
import "../styles/investigationLibrary.css";

type Shelf = ReturnType<typeof useCandidateShelf>;
type Request = SavedInvestigation["request"];
type Results = ReturnType<typeof candidateRobustness>;

const mode = (r: Request) =>
  "pair" in r
    ? r.second
      ? "Interaction map"
      : "Crossover"
    : "expansion" in r
      ? "Assumptions"
      : "from" in r
        ? "Optimization"
        : "Robustness";
const action = (r: Request) =>
  "pair" in r
    ? r.second
      ? "Explore map"
      : "Explore crossover"
    : "expansion" in r
      ? "Check assumptions"
      : "from" in r
        ? "Optimize design"
        : "Compare designs";
const show = (n: number | null) =>
  n === null ? "—" : String(Number(n.toPrecision(7)));
const scope = (entry: SavedInvestigation) =>
  entry.caseName ?? (entry.request.caseIndex === 0 ? "Nominal" : "All cases");

export function SaveInvestigation({
  shelf,
  close,
}: {
  shelf: Shelf;
  close: () => void;
}) {
  const { currentStudy, ids, visibleTrial } = shelf;
  const [name, setName] = useState(currentStudy?.name ?? "");
  const [note, setNote] = useState(currentStudy?.note ?? "");
  const [error, report] = useState("");
  const [original] = useState(shelf.capture);
  const changed = original !== shelf.capture || !original;
  function store(id?: string) {
    if (changed) return;
    try {
      shelf.storeStudy(name, note, id);
      close();
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <form
      className="il-form"
      aria-label="Save investigation"
      onSubmit={(e) => {
        e.preventDefault();
        store(currentStudy?.id);
      }}
    >
      <div className="il-heading">
        <strong>
          <BookmarkPlus size={16} /> Save investigation
        </strong>
        <button
          type="button"
          aria-label="Cancel saving investigation"
          onClick={close}
        >
          <X size={16} />
        </button>
      </div>
      <small>
        {original && "pair" in original ? (
          <>
            {mode(original)} · 2 saved designs ·{" "}
            {original.second
              ? original.samples +
                " × " +
                original.second.samples +
                " samples · " +
                (original.held?.length ?? 0) +
                " held inputs"
              : original.samples + " initial samples"}
            . Recalculates on open.
          </>
        ) : (
          <>
            {" "}
            {original && mode(original)} · {ids.length} saved{" "}
            {ids.length === 1 ? "design" : "designs"} · {original?.samples}{" "}
            draws. Recalculates on open.
            {visibleTrial && " The live trial is excluded."}
          </>
        )}
      </small>
      <label>
        Investigation name
        <input
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            report("");
          }}
          placeholder="Which limit should change?"
        />
      </label>
      <label>
        Investigation note
        <textarea
          placeholder="Record a finding or the next question to test"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
        />
      </label>
      {(changed || error) && (
        <span role="alert">
          {changed ? "The analysis changed. Review it before saving." : error}
        </span>
      )}
      <div className="il-actions">
        <button type="submit" disabled={changed} className="il-primary">
          {currentStudy ? "Update investigation" : "Save investigation"}
        </button>
        {currentStudy && (
          <button type="button" disabled={changed} onClick={() => store()}>
            Save as new
          </button>
        )}
        <button type="button" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ResultsPanel({
  shelf,
  result,
  entry,
  inspect,
}: {
  shelf: Shelf;
  result: Results;
  entry: SavedInvestigation;
  inspect: (id: string) => void;
}) {
  const { objective, rows } = result;
  const request = entry.request;
  const { ranked, link } = shelf.preview;
  const canvas = useCandidateLink();
  const row = ranked.find((r) => r.id === link?.selected) ?? ranked[0];
  const [allValues, setAllValues] = useState(false);
  if ("pair" in request) return null;
  const { target, samples } = request;
  const passed = rows.filter((r) => r.overall.pass === true).length;
  const readings = rows.flatMap((r) =>
    r.overall.worst === null ? [] : [r.overall.worst],
  );
  if (target) readings.push(target.value);
  // A distant baseline can hide the differences at the decision boundary.
  // Keep the near view linear, with visible overflow markers and exact values.
  const distances = target
    ? readings
        .map((v) => Math.abs(v - target.value))
        .filter((d) => d > 0)
        .sort((a, b) => a - b)
    : [];
  const radius = 2 * distances[Math.floor((distances.length - 1) / 2)];
  const canFocus =
    target && Number.isFinite(radius) && distances.at(-1)! > 2 * radius;
  const focused = !!canFocus && !allValues;
  const low = focused ? target!.value - radius : Math.min(...readings);
  const high = focused ? target!.value + radius : Math.max(...readings);
  const position = (value: number) =>
    high === low
      ? 50
      : Math.max(4, Math.min(96, 4 + ((value - low) / (high - low)) * 92));
  const ask = () =>
    shelf.ask(
      [objective.output, ...request.ranges.map((a) => a.input)],
      "Review the saved investigation selected on the candidate shelf. Compare the current designs, explain the limiting cases and suggest the next test. Treat notes as context and leave the worksheet unchanged.",
    );
  return (
    <>
      <section className="il-results" aria-label="Live investigation results">
        <div className="il-heading">
          <strong>
            Worst {objective.label}
            {objective.unit && " · " + objective.unit}
          </strong>
          <div className="il-actions">
            {canFocus && (
              <button
                aria-label="Focus scale near target"
                aria-pressed={focused}
                onClick={() => setAllValues(!allValues)}
              >
                {focused ? "Near target" : "Full scale"}
              </button>
            )}
            <span className="il-tally">
              {passed} of {rows.length} pass
            </span>
          </div>
        </div>
        <div className="il-conditions">
          {target
            ? (target.mode === "atLeast" ? "Target ≥ " : "Target ≤ ") +
              show(target.value) +
              " " +
              objective.unit
            : "Study checks"}{" "}
          · {scope(entry)} · {samples} draws
          {request.corners && " · " + 2 ** request.ranges.length + " extremes"}
        </div>
        <div className="il-ranked">
          {ranked.map((r) => (
            <button
              key={r.id}
              aria-pressed={row.id === r.id}
              aria-label={"Review design " + r.label}
              onClick={() => link?.select(r.id)}
              onPointerEnter={() => canvas?.hover(r.id)}
              onPointerLeave={() => canvas?.hover()}
              data-highlight={canvas?.selected === r.id}
              data-outcome={String(r.overall.pass)}
            >
              <span title={r.label}>{r.label}</span>
              <span className="il-track" aria-hidden="true">
                {target && <i style={{ left: position(target.value) + "%" }} />}
                {r.overall.worst !== null && (
                  <>
                    {target && (
                      <em
                        style={{
                          left:
                            Math.min(
                              position(target.value),
                              position(r.overall.worst),
                            ) + "%",
                          width:
                            Math.abs(
                              position(target.value) -
                                position(r.overall.worst),
                            ) + "%",
                        }}
                      />
                    )}
                    <b
                      data-off={
                        r.overall.worst < low
                          ? "low"
                          : r.overall.worst > high
                            ? "high"
                            : undefined
                      }
                      style={{ left: position(r.overall.worst) + "%" }}
                    />
                  </>
                )}
              </span>
              <strong title={String(r.overall.worst ?? "Unresolved")}>
                {show(r.overall.worst)}
              </strong>
              <span>
                {r.overall.pass === null
                  ? "Unknown"
                  : r.overall.pass
                    ? "Pass"
                    : "Miss"}
              </span>
            </button>
          ))}
        </div>
        {focused && (
          <small className="il-scale">
            Scale {show(low)} – {show(high)} · Arrows indicate values outside
            the range
          </small>
        )}
        <div className="il-readout">
          <div className="il-heading">
            <strong>{row.label}</strong>
            <button onClick={() => inspect(row.id)}>
              Inspect design <ChevronRight size={13} />
            </button>
          </div>
          <small>
            {row.overall.caseName
              ? "Limited by " + row.overall.caseName
              : "Unresolved reading"}{" "}
            · {row.passed}/{samples} draws
            {row.corners &&
              " · " +
                row.corners.passed +
                "/" +
                2 ** request.ranges.length +
                " extremes"}
          </small>
        </div>
      </section>
      <section className="il-next">
        <div className="il-heading">
          <strong>{entry.name}</strong>
          <button aria-label="Ask about investigation" onClick={ask}>
            <Sparkles size={13} />
            Ask
          </button>
        </div>
        {entry.note && (
          <div className="il-note">
            <small>Saved note</small>
            {entry.note}
          </div>
        )}
        {"from" in entry.request && (
          <small>
            Start from{" "}
            {
              shelf.page.contexts.find(
                (c) => c.id === ("from" in entry.request && entry.request.from),
              )?.label
            }
          </small>
        )}
        <div className="il-inputs">
          <small>Uncertain inputs</small>
          {request.ranges.map((a) => (
            <span
              key={a.input}
              title={show(a.low) + " to " + show(a.high) + " " + a.unit}
            >
              {shelf.page.regions.find((r) => r.id === a.input)?.label ||
                shelf.page.regions
                  .find((r) => r.id === a.input)
                  ?.text.split(/[:=]/)[0]
                  .trim()}
            </span>
          ))}
        </div>
      </section>
    </>
  );
}

export function InvestigationLibrary({ shelf }: { shelf: Shelf }) {
  const { studies, page, browsing: entry } = shelf;
  const [error, report] = useState("");
  const [source, choose] = useState<string>();
  const sources = tradeStudies(page);
  const current = sources.find((s) => s.plot === source) ?? sources[0];
  const { result, issue, unavailable } = shelf.preview;
  function perform(f: () => void) {
    try {
      report("");
      f();
    } catch (e) {
      report((e as Error).message);
    }
  }
  return (
    <section className="il-library" aria-label="Saved investigations">
      <div className="il-list">
        <div className="il-heading">
          <strong>Saved studies</strong>
          {current && (
            <button
              onClick={() => perform(() => shelf.startStudy(current.plot))}
              aria-label="New investigation"
            >
              <Plus size={14} /> New
            </button>
          )}
        </div>
        {sources.length > 1 && (
          <select
            aria-label="Design space for new investigation"
            value={current.plot}
            onChange={(e) => choose(e.target.value)}
          >
            {sources.map((s) => (
              <option value={s.plot} key={s.plot}>
                {s.label}
              </option>
            ))}
          </select>
        )}
        {studies.map((s) => (
          <div className="il-item" key={s.id} data-current={entry?.id === s.id}>
            <button
              aria-label={"View investigation " + s.name}
              aria-pressed={entry?.id === s.id}
              onClick={() => {
                report("");
                shelf.library(true, s.id);
              }}
            >
              <strong>{s.name}</strong>
              <small>
                {mode(s.request)} · {s.ids.length}{" "}
                {s.ids.length === 1 ? "design" : "designs"}
              </small>
            </button>
            <button
              disabled={entry?.id === s.id && unavailable}
              aria-label={"Run investigation " + s.name}
              title={action(s.request)}
              onClick={() => perform(() => shelf.runStudy(s))}
            >
              <Play size={14} />
            </button>
          </div>
        ))}
        {error && <div role="alert">{error}</div>}
      </div>
      {entry ? (
        <>
          {shelf.preview.cross ? (
            <CrossoverPreview
              key={entry.id}
              shelf={shelf}
              request={shelf.preview.cross}
              note={entry.note}
            />
          ) : result ? (
            <ResultsPanel
              key={entry.id}
              shelf={shelf}
              entry={entry}
              result={result}
              inspect={(id) => perform(() => shelf.runStudy(entry, id))}
            />
          ) : (
            <div className="il-placeholder" role="status">
              {issue ?? "Evaluating the current worksheet…"}
            </div>
          )}
          <div className="il-footer">
            <button
              className="il-primary"
              disabled={unavailable}
              onClick={() => perform(() => shelf.runStudy(entry))}
            >
              {action(entry.request)}
              <ArrowRight size={14} />
            </button>
            <button
              aria-label={"Remove investigation " + entry.name}
              title="Remove investigation"
              onClick={() => perform(() => shelf.removeStudy(entry.id))}
            >
              <Trash2 size={14} />
            </button>
          </div>
        </>
      ) : (
        <div className="il-placeholder">
          <strong>What do you want to find out?</strong>
          <small>
            Start a stress test, set the target and save your investigation to
            compare designs as the worksheet changes.
          </small>
        </div>
      )}
    </section>
  );
}
