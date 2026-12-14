import { IndexedFit } from "./IndexedFit";
import type { IndexedFitPreview } from "../indexedFit";
import type { Page } from "../document";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  Database,
  RefreshCw,
  Table2,
  TableProperties,
  SlidersHorizontal,
} from "lucide-react";
import type { IndexedCsv, IndexedCsvView } from "../indexedCsv";
import { plotIndexedCsv, readIndexedRows } from "../indexedCsvStore";
import { fitsCsvTable } from "../csvCapacity";
import type { IndexedAnalysis } from "../indexedAnalysis";
import { IndexedBindings, type BindingActions } from "./IndexedBindings";
import { IndexedAnalysisEditor } from "./IndexedAnalysisEditor";
import {
  IndexedAnalysisResult,
  LinkedSelectionStatus,
  type AnalysisLinks,
} from "./IndexedAnalysisResult";
import { CsvChart } from "./CsvChart";
import "../styles/csvChart.css";
import "../styles/indexedCsv.css";

type Props = BindingActions & {
  applyFit: (preview: IndexedFitPreview) => void;
  page: Page;
  dataset: string;
  source: IndexedCsv;
  view?: IndexedCsvView;
  analysis?: IndexedAnalysis;
  showAnalysis?: { dataset: string };
  links?: AnalysisLinks;
  saveAnalysis: (analysis: IndexedAnalysis | null) => void;
  saveView: (view: IndexedCsvView | null) => void;
  refresh: () => void;
  extract: (start: number, count: number, columns: number[]) => void;
  collapsed?: boolean;
  toggleCollapsed: () => void;
};
const visibleRows = 8;
const fmt = (value: number) => value.toLocaleString();
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Could not read this local source.";

function RowRange({
  rows,
  start,
  end,
  change,
}: {
  rows: number;
  start: number;
  end: number;
  change: (start: number, end: number) => void;
}) {
  return (
    <div className="ic-controls">
      Rows
      <input
        type="number"
        aria-label="First row"
        min={1}
        max={rows}
        required
        value={start || ""}
        onChange={(e) => change(Number(e.target.value), end)}
      />
      –
      <input
        type="number"
        aria-label="Last row"
        min={start || 1}
        max={rows}
        required
        value={end || ""}
        onChange={(e) => change(start, Number(e.target.value))}
      />
    </div>
  );
}

function ExtractRows({
  source,
  initial,
  through,
  extract,
  close,
}: Pick<Props, "source" | "extract"> & {
  initial: number;
  through?: number;
  close: () => void;
}) {
  const [range, setRange] = useState({
    start: initial,
    end:
      through && fitsCsvTable(through - initial + 1, source.headers.length)
        ? through
        : Math.min(source.rows, initial + visibleRows - 1),
  });
  const { start, end } = range;
  const [selected, setSelected] = useState(
    () => new Set(source.headers.map((_, i) => i)),
  );
  const [page, setPage] = useState(0);
  const count = end - start + 1;
  const pageSize = 12;
  const fits = fitsCsvTable(count, selected.size);
  return (
    <form
      className="ic-extract"
      onSubmit={(e) => {
        e.preventDefault();
        if (selected.size && fits) {
          extract(
            start,
            count,
            [...selected].sort((a, b) => a - b),
          );
          close();
        }
      }}
    >
      <div className="ic-controls">
        <RowRange
          rows={source.rows}
          start={start}
          end={end}
          change={(start, end) => setRange({ start, end })}
        />
        <span className="ic-spacer">
          {fmt(selected.size)} {selected.size === 1 ? "column" : "columns"}
        </span>
        <button
          type="button"
          onClick={() => setSelected(new Set(source.headers.map((_, i) => i)))}
        >
          All
        </button>
        <button type="button" onClick={() => setSelected(new Set())}>
          None
        </button>
      </div>
      <div className="ic-columns">
        {source.headers.slice(page, page + pageSize).map((header, i) => (
          <label key={header} title={header}>
            <input
              type="checkbox"
              checked={selected.has(page + i)}
              onChange={(e) => {
                const next = new Set(selected);
                if (e.target.checked) next.add(page + i);
                else next.delete(page + i);
                setSelected(next);
              }}
            />
            <span>{header}</span>
          </label>
        ))}
      </div>
      {source.headers.length > pageSize && (
        <div className="ic-controls">
          <button
            type="button"
            disabled={!page}
            onClick={() => setPage(page - pageSize)}
          >
            Previous
          </button>
          {page + 1}–{Math.min(source.headers.length, page + pageSize)} of{" "}
          {source.headers.length}
          <button
            type="button"
            disabled={page + pageSize >= source.headers.length}
            onClick={() => setPage(page + pageSize)}
          >
            Next
          </button>
        </div>
      )}
      <div className="ic-controls">
        <span>
          {fits
            ? "Save a portable copy of these values."
            : "Select fewer rows or columns for a portable copy."}
        </span>
        <button className="ic-spacer" type="button" onClick={close}>
          Cancel
        </button>
        <button className="ic-primary" disabled={!selected.size || !fits}>
          Add to canvas
        </button>
      </div>
    </form>
  );
}

