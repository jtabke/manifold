import { useContext, useMemo } from "react";
import { Plus } from "lucide-react";
import type { Page } from "../document";
import type { JointRequest } from "../jointTarget";
import type { VariationRange } from "../exploration";
import { project, ancestors } from "../worksheetProjection";
import { responseQuantity } from "../responsePlot";
import { worksheetInputUnit } from "../worksheetInputUnit";
import { preferredWorksheetUnit } from "../worksheetDisplayUnit";
import { PullAttention } from "./OutcomeGrip";

export function metrics(page: Page) {
  const p = project(page);
  return page.regions.flatMap(({ id, label, displayUnit }) => {
    const q = p.kinds[id] === "equation" && responseQuantity(p, id);
    if (!q) return [];
    const unit =
      preferredWorksheetUnit(q, displayUnit) ??
      worksheetInputUnit(undefined, q);
    const statement = p.statements.get(id);
    return [
      {
        output: id,
        label:
          label ||
          (statement?.anonymous ? p.texts[id] : statement?.name) ||
          p.texts[id],
        unit: unit.label,
        current: unit.fromBase(q.value),
      },
    ];
  });
}

type Axis = { input: string; range: VariationRange };

export function AddOutcome({
  page,
  output,
  axis,
  others,
  open,
}: {
  page: Page;
  output: string;
  axis: Axis;
  others?: Axis[];
  open: (request: JointRequest) => void;
}) {
  const attention = useContext(PullAttention);
  const choices = useMemo(() => metrics(page), [page]);
  const primary = choices.find((m) => m.output === output);
  if (!primary || choices.length < 2) return null;
  function add(second: string) {
    const extra = choices.find((m) => m.output === second);
    if (!primary || !extra || output === second) return;
    const pull = attention?.current;
    // Preserve the requested result even if the closest sample missed it.
    const target =
      pull?.output === output &&
      pull.unit === primary.unit &&
      pull.inputs.some((a) => a.input === axis.input)
        ? pull.target
        : primary.current;
    const p = project(page);
    const drivers = new Set([...ancestors(p, output), ...ancestors(p, second)]);
    const inputs = [axis, ...(others ?? [])]
      .filter((a) => drivers.has(a.input))
      .map(({ input, range }) => {
        const unit = worksheetInputUnit(
          p.statements.get(input),
          responseQuantity(p, input)!,
        );
        return {
          input,
          unit: unit.label,
          low: unit.fromBase(range.low),
          high: unit.fromBase(range.high),
        };
      });
    open({
      goals: [
        { output, target, unit: primary.unit },
        { output: second, target: extra.current, unit: extra.unit },
      ],
      inputs,
    });
  }
  return (
    <label className="tv-add-outcome">
      <Plus size={13} />
      Add outcome
      <select
        aria-label="Add outcome"
        value=""
        onChange={(e) => add(e.target.value)}
      >
        <option disabled value="">
          Hold another result or set a new goal
        </option>
        {choices
          .filter((m) => m.output !== output)
          .map((m) => (
            <option key={m.output} value={m.output}>
              {m.label} · {Number(m.current.toPrecision(6))} {m.unit}
            </option>
          ))}
      </select>
    </label>
  );
}
