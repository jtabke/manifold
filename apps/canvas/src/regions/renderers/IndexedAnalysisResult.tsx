import type { Page } from "../document";
import { indexedColumnLabels, scanInputs } from "../indexedInputs";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Link2,
  Plus,
  Unlink2,
  X,
} from "lucide-react";
import {
  selectionPredicate,
  type IndexedFilter,
  type IndexedSelection,
} from "../indexedSelection";
import type { IndexedCsv } from "../indexedCsv";
import type { IndexedMetric } from "../indexedMetricSchema";
import type {
  IndexedAnalysis,
  AnalysisItem,
  AnalysisResult,
} from "../indexedAnalysis";
import { queryIndexedCsv } from "../indexedCsvStore";
import { CustomVisual } from "./CustomVisual";
import { columnLabels } from "./LiveQueryEditor";

type Input = { page: Page; source: IndexedCsv; analysis: IndexedAnalysis };
export type AnalysisLinks = {
  count: number;
  hasBindings?: boolean;
  canFit?: boolean;
  active?: IndexedFilter;
  driving: boolean;
  add: () => void;
  unlink: () => void;
  select: (selection: IndexedSelection | null) => void;
};

function selectionLabel(
  page: Page,
  source: IndexedCsv,
  { analysis, selection }: IndexedFilter,
) {
  if ("row" in selection) return "Row " + fmt(selection.row);
  const labels = indexedColumnLabels(page, source, analysis);
  const column = (i: number) => labels[i];
  if ("keys" in selection)
    return (
      selection.keys
        .map(
          (key, i) =>
            column(analysis.group!.by[i]) + " = " + (key ?? "missing"),
        )
        .join(" · ") || "All matching rows"
    );
  const range = (index: number, bounds: number[]) =>
    column(index) + " " + bounds.map((n) => +n.toPrecision(5)).join(" – ");
  return (
    range(selection.x, selection.xRange) +
    " · " +
    range(selection.y, selection.yRange)
  );
}

export function LinkedSelectionStatus({
  page,
  source,
  links,
  raw = false,
}: {
  page: Page;
  source: IndexedCsv;
  links?: AnalysisLinks;
  raw?: boolean;
}) {
  if (!links?.active) return null;
  const label = selectionLabel(page, source, links.active);
  return (
    <div className="ia-linked-selection" role="status">
      <span title={label}>
        {raw
          ? "Unfiltered source · Linked selection"
          : links.driving
            ? "Selected"
            : "Filtered"}{" "}
        · {label}
      </span>
      <button
        aria-label="Clear selection"
        title="Clear selection for all linked views"
        onClick={() => links.select(null)}
      >
        <X size={14} /> Clear
      </button>
    </div>
  );
}

function highlights(links?: AnalysisLinks) {
  if (links?.driving && links.active) {
    const { analysis, selection } = links.active;
    return selectionPredicate(analysis, selection, "result");
  }
}

function pickRow(item: AnalysisItem): IndexedSelection {
  return item.sourceRow === undefined
    ? { keys: item.values.slice(0, -1) }
    : { row: item.sourceRow };
}

const pageSize = 8;
const fmt = (n: number) => n.toLocaleString();

function useScanInputs(
  page: Page,
  analysis: IndexedAnalysis,
  linked?: IndexedFilter,
) {
  // Ignore unrelated worksheet edits but invalidate immediately when the
  // response, active scenario, lookup snapshot or selection driver changes.
  return useMemo(() => {
    try {
      const inputs = scanInputs(page, analysis, linked);
      return { inputs, key: JSON.stringify(inputs) };
    } catch (e) {
      const error = (e as Error).message;
      return { error, key: "error:" + error };
    }
  }, [page, analysis, linked?.analysis]);
}

