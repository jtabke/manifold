import { immutable } from "../notebook/immutable.ts";
import { candidatePoint } from "./candidateDesigns.ts";
import {
  prepareRobustness,
  type RobustnessRequest,
} from "./candidateRobustness.ts";
import { MAX_DESIGN_CHECKS, MAX_DESIGN_EVALUATIONS } from "./designSpace.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { canVaryInput, previewValues, proposeValue } from "./exploration.ts";
import { validBounds } from "./plotView.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";

export type RobustSearchRequest = RobustnessRequest & {
  from: string;
  inputs: { input: string; low: number; high: number; unit?: string }[];
};
type Value = { input: string; value: number; text: string };
type Plan = ReturnType<typeof prepareRobustness>;
type Reading = ReturnType<Plan["evaluate"]>;
type Assignment = { input: string; value: number };

function source(page: Page, from: string, trial?: Page) {
  if (from === "trial") {
    if (!trial) throw Error("Start a live trial before searching it.");
    return trial;
  }
  return scenarioPage(page, from);
}

// Both a saved design and a trial can differ from the active worksheet in
// inputs that are not part of the search. Preserve those assignments on Try.
function heldInputs(page: Page, design: Page, from: string, free: Set<string>) {
  if (from !== "trial")
    return candidatePoint(page, from).filter((a) => !free.has(a.input));
  const p = project(page),
    t = project(design);
  return page.regions.flatMap(({ id }) => {
    if (free.has(id) || p.texts[id] === t.texts[id]) return [];
    const q = responseQuantity(t, id);
    if (
      !q ||
      !canVaryInput(page, p, id) ||
      !sameResponseUnits(responseQuantity(p, id), q)
    )
      throw Error("The trial changed. Review its assignments again.");
    return [{ input: id, value: q.value }];
  });
}

function toBase(page: Page, a: { input: string; value: number }) {
  const { input, value } = a;
  const p = project(page);
  const q = responseQuantity(p, input);
  if (!q || !canVaryInput(page, p, input))
    throw Error("Choose an editable design input.");
  const unit = worksheetInputUnit(p.statements.get(input), q);
  return {
    input,
    value: value === unit.fromBase(q.value) ? q.value : unit.toBase(value),
  };
}

export function robustTrial(
  page: Page,
  request: RobustSearchRequest,
  option: { values: Value[] },
  trial?: Page,
): Assignment[] {
  const design = source(page, request.from, trial);
  if (
    request.inputs.length !== option.values.length ||
    request.inputs.some((a, i) => a.input !== option.values[i].input)
  )
    throw Error("Review the search inputs before trying this option.");
  const fixed = heldInputs(
    page,
    design,
    request.from,
    new Set(request.inputs.map((a) => a.input)),
  );
  const assignments = [...option.values.map((a) => toBase(page, a)), ...fixed];
  const replay = project(previewValues(page, assignments));
  if (option.values.some((a) => a.text !== replay.texts[a.input]))
    throw Error("The design changed. Review the input assignments again.");
  return assignments;
}

function score(plan: Plan, request: RobustSearchRequest, reading: Reading) {
  const { baseline, worst, corners, passed, failed, unresolved } =
    reading.summary;
  const baselineCase = reading.summary.cases.find(
    (c) => c.caseIndex === baseline.caseIndex,
  );
  const readings = [
    ...(baseline.value !== null && baselineCase
      ? [
          {
            kind: "baseline" as const,
            index: 0,
            caseIndex: baselineCase.caseIndex,
            name: baselineCase.name,
            value: baseline.value,
            deviations: [] as Assignment[],
          },
        ]
      : []),
    ...(worst ? [{ kind: "draw" as const, index: worst.draw, ...worst }] : []),
    ...(corners?.worst ? [{ kind: "corner" as const, ...corners.worst }] : []),
  ];
  const limiting = readings.sort(
    (a, b) => plan.severity(b.value) - plan.severity(a.value),
  )[0];
  const value = reading.incomplete ? null : (limiting?.value ?? null);
  const delta =
    value !== null && request.target
      ? plan.severity(value) - plan.severity(request.target.value)
      : null;
  const matched =
    baseline.pass === true &&
    passed === request.samples &&
    (!corners || (!corners.failed && !corners.unresolved));
  return {
    matched,
    baseline,
    passed,
    failed,
    unresolved,
    worst: value,
    shortfall:
      delta !== null && Number.isFinite(delta) ? Math.max(0, delta) : null,
    ...(corners
      ? {
          corners: {
            passed: corners.passed,
            failed: corners.failed,
            unresolved: corners.unresolved,
          },
        }
      : {}),
    ...(value !== null ? { limiting } : {}),
  };
}

