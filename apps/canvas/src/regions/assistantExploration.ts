import { unitLabel } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import {
  boundedValue,
  responseFor,
  variationRange,
  type VariationRange,
} from "./exploration.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { ancestors, project, sweep } from "./worksheetProjection.ts";

type RequestedRange = {
  input: string;
  low: number;
  high: number;
  step?: number;
  unit?: string;
};

/** Agent and slider ranges use the input's authored units. The worksheet
 * solver, including the offset for temperatures, works in base units. */
export function explorationRange(page: Page, request: RequestedRange) {
  const { input, low, high } = request;
  const p = project(page);
  const s = p.statements.get(input);
  const q = s && p.solved.values.get(s.name);
  if (
    !s ||
    !q ||
    p.errors.has(input) ||
    p.kinds[input] !== "quantity" ||
    p.sources[s.name]?.length !== 1
  )
    throw Error("Explore a resolved, uniquely assigned worksheet input.");
  const unit = worksheetInputUnit(s, q);
  if (request.unit !== undefined && request.unit !== unit.label)
    throw Error("Use the input's displayed unit for this exploration.");
  const span = high - low;
  const step =
    request.step === undefined
      ? Math.min(variationRange(s, q).step / unit.scale, span)
      : request.step;
  if (
    ![low, high, step, span].every(Number.isFinite) ||
    step <= 0 ||
    step > span
  )
    throw Error(
      "Use a finite increasing range and a positive step no larger than its span.",
    );
  const range = {
    low: unit.toBase(low),
    high: unit.toBase(high),
    step: step * unit.scale,
  };
  const start = boundedValue(q.value, range);
  if (
    !Number.isFinite(range.high - range.low) ||
    !Number.isFinite(unit.fromBase(q.value)) ||
    range.low + range.step === range.low ||
    range.high - range.step === range.high
  )
    throw Error(
      "Choose a range and step that can be represented in the input's unit.",
    );
  return { name: s.name, unit, range, start, current: q.value, step };
}

export function inspectExploration(
  page: Page,
  documentId: string,
  request: RequestedRange & { output?: string },
) {
  const { input, low, high } = request;
  const { name, unit, range, start, current, step } = explorationRange(
    page,
    request,
  );
  const p = project(page);
  const output =
    request.output ??
    page.plots.find((plot) => plot.input === input)?.output ??
    responseFor(page, input)?.output;
  let response;
  if (output !== undefined) {
    const statement = p.statements.get(output);
    if (
      !statement ||
      p.kinds[output] !== "equation" ||
      !ancestors(p, output).includes(input)
    )
      throw Error(
        "Choose an output equation that depends on the exploration input.",
      );
    const [line] = sweep(page, {
      input,
      outputs: [output],
      low: range.low,
      high: range.high,
    });
    response = {
      output,
      name: statement.name,
      unit: line.unit ? unitLabel(line.unit) : null,
      points: line.points.map((point) => ({
        ...point,
        x: unit.fromBase(point.x),
      })),
    };
  }
  return {
    documentId,
    contextId: page.active,
    input,
    name,
    low,
    high,
    step,
    unit: unit.label,
    current: unit.fromBase(current),
    start: unit.fromBase(start),
    status: "derived-not-checked" as const,
    ...(response ? { response } : {}),
  };
}
export type AssistantExploration = ReturnType<typeof inspectExploration>;

/** Separate live slider state from the accepted worksheet used for reads. */
export function activeExploration(
  page: Page,
  input: string,
  value: number,
  range: VariationRange,
) {
  const p = project(page),
    s = p.statements.get(input),
    q = s && p.solved.values.get(s.name);
  if (!q || !s) return;
  const unit = worksheetInputUnit(s, q);
  return {
    input,
    unit: unit.label,
    value: unit.fromBase(value),
    low: unit.fromBase(range.low),
    high: unit.fromBase(range.high),
    step: range.step / unit.scale,
  };
}
