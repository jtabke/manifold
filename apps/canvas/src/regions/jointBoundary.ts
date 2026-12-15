import {
  coordinate,
  MAX_DESIGN_CHECKS,
  MAX_DESIGN_EVALUATIONS,
} from "./designSpaceInputs.ts";
import type { Page } from "./document.ts";
import { previewValues, proposeValue } from "./exploration.ts";
import {
  jointInputValidator,
  jointTarget,
  type JointRequest,
  type JointResult,
  type JointSolution,
} from "./jointTarget.ts";
import {
  necessaryBounds,
  traceBounds,
  type NecessaryBounds,
} from "./necessaryBounds.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { project } from "./worksheetProjection.ts";

export type BoundaryRequest = JointRequest & { axis: string; samples?: number };
export type BoundaryPoint = { value: number; solution?: JointSolution };
export type BoundaryResult = {
  axis: JointResult["inputs"][number];
  inputs: JointResult["inputs"];
  goals: JointResult["goals"];
  points: BoundaryPoint[];
  evaluations: number;
  necessary?: NecessaryBounds;
};

// The same uniform resolution as one axis of a square Design Space map.
// Each column is a separate bounded joint search. Bound retained case
// reports and margins across the full profile, including refinements.
export const MAX_BOUNDARY_SAMPLES = Math.floor(
  Math.sqrt(MAX_DESIGN_EVALUATIONS),
);
function capacity(page: Page, full: JointResult) {
  const cases = full.study?.cases.length ?? 1;
  const checks = full.study
    ? (page.plots.find((p) => p.id === full.study!.plot)?.study?.space
        ?.requirements.length ?? 0)
    : 0;
  return Math.floor(
    Math.min(
      MAX_DESIGN_EVALUATIONS / cases,
      MAX_DESIGN_CHECKS /
        Math.max(
          cases * Math.max(full.goals.length, checks),
          full.solutions[0]?.checks.length ?? 0,
        ),
    ),
  );
}

// Never bridge an unresolved worksheet point. Look for transitions in both
// directions, including separated bands. Give the widest bracket priority.
function transition(
  points: BoundaryPoint[],
  resolution: number,
  tried: Set<number>,
) {
  let next: number | undefined;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (!a.solution || !b.solution || a.solution.matched === b.solution.matched)
      continue;
    const width = b.value - a.value;
    const mid = a.value + width / 2;
    if (
      width <= resolution ||
      mid === a.value ||
      mid === b.value ||
      tried.has(mid)
    )
      continue;
    resolution = width;
    next = mid;
  }
  return next;
}

/** Sample a fixed input and retune the other free inputs. Only verified
 * solutions establish matches. Numerical misses cannot prove exclusion.
 * An internal caller can reuse the full solve on this exact trial. */