// A sticky window keeps DOM size independent of the source. Browsers cap
// element height, so compress the scrollbar for tall tables and retain
// one-row precision for keyboard and explicit jumps.
function RowWindow({
  source,
  anchor,
  move,
}: Pick<Props, "source"> & {
  anchor: number;
  move: (row: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [column, setColumn] = useState(0);
  const [draft, setDraft] = useState<string>();
  const [data, setData] = useState<{
    start: number;
    column: number;
    values?: string[][];
    error?: string;
  }>();
  const maxFirst = Math.max(1, source.rows - visibleRows + 1);
  const first = Math.min(anchor, maxFirst);
  const numberWidth = 82;
  const cellWidth = Math.max(
    132,
    Math.floor((464 - numberWidth) / source.headers.length),
  );
  const start = Math.floor((first - 1) / 16) * 16 + 1;
  const columns = source.headers.slice(column, column + 5);
  const current =
    data?.start === start && data.column === column ? data : undefined;
  useEffect(() => {
    let active = true;
    const indices = source.headers
      .slice(column, column + 5)
      .map((_, j) => column + j);
    readIndexedRows(source, start, 16 + visibleRows, indices).then(
      (values) => {
        if (active) setData({ start, column, values });
      },
      (error) => {
        if (active) setData({ start, column, error: errorText(error) });
      },
    );
    return () => {
      active = false;
    };
  }, [source, start, column]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && maxFirst > 1) {
      const offset =
        ((first - 1) / (maxFirst - 1)) * (el.scrollHeight - el.clientHeight);
      if (Math.abs(el.scrollTop - offset) > 1) el.scrollTop = offset;
    }
  }, [first, maxFirst]);
  function jump(row: number) {
    const target = Math.min(source.rows, Math.max(1, row));
    move(target);
    setDraft(undefined);
  }
  return (
    <>
      <div
        className="er-data-scroll ic-scroll"
        ref={scroller}
        role="table"
        aria-label="Source rows"
        aria-rowcount={source.rows + 1}
        aria-colcount={source.headers.length + 1}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            jump(anchor + (e.key === "ArrowDown" ? 1 : -1));
          }
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          setColumn(
            Math.max(
              0,
              Math.min(
                source.headers.length - 1,
                Math.floor(el.scrollLeft / cellWidth),
              ),
            ),
          );
          const max = el.scrollHeight - el.clientHeight;
          if (max <= 0) return;
          const offset = ((first - 1) / Math.max(1, maxFirst - 1)) * max;
          if (Math.abs(offset - el.scrollTop) > 1) {
            move(
              1 +
                Math.round(
                  (maxFirst - 1) * Math.max(0, Math.min(1, el.scrollTop / max)),
                ),
            );
            setDraft(undefined);
          }
        }}
      >
        <div
          style={{
            width: numberWidth + source.headers.length * cellWidth,
            height: Math.min(8_000_000, (source.rows + 1) * 26),
          }}
        >
          <div className="ic-window">
            {Array.from(
              { length: Math.min(visibleRows, source.rows) + 1 },
              (_, index) => {
                const row = first + index - 1;
                const header = index === 0;
                return (
                  <div
                    key={index}
                    role="row"
                    aria-rowindex={header ? 1 : row + 1}
                    data-source-row={header ? undefined : row - 1}
                    className={
                      header
                        ? "ic-head"
                        : row === anchor
                          ? "ic-highlight"
                          : undefined
                    }
                  >
                    <span
                      role={header ? "columnheader" : "rowheader"}
                      style={{ width: numberWidth }}
                    >
                      {header ? "Row" : row}
                    </span>
                    {columns.map((name, j) => {
                      const value = header
                        ? name
                        : current?.values?.[row - start]?.[j];
                      return (
                        <span
                          role={header ? "columnheader" : "cell"}
                          key={name}
                          aria-colindex={column + j + 2}
                          data-source-cell={
                            header ? undefined : row - 1 + "-" + (column + j)
                          }
                          style={{
                            left: numberWidth + (column + j) * cellWidth,
                            width: cellWidth,
                          }}
                          title={value}
                        >
                          {value ?? "…"}
                        </span>
                      );
                    })}
                  </div>
                );
              },
            )}
          </div>
        </div>
      </div>
      {current?.error && <div role="alert">{current.error}</div>}
      <form
        className="ic-controls"
        onSubmit={(e) => {
          e.preventDefault();
          jump(Number(draft ?? anchor));
        }}
      >
        Row
        <input
          aria-label="Go to row"
          type="number"
          min={1}
          max={source.rows}
          required
          value={draft ?? anchor}
          onChange={(e) => setDraft(e.target.value)}
        />
        of {fmt(source.rows)}
        <button aria-label="Go">
          <ArrowRight size={14} />
        </button>
        <span className="ic-spacer" role="status">
          {!current
            ? "Reading…"
            : fmt(source.headers.length) +
              (source.headers.length === 1 ? " column" : " columns")}
        </span>
      </form>
    </>
  );
}

