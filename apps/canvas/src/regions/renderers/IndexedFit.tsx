import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, ChartSpline, X } from "lucide-react";
import type { Page } from "../document";
import type { IndexedAnalysis } from "../indexedAnalysis";
import type { IndexedCsv } from "../indexedCsv";
import type { IndexedFilter } from "../indexedSelection";
import {
  fitColumns,
  fitKey,
  fitParameters,
  previewIndexedFit,
  type IndexedFitPreview,
} from "../indexedFit";
import { measurementUnit } from "../dataSources";
import { splitHeaders } from "../queryColumns";
import { responseQuantity, sameResponseUnits } from "../responsePlot";
import { project } from "../worksheetProjection";
import { Column } from "./LiveQueryEditor";
import { autoScale } from "./linkedScale";
import "../styles/indexedFit.css";

type Props = {
  page: Page;
  dataset: string;
  source: IndexedCsv;
  analysis: IndexedAnalysis;
  linked?: IndexedFilter;
  apply: (preview: IndexedFitPreview) => void;
};
type Result = IndexedFitPreview["result"];
const fmt = (v: number, digits = 6) => String(+v.toPrecision(digits));
const unitText = (unit: string) => (unit && unit !== "1" ? " " + unit : "");
const deltaUnit = (unit: string) => (unit === "°C" ? "K" : unit);

