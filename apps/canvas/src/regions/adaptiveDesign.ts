import {
  type DesignStress,
  validateDesignStress,
  stressPointEvaluator,
} from "./designStress.ts";
import { immutable } from "../notebook/immutable.ts";
import {
  findDesignImprovements,
  type ImprovementOptions,
} from "./designImprovements.ts";
import { findDesignLevers, type LeverOptions } from "./designLevers.ts";
export { adaptiveCapacity } from "./adaptiveSampling.ts";
import {
  adaptiveCapacity,
  adaptiveSamples,
  type SampleOrigin,
} from "./adaptiveSampling.ts";
import {
  designProblem,
  validateFilters,
  type DesignExplorerFilters,
} from "./designExplorer.ts";
import {
  designCoordinate,
  designPointEvaluator,
  summarizeDesignPoints,
  evaluateProblemBaseline,
  type DesignPoint,
  type DesignSpace,
} from "./designSpace.ts";
import { validateProblemDefinition } from "./designSpaceInputs.ts";
import { describeExploration } from "./designSpaceStudy.ts";
import type { Page } from "./document.ts";
import { project, type Projection } from "./worksheetProjection.ts";
import { responseQuantity } from "./responsePlot.ts";

export type AdaptivePreview = {
  budget: number;
  improvements?: true | ImprovementOptions;
  levers?: true | LeverOptions;
  stress?: DesignStress;
  selected?: number;
  reference?: number;
  selection?: number[];
};

// Marginal gaps describe a single axis only. Even very small gaps can
// coexist with large untested regions of the joint domain.
function coverage(space: DesignSpace, points: DesignPoint[]) {
  return space.variables.map(({ id, low, high }) => {
    const values = new Set(points.map((p) => p.inputs[id]));
    const sorted = [...values, high].sort((a, b) => a - b);
    let start = low;
    let gap: { low: number; high: number } | null = null;
    for (const end of sorted) {
      if (end > start && (!gap || end - start > gap.high - gap.low))
        gap = { low: start, high: end };
      start = end;
    }
    return { id, distinct: values.size, gap };
  });
}

function sampler(
  page: Page,
  space: DesignSpace,
  p: Projection,
  stress?: DesignStress,
) {
  const evaluate = stress
    ? stressPointEvaluator(page, space, stress)
    : designPointEvaluator(page, space);
  const axes = space.variables.map((v) => {
    const current = Math.min(
      v.high,
      Math.max(v.low, responseQuantity(p, v.id)!.value),
    );
    const cache = new Map<number, number | undefined>();
    function coordinate(x: number) {
      const target = Math.min(v.high, Math.max(v.low, x));
      if (!cache.has(target))
        cache.set(target, designCoordinate(page, p, v, target)?.value);
      return cache.get(target);
    }
    return { current, coordinate, id: v.id };
  });
  const seen = new Map<string, DesignPoint>();
  return adaptiveSamples(
    space,
    axes.map((a) => a.current),
    (values, index) => {
      const inputs: Record<string, number> = Object.create(null);
      for (const [i, a] of axes.entries()) {
        const x = a.coordinate(values[i]);
        if (x === undefined) return;
        inputs[a.id] = x;
      }
      const key = Object.values(inputs).join(",");
      const prior = seen.get(key);
      if (prior) return prior;
      const point = evaluate(inputs, index);
      seen.set(key, point);
      return point;
    },
  );
}

type Run = {
  key: string;
  stream: ReturnType<typeof sampler>;
  points: DesignPoint[];
  origins: SampleOrigin[];
};
const recent = new WeakMap<Projection, Run>();

