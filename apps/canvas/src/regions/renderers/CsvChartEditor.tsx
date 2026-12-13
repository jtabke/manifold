import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChartNoAxesCombined, X } from "lucide-react";
import { readCsv, numericCell, type CsvData } from "../dataSources";
import { csvChart } from "../csvVisualization";
import { CSV_KINDS, type CsvVisualization } from "../visualization";
import { CsvChart } from "./CsvChart";
import { VisualizationPicker } from "./VisualizationPicker";

function suggested(data: CsvData, picked: number[]): CsvVisualization {
  const { rows, headers } = readCsv(data);
  const numeric = headers.flatMap((_, i) =>
    rows.some((r) => numericCell(r[i])) ? [i] : [],
  );
  if (picked.length === 1 && numeric.includes(picked[0]))
    return { kind: "histogram", xColumn: picked[0] };
  if (picked.length >= 2)
    return {
      kind: numeric.includes(picked[0]) ? "scatter" : "bar",
      xColumn: picked[0],
      yColumn: picked[1],
    };
  if (numeric.length > 1)
    return { kind: "scatter", xColumn: numeric[0], yColumn: numeric[1] };
  if (headers.length > 1) {
    const yColumn = numeric[0] ?? 1;
    return { kind: "bar", xColumn: yColumn === 0 ? 1 : 0, yColumn };
  }
  return { kind: "histogram", xColumn: 0 };
}

export function CsvChartEditor({
  data,
  view,
  selection,
  save,
  close,
}: {
  data: CsvData;
  view?: CsvVisualization;
  selection: number[];
  save: (view: CsvVisualization | null) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { headers, rows } = readCsv(data);
  const [draft, set] = useState<CsvVisualization>(
    () => view ?? suggested(data, selection),
  );
  const [pair, remember] = useState<CsvVisualization>();
  const [error, setError] = useState("");
  const histogram = draft.kind === "histogram";
  const patch = (v: CsvVisualization) => {
    setError("");
    set(v);
  };
  const changeType = (kind: CsvVisualization["kind"]) => {
    if (kind === draft.kind) return;
    if (kind === "histogram") {
      remember(draft);
      patch({ kind, xColumn: draft.yColumn ?? draft.xColumn });
    } else if (histogram) {
      const fallback = pair ?? suggested(data, []);
      patch({ kind, xColumn: fallback.xColumn, yColumn: draft.xColumn });
    } else patch({ ...draft, kind });
  };
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const dismiss = () => {
    dialog.current?.close();
    close();
  };
  const apply = (v: CsvVisualization | null) => {
    try {
      save(v);
      dismiss();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  let chart,
    warning = "";
  try {
    chart = csvChart(data, draft);
  } catch (e) {
    warning = (e as Error).message;
  }
  const options = headers.map((h, i) => (
    <option value={i} key={i}>
      {h}
    </option>
  ));
  return createPortal(
    <dialog
      ref={dialog}
      className="csv-chart-editor"
      aria-label="CSV chart"
      data-canvas-controls=""
      onFocus={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      <header>
        <ChartNoAxesCombined size={18} />
        <strong>{data.name}</strong>
        <small>{rows.length} rows</small>
        <button aria-label="Close chart editor" onClick={dismiss}>
          <X size={17} />
        </button>
      </header>
      <div className="csv-viz-body">
        <VisualizationPicker
          kinds={CSV_KINDS}
          selected={draft.kind}
          onSelect={changeType}
        />
        <div className="csv-viz-fields">
          <label>
            {histogram
              ? "Values"
              : draft.kind === "bar"
                ? "Labels"
                : "Horizontal axis"}
            <select
              value={draft.xColumn}
              onChange={(e) =>
                patch({ ...draft, xColumn: Number(e.target.value) })
              }
            >
              {options}
            </select>
          </label>
          {histogram ? (
            <label>
              Bins
              <input
                type="number"
                min="1"
                max="10000"
                step="1"
                value={draft.bins ?? ""}
                placeholder="Automatic"
                onChange={(e) =>
                  patch(
                    e.target.value === ""
                      ? { kind: "histogram", xColumn: draft.xColumn }
                      : { ...draft, bins: e.target.valueAsNumber },
                  )
                }
              />
            </label>
          ) : (
            <label>
              Vertical axis
              <select
                value={draft.yColumn}
                onChange={(e) =>
                  patch({ ...draft, yColumn: Number(e.target.value) })
                }
              >
                {options}
              </select>
            </label>
          )}
        </div>
        {chart ? (
          <CsvChart
            key={JSON.stringify(draft)}
            chart={chart}
            data={data}
            view={draft}
          />
        ) : (
          <p role="alert">{warning}</p>
        )}
        <small>
          {histogram
            ? "Bins include the lower edge. The last bin includes both edges."
            : draft.kind === "scatter"
              ? "Each point represents a source record."
              : draft.kind === "bar"
                ? "One bar per record in table order. Repeated labels stay separate."
                : draft.kind === "step"
                  ? "Hold each value until the next record. A missing pair breaks the step."
                  : "Joined in table order. A missing pair breaks the line."}
        </small>
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        {view && <button onClick={() => apply(null)}>Restore table</button>}
        <button onClick={dismiss}>Cancel</button>
        <button disabled={!chart} onClick={() => apply(draft)}>
          Apply chart
        </button>
      </footer>
    </dialog>,
    document.querySelector(".er-app") ?? document.body,
  );
}