function modelSetup({ page, dataset, analysis }: Props) {
  try {
    const key = fitKey(page, dataset);
    const model = analysis.model!;
    const columns = fitColumns(page, dataset);
    const { headers, units } = splitHeaders(columns);
    const parameters = fitParameters(page, analysis);
    if (!parameters.length)
      throw Error(
        "This equation needs another assigned input to fit. Add a parameter to the worksheet equation first.",
      );
    const p = project(page);
    const y = responseQuantity(p, model.output);
    const preferred = units.findIndex((unit, i) => {
      if (i === model.column) return false;
      try {
        return sameResponseUnits(y, measurementUnit(unit));
      } catch {
        return false;
      }
    });
    const observed =
      preferred >= 0
        ? preferred
        : Math.max(
            0,
            columns.findIndex((_, i) => i !== model.column),
          );
    return {
      key,
      columns,
      parameters,
      observed,
      headers,
      units,
      equation: p.texts[model.output],
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// Keep the two plots on one X scale. The same cursor identifies both
// the measured point and its deviation, including repeated X values.
function FitChart({
  result,
  xLabel,
  yLabel,
}: {
  result: Result;
  xLabel: string;
  yLabel: string;
}) {
  const { points, curve, xUnit, yUnit } = result;
  const [index, select] = useState(0);
  const reading = points[index];
  const g = useMemo(() => {
    const horizontal = autoScale(
      points.map((p) => p.x),
      false,
    )!;
    const grid = [...curve, ...points].sort((a, b) => a.x - b.x);
    const vertical = autoScale(
      [
        ...points.map((p) => p.observed),
        ...grid.flatMap((p) =>
          p.predicted === null
            ? []
            : [p.predicted, p.lower ?? p.predicted, p.upper ?? p.predicted],
        ),
      ],
      false,
    )!;
    const max = Math.max(...points.map((p) => Math.abs(p.residual))) || 1;
    const residual = autoScale([-max, max], false)!;
    const x = (v: number) => 72 + 404 * horizontal.fraction(v);
    const y = (v: number) => 175 - 160 * vertical.fraction(v);
    const r = (v: number) => 292 - 72 * residual.fraction(v);
    const fit: string[] = [];
    let line: string[] = [];
    function finishLine() {
      if (line.length) fit.push(line.join(" "));
      line = [];
    }
    const bands: string[] = [];
    let upper: string[] = [],
      lower: string[] = [];
    const flush = () => {
      if (upper.length) bands.push([...upper, ...lower.reverse()].join(" "));
      upper = [];
      lower = [];
    };
    for (const p of grid) {
      if (p.predicted === null) finishLine();
      else line.push(x(p.x) + "," + y(p.predicted));
      if (p.lower === null || p.upper === null) {
        flush();
        continue;
      }
      upper.push(x(p.x) + "," + y(p.upper));
      lower.push(x(p.x) + "," + y(p.lower));
    }
    flush();
    finishLine();
    return {
      x,
      y,
      r,
      fit,
      bands,
      xt: horizontal.ticks(5),
      yt: vertical.ticks(5),
      rt: residual.ticks(4),
    };
  }, [points, curve]);
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return;
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse(),
    );
    let best = Infinity,
      nearest = 0;
    points.forEach((p, i) => {
      const y = at.y < 205 ? g.y(p.observed) : g.r(p.residual);
      const distance = (g.x(p.x) - at.x) ** 2 + (y - at.y) ** 2;
      if (distance < best) {
        best = distance;
        nearest = i;
      }
    });
    select(nearest);
  };
  const axis = (ticks: number[], y: (v: number) => number) =>
    ticks.map((v) => (
      <g key={v} transform={"translate(0 " + y(v) + ")"}>
        <line x1="72" x2="476" className="if-grid" />
        <text x="64" y="4" textAnchor="end">
          {fmt(v, 4)}
        </text>
      </g>
    ));
  return (
    <div className="if-chart">
      <div className="if-legend">
        <span>
          {yLabel}
          {unitText(yUnit)}
        </span>
        <span className="if-measured">Observed</span>
        <span className="if-line">Fitted</span>
        {!!g.bands.length && <span className="if-band">95% mean interval</span>}
      </div>
      <svg
        viewBox="0 0 500 323"
        tabIndex={0}
        role="group"
        aria-label="Fitted curve and residuals. Use arrow keys to inspect observations."
        onPointerMove={move}
        onPointerDown={move}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") select(Math.max(0, index - 1));
          else if (e.key === "ArrowRight")
            select(Math.min(points.length - 1, index + 1));
          else if (e.key === "Home") select(0);
          else if (e.key === "End") select(points.length - 1);
          else return;
          e.preventDefault();
        }}
      >
        {g.xt.map((v) => (
          <g key={v} transform={"translate(" + g.x(v) + " 0)"}>
            <line className="if-grid" y1="15" y2="175" />
            <line className="if-grid" y1="220" y2="292" />
            <text y="313" textAnchor="middle">
              {fmt(v, 4)}
            </text>
          </g>
        ))}
        {axis(g.yt, g.y)}
        {axis(g.rt, g.r)}
        <text x="72" y="205">
          Residuals{unitText(deltaUnit(yUnit))} · observed − fitted
        </text>
        <line className="if-zero" x1="72" x2="476" y1={g.r(0)} y2={g.r(0)} />
        {g.bands.map((shape, i) => (
          <polygon key={i} points={shape} />
        ))}
        {g.fit.map((line, i) => (
          <polyline key={i} points={line} />
        ))}
        {points[0].x === points.at(-1)!.x && (
          <circle
            className="if-fitted-dot"
            cx={g.x(points[0].x)}
            cy={g.y(points[0].predicted)}
            r="4"
          />
        )}
        {points.map((p, i) => (
          <g key={i}>
            <circle
              cx={g.x(p.x)}
              cy={g.y(p.observed)}
              r={points.length > 100 ? 2.5 : 3.6}
            />
            <circle
              cx={g.x(p.x)}
              cy={g.r(p.residual)}
              r={points.length > 100 ? 2.5 : 3.6}
            />
          </g>
        ))}
        <g
          className="if-cursor"
          transform={"translate(" + g.x(reading.x) + " 0)"}
        >
          <line y1="15" y2="175" />
          <line y1="220" y2="292" />
          <circle cy={g.y(reading.observed)} r="5" />
          <circle cy={g.r(reading.residual)} r="5" />
        </g>
      </svg>
      <div className="if-x">
        {xLabel}
        {unitText(xUnit)}
      </div>
      <div className="if-readout" role="status">
        <strong>Row {reading.row.toLocaleString()}</strong>
        <span>
          {xLabel} {fmt(reading.x)}
          {unitText(xUnit)}
        </span>
        <span>
          Observed {fmt(reading.observed)}
          {unitText(yUnit)}
        </span>
        <span>
          Fitted {fmt(reading.predicted)}
          {unitText(yUnit)}
        </span>
        {reading.lower !== null && reading.upper !== null && (
          <span>
            95% mean interval {fmt(reading.lower)} to {fmt(reading.upper)}
            {unitText(yUnit)}
          </span>
        )}
        <span>
          Residual {fmt(reading.residual)}
          {unitText(deltaUnit(yUnit))}
        </span>
      </div>
      <small>
        {points.length < result.count &&
          "Showing " + points.length + " points from the full fit. "}
        {g.bands.length
          ? "Shading shows the approximate 95% confidence interval for the mean response."
          : "Confidence intervals are unavailable for this fit."}
      </small>
    </div>
  );
}

