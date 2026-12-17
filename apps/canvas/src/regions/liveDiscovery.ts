import { immutable } from "../notebook/immutable.ts";
import { adaptiveCapacity } from "./adaptiveSampling.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import {
  createLiveSolver,
  type LiveRequest,
  type LiveResult,
} from "./liveDesign.ts";
import type { Variation } from "./designStress.ts";

export type DiscoveryPoint = {
  inputs: Record<string, number>;
  score: number | null;
  scores: (number | null)[];
  match: boolean;
  pass: boolean | null;
  changed: string[];
  caseIndex: number | null;
  variation?: Variation;
  missed: string[];
  failed: string[];
};

export type DiscoveryRisk = {
  id: string;
  inside: DiscoveryPoint;
  outside: DiscoveryPoint;
  distance: number;
  rebalanced?: DiscoveryPoint;
  rebalanceBudget?: number;
};

export type LiveDiscovery = {
  current: DiscoveryPoint;
  improvements: DiscoveryPoint[];
  risks: DiscoveryRisk[];
  budget: number;
  evaluations: number;
  currentEvaluations: number;
  tested: string[];
  untested: string[];
  unresolved: number;
};

type Axis = EngineeringProblem["space"]["variables"][number];
const distance = (a: Axis, from: DiscoveryPoint, to: DiscoveryPoint) =>
  Math.abs(from.inputs[a.id] - to.inputs[a.id]) / (a.high - a.low);
const resolved = (p: DiscoveryPoint) =>
  p.pass !== null && !p.scores.includes(null);

// A risk is two witnessed decisions on the same one-dimensional slice.
// Interpolation only proposes another evaluation. No monotonicity assumption
// is needed, and no claim is made about the untested interval.
function crossing(
  inside: DiscoveryPoint,
  outside: DiscoveryPoint,
  limit?: number,
) {
  if (limit !== undefined && inside.score !== outside.score) {
    const t = (limit - inside.score!) / (outside.score! - inside.score!);
    // Use a tiny displacement when already at the limit. Otherwise
    // safeguard the secant against long plateaus hiding a second bottleneck.
    if (t >= 0 && t <= 1) {
      if (t < 1e-5) return 0.0001;
      if (t > 1 - 1e-5) return 0.9999;
      if (!inside.changed.length || (t > 0.1 && t < 0.9)) return t;
    }
  }
  return 0.5;
}

export function discoverLive(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
): LiveDiscovery {
  return solveAndDiscoverLive(page, problem, request).discovery;
}

/** Reuse the exact live solve and its compiled model. The follow-up study
 * gets at most one additional adaptive budget, including all line searches.
 * Samples are counterfactuals; they never mutate the current live request. */
