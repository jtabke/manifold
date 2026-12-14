import type { ReactNode } from "react";
import type { Page } from "../document";
import { indexedColumnLabels } from "../indexedInputs";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Variable, X } from "lucide-react";
import type { IndexedBindingView } from "../indexedBindings";
import type { IndexedAnalysis } from "../indexedAnalysis";
import type { IndexedCsv } from "../indexedCsv";
import { detailAnalysis } from "../indexedLinks";
import {
  indexedMetricOps,
  type IndexedMetric,
  type IndexedMetricResult,
} from "../indexedMetricSchema";
import type { IndexedFilter } from "../indexedSelection";
import { sameJson } from "../immutableJson";
import { AnalysisStatus, useAnalysisResult } from "./IndexedAnalysisResult";

export type BindingActions = {
  bindings?: IndexedBindingView[];
  bind?: (name: string, metric: IndexedMetric, id?: string) => void;
  removeBinding?: (id: string) => void;
  revealBinding?: (id: string) => void;
};
type Props = BindingActions & {
  children?: ReactNode;
  page: Page;
  bind: NonNullable<BindingActions["bind"]>;
  analysis: IndexedAnalysis;
  source: IndexedCsv;
  linked?: IndexedFilter;
};
type Operation = IndexedMetric["op"];
const names: Record<Operation, string> = {
  mean: "Mean",
  sum: "Sum",
  min: "Minimum",
  max: "Maximum",
  count: "Count",
  stdev: "Sample standard deviation",
  rms: "Root mean square",
  slope: "Linear fit · slope",
  intercept: "Linear fit · intercept",
  r2: "Linear fit · R²",
  integral: "Trapezoidal integral",
  interpolate: "Linear interpolation",
};

function makeMetric(
  op: Operation,
  column: number,
  x: number,
  at: number,
): IndexedMetric {
  switch (op) {
    case "interpolate":
      return { op, column, x, at };
    case "slope":
    case "intercept":
    case "r2":
    case "integral":
      return { op, column, x };
    default:
      return { op, column };
  }
}

function valueLabel({ value, unit }: IndexedMetricResult) {
  return value === null
    ? "Unavailable"
    : String(+value.toPrecision(8)) + (unit && unit !== "1" ? " " + unit : "");
}