function Review({
  result,
  xLabel,
  yLabel,
}: {
  result: Result;
  xLabel: string;
  yLabel: string;
}) {
  const { count, skipped, parameters, r2, rmse, yUnit } = result;
  return (
    <>
      <div className="if-stats">
        <span>
          Observations <b>{count.toLocaleString()}</b>
        </span>
        <span>
          Skipped <b>{skipped.toLocaleString()}</b>
        </span>
        <span>
          RMSE{" "}
          <b>
            {fmt(rmse)}
            {unitText(deltaUnit(yUnit))}
          </b>
        </span>
        <span>
          R² <b>{r2 === null ? "—" : fmt(r2)}</b>
        </span>
      </div>
      <div className="if-results">
        <FitChart result={result} xLabel={xLabel} yLabel={yLabel} />
        <section aria-label="Parameter changes">
          <strong>Parameter changes</strong>
          {parameters.map((p) => (
            <div className="if-change" key={p.id}>
              <strong>{p.name}</strong>
              <div>
                <span title={String(p.initial)}>{fmt(p.initial)}</span>{" "}
                <ArrowRight size={14} aria-label="to" />{" "}
                <b title={String(p.value)}>
                  {fmt(p.value, 8)}
                  {unitText(p.unit)}
                </b>
              </div>
              {p.lower !== null && p.upper !== null && (
                <small>
                  ≈95% CI {fmt(p.lower)} to {fmt(p.upper)}
                  {unitText(p.unit)}
                </small>
              )}
              {p.standardError !== null && (
                <small>
                  Standard error {fmt(p.standardError)}
                  {unitText(deltaUnit(p.unit))}
                </small>
              )}
            </div>
          ))}
        </section>
      </div>
    </>
  );
}