type Point = {
  x: number[];
  values: Value[];
  movement: number;
  score: ReturnType<typeof score>;
  loss: number;
  violations: number;
  checks: number;
};
function quality(a: Point, b: Point) {
  return (
    Number(b.score.matched) - Number(a.score.matched) ||
    Number(a.score.worst === null) - Number(b.score.worst === null) ||
    a.violations - b.violations ||
    a.checks - b.checks ||
    a.loss - b.loss
  );
}
const compare = (a: Point, b: Point) =>
  quality(a, b) || a.movement - b.movement;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

// Validate saved search settings without spending the search budget.
export function prepareRobustSearch(
  page: Page,
  request: RobustSearchRequest,
  trial?: Page,
  designCount = 1,
) {
  if (
    !request ||
    !Array.isArray(request.inputs) ||
    !request.inputs.length ||
    typeof request.from !== "string"
  )
    throw Error("Choose a design and at least one adjustable input.");
  const { from, inputs, ...test } = request;
  const plan = prepareRobustness(page, test, designCount);
  const design = source(page, from, trial);
  const p = project(page),
    original = project(design);
  const free = new Set<string>();
  const axes = inputs.map((a) => {
    if (
      !a ||
      Object.keys(a).some((k) => !["input", "low", "high", "unit"].includes(k))
    )
      throw Error("Choose a valid design input range.");
    const { input, low, high } = a;
    const axis = plan.axes.find((v) => v.id === input);
    const q = responseQuantity(p, input),
      other = responseQuantity(original, input);
    if (
      !axis ||
      free.has(input) ||
      !q ||
      !other ||
      !sameResponseUnits(q, other) ||
      !canVaryInput(design, original, input)
    )
      throw Error(
        "Choose distinct editable design inputs outside the study constants.",
      );
    free.add(input);
    const unit = worksheetInputUnit(p.statements.get(input), q);
    if (a.unit !== undefined && a.unit !== unit.label)
      throw Error("Use the authored unit for " + axis.name + ".");
    const current = unit.fromBase(other.value);
    const position = (current - low) / (high - low);
    if (
      !validBounds(low, high) ||
      !validBounds(unit.toBase(low), unit.toBase(high)) ||
      !Number.isFinite(position)
    )
      throw Error(
        "Choose finite increasing design bounds for " + axis.name + ".",
      );
    const label = page.regions.find((r) => r.id === input)?.label || axis.name;
    const display = (x: number) =>
      x === position
        ? current
        : x === 0
          ? low
          : x === 1
            ? high
            : low + x * (high - low);
    return {
      info: { input, low, high, unit: unit.label, current, label },
      position,
      unit,
      display,
    };
  });
  const fixed = heldInputs(page, design, from, free);
  const held = project(previewValues(page, fixed));
  if (
    fixed.some(
      ({ input, value }) => responseQuantity(held, input)?.value !== value,
    )
  )
    throw Error(
      "The held assignments cannot be replayed exactly in the working units.",
    );
  // Cap total worksheet and check work independently, including explanations.
  const limit = Math.min(
    256,
    Math.floor(
      Math.min(
        MAX_DESIGN_EVALUATIONS * 10,
        (MAX_DESIGN_CHECKS * 10) /
          Math.max(1, plan.checks, axes.length, request.ranges.length),
      ) / plan.perDesign,
    ),
  );
  if (limit < 4)
    throw Error("Reduce cases, inputs or draws to fit the search budget.");
  return { plan, design, axes, fixed, test, limit };
}