function Axis({
  axis,
  source,
  value,
  set,
}: {
  axis: string;
  source: IndexedCsv;
  value: number;
  set: (column: number) => void;
}) {
  const [filter, search] = useState("");
  const options: number[] = [];
  const query = filter.toLowerCase();
  for (let i = 0; i < source.headers.length && options.length < 80; i++)
    if (source.headers[i].toLowerCase().includes(query)) options.push(i);
  // An exact match remains reachable even when hundreds of headers share a prefix.
  const exact = filter ? source.headers.indexOf(filter) : -1;
  if (exact >= 0 && !options.includes(exact)) options.unshift(exact);
  if (!options.includes(value)) options.unshift(value);
  return (
    <div className="ic-controls ic-axis">
      {axis}
      {source.headers.length > 80 && (
        <input
          type="search"
          aria-label={"Find " + axis + " column"}
          placeholder="Find…"
          value={filter}
          onChange={(e) => search(e.target.value)}
        />
      )}
      <select
        aria-label={axis + " column"}
        value={value}
        onChange={(e) => set(Number(e.target.value))}
      >
        {options.map((i) => (
          <option key={i} value={i}>
            {source.headers[i]}
          </option>
        ))}
      </select>
    </div>
  );
}

function Plot({
  source,
  view,
  saveView,
  reveal,
}: Pick<Props, "source" | "saveView"> & {
  view: IndexedCsvView;
  reveal: (row: number) => void;
}) {
  const [range, setRange] = useState({ start: view.start, end: view.end });
  const [buckets, setBuckets] = useState(0);
  const [result, setResult] = useState<{
    plot?: Awaited<ReturnType<typeof plotIndexedCsv>>;
    error?: string;
  }>();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current!;
    const resize = new ResizeObserver(() =>
      setBuckets(Math.max(1, Math.round(node.clientWidth / 2))),
    );
    resize.observe(node);
    return () => resize.disconnect();
  }, []);
  useEffect(() => {
    if (!buckets) return;
    const controller = new AbortController();
    setResult(undefined);
    plotIndexedCsv(source, view, buckets, controller.signal).then(
      (plot) => {
        if (!controller.signal.aborted) setResult({ plot });
      },
      (error) => {
        if (!controller.signal.aborted) setResult({ error: errorText(error) });
      },
    );
    return () => controller.abort();
  }, [source, view, buckets]);
  const plot = result?.plot;
  return (
    <div ref={box}>
      <div className="ic-controls">
        <Axis
          axis="X"
          source={source}
          value={view.x}
          set={(x) => saveView({ ...view, x })}
        />
        <Axis
          axis="Y"
          source={source}
          value={view.y}
          set={(y) => saveView({ ...view, y })}
        />
      </div>
      {plot?.points.length ? (
        <CsvChart
          sampled
          chart={{
            kind: "scatter",
            items: plot.points,
            xLabel: source.headers[view.x],
            yLabel: source.headers[view.y],
            skipped: plot.skipped,
            totalRows: view.end - view.start + 1,
          }}
          reveal={(i) => reveal(i + 1)}
        />
      ) : (
        <div className="ic-loading" role={result?.error ? "alert" : "status"}>
          {result?.error ??
            (plot
              ? "No paired numeric values. Try other columns or rows."
              : "Reading source columns…")}
        </div>
      )}
      <form
        className="ic-controls"
        onSubmit={(e) => {
          e.preventDefault();
          saveView({ ...view, ...range });
        }}
      >
        <RowRange
          rows={source.rows}
          {...range}
          change={(start, end) => setRange({ start, end })}
        />
        <button
          className="ic-spacer"
          disabled={range.start === view.start && range.end === view.end}
        >
          Zoom
        </button>
        <button
          type="button"
          onClick={() => {
            setRange({ start: 1, end: source.rows });
            saveView({ ...view, start: 1, end: source.rows });
          }}
        >
          Reset
        </button>
      </form>
    </div>
  );
}

