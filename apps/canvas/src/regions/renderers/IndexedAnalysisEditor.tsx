import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChartNoAxesCombined, Plus, SlidersHorizontal, X } from "lucide-react";
import { defaultCustomVisual } from "../customVisual";
import {
  describeIndexedAnalysis,
  type IndexedAnalysis,
} from "../indexedAnalysis";
import type { Page } from "../document";
import { resolveIndexedInputs } from "../indexedInputs";
import { IndexedRowSteps, Projection } from "./IndexedRowSteps";
import { comparisons, summaries } from "../querySchema";
import type { IndexedFilter } from "../indexedSelection";
import type { IndexedCsv } from "../indexedCsv";
import { columnLabels, Column } from "./LiveQueryEditor";
import { CustomVisualEditor } from "./CustomVisual";
import {
  AnalysisStatus,
  AnalysisTable,
  AnalysisVisual,
  useAnalysisResult,
} from "./IndexedAnalysisResult";
import "../styles/indexedAnalysis.css";

type Props = {
  page: Page;
  dataset: string;
  source: IndexedCsv;
  analysis?: IndexedAnalysis;
  linked?: IndexedFilter;
  save: (analysis: IndexedAnalysis | null) => void;
  close: () => void;
};

const sequenceExamples = [
  ["rollingMean", "Rolling mean"],
  ["rollingStdev", "Rolling deviation"],
  ["derivative", "Derivative"],
  ["cumulativeIntegral", "Cumulative integral"],
] as const;

function Filters({
  columns,
  filters,
  change,
}: {
  columns: string[];
  filters: NonNullable<IndexedAnalysis["filters"]>;
  change: (f: NonNullable<IndexedAnalysis["filters"]>) => void;
}) {
  return (
    <>
      <div className="ia-bar">
        <strong>Filters</strong>
        <button
          disabled={!columns.length}
          onClick={() =>
            change([
              ...filters,
              { column: columns.length - 1, op: ">", value: 0 },
            ])
          }
        >
          <Plus size={14} />
          Add filter
        </button>
      </div>
      {filters.length > 1 && <small>Rows must match every filter.</small>}
      {filters.map((f, i) => {
        const name = "Filter " + (i + 1);
        const patch = (partial: Partial<typeof f>) =>
          change(
            filters.map((prev, j) => (j === i ? { ...f, ...partial } : prev)),
          );
        const numeric = typeof f.value === "number";
        return (
          <div className="ia-filter" key={i}>
            <Column
              label={name + " column"}
              columns={columns}
              value={f.column}
              change={(column) => patch({ column })}
            />
            <label>
              Test
              <select
                aria-label={name + " comparison"}
                value={f.op}
                onChange={(e) => patch({ op: e.target.value as typeof f.op })}
              >
                {comparisons.map((op) => (
                  <option key={op}>{op}</option>
                ))}
              </select>
            </label>
            <button
              aria-label={"Remove " + name}
              onClick={() => change(filters.filter((_, j) => i !== j))}
            >
              <X size={14} />
            </button>
            <label>
              Value
              <input
                aria-label={name + " value"}
                type={numeric ? "number" : "text"}
                step="any"
                value={Number.isNaN(f.value) ? "" : f.value}
                onChange={(e) =>
                  patch({
                    value: numeric ? e.target.valueAsNumber : e.target.value,
                  })
                }
              />
            </label>
            <label>
              Type
              <select
                aria-label={name + " type"}
                value={numeric ? "number" : "text"}
                onChange={() =>
                  patch({
                    value: numeric
                      ? Number.isNaN(f.value)
                        ? ""
                        : String(f.value)
                      : Number(f.value),
                  })
                }
              >
                <option value="number">Number</option>
                <option value="text">Text</option>
              </select>
            </label>
          </div>
        );
      })}
    </>
  );
}

