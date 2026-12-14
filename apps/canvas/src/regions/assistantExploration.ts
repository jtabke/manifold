import { unitLabel } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import {
  boundedValue,
  previewPage,
  proposeValue,
  responseFor,
  variationRange,
  type VariationRange,
} from "./exploration.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { scenarioReading } from "./designScenarios.ts";
import {
  affectedRows,
  ancestors,
  project,
  sweep,
} from "./worksheetProjection.ts";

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

/** Follow the accepted bindings even when a trial makes an equation undefined.
 * Include unchanged effects (e.g. a check still passing) and folded sources. */
export function explorationEffects(
  page: Page,
  working: Page,
  input: string,
  reference?: Page,
) {
  const p = project(page);
  const affected = affectedRows(p, [input]);
  const accepted = scenarioReading(page),
    trial = scenarioReading(working);
  const compare = reference && scenarioReading(reference);
  return page.regions.flatMap(({ id, label }) => {
    const kind = p.kinds[id];
    if (!affected.has(id) || (kind !== "equation" && kind !== "constraint"))
      return [];
    return [
      {
        id,
        kind,
        label:
          kind === "constraint"
            ? p.texts[id]
            : label || p.statements.get(id)?.name || p.texts[id],
        current: accepted(id),
        trial: trial(id),
        ...(compare ? { reference: compare(id) } : {}),
      },
    ];
  });
}

export function inspectExploration(
  page: Page,
  documentId: string,
  request: RequestedRange & {
    output?: string;
    value?: number;
    reference?: number;
  },
  offset = 0,
  limit = 100,
) {
  const { input, low, high } = request;
  const { name, unit, range, start, current, step } = explorationRange(
    page,
    request,
  );
  const { value, reference } = request;
  if (
    value !== undefined &&
    (!Number.isFinite(value) || value < low || value > high)
  )
    throw Error("Choose a finite trial value within the exploration range.");
  if (reference !== undefined && !Number.isFinite(reference))
    throw Error("Choose a finite reference in the input’s authored unit.");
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
  let trial;
  if (value !== undefined || reference !== undefined) {
    const at = (x: number) => previewPage(page, proposeValue(page, input, x));
    const rows = explorationEffects(
      page,
      at(value === undefined ? start : unit.toBase(value)),
      input,
      reference === undefined ? undefined : at(unit.toBase(reference)),
    );
    trial = {
      value: value ?? unit.fromBase(start),
      ...(reference !== undefined ? { reference } : {}),
      rows: rows.slice(offset, offset + limit),
      pagination: {
        offset,
        limit,
        total: rows.length,
        hasMore: offset + limit < rows.length,
      },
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
    ...(trial ? { trial } : {}),
  };
}
export type AssistantExploration = ReturnType<typeof inspectExploration>;

/** Separate live slider state from the accepted worksheet used for reads. */
export function activeExploration(
  page: Page,
  input: string,
  value: number,
  range: VariationRange,
  focus?: { output?: string; reference?: number },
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
    ...(focus
      ? {
          focus: true,
          ...(focus.output ? { output: focus.output } : {}),
          ...(focus.reference !== undefined
            ? { reference: unit.fromBase(focus.reference) }
            : {}),
        }
      : {}),
  };
}
