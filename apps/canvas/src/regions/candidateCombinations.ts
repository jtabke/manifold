import { immutable } from "../notebook/immutable.ts";
import type { Page } from "./document.ts";
import type { CrossoverPoint } from "./candidateCrossover.ts";
import {
  prepareInteractionSampler,
  type InteractionRequest,
} from "./candidateCrossover.ts";
import {
  interactionSweep,
  type InteractionFinding,
} from "./candidateInteractions.ts";

type Change = {
  input: string;
  label: string;
  unit: string;
  from: number;
  to: number;
};
export type CombinationFinding = InteractionFinding & {
  changes: Change[];
  baseline: CrossoverPoint;
  combined: CrossoverPoint;
  without: CrossoverPoint[];
  verifiedSubsets: number;
};
type Outcome = Pick<InteractionFinding, "kind" | "design">;

function outcome(
  point: CrossoverPoint,
  event: Outcome,
  request: InteractionRequest,
) {
  if (point.readings.some((r) => r.value === null)) return null;
  if (event.kind === "lead") return point.leader;
  const { value, pass } = point.readings[event.design!];
  if (event.kind === "check") return pass;
  if (value === null) return null;
  return request.mode === "max"
    ? value >= request.target!
    : value <= request.target!;
}

// Search is approximate. A reported reversal is stronger: evaluate the same
// discrete moves in every proper subset, including the empty baseline. Unknown
// readings and ties never count as evidence that a ranking was preserved.
export function discoverCombinations(
  page: Page,
  ids: readonly string[],
  request: InteractionRequest,
  trial?: Page,
) {
  const { sample, inputs, limit, cases } = prepareInteractionSampler(
    page,
    ids,
    request,
    trial,
  );
  const cache = new Map<string, CrossoverPoint>();
  const found = new Map<string, CombinationFinding>();
  const metrics: Outcome[] = [{ kind: "lead" }];
  for (const design of [0, 1] as const) {
    metrics.push({ kind: "check", design });
    if (request.target !== undefined) metrics.push({ kind: "target", design });
  }
  let tested = 0,
    truncated = false;
  const exhausted = Symbol("evaluation budget");
  function evaluate(changes: Change[]) {
    const values = Object.fromEntries(changes.map((c) => [c.input, c.to]));
    const key = JSON.stringify(values);
    const hit = cache.get(key);
    if (hit) return hit;
    if (cache.size >= limit) throw exhausted;
    const point = sample(values);
    cache.set(key, point);
    if (changes.length >= 3) tested++;
    return point;
  }

  function search() {
    if (inputs.length < 3 || limit < 8) {
      truncated = inputs.length >= 3;
      return;
    }
    const baseline = evaluate([]);
    const objectives = metrics.filter(
      (m) => outcome(baseline, m, request) !== null,
    );
    function investigate(moves: Change[], event: Outcome) {
      const original = outcome(baseline, event, request);
      const read = (set: Change[]) => outcome(evaluate(set), event, request);
      const changed = read(moves);
      if (changed === null || changed === original) return;
      // Remove irrelevant inputs before paying for the subset proof. Greedy
      // deletion alone would be unsound for a non-monotone system.
      let changes = moves;
      for (let i = moves.length - 1; i >= 0; i--) {
        const smaller = changes.filter((_, j) => j !== i);
        if (read(smaller) === changed) {
          if (smaller.length < 3) return;
          changes = smaller;
        }
      }
      const key = JSON.stringify([
        event.kind,
        event.design,
        ...changes.map((c) => c.input),
      ]);
      if (found.has(key)) return;
      const count = 2 ** changes.length;
      if (count > limit) {
        truncated = true;
        return;
      }
      // Enumerate without bitwise masks (which silently truncate to 32 bits).
      for (let mask = 1; mask < count - 1; mask++) {
        const subset = changes.filter((_, j) => Math.floor(mask / 2 ** j) % 2);
        if (read(subset) !== original) return;
      }
      const [x, y, ...rest] = changes;
      const samples = Math.min(15, Math.floor(Math.sqrt(limit)));
      const axis = (c: Change) =>
        interactionSweep(
          inputs.find((a) => a.input === c.input)!,
          c.to,
          samples,
        );
      const finding: CombinationFinding = {
        request: {
          ...request,
          pair: [...request.pair],
          ...axis(x),
          second: axis(y),
          held: rest.map(({ input, unit, to }) => ({ input, unit, value: to })),
        },
        ...event,
        x: x.to,
        y: y.to,
        changes,
        baseline,
        combined: evaluate(changes),
        without: changes.map((_, i) =>
          evaluate(changes.filter((_, j) => j !== i)),
        ),
        verifiedSubsets: count - 1,
      };
      found.set(key, finding);
    }

    // Try concerted moves, then mix directions deterministically. Probe the
    // full set as well as rotating smaller groups so a dominant pair cannot
    // mask an independent multi-input reversal. Share all subset evaluations.
    const n = inputs.length;
    const seen = new Set<string>();
    function probe(moves: Change[]) {
      if (moves.length < 3) return;
      const key = JSON.stringify(moves.map((c) => [c.input, c.to]));
      if (seen.has(key)) return;
      seen.add(key);
      for (const event of objectives) investigate(moves, event);
    }
    if (!objectives.length) return;
    let seed = 173;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const scales = [1 / 32, 1 / 8, 1 / 2, 1, 1 / 64, 1 / 16, 1 / 4, 3 / 4];
    // Direction proposals have a separate finite bound even when every
    // coordinate is on a boundary and many proposals coincide.
    for (let pass = 0; pass < Math.min(limit, Math.max(8, 4 * n)); pass++) {
      const directions = inputs.map((a, i) => {
        const plus =
          pass < 2
            ? pass === 1
            : pass < 4
              ? (i + pass) % 2 === 0
              : random() >= 0.5;
        if (a.current === a.high) return a.low;
        if (a.current === a.low) return a.high;
        return plus ? a.high : a.low;
      });
      for (const scale of scales) {
        const moves = inputs.flatMap((a, i) => {
          const end = directions[i];
          const ratio = pass < 4 ? scale : scale * (0.5 + 0.5 * random());
          const to = ratio === 1 ? end : a.current + (end - a.current) * ratio;
          if (
            !Number.isFinite(to) ||
            to === a.current ||
            to < a.low ||
            to > a.high
          )
            return [];
          return [
            {
              input: a.input,
              label: a.label,
              unit: a.unit,
              from: a.current,
              to,
            },
          ];
        });
        probe(moves);
        if (moves.length > 3) {
          const size = 3 + (pass % (moves.length - 3));
          const start = (pass + scales.indexOf(scale)) % moves.length;
          probe(
            moves.filter(
              (_, i) => (i + moves.length - start) % moves.length < size,
            ),
          );
        }
      }
    }
  }
  try {
    search();
  } catch (e) {
    if (e !== exhausted) throw e;
    truncated = true;
  }
  const findings = [...found.values()].sort(
    (a, b) =>
      Number(b.kind === "lead") - Number(a.kind === "lead") ||
      a.changes.length - b.changes.length,
  );
  return immutable({
    inputs: inputs.length,
    tested,
    evaluations: cache.size * 2 * cases,
    truncated,
    findings,
  });
}
