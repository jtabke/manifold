import { useContext, useMemo } from "react";
import type { Page, Plot } from "../document";
import { scenarioSeries } from "../scenarioSeries";
import { RESPONSE_COLORS } from "../responsePlot";
import { ProposedCaption } from "./ProposedPage";
import "../styles/scenarioBars.css";

type Props = { page: Page; plot: Plot; compact?: boolean; proposed?: Page };
type Value = ReturnType<typeof scenarioSeries>[number]["values"][number];
const format = (v: number | null) =>
  v === null ? "Unavailable" : String(Number(v.toPrecision(6)));
function Reading({ entry, unit }: { entry: Value; unit: string }) {
  return (
    <span className="sb-reading" data-pass={entry.pass ?? undefined}>
      {format(entry.value)}
      {entry.value !== null && unit && " " + unit}
      {entry.pass !== null && <small>{entry.pass ? "Pass" : "Fail"}</small>}
    </span>
  );
}

export function ScenarioTable({ page, plot }: Props) {
  const outputs = scenarioSeries(page, plot);
  return (
    <table aria-label="Design values" className="er-plot-samples sb-table">
      <thead>
        <tr>
          <th scope="col">Design</th>
          {outputs.map((o) => (
            <th scope="col" key={o.id}>
              {o.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {page.contexts.map((c, i) => (
          <tr key={c.id} aria-current={page.active === c.id ? true : undefined}>
            <th scope="row">{c.label}</th>
            {outputs.map((o) => (
              <td key={o.id}>
                <Reading entry={o.values[i]} unit={o.unit} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Each output has its own zero baseline. A proposed point is kept separate
 * from the saved alternatives, even when it has the same active context. */
export function ScenarioBars({ page, plot, compact, proposed }: Props) {
  const caption = useContext(ProposedCaption);
  const outputs = useMemo(() => scenarioSeries(page, plot), [page, plot]);
  const other = useMemo(
    () =>
      proposed && proposed.plots.some((p) => p.id === plot.id)
        ? scenarioSeries(proposed, plot)
        : undefined,
    [proposed, plot],
  );
  return (
    <div
      className="sb-chart"
      aria-label="Design comparison"
      role="group"
      tabIndex={0}
      data-canvas-controls=""
      data-compact={compact || undefined}
    >
      {outputs.map(({ id, label, unit, values }, index) => {
        const next = other?.[index];
        const candidate =
          next?.unit === unit
            ? next?.values.find((v) => v.scenario === proposed?.active)
            : undefined;
        const current = values.find((v) => v.scenario === page.active);
        const rows =
          candidate &&
          (candidate.value !== current?.value ||
            candidate.pass !== current?.pass)
            ? [...values, { ...candidate, label: caption }]
            : values;
        const numbers = rows.map((v) => v.value ?? 0);
        const low = Math.min(0, ...numbers),
          high = Math.max(0, ...numbers);
        const span = high / 2 - low / 2;
        const pos = (n: number) =>
          span ? 100 * ((n / 2 - low / 2) / span) : 0;
        const zero = pos(0);
        const color =
          plot.lineColors?.[id] ??
          "var(--response-default-" +
            (index % RESPONSE_COLORS.length) +
            ", " +
            RESPONSE_COLORS[index % RESPONSE_COLORS.length] +
            ")";
        return (
          <section key={id} data-design-output={id}>
            <header>
              <i style={{ background: color }} />
              <strong>{label}</strong>
              {unit && <span>{unit}</span>}
            </header>
            {rows.map((row, i) => {
              const proposedRow = i === values.length,
                active = !proposedRow && row.scenario === page.active;
              const x = pos(row.value ?? 0);
              return (
                <div
                  key={proposedRow ? "preview" : row.scenario}
                  className="sb-row"
                  aria-current={active ? true : undefined}
                  data-design-row={row.scenario}
                >
                  <span title={row.label}>{row.label}</span>
                  <div className="sb-track" aria-hidden="true">
                    <i style={{ left: zero + "%" }} />
                    <div
                      style={{
                        left: Math.min(x, zero) + "%",
                        width: Math.abs(x - zero) + "%",
                        background: proposedRow ? "var(--proposed-ink)" : color,
                        opacity: active || proposedRow ? 1 : 0.6,
                      }}
                    />
                  </div>
                  <Reading entry={row} unit={unit} />
                </div>
              );
            })}
          </section>
        );
      })}
      {page.contexts.length === 1 && !compact && (
        <p>Keep an alternative in Vary to compare it here.</p>
      )}
    </div>
  );
}