function BindingEditor({
  page,
  source,
  analysis,
  linked,
  bind,
  bindings,
  removeBinding,
  original,
  close,
}: Props & {
  original?: IndexedBindingView;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const base = original?.metric;
  const layer = !analysis.group ? analysis.visual?.layers[0] : undefined;
  const details = useMemo(() => detailAnalysis(analysis), [analysis]);
  const columns = indexedColumnLabels(page, source, analysis);
  const [name, setName] = useState(original?.name ?? "");
  const [op, setOp] = useState<Operation>(
    base?.op ?? analysis.group?.op ?? "mean",
  );
  const [column, setColumn] = useState(
    base?.column ??
      analysis.group?.column ??
      layer?.y ??
      Math.min(1, columns.length - 1),
  );
  const [x, setX] = useState(base && "x" in base ? base.x : (layer?.x ?? 0));
  const [at, setAt] = useState(
    base?.op === "interpolate" ? String(base.at) : "",
  );
  const [failure, setFailure] = useState("");
  const metric = useMemo(
    () => makeMetric(op, column, x, Number(at)),
    [op, column, x, at],
  );
  const incomplete =
    op === "interpolate" && (!at || !Number.isFinite(Number(at)));
  const reading = useAnalysisResult(
    { page, source, analysis: details, linked, metric },
    0,
    undefined,
    true,
    incomplete,
  );
  const result = reading.result?.metrics?.[0];
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const apply = (action: () => void) => {
    try {
      if (original) {
        const current = bindings?.find((b) => b.id === original.id);
        if (
          current?.name !== original.name ||
          !sameJson(current.metric, original.metric)
        )
          throw Error(
            "This binding changed. Reopen it to see the latest definition.",
          );
      }
      action();
      close();
    } catch (e) {
      setFailure((e as Error).message);
    }
  };
  const options = columns.map((c, i) => (
    <option key={i} value={i}>
      c{i} · {c}
    </option>
  ));
  return createPortal(
    <dialog
      ref={dialog}
      className="csv-chart-editor ia-binding-dialog"
      aria-label="Worksheet quantity"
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
        <Variable size={18} />
        <strong>Worksheet quantity</strong>
        <button aria-label="Close quantity editor" onClick={close}>
          <X size={16} />
        </button>
      </header>
      <form
        onChange={() => setFailure("")}
        onSubmit={(e) => {
          e.preventDefault();
          if (result && !incomplete && name.trim())
            apply(() => bind(name.trim(), metric, original?.id));
        }}
      >
        <div className="csv-viz-body">
          <div className="csv-viz-fields">
            <label>
              Quantity name
              <input
                readOnly={!!original}
                autoFocus={!original}
                required
                value={name}
                placeholder="e.g. mean_load"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              Operation
              <select
                aria-label="Operation"
                value={op}
                onChange={(e) => setOp(e.target.value as Operation)}
              >
                {indexedMetricOps.map((v) => (
                  <option key={v} value={v}>
                    {names[v]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="csv-viz-fields">
            <label>
              Value column
              <select
                aria-label="Value column"
                value={column}
                onChange={(e) => setColumn(Number(e.target.value))}
              >
                {options}
              </select>
            </label>
            {"x" in metric && (
              <label>
                X column
                <select
                  aria-label="X column"
                  value={x}
                  onChange={(e) => setX(Number(e.target.value))}
                >
                  {options}
                </select>
              </label>
            )}
          </div>
          {op === "interpolate" && (
            <div className="csv-viz-fields">
              <label>
                Interpolate at
                <input
                  type="number"
                  aria-label="Interpolate at"
                  required
                  step="any"
                  value={at}
                  placeholder="Value in X units"
                  onChange={(e) => setAt(e.target.value)}
                />
              </label>
            </div>
          )}
          <div className="ia-metric-preview" role="status">
            {incomplete ? (
              "Enter an X value to preview the interpolation."
            ) : !result ? (
              <AnalysisStatus reading={reading} />
            ) : (
              <>
                <strong
                  title={
                    result.value === null ? undefined : String(result.value)
                  }
                >
                  {name.trim() && name.trim() + " = "}
                  {valueLabel(result)}
                </strong>
                <small>
                  {result.count.toLocaleString()}{" "}
                  {result.count === 1 ? "observation" : "observations"} ·{" "}
                  {linked ? "Current selection" : "All matching rows"}
                </small>
                {op === "integral" && (
                  <small>
                    Integrates in source order. Missing values break the curve.
                  </small>
                )}
                {op === "interpolate" && reading.result?.units[x] && (
                  <small>
                    Interpolating at {at} {reading.result.units[x]}
                  </small>
                )}
                {op === "intercept" && (
                  <small>
                    Predicted value at X = 0 in the displayed units.
                  </small>
                )}
                {result.value === null && (
                  <span role="alert">
                    {result.error ?? "No usable values."} This quantity will
                    stay unavailable until the data or selection supports it.
                  </span>
                )}
              </>
            )}
          </div>
          <small>
            Use this name in worksheet equations. The quantity updates with the
            selection and filters, before grouping.
          </small>
          {failure && <span role="alert">{failure}</span>}
        </div>
        <footer>
          {original && removeBinding && (
            <button
              type="button"
              onClick={() => apply(() => removeBinding(original.id))}
            >
              Remove binding
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={incomplete || !result || !name.trim()}
          >
            Save quantity
          </button>
        </footer>
      </form>
    </dialog>,
    document.querySelector(".er-app") ?? document.body,
  );
}

export function IndexedBindings(props: Props) {
  const [editing, edit] = useState<{ original?: IndexedBindingView }>();
  return (
    <section className="ia-bindings" aria-label="Worksheet quantities">
      {props.children}
      <button
        onClick={() => edit({})}
        title="Calculate a worksheet quantity from matching records"
      >
        <Variable size={16} />
        Bind quantity
      </button>
      {!!props.bindings?.length && (
        <div className="ia-binding-values">
          {props.bindings.map((b) => {
            const error = b.error ?? b.result?.error;
            return (
              <div key={b.id}>
                <button
                  aria-label={"Edit " + b.name}
                  title={error ?? names[b.metric.op] + " · Edit binding"}
                  onClick={() => edit({ original: b })}
                >
                  <span>{b.name}</span> ={" "}
                  {error
                    ? "Unavailable"
                    : b.result
                      ? valueLabel(b.result)
                      : "…"}
                </button>
                {props.revealBinding && (
                  <button
                    aria-label={"Show " + b.name + " on worksheet"}
                    title="Show on worksheet"
                    onClick={() => props.revealBinding!(b.id)}
                  >
                    <ArrowUpRight size={14} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {editing && (
        <BindingEditor
          {...props}
          original={editing.original}
          close={() => edit(undefined)}
        />
      )}
    </section>
  );
}
