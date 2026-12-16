import { quantityLiteral, references } from "../../notebook/math";
import type { Page, Projection } from "../document";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { displayWorksheetValue } from "../worksheetDisplayUnit";
import type { TraceRow } from "../worksheetTrace";
import { MathLine } from "./MathLine";
import "../styles/derivation.css";

/** Reuse the authored expression tree and its active-context bindings. Rounded
 * operands are illustrations, not a new expression to parse or evaluate. */
export function EquationSubstitution({
  page,
  projection: p,
  id,
  choose,
  edit,
}: {
  page: Page;
  projection: Projection;
  id: string;
  choose: (name: string) => void;
  edit: () => void;
}) {
  const statement = p.statements.get(id);
  if (!statement || p.errors.has(id) || !p.solved.values.has(statement.name))
    return null;
  const names = new Set(references(statement.expression));
  if (!names.size) return null;
  const trace: TraceRow = {
    terms: Object.create(null),
    substitutionLine: true,
  };
  for (const name of names) {
    const source = p.bindings[id]?.[name];
    const input = p.statements.get(source);
    const value = p.solved.values.get(name);
    if (!input || input.name !== name || !value || p.errors.has(source))
      return null;
    const region = page.regions.find((r) => r.id === source);
    const unit =
      region?.displayUnit ||
      (quantityLiteral(input.expression)
        ? worksheetInputUnit(input, value).label
        : undefined);
    const shown = displayWorksheetValue(
      value,
      unit,
      region?.numberFormat ?? page.numberFormat,
    );
    trace.terms[name] = {
      id: source,
      name,
      value,
      editable: false,
      substitution: shown.startsWith("-") ? `(${shown})` : shown,
    };
  }
  return (
    <span
      className="er-substitution"
      title="Rounded inputs · Calculated with unrounded values"
    >
      <MathLine
        statement={statement}
        text={p.texts[id]}
        trace={trace}
        traceValues
        choose={choose}
        edit={edit}
      />
    </span>
  );
}
