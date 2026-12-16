import { immutable } from "../notebook/immutable.ts";
import type { Page } from "./document.ts";
import { coordinate } from "./designSpaceInputs.ts";
import {
  prepareCrossover,
  prepareInteractionSampler,
  type CrossoverPoint,
  type CrossoverRequest,
  type CrossoverResult,
  type InteractionRequest,
} from "./candidateCrossover.ts";

export { prepareInteractionSampler, type InteractionRequest };
export type InteractionMap = Omit<CrossoverResult, "events"> & {
  second: { label: string; unit: string };
  xs: number[];
  ys: number[];
  reference: { x: number; y: number };
};

export type InteractionFinding = {
  request: CrossoverRequest & {
    second: NonNullable<CrossoverRequest["second"]>;
  };
  kind: "lead" | "target" | "check";
  design?: 0 | 1;
  x: number;
  y: number;
};

export type InteractionScan = {
  total: number;
  tested: number;
  evaluations: number;
  truncated: boolean;
  findings: InteractionFinding[];
};

export function candidateInteractionMap(
  page: Page,
  ids: readonly string[],
  request: CrossoverRequest,
  trial?: Page,
): InteractionMap {
  const plan = prepareCrossover(page, ids, request, trial);
  const { input, output, designs, overrides, second, values: xs } = plan;
  if (!second) throw Error("Choose two inputs for an interaction map.");
  const ys = second.values;
  const points = ys.flatMap((y) => xs.map((x) => plan.sample(x, y)));
  return immutable({
    input,
    output,
    designs,
    overrides,
    second: second.axis,
    xs,
    ys,
    reference: { x: plan.reference, y: second.reference },
    points,
    evaluations: points.length * 2 * plan.cases,
  });
}

type Change = Pick<InteractionFinding, "kind" | "design">;

// A paired-only change requires four measured corners. Ties are not a
// strict reversal and missing readings never stand in for a failing check.
function interaction(
  common: InteractionRequest,
  base: CrossoverPoint,
  x: CrossoverPoint,
  y: CrossoverPoint,
  both: CrossoverPoint,
): Change | undefined {
  if (
    [base, x, y, both].some((point) =>
      point.readings.some((r) => r.value === null),
    )
  )
    return;
  function changed<T>(read: (point: CrossoverPoint) => T | null) {
    const a = read(base),
      b = read(both);
    return (
      a !== null && b !== null && a !== b && read(x) === a && read(y) === a
    );
  }
  if (changed((point) => point.leader)) return { kind: "lead" };
  for (const design of [0, 1] as const) {
    if (changed((point) => point.readings[design].pass))
      return { kind: "check", design };
  }
  const { target, mode } = common;
  if (target !== undefined) {
    for (const design of [0, 1] as const) {
      if (
        changed((point) =>
          mode === "max"
            ? point.readings[design].value! >= target
            : point.readings[design].value! <= target,
        )
      )
        return { kind: "target", design };
    }
  }
}

type Axis = ReturnType<typeof prepareInteractionSampler>["inputs"][number];
function offsets({ low, high, current }: Axis, fraction: number) {
  return [low, high]
    .map((bound) =>
      fraction === 1 ? bound : current + (bound - current) * fraction,
    )
    .filter((value) => value !== current && value >= low && value <= high);
}

// Show both sides of a reversal where possible. Extend the axis only if
// the sampled midpoint exactly reproduces the witness. Otherwise keep the
// witness and reference at the ends, including after a JSON round trip.
export function interactionSweep(axis: Axis, value: number, samples: number) {
  const { input, unit, current } = axis;
  const low = Math.min(current, value),
    high = Math.max(current, value);
  if (
    high - low <
    Math.max(Math.abs(low), Math.abs(high)) * Number.EPSILON * samples * 4
  )
    samples = 2;
  if (samples > 2 && samples % 2 === 0) samples--;
  const far = value + (value - current);
  if (samples % 2 === 1 && far >= axis.low && far <= axis.high) {
    const extent = {
      low: Math.min(current, far),
      high: Math.max(current, far),
    };
    if (
      coordinate(
        { id: input, steps: samples, ...extent },
        (samples - 1) / 2,
      ) === value
    )
      return { input, unit, ...extent, samples };
  }
  return { input, unit, low, high, samples };
}

const priority = { lead: 0, check: 1, target: 2 };
type Ranked = { finding: InteractionFinding; distance: number };
function compare(a: Ranked, b: Ranked) {
  return (
    priority[a.finding.kind] - priority[b.finding.kind] ||
    a.distance - b.distance
  );
}

/** Probe the same scales across pairs before spending more on any one
 * pair. Singles are shared between pairs and counted once. A finding is
 * a witnessed counterexample, not a claim that the entire domain was searched. */
export function discoverInteractions(
  page: Page,
  ids: readonly string[],
  common: InteractionRequest,
  trial?: Page,
): InteractionScan {
  const { inputs, limit, cases, sample } = prepareInteractionSampler(
    page,
    ids,
    common,
    trial,
  );
  const total = (inputs.length * (inputs.length - 1)) / 2;
  if (!total || limit < 4)
    return {
      total,
      tested: 0,
      evaluations: 0,
      truncated: !!total,
      findings: [],
    };
  const samples = Math.min(17, Math.floor(Math.sqrt(limit)));
  const tested = new Set<number>();
  const ranked = new Map<number, Ranked>();
  const singles = new Map<string, CrossoverPoint>();
  const base = sample({});
  let used = 1,
    truncated = false;

  function single(axis: Axis, value: number) {
    const key = axis.input + "/" + value;
    const previous = singles.get(key);
    if (previous) return previous;
    if (used >= limit) return;
    const point = sample({ [axis.input]: value });
    used++;
    singles.set(key, point);
    return point;
  }

  // Start near the design, also testing bounds and intermediate
  // perturbations. Unequal scales catch asymmetric sensitivities.
  const scales = [1 / 32, 1 / 4, 1, 1 / 8, 1 / 2, 1 / 16, 1 / 64, 1 / 128];
  const rounds = scales.flatMap((_, d) =>
    scales.map((fx, i) => [fx, scales[(i + d) % scales.length]]),
  );
  scan: for (const [fx, fy] of rounds) {
    for (let i = 0; i < inputs.length; i++) {
      const a = inputs[i];
      for (let j = i + 1; j < inputs.length; j++) {
        const b = inputs[j],
          id = i * inputs.length + j;
        for (const x of offsets(a, fx))
          for (const y of offsets(b, fy)) {
            const distance = Math.hypot(
              (x - a.current) / (a.high - a.low),
              (y - b.current) / (b.high - b.low),
            );
            const prior = ranked.get(id);
            if (prior?.finding.kind === "lead" && prior.distance <= distance)
              continue;
            const first = single(a, x),
              second = single(b, y);
            if (!first || !second || used >= limit) {
              truncated = true;
              break scan;
            }
            const both = sample({ [a.input]: x, [b.input]: y });
            used++;
            tested.add(id);
            const change = interaction(common, base, first, second, both);
            if (!change) continue;
            const request = {
              ...common,
              pair: [...common.pair] as [string, string],
              ...interactionSweep(a, x, samples),
              second: interactionSweep(b, y, samples),
            };
            const next = { finding: { ...change, request, x, y }, distance };
            if (!prior || compare(next, prior) < 0) ranked.set(id, next);
          }
      }
    }
  }
  return immutable({
    total,
    tested: tested.size,
    evaluations: used * 2 * cases,
    truncated,
    findings: [...ranked.values()].sort(compare).map((item) => item.finding),
  });
}
