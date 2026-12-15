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

// Bounded direct search on a normalized box. Every proposal is a single
// replayable design, scored across all baseline, draw and endpoint cases.
export function robustSearch(
  page: Page,
  request: RobustSearchRequest,
  trial?: Page,
) {
  if (
    !request ||
    !Array.isArray(request.inputs) ||
    !request.inputs.length ||
    typeof request.from !== "string"
  )
    throw Error("Choose a design and at least one adjustable input.");
  const { from, inputs, ...test } = request;
  const plan = prepareRobustness(page, test, 1);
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
  ): Point | undefined {
    const proposed = x.map((t, i) => ({
      input: inputs[i].input,
      value:
        restore && restore.index !== i
          ? restore.point.values[i].value
          : axes[i].display(t),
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
    for (const [i, { input, low, high }] of inputs.entries()) {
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
      actual.push((value - low) / (high - low));
      values.push({ input, value, text: current.texts[input] });
    }
    const key = JSON.stringify(values.map((v) => v.value));
    const cached = measured.get(key);
    if (cached) return cached;
    if (designs >= limit) return;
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
  return immutable({
    baseline: initial.score,
    options: results,
    evaluations: designs * plan.perDesign,
    designs,
    inputs: axes.map((a) => a.info),
    objective: plan.objective,
  });
}
