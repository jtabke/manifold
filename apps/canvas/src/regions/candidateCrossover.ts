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

export type CrossoverRequest = {
  plot: string;
  caseIndex: number | "all";
  pair: [string, string];
  output: string;
  outputUnit?: string;
  mode: "min" | "max";
  input: string;
  low: number;
  high: number;
  unit: string;
  samples: number;
  target?: number;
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

/** Compare fixed designs at the same absolute input. Saved case overrides
 * apply last, even when they fix the entire axis. No optimizer or other
 * worksheet input moves. Checks, target and objective rank are independent. */
export function prepareCrossover(
  page: Page,
  ids: readonly string[],
  request: CrossoverRequest,
  trial?: Page,
) {
  if (
    !request ||
    typeof request !== "object" ||
    Array.isArray(request) ||
    Object.keys(request).some(
      (k) =>
        ![
          "plot",
          "caseIndex",
          "pair",
          "output",
          "outputUnit",
          "mode",
          "input",
          "low",
          "high",
          "unit",
          "samples",
          "target",
        ].includes(k),
    )
  )
    throw Error("Choose a crossover study and its settings.");
  const {
    plot,
    caseIndex,
    pair,
    output,
    mode,
    input,
    low,
    high,
    unit,
    samples,
    target,
  } = request;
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
  if (!Number.isInteger(samples) || samples < 2 || samples > limit)
    throw Error(`Choose 2–${limit} whole samples for this crossover.`);
  const driver = inputs.find((a) => a.input === input);
  if (!driver)
    throw Error(
      "Choose an unlocked input upstream of the output or study checks.",
    );
  if (driver.unit !== unit)
    throw Error("Use the worksheet input's authored unit.");
  const authored = worksheetInputUnit(
    p.statements.get(input),
    responseQuantity(p, input)!,
  );
  if (
    !validBounds(low, high) ||
    !validBounds(authored.toBase(low), authored.toBase(high))
  )
    throw Error("Set finite increasing bounds for this crossover.");

  const grid = { id: input, low, high, steps: samples };
  const values = Array.from({ length: samples }, (_, i) => coordinate(grid, i));
  const toBase = (value: number) =>
    value === driver.current
      ? responseQuantity(p, input)!.value
      : authored.toBase(value);
  for (let i = 1; i < values.length; i++) {
    if (!(toBase(values[i]) > toBase(values[i - 1])))
      throw Error("Use bounds with enough precision for distinct samples.");
  }
  const overrides = cases
    .filter((c) => Object.hasOwn(c.inputs, input))
    .map((c) => c.name);
  const varied = new Set([
    input,
    ...cases.flatMap((c) => Object.keys(c.inputs)),
  ]);
  const evaluators = designs.map(({ id, label }) => {
    const design = id === "trial" ? trial! : scenarioPage(page, id);
    const candidate = project(design);
    for (const key of varied) {
      if (
        candidate.kinds[key] !== "quantity" ||
        candidate.statements.get(key)?.name !== p.statements.get(key)?.name ||
        !sameResponseUnits(
          responseQuantity(candidate, key),
          responseQuantity(p, key),
        )
      )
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
    return (base: number): CrossoverReading => {
      let pass: boolean | null = true,
        issue: string | undefined;
      let worst: number | undefined,
        caseName = "";
      let missing: CrossoverReading | undefined;
      for (const c of cases) {
        const result = solve({ [input]: base, ...c.inputs }, c.name);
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

  const sample = (value: number): CrossoverPoint => {
    const base = toBase(value);
    const readings = evaluators.map((read) => read(base));
    const [a, b] = readings.map((r) => r.value);
    const leader =
      a === null || b === null || a === b
        ? null
        : (mode === "max" ? a > b : a < b)
          ? 0
          : 1;
    return { value, readings, leader };
  };
  return {
    input: { label: driver.label, unit },
    output: axis,
    designs,
    overrides,
    values,
    toBase,
    sample,
    limit,
    cases: cases.length,
  };
}

export function candidateCrossover(
  page: Page,
  ids: readonly string[],
  request: CrossoverRequest,
  trial?: Page,
): CrossoverResult {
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
  const points = values.map(sample);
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
): Record<string, number> {
  const { input, pair, low, high } = request;
  const { toBase } = prepareCrossover(
    page,
    pair.filter((d) => d !== "trial"),
    request,
    trial,
  );
  if (
    !pair.includes(id) ||
    !Number.isFinite(value) ||
    value < low ||
    value > high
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
  values[input] = toBase(value);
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
