/** Bounded synchronous worksheet preview. Only the setup is durable. */
import { immutable } from "../notebook/immutable.ts";
import { calculate, type Quantity, type Solved } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import { proposeValue } from "./exploration.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import {
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";
import {
  baseUnit,
  coordinate,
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
  name: string;
  value: number | null;
  pass: boolean | null;
  checks: DesignCheck[];
  error?: string;
};
export type DesignPoint = {
  index: number;
  inputs: Record<string, number>;
  value: number | null;
  pass: boolean | null;
  score: number | null;
  worstCase: number | null;
  cases: DesignCaseResult[];
};

type Overrides = Record<string, Quantity>;
type Variable = DesignSpace["variables"][number];

// Evaluate the quantity that can actually be kept as a design. The worksheet's
// typed assignment can round during unit conversion or legacy formatting.
function axis(page: Page, p: Projection, v: Variable) {
  const { id } = v;
  const s = p.statements.get(id)!;
  const q = responseQuantity(p, id)!;
  const ticks: Quantity[] = [];
  const parse = (text: string) =>
    calculate([
      { id, x: 0, y: 0, text, mathVersion: s.mathVersion },
    ]).values.get(s.name);
  for (let i = 0; i < v.steps; i++) {
    const target = coordinate(v, i);
    let text = proposeValue(page, id, target).text;
    let parsed = parse(text);
    // Converting an inclusive endpoint to e.g. inches and back may land
    // one ULP outside the domain. Retry just inside, never relax the bounds.
    if (parsed && (parsed.value < v.low || parsed.value > v.high)) {
      const step = Math.max(
        Number.MIN_VALUE,
        Math.abs(target) * Number.EPSILON,
      );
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
      (i > 0 && parsed.value <= ticks[i - 1].value) ||
      proposeValue(page, id, parsed.value).text !== text
    )
      throw Error(
        `The steps for ${s.name} cannot be saved precisely in its unit. Review the bounds or sample count.`,
      );
    ticks.push(parsed);
  }
  return { id, name: s.name, ticks };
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

function worstScore(
  cases: DesignCaseResult[],
  objective: DesignSpace["objective"],
) {
  const { mode, target } = objective;
  let score = mode === "max" ? Infinity : -Infinity,
    worstCase = 0;
  for (const [i, c] of cases.entries()) {
    if (c.value === null) return { score: null, worstCase: null };
    const n = mode === "target" ? Math.abs(c.value - target!) : c.value;
    if (!Number.isFinite(n)) return { score: null, worstCase: null };
    if (mode === "max" ? n < score : n > score) {
      score = n;
      worstCase = i;
    }
  }
  return { score, worstCase };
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

function search(page: Page, p: Projection, space: DesignSpace) {
  const { objective, requirements } = space;
  const axes = space.variables.map((v) => axis(page, p, v));
  const count = axes.reduce((n, a) => n * a.ticks.length, 1);
  const output = p.statements.get(objective.id)!;
  const expected = responseQuantity(p, objective.id)!;
  const solve = worksheetProjection.studySolver(page, [
    objective.id,
    ...requirements,
  ]);
  const trials = [{ name: "Nominal", inputs: {} }, ...space.cases].map(
    ({ name, inputs }) => ({
      name,
      overrides: Object.fromEntries(
        Object.entries(inputs as Record<string, number>).map(([id, value]) => [
          p.statements.get(id)!.name,
          { ...responseQuantity(p, id)!, value },
        ]),
      ) as Overrides,
    }),
  );
  const failures = requirements.map((id) => ({ id, failed: 0, unresolved: 0 }));
  const cases = trials.map(({ name }) => ({
    name,
    passed: 0,
    failed: 0,
    unresolved: 0,
  }));
  const points: DesignPoint[] = [];
  const ranked: number[] = [];
  for (let index = 0; index < count; index++) {
    const inputs: Record<string, number> = Object.create(null);
    const values: Overrides = Object.create(null);
    let cursor = index;
    for (const { id, name, ticks } of axes) {
      const q = ticks[cursor % ticks.length];
      inputs[id] = q.value;
      values[name] = q;
      cursor = Math.floor(cursor / ticks.length);
    }
    const results = trials.map(({ name, overrides }, i) => {
      const params = i === 0 ? values : { ...values, ...overrides };
      const result = solve(params);
      const raw = read(params, result, output.name);
      const value =
        raw &&
        !result.errors.has(objective.id) &&
        sameResponseUnits(raw, expected) &&
        Number.isFinite(raw.value)
          ? raw.value
          : null;
      const checks = requirements.map((id) => checkResult(id, params, result));
      const pass = verdict(checks, value === null);
      cases[i][pass === null ? "unresolved" : pass ? "passed" : "failed"]++;
      return {
        name,
        value,
        checks,
        pass,
        ...(value === null && {
          error:
            result.errors.get(objective.id) ??
            "Objective is unavailable in its original units.",
        }),
      };
    });
    failures.forEach((row, i) => {
      if (results.some((c) => c.checks[i].pass === false)) row.failed++;
      if (results.some((c) => c.checks[i].pass === null)) row.unresolved++;
    });
    const { score, worstCase } = worstScore(results, objective);
    const pass = verdict(results, score === null);
    const point = {
      index,
      inputs,
      value: results[0].value,
      pass,
      score,
      worstCase,
      cases: results,
    };
    points.push(point);
    if (pass) ranked.push(index);
  }
  const direction = objective.mode === "max" ? -1 : 1;
  ranked.sort((a, b) => direction * (points[a].score! - points[b].score!));
  return immutable({
    points,
    ranked,
    sensitivity: sensitivity(points, space),
    cases,
    failures,
  });
}

export type DesignSpaceResult = ReturnType<typeof search>;
const recent = new WeakMap<
  Projection,
  { key: string; result: DesignSpaceResult }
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
    space.cases,
  ]);
  const cached = recent.get(p);
  if (cached?.key === key) return cached.result;
  const result = search(page, p, space);
  recent.set(p, { key, result });
  return result;
}
