import type { Page } from "./document.ts";
import { immutable } from "../notebook/immutable.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import { validateDesignLimits } from "./designExplorer.ts";
import { proximity } from "./designRefinement.ts";
import {
  designCoordinate,
  designPointEvaluator,
  type DesignPoint,
  type DesignSpace,
} from "./designSpace.ts";
import { stressPointEvaluator, type DesignStress } from "./designStress.ts";
import { project } from "./worksheetProjection.ts";

export type ImprovementOptions = {
  expansion?: number;
  inputs?: string[];
};
export type DesignChange = {
  input: string;
  kind: "low" | "high" | "both" | "lowerBound" | "upperBound";
  fraction: number;
};
type Bounds = { low: number; high: number };
export type ImprovementRow = DesignChange & {
  before: Bounds;
  after: Bounds;
  tested: number;
  matched: number;
  unresolved: number;
  witness: {
    index: number;
    inputs: Record<string, number>;
    scores: number[];
  } | null;
};

function isBound(kind: DesignChange["kind"]) {
  return kind === "lowerBound" || kind === "upperBound";
}

function revised(
  { low, high }: Bounds,
  { kind, fraction }: DesignChange,
): Bounds {
  switch (kind) {
    case "lowerBound":
      return { low: low - (high - low) * fraction, high };
    case "upperBound":
      return { low, high: high + (high - low) * fraction };
    case "low":
      return { low: low * (1 - fraction), high };
    case "high":
      return { low, high: high * (1 - fraction) };
    case "both":
      return { low: low * (1 - fraction), high: high * (1 - fraction) };
    default:
      throw Error("Choose a deviation or a variable bound.");
  }
}

// A hypothesis is a separate problem definition. No changes to requirements,
// goals, cases, the source worksheet or the original adaptive sample stream.
export function applyDesignChange(
  space: DesignSpace,
  stress: DesignStress | undefined,
  change: DesignChange,
): { space: DesignSpace; stress?: DesignStress } {
  const { kind, input, fraction } = change;
  const bound = isBound(kind);
  const original = bound
    ? space.variables.find((v) => v.id === input)
    : stress?.ranges.find((r) => r.input === input);
  if (
    !original ||
    !Number.isFinite(fraction) ||
    !(fraction > 0) ||
    (!bound && fraction > 1)
  )
    throw Error("Choose an eligible input and a positive fractional change.");
  const next = revised(original, change);
  if (
    !Number.isFinite(next.high - next.low) ||
    !(next.low < next.high) ||
    (original.low === next.low && original.high === next.high)
  )
    throw Error("Choose a representable change with a nonzero interval.");
  const copy = { ...space };
  delete copy.selected;
  delete copy.selection;
  delete copy.reference;
  if (bound) {
    copy.variables = space.variables.map((v) =>
      v.id === input ? { id: input, steps: v.steps, ...next } : v,
    );
  } else if (stress) {
    stress = {
      ...stress,
      ranges: stress.ranges.map((r) =>
        r.input === input ? { ...r, ...next } : r,
      ),
    };
  }
  return { space: copy, ...(stress && { stress }) };
}

type Probe = DesignChange & { before: Bounds };
function proposals(
  space: DesignSpace,
  stress: DesignStress | undefined,
  options: true | ImprovementOptions,
) {
  if (
    options !== true &&
    (!options ||
      typeof options !== "object" ||
      Array.isArray(options) ||
      Object.keys(options).some((k) => k !== "expansion" && k !== "inputs"))
  )
    throw Error(
      "Use improvements:true or specify expansion and optional inputs.",
    );
  const { expansion = 0.1, inputs } = options === true ? {} : options;
  if (!Number.isFinite(expansion) || expansion < 0)
    throw Error("Use a finite nonnegative expansion fraction.");
  const list: Probe[] = [];
  for (const { input, low, high } of stress?.ranges ?? []) {
    const before = { low, high };
    // Both endpoints cannot collapse to zero in a replayable stress plan.
    const almost = 1 - 1 / 1024;
    if (low < 0)
      list.push({
        input,
        kind: "low",
        before,
        fraction: high === 0 ? almost : 1,
      });
    if (high > 0)
      list.push({
        input,
        kind: "high",
        before,
        fraction: low === 0 ? almost : 1,
      });
    if (low < 0 && high > 0)
      list.push({ input, kind: "both", before, fraction: almost });
  }
  if (expansion > 0)
    for (const { id: input, low, high } of space.variables) {
      const before = { low, high };
      for (const kind of ["lowerBound", "upperBound"] as const)
        list.push({ input, kind, before, fraction: expansion });
    }
  const available = new Set(list.map((p) => p.input));
  if (
    inputs !== undefined &&
    (!Array.isArray(inputs) ||
      !inputs.length ||
      inputs.some((id) => !available.delete(id)))
  )
    throw Error(
      "Choose distinct inputs with an enabled deviation or variable bound.",
    );
  if (!list.length)
    throw Error("Allow a positive bound expansion or run with deviations.");
  const probes = inputs ? list.filter((p) => !available.has(p.input)) : list;
  for (const probe of probes) {
    const { low, high } = revised(probe.before, probe);
    if (!Number.isFinite(high - low))
      throw Error("Reduce the expansion to keep the design bounds finite.");
  }
  return { expansion, probes };
}