// Bounded direct search on a normalized box. Every proposal is a single
// replayable design, scored across all baseline, draw and endpoint cases.
function runSearch(page: Page, request: RobustSearchRequest, trial?: Page) {
  const { plan, design, axes, fixed, test, limit } = prepareRobustSearch(
    page,
    request,
    trial,
  );
  const { from, inputs } = request;
  const reserve = Math.min(axes.length * 3, Math.floor(limit / 4));
  const start = axes.map((a) => a.position);
  const center = start.map(clamp);
  const inBounds = start.every((v, i) => v === center[i]);
  const measured = new Map<string, Point>();
  const proposals = new Set<string>();
  let designs = 0;
  function measure(
    x: number[],
    originalPoint = false,
    restore?: { point: Point; index: number },
    bounds = inputs,
  ): Point | undefined {
    const proposed = x.map((t, i) => ({
      input: inputs[i].input,
      value:
        restore && restore.index !== i
          ? restore.point.values[i].value
          : bounds === inputs
            ? axes[i].display(t)
            : Math.max(
                bounds[i].low,
                Math.min(bounds[i].high, axes[i].display(t)),
              ),
    }));
    const next = originalPoint
      ? design
      : previewValues(page, [
          ...proposed.map((a) => toBase(page, a)),
          ...fixed,
        ]);
    const current = project(next);
    const values: Value[] = [];
    const actual: number[] = [];
    for (const [i, { input, low, high }] of bounds.entries()) {
      const q = responseQuantity(current, input);
      if (!q) return;
      const value = axes[i].unit.fromBase(q.value);
      if (!originalPoint) {
        if (
          !Number.isFinite(value) ||
          (restore?.index !== i && (value < low || value > high))
        )
          return;
        const text = proposeValue(
          page,
          input,
          toBase(page, { input, value }).value,
        ).text;
        if (text !== current.texts[input]) return;
      }
      actual.push((value - inputs[i].low) / (inputs[i].high - inputs[i].low));
      values.push({ input, value, text: current.texts[input] });
    }
    const key = JSON.stringify(values.map((v) => v.value));
    const cached = measured.get(key);
    if (cached) return cached;
    if (designs >= (bounds === inputs ? limit : limit * 2)) return;
    const reading = plan.evaluate(next, from, false);
    ++designs;
    const outcome = score(plan, request, reading);
    const movement = Math.hypot(...actual.map((n, i) => n - start[i]));
    const point = {
      x: actual,
      values,
      movement,
      score: outcome,
      loss: outcome.worst === null ? Infinity : plan.severity(outcome.worst),
      violations: reading.maxViolation,
      checks: reading.missedChecks,
    };
    measured.set(key, point);
    return point;
  }
  const initial = measure(start, true);
  if (!initial) throw Error("Review the starting design.");
  const options = new Set<Point>();
  let best: Point | undefined;
  const budget = limit - reserve;
  const visit = (x: number[]) => {
    if (designs >= budget) return;
    const bounded = x.map(clamp),
      key = JSON.stringify(bounded);
    if (proposals.has(key)) return;
    proposals.add(key);
    const point = measure(bounded);
    if (!point) return;
    if (point !== initial) options.add(point);
    if (!best || compare(point, best) < 0) best = point;
  };
  const vary = (x: number[], i: number, t: number) =>
    x.map((v, j) => (i === j ? t : v));
  visit(center);
  for (const v of [0.5, 1, 0]) visit(center.map(() => v));
  for (let i = 0; i < axes.length && designs < budget; i++) {
    visit(vary(center, i, 0));
    visit(vary(center, i, 1));
  }
  // Include mixed boundaries for interactions where changing one input alone
  // cannot improve the worst reading. Larger dimensions use dispersed starts.
  for (let k = 0; k < Math.min(16, 2 ** axes.length) && designs < budget; k++)
    visit(
      center.map((_, i) =>
        axes.length <= 4
          ? (k >> i) & 1
          : ((k + 1) * (i + 1) * 0.6180339887498949) % 1,
      ),
    );
  // A design with several active limits can stall coordinate search when the
  // first axis is constrained by the others. Probe edge interiors too.
  for (const edge of [1, 0]) {
    const x = center.map(() => edge);
    for (const v of [0.5, 0.25, 0.75, 0.625, 0.375, 0.875, 0.125]) {
      for (let j = 0; j < x.length && designs < budget * 0.25; j++)
        visit(vary(x, j, v));
    }
  }
  function refine() {
    if (!best) return;
    for (let step = 0.25; step >= 1e-7 && designs < budget * 0.8; ) {
      const before: Point = best;
      for (let i = 0; i < axes.length && designs < budget * 0.8; i++) {
        const x = best.x;
        visit(vary(x, i, x[i] - step));
        visit(vary(x, i, x[i] + step));
      }
      if (quality(best, before) >= 0) step /= 2;
    }
  }
  refine();
  // Search along the path back to the starting design for cheaper compromises.
  if (best) {
    const end: Point = best;
    for (let i = 1; i <= 12 && designs < budget; i++)
      visit(center.map((v, j) => v + ((end.x[j] - v) * i) / 13));
    if (end.score.matched && !initial.score.matched) {
      let low = 0,
        high = 1;
      for (let i = 0; i < 16 && designs < budget; i++) {
        const mid = (low + high) / 2;
        const point = measure(center.map((v, j) => v + (end.x[j] - v) * mid));
        if (!point) break;
        options.add(point);
        if (point.score.matched) high = mid;
        else low = mid;
      }
    }
  }
  // Retain the best result for each effort frontier. Never advertise a
  // numerical miss as feasible, or a finite search as a global certificate.
  const selectOptions = () => {
    let distance = Infinity;
    const points = [...options];
    const passing = points.some((a) => a.score.matched);
    const frontier = points.sort(compare).filter((a) => {
      if (
        a.score.worst === null ||
        (passing && !a.score.matched) ||
        a.movement >= distance ||
        (inBounds && quality(a, initial) >= 0)
      )
        return false;
      distance = a.movement;
      return true;
    });
    // Space representative compromises by distance rather than point count.
    // Many search steps cluster in a tiny neighborhood around the optimum.
    function middle() {
      const midpoint = (frontier[0].movement + frontier.at(-1)!.movement) / 2;
      return frontier
        .slice(1, -1)
        .reduce((a, b) =>
          Math.abs(a.movement - midpoint) <= Math.abs(b.movement - midpoint)
            ? a
            : b,
        );
    }
    return frontier.length <= 3
      ? frontier
      : [frontier[0], middle(), frontier.at(-1)!];
  };
  // Restoring one input can itself produce a better, simpler design. Feed
  // these trials back into the frontier until every displayed option has
  // been reviewed. Restorations outside the box are explanatory only.
  function explain(point: Point) {
    return point.values.flatMap(({ input }, j) => {
      if (point.x[j] === start[j]) return [];
      const restored = measure(vary(point.x, j, start[j]), false, {
        point,
        index: j,
      });
      if (!restored) return [];
      if (restored !== initial && restored.x.every((v) => v === clamp(v)))
        options.add(restored);
      const { matched, worst } = restored.score;
      return [{ input, matched, worst }];
    });
  }
  const explanations = new Map<Point, ReturnType<typeof explain>>();
  let choices = selectOptions();
  while (choices.some((point) => !explanations.has(point))) {
    for (const point of choices)
      if (!explanations.has(point)) explanations.set(point, explain(point));
    choices = selectOptions();
  }
  const results = choices.map((point) => ({
    ...point.score,
    values: point.values,
    movement: point.movement,
    contributions: explanations.get(point)!,
  }));
  const result = immutable({
    baseline: initial.score,
    options: results,
    evaluations: designs * plan.perDesign,
    designs,
    inputs: axes.map((a) => a.info),
    objective: plan.objective,
  });
  return {
    result,
    plan,
    test,
    limit,
    reference: choices[0] ?? (inBounds ? initial : best),
    axes,
    probe: (x: number[], bounds: typeof inputs) =>
      measure(x, false, undefined, bounds),
    count: () => designs,
  };
}

