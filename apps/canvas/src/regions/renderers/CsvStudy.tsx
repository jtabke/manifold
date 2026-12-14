import { useMemo, useState, type DragEvent } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import {
  csvStudyTitle,
  defaultCsvStudy,
  numericColumns,
  validateCsvStudy,
  type CsvStudy,
  type CsvStudyView,
} from "../csvStudy";
import { readCsv, type CsvData } from "../dataSources";
import { CSV_KINDS, VISUALIZATIONS, isResponseMark } from "../visualization";
import { VisualizationPicker } from "./VisualizationPicker";
import { CsvStudyChart } from "./CsvStudyChart";
import "../styles/csvStudy.css";

type Props = {
  data: CsvData;
  study: CsvStudy;
  change: (study: CsvStudy) => void;
  readOnly?: boolean;
};

function ViewEditor({
  data,
  view,
  save,
  numeric,
}: {
  data: CsvData;
  view: CsvStudyView;
  save: (v: CsvStudyView) => void;
  numeric: number[];
}) {
  const { headers } = readCsv(data);
  const [error, message] = useState("");
  function set(v: CsvStudyView) {
    try {
      validateCsvStudy(data, { views: [v] });
      save(v);
      message("");
    } catch (e) {
      message((e as Error).message);
    }
  }
  function changeKind(kind: CsvStudyView["kind"]) {
    if (kind === view.kind) return;
    const { id, title } = view;
    const common = { id, ...(title ? { title } : {}) };
    if (kind === "histogram")
      return set({ ...common, kind, xColumn: view.yColumn! });
    const yColumn = view.yColumn ?? view.xColumn;
    const xColumn =
      kind === "bar"
        ? view.xColumn
        : numeric.includes(view.xColumn) && view.kind !== "histogram"
          ? view.xColumn
          : (numeric.find((i) => i !== yColumn) ?? yColumn);
    const next = {
      ...common,
      kind,
      xColumn,
      yColumn,
      ...(isResponseMark(kind) && view.layers ? { layers: view.layers } : {}),
    };
    try {
      validateCsvStudy(data, { views: [next] });
    } catch {
      next.xColumn = yColumn;
    }
    set(next);
  }
  const columns = (list: number[]) =>
    list.map((i) => (
      <option value={i} key={i}>
        {headers[i]}
      </option>
    ));
  const [dragging, drag] = useState<number>();
  const channel = (
    key: "xColumn" | "yColumn" | "colorColumn" | "sizeColumn",
    label: string,
  ) => {
    const optional = key === "colorColumn" || key === "sizeColumn";
    const options =
      key === "xColumn" && view.kind === "bar"
        ? headers.map((_, i) => i)
        : numeric;
    const accepts = dragging !== undefined && options.includes(dragging);
    function assign(value: number | undefined) {
      const v = { ...view };
      if (value === undefined && optional) delete v[key];
      else if (value !== undefined) v[key] = value;
      if (key === "yColumn" && v.layers)
        v.layers = v.layers.filter((i) => i !== value);
      set(v);
    }
    const allow = (e: DragEvent) => {
      if (accepts) e.preventDefault();
    };
    return (
      <label
        data-drop={accepts || undefined}
        onDragOver={allow}
        onDrop={(e) => {
          if (!accepts) return;
          e.preventDefault();
          assign(dragging);
          drag(undefined);
        }}
      >
        {label}
        <select
          value={view[key] ?? ""}
          onChange={(e) =>
            assign(e.target.value === "" ? undefined : Number(e.target.value))
          }
        >
          {optional && <option value="">Uniform</option>}
          {columns(options)}
        </select>
      </label>
    );
  };
  return (
    <div className="cs-edit">
      <label>
        Chart title
        <input
          placeholder={csvStudyTitle(data, { ...view, title: "" })}
          value={view.title ?? ""}
          maxLength={160}
          onChange={(e) => set({ ...view, title: e.target.value })}
        />
      </label>
      <VisualizationPicker
        kinds={CSV_KINDS}
        selected={view.kind}
        onSelect={changeKind}
      />
      <div className="cs-columns" aria-label="Drag columns onto fields">
        {headers.map((h, i) => (
          <span
            key={i}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(
                "application/x-manifold-column",
                String(i),
              );
              e.dataTransfer.effectAllowed = "copy";
              drag(i);
            }}
            onDragEnd={() => drag(undefined)}
            title={"Drag " + h + " onto a field"}
          >
            {h}
          </span>
        ))}
      </div>
      <div className="cs-fields">
        {channel(
          "xColumn",
          view.kind === "histogram"
            ? "Values"
            : view.kind === "bar"
              ? "Labels"
              : "X axis",
        )}
        {view.kind === "histogram" ? (
          <label>
            Bins
            <input
              type="number"
              min={1}
              max={10000}
              placeholder="Automatic"
              value={view.bins ?? ""}
              onChange={(e) => {
                const v = { ...view };
                if (!e.target.value) delete v.bins;
                else v.bins = Number(e.target.value);
                set(v);
              }}
            />
          </label>
        ) : (
          channel("yColumn", "Y axis")
        )}
        {view.kind === "scatter" && (
          <>
            {channel("colorColumn", "Color by")}
            {channel("sizeColumn", "Size by")}
          </>
        )}
      </div>
      {isResponseMark(view.kind) && numeric.length > 1 && (
        <details className="cs-layers">
          <summary>
            More layers{" "}
            {view.layers?.length ? "(" + view.layers.length + ")" : ""}
          </summary>
          <small>
            Additional values share the Y scale in original column units.
          </small>
          {numeric
            .filter((i) => i !== view.yColumn)
            .map((i) => (
              <label key={i}>
                <input
                  type="checkbox"
                  checked={!!view.layers?.includes(i)}
                  onChange={(e) => {
                    const v = { ...view };
                    const layers = view.layers ?? [];
                    v.layers = e.target.checked
                      ? [...layers, i]
                      : layers.filter((n) => n !== i);
                    if (!v.layers.length) delete v.layers;
                    set(v);
                  }}
                />
                {headers[i]}
              </label>
            ))}
        </details>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

const perPage = 25;
function Records({
  data,
  selected,
  select,
}: {
  data: CsvData;
  selected: Set<number>;
  select: (rows: number[], append: boolean) => void;
}) {
  const { headers, rows } = readCsv(data);
  const [page, setPage] = useState(0);
  const [only, setOnly] = useState(true);
  const filtered = only && selected.size > 0;
  const records = useMemo(
    () =>
      filtered
        ? [...selected].sort((a, b) => a - b)
        : rows.map((_, i) => i + 1),
    [rows, filtered, selected],
  );
  const last = Math.floor((records.length - 1) / perPage);
  const current = Math.min(last, page);
  const start = current * perPage;
  return (
    <div className="cs-records">
      <div className="cs-actions">
        <strong>Source rows</strong>
        <label>
          <input
            type="checkbox"
            checked={filtered}
            disabled={!selected.size}
            onChange={(e) => {
              setOnly(e.target.checked);
              setPage(0);
            }}
          />
          Selected only
        </label>
        <span>
          {start + 1}–{Math.min(start + perPage, records.length)} of{" "}
          {records.length}
        </span>
        <button
          aria-label="Previous source rows"
          disabled={!current}
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          aria-label="Next source rows"
          disabled={current === last}
          onClick={() => setPage(current + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="cs-table">
        <table aria-label="Linked source rows">
          <thead>
            <tr>
              <th>Row</th>
              {headers.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {records.slice(start, start + perPage).map((r) => (
              <tr key={r} data-selected={selected.has(r) || undefined}>
                <th scope="row">
                  <button
                    aria-pressed={selected.has(r)}
                    aria-label={"Toggle row " + r}
                    onClick={() => select([r], true)}
                  >
                    {r}
                  </button>
                </th>
                {rows[r - 1].map((cell, j) => (
                  <td key={j} title={cell}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function CsvStudyEditor({ data, study, change, readOnly }: Props) {
  const [editing, edit] = useState<string>();
  const { rows } = readCsv(data);
  const { views, selectedRows } = study;
  const numeric = useMemo(() => numericColumns(data), [data]);
  const notes = useMemo(
    () => new Map(study.annotations?.map((n) => [n.row, n.text])),
    [study.annotations],
  );
  const activeRow = selectedRows?.length === 1 ? selectedRows[0] : undefined;
  function note(row: number, text: string) {
    const annotations = (study.annotations ?? []).filter((n) => n.row !== row);
    if (text.trim()) annotations.push({ row, text });
    const next = { ...study, annotations } as CsvStudy;
    if (!annotations.length) delete next.annotations;
    change(next);
  }
  const selected = useMemo(() => new Set(selectedRows), [selectedRows]);
  function select(records: number[], append: boolean) {
    const next = new Set(append ? selected : []);
    for (const row of new Set(records)) {
      if (append && next.has(row)) next.delete(row);
      else next.add(row);
    }
    change({ ...study, selectedRows: [...next].sort((a, b) => a - b) });
  }
  function add(source?: CsvStudyView) {
    const view = {
      ...(source ?? defaultCsvStudy(data).views[0]),
      id: crypto.randomUUID(),
    };
    edit(view.id);
    change({ ...study, views: [...views, view] });
    requestAnimationFrame(() =>
      document
        .getElementById("study-" + view.id)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  return (
    <div className="csv-study">
      <div className="cs-actions">
        <strong aria-live="polite">
          {selected.size
            ? selected.size + " of " + rows.length + " selected"
            : rows.length + " rows"}
        </strong>
        {selected.size > 0 && (
          <button onClick={() => select([], false)}>Clear selection</button>
        )}
        <small>Shift-click to toggle more rows</small>
        {!readOnly && numeric.length > 0 && (
          <button className="cs-add" onClick={() => add()}>
            <Plus size={14} />
            Add view
          </button>
        )}
      </div>
      {activeRow && !readOnly && (
        <label className="cs-annotate">
          Row {activeRow} note
          <input
            type="text"
            maxLength={160}
            placeholder="Add a note to this observation"
            value={notes.get(activeRow) ?? ""}
            onChange={(e) => note(activeRow, e.target.value)}
          />
        </label>
      )}
      {!!notes.size && (
        <div className="cs-annotations">
          {study.annotations!.map(({ row, text }) => (
            <button
              key={row}
              onClick={() => select([row], false)}
              aria-pressed={selected.has(row)}
              title={text}
            >
              Row {row} · {text}
            </button>
          ))}
        </div>
      )}
      {!numeric.length && (
        <p>
          Charts need numeric values. Select rows in the table to compare
          records.
        </p>
      )}
      <div className="cs-views">
        {views.map((view, i) => {
          const title = csvStudyTitle(data, view);
          return (
            <section
              key={view.id}
              id={"study-" + view.id}
              data-csv-study-view={view.id}
              aria-label={title}
            >
              <div className="cs-actions">
                <strong title={title}>{title}</strong>
                <small>{VISUALIZATIONS[view.kind].label}</small>
                {!readOnly && (
                  <>
                    <button
                      aria-label={"Edit view " + (i + 1)}
                      title="Edit view"
                      aria-expanded={editing === view.id}
                      onClick={() =>
                        edit(editing === view.id ? undefined : view.id)
                      }
                    >
                      <SlidersHorizontal size={15} />
                    </button>
                    <button
                      aria-label={"Duplicate view " + (i + 1)}
                      title="Duplicate view"
                      onClick={() => add(view)}
                    >
                      <Copy size={15} />
                    </button>
                    <button
                      aria-label={"Remove view " + (i + 1)}
                      title="Remove view"
                      onClick={() =>
                        change({
                          ...study,
                          views: views.filter((v) => v.id !== view.id),
                        })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
              </div>
              {!readOnly && editing === view.id && (
                <ViewEditor
                  data={data}
                  numeric={numeric}
                  view={view}
                  save={(next) =>
                    change({
                      ...study,
                      views: views.map((v) => (v.id === view.id ? next : v)),
                    })
                  }
                />
              )}
              <CsvStudyChart
                data={data}
                view={view}
                selected={selected}
                notes={notes}
                select={select}
              />
            </section>
          );
        })}
      </div>
      <Records data={data} selected={selected} select={select} />
    </div>
  );
}
