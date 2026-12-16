import { useMemo, useRef, useState, useLayoutEffect } from "react";
import {
  Bookmark,
  BookOpen,
  BookmarkPlus,
  ArrowLeft,
  ChartScatter,
  Table2,
  Check,
  ChevronDown,
  Columns3,
  CornerUpRight,
  Maximize2,
  Minimize2,
  Search,
  X,
} from "lucide-react";
import {
  InvestigationLibrary,
  SaveInvestigation,
} from "./InvestigationLibrary";
import { StudyPicker } from "./CandidateStudy";
import { RobustnessPanel } from "./RobustnessPanel";
import { CrossoverLens } from "./CrossoverLens";
import { TradeSpace } from "./TradeSpace";
import { candidateComparison } from "../candidateDesigns";
import type { Page } from "../document";
import type { ShelfView, useCandidateShelf } from "../app/useCandidateShelf";
import "../styles/candidateShelf.css";

type Shelf = ReturnType<typeof useCandidateShelf>;
const filters = [
  ["all", "All"],
  ["quantity", "Inputs"],
  ["equation", "Results"],
  ["constraint", "Checks"],
] as const;

export function CandidateShelf({
  page,
  trial,
  output,
  shelf,
}: {
  page: Page;
  trial?: Page;
  output?: string;
  shelf: Shelf;
}) {
  const { ids, view, setView, explore, trade } = shelf;
  const [maximized, expand] = useState(false);
  const [saving, save] = useState(false);
  const browsing = !!view.library;
  const showStudies =
    shelf.studies.length > 0 ||
    !!page.problems?.length ||
    page.plots.some((p) => p.study?.space);
  const live =
    shelf.capture &&
    (("from" in shelf.capture && shelf.capture.from === "trial") ||
      ("pair" in shelf.capture && shelf.capture.pair.includes("trial")));
  const [choosing, choose] = useState(false);
  const [error, report] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const { columns, rows } = useMemo(
    () =>
      trade.show || browsing
        ? { columns: [], rows: [] }
        : candidateComparison(page, ids, trial),
    [page, ids, trial, trade.show, browsing],
  );
  const checks = rows.filter((r) => r.kind === "constraint");
  const shown = rows.filter(
    (r) =>
      (view.filter === "all" || r.kind === view.filter) &&
      r.label.toLowerCase().includes(view.query.trim().toLowerCase()),
  );
  const priority = (row: (typeof rows)[number]) =>
    row.id === output
      ? 0
      : row.kind === "quantity"
        ? 1
        : row.kind === "constraint"
          ? 2
          : 3;
  shown.sort((a, b) => priority(a) - priority(b));
  const close = () => setView({ ...view, open: false });
  const newest = page.contexts.at(-1)?.id;
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = 0;
  }, [newest]);
  useLayoutEffect(() => {
    const table = scroll.current;
    if (!table || trade.show) return;
    const header = table.querySelector<HTMLElement>(
      'thead [data-selected="true"]',
    );
    if (!header) return;
    const frozen = table.querySelector<HTMLElement>("thead th")!.offsetWidth;
    const offset =
      header.getBoundingClientRect().left - table.getBoundingClientRect().left;
    if (offset < frozen || offset + header.offsetWidth > table.clientWidth)
      table.scrollLeft += offset - frozen;
  }, [trade.show, trade.selectedId]);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [view.query, view.filter]);
  const setFilter = (filter: ShelfView["filter"]) =>
    setView({ ...view, filter });
  return (
    <section
      className="candidate-shelf"
      data-maximized={maximized}
      data-trade={trade.show || browsing}
      data-canvas-controls=""
      aria-label="Candidate shelf"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          if (saving) save(false);
          else if (choosing) choose(false);
          else if (!trade.show && view.query) setView({ ...view, query: "" });
          else close();
        }
      }}
    >
      <header>
        {browsing ? (
          <>
            <button
              onClick={() => shelf.library(false)}
              aria-label="Back to candidates"
            >
              <ArrowLeft size={14} /> Candidates
            </button>
            <strong className="il-title">
              <BookOpen size={15} /> Investigations
            </strong>
          </>
        ) : (
          <>
            <button
              className="cs-choose"
              aria-label="Choose candidates"
              aria-expanded={choosing}
              onClick={() => choose(!choosing)}
            >
              <Columns3 size={15} /> Candidates <ChevronDown size={13} />
            </button>
            <button
              className="cs-view"
              onClick={() => {
                trade.toggle();
                report("");
              }}
            >
              {trade.show ? (
                <>
                  <Table2 size={15} />
                  Comparison table
                </>
              ) : (
                <>
                  <ChartScatter size={15} />
                  Trade space
                </>
              )}
            </button>
            {trade.show && <StudyPicker trade={trade} />}
            {!trade.show && (
              <>
                <div
                  className="cs-filters"
                  role="group"
                  aria-label="Compare values"
                >
                  {filters.map(([key, label]) => (
                    <button
                      key={key}
                      aria-pressed={view.filter === key}
                      onClick={() => setFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="cs-search">
                  <Search size={13} />
                  <input
                    type="search"
                    aria-label="Filter candidate rows"
                    placeholder="Find a value"
                    value={view.query}
                    onChange={(e) =>
                      setView({ ...view, query: e.target.value })
                    }
                  />
                </label>
              </>
            )}
            {showStudies && (
              <button
                className="il-browse"
                aria-label="Investigations"
                title="Open investigations"
                onClick={() => {
                  choose(false);
                  save(false);
                  shelf.library(true);
                }}
              >
                <BookOpen size={15} />
                <span>Investigations</span>
              </button>
            )}
            {(trade.robust || trade.cross) && (
              <button
                aria-label="Save investigation"
                className="il-save"
                disabled={!shelf.capture || live}
                title={
                  live
                    ? "Save the trial as a candidate and select it first."
                    : shelf.capture
                      ? "Save the active analysis settings"
                      : "Complete the analysis before saving."
                }
                onClick={() => {
                  choose(false);
                  save(true);
                }}
              >
                <BookmarkPlus size={15} />
                Save
              </button>
            )}
          </>
        )}
        <button
          aria-label={
            maximized ? "Reduce candidate shelf" : "Expand candidate shelf"
          }
          onClick={() => expand(!maximized)}
        >
          {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button aria-label="Close candidate shelf" onClick={close}>
          <X size={16} />
        </button>
      </header>
      {browsing && <InvestigationLibrary shelf={shelf} />}
      {saving && !browsing && (
        <SaveInvestigation shelf={shelf} close={() => save(false)} />
      )}
      <div className="il-underlay" hidden={browsing || saving}>
        {choosing && (
          <div
            role="group"
            aria-label="Visible candidates"
            className="cs-picker"
          >
            <button onClick={() => setView({ ...view, selected: undefined })}>
              Show all
            </button>
            <button
              onClick={() => setView({ ...view, selected: [], exact: false })}
            >
              Working only
            </button>
            {page.contexts.map((c) => (
              <label key={c.id}>
                <input
                  type="checkbox"
                  checked={ids.includes(c.id)}
                  disabled={
                    view.exact
                      ? ids.length === 1 && ids.includes(c.id)
                      : c.id === page.active
                  }
                  onChange={(e) =>
                    setView({
                      ...view,
                      selected: e.target.checked
                        ? [...ids, c.id]
                        : ids.filter((id) => id !== c.id),
                    })
                  }
                />
                {c.label}
              </label>
            ))}
            <button onClick={() => choose(false)}>
              <Check size={13} /> Done
            </button>
          </div>
        )}
        {error && (
          <div className="cs-error" role="alert">
            {error}
          </div>
        )}
        {trade.show && trade.robust && trade.study && trade.scope ? (
          <RobustnessPanel
            key={trade.study.plot + ":" + shelf.replay?.serial}
            shelf={shelf}
            trial={trial}
            study={trade.study}
            scope={trade.scope}
            report={report}
          />
        ) : trade.show ? (
          !browsing && (
            <>
              {trade.study && trade.scope && (
                <CrossoverLens
                  key={trade.study.plot + ":" + shelf.replay?.serial}
                  shelf={shelf}
                />
              )}
              {!trade.cross && <TradeSpace shelf={shelf} report={report} />}
            </>
          )
        ) : (
          <div className="cs-scroll" ref={scroll}>
            <table aria-label="Candidate comparison">
              <thead>
                <tr>
                  <th scope="col">
                    {shown.length} {shown.length === 1 ? "value" : "values"}
                  </th>
                  {columns.map((column, index) => {
                    const failed = checks.filter(
                      (c) => c.cells[index].pass === false,
                    ).length;
                    const unknown = checks.filter(
                      (c) => c.cells[index].pass === undefined,
                    ).length;
                    return (
                      <th
                        key={column.id}
                        scope="col"
                        data-trial={column.trial}
                        data-design={column.id}
                        data-selected={trade.selectedId === column.id}
                      >
                        <div>
                          <strong>
                            <button
                              className="cs-select"
                              title={column.label}
                              aria-label={"Select candidate " + column.label}
                              aria-pressed={trade.selectedId === column.id}
                              onClick={() => trade.select(column.id)}
                            >
                              {column.label}
                            </button>
                          </strong>
                          {column.trial ? (
                            <small>Live</small>
                          ) : (
                            <>
                              {trial && (
                                <button
                                  aria-label={
                                    "Use " + column.label + " as reference"
                                  }
                                  title="Compare against this design without changing the trial"
                                  aria-pressed={shelf.referenceId === column.id}
                                  onClick={() => {
                                    try {
                                      shelf.reference(column.id);
                                      report("");
                                    } catch (e) {
                                      report((e as Error).message);
                                    }
                                  }}
                                >
                                  <Bookmark
                                    size={13}
                                    fill={
                                      shelf.referenceId === column.id
                                        ? "currentColor"
                                        : "none"
                                    }
                                  />
                                </button>
                              )}
                              <button
                                aria-label={"Explore candidate " + column.label}
                                title={
                                  "Explore " +
                                  column.label +
                                  " in a temporary trial"
                                }
                                onClick={() => {
                                  try {
                                    explore(column.id);
                                    report("");
                                  } catch (e) {
                                    report((e as Error).message);
                                  }
                                }}
                              >
                                Explore <CornerUpRight size={12} />
                              </button>
                            </>
                          )}
                        </div>
                        <small data-failed={failed > 0 || unknown > 0}>
                          {column.active && "Working · "}
                          {checks.length
                            ? [
                                failed ? failed + " failed" : "",
                                unknown ? unknown + " unresolved" : "",
                                !failed && !unknown
                                  ? checks.length +
                                    "/" +
                                    checks.length +
                                    " checks"
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")
                            : "No checks"}
                        </small>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr
                    key={row.id}
                    data-kind={row.kind}
                    data-highlight={row.id === output}
                  >
                    <th scope="row" title={row.label}>
                      {row.label}
                    </th>
                    {row.cells.map((cell, i) => (
                      <td
                        key={columns[i].id}
                        data-trial={columns[i].trial}
                        data-selected={trade.selectedId === columns[i].id}
                        data-failed={cell.pass === false || !!cell.error}
                        title={
                          cell.error ||
                          cell.assignment ||
                          cell.margin ||
                          cell.value
                        }
                      >
                        {row.kind === "constraint" ? (
                          <button
                            className="cs-inspect"
                            aria-label={
                              "Investigate " +
                              row.label +
                              " for " +
                              columns[i].label
                            }
                            onClick={() =>
                              shelf.investigate(
                                undefined,
                                row.id,
                                columns[i].id,
                              )
                            }
                          >
                            {cell.error
                              ? "Unresolved"
                              : cell.margin || cell.value}
                          </button>
                        ) : cell.error ? (
                          "Unresolved"
                        ) : (
                          cell.margin || cell.value
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && (
              <p>
                {view.query || view.filter !== "all"
                  ? "No matching values."
                  : page.contexts.length === 1
                    ? "Explore an input, then save a candidate to compare it here."
                    : "These designs have the same worksheet values."}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

export function SaveCandidate({
  page,
  save,
  disabled,
}: {
  page: Page;
  save: (name: string) => string;
  disabled: boolean;
}) {
  const [draft, edit] = useState<string>();
  const [error, report] = useState("");
  const [saved, remember] = useState<string>();
  const label = page.contexts.find((c) => c.id === saved)?.label;
  const cancel = () => {
    edit(undefined);
    report("");
  };
  if (draft === undefined)
    return (
      <button
        className="cs-save"
        disabled={disabled}
        title={
          label
            ? "Saved " + label + " · Save another candidate"
            : "Save this point and keep exploring"
        }
        onClick={() => {
          const names = new Set(
            page.contexts.map((c) => c.label.trim().toLowerCase()),
          );
          let n = 1;
          while (names.has("candidate " + n)) n++;
          edit("Candidate " + n);
        }}
      >
        <Columns3 size={14} /> Save candidate
      </button>
    );
  return (
    <form
      className="cs-name"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          remember(save(draft));
          cancel();
        } catch (err) {
          report((err as Error).message);
        }
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      }}
    >
      <input
        autoFocus
        aria-label="Candidate name"
        onFocus={(e) => e.target.select()}
        value={draft}
        maxLength={80}
        onChange={(e) => {
          edit(e.target.value);
          report("");
        }}
      />
      <button type="submit" disabled={!draft.trim() || disabled}>
        Save
      </button>
      <button
        type="button"
        aria-label="Cancel naming candidate"
        onClick={cancel}
      >
        <X size={14} />
      </button>
      {error && <small role="alert">{error}</small>}
    </form>
  );
}
