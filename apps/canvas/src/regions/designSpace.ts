/** Bounded synchronous worksheet preview. Only the setup is durable. */
import { immutable } from "../notebook/immutable.ts";
import { calculate, type Quantity, type Solved } from "../notebook/math.ts";
import type { DesignStressResult, Variation } from "./designStress.ts";
import type { Page } from "./document.ts";
import { designFrontier } from "./designPareto.ts";
import { proposeValue } from "./exploration.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";
import {
  baseUnit,
  coordinate,
  validateProblemDefinition,
  validateDesignSpace,
  type DesignSpace,
} from "./designSpaceInputs.ts";
export {
  MAX_DESIGN_EVALUATIONS,
  MAX_DESIGN_CHECKS,
  designSpaceOptions,
  designSpaceDimensions,
  validateDesignSpace,
  type DesignSpace,
} from "./designSpaceInputs.ts";

export type DesignCheck = {
  variation?: Variation;
  relation?: string;
  id: string;
  pass: boolean | null;
  actual: number | null;
  bound: number | null;
  margin: number | null;
  boundary?: string;
  unit: string;
  error?: string;
};
export type DesignCaseResult = {
  goalVariations?: Variation[];
  name: string;
  value: number | null;
  values: (number | null)[];
  pass: boolean | null;
  diverged?: boolean;
  checks: DesignCheck[];
  error?: string;
};
export type DesignPoint = {
  stress?: DesignStressResult;
  index: number;
  inputs: Record<string, number>;
  value: number | null;
  pass: boolean | null;
  diverged?: boolean;
  score: number | null;
  worstCase: number | null;
  scores: (number | null)[];
  worstCases: (number | null)[];
  cases: DesignCaseResult[];
};

// Compare a single requirement in its own units. A missing margin in any
// case prevents us from claiming a known minimum across the whole study.
export function designCheckAt(
  point: DesignPoint,
  trial: number,
  id: string,
): DesignCheck | undefined {
  if (trial !== -1) return point.cases[trial]?.checks.find((c) => c.id === id);
  let worst: DesignCheck | undefined;
  for (const c of point.cases) {
    const check = c.checks.find((r) => r.id === id);
    if (!check || check.margin === null || check.pass === null) return check;
    if (!worst || check.margin < worst.margin!) worst = check;
  }
  return worst;
}

type Overrides = Record<string, Quantity>;
type Variable = DesignSpace["variables"][number];

// Evaluate the quantity that can actually be kept as a design. The worksheet's
// typed assignment can round during unit conversion or legacy formatting.
export function designCoordinate(
  page: Page,
  p: Projection,
  v: Variable,
  target: number,
) {
  const { id } = v;
  const s = p.statements.get(id)!;
  const q = responseQuantity(p, id)!;
  const parse = (text: string) =>
    calculate([
      { id, x: 0, y: 0, text, mathVersion: s.mathVersion },
    ]).values.get(s.name);
  let text = proposeValue(page, id, target).text;
  let parsed = parse(text);
  // Converting an inclusive endpoint to e.g. inches and back may land
  // one ULP outside the domain. Retry just inside, never relax the bounds.
  if (parsed && (parsed.value < v.low || parsed.value > v.high)) {
    const step = Math.max(Number.MIN_VALUE, Math.abs(target) * Number.EPSILON);
    text = proposeValue(
      page,
      id,
      target + (parsed.value < v.low ? step : -step),
    ).text;
    parsed = parse(text);
  }
  // Decimal input scales can need another conversion before the typed
  // assignment is stable. Keep only a verified, reproducible coordinate.
  for (let j = 0; parsed && j < 4; j++) {
    const saved = proposeValue(page, id, parsed.value).text;
    if (saved === text) break;
    text = saved;
    parsed = parse(text);
  }
  if (
    !parsed ||
    !sameResponseUnits(parsed, q) ||
    !Number.isFinite(parsed.value) ||
    parsed.value < v.low ||
    parsed.value > v.high ||
    proposeValue(page, id, parsed.value).text !== text
  )
    return undefined;
  return parsed;
}

