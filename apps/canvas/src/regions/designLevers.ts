import { immutable } from "../notebook/immutable.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import { validateDesignLimits } from "./designExplorer.ts";
import {
  designCoordinate,
  designPointEvaluator,
  designSpaceOptions,
  type DesignPoint,
  type DesignSpace,
} from "./designSpace.ts";
import { validateProblemDefinition } from "./designSpaceInputs.ts";
import {
  stressPointEvaluator,
  validateDesignStress,
  type DesignStress,
  type DesignStressResult,
} from "./designStress.ts";
import type { Page } from "./document.ts";
import { ancestors, project } from "./worksheetProjection.ts";

type Bounds = { input: string; low: number; high: number };
export type LeverOptions = {
  fraction?: number;
  inputs?: string[];
  ranges?: Bounds[];
};
export type LeverReading = Pick<
  DesignPoint,
  "inputs" | "pass" | "scores" | "worstCases"
> & { match: boolean; limiting: DesignStressResult["limiting"] };
export type LeverRow = Bounds & {
  name: string;
  current: number;
  tested: number;
  matched: number;
  unresolved: number;
  best: LeverReading | null;
  reset: LeverReading | null;
  nearest: LeverReading | null;
};

// Grid selections and the old dimension stamp do not describe the enlarged space.
// Saving through the normal problem command stamps dimensions again.
export function expandLever(
  space: DesignSpace,
  { input, low, high }: Bounds,
): DesignSpace {
  const { selected, selection, reference, dimensions, focus, ...source } =
    space;
  return {
    ...source,
    variables: [...space.variables, { id: input, low, high, steps: 3 }],
  };
}

function fields(value: unknown, allowed: string[]) {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((k) => allowed.includes(k))
  );
}

function proposals(
  page: Page,
  space: DesignSpace,
  options: true | LeverOptions,
) {
  if (options !== true && !fields(options, ["fraction", "ranges", "inputs"]))
    throw Error("Use levers:true or provide input IDs, a fraction or ranges.");
  const { fraction = 0.1, inputs, ranges } = options === true ? {} : options;
  if (!Number.isFinite(fraction) || fraction <= 0)
    throw Error("Use a positive finite range fraction.");
  const fixed = new Set([
    ...(space.constants ?? []),
    ...space.variables.map((v) => v.id),
    ...space.cases.flatMap((c) => Object.keys(c.inputs)),
    ...(space.uncertainty?.ranges ?? []).map((v) => v.id),
  ]);
  const p = project(page);
  const upstream = new Set(
    [
      space.objective.id,
      ...(space.objectives ?? []).map((g) => g.id),
      ...space.requirements,
    ].flatMap((id) => [id, ...ancestors(p, id)]),
  );
  const available = designSpaceOptions(page).inputs.filter(
    (a) => upstream.has(a.id) && !fixed.has(a.id),
  );
  const eligible = new Set(available.map((a) => a.id));
  if (
    inputs !== undefined &&
    (!Array.isArray(inputs) ||
      !inputs.length ||
      new Set(inputs).size !== inputs.length ||
      inputs.some((id) => !eligible.has(id)))
  )
    throw Error(
      "Choose distinct editable inputs outside variables, constants, uncertainty axes and case overrides.",
    );
  if (ranges !== undefined && !Array.isArray(ranges))
    throw Error("Provide a list of input ranges.");
  const overrides = new Map<string, Bounds>();
  for (const r of ranges ?? []) {
    if (
      !fields(r, ["input", "low", "high"]) ||
      !eligible.has(r.input) ||
      (inputs && !inputs.includes(r.input)) ||
      overrides.has(r.input)
    )
      throw Error("Set one range per eligible selected input.");
    overrides.set(r.input, r);
  }
  return available
    .filter((a) => !inputs || inputs.includes(a.id))
    .map(({ id: input, name, value: current, scale, offset }): LeverRow => {
      // Center around the authored magnitude, including affine temperature units.
      const d = (Math.abs(current - offset) || Math.abs(scale)) * fraction;
      const { low, high } = overrides.get(input) ?? {
        low: current - d,
        high: current + d,
      };
      if (
        !Number.isFinite(low) ||
        !Number.isFinite(high) ||
        !Number.isFinite(high - low) ||
        !(low < high && low <= current && current <= high)
      )
        throw Error(
          "Use finite increasing bounds containing the current value of " +
            name +
            ".",
        );
      const expanded = expandLever(space, { input, low, high });
      validateProblemDefinition(page, expanded);
      return {
        input,
        name,
        current,
        low,
        high,
        tested: 0,
        matched: 0,
        unresolved: 0,
        best: null,
        reset: null,
        nearest: null,
      };
    });
}

