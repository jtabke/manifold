import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Page } from "../document";
import { readCsv } from "../dataSources";
import { project } from "../worksheetProjection";
import { describeLiveQuery, type LiveQuery } from "../liveTable";

export function columnLabels({
  headers,
  units,
}: {
  headers: string[];
  units: string[];
}) {
  return headers.map((h, i) => (units[i] ? h + " [" + units[i] + "]" : h));
}

export function Column({
  label,
  columns,
  value,
  change,
}: {
  label: string;
  columns: string[];
  value: number;
  change: (value: number) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => change(Number(e.target.value))}>
        {columns[value] === undefined && (
          <option value={value}>Missing c{value}</option>
        )}
        {columns.map((col, i) => (
          <option key={i} value={i}>
            c{i} · {col}
          </option>
        ))}
      </select>
    </label>
  );
}

function Step({
  name,
  active,
  toggle,
  children,
}: {
  name: string;
  active: boolean;
  toggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="lv-step">
      <label>
        <input type="checkbox" checked={active} onChange={toggle} />
        {name}
      </label>
      {active && <div className="lv-fields">{children}</div>}
    </section>
  );
}

export function LiveQueryEditor({
  page,
  query,
  change,
}: {
  page: Page;
  query: LiveQuery;
  change: (query: LiveQuery) => void;
}) {
  const { source, join, model, derive, normalize, filter, group, sort } = query;
  const p = project(page);
  const sources = page.regions.filter((r) => r.data);
  const headers = (id: string) => {
    const data = sources.find((s) => s.id === id)?.data;
    return data ? readCsv(data).headers : [];
  };
  const others = [
    ...sources.filter((s) => s.id !== source),
    ...sources.filter((s) => s.id === source),
  ];
  const inputs = page.regions.filter((r) => p.kinds[r.id] === "quantity");
  const outputs = page.regions.filter((r) => p.kinds[r.id] === "equation");
  function patch<K extends keyof LiveQuery>(key: K, value: LiveQuery[K]) {
    const next = { ...query };
    if (value === undefined) delete next[key];
    else next[key] = value;
    change(next);
  }
  const raw = [...headers(source), ...(join ? headers(join.source) : [])];
  const fields = [
    ...raw,
    ...(model ? [p.statements.get(model.output)?.name ?? "Prediction"] : []),
    ...(derive?.map((c) => c.name) ?? []),
  ];
  const columns = normalize ? [...fields, "Normalized"] : fields;
  const filtered = (() => {
    try {
      const { sort: _, ...withoutSort } = query;
      return columnLabels(describeLiveQuery(page, withoutSort));
    } catch {
      return group
        ? [
            ...group.by.map((c) => columns[c] ?? `c${c}`),
            `${group.op}(${columns[group.column] ?? `c${group.column}`})`,
          ]
        : columns;
    }
  })();
  return (
    <>
      {!!others.length && (
        <Step
          name="Join table"
          active={!!join}
          toggle={() =>
            patch(
              "join",
              join
                ? undefined
                : { source: others[0].id, left: 0, right: 0, method: "exact" },
            )
          }
        >
          {join && (
            <>
              <label>
                Second table
                <select
                  value={join.source}
                  onChange={(e) =>
                    patch("join", { ...join, source: e.target.value, right: 0 })
                  }
                >
                  {others.map((r) => (
                    <option value={r.id} key={r.id}>
                      {r.data!.name}
                      {r.id === source ? " (same table)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Match
                <select
                  value={join.method}
                  onChange={(e) =>
                    patch("join", {
                      ...join,
                      method: e.target.value === "linear" ? "linear" : "exact",
                    })
                  }
                >
                  <option value="exact">Exact key</option>
                  <option value="linear">Linear interpolation</option>
                </select>
              </label>
              <Column
                label="Left key"
                columns={headers(source)}
                value={join.left}
                change={(left) => patch("join", { ...join, left })}
              />
              <Column
                label="Right key"
                columns={headers(join.source)}
                value={join.right}
                change={(right) => patch("join", { ...join, right })}
              />
            </>
          )}
        </Step>
      )}
      {(!!model || (!!inputs.length && !!outputs.length)) && (
        <Step
          name="Evaluate equation"
          active={!!model}
          toggle={() =>
            patch(
              "model",
              model
                ? undefined
                : { column: 0, input: inputs[0].id, output: outputs[0].id },
            )
          }
        >
          {model && (
            <>
              <Column
                label="Input column"
                columns={raw}
                value={model.column}
                change={(column) => patch("model", { ...model, column })}
              />
              <label>
                Input unit
                <input
                  value={model.unit ?? ""}
                  placeholder="From header"
                  onChange={(e) => {
                    const next = { ...model };
                    if (e.target.value) next.unit = e.target.value;
                    else delete next.unit;
                    patch("model", next);
                  }}
                />
              </label>
              {(["input", "output"] as const).map((key) => {
                const options = key === "input" ? inputs : outputs;
                return (
                  <label key={key}>
                    {key === "input" ? "Worksheet input" : "Prediction"}
                    <select
                      value={model[key]}
                      onChange={(e) =>
                        patch("model", { ...model, [key]: e.target.value })
                      }
                    >
                      {!options.some((r) => r.id === model[key]) && (
                        <option value={model[key]}>Unavailable</option>
                      )}
                      {options.map((r) => (
                        <option key={r.id} value={r.id}>
                          {p.texts[r.id]}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </>
          )}
        </Step>
      )}
      <section className="lv-step">
        <button
          type="button"
          onClick={() =>
            patch("derive", [...(derive ?? []), { name: "", formula: "" }])
          }
        >
          <Plus size={13} /> Add column
        </button>
        {derive && (
          <>
            <small>
              {fields.map((s, i) => "c" + i + " = " + s).join("  ·  ")}
            </small>
            {derive.map((d, i) => (
              <div className="lv-fields" key={i}>
                {(["name", "formula"] as const).map((key) => (
                  <label key={key}>
                    {key === "name" ? "Column name" : "Formula"}
                    <input
                      placeholder={key === "name" ? "Difference" : "c1 - c2"}
                      value={d[key]}
                      onChange={(e) =>
                        patch(
                          "derive",
                          derive.map((col, j) =>
                            i === j ? { ...col, [key]: e.target.value } : col,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
                <button
                  type="button"
                  aria-label={"Remove column " + (i + 1)}
                  onClick={() =>
                    patch(
                      "derive",
                      derive.length === 1
                        ? undefined
                        : derive.filter((_, j) => i !== j),
                    )
                  }
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </>
        )}
      </section>
      <Step
        name="Normalize"
        active={!!normalize}
        toggle={() =>
          patch(
            "normalize",
            normalize ? undefined : { column: 0, method: "minmax" },
          )
        }
      >
        {normalize && (
          <>
            <Column
              label="Normalize column"
              columns={fields}
              value={normalize.column}
              change={(column) => patch("normalize", { ...normalize, column })}
            />
            <label>
              Scaling
              <select
                value={normalize.method}
                onChange={(e) =>
                  patch("normalize", {
                    ...normalize,
                    method: e.target.value === "zscore" ? "zscore" : "minmax",
                  })
                }
              >
                <option value="minmax">Range 0–1</option>
                <option value="zscore">Z-score</option>
              </select>
            </label>
          </>
        )}
      </Step>
      <Step
        name="Filter rows"
        active={!!filter}
        toggle={() =>
          patch("filter", filter ? undefined : { column: 0, op: ">", value: 0 })
        }
      >
        {filter && (
          <>
            <Column
              label="Filter column"
              columns={columns}
              value={filter.column}
              change={(column) => patch("filter", { ...filter, column })}
            />
            <label>
              Condition
              <select
                value={filter.op}
                onChange={(e) =>
                  patch("filter", {
                    ...filter,
                    op: e.target.value as typeof filter.op,
                  })
                }
              >
                {["<", "<=", "=", "!=", ">=", ">"].map((op) => (
                  <option key={op}>{op}</option>
                ))}
              </select>
            </label>
            <FilterValue
              value={filter.value}
              change={(value) => patch("filter", { ...filter, value })}
            />
          </>
        )}
      </Step>
      <Step
        name="Group rows"
        active={!!group}
        toggle={() =>
          patch(
            "group",
            group
              ? undefined
              : { by: [], column: columns.length - 1, op: "mean" },
          )
        }
      >
        {group && (
          <>
            <label>
              Calculate
              <select
                value={group.op}
                onChange={(e) =>
                  patch("group", {
                    ...group,
                    op: e.target.value as typeof group.op,
                  })
                }
              >
                {["mean", "sum", "min", "max", "count"].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <Column
              label="Measure"
              columns={columns}
              value={group.column}
              change={(column) => patch("group", { ...group, column })}
            />
            <div className="lv-groups">
              <small>Group by · Leave empty for one result</small>
              {columns.map((c, i) => (
                <label key={i}>
                  <input
                    type="checkbox"
                    checked={group.by.includes(i)}
                    onChange={(e) =>
                      patch("group", {
                        ...group,
                        by: e.target.checked
                          ? [...group.by, i]
                          : group.by.filter((j) => j !== i),
                      })
                    }
                  />
                  {c}
                </label>
              ))}
            </div>
          </>
        )}
      </Step>
      <Step
        name="Sort rows"
        active={!!sort}
        toggle={() => patch("sort", sort ? undefined : { column: 0 })}
      >
        {sort && (
          <>
            <Column
              label="Sort column"
              columns={filtered}
              value={sort.column}
              change={(column) => patch("sort", { ...sort, column })}
            />
            <label>
              Order
              <select
                value={sort.descending ? "desc" : "asc"}
                onChange={(e) =>
                  patch("sort", {
                    ...sort,
                    descending: e.target.value === "desc",
                  })
                }
              >
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>
            </label>
          </>
        )}
      </Step>
    </>
  );
}

function formatFilterValue(value: string | number) {
  return typeof value === "number"
    ? Number.isFinite(value)
      ? String(value)
      : ""
    : value;
}

function FilterValue({
  value,
  change,
}: {
  value: string | number;
  change: (value: string | number) => void;
}) {
  const [text, write] = useState(() => formatFilterValue(value));
  const emitted = useRef<{ value: string | number } | null>(null);
  const numeric = typeof value === "number";
  useEffect(() => {
    if (emitted.current && Object.is(emitted.current.value, value)) {
      emitted.current = null;
      return;
    }
    emitted.current = null;
    write(formatFilterValue(value));
  }, [value]);
  const emit = (next: string | number) => {
    emitted.current = { value: next };
    change(next);
  };
  return (
    <>
      <label>
        Compare with
        <input
          type={numeric ? "number" : "text"}
          step="any"
          value={text}
          required={numeric}
          onChange={(e) => {
            write(e.target.value);
            emit(numeric ? e.target.valueAsNumber : e.target.value);
          }}
        />
      </label>
      <label>
        Type
        <select
          value={numeric ? "number" : "text"}
          onChange={(e) => {
            if (e.target.value === "text") emit(text);
            else {
              const n = text.trim() ? Number(text) : NaN;
              write(Number.isFinite(n) ? String(n) : "");
              emit(Number.isFinite(n) ? n : NaN);
            }
          }}
        >
          <option value="number">Number</option>
          <option value="text">Text</option>
        </select>
      </label>
    </>
  );
}