type Goal = DesignSpace["objective"];
function deficit(goal: Goal, score: number, limit: number) {
  return Math.max(0, goal.mode === "max" ? limit - score : score - limit);
}

// The normalized distance only orders proposals. Acceptance always uses the
// original, unscaled goal limits and every requirement in every case.
function prioritize(
  points: DesignPoint[],
  goals: Goal[],
  limits: Record<string, number>,
) {
  const closeness = proximity(points);
  const loss = closeness.map((v) => 1 - v);
  for (const [j, goal] of goals.entries()) {
    if (!Object.hasOwn(limits, goal.id)) continue;
    const gaps = points.map((p) =>
      p.scores[j] === null
        ? Infinity
        : deficit(goal, p.scores[j]!, limits[goal.id]),
    );
    const scale = gaps.reduce(
      (a, b) => (Number.isFinite(b) ? Math.max(a, b) : a),
      Number.MIN_VALUE,
    );
    gaps.forEach((v, i) => (loss[i] += v / scale));
  }
  // Near a tradeoff the numerically closest designs often miss the
  // very same cases. Also try designs failing on the other side of the
  // tradeoff before spending the budget on near duplicates.
  const seen = new Set<string>();
  const first: DesignPoint[] = [],
    others: DesignPoint[] = [];
  for (const p of [...points].sort((a, b) => loss[a.index] - loss[b.index])) {
    const misses: string[] = [];
    p.cases.forEach((c, k) => {
      c.checks.forEach((v, j) => {
        if (!v.pass) misses.push(k + "r" + j);
      });
      goals.forEach((goal, j) => {
        if (!Object.hasOwn(limits, goal.id)) return;
        const v = c.values[j];
        if (
          v === null ||
          deficit(
            goal,
            goal.mode === "target" ? Math.abs(v - goal.target!) : v,
            limits[goal.id],
          ) > 0
        )
          misses.push(k + "g" + j);
      });
    });
    const key = misses.join(",");
    if (!Number.isFinite(loss[p.index]) || seen.has(key)) others.push(p);
    else {
      first.push(p);
      seen.add(key);
    }
  }
  return first.concat(others);
}

