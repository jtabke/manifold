import { Pencil } from "lucide-react";
import type { Page, Plot } from "../document";
import { unitLabel } from "../../notebook/math";
import { measurementSeries } from "../plotMeasurements";
import { preferredWorksheetUnit } from "../worksheetDisplayUnit";
import { project, sweep } from "../worksheetProjection";
import { plotDetails } from "../plotMath";
import {
  responseQuantity,
  plotOutputs,
  sameResponseUnits,
} from "../responsePlot";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import { MathLine } from "./MathLine";
import "../styles/plotTabs.css";

const views = ["Response", "Equations", "Data", "Checks"] as const;
export type PlotTab = (typeof views)[number];

export function PlotTabs({
  tab,
  change,
  panel,
}: {
  tab: PlotTab;
  change: (view: PlotTab) => void;
  panel: string;
}) {
  return (
    <div
      className="er-plot-tabs"
      role="tablist"
      aria-label="Plot views"
      data-canvas-controls
    >
      {views.map((name, i) => (
        <button
          key={name}
          id={panel + name}
          role="tab"
          aria-selected={tab === name}
          aria-controls={panel}
          tabIndex={tab === name ? 0 : -1}
          onClick={() => change(name)}
          onKeyDown={(e) => {
            const next =
              e.key === "ArrowRight"
                ? (i + 1) % views.length
                : e.key === "ArrowLeft"
                  ? (i + views.length - 1) % views.length
                  : e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? views.length - 1
                      : undefined;
            if (next === undefined) return;
            e.preventDefault();
            e.stopPropagation();
            change(views[next]);
            document
              .getElementById(panel + views[next])
              ?.focus({ preventScroll: true });
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function PlotRows({
  page,
  plot,
  checks,
  edit,
}: {
  page: Page;
  plot: Plot;
  checks: boolean;
  edit?: (id: string) => void;
}) {
  const p = project(page);
  const { sourceIds, checkIds } = plotDetails(page, plot);
  const ids = new Set(checks ? checkIds : sourceIds);
  if (!ids.size)
    return (
      <p>
        {checks
          ? "No checks on these outputs. Add a limit to a plotted equation to see it here."
          : "No source equations available."}
      </p>
    );
  return (
    <ul className="er-plot-sources">
      {page.regions
        .filter((r) => ids.has(r.id))
        .map((r) => {
          const { id } = r;
          const statement = p.statements.get(id);
          const error = p.errors.get(id) ?? p.solved.errors.get(id);
          const q = responseQuantity(p, id);
          const constraint = p.solved.constraints.get(id);
          const source = checks
            ? page.regions.find(
                (row) => row.id === p.bindings[id]?.[statement?.name ?? ""],
              )
            : undefined;
          const name =
            statement && !statement.anonymous ? statement.name : p.texts[id];
          return (
            <li key={id}>
              <div
                className="er-plot-formula"
                title={p.texts[id]}
                role="math"
                aria-label={p.texts[id]}
              >
                {statement ? (
                  <span inert>
                    <MathLine
                      statement={statement}
                      text={p.texts[id]}
                      choose={() => {}}
                      edit={() => {}}
                    />
                  </span>
                ) : (
                  p.texts[id]
                )}
              </div>
              {checks && q && !error && (
                <output aria-label={"Current " + name}>
                  {displayWorksheetValue(
                    q,
                    source?.displayUnit,
                    source?.numberFormat ?? page.numberFormat,
                  )}
                </output>
              )}
              {error ? (
                <span className="er-plot-warning">{error}</span>
              ) : checks ? (
                <span
                  className={
                    constraint?.pass ? "er-plot-pass" : "er-plot-warning"
                  }
                >
                  {constraint
                    ? constraint.pass
                      ? "Satisfied"
                      : "Not satisfied"
                    : "Unresolved"}
                </span>
              ) : (
                p.kinds[id] === "equation" &&
                q && (
                  <output>
                    {displayWorksheetValue(
                      q,
                      r.displayUnit,
                      r.numberFormat ?? page.numberFormat,
                    )}
                  </output>
                )
              )}
              {!r.source && !r.data && !r.external && (
                <button
                  type="button"
                  aria-label={
                    checks ? "Edit check " + p.texts[id] : "Edit source " + name
                  }
                  title={
                    edit
                      ? "Edit on worksheet"
                      : "Finish the preview to edit the source"
                  }
                  disabled={!edit}
                  onClick={(e) => {
                    e.stopPropagation();
                    edit?.(id);
                  }}
                >
                  <Pencil size={13} />
                </button>
              )}
            </li>
          );
        })}
    </ul>
  );
}

type Samples = readonly { x: number; y?: number }[];
export function PlotData({
  input,
  columns,
  x,
  y,
}: {
  input: string;
  columns: { label: string; points: Samples; format?: (n: number) => string }[];
  x: (n: number) => string;
  y: (n: number) => string;
}) {
  const points = columns.find((column) => column.points.length)?.points;
  if (!points)
    return <p>No samples available. Resolve the plotted quantities first.</p>;
  return (
    <table className="er-plot-samples" aria-label="Response samples">
      <thead>
        <tr>
          <th scope="col">{input}</th>
          {columns.map(({ label }, i) => (
            <th scope="col" key={i}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {points.map((point, i) => (
          <tr key={i}>
            <th scope="row">{x(point.x)}</th>
            {columns.map(({ points, format }, j) => {
              const n = points[i]?.y;
              return (
                <td key={j}>
                  {n === undefined || !Number.isFinite(n)
                    ? "—"
                    : (format ?? y)(n)}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function LinkedPlotData({
  page,
  plot,
  contexts,
  input,
  x,
}: {
  page: Page;
  plot: Plot;
  contexts: string[];
  input: string;
  x: (n: number) => string;
}) {
  const p = project(page),
    outputs = plotOutputs(plot);
  const format = (n: number) => Number(n.toPrecision(6)).toString();
  const columns = contexts.flatMap((context) => {
    const samples = sweep(
      page,
      {
        input: plot.input,
        outputs,
        low: plot.low,
        high: plot.high,
        logX: !!plot.view?.xScale,
      },
      context,
    );
    return samples.map((line, i) => {
      const id = outputs[i],
        axisId = plot.view?.layout ? id : plot.output;
      const axis =
        responseQuantity(p, axisId) ?? samples[plot.view?.layout ? i : 0].unit;
      const pref =
        axis &&
        preferredWorksheetUnit(
          axis,
          page.regions.find((r) => r.id === axisId)?.displayUnit,
        );
      const unit = pref?.label ?? (axis ? unitLabel(axis) : "");
      const label = [
        p.statements.get(id)?.name ?? p.texts[id],
        unit ? "(" + unit + ")" : "",
        contexts.length > 1
          ? page.contexts.find((c) => c.id === context)?.label
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      return {
        label,
        points: sameResponseUnits(axis, line.unit) ? line.points : [],
        format: (n: number) =>
          format(pref?.fromBase(axis?.absolute ? n + 273.15 : n) ?? n),
      };
    });
  });
  const measured = measurementSeries(page, plot);
  return (
    <>
      {measured && (
        <details className="pe-data">
          <summary>Measurements · {measured.label}</summary>
          {measured.error ? (
            <p>{measured.error}</p>
          ) : (
            <>
              {measured.skipped ? (
                <p>{measured.skipped} source rows omitted from this overlay.</p>
              ) : null}
              <table className="er-plot-samples" aria-label="Measured points">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>{input}</th>
                    <th>{columns[0].label}</th>
                  </tr>
                </thead>
                <tbody>
                  {measured.points.map((pt) => (
                    <tr key={pt.row}>
                      <th scope="row">{pt.row}</th>
                      <td>{x(pt.x)}</td>
                      <td>{columns[0].format(pt.y)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </details>
      )}
      <PlotData input={input} columns={columns} x={x} y={format} />
    </>
  );
}