// Screen one omitted assumption at a time. Use the same cases and the same
// stress realizations for every candidate, including the counterfactual reset.
export function findDesignLevers(
  page: Page,
  space: DesignSpace,
  result: { points: DesignPoint[] },
  limits: Record<string, number>,
  stress: DesignStress | undefined,
  options: true | LeverOptions = true,
) {
  const goals = [space.objective, ...(space.objectives ?? [])];
  validateProblemDefinition(page, space);
  validateDesignLimits(goals, limits);
  if (stress) validateDesignStress(page, space, stress);
  const objectives = goals.flatMap((g, i) =>
    Object.hasOwn(limits, g.id)
      ? [{ i, sign: g.mode === "max" ? 1 : -1, limit: limits[g.id] }]
      : [],
  );
  if (!objectives.length)
    throw Error("Set at least one goal limit to compare other inputs.");
  const rows = proposals(page, space, options);
  const maximum = rows.length
    ? adaptiveCapacity(expandLever(space, rows[0]), stress)
    : 0;
  const cost =
    (space.cases.length + 1) *
    (stress
      ? 1 + stress.samples + (stress.corners ? 2 ** stress.ranges.length : 0)
      : 1);
  let designs = 0,
    partial = false;
  const projection = project(page);
  const solve = stress
    ? stressPointEvaluator(page, space, stress)
    : designPointEvaluator(page, space);
  const activeClosureInputs = new Set(
    (page.closures ?? [])
      .filter((l) => l.enabled !== false)
      .map((l) => l.inputId),
  );
  const scales = objectives.map(
    ({ limit, i }) =>
      result.points.reduce(
        (m, p) => Math.max(m, Math.abs(p.scores[i] ?? 0)),
        Math.abs(limit),
      ) || 1,
  );
  function reading(p: DesignPoint): LeverReading {
    const match =
      p.pass === true &&
      objectives.every(
        ({ i, sign, limit }) =>
          p.scores[i] !== null && sign * (p.scores[i]! - limit) >= 0,
      );
    return {
      inputs: { ...p.inputs },
      scores: [...p.scores],
      worstCases: [...p.worstCases],
      pass: p.pass,
      match,
      limiting:
        p.stress?.limiting.map((x) => x && { ...x }) ??
        p.scores.map(() => null),
    };
  }
  function margin(p: LeverReading) {
    return objectives.reduce(
      (v, { i, sign, limit }, j) =>
        Math.min(
          v,
          p.scores[i] === null
            ? -Infinity
            : (sign * (p.scores[i]! - limit)) / scales[j],
        ),
      Infinity,
    );
  }
  // Feasibility is categorical. Normalization orders resolved candidates and
  // can never turn a missed requirement or goal into an accepted design.
  const tier = (p: LeverReading) =>
    p.match
      ? 3
      : p.scores.includes(null) || p.pass === null
        ? 0
        : p.pass
          ? 2
          : 1;
  const compare = (a: LeverReading, b: LeverReading) => {
    const order = tier(b) - tier(a) || margin(b) - margin(a);
    if (order) return order;
    // A bottleneck can leave a wide plateau. Prefer spare capacity on
    // other goals, in the study's declared order, before local refinement.
    for (const [i, g] of goals.entries()) {
      const x = a.scores[i],
        y = b.scores[i];
      if (x !== null && y !== null && x !== y)
        return g.mode === "max" ? y - x : x - y;
    }
    return 0;
  };
  const ranked = result.points.map(reading).sort(compare);
  const baseline = ranked[0] ?? null;
  const baselineMatches = ranked.filter((r) => r.match).length;
  const original = space.variables;
  const cache = new Map<string, Map<number, number | undefined>>();
  function coordinate(axis: DesignSpace["variables"][number], target: number) {
    const x = Math.min(axis.high, Math.max(axis.low, target));
    if (!cache.has(axis.id)) cache.set(axis.id, new Map());
    const values = cache.get(axis.id)!;
    if (!values.has(x))
      values.set(x, designCoordinate(page, projection, axis, x)?.value);
    return values.get(x);
  }
  function screen(row: LeverRow, allowance: number) {
    if (!baseline || allowance < 2) {
      partial = true;
      return;
    }
    const { input, low, high, current } = row;
    // Exclude active sizing closures on the probed lever input so screening
    // matches expandLever(space, row), while row.reset retains unexpanded space.
    const rowSolve = activeClosureInputs.has(input)
      ? stress
        ? stressPointEvaluator(page, expandLever(space, row), stress)
        : designPointEvaluator(page, expandLever(space, row))
      : solve;
    const axis = { id: input, low, high, steps: 3 };
    const distance = (r: LeverReading) => Math.abs(r.inputs[input] - current);
    const tested = new Map<string, LeverReading>();
    // Reserve a solve for the same candidate with the added input restored.
    const remaining = () => allowance - 1 - tested.size;
    function probe(
      anchor: LeverReading,
      value: number,
      move?: { id: string; value: number },
    ) {
      const next = coordinate(axis, value);
      if (next === undefined || next === current) return;
      const inputs = { ...anchor.inputs, [input]: next };
      if (move) inputs[move.id] = move.value;
      const key = Object.values(inputs).join(",");
      const prev = tested.get(key);
      if (prev) return tier(prev) ? prev : undefined;
      if (remaining() <= 0) return;
      const point = reading(rowSolve(inputs, designs++));
      tested.set(key, point);
      row.tested++;
      if (!tier(point)) {
        row.unresolved++;
        return;
      }
      if (!row.best || compare(point, row.best) < 0) row.best = point;
      if (point.match) {
        row.matched++;
        if (
          !row.nearest ||
          distance(point) < distance(row.nearest) ||
          (distance(point) === distance(row.nearest) &&
            compare(point, row.nearest) < 0)
        )
          row.nearest = point;
      }
      return point;
    }
    // Screen both directions and several existing designs before local moves.
    // Equal scores often form a plateau where only one design has spare
    // capacity to trade. Start with its boundary points as well as the original.
    const endpoints = (p: LeverReading) =>
      original.filter(
        (a) => p.inputs[a.id] === a.low || p.inputs[a.id] === a.high,
      ).length;
    const seeds = [...ranked]
      .sort((a, b) => compare(a, b) || endpoints(b) - endpoints(a))
      .slice(0, Math.min(5, Math.max(1, Math.floor(allowance / 14))));
    // Check coordinated moves toward either edge while retaining one
    // interior variable. This can escape a flat bottleneck where no single
    // small move helps. Leave room to refine and recheck each proposal.
    // Probe either side of the retained coordinate too. On a plateau,
    // discarding an anchor for a tiny loss before moving this axis can
    // conceal a large gain from the joint move.
    const interior = original.filter(
      (a) => baseline.inputs[a.id] > a.low && baseline.inputs[a.id] < a.high,
    );
    const corners = new Map<
      string,
      { seed: LeverReading; keep: typeof axis }
    >();
    for (const keep of interior) {
      for (const direction of ["high", "low"] as const) {
        const inputs: Record<string, number> = {};
        for (const v of original) {
          const value = coordinate(
            v,
            v === keep ? baseline.inputs[v.id] : v[direction],
          );
          if (value === undefined) break;
          inputs[v.id] = value;
        }
        if (Object.keys(inputs).length === original.length) {
          const key = JSON.stringify(inputs);
          if (
            !seeds.some((s) =>
              original.every((a) => inputs[a.id] === s.inputs[a.id]),
            )
          )
            corners.set(key, { seed: { ...baseline, inputs }, keep });
        }
        if (corners.size >= allowance / 6) break;
      }
      if (corners.size >= allowance / 6) break;
    }
    searchEdges: for (const offset of [0, -1 / 32, 1 / 32, -1 / 64, 1 / 64]) {
      for (const { seed, keep } of corners.values()) {
        const value = coordinate(
          keep,
          seed.inputs[keep.id] + offset * (keep.high - keep.low),
        );
        if (value === undefined) continue;
        for (const end of [low, high]) {
          if (tested.size >= Math.floor(allowance / 3)) break searchEdges;
          probe(seed, end, { id: keep.id, value });
        }
      }
    }
    for (const fraction of [1, 0.5, 0.125]) {
      for (const seed of seeds)
        for (const end of [low, high]) {
          if (end === current) continue;
          if (!remaining()) {
            partial = true;
            break;
          }
          probe(
            seed,
            fraction === 1 ? end : current + fraction * (end - current),
          );
        }
    }
    if (!row.best) return;
    // A different input can take over as the bottleneck. Rebalance the
    // old variables locally rather than relying on the old optimum forever.
    const reserve = Math.min(18, Math.floor(allowance / 4));
    const polish = Math.min(12, Math.floor(allowance / 6));
    const axes = [...original, axis];
    // Put the most recent improving axis first and give it a few extra
    // bracket probes before spending more solves on inactive coordinates.
    let active: typeof axis | undefined;
    // Do not strand solves on narrow peaks. Polishing needs an improving
    // axis and a minimum-change search needs an actual match.
    const refine = () => (row.nearest ? reserve : 0) + (active ? polish : 0);
    for (
      let step = 1 / 32;
      step >= 1 / 65536 && remaining() > refine();
      step /= 2
    ) {
      const round = active
        ? [active, ...axes.filter((a) => a !== active)]
        : axes;
      for (const a of round) {
        if (remaining() <= refine()) break;
        const center: LeverReading = row.best;
        for (const direction of [-1, 1]) {
          const value = coordinate(
            a,
            center.inputs[a.id] + direction * step * (a.high - a.low),
          );
          if (value === undefined || value === center.inputs[a.id]) continue;
          if (a.id === input) probe(center, value);
          else probe(center, center.inputs[input], { id: a.id, value });
        }
        if (row.best !== center) {
          active = a;
          const width = (a.high - a.low) * step;
          for (const fraction of [-0.5, 0.5, -0.25, 0.25]) {
            if (remaining() <= refine()) break;
            const best: LeverReading = row.best;
            const value = coordinate(a, best.inputs[a.id] + fraction * width);
            if (value === undefined || value === best.inputs[a.id]) continue;
            if (a.id === input) probe(best, value);
            else probe(best, best.inputs[input], { id: a.id, value });
          }
        }
      }
    }
    // A maximum of competing margins can be a very narrow ridge. Refine
    // the closest bracket on the most recently productive coordinate.
    if (active) {
      const a = active;
      const sameLine = [...tested.values()].filter((r) =>
        axes.every(
          (v) => v.id === a.id || r.inputs[v.id] === row.best!.inputs[v.id],
        ),
      );
      const x = row.best.inputs[a.id];
      let left = sameLine.reduce(
        (l, r) => (r.inputs[a.id] < x ? Math.max(l, r.inputs[a.id]) : l),
        a.low,
      );
      let right = sameLine.reduce(
        (h, r) => (r.inputs[a.id] > x ? Math.min(h, r.inputs[a.id]) : h),
        a.high,
      );
      for (
        let j = 0;
        j < polish && remaining() > (row.nearest ? reserve : 0);
        j++
      ) {
        const best: LeverReading = row.best;
        const center = best.inputs[a.id];
        const below = center - left > right - center;
        const value = coordinate(
          a,
          center + ((below ? left : right) - center) / 2,
        );
        if (value === undefined || value === center) break;
        if (a.id === input) probe(best, value);
        else probe(best, best.inputs[input], { id: a.id, value });
        if (row.best === best) {
          if (below) left = value;
          else right = value;
        } else if (below) right = center;
        else left = center;
      }
    }
    // Recover some margin in the other goals before tightening the new
    // assumption. The most robust point can be a poor minimum-change seed.
    if (row.nearest) {
      const start = row.nearest;
      const distanceToStart = (r: LeverReading) =>
        original.reduce(
          (sum, v) =>
            sum +
            ((r.inputs[v.id] - start.inputs[v.id]) / (v.high - v.low)) ** 2,
          0,
        );
      const toward = seeds
        .slice()
        .sort((a, b) => distanceToStart(a) - distanceToStart(b))[0];
      let anchor = start;
      let near = 0,
        far = 1;
      const steps = Math.min(8, Math.floor(remaining() / 2));
      for (let i = 0; i < steps; i++) {
        const t = (near + far) / 2;
        const inputs: Record<string, number> = {};
        for (const v of original) {
          const x = start.inputs[v.id];
          const value = coordinate(v, x + t * (toward.inputs[v.id] - x));
          if (value === undefined) break;
          inputs[v.id] = value;
        }
        if (Object.keys(inputs).length !== original.length) break;
        const test = probe({ ...start, inputs }, start.inputs[input]);
        if (test?.match) {
          anchor = test;
          near = t;
        } else far = t;
      }
      // Follow a witnessed match toward the current value. Keep the best
      // observed moves, without assuming monotonicity between samples.
      let a = current,
        b = start.inputs[input];
      for (let round = 0; round < 18 && remaining() > 0; round++) {
        const point = probe(anchor, a + (b - a) / 2);
        if (!point || point.inputs[input] === a || point.inputs[input] === b)
          break;
        if (point.match) b = point.inputs[input];
        else a = point.inputs[input];
      }
    }
    row.reset = reading(
      solve(
        Object.fromEntries(original.map((v) => [v.id, row.best!.inputs[v.id]])),
        designs++,
      ),
    );
  }
  for (const [i, row] of rows.entries()) {
    screen(row, Math.floor((maximum - designs) / (rows.length - i)));
  }
  rows.sort((a, b) =>
    a.best && b.best
      ? compare(a.best, b.best)
      : Number(!!b.best) - Number(!!a.best),
  );
  return immutable({
    baseline,
    baselineMatches,
    designs,
    evaluations: designs * cost,
    partial,
    rows,
  });
}