export function findDesignImprovements(
  page: Page,
  space: DesignSpace,
  result: { points: DesignPoint[] },
  limits: Record<string, number>,
  stress: DesignStress | undefined,
  options: true | ImprovementOptions = true,
) {
  const { expansion, probes } = proposals(space, stress, options);
  const goals = [space.objective, ...(space.objectives ?? [])];
  validateDesignLimits(goals, limits);
  function matches(point: DesignPoint) {
    return (
      point.pass === true &&
      goals.every(
        (g, i) =>
          !Object.hasOwn(limits, g.id) ||
          deficit(g, point.scores[i]!, limits[g.id]) === 0,
      )
    );
  }
  const baselineMatches = result.points.filter(matches).length;
  const rows: ImprovementRow[] = [];
  const maximum = adaptiveCapacity(space, stress);
  const cost =
    (1 + space.cases.length) *
    (stress
      ? 1 + stress.samples + (stress.corners ? 2 ** stress.ranges.length : 0)
      : 1);
  let designs = 0,
    partial = false;
  const summary = () =>
    immutable({
      baselineMatches,
      expansion,
      evaluations: designs * cost,
      designs,
      partial,
      rows,
    });
  if (baselineMatches) return summary();
  const ranked = prioritize(result.points, goals, limits);
  const projection = project(page);
  const original = stress
    ? stressPointEvaluator(page, space, stress)
    : designPointEvaluator(page, space);

  function measure(
    probe: Probe,
    fraction: number,
    anchors: DesignPoint[],
    allowance: number,
    passing?: DesignPoint[],
  ) {
    const { input, kind, before } = probe;
    const change = { input, kind, fraction };
    const after = revised(before, change);
    const row: ImprovementRow = {
      ...change,
      before,
      after,
      tested: 0,
      matched: 0,
      unresolved: 0,
      witness: null,
    };
    if (!allowance) {
      partial = true;
      return row;
    }
    try {
      const plan = applyDesignChange(space, stress, change);
      let value: number | undefined;
      if (isBound(kind)) {
        const variable = plan.space.variables.find((v) => v.id === input)!;
        value = designCoordinate(
          page,
          projection,
          variable,
          kind === "lowerBound" ? after.low : after.high,
        )?.value;
        if (
          value === undefined ||
          (value >= before.low && value <= before.high)
        ) {
          partial = true;
          return row;
        }
      }
      const evaluate =
        value === undefined && plan.stress
          ? stressPointEvaluator(page, space, plan.stress)
          : original;
      const seen = new Set<string>();
      for (const anchor of anchors) {
        if (row.tested >= allowance) break;
        const inputs = { ...anchor.inputs };
        if (value !== undefined) {
          inputs[input] = value;
          const key = JSON.stringify(inputs);
          if (seen.has(key)) continue;
          seen.add(key);
        }
        designs++;
        row.tested++;
        const point = evaluate(inputs, anchor.index);
        if (point.pass === null || point.scores.includes(null)) {
          row.unresolved++;
          partial = true;
        }
        if (matches(point)) {
          row.matched++;
          passing?.push(anchor);
          row.witness ??= {
            index: anchor.index,
            inputs,
            scores: point.scores as number[],
          };
        }
      }
    } catch {
      // Invalid physical coordinates and numeric overflow do not establish
      // a failed design or a usable hypothesis.
      partial = true;
      if (row.tested) row.unresolved++;
    }
    return row;
  }

  // Reserve half of the extra search budget for locating a smaller
  // successful change, sharing it across inputs instead of exhausting the
  // budget on the first success. Also sample the interior for nonmonotone models.
  const breadth = Math.max(1, Math.floor(maximum / (2 * probes.length)));
  const successes: DesignPoint[][] = [];
  for (const probe of probes) {
    if (designs >= maximum) {
      partial = true;
      break;
    }
    const passing: DesignPoint[] = [];
    successes.push(passing);
    rows.push(
      measure(
        probe,
        probe.fraction,
        ranked,
        Math.min(maximum - designs, breadth),
        passing,
      ),
    );
  }
  const near = rows.map(() => 0);
  for (let step = 0; step < 10; step++) {
    const successful = rows.filter((r) => r.witness).length;
    // Leave enough to compare other distinct designs at the proposed
    // settings. Never start a refinement round favoring earlier wins.
    const reserve = Math.min(
      Math.floor(maximum / 6),
      successful * ranked.length,
    );
    if (step && (!successful || maximum - designs < reserve + successful)) {
      if (successful) partial = true;
      break;
    }
    let retries =
      maximum - designs - reserve - (step ? successful : rows.length);
    let left = successful;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if ((step && !row.witness) || !Number.isFinite(near[i])) continue;
      if (designs >= maximum) {
        partial = true;
        break;
      }
      const quota = row.witness ? Math.ceil(Math.max(0, retries) / left--) : 0;
      const fraction = near[i] + (row.fraction - near[i]) / 2;
      const anchors = row.witness ? [result.points[row.witness.index]] : ranked;
      let trial = measure(probes[i], fraction, anchors, 1);
      // Before rejecting a smaller change, try other passing anchors.
      // Share the spare evaluations across remaining changes in this round.
      if (row.witness && !trial.witness && retries > 0) {
        const alternatives = successes[i].filter(
          (p) => p.index !== row.witness!.index,
        );
        for (const other of alternatives.slice(0, quota)) {
          retries--;
          const retry = measure(probes[i], fraction, [other], 1);
          if (retry.witness) {
            trial = retry;
            break;
          }
        }
      }
      if (trial.witness) rows[i] = trial;
      else if (trial.tested && !trial.unresolved) near[i] = fraction;
      else near[i] = NaN;
    }
    if (designs >= maximum) {
      if (step < 9 && rows.some((r) => r.witness)) partial = true;
      break;
    }
  }
  // Report a count at the actual proposed settings, separate from the
  // number of evaluations used while locating those settings.
  let remaining = rows.filter((r) => r.witness).length;
  for (const [i, row] of rows.entries()) {
    if (!row.witness) continue;
    const allowance = Math.floor((maximum - designs) / remaining--);
    if (allowance <= row.tested || row.tested === ranked.length) continue;
    const anchor = result.points[row.witness.index];
    rows[i] = measure(
      probes[i],
      row.fraction,
      [anchor, ...ranked.filter((p) => p !== anchor)],
      allowance,
    );
  }
  // Compare the fraction of the full interval changed. Reducing both
  // deviation endpoints counts more than changing just one side.
  const relative = ({ before, after }: ImprovementRow) =>
    (Math.abs(before.low - after.low) + Math.abs(before.high - after.high)) /
    (before.high - before.low);
  rows.sort(
    (a, b) =>
      Number(!!b.witness) - Number(!!a.witness) || relative(a) - relative(b),
  );
  return summary();
}
