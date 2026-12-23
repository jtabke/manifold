import { useEffect, useRef } from "react";
import type { Shown, ShownColumn, ShownItem } from "../pythonModelRunner";
import { formatCompactNumber } from "../solverMath";

const LINES = [
  "var(--canvas-accent)",
  "var(--canvas-warning)",
  "var(--canvas-success)",
  "var(--canvas-danger)",
];
const isNumeric = (c: ShownColumn) =>
  c.values.every((v) => v === null || typeof v === "number");

/** What a function returned for people to look at. */
export function PythonShown({
  shown,
  onAdd,
}: {
  shown: Shown;
  onAdd?: (name: string, csv: string) => void;
}) {
  return (
    <>
      {Object.entries(shown).map(([name, item]) => (
        <figure key={name} className="pm-shown" data-python-shown={name}>
          <figcaption>
            <span>{name}</span>
            {item.kind === "columns" && onAdd && (
              <button type="button" onClick={() => onAdd(name, toCsv(item))}>
                Add to canvas
              </button>
            )}
          </figcaption>
          <Picture name={name} item={item} />
        </figure>
      ))}
    </>
  );
}

function toCsv({ columns }: Extract<ShownItem, { kind: "columns" }>): string {
  const cell = (v: number | string | null) =>
    typeof v === "string" ? `"${v.replace(/"/g, '""')}"` : (v ?? "");
  return [
    columns.map((c) => cell(c.name)).join(","),
    ...columns[0].values.map((_, i) =>
      columns.map((c) => cell(c.values[i])).join(","),
    ),
  ].join("\n");
}

function Picture({ name, item }: { name: string; item: ShownItem }) {
  if (item.kind === "error") return <p className="pm-say">{item.message}</p>;
  if (item.kind === "image")
    return <img src={`data:image/png;base64,${item.png}`} alt={name} />;
  if (item.kind === "grid") return <Grid name={name} rows={item.rows} />;
  const [x, ...lines] = item.columns;
  return lines.length > 0 &&
    x.values.length > 2 &&
    item.columns.every(isNumeric) ? (
    <Lines name={name} x={x} lines={lines} />
  ) : (
    <Table columns={item.columns} />
  );
}

function Table({ columns }: { columns: readonly ShownColumn[] }) {
  const rows = columns[0]?.values.length ?? 0;
  return (
    <div className="pm-table">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.name} scope="col">
                {c.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: Math.min(rows, 100) }, (_, i) => (
            <tr key={i}>
              {columns.map((c) => {
                const v = c.values[i];
                return (
                  <td key={c.name}>
                    {typeof v === "number" ? formatCompactNumber(v) : v}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows > 100 && <p className="pm-say">First 100 of {rows} rows.</p>}
    </div>
  );
}

function extent(values: readonly (number | string | null)[]) {
  let low = Infinity;
  let high = -Infinity;
  for (const v of values)
    if (typeof v === "number") {
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
  return high > low
    ? { low, high }
    : {
        low: (low === Infinity ? 0 : low) - 1,
        high: (high === -Infinity ? 0 : high) + 1,
      };
}

function Lines({
  name,
  x,
  lines,
}: {
  name: string;
  x: ShownColumn;
  lines: readonly ShownColumn[];
}) {
  const [w, h, left, bottom] = [380, 170, 44, 20];
  const xs = extent(x.values);
  const ys = extent(lines.flatMap((l) => l.values));
  const px = (v: number) =>
    left + ((v - xs.low) / (xs.high - xs.low)) * (w - left - 6);
  const py = (v: number) =>
    h - bottom - ((v - ys.low) / (ys.high - ys.low)) * (h - bottom - 8);
  const path = (line: ShownColumn) => {
    let pen = "M";
    return line.values
      .map((v, i) => {
        const at = x.values[i];
        if (typeof v !== "number" || typeof at !== "number") {
          pen = "M";
          return "";
        }
        const step = `${pen}${px(at).toFixed(1)} ${py(v).toFixed(1)}`;
        pen = "L";
        return step;
      })
      .join("");
  };
  const middle = (e: { low: number; high: number }) => (e.low + e.high) / 2;
  return (
    <>
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${name} chart`}>
        {[ys.low, middle(ys), ys.high].map((v) => (
          <g key={v}>
            <line x1={left} x2={w - 6} y1={py(v)} y2={py(v)} />
            <text x={left - 6} y={py(v) + 3.5} textAnchor="end">
              {formatCompactNumber(v)}
            </text>
          </g>
        ))}
        {[xs.low, middle(xs), xs.high].map((v, i) => (
          <text
            key={v}
            x={px(v)}
            y={h - 5}
            textAnchor={(["start", "middle", "end"] as const)[i]}
          >
            {formatCompactNumber(v)}
          </text>
        ))}
        {lines.map((l, i) => (
          <path key={l.name} d={path(l)} stroke={LINES[i % LINES.length]} />
        ))}
      </svg>
      <p className="pm-key">
        {lines.map((l, i) => (
          <span key={l.name}>
            <i style={{ background: LINES[i % LINES.length] }} /> {l.name}
          </span>
        ))}
        <span>across {x.name}</span>
      </p>
    </>
  );
}

function Grid({
  name,
  rows,
}: {
  name: string;
  rows: readonly (readonly (number | null)[])[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { low, high } = extent(rows.flat());
  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const image = context.createImageData(rows[0].length, rows.length);
    rows.flat().forEach((v, i) => {
      const t = v === null ? 0 : (v - low) / (high - low);
      // Dark blue to teal to pale yellow: even in lightness, safe without colour.
      image.data.set(
        [
          20 + 235 * t ** 1.6,
          30 + 205 * t ** 0.8,
          70 + 90 * Math.sin(Math.PI * Math.min(1, t * 1.15)),
          v === null ? 0 : 255,
        ],
        i * 4,
      );
    });
    context.putImageData(image, 0, 0);
  }, [rows, low, high]);
  return (
    <>
      <canvas
        ref={canvas}
        width={rows[0].length}
        height={rows.length}
        role="img"
        aria-label={`${name} map`}
      />
      <p className="pm-key">
        <span>
          dark {formatCompactNumber(low)} · bright {formatCompactNumber(high)}
        </span>
      </p>
    </>
  );
}