export function robustSearch(
  page: Page,
  request: RobustSearchRequest,
  trial?: Page,
) {
  return runSearch(page, request, trial).result;
}

export type AssumptionRequest = RobustSearchRequest & { expansion: number };
type Measurement = {
  input: string;
  low: number;
  high: number;
  scale: number | null;
  worst: number | null;
  matched: boolean;
};

function proposal(point: Point) {
  return {
    ...point.score,
    values: point.values,
  };
}

type Side = "low" | "high";
type Alternative = ReturnType<typeof proposal> & {
  input: string;
  side: Side;
  before: number;
  after: number;
};

type Budget = { remaining: number; partial: boolean };
type Search = ReturnType<typeof runSearch>;
function measureRanges(
  page: Page,
  base: RobustSearchRequest,
  run: Search,
  reference: ReturnType<typeof proposal>,
  fixed: Page,
  budget: Budget,
) {
  const { test } = run;
  let retests = 0;
  const measurements: Measurement[] = [];
  const { matched } = reference;
  // Keep a nonzero width so each measured pair can be replayed as a normal
  // deviation range. A failed numerical solve is never a pass/fail reversal.
  const endpoint = matched ? 2 : 1 / 1024;
  function rescale(i: number, scale: number): Measurement | undefined {
    if (!budget.remaining) {
      budget.partial = true;
      return;
    }
    budget.remaining--;
    const range = test.ranges[i];
    const low = range.low * scale,
      high = range.high * scale;
    const ranges = test.ranges.map((r, j) =>
      j === i ? { ...r, low, high } : r,
    );
    try {
      const changed = prepareRobustness(page, { ...test, ranges }, 1);
      const reading = changed.evaluate(fixed, base.from, false);
      retests++;
      const outcome = score(changed, base, reading);
      const flip =
        reference.worst !== null &&
        outcome.worst !== null &&
        outcome.matched !== matched;
      return {
        input: range.input,
        low,
        high,
        scale: flip ? scale : null,
        worst: outcome.worst,
        matched: outcome.matched,
      };
    } catch {
      budget.partial = true;
      return;
    }
  }
  // Cover all inputs before spending the rest of the budget on precision.
  const tested = test.ranges.map((_, i) => rescale(i, endpoint));
  for (const [i, initial] of tested.entries()) {
    if (!initial) continue;
    // A midpoint can flip the verdict even when the outer probe is
    // unresolved or a response turns back before reaching the endpoint.
    let row = initial;
    let near = 1;
    const middle = rescale(i, matched ? 1.5 : 0.5);
    if (middle?.scale) row = middle;
    else if (middle && middle.worst !== null) near = matched ? 1.5 : 0.5;
    for (let j = 0; j < 10 && row.scale !== null; j++) {
      const mid = (near + row.scale) / 2;
      const next = rescale(i, mid);
      if (!next || next.worst === null) break;
      if (next.scale === null) near = mid;
      else row = next;
    }
    measurements.push(row);
  }
  const distance = (row: Measurement) =>
    row.scale === null ? Infinity : Math.abs(1 - row.scale);
  measurements.sort((a, b) => distance(a) - distance(b));

  return { measurements, retests };
}

