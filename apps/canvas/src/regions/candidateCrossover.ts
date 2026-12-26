import { immutable } from "../notebook/immutable.ts";
import { candidateHeaders, candidatePoint } from "./candidateDesigns.ts";
import { coordinate } from "./designSpaceInputs.ts";
import {
  createDesignSolver,
  designSpaceOptions,
  MAX_DESIGN_CHECKS,
  MAX_DESIGN_EVALUATIONS,
} from "./designSpace.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { variationRange, previewValues } from "./exploration.ts";
import { validBounds } from "./plotView.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { validatedStudySpace } from "./studySpace.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { ancestors, project } from "./worksheetProjection.ts";

export type InteractionRequest = {
  plot: string;
  caseIndex: number | "all";
  pair: [string, string];
  output: string;
  outputUnit?: string;
  mode: "min" | "max";
  target?: number;
};
type Sweep = {
  input: string;
  low: number;
  high: number;
  unit: string;
  samples: number;
};
export type CrossoverRequest = InteractionRequest &
  Sweep & {
    second?: Sweep;
    held?: { input: string; value: number; unit: string }[];
  };

export type CrossoverReading = {
  value: number | null;
  caseName: string;
  pass: boolean | null;
  issue?: string;
};
export type CrossoverPoint = {
  value: number;
  readings: CrossoverReading[];
  leader: 0 | 1 | null;
};
export type CrossoverEvent = {
  kind: "lead" | "target" | "check" | "case";
  design?: 0 | 1;
  left: number;
  right: number;
};
export type CrossoverResult = {
  input: { label: string; unit: string };
  output: { label: string; unit: string };
  designs: { id: string; label: string }[];
  points: CrossoverPoint[];
  events: CrossoverEvent[];
  overrides: string[];
  evaluations: number;
};

export function crossoverSampleLimit(cases: number, requirements: number) {
  return Math.floor(
    Math.min(
      MAX_DESIGN_EVALUATIONS,
      MAX_DESIGN_CHECKS / Math.max(1, requirements),
    ) /
      (2 * cases),
  );
}

// Expose the editable assumptions behind both the reading and its checks.
// Saved search bounds take precedence over suggested local variation.
function setup(page: Page, plot: string, output: string) {
  const space = validatedStudySpace(page, plot);
  const p = project(page);
  const options = designSpaceOptions(page);
  const metric = options.outputs.find((m) => m.id === output);
  if (!metric)
    throw Error("Choose a resolved worksheet output for comparison.");
  const regions = new Map(page.regions.map((r) => [r.id, r]));
  const q = responseQuantity(p, output)!;
  const unit =
    preferredWorksheetUnit(q, regions.get(output)?.displayUnit) ??
    worksheetInputUnit(
      p.kinds[output] === "quantity" ? p.statements.get(output) : undefined,
      q,
    );
  const axis = {
    label: regions.get(output)?.label || metric.name,
    unit: unit.label,
  };
  const upstream = new Set(
    [output, ...space.requirements].flatMap((id) => [id, ...ancestors(p, id)]),
  );
  const fixed = new Set(space.constants);
  const bounds = new Map(space.variables.map((v) => [v.id, v]));
  const inputs = options.inputs.flatMap(({ id: input, name }) => {
    if (fixed.has(input) || !upstream.has(input)) return [];
    const s = p.statements.get(input)!;
    const value = responseQuantity(p, input)!;
    const authored = worksheetInputUnit(s, value);
    const range = bounds.get(input) ?? variationRange(s, value);
    const low = authored.fromBase(range.low),
      high = authored.fromBase(range.high);
    if (!validBounds(low, high)) return [];
    return [
      {
        input,
        label: regions.get(input)?.label || name,
        unit: authored.label,
        low,
        high,
        current: authored.fromBase(value.value),
      },
    ];
  });
  return { space, p, unit, axis, inputs };
}