function axis(page: Page, p: Projection, v: Variable) {
  const { id } = v;
  const ticks: Quantity[] = [];
  for (let i = 0; i < v.steps; i++) {
    const parsed = designCoordinate(page, p, v, coordinate(v, i));
    if (!parsed || (i > 0 && parsed.value <= ticks[i - 1].value))
      throw Error(
        `The steps for ${p.statements.get(id)!.name} cannot be saved precisely in its unit. Review the bounds or sample count.`,
      );
    ticks.push(parsed);
  }
  return { id, ticks };
}

// Overrides are read directly during solving and may be absent from values.
function read(q: Overrides, result: Solved, name: string) {
  return Object.hasOwn(q, name) ? q[name] : result.values.get(name);
}
function checkResult(
  id: string,
  overrides: Overrides,
  result: Solved,
): DesignCheck {
  const check = result.constraints.get(id);
  const actual = check && read(overrides, result, check.statement.name);
  if (!check || !actual) {
    return {
      id,
      pass: null,
      actual: null,
      bound: null,
      margin: null,
      unit: "",
      error: result.errors.get(id) ?? "Requirement is unavailable.",
    };
  }
  const bound = check.bound.value;
  const margin = check.statement.relation.startsWith("<")
    ? bound - actual.value
    : actual.value - bound;
  return {
    id,
    pass: check.pass,
    relation: check.statement.relation,
    ...(check.boundary ? { boundary: check.boundary } : {}),
    actual: actual.value,
    bound,
    margin: Number.isFinite(margin) ? margin : null,
    unit: baseUnit(actual),
  };
}

function verdict(values: { pass: boolean | null }[], unavailable = false) {
  if (values.some((v) => v.pass === false)) return false;
  return unavailable || values.some((v) => v.pass === null) ? null : true;
}

/** Compile all goals and checks together. The caller supplies a validated
 * search and one complete set of worksheet input overrides in base units. */