export function jointBoundary(
  page: Page,
  request: BoundaryRequest,
  progress?: (done: number, total: number) => void,
  baseline?: JointResult,
): BoundaryResult {
  const samples = request?.samples === undefined ? 9 : request.samples;
  if (
    !Number.isInteger(samples) ||
    samples < 2 ||
    samples > MAX_BOUNDARY_SAMPLES
  )
    throw Error(
      `Choose 2–${MAX_BOUNDARY_SAMPLES} whole samples for this boundary.`,
    );
  if (!Array.isArray(request?.inputs) || request.inputs.length < 2)
    throw Error(
      "Unlock at least two inputs so the other inputs can be retuned.",
    );
  const index = request.inputs.findIndex((a) => a?.input === request.axis);
  if (typeof request.axis !== "string" || index < 0)
    throw Error("Choose an unlocked input for the boundary.");
  const full = baseline ?? jointTarget(page, request);
  const axis = full.inputs[index];
  const { low, high, current, input } = axis;
  const { unit, q } = jointInputValidator(
    page,
    request,
  )([request.inputs[index]])[0];
  const necessary = necessaryBounds(page, full);
  const bound = necessary?.bounds.find((b) => b.input === input);
  const inside = (v: number) => Number.isFinite(v) && v >= low && v <= high;
  const grid = { id: input, low, high, steps: samples };
  const starts = new Set(
    Array.from({ length: samples }, (_, i) => coordinate(grid, i)),
  );
  if (inside(current)) starts.add(current);
  if (bound) {
    if (inside(bound.low)) starts.add(bound.low);
    if (inside(bound.high)) starts.add(bound.high);
  }
  // Retain narrow solution branches even when no uniformly spaced point
  // lands on them. Extra seeds from different designs can have the same
  // displayed coordinate. Keep the preferred assignment at full precision.
  const points = new Map<number, BoundaryPoint>();
  const seedLabels = new Set<string>();
  for (const solution of full.solutions) {
    const { value } = solution.values[index];
    const label = solution.matched + ":" + value.toPrecision(7);
    if (!starts.has(value) && seedLabels.has(label)) continue;
    seedLabels.add(label);
    starts.add(value);
    if (!points.has(value)) points.set(value, { value, solution });
  }
  const limit = capacity(page, full);
  if (starts.size > limit)
    throw Error(
      "Reduce the samples, cases or goals to fit the Design Space reporting budget.",
    );
  const total = Math.min(limit, starts.size + Math.max(16, samples));
  const tried = new Set<number>();
  let evaluations = full.evaluations;
  // Freeze auto tolerances at the original trial. Otherwise changing the
  // scanned input would silently change the criterion for an exact goal.
  const reduced: JointRequest = {
    inputs: request.inputs.filter((_, i) => i !== index),
    goals: full.goals.map(({ output, mode, target, unit, tolerance }) => ({
      output,
      mode,
      target,
      unit,
      ...(mode === "target" ? { tolerance } : {}),
    })),
    study: request.study,
  };
  const base = (shown: number) =>
    shown === current ? q.value : unit.toBase(shown);
  function visit(v: number) {
    tried.add(v);
    if (points.get(v)?.solution?.matched) return;
    const proposed = base(v);
    const trial = previewValues(page, [{ input, value: proposed }]);
    const p = project(trial);
    const actual = responseQuantity(p, input);
    // Legacy literals may round when authored. Use the resulting coordinate
    // only if it remains inside the range and replays exactly from the UI.
    const value =
      actual && actual.value !== proposed ? unit.fromBase(actual.value) : v;
    const text = p.texts[input];
    if (
      !actual ||
      !sameResponseUnits(q, actual) ||
      !inside(value) ||
      proposeValue(page, input, base(value)).text !== text
    ) {
      if (!points.has(v)) points.set(v, { value: v });
      return;
    }
    if (points.get(value)?.solution?.matched) return;
    if (!points.has(value)) points.set(value, { value });
    // A valid goal can become undefined at a particular slice (e.g. a pole).
    // The full request was already validated. Retain a gap rather than
    // inferring anything about feasibility from a failed slice.
    let result: JointResult;
    try {
      result = jointTarget(trial, reduced);
    } catch {
      return;
    }
    evaluations += result.evaluations;
    const solution = result.solutions[0];
    if (!solution) return;
    const values = solution.values.slice();
    values.splice(index, 0, { input, value, text });
    points.set(value, { value, solution: { ...solution, values } });
  }
  const ordered = () => [...points.values()].sort((a, b) => a.value - b.value);
  const sample = (v: number) => {
    visit(v);
    progress?.(tried.size, total);
  };
  for (const v of starts) sample(v);
  while (tried.size < total) {
    const next = transition(ordered(), (high - low) / 16384, tried);
    if (next === undefined) break;
    sample(next);
  }
  if (tried.size < total) progress?.(total, total);
  const sorted = ordered();
  const limits = traceBounds(
    page,
    full,
    axis,
    necessary,
    sorted.flatMap((p) => p.solution ?? []),
  );
  return {
    axis,
    inputs: full.inputs,
    goals: full.goals,
    points: sorted,
    evaluations,
    ...(limits ? { necessary: limits } : {}),
  };
}