export function evaluateAdaptiveDesign(
  page: Page,
  space: DesignSpace,
  budget: number,
  stress?: DesignStress,
) {
  validateProblemDefinition(page, space);
  if (stress !== undefined) stress = validateDesignStress(page, space, stress);
  const maximum = adaptiveCapacity(space, stress);
  if (!Number.isSafeInteger(budget) || budget < 1 || budget > maximum)
    throw Error(
      `Choose an adaptive budget of 1–${maximum} designs for this problem.`,
    );
  const p = project(page);
  const key = JSON.stringify([
    space.variables.map((v) => [v.id, v.low, v.high]),
    space.objective,
    space.objectives,
    space.requirements,
    space.cases,
    stress,
  ]);
  let run = recent.get(p);
  if (run?.key !== key) {
    // The generator outlives the caller's request. Snapshot the evaluated
    // settings so a later edit to a mutable draft cannot change its tail.
    run = {
      key,
      stream: sampler(
        page,
        structuredClone(space),
        p,
        stress && structuredClone(stress),
      ),
      points: [],
      origins: [],
    };
    recent.set(p, run);
  }
  while (run.points.length < budget) {
    const next = run.stream.next();
    if (next.done) break;
    run.points.push(next.value.point);
    run.origins.push(next.value.origin);
  }
  const points = run.points.slice(0, budget);
  if (!points.length)
    throw Error(
      "No distinct designs can be saved precisely within these bounds.",
    );
  const origins = run.origins.slice(0, budget);
  const variations = stress
    ? stress.samples + (stress.corners ? 2 ** stress.ranges.length : 0)
    : 0;
  const counts = { global: 0, refined: 0, boundary: 0 };
  for (const origin of origins) counts[origin]++;
  return immutable({
    ...summarizeDesignPoints(space, points, []),
    adaptive: {
      budget,
      maximum,
      evaluations: points.length * (1 + space.cases.length) * (1 + variations),
      ...(stress && { stress: structuredClone(stress) }),
      ...counts,
      exhausted: points.length < budget,
      origins,
      coverage: coverage(space, points),
    },
  });
}

export function inspectAdaptiveDesign(
  page: Page,
  space: DesignSpace,
  adaptive: AdaptivePreview,
  filters: DesignExplorerFilters = {},
  offset = 0,
  limit = 25,
) {
  if (
    !adaptive ||
    typeof adaptive !== "object" ||
    Array.isArray(adaptive) ||
    Object.keys(adaptive).some(
      (k) =>
        ![
          "budget",
          "selected",
          "reference",
          "selection",
          "stress",
          "improvements",
          "levers",
        ].includes(k),
    )
  )
    throw Error(
      "Provide an adaptive budget with optional selected, reference and selection indices.",
    );
  const problem = designProblem(page, space);
  validateFilters(problem, filters);
  const result = evaluateAdaptiveDesign(
    page,
    space,
    adaptive.budget,
    adaptive.stress,
  );
  const valid = (i: number) =>
    Number.isSafeInteger(i) && i >= 0 && i < result.points.length;
  const { selected, reference, selection } = adaptive;
  if (
    (selected !== undefined && !valid(selected)) ||
    (reference !== undefined && !valid(reference)) ||
    (selection !== undefined &&
      (!Array.isArray(selection) ||
        selection.length > result.points.length ||
        !selection.every(valid) ||
        new Set(selection).size !== selection.length))
  )
    throw Error(
      "Choose valid adaptive sample indices and distinct group members.",
    );
  const { origins, ...metadata } = result.adaptive;
  return {
    ...describeExploration(
      problem,
      evaluateProblemBaseline(page, space),
      result,
      filters,
      offset,
      limit,
      adaptive,
      origins,
      metadata.stress,
    ),
    ...(adaptive.improvements === undefined
      ? {}
      : {
          improvements: findDesignImprovements(
            page,
            space,
            result,
            filters.limits ?? {},
            metadata.stress,
            adaptive.improvements,
          ),
        }),
    ...(adaptive.levers === undefined
      ? {}
      : {
          levers: findDesignLevers(
            page,
            space,
            result,
            filters.limits ?? {},
            metadata.stress,
            adaptive.levers,
          ),
        }),
    adaptive: metadata,
  };
}