function Summary({
  columns,
  group,
  change,
}: {
  columns: string[];
  group: IndexedAnalysis["group"];
  change: (v: IndexedAnalysis["group"]) => void;
}) {
  return (
    <>
      <div className="lv-fields">
        <label>
          Summary
          <select
            disabled={!columns.length}
            value={group?.op ?? ""}
            onChange={(e) =>
              change(
                e.target.value
                  ? {
                      by: group?.by ?? [],
                      column: group?.column ?? columns.length - 1,
                      op: e.target.value as NonNullable<typeof group>["op"],
                    }
                  : undefined,
              )
            }
          >
            <option value="">Individual rows</option>
            {summaries.map((op) => (
              <option key={op} value={op}>
                {op[0].toUpperCase() + op.slice(1)}
              </option>
            ))}
          </select>
        </label>
        {group && (
          <Column
            label="Summarize column"
            columns={columns}
            value={group.column}
            change={(column) => change({ ...group, column })}
          />
        )}
      </div>
      {group && (
        <div className="ia-groups">
          <label>
            Group by
            <select
              value=""
              onChange={(e) =>
                change({ ...group, by: [...group.by, Number(e.target.value)] })
              }
            >
              <option disabled value="">
                {group.by.length ? "Add another key" : "All matching rows"}
              </option>
              {columns.map((c, i) => (
                <option key={i} value={i} disabled={group.by.includes(i)}>
                  c{i} · {c}
                </option>
              ))}
            </select>
          </label>
          <div className="ia-bar">
            {group.by.map((c) => (
              <button
                key={c}
                aria-label={"Remove grouping c" + c}
                onClick={() =>
                  change({ ...group, by: group.by.filter((v) => v !== c) })
                }
              >
                {columns[c] ?? "Missing c" + c}
                <X size={12} />
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export function IndexedAnalysisEditor({
  page,
  dataset,
  source,
  analysis,
  linked,
  save,
  close,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<IndexedAnalysis>(
    () => analysis ?? { columns: source.headers.slice(0, 8).map((_, i) => i) },
  );
  const [error, setError] = useState("");
  const [shifted, review] = useState(false);
  const [design, showDesign] = useState(false);
  const {
    columns,
    join,
    model,
    derive = [],
    filters = [],
    group,
    visual,
  } = draft;
  const lookup =
    join && page.regions.find((r) => r.id === join.source)?.indexedCsv;
  const raw = [
    ...columns.map((c) => source.headers[c]),
    ...(join?.columns.map(
      (c) => lookup?.headers[c] ?? "Missing lookup column",
    ) ?? []),
  ];
  const formulaStart = raw.length + Number(!!model);
  let names = [
    ...raw,
    ...(model ? ["Prediction"] : []),
    ...derive.map((d) => d.name),
  ];
  const patch = <K extends keyof IndexedAnalysis>(
    key: K,
    value: IndexedAnalysis[K],
  ) => {
    const next = { ...draft };
    if (value === undefined) delete next[key];
    else next[key] = value;
    setDraft(next);
    setError("");
  };
  const changeColumns = (next: number[]) => {
    if (join || model || derive.length || filters.length || group || visual)
      review(true);
    patch("columns", next);
  };
  const changeFormula = (i: number, data: Partial<(typeof derive)[number]>) =>
    patch(
      "derive",
      derive.map((d, j) => (i === j ? { ...d, ...data } : d)),
    );
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const apply = (next: IndexedAnalysis | null) => {
    try {
      save(next);
      close();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  let warning = "";
  let output = group
    ? [
        ...group.by.map((c) => names[c]),
        group.op + "(" + names[group.column] + ")",
      ]
    : names;
  try {
    const inputs = resolveIndexedInputs(page, draft);
    output = columnLabels(describeIndexedAnalysis(source, draft, inputs));
    if (!group) names = output;
  } catch (e) {
    warning = (e as Error).message;
  }
  const reading = useAnalysisResult(
    { page, source, analysis: draft, linked },
    0,
    undefined,
    true,
    !!warning,
  );
  const result = reading.result;
  function editChart() {
    if (!visual) {
      const spec = defaultCustomVisual(output.length);
      if (group && group.by.length)
        spec.layers = [{ mark: "bar", x: 0, y: group.by.length }];
      patch("visual", spec);
    }
    showDesign(true);
  }
  return createPortal(
    <dialog
      className="csv-chart-editor ia-dialog"
      ref={dialog}
      aria-label="Analyze CSV"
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
        <SlidersHorizontal size={17} />
        <strong>{source.name}</strong>
        <small>{source.rows.toLocaleString()} source rows</small>
        <button aria-label="Close analysis editor" onClick={close}>
          <X size={16} />
        </button>
      </header>
      <div className="ia-workbench">
        <div className="ia-controls lv-form">
          <div className="ia-switch">
            <button aria-pressed={!design} onClick={() => showDesign(false)}>
              Data
            </button>
            <button
              aria-pressed={design}
              disabled={!output.length && !visual}
              onClick={editChart}
            >
              <ChartNoAxesCombined size={14} />
              Chart
            </button>
          </div>
          {!design ? (
            <div>
              <Projection
                headers={source.headers}
                columns={columns}
                update={changeColumns}
              />
              <IndexedRowSteps
                page={page}
                dataset={dataset}
                draft={draft}
                raw={raw}
                changeJoin={(next) => {
                  if (
                    (model ||
                      derive.length ||
                      filters.length ||
                      group ||
                      visual) &&
                    (join?.source !== next?.source ||
                      join?.columns !== next?.columns)
                  )
                    review(true);
                  patch("join", next);
                }}
                changeModel={(next) => {
                  if (
                    (derive.length || filters.length || group || visual) &&
                    !!model !== !!next
                  )
                    review(true);
                  patch("model", next);
                }}
              />
              {shifted && (
                <small>
                  Column positions changed. Check keys, model inputs, formula
                  references, filters and chart axes before saving.
                </small>
              )}
              <section className="ia-step">
                <div className="ia-bar">
                  <strong>Calculations</strong>
                  <button
                    disabled={!columns.length}
                    onClick={() =>
                      patch("derive", [...derive, { name: "", formula: "" }])
                    }
                  >
                    <Plus size={14} />
                    Add formula
                  </button>
                  <select
                    className="ia-transform"
                    aria-label="Add transform"
                    disabled={!columns.length}
                    value=""
                    onChange={(e) => {
                      const op = e.target.value;
                      const title = sequenceExamples.find(
                        ([key]) => key === op,
                      )?.[1];
                      if (!title) return;
                      const y =
                        derive.length || join || model
                          ? names.length - 1
                          : Math.min(1, columns.length - 1);
                      const second = op.startsWith("rolling") ? "5" : "c0";
                      let name: string = title;
                      for (let n = 2; names.includes(name); n++)
                        name = title + " " + n;
                      patch("derive", [
                        ...derive,
                        { name, formula: op + "(c" + y + ", " + second + ")" },
                      ]);
                    }}
                  >
                    <option value="" disabled>
                      Transform…
                    </option>
                    {sequenceExamples.map(([op, title]) => (
                      <option key={op} value={op}>
                        {title}
                      </option>
                    ))}
                  </select>
                </div>
                {!!derive.length && (
                  <small>
                    Use c0, c1 and earlier results. Header units apply.
                    {derive.some((d) =>
                      sequenceExamples.some(([op]) => d.formula.startsWith(op)),
                    ) &&
                      " Windows use (column, rows). Derivatives and integrals use (Y, X). Each runs in source order before filtering."}
                  </small>
                )}
                {derive.map((d, i) => (
                  <div key={i} className="ia-formula">
                    <code>c{formulaStart + i}</code>
                    <input
                      aria-label={"Formula " + (i + 1) + " name"}
                      value={d.name}
                      placeholder="Column name"
                      onChange={(e) =>
                        changeFormula(i, { name: e.target.value })
                      }
                    />
                    <button
                      aria-label={"Remove formula " + (i + 1)}
                      onClick={() => {
                        if (
                          i < derive.length - 1 ||
                          filters.length ||
                          group ||
                          visual
                        )
                          review(true);
                        patch(
                          "derive",
                          derive.filter((_, j) => i !== j),
                        );
                      }}
                    >
                      <X size={14} />
                    </button>
                    <input
                      aria-label={"Formula " + (i + 1) + " expression"}
                      placeholder="e.g. c0 * c1"
                      value={d.formula}
                      onChange={(e) =>
                        changeFormula(i, { formula: e.target.value })
                      }
                    />
                  </div>
                ))}
              </section>
              <section className="ia-step">
                <Filters
                  columns={names}
                  filters={filters}
                  change={(v) => patch("filters", v)}
                />
              </section>
              <section className="ia-step">
                <Summary
                  columns={names}
                  group={group}
                  change={(v) => patch("group", v)}
                />
              </section>
            </div>
          ) : visual ? (
            <>
              <CustomVisualEditor
                spec={visual}
                columns={output}
                change={(v) => patch("visual", v)}
              />
              <button
                onClick={() => {
                  patch("visual", undefined);
                  showDesign(false);
                }}
              >
                Remove chart
              </button>
            </>
          ) : (
            <small>Choose Add chart to build layers from your results.</small>
          )}
        </div>
        <section className="ia-preview">
          <div className="ia-bar">
            <strong>Preview{linked && " · linked selection"}</strong>
            {!visual ? (
              <button disabled={!output.length} onClick={editChart}>
                <Plus size={14} />
                Add chart
              </button>
            ) : (
              !design && (
                <button onClick={() => showDesign(true)}>Edit chart</button>
              )
            )}
          </div>
          {warning ? (
            <p role="alert">{warning}</p>
          ) : !result ? (
            <AnalysisStatus reading={reading} />
          ) : (
            <>
              <small role="status">
                {result.matched.toLocaleString()} matching rows
                {group ? " · " + result.total.toLocaleString() + " groups" : ""}
              </small>
              {visual && <AnalysisVisual analysis={draft} result={result} />}
              {result.total > result.items.length && (
                <small>First {result.items.length} results</small>
              )}
              <AnalysisTable result={result} />
            </>
          )}
        </section>
      </div>
      <footer>
        {analysis && (
          <button onClick={() => apply(null)}>Remove analysis</button>
        )}
        {error && <small role="alert">{error}</small>}
        <button onClick={close}>Cancel</button>
        <button disabled={!!warning || !result} onClick={() => apply(draft)}>
          Save analysis
        </button>
      </footer>
    </dialog>,
    document.querySelector(".er-app") ?? document.body,
  );
}