export function crossoverOptions(page: Page, plot: string, output: string) {
  const { inputs, axis } = setup(page, plot, output);
  return { inputs, output: axis };
}

// Event brackets always point into the final sampled series. Ties may span
// several readings. An unresolved output breaks the ordering on both sides.
function transitions(
  points: CrossoverPoint[],
  mode: CrossoverRequest["mode"],
  target?: number,
) {
  const events: CrossoverEvent[] = [];
  const meets = (value: number) =>
    mode === "max" ? value >= target! : value <= target!;
  let prior: number | undefined;
  for (const [right, point] of points.entries()) {
    if (point.readings.some((r) => r.value === null)) prior = undefined;
    else if (point.leader !== null) {
      if (prior !== undefined && point.leader !== points[prior].leader)
        events.push({ kind: "lead", left: prior, right });
      prior = right;
    }
    if (!right) continue;
    const left = right - 1;
    for (const design of [0, 1] as const) {
      const a = points[left].readings[design],
        b = point.readings[design];
      if (a.pass !== null && b.pass !== null && a.pass !== b.pass)
        events.push({ kind: "check", design, left, right });
      if (a.value === null || b.value === null) continue;
      if (target !== undefined && meets(a.value) !== meets(b.value))
        events.push({ kind: "target", design, left, right });
      if (a.caseName !== b.caseName)
        events.push({ kind: "case", design, left, right });
    }
  }
  return events;
}

const axisFields = ["input", "unit", "low", "high", "samples"];
export function fields(obj: unknown, allowed: readonly string[]) {
  return (
    !!obj &&
    typeof obj === "object" &&
    !Array.isArray(obj) &&
    Object.keys(obj).every((k) => allowed.includes(k))
  );
}

