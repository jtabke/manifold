import { CSV_PAGE_ROWS } from "../csvCapacity";
import { useContext, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChartNetwork,
  ChartNoAxesCombined,
  Table2,
  Target,
  Link2,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import type { Page } from "../document";
import {
  calibrateModelToCsv,
  type ModelCalibrationResult,
} from "../modelCalibration";
import { project } from "../worksheetProjection";
import { SearchActions } from "./CanvasSearch";
import { readCsv, numericCell, type CsvData } from "../dataSources";
import { selectionKind, type DataSelection } from "../dataFeedback";
import { CsvChart } from "./CsvChart";
import { CsvChartEditor } from "./CsvChartEditor";
import type { CsvVisualization } from "../visualization";
import { csvChart } from "../csvVisualization";
import "../styles/csvChart.css";
export function DataRegion({
  view,
  investigate,
  selectedRows,
  savedStudy,
  saveView,
  version,
  data,
  bound,
  select,
  selected,
  dataset,
  selection,
  choose,
  connect,
  collapsed,
  toggleCollapsed,
  trace,
  navigating,
  page,
  curveInputs,
  onFitCurve,
}: {
  data: CsvData;
  version: unknown;
  view?: CsvVisualization;
  investigate: () => void;
  selectedRows?: number[];
  savedStudy: boolean;
  saveView: (view: CsvVisualization | null) => void;
  dataset: string;
  selection?: DataSelection;
  collapsed?: boolean;
  toggleCollapsed: () => void;
  trace?: () => void;
  navigating?: boolean;
  page?: Page;
  curveInputs?: { id: string; label: string }[];
  onFitCurve?: (req: {
    xColumn: number;
    yColumn: number;
    inputId: string;
    maxKnots: number;
  }) => void;
  choose: (
    rows: number[],
    columns: number[],
    kind: DataSelection["kind"],
  ) => void;
  connect: (columns: number[], rows: number[]) => void;
  bound: { row: number; column: number; id: string; name: string }[];
  select: (id: string) => void;
  selected?: string;
}) {
  const table = readCsv(data),
    [start, setStart] = useState(0);
  const picked =
    selection?.dataset === dataset
      ? selection
      : { dataset, rows: [], columns: [], kind: "series" as const };
  const actions = useContext(SearchActions);
  const [editing, edit] = useState<{ version: unknown }>();
  const [tableVisible, showTable] = useState(false);
  const [fitting, setFitting] = useState(false);
  const [calibrating, setCalibrating] = useState(false);
  const [calOutput, setCalOutput] = useState<string>("");
  const [calResult, setCalResult] = useState<{
    data: ModelCalibrationResult | null;
    error: string;
  } | null>(null);
  const calOutputs = useMemo(() => {
    if (!page) return [];
    const proj = project(page);
    return page.regions
      .filter(
        (r) =>
          proj.kinds[r.id] === "equation" &&
          !proj.errors.has(r.id) &&
          proj.statements.get(r.id)?.name,
      )
      .map((r) => ({ id: r.id, label: proj.statements.get(r.id)!.name }));
  }, [page]);
  useEffect(() => {
    if (
      calOutputs.length &&
      (!calOutput || !calOutputs.some((o) => o.id === calOutput))
    ) {
      setCalOutput(calOutputs[0].id);
    }
  }, [calOutputs, calOutput]);
  const numericCols = useMemo(
    () =>
      table.headers
        .map((_, c) => c)
        .filter((c) => {
          let n = 0;
          for (const row of table.rows) {
            if (numericCell(row[c] || "")) n++;
            if (n >= 2) return true;
          }
          return false;
        }),
    [table],
  );
  const [fitX, setFitX] = useState<number>(() => numericCols[0] ?? 0);
  const [fitY, setFitY] = useState<number>(() => numericCols[1] ?? 1);
  const [fitInput, setFitInput] = useState<string>(
    () => curveInputs?.[0]?.id ?? "",
  );
  const [fitKnots, setFitKnots] = useState<number>(12);
  useEffect(() => {
    if (
      curveInputs?.length &&
      (!fitInput || !curveInputs.some((i) => i.id === fitInput))
    ) {
      setFitInput(curveInputs[0].id);
    }
  }, [curveInputs, fitInput]);
  const chart = useMemo(
    () => (view && !collapsed ? csvChart(data, view) : undefined),
    [data, view, collapsed],
  );
  useEffect(() => showTable(false), [view]);
  const kind = selectionKind(picked),
    hasSelection = !!picked.rows.length || !!picked.columns.length;
  const linkColumns =
    kind === "record"
      ? table.headers
          .map((_, c) => c)
          .filter((c) => numericCell(table.rows[picked.rows[0]]?.[c] || ""))
      : picked.columns;
  useEffect(() => {
    if (picked.rows.length === 1)
      setStart(Math.floor(picked.rows[0] / CSV_PAGE_ROWS) * CSV_PAGE_ROWS);
  }, [
    selection?.dataset,
    selection?.rows.join(","),
    selection?.columns.join(","),
    selection?.kind,
  ]);
  const input =
    kind === "cell"
      ? bound.find(
          (b) => b.row === picked.rows[0] && b.column === picked.columns[0],
        )
      : undefined;
  return (
    <div
      className="er-data"
      aria-label={`Data source ${data.name}`}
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
        <b
          title={
            data.origin
              ? data.name +
                " · Source columns " +
                data.origin.columns.map((i) => i + 1).join(", ") +
                " · Snapshot " +
                data.origin.digest.slice(0, 12)
              : data.name
          }
        >
          {data.name}
        </b>
        <span>{table.rows.length} measurements</span>
        {!collapsed && (
          <div className="csv-viz-actions">
            <button
              aria-label="Investigate"
              title="Investigate · Link charts and source rows"
              className={savedStudy ? "iv-saved" : ""}
              onClick={investigate}
            >
              <ChartNetwork size={15} />
              {!view && "Investigate"}
              {selectedRows?.length ? " · " + selectedRows.length : ""}
            </button>
            {view && (
              <button onClick={() => showTable(!tableVisible)}>
                <Table2 size={13} />
                {tableVisible ? "Back to chart" : "Table"}
              </button>
            )}
            <button onClick={() => edit({ version })}>
              <ChartNoAxesCombined size={14} />
              {view ? "Edit chart" : "Chart"}
            </button>
            {onFitCurve && numericCols.length >= 2 && (
              <button
                type="button"
                className="csv-fit-curve-btn"
                aria-expanded={fitting}
                title="Convert two CSV columns into a units-checked compiled interp() equation"
                onClick={() => {
                  if (!fitting && picked.columns.length >= 2) {
                    setFitX(picked.columns[0]);
                    setFitY(picked.columns[1]);
                  }
                  setCalibrating(false);
                  setFitting((v) => !v);
                }}
              >
                ƒ(x) Fit curve
              </button>
            )}
            {page && numericCols.length >= 2 && calOutputs.length > 0 && (
              <button
                type="button"
                className="csv-fit-curve-btn"
                data-csv-calibrate=""
                aria-expanded={calibrating}
                title="Calibrate physical worksheet parameters to measured CSV data via compiled Levenberg-Marquardt least squares"
                onClick={() => {
                  if (!calibrating && picked.columns.length >= 2) {
                    setFitX(picked.columns[0]);
                    setFitY(picked.columns[1]);
                  }
                  setFitting(false);
                  setCalResult(null);
                  setCalibrating((v) => !v);
                }}
              >
                <Target size={12} />
                Calibrate
              </button>
            )}
          </div>
        )}
      </header>
      {fitting && !collapsed && onFitCurve && (
        <div
          className="csv-fit-bar"
          role="group"
          aria-label="Fit compiled interp() curve"
          data-csv-fit-bar=""
          onPointerDown={(e) => e.stopPropagation()}
        >
          <label>
            X
            <select
              aria-label="Curve X column"
              value={fitX}
              onChange={(e) => setFitX(Number(e.target.value))}
            >
              {numericCols.map((c) => (
                <option key={c} value={c}>
                  {table.headers[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Y
            <select
              aria-label="Curve Y column"
              value={fitY}
              onChange={(e) => setFitY(Number(e.target.value))}
            >
              {numericCols.map((c) => (
                <option key={c} value={c}>
                  {table.headers[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Input
            <select
              aria-label="Curve input variable"
              value={fitInput}
              onChange={(e) => setFitInput(e.target.value)}
            >
              {(curveInputs ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Knots
            <select
              aria-label="Maximum curve knots"
              value={fitKnots}
              onChange={(e) => setFitKnots(Number(e.target.value))}
            >
              {[6, 8, 12, 16].map((k) => (
                <option key={k} value={k}>
                  ≤{k}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="csv-fit-apply"
            disabled={!fitInput || fitX === fitY}
            onClick={() => {
              onFitCurve({
                xColumn: fitX,
                yColumn: fitY,
                inputId: fitInput,
                maxKnots: fitKnots,
              });
              setFitting(false);
            }}
          >
            Create interp()
          </button>
          {!curveInputs?.length && (
            <small>Define a numeric variable first (e.g. v = 20 m/s)</small>
          )}
        </div>
      )}
      {calibrating && !collapsed && page && (
        <div
          className="csv-fit-bar csv-cal-bar"
          role="group"
          aria-label="Calibrate physical model to CSV test data"
          data-csv-calibrate-bar=""
          onPointerDown={(e) => e.stopPropagation()}
        >
          <label>
            X
            <select
              aria-label="Calibration X column"
              value={fitX}
              onChange={(e) => setFitX(Number(e.target.value))}
            >
              {numericCols.map((c) => (
                <option key={c} value={c}>
                  {table.headers[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Y
            <select
              aria-label="Calibration Y column"
              value={fitY}
              onChange={(e) => setFitY(Number(e.target.value))}
            >
              {numericCols.map((c) => (
                <option key={c} value={c}>
                  {table.headers[c]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sweep
            <select
              aria-label="Calibration swept input"
              value={fitInput}
              onChange={(e) => setFitInput(e.target.value)}
            >
              {(curveInputs ?? []).map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Model Y
            <select
              aria-label="Calibration predicted equation"
              value={calOutput}
              onChange={(e) => setCalOutput(e.target.value)}
            >
              {calOutputs.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="csv-fit-apply"
            data-csv-calibrate-run=""
            disabled={!fitInput || !calOutput || fitX === fitY}
            onClick={() => {
              try {
                const res = calibrateModelToCsv(page, {
                  datasetId: dataset,
                  xColumn: fitX,
                  yColumn: fitY,
                  inputId: fitInput,
                  outputId: calOutput,
                });
                setCalResult({ data: res, error: "" });
              } catch (err) {
                setCalResult({ data: null, error: (err as Error).message });
              }
            }}
          >
            Fit model
          </button>
          {calResult?.error && (
            <small className="csv-cal-err">{calResult.error}</small>
          )}
          {calResult?.data && (
            <div className="csv-cal-summary" data-csv-calibrate-result="">
              <span>
                RMSE{" "}
                <b>
                  {calResult.data.beforeRmse.toPrecision(3)} →{" "}
                  {calResult.data.afterRmse.toPrecision(3)}
                </b>{" "}
                {calResult.data.outputUnit} · R²{" "}
                <b>{calResult.data.afterR2.toFixed(3)}</b>
              </span>
              <span className="csv-cal-params">
                {calResult.data.parameters
                  .map(
                    (pr) =>
                      `${pr.name}: ${pr.displayBefore.toPrecision(3)}→${pr.displayAfter.toPrecision(3)}${pr.unit ? " " + pr.unit : ""}`,
                  )
                  .join(" · ")}
              </span>
              {calResult.data.marginImpact.some((m) => m.flipped) && (
                <span className="csv-cal-flip">
                  <AlertTriangle size={11} />{" "}
                  {calResult.data.marginImpact
                    .filter((m) => m.flipped)
                    .map(
                      (m) =>
                        `${m.label} (${m.beforePass ? "Pass→FAIL" : "Fail→PASS"})`,
                    )
                    .join(", ")}
                </span>
              )}
              <div className="csv-cal-acts">
                {actions?.broadcastTrial && (
                  <button
                    type="button"
                    className="cs-synth-btn"
                    onClick={() =>
                      actions.broadcastTrial?.({
                        source: `Calibrated to ${data.name}`,
                        inputs: calResult.data!.inputs,
                      })
                    }
                  >
                    Preview
                  </button>
                )}
                {actions?.commitInputs && (
                  <button
                    type="button"
                    className="cs-synth-btn cs-synth-btn-commit"
                    onClick={() => {
                      actions.commitInputs?.(
                        calResult.data!.inputs,
                        `Calibrated to ${data.name}`,
                      );
                      setCalibrating(false);
                    }}
                  >
                    Commit
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {editing && (
        <CsvChartEditor
          data={data}
          view={view}
          selection={picked.columns}
          save={(v) => {
            if (version !== editing.version)
              throw Error(
                "The worksheet changed. Reopen the chart before applying.",
              );
            saveView(v);
            showTable(false);
          }}
          close={() => edit(undefined)}
        />
      )}
      {chart && view && !tableVisible && (
        <CsvChart
          key={JSON.stringify(view)}
          chart={chart}
          data={data}
          view={view}
          selectedRow={picked.rows[0]}
          reveal={(row) => {
            setStart(Math.floor(row / CSV_PAGE_ROWS) * CSV_PAGE_ROWS);
            showTable(true);
            choose([row], [], "record");
          }}
        />
      )}
      {!collapsed && (!view || tableVisible) && (
        <>
          <div className="er-data-scroll">
            <table>
              <thead>
                <tr>
                  <th>Row</th>
                  {table.headers.map((h, j) => (
                    <th key={h}>
                      <button
                        aria-label={`Select column ${h}`}
                        aria-pressed={
                          kind === "series" && picked.columns.includes(j)
                        }
                        data-source-column={j}
                        onClick={() =>
                          choose(
                            picked.rows,
                            picked.columns.includes(j)
                              ? picked.columns.filter((c) => c !== j)
                              : [...picked.columns, j],
                            "series",
                          )
                        }
                      >
                        {h}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows
                  .slice(start, start + CSV_PAGE_ROWS)
                  .map((row, offset) => {
                    const i = start + offset;
                    return (
                      <tr
                        key={i}
                        data-source-row={i}
                        data-study-row={
                          selectedRows?.includes(i + 1) || undefined
                        }
                        className={
                          picked.rows.includes(i) && kind !== "series"
                            ? kind === "record"
                              ? "is-record-selected"
                              : "has-selected-cell"
                            : ""
                        }
                      >
                        <td>
                          <button
                            autoFocus={
                              tableVisible &&
                              kind === "record" &&
                              picked.rows[0] === i
                            }
                            aria-label={`Select measurement row ${i + 1}`}
                            aria-pressed={
                              kind !== "series" && picked.rows.includes(i)
                            }
                            onClick={(e) =>
                              choose(
                                e.shiftKey
                                  ? [...new Set([...picked.rows, i])]
                                  : [i],
                                [],
                                "record",
                              )
                            }
                          >
                            {i + 1}
                          </button>
                        </td>
                        {row.map((value, j) => (
                          <td
                            key={j}
                            data-source-cell={`${i}-${j}`}
                            data-linked-quantity={
                              bound.find(
                                (b) =>
                                  b.row === i &&
                                  b.column === j &&
                                  b.id === selected,
                              )?.id
                            }
                            className={
                              kind === "series" && picked.columns.includes(j)
                                ? "is-column-selected"
                                : kind === "cell" &&
                                    picked.rows.includes(i) &&
                                    picked.columns.includes(j)
                                  ? "is-cell-selected"
                                  : ""
                            }
                          >
                            {numericCell(value) ? (
                              <button
                                aria-label={`Use row ${i + 1}, ${table.headers[j]}`}
                                data-link-source={
                                  bound.find(
                                    (b) => b.row === i && b.column === j,
                                  )?.id
                                }
                                title={
                                  bound.find(
                                    (b) => b.row === i && b.column === j,
                                  )?.name
                                }
                                aria-pressed={
                                  kind === "cell" &&
                                  picked.rows.includes(i) &&
                                  picked.columns.includes(j)
                                }
                                onClick={() => choose([i], [j], "cell")}
                              >
                                {value}
                                <Link2 size={11} />
                              </button>
                            ) : (
                              value
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          {table.rows.length > CSV_PAGE_ROWS && (
            <div className="er-data-paging">
              <button
                disabled={!start}
                onClick={() => setStart(Math.max(0, start - CSV_PAGE_ROWS))}
              >
                Previous
              </button>
              <span>
                {start + 1}–{Math.min(start + CSV_PAGE_ROWS, table.rows.length)}{" "}
                of {table.rows.length}
              </span>
              <button
                disabled={start + CSV_PAGE_ROWS >= table.rows.length}
                onClick={() => setStart(start + CSV_PAGE_ROWS)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
      {hasSelection && !(navigating && kind !== "cell") && (
        <div className="er-data-link-tools" aria-label="Dataset selection">
          <span className="er-data-selection-kind">
            {kind === "cell"
              ? `Cell · ${table.headers[picked.columns[0]]} · Row ${picked.rows[0] + 1}`
              : kind === "record"
                ? `${picked.rows.length === 1 ? "Record" : "Records"} · ${picked.rows.map((r) => r + 1).join(", ")}`
                : `Series · ${picked.columns.length} ${picked.columns.length === 1 ? "column" : "columns"}`}
          </span>
          {!!linkColumns.length && (
            <button
              data-dataset-link={dataset}
              data-columns={linkColumns.join(",")}
              data-selection-kind={kind}
              title="Drag to connect to an equation"
              aria-label={
                kind === "series"
                  ? "Drag selected columns to equation"
                  : kind === "cell"
                    ? "Drag selected value to equation"
                    : "Drag selected record to equation"
              }
            >
              <Link2 size={14} />
            </button>
          )}
          {input ? (
            <button onClick={() => select(input.id)}>Show {input.name}</button>
          ) : (
            <button onClick={() => connect(linkColumns, picked.rows)}>
              {kind === "cell"
                ? "Use as input…"
                : kind === "record" && trace
                  ? "Show calculation"
                  : "Calculate rows…"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