function relaxBounds(
  run: Search,
  inputs: RobustSearchRequest["inputs"],
  expansion: number,
  anchor: Point,
  budget: Budget,
  alternatives: Alternative[],
): Point | undefined {
  const reserve = Math.min(
    Math.floor(budget.remaining / 2),
    2 * run.test.ranges.length + 10,
  );
  const faces = inputs.flatMap((a, i) =>
    (["low", "high"] as const).map((side) => ({ a, i, side })),
  );
  for (const [k, { a, i, side }] of faces.entries()) {
    const sign = side === "high" ? 1 : -1;
    const before = a[side];
    const edge = before + sign * expansion * (a.high - a.low);
    if (
      !Number.isFinite(edge) ||
      !Number.isFinite(run.axes[i].unit.toBase(edge)) ||
      edge === before
    )
      throw Error(
        "Choose an expansion within the numeric range of the worksheet.",
      );
    const bounds = inputs.map((v, j) => (j === i ? { ...a, [side]: edge } : v));
    const bound = side === "high" ? 1 : 0;
    const start = anchor.x.map((x, j) =>
      j === i ? bound + sign * expansion : x,
    );
    let allowance = Math.floor(
      (budget.remaining - reserve) / (faces.length - k),
    );
    if (allowance < 4) budget.partial = true;
    if (!allowance) continue;
    function visit(x: number[]) {
      if (!budget.remaining || !allowance) return;
      budget.remaining--;
      allowance--;
      try {
        return run.probe(x, bounds);
      } catch {
        budget.partial = true;
        return;
      }
    }
    const vary = (x: number[], j: number, t: number) =>
      x.map((v, n) => (n === j ? t : v));
    let best: Point | undefined;
    let previous: Point | undefined;
    function consider(x: number[], release = false) {
      const next = visit(x);
      if (
        next &&
        (!best ||
          quality(next, best) < 0 ||
          (release && quality(next, best) === 0))
      ) {
        previous = best;
        best = next;
      }
    }
    // Move one face at a time. First release other active constraints by
    // trying the endpoints of the *original* bounds, then retune locally.
    consider(start);
    // A tied endpoint can reveal an improvement masked by a second
    // constraint at the starting point. Prefer it during this pass.
    for (const b of [1, 0]) {
      if (best?.score.matched) break;
      for (
        let j = 0;
        j < inputs.length && allowance && !best?.score.matched;
        j++
      )
        if (j !== i) consider(vary(start, j, b), true);
      if (inputs.length > 2 && !best?.score.matched)
        consider(start.map((v, j) => (j === i ? v : b)));
    }
    for (const step of [0.5, 0.25, 0.125]) {
      if (best?.score.matched) break;
      consider(vary(start, i, bound + sign * expansion * step));
    }
    for (
      let step = 1 / 16;
      step > 1e-6 && allowance && best && !best.score.matched;
      step /= 2
    ) {
      for (
        let j = 0;
        j < inputs.length && allowance && !best.score.matched;
        j++
      ) {
        if (j === i) {
          if (inputs.length === 1) {
            for (const direction of [-1, 1]) {
              const fraction = clamp(
                ((best.x[i] - bound) * sign) / expansion + direction * step,
              );
              if (fraction > 0)
                consider(vary(best.x, i, bound + sign * expansion * fraction));
              if (best.score.matched) break;
            }
          }
          continue;
        }
        for (const direction of [-1, 1]) {
          const v = clamp(best.x[j] + direction * step);
          if (v !== best.x[j]) consider(vary(best.x, j, v));
          if (best.score.matched) break;
        }
      }
    }
    if (!best) {
      budget.partial = true;
      continue;
    }
    if (!best.score.matched) continue;
    let passing: Point = best;
    // Return toward the nearest failed design on this face before shrinking
    // the extension. This can recover a tightly coupled mass/energy trade.
    if (previous && previous.x[i] === passing.x[i]) {
      let miss: Point = previous;
      for (let j = 0; j < 12 && allowance > 12; j++) {
        const mid = visit(passing.x.map((v, n) => (v + miss.x[n]) / 2));
        if (!mid) break;
        if (mid.score.matched) passing = mid;
        else miss = mid;
      }
    }
    if (!allowance) {
      budget.partial = true;
      continue;
    }
    const inside = visit(vary(passing.x, i, bound));
    if (!inside) {
      budget.partial = true;
      continue;
    }
    if (inside.score.matched) return inside;
    let near = bound;
    for (let j = 0; j < 14 && allowance; j++) {
      const mid = (near + passing.x[i]) / 2;
      const next = visit(vary(passing.x, i, mid));
      if (!next) break;
      if (next.score.matched) passing = next;
      else near = mid;
    }
    const after = passing.values[i].value;
    if ((after - before) * sign > 0)
      alternatives.push({
        ...proposal(passing),
        input: a.input,
        side,
        before,
        after,
      });
  }
  const fraction = (item: Alternative) => {
    const a = inputs.find((a) => a.input === item.input)!;
    return Math.abs(item.after - item.before) / (a.high - a.low);
  };
  alternatives.sort((a, b) => fraction(a) - fraction(b));
}
/** Test one change to a nominal bound or a deviation range at a time.
 * Requirements and case overrides are never changed. Each probe repeats the
 * entire draw and endpoint plan. The follow-up gets one further search budget. */