// Compile once for the pair. Discovery can then evaluate different subsets
// of inputs against the very same cases and validation as an explicit map.
function comparison(
  page: Page,
  ids: readonly string[],
  request: InteractionRequest,
  trial?: Page,
  sweep = false,
) {
  if (
    !fields(request, [
      "plot",
      "caseIndex",
      "pair",
      "output",
      "outputUnit",
      "mode",
      "target",
      ...(sweep ? [...axisFields, "second", "held"] : []),
    ])
  )
    throw Error("Choose a crossover study and its settings.");
  const { plot, caseIndex, pair, output, mode, target } = request;
  const headers = candidateHeaders(page, ids, trial);
  if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1])
    throw Error("Choose two distinct designs for comparison.");
  const designs = pair.map((id) => {
    const header = headers.find((h) => h.id === id);
    if (!header || (id === "trial" && !trial))
      throw Error("Choose both designs from the candidates or live trial.");
    return { id, label: header.label };
  });
  const { space, p, unit: display, axis, inputs } = setup(page, plot, output);
  if (request.outputUnit !== undefined && request.outputUnit !== display.label)
    throw Error("Use the displayed output unit for this crossover.");
  if (mode !== "min" && mode !== "max")
    throw Error("Choose min or max for the crossover output.");
  if (
    target !== undefined &&
    (!Number.isFinite(target) || !Number.isFinite(display.toBase(target)))
  )
    throw Error("Use a finite target in the displayed output unit.");
  if (
    caseIndex !== "all" &&
    (!Number.isInteger(caseIndex) ||
      caseIndex < 0 ||
      caseIndex > space.cases.length)
  )
    throw Error("Choose nominal, a saved case or all cases from this study.");
  const cases = [
    { name: "Nominal", inputs: {} as Record<string, number> },
    ...space.cases,
  ].filter((_, i) => caseIndex === "all" || caseIndex === i);
  const limit = crossoverSampleLimit(cases.length, space.requirements.length);
  if (limit < 2)
    throw Error("Choose fewer cases or requirements for this comparison.");
  const varied = new Set(cases.flatMap((c) => Object.keys(c.inputs)));
  const candidates = designs.map(({ id }) =>
    id === "trial" ? trial! : scenarioPage(page, id),
  );
  const projections = candidates.map((design) => project(design));
  const compatible = (candidate: typeof p, key: string) =>
    candidate.kinds[key] === "quantity" &&
    candidate.statements.get(key)?.name === p.statements.get(key)?.name &&
    sameResponseUnits(
      responseQuantity(candidate, key),
      responseQuantity(p, key),
    );
  const evaluators = candidates.map((design, i) => {
    const candidate = projections[i];
    const { label } = designs[i];
    for (const key of varied) {
      if (!compatible(candidate, key))
        throw Error(
          "Resolve the swept input and case overrides in compatible units for " +
            label +
            ".",
        );
    }
    const solve = createDesignSolver(
      design,
      { ...space, objective: { id: output, mode }, objectives: undefined },
      p,
    );
    return (assignments: Record<string, number>): CrossoverReading => {
      let pass: boolean | null = true,
        issue: string | undefined;
      let worst: number | undefined,
        caseName = "";
      let missing: CrossoverReading | undefined;
      for (const c of cases) {
        const result = solve({ ...assignments, ...c.inputs }, c.name);
        for (const check of result.checks) {
          if (
            check.pass === true ||
            pass === false ||
            (pass === null && check.pass === null)
          )
            continue;
          pass = check.pass;
          issue = c.name + " · " + (check.error ?? p.texts[check.id]);
        }
        const value =
          result.value === null ? NaN : display.fromBase(result.value);
        if (!Number.isFinite(value)) {
          missing ??= {
            value: null,
            caseName: c.name,
            pass: null,
            issue: result.error ?? "Reading unavailable in the display unit.",
          };
        } else if (
          worst === undefined ||
          (mode === "max" ? value < worst : value > worst)
        ) {
          worst = value;
          caseName = c.name;
        }
      }
      if (missing) return { ...missing, pass };
      return { value: worst!, caseName, pass, ...(issue && { issue }) };
    };
  });

  const evaluate = (
    assignments: Record<string, number>,
    value = 0,
  ): CrossoverPoint => {
    const readings = evaluators.map((read) => read(assignments));
    const [a, b] = readings.map((r) => r.value);
    const leader =
      a === null || b === null || a === b
        ? null
        : (mode === "max" ? a > b : a < b)
          ? 0
          : 1;
    return { value, readings, leader };
  };

  const byInput = new Map(inputs.map((i) => [i.input, i]));
  function resolve(input: string) {
    const option = byInput.get(input);
    if (
      !option ||
      !projections.every((candidate) => compatible(candidate, input))
    )
      return;
    const current = responseQuantity(p, input)!;
    const authored = worksheetInputUnit(p.statements.get(input), current);
    const [a, b] = projections.map(
      (candidate) => responseQuantity(candidate, input)!.value,
    );
    const shared = a === b;
    const reference = shared ? a : current.value;
    const anchor = authored.fromBase(reference);
    const toBase = (value: number) =>
      value === anchor
        ? reference
        : value === option.current
          ? current.value
          : authored.toBase(value);
    const overrides = cases
      .filter((c) => Object.hasOwn(c.inputs, input))
      .map((c) => c.name);
    return {
      option: { ...option, current: anchor },
      shared,
      toBase,
      overrides,
    };
  }
  return {
    output: axis,
    designs,
    limit,
    cases: cases.length,
    inputs,
    resolve,
    evaluate,
  };
}

/** Shared, in-range assumptions give discovery a real unperturbed anchor.
 * Sweeping a variable that distinguishes the two candidates would collapse
 * the very decision the scan is meant to explain. */
