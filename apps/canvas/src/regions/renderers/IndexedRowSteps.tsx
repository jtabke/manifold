import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import type { Page } from "../document";
import type { IndexedAnalysis } from "../indexedAnalysis";
import { ancestors, project } from "../worksheetProjection";
import { measurementUnit } from "../dataSources";
import { responseQuantity, sameResponseUnits } from "../responsePlot";
import { splitHeaders } from "../queryColumns";
import { Column } from "./LiveQueryEditor";

export function Projection({
  lookupOffset,
  headers,
  columns,
  update,
}: {
  lookupOffset?: number;
  headers: string[];
  columns: number[];
  update: (c: number[]) => void;
}) {
  const lookup = lookupOffset !== undefined;
  const [filter, search] = useState("");
  const [start, setStart] = useState(0);
  const query = filter.toLowerCase();
  const visible = headers.flatMap((name, i) =>
    name.toLowerCase().includes(query) ? [i] : [],
  );
  const matches = new Set(visible);
  const step = 12;
  return (
    <details
      className="ia-columns"
      aria-label={lookup ? "Lookup columns" : "Columns"}
      open={lookup || headers.length <= 8}
    >
      <summary>
        {lookup ? "Lookup columns" : "Columns"}{" "}
        <small>
          {columns.length} of {headers.length}
        </small>
      </summary>
      {headers.length > step && (
        <input
          type="search"
          aria-label={lookup ? "Find lookup column" : "Find column"}
          placeholder="Find a column"
          value={filter}
          onChange={(e) => {
            search(e.target.value);
            setStart(0);
          }}
        />
      )}
      <div className="ia-choice">
        {visible.slice(start, start + step).map((i) => {
          const position = columns.indexOf(i);
          return (
            <label key={i} title={headers[i]}>
              <input
                type="checkbox"
                aria-label={
                  lookup ? "Include lookup " + headers[i] : headers[i]
                }
                checked={position >= 0}
                onChange={(e) =>
                  update(
                    e.target.checked
                      ? [...columns, i]
                      : columns.filter((c) => c !== i),
                  )
                }
              />
              <span>{headers[i]}</span>
              {position >= 0 && <code>c{position + (lookupOffset ?? 0)}</code>}
            </label>
          );
        })}
      </div>
      <div className="ia-bar">
        <button onClick={() => update([...new Set([...columns, ...visible])])}>
          Select all
        </button>
        <button onClick={() => update(columns.filter((c) => !matches.has(c)))}>
          Clear
        </button>
        {visible.length > step && (
          <>
            <button
              className="ia-right"
              disabled={!start}
              onClick={() => setStart(start - step)}
            >
              Previous
            </button>
            <button
              disabled={start + step >= visible.length}
              onClick={() => setStart(start + step)}
            >
              Next
            </button>
          </>
        )}
      </div>
    </details>
  );
}
type Join = NonNullable<IndexedAnalysis["join"]>;
type Model = NonNullable<IndexedAnalysis["model"]>;

// Offer only inputs with a connected equation. A saved choice can still
// be shown as unavailable if its worksheet definition changes.
function modelChoices(page: Page) {
  const p = project(page);
  const outputs = new Map<string, string[]>();
  const bindings = new Set(
    page.regions.filter((r) => r.indexedBinding).map((r) => r.id),
  );
  for (const { id } of page.regions) {
    if (p.kinds[id] !== "equation" || !responseQuantity(p, id)) continue;
    const dependencies = ancestors(p, id);
    if (dependencies.some((ref) => bindings.has(ref))) continue;
    for (const input of dependencies) {
      if (p.kinds[input] !== "quantity" || !responseQuantity(p, input))
        continue;
      const list = outputs.get(input);
      if (list) list.push(id);
      else outputs.set(input, [id]);
    }
  }
  const inputs = page.regions.filter((r) => outputs.has(r.id)).map((r) => r.id);
  return { p, inputs, outputs };
}

function defaultModel(
  raw: string[],
  { p, inputs, outputs }: ReturnType<typeof modelChoices>,
): Model {
  const { headers, units } = splitHeaders(raw);
  // Prefer matching dimensions and use the header name to break ties.
  let input = inputs[0],
    column = 0,
    score = -1;
  for (let i = 0; i < headers.length; ++i) {
    let unit;
    try {
      unit = measurementUnit(units[i]);
    } catch {
      continue;
    }
    for (const id of inputs) {
      const name = p.statements.get(id)?.name;
      const matches = sameResponseUnits(responseQuantity(p, id), unit);
      const rank = Number(matches) * 2 + Number(headers[i] === name);
      if (rank > score) {
        input = id;
        column = i;
        score = rank;
      }
    }
  }
  return { input, column, output: outputs.get(input)![0] };
}

function defaultJoin(left: string[], source: string, lookup: string[]): Join {
  const right = splitHeaders(lookup).headers;
  const keys = new Map(right.map((h, i) => [h, i]));
  const names = splitHeaders(left).headers;
  const i = Math.max(
    0,
    names.findIndex((h) => keys.has(h)),
  );
  const j = keys.get(names[i]) ?? 0;
  const first = j === 0 && right.length > 1 ? 1 : 0;
  return { source, left: i, right: j, method: "exact", columns: [first] };
}