export function createDesignSolver(
  page: Page,
  space: DesignSpace,
  // An exact candidate can have an unresolved nominal objective that becomes
  // evaluable under a case. Its expected units come from the working design.
  reference?: Projection,
) {
  const p = project(page);
  const expected = reference ?? p;
  const outputs = [space.objective, ...(space.objectives ?? [])].map(
    (goal) => ({
      ...goal,
      name: expected.statements.get(goal.id)!.name,
      expected: responseQuantity(expected, goal.id)!,
    }),
  );
  const sweptIds = new Set(space.variables.map((v) => v.id));
  // Try compiling a zero-allocation Float64 bytecode kernel first (~50-200x faster).
  // Falls back seamlessly to the reference AST evaluator for unsupported ops or
  // when an observer callback inspects arbitrary intermediate quantities.
  const kernel = !reference
    ? compileDagKernel(
        page,
        outputs.map((o) => o.id),
        space.requirements,
        sweptIds,
        p,
      )
    : null;
  const outputRegs = kernel
    ? outputs.map((o) => kernel.regById.get(o.id)!)
    : [];
  const reqById = kernel
    ? new Map(kernel.requirements.map((r) => [r.id, r]))
    : null;

  const closures = compileSizingClosures(page, p, sweptIds);
  let fallbackSolve:
    | ReturnType<typeof worksheetProjection.studySolver>
    | undefined;
  const getFallback = () =>
    (fallbackSolve ??= worksheetProjection.studySolver(page, [
      ...outputs.map((o) => o.id),
      ...space.requirements,
      ...closures.map((c) => c.loop.targetId),
    ]));

  return (
    inputs: Record<string, number>,
    name: string,
    observe?: CaseObserver,
  ): DesignCaseResult => {
    // Fast path: compiled Float64 bytecode kernel (exact IEEE-754 double precision)
    if (kernel && !observe) {
      let allKnown = true;
      for (const id in inputs) {
        if (!kernel.regById.has(id)) {
          allKnown = false;
          break;
        }
      }
      if (allKnown) {
        const res = kernel.evaluate(inputs);
        const regs = res.regs;
        let error: string | undefined = res.diverged
          ? res.external
            ? res.divergedLabel
            : `Closure diverged (${res.divergedLabel ?? "sizing loop"})`
          : undefined;
        const values = outputs.map((o, idx) => {
          if (res.diverged) return null;
          const v = regs[outputRegs[idx]];
          if (!Number.isFinite(v)) {
            error ??=
              o.name + " · Objective is unavailable in its original units.";
            return null;
          }
          if (o.mode === "target" && !Number.isFinite(v - o.target!))
            error ??= o.name + " · Target error exceeds the numeric range.";
          return v;
        });
        const checks: DesignCheck[] = space.requirements.map((id) => {
          const req = reqById!.get(id);
          if (!req) {
            return {
              id,
              pass: null,
              actual: null,
              bound: null,
              margin: null,
              unit: "",
              error: "Requirement is unavailable.",
            };
          }
          const actual = regs[req.subjectReg];
          const bound = regs[req.boundReg];
          if (!Number.isFinite(actual) || !Number.isFinite(bound)) {
            return {
              id,
              pass: null,
              actual: null,
              bound: null,
              margin: null,
              unit: req.unit,
              error: "Requirement is unavailable.",
            };
          }
          const margin =
            req.relationCode === 1 || req.relationCode === 3
              ? bound - actual
              : actual - bound;
          const pass =
            req.relationCode === 1
              ? actual <= bound
              : req.relationCode === 2
                ? actual >= bound
                : req.relationCode === 3
                  ? actual < bound
                  : actual > bound;
          return {
            id,
            pass,
            relation: req.relation,
            actual,
            bound,
            margin: Number.isFinite(margin) ? margin : null,
            unit: req.unit,
          };
        });
        return {
          name,
          value: values[0],
          values,
          checks,
          pass: res.diverged ? false : verdict(checks, error !== undefined),
          ...(res.diverged && { diverged: true }),
          ...(error !== undefined && { error }),
        };
      }
    }

    const params: Overrides = Object.create(null);
    for (const [id, value] of Object.entries(inputs)) {
      params[p.statements.get(id)!.name] = {
        ...responseQuantity(p, id)!,
        value,
      };
    }
    const closed = convergeSizingClosures(closures, params, getFallback());
    const result = closed.result;
    // Inspect the actual solved case, including overrides absent from values.
    observe?.((id) => {
      const s = p.statements.get(id);
      return s && !result.errors.has(id)
        ? read(params, result, s.name)
        : undefined;
    }, name);
    let error: string | undefined = closed.diverged
      ? `Closure diverged (${closed.divergedLabel ?? "sizing loop"})`
      : undefined;
    const values = outputs.map((o) => {
      if (closed.diverged) return null;
      const raw = read(params, result, o.name);
      if (
        !raw ||
        result.errors.has(o.id) ||
        !sameResponseUnits(raw, o.expected) ||
        !Number.isFinite(raw.value)
      ) {
        error ??=
          o.name +
          " · " +
          (result.errors.get(o.id) ??
            "Objective is unavailable in its original units.");
        return null;
      }
      if (o.mode === "target" && !Number.isFinite(raw.value - o.target!))
        error ??= o.name + " · Target error exceeds the numeric range.";
      return raw.value;
    });
    const checks = space.requirements.map((id) =>
      checkResult(id, params, result),
    );
    return {
      name,
      value: values[0],
      values,
      checks,
      pass: closed.diverged ? false : verdict(checks, error !== undefined),
      ...(closed.diverged && { diverged: true }),
      ...(error !== undefined && { error }),
    };
  };
}

function worstScore(
  cases: DesignCaseResult[],
  objective: DesignSpace["objective"],
  goal: number,
) {
  const { mode, target } = objective;
  let score = mode === "max" ? Infinity : -Infinity,
    worstCase = 0;
  for (const [i, c] of cases.entries()) {
    const value = c.values[goal];
    if (value === null) return { score: null, worstCase: null };
    const n = mode === "target" ? Math.abs(value - target!) : value;
    if (!Number.isFinite(n)) return { score: null, worstCase: null };
    if (mode === "max" ? n < score : n > score) {
      score = n;
      worstCase = i;
    }
  }
  return { score, worstCase };
}

export function evaluateScores(
  goals: DesignSpace["objective"][],
  cases: DesignCaseResult[],
) {
  const worst = goals.map((goal, i) => worstScore(cases, goal, i));
  const scores = worst.map((w) => w.score);
  return {
    scores,
    worstCases: worst.map((w) => w.worstCase),
    pass: verdict(cases, scores.includes(null)),
    ...(cases.some((c) => c.diverged) && { diverged: true }),
  };
}