export function prepareInteractionSampler(
  page: Page,
  ids: readonly string[],
  request: InteractionRequest,
  trial?: Page,
) {
  const plan = comparison(page, ids, request, trial);
  const axes = new Map<string, (value: number) => number>();
  const inputs = plan.inputs.flatMap(({ input }) => {
    const axis = plan.resolve(input);
    if (!axis?.shared || axis.overrides.length === plan.cases) return [];
    const { current, low, high } = axis.option;
    if (!Number.isFinite(current) || current < low || current > high) return [];
    axes.set(input, axis.toBase);
    return [axis.option];
  });
  const sample = (values: Record<string, number>) => {
    const assignments: Record<string, number> = Object.create(null);
    for (const [id, value] of Object.entries(values)) {
      const convert = axes.get(id);
      const base = convert && Number.isFinite(value) ? convert(value) : NaN;
      if (!Number.isFinite(base))
        throw Error("Use finite values for shared assumptions.");
      assignments[id] = base;
    }
    return plan.evaluate(assignments);
  };
  return { inputs, limit: plan.limit, cases: plan.cases, sample };
}

/** Compare fixed designs at shared absolute values. Case overrides apply
 * last. A map samples the design reference exactly when it fits alongside
 * both endpoints and uses the closest endpoint otherwise. */
export function prepareCrossover(
  page: Page,
  ids: readonly string[],
  request: CrossoverRequest,
  trial?: Page,
) {
  const plan = comparison(page, ids, request, trial, true);
  const { limit, cases, output, designs } = plan;
  const { second, held } = request;
  if (second !== undefined && !fields(second, axisFields))
    throw Error("Choose a valid second sweep.");
  if (held !== undefined && (!second || !Array.isArray(held)))
    throw Error("Hold additional inputs only on a two-axis map.");
  if (second && request.samples * second.samples > limit)
    throw Error(
      "Reduce map samples to fit " +
        limit +
        " cells across these cases and checks.",
    );
  const overrides: string[] = [];
  const seen = new Set<string>();
  function axis(input: string, unit: string) {
    if (seen.has(input)) throw Error("Use distinct swept and held inputs.");
    seen.add(input);
    const driver = plan.resolve(input);
    if (!driver)
      throw Error(
        "Choose a compatible unlocked input upstream of the output or study checks.",
      );
    if (driver.option.unit !== unit)
      throw Error("Use the worksheet input's authored unit.");
    for (const name of driver.overrides)
      overrides.push(second ? driver.option.label + " · " + name : name);
    return driver;
  }
  function grid({ input, low, high, unit, samples }: Sweep) {
    if (!Number.isInteger(samples) || samples < 2 || samples > limit)
      throw Error(`Choose 2–${limit} whole samples for this crossover.`);
    const {
      option: { current, label },
      toBase,
    } = axis(input, unit);
    if (!validBounds(low, high) || !validBounds(toBase(low), toBase(high)))
      throw Error("Set finite increasing bounds for this crossover.");
    const settings = { id: input, low, high, steps: samples };
    const values = Array.from({ length: samples }, (_, i) =>
      coordinate(settings, i),
    );
    let reference = 0;
    if (second) {
      const position = Math.round(
        ((current - low) / (high - low)) * (samples - 1),
      );
      reference = Math.max(0, Math.min(samples - 1, position));
      if (current > low && current < high && samples > 2) {
        reference = Math.max(1, Math.min(samples - 2, reference));
        values[reference] = current;
      }
    }
    for (let i = 1; i < values.length; i++) {
      if (
        !(
          values[i] > values[i - 1] && toBase(values[i]) > toBase(values[i - 1])
        )
      )
        throw Error("Use bounds with enough precision for distinct samples.");
    }
    return { axis: { label, unit }, values, reference, toBase };
  }
  const x = grid(request),
    y = second && grid(second);
  const fixed: Record<string, number> = Object.create(null);
  for (const item of held ?? []) {
    if (
      !fields(item, ["input", "unit", "value"]) ||
      !Number.isFinite(item.value)
    )
      throw Error("Use finite held input values.");
    const base = axis(item.input, item.unit).toBase(item.value);
    if (!Number.isFinite(base))
      throw Error("Held input exceeds the worksheet unit range.");
    fixed[item.input] = base;
  }
  const assignments = (value: number, row?: number) => {
    const values: Record<string, number> = {
      ...fixed,
      [request.input]: x.toBase(value),
    };
    if (y && second) {
      if (row === undefined) throw Error("Choose a row on this map.");
      values[second.input] = y.toBase(row);
    }
    return values;
  };
  return {
    input: x.axis,
    output,
    designs,
    overrides,
    values: x.values,
    toBase: x.toBase,
    reference: x.reference,
    second: y,
    assignments,
    sample: (value: number, row?: number) =>
      plan.evaluate(assignments(value, row), value),
    limit,
    cases,
  };
}