export function discoverAssumptions(
  page: Page,
  request: AssumptionRequest,
  trial?: Page,
) {
  if (!(request?.expansion > 0) || !Number.isFinite(request.expansion))
    throw Error(
      "Enter a positive finite fraction of the design range to explore.",
    );
  const { expansion, ...base } = request;
  const run = runSearch(page, base, trial);
  const { result, plan, limit } = run;
  let anchor = run.reference;
  if (!anchor)
    throw Error("No design in the specified bounds could be evaluated.");

  const budget = { remaining: limit, partial: false };
  const alternatives: Alternative[] = [];
  if (!anchor.score.matched) {
    const inside = relaxBounds(
      run,
      base.inputs,
      expansion,
      anchor,
      budget,
      alternatives,
    );
    if (inside) {
      // Retuning may find a pass in the original box. Report that design
      // instead and diagnose its own margins, without any bound changes.
      anchor = inside;
      alternatives.length = 0;
    }
  }
  const reference = proposal(anchor);
  // The starting point may have been authored in different units. Replay
  // exact values using the active worksheet's input text format.
  reference.values = anchor.values.map((v) => ({
    ...v,
    text: proposeValue(page, v.input, toBase(page, v).value).text,
  }));
  const fixed = previewValues(page, robustTrial(page, base, reference, trial));
  const projection = project(fixed);
  for (const [i, v] of reference.values.entries()) {
    const q = responseQuantity(projection, v.input);
    if (!q || run.axes[i].unit.fromBase(q.value) !== v.value)
      throw Error(
        "The reference design cannot be replayed in the working units.",
      );
  }
  const { measurements, retests } = measureRanges(
    page,
    base,
    run,
    reference,
    fixed,
    budget,
  );
  const designs = run.count() + retests;
  return immutable({
    objective: result.objective,
    inputs: result.inputs,
    designs,
    evaluations: designs * plan.perDesign,
    reference,
    alternatives,
    measurements,
    partial: budget.partial,
  });
}
