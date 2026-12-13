import type { Page } from "./document.ts";
import { variationRange } from "./exploration.ts";
import { exteriorPortOrder, exteriorSource } from "./modelExteriorView.ts";
import type { NestedModel } from "./models.ts";
import { responseQuantity, scaledResponsePlot } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";

export type ParameterControl = {
  input: string;
  source: "plot" | "variation";
  unit: string;
  value: number;
  low: number;
  high: number;
  step: number;
};

/** Slider limits are interaction hints in authored units, never physical requirements. */
export function modelParameterControls(
  page: Page,
  model: NestedModel,
): ParameterControl[] {
  const kind = model.presentation?.exterior?.kind;
  if (kind !== "response" && kind !== "parameters") return [];
  const source = kind === "response" && exteriorSource(page, model);
  if (kind === "response" && !source) return [];
  const plot = source ? page.plots.find((p) => p.id === source.id) : undefined;
  const { inputs } = exteriorPortOrder(model);
  const ids = plot
    ? [plot.input, ...inputs.filter((id) => id !== plot.input)]
    : inputs;
  const p = project(page);
  return ids.flatMap((input): ParameterControl[] => {
    const s = p.statements.get(input);
    const q = responseQuantity(p, input);
    if (!s || !q || p.kinds[input] !== "quantity") return [];
    const unit = worksheetInputUnit(s, q);
    const variation = variationRange(s, q);
    const sweep =
      plot?.input === input ? scaledResponsePlot(page, plot) : undefined;
    const low = unit.fromBase((sweep ?? variation).low);
    const high = unit.fromBase((sweep ?? variation).high);
    const value = unit.fromBase(q.value);
    const step = Math.min(variation.step / unit.scale, (high - low) / 20);
    if (
      ![low, high, value, step, high - low].every(Number.isFinite) ||
      step <= 0
    )
      return [];
    return [
      {
        input,
        source: sweep ? "plot" : "variation",
        unit: unit.label,
        value,
        low,
        high,
        step,
      },
    ];
  });
}