export function useAnalysisResult(
  {
    page,
    source,
    analysis,
    linked,
    metric,
  }: Input & { linked?: IndexedFilter; metric?: IndexedMetric },
  offset = 0,
  membersOf?: number,
  preview = false,
  disabled = false,
) {
  const dependencies = useScanInputs(page, analysis, linked);
  const request = useMemo(
    () => ({
      source,
      analysis,
      offset,
      membersOf,
      linked,
      metric,
      dependencies,
    }),
    [
      dependencies.key,
      source,
      analysis,
      offset,
      membersOf,
      linked?.analysis,
      linked?.selection,
      metric,
    ],
  );
  const [state, setState] = useState<{
    request: typeof request;
    result?: AnalysisResult;
    error?: string;
  }>();
  const [retry, run] = useState(0);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (disabled) return;
    if (request.dependencies.error) {
      setState({ request, error: request.dependencies.error });
      return;
    }
    const job = new AbortController();
    active.current = job;
    const timer = setTimeout(
      () => {
        queryIndexedCsv(
          source,
          analysis,
          {
            ...request.dependencies.inputs,
            offset,
            ...(linked && { linked }),
            limit: metric ? 1 : pageSize,
            ...(metric && { metrics: [metric] }),
            ...(membersOf !== undefined
              ? { membersOf }
              : analysis.visual
                ? { buckets: 220 }
                : {}),
          },
          job.signal,
        ).then(
          (result) => {
            if (!job.signal.aborted) setState({ request, result });
          },
          (e) => {
            if (!job.signal.aborted)
              setState({ request, error: (e as Error).message });
          },
        );
      },
      preview ? 300 : 0,
    );
    return () => {
      clearTimeout(timer);
      job.abort();
    };
  }, [request, retry, preview, disabled]);
  return {
    ...(request === state?.request ? state : {}),
    cancel: () => {
      active.current?.abort();
      setState({ request, error: "Analysis stopped." });
    },
    retry: () => {
      setState(undefined);
      run((v) => v + 1);
    },
  };
}
type Reading = ReturnType<typeof useAnalysisResult>;
export function AnalysisStatus({ reading }: { reading: Reading }) {
  return (
    <div className="ia-loading">
      {reading.error ? (
        <>
          <span role="alert">{reading.error}</span>
          <button type="button" onClick={reading.retry}>
            Retry
          </button>
        </>
      ) : (
        <>
          <span role="status">Scanning source rows…</span>
          <button type="button" onClick={reading.cancel}>
            Stop
          </button>
        </>
      )}
    </div>
  );
}

