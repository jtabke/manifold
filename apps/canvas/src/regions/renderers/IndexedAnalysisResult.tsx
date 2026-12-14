import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import type { IndexedCsv } from "../indexedCsv";
import type {
  IndexedAnalysis,
  AnalysisItem,
  AnalysisResult,
} from "../indexedAnalysis";
import { queryIndexedCsv } from "../indexedCsvStore";
import { CustomVisual } from "./CustomVisual";
import { columnLabels } from "./LiveQueryEditor";

type Input = { source: IndexedCsv; analysis: IndexedAnalysis };
const pageSize = 8;
const fmt = (n: number) => n.toLocaleString();

export function useAnalysisResult(
  { source, analysis }: Input,
  offset = 0,
  membersOf?: number,
  preview = false,
  disabled = false,
) {
  const request = useMemo(
    () => ({ source, analysis, offset, membersOf }),
    [source, analysis, offset, membersOf],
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
    const job = new AbortController();
    active.current = job;
    const timer = setTimeout(
      () => {
        queryIndexedCsv(
          source,
          analysis,
          {
            offset,
            limit: pageSize,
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
          <button onClick={reading.retry}>Retry</button>
        </>
      ) : (
        <>
          <span role="status">Scanning source rows…</span>
          <button onClick={reading.cancel}>Stop</button>
        </>
      )}
    </div>
  );
}

export function AnalysisTable({
  result,
  members = false,
  inspect,
}: {
  result: AnalysisResult;
  members?: boolean;
  inspect?: (item: AnalysisItem) => void;
}) {
  const headers = columnLabels(result);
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
            return (
              <tr key={item.row}>
                <th scope="row">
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
}: {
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
  if (!analysis.visual) return null;
  if (!result.marks.length)
    return <p className="ia-loading">No matching marks.</p>;
  const selected = table.rows.find((r) => r.sources[0].id === String(picked));
  return (
    <>
      <CustomVisual
        table={table}
        spec={analysis.visual}
        selection={selected?.sources}
        select={([source]) => {
          const item = result.marks.find((m) => String(m.row) === source.id);
          if (item) {
            pick(item.row);
            inspect?.(item);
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
        {analysis.group
          ? "Rows identify groups"
          : "Rows identify source records"}
        {inspect &&
          (analysis.group
            ? " · Select a mark to inspect members"
            : " · Select a mark to show its record")}
      </small>
    </>
  );
}

export function IndexedAnalysisResult({
  source,
  analysis,
  reveal,
}: Input & { reveal: (row: number) => void }) {
  const [chart, showChart] = useState(!!analysis.visual);
  const [offset, setOffset] = useState(0);
  const [group, setGroup] = useState<{ row: number; offset: number }>();
  const start = group?.offset ?? offset;
  const reading = useAnalysisResult({ source, analysis }, start, group?.row);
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
    <section className="ia-result" aria-label="Saved analysis">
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
      {!result ? (
        <AnalysisStatus reading={reading} />
      ) : chart && !group ? (
        <AnalysisVisual analysis={analysis} result={result} inspect={inspect} />
      ) : (
        <>
          <AnalysisTable
            key={start}
            result={result}
            members={!!group}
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
    </section>
  );
}