export function IndexedCsvRegion({
  applyFit,
  page,
  dataset,
  source,
  analysis,
  links,
  saveAnalysis,
  view,
  saveView,
  extract,
  refresh,
  collapsed,
  toggleCollapsed,
  showAnalysis,
  ...actions
}: Props) {
  const [anchor, move] = useState(1);
  const [extractFrom, setExtractFrom] = useState<number>();
  const [showRows, setShowRows] = useState(false);
  const [editor, edit] = useState<{ baseline?: IndexedAnalysis }>();
  const [active, setActive] = useState(!!analysis);
  const analyzing = active && analysis;
  useEffect(() => {
    setActive(!!analysis);
    setExtractFrom(undefined);
  }, [analysis]);
  useEffect(() => {
    if (showAnalysis) {
      setActive(true);
      setExtractFrom(undefined);
    }
  }, [showAnalysis]);
  function reveal(row: number) {
    move(row);
    setShowRows(true);
    setActive(false);
  }
  const chart = view && !showRows;
  useEffect(() => {
    setShowRows(false);
    setExtractFrom(undefined);
  }, [view]);
  return (
    <div
      className="er-data indexed-csv"
      aria-label={"Data source " + source.name}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <header>
        <button
          className="er-data-collapse"
          aria-label={collapsed ? "Expand dataset" : "Collapse dataset"}
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <b title={source.name}>{source.name}</b>
        <span title="The snapshot is stored in this browser. Reconnect the CSV in another browser using Refresh.">
          <Database size={12} /> Local · {fmt(source.rows)}{" "}
          {source.rows === 1 ? "row" : "rows"}
        </span>
        {!collapsed && (
          <div className="csv-viz-actions">
            <button
              aria-label="Refresh"
              title="Choose a CSV to refresh or reconnect this source"
              onClick={refresh}
            >
              <RefreshCw size={14} />
            </button>
            {analyzing ? (
              <>
                <button onClick={() => setActive(false)}>
                  <Table2 size={14} />
                  Source
                </button>
                <button onClick={() => edit({ baseline: analysis })}>
                  <SlidersHorizontal size={14} />
                  Edit analysis
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => {
                    if (analysis) {
                      setExtractFrom(undefined);
                      setActive(true);
                    } else edit({});
                  }}
                >
                  <SlidersHorizontal size={14} />
                  {analysis ? "Analysis" : "Analyze"}
                </button>
                <button
                  aria-expanded={extractFrom !== undefined}
                  onClick={() =>
                    setExtractFrom(
                      extractFrom === undefined
                        ? chart
                          ? view.start
                          : anchor
                        : undefined,
                    )
                  }
                >
                  <TableProperties size={14} />
                  Extract
                </button>
                <button
                  onClick={() => {
                    setExtractFrom(undefined);
                    if (chart) saveView(null);
                    else if (view) setShowRows(false);
                    else
                      saveView({
                        x: 0,
                        y: Math.min(1, source.headers.length - 1),
                        start: 1,
                        end: source.rows,
                      });
                  }}
                >
                  {chart ? (
                    <>
                      <Table2 size={14} />
                      Table
                    </>
                  ) : (
                    <>
                      <ChartNoAxesCombined size={14} />
                      {view ? "Back to chart" : "Chart"}
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        )}
      </header>
      {editor && (
        <IndexedAnalysisEditor
          page={page}
          dataset={dataset}
          source={source}
          analysis={editor.baseline}
          linked={links?.driving ? undefined : links?.active}
          close={() => edit(undefined)}
          save={(next) => {
            if (JSON.stringify(editor.baseline) !== JSON.stringify(analysis))
              throw Error(
                "The analysis changed. Reopen the editor to see the latest version.",
              );
            saveAnalysis(next);
            setActive(!!next);
            setExtractFrom(undefined);
          }}
        />
      )}
      {!collapsed && (
        <div data-canvas-controls="">
          {!analyzing && (
            <LinkedSelectionStatus
              page={page}
              source={source}
              links={links}
              raw
            />
          )}
          {analyzing ? (
            <Fragment key={JSON.stringify(analysis)}>
              <IndexedAnalysisResult
                page={page}
                source={source}
                analysis={analyzing}
                links={
                  links && {
                    ...links,
                    hasBindings: !!actions.bindings?.length,
                    canFit: !!analyzing.model,
                  }
                }
                reveal={reveal}
              />
              {actions.bind && (
                <IndexedBindings
                  page={page}
                  source={source}
                  analysis={analyzing}
                  linked={links?.active}
                  {...actions}
                  bind={actions.bind}
                >
                  {analyzing.model && (
                    <IndexedFit
                      page={page}
                      dataset={dataset}
                      source={source}
                      analysis={analyzing}
                      linked={links?.active}
                      apply={applyFit}
                    />
                  )}
                </IndexedBindings>
              )}
            </Fragment>
          ) : extractFrom !== undefined ? (
            <ExtractRows
              source={source}
              initial={extractFrom}
              through={chart ? view.end : undefined}
              extract={extract}
              close={() => setExtractFrom(undefined)}
            />
          ) : chart ? (
            <Plot
              key={JSON.stringify(view)}
              source={source}
              view={view}
              saveView={saveView}
              reveal={reveal}
            />
          ) : (
            <RowWindow source={source} anchor={anchor} move={move} />
          )}
        </div>
      )}
    </div>
  );
}
