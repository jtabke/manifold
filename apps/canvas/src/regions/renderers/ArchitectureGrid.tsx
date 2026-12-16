import { useMemo } from "react";
import type { ArchitectureChanges } from "../designArchitecture";
import { fmt } from "./designFormatting";

const kinds = [
  [
    "+",
    "gained",
    "Newly feasible",
    "var(--graphite-green, var(--canvas-success))",
  ],
  ["-", "lost", "No longer feasible", "var(--canvas-warning)"],
  ["=", "retained", "Passes both", "var(--canvas-accent)"],
  [".", "neither", "Fails both", "var(--canvas-border)"],
  ["?", "unresolved", "Unresolved", "var(--canvas-muted)"],
] as const;
type Axis = ArchitectureChanges["axes"][number];
const tick = (a: Axis, i: number) => Math.floor(i / a.stride) % a.values.length;
const value = (a: Axis, t: number) =>
  fmt((a.values[t] - a.offset) / a.scale) + " " + a.unit;
const bounds = (a: Axis) => value(a, 0) + " – " + value(a, a.values.length - 1);

/** First variable varies fastest. Page through higher-dimensional slices
 * without re-solving the worksheet or rendering a node for every sample. */
export function ArchitectureGrid({
  changes,
  index,
  select,
}: {
  index: number;
  select: (index: number) => void;
  changes: ArchitectureChanges;
}) {
  const { axes, states } = changes;
  const [x, y] = axes,
    cols = x.values.length,
    rows = y?.values.length ?? 1;
  const slice = cols * rows,
    start = index - (index % slice);
  const paths = useMemo(() => {
    const paths = new Map<string, string>();
    for (let i = 0; i < slice; i++) {
      const code = states[start + i];
      const d =
        "M" + (i % cols) + " " + (rows - 1 - Math.floor(i / cols)) + "h1v1h-1Z";
      paths.set(code, (paths.get(code) ?? "") + d);
    }
    return paths;
  }, [cols, rows, start, slice, states]);
  const status = kinds.find(([code]) => states[index] === code)![2];
  const move = (axis: Axis, step: number) => {
    if (step >= 0 && step < axis.values.length)
      select(index + (step - tick(axis, index)) * axis.stride);
  };
  const description = [
    status,
    ...axes.map((a) => a.name + " " + value(a, tick(a, index))),
  ].join(" · ");
  return (
    <section className="da-grid" aria-label="Grid changes">
      <h3>Grid changes</h3>
      <div className="da-legend">
        {kinds.map(
          ([code, key, label, color]) =>
            changes[key] > 0 && (
              <button
                type="button"
                key={code}
                aria-label={"Next design · " + label}
                title={"Find next · " + label}
                onClick={() => {
                  const next = states.indexOf(code, index + 1);
                  select(next < 0 ? states.indexOf(code) : next);
                }}
              >
                <i style={{ background: color }} />
                {label} <b>{changes[key]}</b>
              </button>
            ),
        )}
      </div>
      {axes.slice(2).map((a) => (
        <label key={a.id}>
          {a.name} · {value(a, tick(a, index))}
          <input
            type="range"
            aria-label={a.name}
            min={0}
            max={a.values.length - 1}
            value={tick(a, index)}
            onChange={(e) => move(a, e.currentTarget.valueAsNumber)}
          />
        </label>
      ))}
      {y && (
        <small>
          ↑ {y.name} · {bounds(y)}
        </small>
      )}
      <svg
        viewBox={"0 0 " + cols + " " + rows}
        preserveAspectRatio="none"
        height={y ? 160 : 30}
        role="slider"
        aria-label="Inspect grid design"
        aria-valuemin={1}
        aria-valuemax={states.length}
        aria-valuenow={index + 1}
        aria-valuetext={description}
        tabIndex={0}
        onKeyDown={(e) => {
          switch (e.key) {
            case "ArrowLeft":
              move(x, tick(x, index) - 1);
              break;
            case "ArrowRight":
              move(x, tick(x, index) + 1);
              break;
            case "ArrowUp":
              if (y) move(y, tick(y, index) + 1);
              else move(x, index + 1);
              break;
            case "ArrowDown":
              if (y) move(y, tick(y, index) - 1);
              else move(x, index - 1);
              break;
            case "Home":
              select(start);
              break;
            case "End":
              select(start + slice - 1);
              break;
            default:
              return;
          }
          e.preventDefault();
        }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const col = Math.max(
            0,
            Math.min(
              cols - 1,
              Math.floor(((e.clientX - r.left) * cols) / r.width),
            ),
          );
          const row = Math.max(
            0,
            Math.min(
              rows - 1,
              Math.floor(((r.bottom - e.clientY) * rows) / r.height),
            ),
          );
          select(start + col + row * cols);
        }}
      >
        {kinds.map(([key, , , color]) => (
          <path key={key} fill={color} d={paths.get(key)} />
        ))}
        <rect
          x={tick(x, index)}
          y={rows - 1 - (y ? tick(y, index) : 0)}
          width={1}
          height={1}
          fill="none"
          stroke="var(--canvas-bg)"
          strokeWidth={5}
          vectorEffect="non-scaling-stroke"
        />
        <rect
          x={tick(x, index)}
          y={rows - 1 - (y ? tick(y, index) : 0)}
          width={1}
          height={1}
          fill="none"
          stroke="var(--canvas-text)"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <small>
        → {x.name} · {bounds(x)} · Equal spacing per sample
      </small>
      <output aria-live="polite">{description}</output>
    </section>
  );
}