export function IndexedRowSteps({
  page,
  dataset,
  draft,
  raw,
  changeJoin,
  changeModel,
}: {
  page: Page;
  dataset: string;
  draft: IndexedAnalysis;
  raw: string[];
  changeJoin: (next?: Join) => void;
  changeModel: (next?: Model) => void;
}) {
  const [hint, setHint] = useState("");
  const choices = useMemo(() => modelChoices(page), [page]);
  const { p, inputs, outputs } = choices;
  const { join, model, columns } = draft;
  const left = raw.slice(0, columns.length);
  const others = page.regions.flatMap((r) =>
    r.indexedCsv && r.id !== dataset
      ? [{ id: r.id, source: r.indexedCsv }]
      : [],
  );
  const lookup = others.find((r) => r.id === join?.source);
  const unit = model && splitHeaders([raw[model.column] ?? ""]).units[0];
  const setLookup = (id: string) => {
    const target = others.find((r) => r.id === id)!;
    setHint("");
    changeJoin(defaultJoin(left, id, target.source.headers));
  };
  return (
    <section className="ia-step ia-row-steps">
      {(!join || !model) && (
        <div className="ia-bar">
          {!join && (
            <button
              disabled={!columns.length}
              onClick={() =>
                others.length
                  ? setLookup(others[0].id)
                  : setHint(
                      "Link a second file with File → Link CSV to match its rows by key.",
                    )
              }
            >
              <Plus size={14} /> Join CSV
            </button>
          )}
          {!model && (
            <button
              disabled={!columns.length}
              onClick={() => {
                if (!inputs.length) {
                  setHint(
                    "Create a worksheet input and an equation that uses it, then choose a column to evaluate each row.",
                  );
                  return;
                }
                setHint("");
                changeModel(defaultModel(raw, choices));
              }}
            >
              <Plus size={14} /> Apply model
            </button>
          )}
        </div>
      )}
      {hint && <small role="status">{hint}</small>}
      {join && (
        <>
          <div className="ia-bar">
            <strong>Join CSV</strong>
            <button aria-label="Remove join" onClick={() => changeJoin()}>
              <X size={14} />
            </button>
          </div>
          <div className="lv-fields">
            <label>
              Lookup CSV
              <select
                value={join.source}
                onChange={(e) => setLookup(e.target.value)}
              >
                {!lookup && <option value={join.source}>Unavailable</option>}
                {others.map(({ id, source }) => (
                  <option key={id} value={id}>
                    {source.name}
                    {others.some(
                      (r) => r.source.name === source.name && r.id !== id,
                    ) && " · " + id.slice(-6)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Match
              <select
                value={join.method}
                onChange={(e) =>
                  changeJoin({
                    ...join,
                    method: e.target.value as Join["method"],
                  })
                }
              >
                <option value="exact">Exact key</option>
                <option value="linear">Linear interpolation</option>
              </select>
            </label>
            <Column
              label="Left key"
              columns={left}
              value={join.left}
              change={(v) => changeJoin({ ...join, left: v })}
            />
            <Column
              label="Right key"
              columns={lookup?.source.headers ?? []}
              value={join.right}
              change={(v) => changeJoin({ ...join, right: v })}
            />
          </div>
          <small>
            {join.method === "exact"
              ? "Right keys must be unique. Unmatched rows keep blank lookup values."
              : "Use unique numeric right keys. Values outside the lookup range stay blank."}
          </small>
          {lookup && (
            <Projection
              key={join.source}
              headers={lookup.source.headers}
              columns={join.columns}
              lookupOffset={columns.length}
              update={(next) => changeJoin({ ...join, columns: next })}
            />
          )}
        </>
      )}
      {model && (
        <>
          <div className="ia-bar">
            <strong>Apply model</strong>
            <code>c{raw.length}</code>
            <button
              className="ia-right"
              aria-label="Remove model"
              onClick={() => changeModel()}
            >
              <X size={14} />
            </button>
          </div>
          <div className="lv-fields">
            <Column
              label="Input column"
              columns={raw}
              value={model.column}
              change={(column) =>
                changeModel({
                  column,
                  input: model.input,
                  output: model.output,
                })
              }
            />
            <label>
              Input unit
              <input
                value={model.unit ?? unit ?? ""}
                readOnly={!!unit && model.unit === undefined}
                placeholder="Optional"
                onChange={(e) => {
                  const next = { ...model };
                  if (e.target.value) next.unit = e.target.value;
                  else delete next.unit;
                  changeModel(next);
                }}
              />
            </label>
            <label>
              Worksheet input
              <select
                value={model.input}
                onChange={(e) => {
                  const input = e.target.value;
                  const results = outputs.get(input)!;
                  changeModel({
                    ...model,
                    input,
                    output: results.includes(model.output)
                      ? model.output
                      : results[0],
                  });
                }}
              >
                {!inputs.includes(model.input) && (
                  <option value={model.input}>Unavailable</option>
                )}
                {inputs.map((id) => (
                  <option key={id} value={id}>
                    {p.texts[id]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Prediction
              <select
                value={model.output}
                onChange={(e) =>
                  changeModel({ ...model, output: e.target.value })
                }
              >
                {!outputs.get(model.input)?.includes(model.output) && (
                  <option value={model.output}>Unavailable</option>
                )}
                {outputs.get(model.input)?.map((id) => (
                  <option key={id} value={id}>
                    {p.texts[id]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <small>
            Each row supplies the selected input. Other inputs use their current
            worksheet values.
          </small>
        </>
      )}
    </section>
  );
}
