import { useEffect, useRef, useState } from "react";
import { Printer, X } from "lucide-react";
import type { CanvasGroup } from "../canvasScene";
import type { Page, Projection, Region } from "../document";
import type { drawingGeometry } from "../drawingGeometry";
import { frameBounds } from "../selection";
import { calculationHighlights } from "../calculationSummary";
import { constraintMargin } from "../constraintMargin";
import { readCsv } from "../dataSources";
import { quantityLiteral } from "../../notebook/math";
import { FormattedQuantity, MathLine, MathName } from "./MathLine";
import { EquationSubstitution } from "./EquationSubstitution";
import { CalculationNarrative } from "./CalculationNarrative";
import { ComparisonPlot } from "./ComparisonPlot";
import { MarkView } from "./DrawingMarks";
import { ReferencedNote } from "./ReferencedNote";
import "../styles/worksheetPresentation.css";

const noop = () => {};
function ReportTable({ data }: { data: NonNullable<Region["data"]> }) {
  let table;
  try {
    table = readCsv(data);
  } catch {
    return <p>{data.name} · Table unavailable</p>;
  }
  const { headers, rows } = table;
  return (
    <div className="wp-table">
      <table>
        <caption>
          {data.name} · {rows.length} rows
          {rows.length > 12 || headers.length > 8
            ? " · preview of first 12 rows and 8 columns"
            : ""}
        </caption>
        <thead>
          <tr>
            {headers.slice(0, 8).map((label, i) => (
              <th key={i}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 12).map((row, i) => (
            <tr key={i}>
              {row.slice(0, 8).map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A read-only projection of the accepted worksheet. No navigation, trial or
 * layout changes are needed to print the complete calculation. */
export function WorksheetPresentation({
  page,
  projection: p,
  groups,
  drawing,
  title,
  close,
}: {
  page: Page;
  projection: Projection;
  groups: readonly CanvasGroup[];
  drawing: ReturnType<typeof drawingGeometry>;
  title: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [allWork, setAllWork] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const byId = new Map(page.regions.map((r) => [r.id, r]));
  const membership = new Map<string, CanvasGroup>();
  for (const group of groups)
    if (group.calculation)
      for (const id of group.members) membership.set(id, group);
  const printed = new Set<string>();
  const drawingBox = frameBounds(drawing.frames);
  const context = page.contexts.find((c) => c.id === page.active);
  function row(r: Region, group?: CanvasGroup, keyResult = false) {
    const id = r.id,
      s = p.statements.get(id),
      error = p.errors.get(id),
      q = s && !error && p.solved.values.get(s.name),
      check = p.solved.constraints.get(id);
    const mode =
      allWork && p.kinds[id] === "equation"
        ? "expanded"
        : allWork
          ? "full"
          : (r.equationDisplay ?? "full");
    const compact = mode === "value" || mode === "name-value";
    const label = group?.calculation?.descriptions[id];
    const blocks = group?.calculation?.narrative;
    return (
      <div className="wp-item" key={id}>
        {r.data ? (
          <ReportTable data={r.data} />
        ) : r.liveView || r.indexedCsv || r.external ? (
          <p>
            {r.label || p.texts[id] || "Linked view"} · See interactive canvas
          </p>
        ) : !s ? (
          <p className="wp-note">
            <ReferencedNote
              page={page}
              text={p.texts[id]}
              links={page.links?.[id] ?? {}}
              projection={p}
              labelFor={(ref) =>
                p.statements.get(ref)?.name ??
                byId.get(ref)?.label ??
                "Unavailable"
              }
            />
          </p>
        ) : (
          <div className="wp-row" data-important={keyResult || undefined}>
            {label && <span className="wp-label">{label}</span>}
            <div className="wp-expression" role="math" aria-label={p.texts[id]}>
              <div inert>
                {!compact ? (
                  <MathLine
                    statement={s}
                    text={p.texts[id]}
                    choose={noop}
                    edit={noop}
                  />
                ) : mode === "name-value" && !s.anonymous ? (
                  <MathName name={s.name} />
                ) : null}
                {mode === "expanded" && (
                  <EquationSubstitution
                    page={page}
                    projection={p}
                    id={id}
                    choose={noop}
                    edit={noop}
                  />
                )}
              </div>
            </div>
            {error ? (
              <span className="wp-warning">{error}</span>
            ) : check ? (
              <span className="wp-status" data-pass={check.pass}>
                {check.pass ? "Satisfied" : "Not satisfied"} ·{" "}
                {constraintMargin(p, id)?.text ?? "Margin unavailable"}
              </span>
            ) : !q ? (
              <span className="wp-warning">Unavailable</span>
            ) : mode !== "formula" &&
              (compact || !!r.displayUnit || !quantityLiteral(s.expression)) ? (
              <strong>
                {mode !== "value" && "= "}
                <FormattedQuantity
                  q={q}
                  label={r.displayUnit}
                  format={r.numberFormat ?? page.numberFormat}
                />
              </strong>
            ) : null}
          </div>
        )}
        {!s && error && <span className="wp-warning">{error}</span>}
        {blocks && (
          <CalculationNarrative blocks={blocks} row={id} p={p} page={page} />
        )}
      </div>
    );
  }
  return (
    <dialog
      ref={dialog}
      className="wp-presentation"
      aria-label="Worksheet presentation"
      data-canvas-controls=""
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header>
        <b>Present</b>
        <button aria-pressed={allWork} onClick={() => setAllWork(!allWork)}>
          {allWork ? "Use saved views" : "Show all work"}
        </button>
        <button onClick={() => window.print()}>
          <Printer size={16} /> Print / PDF
        </button>
        <button onClick={close} aria-label="Exit presentation">
          <X size={18} />
        </button>
      </header>
      <article>
        <div className="wp-heading">
          <small>Worksheet · {context?.label}</small>
          <h1>{title}</h1>
        </div>
        {page.regions.map((r) => {
          const group = membership.get(r.id);
          if (!group?.calculation) return row(r);
          if (printed.has(group.id)) return null;
          printed.add(group.id);
          const { outputs } = calculationHighlights(group, p);
          return (
            <section key={group.id}>
              <h2>{group.name}</h2>
              {group.calculation.sections.map((section) => {
                const folded = !allWork && section.collapsed;
                return (
                  <section key={section.id}>
                    <h3>{section.name}</h3>
                    {folded && (
                      <small>
                        Working folded · {section.members.length} rows
                      </small>
                    )}
                    {section.members.map((id) => {
                      const member = byId.get(id);
                      return member &&
                        (!folded ||
                          outputs.includes(id) ||
                          p.errors.has(id) ||
                          p.kinds[id] === "constraint")
                        ? row(member, group, outputs.includes(id))
                        : null;
                    })}
                  </section>
                );
              })}
            </section>
          );
        })}
        {drawingBox && (
          <section>
            <h2>Drawings</h2>
            <svg
              className="wp-drawing"
              viewBox={`${drawingBox.x - 16} ${drawingBox.y - 16} ${drawingBox.width + 32} ${drawingBox.height + 32}`}
            >
              {drawing.entries.map((entry) => (
                <MarkView
                  key={entry.id}
                  mark={entry.mark}
                  geometry={drawing.geometry(entry)}
                />
              ))}
            </svg>
          </section>
        )}
        {page.plots.map((plot) => (
          <section key={plot.id} className="wp-plot">
            <h2>
              {p.statements.get(plot.output)?.name ?? "Response"} vs{" "}
              {p.statements.get(plot.input)?.name ?? "input"}
            </h2>
            <ComparisonPlot page={page} plot={plot} />
          </section>
        ))}
      </article>
    </dialog>
  );
}