function FitDialog({ close, ...props }: Props & { close: () => void }) {
  const { page, dataset, source, analysis, linked, apply } = props;
  const setup = useMemo(() => modelSetup(props), [page, dataset, analysis]);
  const dialog = useRef<HTMLDialogElement>(null);
  const task = useRef<AbortController | null>(null);
  const [initial] = useState(setup.key);
  const [observed, observe] = useState(setup.observed ?? 0);
  const [unit, setUnit] = useState("");
  const [parameters, choose] = useState(
    () => setup.parameters?.map((p) => p.id) ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, show] = useState<IndexedFitPreview>();
  const stale = initial !== setup.key;
  const context = page.contexts.find((c) => c.id === page.active)?.label;
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => {
      task.current?.abort();
      node.close();
    };
  }, []);
  useEffect(() => {
    if (stale) {
      task.current?.abort();
      setBusy(false);
      show(undefined);
    }
  }, [stale]);
  async function run() {
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    setError("");
    try {
      const fit = await previewIndexedFit(
        page,
        dataset,
        { observed, parameters, ...(unit.trim() && { unit: unit.trim() }) },
        controller.signal,
      );
      if (!controller.signal.aborted) show(fit);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function accept() {
    if (!preview || stale) return;
    try {
      apply(preview);
      close();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const issue =
    setup.error ||
    (stale
      ? "The data or worksheet changed. Reopen Fit model to use the latest values."
      : error);
  return createPortal(
    <dialog
      ref={dialog}
      className="csv-chart-editor if-dialog"
      data-review={!!preview}
      aria-label="Fit model"
      data-canvas-controls=""
      onFocus={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <ChartSpline size={18} />
        <strong>{preview ? "Review fit" : "Fit model"}</strong>
        <small>
          {source.name} · {linked ? "Current selection" : "All matching rows"}
        </small>
        <button aria-label="Close fit" onClick={close}>
          <X size={16} />
        </button>
      </header>
      <div
        className="csv-viz-body if-body"
        key={preview ? "review" : "setup"}
        inert={busy}
      >
        {setup.columns && !stale && (
          <>
            <div className="if-equation">{setup.equation}</div>
            {preview ? (
              <Review
                result={preview.result}
                xLabel={setup.headers[analysis.model!.column]}
                yLabel={setup.headers[observed]}
              />
            ) : (
              <>
                <div className="csv-viz-fields">
                  <Column
                    columns={setup.columns}
                    label="Observed column"
                    value={observed}
                    change={(i) => {
                      observe(i);
                      setUnit("");
                      setError("");
                    }}
                  />
                  <label>
                    Observed unit
                    <input
                      readOnly={!!setup.units[observed]}
                      value={setup.units[observed] || unit}
                      placeholder="Optional"
                      onChange={(e) => {
                        setUnit(e.currentTarget.value);
                        setError("");
                      }}
                    />
                  </label>
                </div>
                <small>
                  Fit by least squares using{" "}
                  {setup.columns[analysis.model!.column]} as the input for each
                  observation.
                </small>
                <fieldset>
                  <legend>Parameters to fit</legend>
                  {setup.parameters.map((p) => (
                    <label key={p.id}>
                      <input
                        type="checkbox"
                        aria-label={p.name}
                        checked={parameters.includes(p.id)}
                        onChange={(e) => {
                          choose(
                            e.target.checked
                              ? [...parameters, p.id]
                              : parameters.filter((id) => id !== p.id),
                          );
                          setError("");
                        }}
                      />
                      {p.name}
                      <span>
                        {fmt(p.value, 8)}
                        {unitText(p.unit)}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <small>
                  Unchecked parameters stay fixed. You can review the fit before
                  changing the worksheet.
                </small>
              </>
            )}
          </>
        )}
        {issue && <div role="alert">{issue}</div>}
      </div>
      <footer>
        {busy ? (
          <span role="status">Fitting observations…</span>
        ) : (
          preview && (
            <button
              onClick={() => {
                setError("");
                show(undefined);
              }}
            >
              <ArrowLeft size={14} /> Back
            </button>
          )
        )}
        {preview && <small>Update {context} · One undo step</small>}
        <button onClick={close}>{busy ? "Stop" : "Cancel"}</button>
        <button
          disabled={!!setup.error || stale || busy || !parameters.length}
          onClick={preview ? accept : run}
        >
          {preview ? "Apply to worksheet" : "Preview fit"}
        </button>
      </footer>
    </dialog>,
    document.querySelector(".er-app") ?? document.body,
  );
}

export function IndexedFit(props: Props) {
  const [open, setOpen] = useState(false);
  if (!props.analysis.model) return null;
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="Estimate worksheet parameters from measured data"
      >
        <ChartSpline size={15} />
        Fit model
      </button>
      {open && <FitDialog {...props} close={() => setOpen(false)} />}
    </>
  );
}