export function AnalysisTable({
  result,
  members = false,
  links,
  inspect,
}: {
  result: AnalysisResult;
  members?: boolean;
  links?: AnalysisLinks;
  inspect?: (item: AnalysisItem) => void;
}) {
  const headers = columnLabels(result);
  const matches = highlights(links);
  if (!result.items.length)
    return <p className="ia-loading">No matching rows.</p>;
  return (
    <div className="ia-table" tabIndex={0}>
      <table aria-label={members ? "Group members" : "Analysis results"}>
        <thead>
          <tr>
            <th scope="col">
              {result.items[0].sourceRow === undefined
                ? "Members"
                : "Source row"}
            </th>
            {headers.map((h, i) => (
              <th scope="col" key={i} title={h}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {result.items.map((item) => {
            const label = fmt(item.sourceRow ?? item.memberCount);
            const selected = matches?.(item.values, item.sourceRow);
            return (
              <tr key={item.row} data-chosen={selected}>
                <th scope="row">
                  {links && (
                    <button
                      className="ia-pick"
                      aria-label={
                        item.sourceRow === undefined
                          ? "Select group " + item.row
                          : "Select source row " + item.sourceRow
                      }
                      title={
                        links.canFit
                          ? "Select observations for fitting"
                          : links.hasBindings
                            ? "Filter worksheet quantities and linked views"
                            : "Filter linked views"
                      }
                      aria-pressed={!!selected}
                      onClick={() => links.select(pickRow(item))}
                    >
                      <Link2 size={14} />
                    </button>
                  )}
                  {inspect ? (
                    <button
                      aria-label={
                        item.sourceRow === undefined
                          ? "Inspect group " + item.row
                          : "Show source row " + item.sourceRow
                      }
                      title={
                        item.sourceRow === undefined
                          ? "Inspect contributing rows"
                          : "Show the original record"
                      }
                      onClick={() => inspect(item)}
                    >
                      {label}
                      <ChevronRight size={12} />
                    </button>
                  ) : (
                    label
                  )}
                  {!!item.lookupRows?.length && (
                    <small title="Contributing rows in the lookup CSV">
                      {" "}
                      · Lookup {item.lookupRows.map(fmt).join(", ")}
                    </small>
                  )}
                </th>
                {item.values.map((v, i) => (
                  <td key={i} title={v === null ? "Missing value" : String(v)}>
                    {v ?? "—"}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AnalysisVisual({
  analysis,
  result,
  inspect,
  links,
}: {
  links?: AnalysisLinks;
  analysis: IndexedAnalysis;
  result: AnalysisResult;
  inspect?: (item: AnalysisItem) => void;
}) {
  const [picked, pick] = useState<number>();
  // The chart needs a stable address for each mark. Group ordinals are
  // synthetic addresses only: choosing one opens its actual contributing rows.
  const table = useMemo(
    () => ({
      headers: result.headers,
      units: result.units,
      rows: result.marks.map((item) => ({
        ...item,
        sources: [{ id: String(item.row), row: item.sourceRow ?? item.row }],
      })),
    }),
    [result],
  );
  const filter = links?.driving ? links.active?.selection : undefined;
  const selected = useMemo(() => {
    if (!links) return table.rows.find((r) => r.row === picked)?.sources;
    const matches = highlights(links);
    return matches
      ? table.rows
          .filter((r) => matches(r.values, r.sourceRow))
          .flatMap((r) => r.sources)
      : undefined;
  }, [table, !!links, filter, links?.active?.analysis, picked]);
  if (!analysis.visual) return null;
  if (!result.marks.length)
    return <p className="ia-loading">No matching marks.</p>;
  return (
    <>
      <CustomVisual
        table={table}
        spec={analysis.visual}
        selection={selected}
        linked={!!links}
        brush={
          links && !analysis.group
            ? {
                range: filter && "x" in filter ? filter : undefined,
                select: links.select,
              }
            : undefined
        }
        select={([source], drill) => {
          const item = result.marks.find((m) => String(m.row) === source.id);
          if (item) {
            if (links && !drill) links.select(pickRow(item));
            else {
              pick(item.row);
              inspect?.(item);
            }
          }
        }}
      />
      <small>
        {result.marks.length < result.total
          ? fmt(result.marks.length) +
            " sampled from " +
            fmt(result.total) +
            " · "
          : ""}
        {links
          ? links.canFit
            ? "Select observations to fit · Shift-select to inspect"
            : links.hasBindings
              ? "Select to update quantities · Shift-select to inspect"
              : "Select a mark to filter linked views · Shift-select to inspect"
          : analysis.group
            ? "Rows identify groups"
            : "Rows identify source records"}
        {!links &&
          inspect &&
          (analysis.group
            ? " · Select a mark to inspect members"
            : " · Select a mark to show its record")}
      </small>
    </>
  );
}

export function IndexedAnalysisResult({
  page,
  source,
  analysis,
  links,
  reveal,
}: Input & { links?: AnalysisLinks; reveal: (row: number) => void }) {
  const [chart, showChart] = useState(!!analysis.visual);
  const linked = links?.driving ? undefined : links?.active;
  const dependencies = useScanInputs(page, analysis, linked);
  const key = useMemo(
    () => JSON.stringify([linked, dependencies.key]),
    [linked?.analysis, linked?.selection, dependencies.key],
  );
  return (
    <section className="ia-result" aria-label="Saved analysis">
      <ResultPage
        key={key}
        page={page}
        source={source}
        analysis={analysis}
        links={links}
        linked={linked}
        chart={chart}
        showChart={showChart}
        reveal={reveal}
      />
    </section>
  );
}

// Reset paging and group ordinals when the incoming filter changes. Keep
// a reader's chosen table or chart open while the matching records update.
function ResultPage({
  page: worksheet,
  source,
  analysis,
  links,
  linked,
  chart,
  showChart,
  reveal,
}: Input & {
  links?: AnalysisLinks;
  linked?: IndexedFilter;
  chart: boolean;
  showChart: (on: boolean) => void;
  reveal: (row: number) => void;
}) {
  const interactive =
    links && (links.count > 1 || links.hasBindings || links.canFit)
      ? links
      : undefined;
  const [offset, setOffset] = useState(0);
  const [group, setGroup] = useState<{ row: number; offset: number }>();
  const start = group?.offset ?? offset;
  const reading = useAnalysisResult(
    { page: worksheet, source, analysis, linked },
    start,
    group?.row,
  );
  const { result } = reading;
  const inspect = (item: AnalysisItem) => {
    if (item.sourceRow !== undefined) reveal(item.sourceRow);
    else setGroup({ row: item.row, offset: 0 });
  };
  const move = (n: number) =>
    group ? setGroup({ ...group, offset: n }) : setOffset(n);
  const pages = result ? Math.ceil(result.total / pageSize) : 0;
  const page = Math.floor(start / pageSize) + 1;
  return (
    <>
      <div className="ia-bar">
        {group ? (
          <button onClick={() => setGroup(undefined)}>
            <ArrowLeft size={14} />
            Group {group.row}
          </button>
        ) : (
          analysis.visual && (
            <div className="ia-switch">
              <button aria-pressed={chart} onClick={() => showChart(true)}>
                Chart
              </button>
              <button aria-pressed={!chart} onClick={() => showChart(false)}>
                Results
              </button>
            </div>
          )
        )}
        {interactive && interactive.count > 1 && (
          <span className="ia-link-count">
            <Link2 size={14} />
            {interactive.count} linked
          </span>
        )}
        {links && (
          <button
            onClick={links.add}
            title="Add a linked detail table. Use Edit analysis to customize it."
          >
            <Plus size={14} />
            Add linked view
          </button>
        )}
        {interactive && interactive.count > 1 && (
          <button
            aria-label="Unlink view"
            title="Keep this view independent"
            onClick={interactive.unlink}
          >
            <Unlink2 size={14} />
          </button>
        )}
        {result && (
          <small>
            {group
              ? fmt(result.total) + " contributing rows"
              : fmt(result.matched) +
                " matched" +
                (analysis.group
                  ? " · " +
                    fmt(result.total) +
                    (result.total === 1 ? " group" : " groups")
                  : "")}
          </small>
        )}
      </div>
      <LinkedSelectionStatus
        page={worksheet}
        source={source}
        links={interactive}
      />
      {!result ? (
        <AnalysisStatus reading={reading} />
      ) : chart && !group ? (
        <AnalysisVisual
          analysis={analysis}
          result={result}
          inspect={inspect}
          links={interactive}
        />
      ) : (
        <>
          <AnalysisTable
            key={start}
            result={result}
            members={!!group}
            links={group ? undefined : interactive}
            inspect={inspect}
          />
          {pages > 1 && (
            <div className="ic-controls ia-pages">
              <button
                aria-label="Previous results"
                disabled={!start}
                onClick={() => move(start - pageSize)}
              >
                <ChevronLeft size={15} />
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const next = new FormData(e.currentTarget).get("page");
                  move((Number(next) - 1) * pageSize);
                }}
              >
                Page{" "}
                <input
                  key={page}
                  aria-label="Results page"
                  type="number"
                  name="page"
                  min="1"
                  max={pages}
                  defaultValue={page}
                  required
                />{" "}
                of {fmt(pages)}
              </form>
              <button
                aria-label="Next results"
                disabled={page >= pages}
                onClick={() => move(start + pageSize)}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
