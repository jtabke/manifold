import { unitLabel } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import {
  boundedValue,
  previewValues,
  canVaryInput,
  responseFor,
  variationRange,
  type VariationRange,
} from "./exploration.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { candidatePoint } from "./candidateDesigns.ts";
import { scenarioReading } from "./designScenarios.ts";
import {
  affectedRows,
  ancestors,
  project,
  sweep,
} from "./worksheetProjection.ts";

/** The visible target can be replayed with the accompanying exploration.
 * Inputs use their authored units and the result uses its display unit. */
export type TrialTargetRequest = {
  output: string;
  target: number;
  unit: string;
  inputs: { input: string; low: number; high: number; unit: string }[];
};

type RequestedRange = {
  input: string;
  low: number;
  high: number;
  step?: number;
  unit?: string;
  value?: number;
  reference?: number;
};

type OtherInput = Partial<RequestedRange> & {
  input: string;
  value: number;
};

/** Agent and slider ranges use the input's authored units. The worksheet
 * solver, including the offset for temperatures, works in base units. */
export function explorationRange(
  page: Page,
  request: Partial<RequestedRange> & { input: string },
  seed?: number,
) {
  const { input } = request;
  const p = project(page);
  const s = p.statements.get(input);
  const q = s && p.solved.values.get(s.name);
  if (!s || !q || !canVaryInput(page, p, input))
    throw Error("Explore a resolved, uniquely assigned worksheet input.");
  const unit = worksheetInputUnit(s, q);
  if (request.unit !== undefined && request.unit !== unit.label)
    throw Error("Use the input's displayed unit for this exploration.");
  // An input held during a sweep still needs a usable range when selected
  // as the next axis. Extend only omitted bounds to include its trial point.
  const defaults = variationRange(s, q);
  const point = request.value ?? unit.fromBase(seed ?? q.value);
  const low = request.low ?? Math.min(unit.fromBase(defaults.low), point);
  const high = request.high ?? Math.max(unit.fromBase(defaults.high), point);
  const span = high - low;
  const step =
    request.step === undefined
      ? Math.min(defaults.step / unit.scale, span)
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
  return {
    name: s.name,
    unit,
    range,
    start,
    current: q.value,
    step,
    low,
    high,
  };
}

/** Follow the accepted bindings even when a trial makes an equation undefined.
 * Include unchanged effects (e.g. a check still passing) and folded sources. */