export function solveAndDiscoverLive(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
): { live: LiveResult; discovery: LiveDiscovery } {
  const solve = createLiveSolver(page, problem, request?.stress);
  const live = solve(request);
  const { space } = problem;
  const { variables } = space;
  const ids = variables.map((a) => a.id);
  const goals = [space.objective, ...(space.objectives ?? [])];
  const index = goals.findIndex((g) => g.id === request.objective);
  const sign = goals[index].mode === "max" ? 1 : -1;
  const extra = Math.min(
    192,
    adaptiveCapacity(space, request.stress ? problem.stress : undefined),
  );
  const budget = live.evaluations + extra;
  let evaluations = live.evaluations,
    unresolved = 0;
  function compact({ point, match }: LiveResult): DiscoveryPoint {
    const variation = point.stress?.limiting[index];
    const result: DiscoveryPoint = {
      inputs: point.inputs,
      score: point.scores[index],
      scores: point.scores,
      match,
      pass: point.pass,
      changed: ids.filter((id) => point.inputs[id] !== live.point.inputs[id]),
      caseIndex: point.worstCases[index],
      ...(variation && {
        variation: { kind: variation.kind, index: variation.index },
      }),
      missed: goals.flatMap(({ id, mode }, i) => {
        const score = point.scores[i],
          limit = request.limits[id];
        return limit !== undefined &&
          score !== null &&
          (mode === "max" ? score < limit : score > limit)
          ? [id]
          : [];
      }),
      failed: [
        ...new Set(
          point.cases.flatMap((c) =>
            c.checks.filter((k) => k.pass === false).map((k) => k.id),
          ),
        ),
      ],
    };
    if (!resolved(result)) unresolved++;
    return result;
  }
  const current = compact(live);
  function compare(a: DiscoveryPoint, b: DiscoveryPoint) {
    return (
      Number(b.match) - Number(a.match) ||
      a.missed.length - b.missed.length ||
      sign * (b.score! - a.score!) ||
      a.changed.length - b.changed.length
    );
  }
  // Near a shared bottleneck different operations can report the same score
  // a few ulps apart. Test exact target decisions first, then ignore numerical
  // chatter when deciding whether the objective itself improved.
  function gains(a: number, b: number, direction: number) {
    return (
      direction * (a - b) >
      Number.EPSILON * 32 * Math.max(Math.abs(a), Math.abs(b))
    );
  }
  // Keep the best point for each distinct set of changes. Never suggest a
  // regression on a met limit, even when the selected objective improves.
  const improvements = new Map<string, DiscoveryPoint>();
  function consider(p: DiscoveryPoint) {
    if (
      !p.pass ||
      !p.changed.length ||
      p.missed.some((id) => !current.missed.includes(id))
    )
      return;
    if (
      current.pass &&
      p.missed.length === current.missed.length &&
      !gains(p.score!, current.score!, sign)
    )
      return;
    const key = JSON.stringify(p.changed);
    const previous = improvements.get(key);
    if (!previous || compare(p, previous) < 0) improvements.set(key, p);
  }

  const remaining = () => budget - evaluations;
  const visited = new Set<string>();
  function trial(
    inputs: DiscoveryPoint["inputs"],
    free: string[] = [],
    allowance = 1,
  ) {
    if (remaining() <= 0) return;
    if (!free.length) {
      const key = ids.map((id) => inputs[id]).join(",");
      if (visited.has(key)) return;
      visited.add(key);
    }
    const result = solve({
      ...request,
      inputs,
      free,
      budget: Math.min(remaining(), allowance),
    });
    evaluations += result.evaluations;
    const p = compact(result);
    consider(p);
    return p;
  }
  const tested = new Set<string>();
  type Side = {
    axis: Axis;
    end: number;
    inside: DiscoveryPoint;
    outside?: DiscoveryPoint;
  };
  const sides: Side[] = [];
  // Visit the longer side of every input before trying the opposite side.
  for (const shorter of [false, true])
    for (const axis of variables) {
      const start = current.inputs[axis.id];
      const lowerIsLonger = start - axis.low > axis.high - start;
      const end = lowerIsLonger !== shorter ? axis.low : axis.high;
      if (start !== end) sides.push({ axis, end, inside: current });
    }
  const latent = new Map<string, DiscoveryPoint>();
  function probe(side: Side, x: number) {
    const { axis: a } = side;
    const p = trial({ ...current.inputs, [a.id]: x });
    if (!p?.changed.length) return false;
    tested.add(a.id);
    if (!resolved(p)) return false;
    // On a flat objective another bottleneck can mask a helpful input.
    // Preserve the first (endpoint) move that helps another declared goal
    // without degrading any goal. Only its measured joint outcome can win.
    if (!latent.has(a.id) && p.pass && current.pass) {
      const improves = (from: DiscoveryPoint, to: DiscoveryPoint) =>
        goals.some(({ mode }, i) =>
          gains(to.scores[i]!, from.scores[i]!, mode === "max" ? 1 : -1),
        );
      if (improves(current, p) && !improves(p, current)) latent.set(a.id, p);
    }
    if (current.match) {
      const d = distance(a, current, p);
      if (
        !p.match &&
        (!side.outside || d < distance(a, current, side.outside))
      ) {
        side.outside = p;
        if (distance(a, current, side.inside) > d) side.inside = current;
      } else if (
        p.match &&
        d > distance(a, current, side.inside) &&
        (!side.outside || d < distance(a, current, side.outside))
      )
        side.inside = p;
    }
    return true;
  }
  for (const fraction of [1, 1 / 16, 1 / 2]) {
    for (const side of sides) {
      if (!remaining() || (fraction !== 1 && remaining() < extra * 0.65)) break;
      const start = current.inputs[side.axis.id];
      probe(
        side,
        fraction === 1 ? side.end : start + (side.end - start) * fraction,
      );
    }
  }
  function risks() {
    const byId = new Map<string, DiscoveryRisk>();
    for (const { axis, inside, outside } of sides) {
      if (!outside) continue;
      const d = distance(axis, current, outside);
      if (d < (byId.get(axis.id)?.distance ?? Infinity))
        byId.set(axis.id, { id: axis.id, inside, outside, distance: d });
    }
    return [...byId.values()].sort((a, b) => a.distance - b.distance);
  }

  // An interior maximum can sit between two failing endpoints. Probe the
  // most exposed axis even if neither endpoint improves the original.
  const best = () => [...improvements.values()].sort(compare);
  const refine = risks()[0]?.id ?? best()[0]?.changed[0] ?? ids[0];
  const reserve =
    request.free.length &&
    risks().some((r) => request.free.some((id) => id !== r.id))
      ? Math.min(48, Math.floor(remaining() / 4))
      : 0;
  if (
    remaining() > reserve + 4 &&
    !(request.free.length === 1 && request.free[0] === refine)
  )
    trial(
      current.inputs,
      [refine],
      Math.min(24, Math.floor((remaining() - reserve) / 3)),
    );

  if (ids.length > 1 && remaining() > reserve + 4) {
    const before = remaining();
    // Combine improvements observed in isolation. Complementary corners
    // cover coupled moves that have zero benefit in either input alone.
    const joint = { ...current.inputs };
    for (const [id, p] of latent) joint[id] = p.inputs[id];
    for (const p of best())
      if (p.changed.length === 1) joint[p.changed[0]] = p.inputs[p.changed[0]];
    if (ids.some((id) => joint[id] !== current.inputs[id])) trial(joint);
    if (
      !current.match &&
      request.free.length &&
      ids.some(
        (id) => !request.free.includes(id) && joint[id] !== current.inputs[id],
      )
    ) {
      // Moving every promising coordinate together can overshoot a narrow
      // feasible strip. Resize the Auto inputs around the held changes.
      for (const id of request.free) joint[id] = current.inputs[id];
      trial(
        joint,
        request.free,
        Math.min(request.budget, 24, Math.floor(remaining() / 2)),
      );
    }
    const patterns = Math.min(
      Math.ceil(Math.log2(ids.length)),
      Math.floor((remaining() - reserve) / 8),
    );
    for (let bit = 0; bit < patterns; bit++) {
      for (const reverse of [0, 1]) {
        trial(
          Object.fromEntries(
            variables.map((a, i) => [
              a.id,
              ((i >> bit) & 1) === reverse ? a.low : a.high,
            ]),
          ),
        );
      }
    }
    // Continuous refinement across all axes, including combinations of
    // more than two. Leave enough observations to refine measured risks.
    const share = risks().length ? 0.38 : 1;
    const allowance =
      Math.floor((before - reserve) * share) - (before - remaining());
    if (allowance > 1)
      trial(best()[0]?.inputs ?? current.inputs, ids, allowance);
  }

  // Interleave refinements across both directions. A side with a failed
  // or unresolved midpoint retains only its last measured bracket.
  let active = sides.filter((side) => !!side.outside);
  while (active.length && remaining() > reserve) {
    active.sort(
      (a, b) =>
        distance(a.axis, current, a.outside!) -
        distance(b.axis, current, b.outside!),
    );
    active = active.filter((side) => {
      if (remaining() <= reserve) return false;
      const { inside, outside, axis } = side;
      const x = inside.inputs[axis.id],
        y = outside!.inputs[axis.id];
      const t = crossing(
        inside,
        outside!,
        outside!.missed.includes(request.objective)
          ? request.limits[request.objective]
          : undefined,
      );
      const proposed = x + t * (y - x);
      return (
        distance(axis, inside, outside!) > 1e-7 &&
        proposed !== x &&
        proposed !== y &&
        probe(side, proposed)
      );
    });
  }
  const nearest = risks().slice(0, 6);
  const movable = nearest.filter((r) => request.free.some((id) => id !== r.id));
  for (const r of movable) {
    const allowance = Math.min(request.budget, 24, remaining());
    if (allowance < 2) break;
    const free = request.free.filter((id) => id !== r.id);
    r.rebalanced = trial(r.outside.inputs, free, allowance);
    r.rebalanceBudget = allowance;
  }
  return {
    live,
    discovery: immutable({
      current,
      improvements: best().slice(0, 6),
      risks: nearest,
      budget,
      evaluations,
      currentEvaluations: live.evaluations,
      tested: [...tested],
      untested: ids.filter((id) => !tested.has(id)),
      unresolved,
    }),
  };
}
