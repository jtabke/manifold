import { useId, useMemo, useState } from "react";
import { display, references } from "../../notebook/math";
import { csvQuantity, readCsv, type CsvData } from "../dataSources";
import { project, type Page } from "../document";

type Props = {
  page: Page;
  source: CsvData;
  row: number;
  column: number;
  output?: string;
  define: (row: number, column: number, name: string, unit: string) => void;
  close: () => void;
};

/** Offer only missing names. A broken explicit link must be repaired by identity. */
function missingInputs(page: Page, target?: string) {
  const p = project(page);
  const inputs = new Map<string, string[]>();
  for (const [id, statement] of p.statements) {
    if (p.kinds[id] !== "equation") continue;
    for (const name of references(statement.expression)) {
      if (Object.hasOwn(p.sources, name) || Object.hasOwn(p.bindings[id], name))
        continue;
      const uses = inputs.get(name) || [];
      if (target === id) uses.unshift(id);
      else uses.push(id);
      inputs.set(name, uses);
    }
  }
  return inputs;
}

export function MeasurementInputReview({
  page,
  source,
  row,
  column,
  output,
  define,
  close,
}: Props) {
  const table = readCsv(source),
    header = table.headers[column],
    heading = header.replace(/\[[^\]]*\]/g, "").trim(),
    missing = useMemo(() => missingInputs(page, output), [page, output]),
    list = useId();
  const [name, setName] = useState(() => {
    if (
      missing.has(heading) &&
      (!output || missing.get(heading)!.includes(output))
    )
      return heading;
    return (
      heading.replace(/[^A-Za-z_0-9]/g, "_").replace(/^[^A-Za-z_]+/, "") +
      "_measured"
    );
  });
  const [unit, setUnit] = useState(header.match(/\[([^\]]+)\]/)?.[1] || "");
  const [error, setError] = useState("");
  const uses = missing.get(name);
  const preview = useMemo(() => {
    if (!uses) return;
    try {
      // Match quantityFromCell's validated expression without publishing a region.
      const { text } = csvQuantity(source, row, column, name, unit);
      return project({
        ...page,
        regions: [
          ...page.regions,
          { id: "measurement-preview", mathVersion: 3, text },
        ],
      });
    } catch {
      return;
    }
  }, [page, source, row, column, name, unit, uses]);
  return (
    <form
      className="er-cell-definition"
      aria-label="Define measurement quantity"
      onSubmit={(event) => {
        event.preventDefault();
        try {
          define(row, column, name, unit);
        } catch (e) {
          setError((e as Error).message);
        }
      }}
    >
      <p className="er-cell-reference">
        {source.name} · Row {row + 1} · {header} ·{" "}
        <b>{table.rows[row][column]}</b>
      </p>
      <label>
        Worksheet input
        <input
          aria-label="Measurement quantity name"
          value={name}
          list={list}
          onChange={(e) => {
            setError("");
            setName(e.target.value);
          }}
          autoFocus
        />
        <datalist id={list}>
          {[...missing.keys()].map((symbol) => (
            <option key={symbol} value={symbol} />
          ))}
        </datalist>
      </label>
      <label>
        Units
        <input
          aria-label="Measurement units"
          placeholder="1 for dimensionless"
          value={unit}
          onChange={(e) => {
            setError("");
            setUnit(e.target.value);
          }}
        />
      </label>
      {missing.size > 0 && !uses && (
        <p className="er-cell-reference">
          Missing inputs{" "}
          {Array.from(missing.keys())
            .slice(0, 5)
            .map((symbol) => (
              <button
                key={symbol}
                type="button"
                onClick={() => {
                  setError("");
                  setName(symbol);
                }}
              >
                {symbol}
              </button>
            ))}
        </p>
      )}
      <div className="er-dataset-preview" aria-label="Worksheet input preview">
        <strong>
          {name} = {table.rows[row][column]} {unit.trim() === "1" ? "" : unit}
        </strong>
        {uses ? (
          <>
            <span>
              Defines {name} for all worksheet uses. Other inputs stay
              unchanged.
            </span>
            {preview &&
              uses.slice(0, 3).map((id) => {
                const s = preview.statements.get(id)!;
                return (
                  <span key={id}>
                    {s.raw}{" "}
                    <b>
                      {preview.errors.get(id) ||
                        display(preview.solved.values.get(s.name))}
                    </b>
                  </span>
                );
              })}
          </>
        ) : (
          <span>
            Creates a new worksheet quantity with a link to this cell.
          </span>
        )}
      </div>
      {error && (
        <p className="er-link-error" role="status">
          {error}
        </p>
      )}
      <footer>
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button className="er-link-apply" type="submit">
          Define quantity
        </button>
      </footer>
    </form>
  );
}