export function explorationEffects(
  page: Page,
  working: Page,
  input: string | readonly string[],
  reference?: Page,
) {
  const p = project(page);
  const affected = affectedRows(p, typeof input === "string" ? [input] : input);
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

/** Keep the temporary page local to the canvas adapter. Only the derived
 * readings go to the caller. The same point can join the candidate matrix. */
export function evaluateExploration(
  page: Page,
  documentId: string,
  request: RequestedRange & {
    output?: string;
    fromScenario?: string;
    others?: OtherInput[];
  },
  offset = 0,
  limit = 100,
) {
  const { input, low, high, value, others = [], fromScenario } = request;
  const seed =
    fromScenario === undefined
      ? undefined
      : new Map(
          candidatePoint(page, fromScenario).map((point) => [
            point.input,
            point.value,
          ]),
        );
  const explicit = new Set([input, ...others.map((o) => o.input)]);
  if (explicit.size !== others.length + 1)
    throw Error("Choose distinct trial inputs.");
  const compare =
    request.reference !== undefined ||
    others.some((other) => other.reference !== undefined);
  const normalize = (axis: Partial<RequestedRange> & { input: string }) => {
    const saved = seed?.get(axis.input);
    const resolved = explorationRange(page, axis, saved);
    const { unit, low, high, step, current, start } = resolved;
    const trial =
      axis.value ??
      (seed
        ? unit.fromBase(saved ?? current)
        : boundedValue(unit.fromBase(current), { low, high, step }));
    if (!Number.isFinite(trial) || trial < low || trial > high)
      throw Error("Choose a finite trial value within the exploration range.");
    const reference = compare
      ? (axis.reference ?? unit.fromBase(current))
      : undefined;
    if (reference !== undefined && !Number.isFinite(reference))
      throw Error("Choose a finite reference in the input’s authored unit.");
    return {
      ...resolved,
      point: {
        input: axis.input,
        value:
          axis.value === undefined
            ? seed
              ? (saved ?? current)
              : start
            : unit.toBase(trial),
      },
      held: {
        input: axis.input,
        value:
          axis.reference === undefined ? current : unit.toBase(axis.reference),
      },
      display: {
        input: axis.input,
        unit: unit.label,
        low,
        high,
        step,
        value: trial,
        ...(reference !== undefined ? { reference } : {}),
      },
    };
  };
  const primary = normalize(request);
  const { name, unit, range, start, current, step } = primary;
  const companions = others.map(normalize);
  for (const id of seed?.keys() ?? [])
    if (!explicit.has(id)) companions.push(normalize({ input: id }));
  const axes = [primary, ...companions];
  const working =
    seed || value !== undefined || compare || companions.length
      ? previewValues(
          page,
          axes.map((axis) => axis.point),
        )
      : undefined;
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
    // A held value may invalidate the output at the accepted x even though
    // the trial point is valid. Seed the sweep with that point when needed.
    const fixed = previewValues(
      page,
      companions.map((axis) => axis.point),
    );
    const slice =
      working && project(fixed).errors.has(output) ? working : fixed;
    const [line] = sweep(slice, {
      input,
      outputs: [output],
      low: range.low,
      high: range.high,
    });
    response = {
      output,
      name: statement.name,
      unit: line.unit ? unitLabel(line.unit) : null,
      ...(!line.points.length && project(slice).errors.has(output)
        ? { error: project(slice).errors.get(output) }
        : {}),
      points: line.points.map((point) => ({
        ...point,
        x: unit.fromBase(point.x),
      })),
    };
  }
  let trial;
  if (working) {
    const rows = explorationEffects(
      page,
      working,
      axes.map((axis) => axis.point.input),
      compare
        ? previewValues(
            page,
            axes.map((axis) => axis.held),
          )
        : undefined,
    );
    const preview = project(working);
    const keepInputs = axes.flatMap(({ point: { input: region } }) =>
      preview.texts[region] === p.texts[region]
        ? []
        : [{ region, text: preview.texts[region] }],
    );
    trial = {
      value: primary.display.value,
      ...(!rows.some((row) => row.trial.error) ? { keepInputs } : {}),
      ...(compare ? { reference: primary.display.reference } : {}),
      ...(companions.length
        ? {
            others: companions.map((axis) => axis.display),
            names: Object.fromEntries(
              axes.map((axis) => [axis.point.input, axis.name]),
            ),
          }
        : {}),
      rows: rows.slice(offset, offset + limit),
      pagination: {
        offset,
        limit,
        total: rows.length,
        hasMore: offset + limit < rows.length,
      },
    };
  }
  const exploration = {
    documentId,
    ...(fromScenario === undefined ? {} : { fromScenario }),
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
  return { exploration, working };
}
export type AssistantExploration = ReturnType<
  typeof evaluateExploration
>["exploration"];

/** Separate live slider state from the accepted worksheet used for reads. */
export function activeExploration(
  page: Page,
  input: string,
  value: number,
  range: VariationRange,
  focus?: {
    output?: string;
    reference?: number;
    others?: readonly {
      input: string;
      value: number;
      range: VariationRange;
      reference?: number;
    }[];
  },
) {
  const p = project(page);
  const describe = (
    input: string,
    value: number,
    range: VariationRange,
    reference?: number,
  ) => {
    const s = p.statements.get(input),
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
      ...(reference !== undefined
        ? { reference: unit.fromBase(reference) }
        : {}),
    };
  };
  const axis = describe(input, value, range, focus?.reference);
  if (!axis) return;
  const others = [];
  for (const other of focus?.others ?? []) {
    const point = describe(
      other.input,
      other.value,
      other.range,
      other.reference,
    );
    if (!point) return;
    others.push(point);
  }
  return {
    ...axis,
    ...(focus ? { focus: true } : {}),
    ...(focus?.output ? { output: focus.output } : {}),
    ...(others.length ? { others } : {}),
  };
}