// The active worksheet is a physical point, even if it is off the chosen
// grid or outside the search bounds. Never round it to a sampled coordinate.
export function evaluateProblemBaseline(page: Page, space: DesignSpace) {
  return evaluateProblemPoint(page, space, {});
}

type CaseObserver = (
  value: (id: string) => Quantity | undefined,
  name: string,
) => void;

/** Callers supply checked literal assignments in base units. Operating case
 * overrides always take precedence over hypothetical worksheet inputs. */
export function evaluateProblemPoint(
  page: Page,
  space: DesignSpace,
  overrides: Record<string, number>,
  observe?: CaseObserver,
) {
  validateProblemDefinition(page, space);
  const p = project(page);
  const inputs = {
    ...Object.fromEntries(
      space.variables.map(({ id }) => [id, responseQuantity(p, id)!.value]),
    ),
    ...overrides,
  };
  const outsideBounds = space.variables
    .filter(({ id, low, high }) => inputs[id] < low || inputs[id] > high)
    .map((v) => v.id);
  const solve = createDesignSolver(page, space);
  const cases = [
    solve(inputs, "Nominal", observe),
    ...space.cases.map((c) =>
      solve({ ...inputs, ...c.inputs }, c.name, observe),
    ),
  ];
  return {
    inputs,
    outsideBounds,
    cases,
    ...evaluateScores([space.objective, ...(space.objectives ?? [])], cases),
  };
}

/** Hold the other coordinates fixed. Report the largest observed objective
 * span across such slices (one case at a time) and the count of adjacent,
 * resolved pairs that differ in all-case feasibility. */
function sensitivity(points: DesignPoint[], space: DesignSpace) {
  let stride = 1;
  return space.variables.map(({ id, steps }) => {
    let span: number | null = null,
      switches = 0,
      pairs = 0;
    const width = steps * stride;
    for (let start = 0; start < points.length; start += width)
      for (let j = 0; j < stride; j++) {
        for (let k = 0; k <= space.cases.length; k++) {
          let low = Infinity,
            high = -Infinity,
            count = 0;
          for (let i = start + j; i < start + width; i += stride) {
            const point = points[i];
            const value = point.cases[k].value;
            if (value !== null) {
              low = Math.min(low, value);
              high = Math.max(high, value);
              count++;
            }
            if (
              k === 0 &&
              i > start + j &&
              point.pass !== null &&
              points[i - stride].pass !== null
            ) {
              pairs++;
              if (point.pass !== points[i - stride].pass) switches++;
            }
          }
          if (count > 1 && Number.isFinite(high - low))
            span = Math.max(span ?? 0, high - low);
        }
      }
    stride = width;
    return { id, span, switches, pairs };
  });
}

export function rankDesigns(
  points: DesignPoint[],
  ranked: number[],
  goals: DesignSpace["objective"][],
) {
  // Break primary ties in goal order so the first ranked design cannot
  // be dominated. Equal vectors retain their original grid order.
  ranked.sort((a, b) => {
    const left = points[a].scores,
      right = points[b].scores;
    for (let j = 0; j < goals.length; j++) {
      const delta = left[j]! - right[j]!;
      if (delta !== 0) return goals[j].mode === "max" ? -delta : delta;
    }
    return a - b;
  });
  return { points, ranked, frontier: designFrontier(ranked, points, goals) };
}

// Reuse the solved case data. This projection is for inspection only. Saving
// a design always consults the original all-case evaluation.
export function projectDesignCase(
  space: DesignSpace,
  result: DesignSpaceResult,
  trial: number,
) {
  const goals = [space.objective, ...(space.objectives ?? [])];
  const ranked: number[] = [];
  const points = result.points.map((p) => {
    const c = p.cases[trial];
    const cases = [c];
    const scores = goals.map((goal, i) => worstScore(cases, goal, i).score);
    if (c.pass) ranked.push(p.index);
    const worstCases = scores.map((score) => (score === null ? null : 0));
    return {
      ...p,
      cases,
      value: c.value,
      pass: c.pass,
      scores,
      worstCases,
      score: scores[0],
      worstCase: worstCases[0],
    };
  });
  return rankDesigns(points, ranked, goals);
}