export function candidateCrossover(
  page: Page,
  ids: readonly string[],
  request: CrossoverRequest,
  trial?: Page,
): CrossoverResult {
  if (request?.second !== undefined)
    throw Error("Use an interaction map for a second input.");
  const {
    input,
    output,
    designs,
    overrides,
    values,
    toBase,
    sample,
    limit,
    cases,
  } = prepareCrossover(page, ids, request, trial);
  const { mode, target } = request;
  const points = values.map((value) => sample(value));
  let events = transitions(points, mode, target);
  // Refine both sides of a tied interval, sharing every midpoint across
  // objectives and checks. Never interpolate through a gap or extrapolate.
  for (
    let round = 0;
    round < 8 && events.length && points.length < limit;
    round++
  ) {
    const extra = new Set<number>();
    for (const { left, right } of events) {
      for (const i of [left, right - 1]) {
        const a = points[i].value,
          b = points[i + 1].value;
        const mid = (a + b) / 2;
        if (toBase(mid) > toBase(a) && toBase(mid) < toBase(b)) extra.add(mid);
        if (points.length + extra.size >= limit) break;
      }
      if (points.length + extra.size >= limit) break;
    }
    if (!extra.size) break;
    for (const value of extra) points.push(sample(value));
    points.sort((a, b) => a.value - b.value);
    events = transitions(points, mode, target);
  }
  return immutable({
    input,
    output,
    designs,
    points,
    events,
    overrides,
    evaluations: points.length * 2 * cases,
  });
}

// Try reconstructs the selected design from the working worksheet. A case
// override is a test condition, never an assignment to the candidate.
export function crossoverPoint(
  page: Page,
  id: string,
  request: CrossoverRequest,
  value: number,
  trial?: Page,
  y?: number,
): Record<string, number> {
  const { pair, low, high } = request;
  const plan = prepareCrossover(
    page,
    pair.filter((d) => d !== "trial"),
    request,
    trial,
  );
  if (
    !pair.includes(id) ||
    !Number.isFinite(value) ||
    value < low ||
    value > high ||
    (plan.second
      ? y === undefined ||
        !plan.values.includes(value) ||
        !plan.second.values.includes(y)
      : y !== undefined)
  )
    throw Error("Choose a design and value from this crossover.");
  // Reuse the normal scenario validation for a live trial as well. Changing
  // model connections cannot be represented by a set of scalar assignments.
  let source = page;
  if (id === "trial") {
    const context = trial!.contexts.find((c) => c.id === trial!.active)!;
    source = { ...page, contexts: [...page.contexts, { ...context, id }] };
  }
  const values = Object.fromEntries(
    candidatePoint(source, id).map((p) => [p.input, p.value]),
  );
  Object.assign(values, plan.assignments(value, y));
  const replay = project(
    previewValues(
      page,
      Object.entries(values).map(([input, value]) => ({ input, value })),
    ),
  );
  for (const [key, expected] of Object.entries(values)) {
    if (responseQuantity(replay, key)?.value !== expected)
      throw Error(
        "The worksheet cannot reproduce this input at the sampled precision.",
      );
  }
  return values;
}
