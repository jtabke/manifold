import type { Page } from "../document";
import type { Projection } from "../worksheetProjection";
import { valueToken, type NarrativeBlock } from "../calculationNarrative";
import { FormattedQuantity } from "./MathLine";
import "../styles/calculationNarrative.css";

export function referenceName(id: string, page: Page, p: Projection) {
  const plot = page.plots.find((plot) => plot.id === id);
  if (plot)
    return `Plot · ${p.statements.get(plot.output)?.name ?? "Response"} vs ${p.statements.get(plot.input)?.name ?? "input"}`;
  const region = page.regions.find((r) => r.id === id);
  if (!region) return `Drawing · ${id.replace(/^drawing-/, "").slice(0, 8)}`;
  const type =
    region.data || region.indexedCsv || region.indexedAnalysis
      ? "Table"
      : region.liveView
        ? "Live view"
        : p.statements.has(id)
          ? "Equation"
          : "Note";
  const name =
    region.label ||
    region.data?.name ||
    region.indexedCsv?.name ||
    region.liveView?.title ||
    p.texts[id] ||
    id;
  return `${type} · ${name.slice(0, 60)}`;
}

export function CalculationNarrative({
  blocks,
  row,
  p,
  page,
  follow,
}: {
  blocks: readonly NarrativeBlock[];
  row: string;
  p: Projection;
  page: Page;
  follow?: (id: string) => void;
}) {
  return (
    <>
      {blocks
        .filter((b) => b.row === row)
        .map(({ kind, text, values, target }, i) => {
          const link = target && referenceName(target, page, p);
          return (
            <div key={i} className="er-narrative" data-narrative={kind}>
              {kind !== "explanation" && <strong>{kind} </strong>}
              {text.split(valueToken).map((part, index) => {
                if (index % 2 === 0) return part;
                const id = values?.[Number(part) - 1];
                const s = id && p.statements.get(id);
                const q =
                  id &&
                  s &&
                  s.relation === "=" &&
                  !p.errors.has(id) &&
                  p.solved.values.get(s.name);
                const region = page.regions.find((r) => r.id === id);
                const format = region?.numberFormat ?? page.numberFormat;
                return (
                  <span
                    key={index}
                    className="er-narrative-value"
                    title={s ? s.name : "Unresolved quantity"}
                  >
                    {q ? (
                      <FormattedQuantity
                        q={q}
                        label={region?.displayUnit}
                        format={format}
                      />
                    ) : (
                      "—"
                    )}
                  </span>
                );
              })}
              {target &&
                (follow ? (
                  <button
                    type="button"
                    title={target}
                    onClick={(e) => {
                      e.stopPropagation();
                      follow(target);
                    }}
                  >
                    {link} ↗
                  </button>
                ) : (
                  <small title={target}>{link}</small>
                ))}
            </div>
          );
        })}
    </>
  );
}