function search(
  page: Page,
  p: Projection,
  space: DesignSpace,
  previous?: { keys: string[]; points: DesignPoint[] },
) {
  const axes = space.variables.map((v) => axis(page, p, v));
  const count = axes.reduce((n, a) => n * a.ticks.length, 1);
  const evaluate = designPointEvaluator(page, space, previous);
  const points: DesignPoint[] = [];
  for (let index = 0; index < count; index++) {
    const inputs: Record<string, number> = Object.create(null);
    let cursor = index;
    for (const { id, ticks } of axes) {
      const q = ticks[cursor % ticks.length];
      inputs[id] = q.value;
      cursor = Math.floor(cursor / ticks.length);
    }
    points.push(evaluate(inputs, index));
  }
  return summarizeDesignPoints(space, points, sensitivity(points, space));
}

export function designPointEvaluator(
  page: Page,
  space: DesignSpace,
  previous?: { keys: string[]; points: DesignPoint[] },
) {
  const { objective } = space;
  const goals = [objective, ...(space.objectives ?? [])];
  const solve = createDesignSolver(page, space);
  const trials = [{ name: "Nominal", inputs: {} }, ...space.cases];
  // Live assumption sliders only change one case. The caller verifies the
  // worksheet projection, axes, objectives and checks before reusing rows.
  const retain = [
    true,
    ...space.cases.map((c, i) => JSON.stringify(c) === previous?.keys[i]),
  ];
  return (inputs: Record<string, number>, index: number): DesignPoint => {
    const results = trials.map(({ name, inputs: overrides }, i) => {
      return previous && retain[i]
        ? previous.points[index].cases[i]
        : solve(i === 0 ? inputs : { ...inputs, ...overrides }, name);
    });
    const { scores, worstCases, pass, diverged } = evaluateScores(
      goals,
      results,
    );
    return {
      index,
      inputs,
      value: results[0].value,
      pass,
      ...(diverged && { diverged }),
      score: scores[0],
      worstCase: worstCases[0],
      scores,
      worstCases,
      cases: results,
    };
  };
}

export function summarizeDesignPoints(
  space: DesignSpace,
  points: DesignPoint[],
  effects: ReturnType<typeof sensitivity>,
) {
  const goals = [space.objective, ...(space.objectives ?? [])];
  const trials = [{ name: "Nominal" }, ...space.cases];
  const { requirements } = space;
  const failures = requirements.map((id) => ({ id, failed: 0, unresolved: 0 }));
  const cases = trials.map(({ name }) => ({
    name,
    passed: 0,
    failed: 0,
    unresolved: 0,
  }));
  const ranked: number[] = [];
  for (const { cases: results, pass, index } of points) {
    if (pass) ranked.push(index);
    results.forEach(({ pass }, i) => {
      cases[i][pass === null ? "unresolved" : pass ? "passed" : "failed"]++;
    });
    failures.forEach((row, i) => {
      if (results.some((c) => c.checks[i].pass === false)) row.failed++;
      if (results.some((c) => c.checks[i].pass === null)) row.unresolved++;
    });
  }
  return immutable({
    ...rankDesigns(points, ranked, goals),
    sensitivity: effects,
    cases,
    failures,
  });
}

export type DesignSpaceResult = ReturnType<typeof search>;
const recent = new WeakMap<
  Projection,
  { key: string; keys: string[]; result: DesignSpaceResult }
>();
export function evaluateDesignSpace(
  page: Page,
  space: DesignSpace,
): DesignSpaceResult {
  validateDesignSpace(page, space);
  const p = project(page);
  const key = JSON.stringify([
    space.variables,
    space.requirements,
    space.objective,
    space.objectives,
  ]);
  const keys = space.cases.map((c) => JSON.stringify(c));
  const cached = recent.get(p);
  const compatible = cached?.key === key ? cached : undefined;
  if (
    compatible &&
    keys.length === compatible.keys.length &&
    keys.every((k, i) => k === compatible.keys[i])
  )
    return compatible.result;
  const result = search(
    page,
    p,
    space,
    compatible && { keys: compatible.keys, points: compatible.result.points },
  );
  recent.set(p, { key, keys, result });
  return result;
}
