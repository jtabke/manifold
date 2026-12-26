/** The flip search itself, for any evaluable model. See `decisionFlip.ts`. */
import type { EvaluationPlan, EvaluationPoint } from "./evaluationPlan.ts";
import type { QuantityRole } from "./quantityRoles.ts";
import { formatCompactNumber } from "./solverMath.ts";
import type { UnifiedEvalSummary } from "./unifiedSystem.ts";

export type AssumptionFlip = {
  /** Assumption value at the flip, SI. */
  value: number;
  /** Change from the assumed value, SI. */
  delta: number;
  /** Assumed value in the corner where the result flips. */
  assumedText: string;
  /** Null for values that have no meaningful percentage. */
  changePct: number | null;
  valueText: string;
  deltaText: string;
  /** First gate to change its result, and the corner it belongs to. */
  gate: string;
  scenario: string;
};

export type FlipAssumption = {
  id: string;
  name: string;
  /** `input` is a stated value; `model` is the result of an equation. */
  kind: "input" | "model";
  role?: QuantityRole;
  assumedText: string;
  up?: AssumptionFlip;
  down?: AssumptionFlip;
  /** `could-flip` and `holds` compare the flip with a stated range. */
  verdict: "could-flip" | "holds" | "no-stated-range";
  range?: [number, number];
  summary: string;
};

export type DecisionFlipResult = {
  /** Verdict being tested. `unresolved` and `no-gates` cannot be tested. */
  decision: "passes" | "fails" | "unresolved" | "no-gates";
  summary: string;
  tested: number;
  assumptions: FlipAssumption[];
  /** Assumptions that flip but were cut by `limit`. */
  omitted: number;
  /** No flip found within the tested span. */
  insensitive: { id: string; name: string; span: string }[];
  untested: { id: string; name: string; reason: string }[];
};

export type FlipCandidate = {
  id: string;
  name: string;
  /** `input` moves a stated value; `model` moves a computed result. */
  kind: "input" | "model";
  role?: QuantityRole;
  /** Evaluator input that carries the change. */
  handle: string;
  /** `scale` multiplies; `shift` adds, for absolute temperatures and zeros. */
  mode: "scale" | "shift";
  range?: [number, number];
  nominal: number;
  /** Span to search for a `shift` without a stated range; 0 for none. */
  shiftSpan: number;
  /** Size to compare a `shift` with when ranking. */
  readingSize: number;
  nominalIn: (scenarioId: string) => number;
  show: (value: number, difference?: boolean) => string;
};

export type FlipSubject = {
  base: UnifiedEvalSummary;
  candidates: readonly FlipCandidate[];
  untested: DecisionFlipResult["untested"];
  /** Every scenario evaluated, and the one plain inputs apply to. */
  scenarioIds: readonly string[];
  activeId: string;
  maxFactor: number;
  limit: number;
  bisections?: number;
};

const SCAN_STEPS = 16;
export const MAX_ASSUMPTIONS = 96;
export const MAX_SHIFT_K = 100;

export function emptyFlip(
  decision: DecisionFlipResult["decision"],
  summary: string,
): DecisionFlipResult {
  return {
    decision,
    summary,
    tested: 0,
    assumptions: [],
    omitted: 0,
    insensitive: [],
    untested: [],
  };
}

export function validateFlipLimits(options: {
  maxFactor?: number;
  limit?: number;
}) {
  const maxFactor = options.maxFactor ?? 3;
  if (!Number.isFinite(maxFactor) || maxFactor < 1.01 || maxFactor > 100)
    throw Error("Use a maxFactor between 1.01 and 100.");
  const limit = options.limit ?? 12;
  if (!Number.isInteger(limit) || limit < 1 || limit > 64)
    throw Error("Use a limit between 1 and 64.");
  return { maxFactor, limit };
}

/** Null when the present result can be tested; otherwise the final answer. */
export function untestableFlip(
  present: UnifiedEvalSummary,
): DecisionFlipResult | null {
  if (!present.gates.length)
    return emptyFlip(
      "no-gates",
      "The model has no checks or limits, so there is no verdict to test.",
    );
  if (present.gates.some((g) => g.unresolved))
    return emptyFlip(
      "unresolved",
      "Some gates have no result. Resolve them before testing assumptions.",
    );
  return null;
}

export function* flipPlan(
  subject: FlipSubject,
): EvaluationPlan<DecisionFlipResult> {
  const { base, candidates, maxFactor, limit } = subject;
  const untested = [...subject.untested];
  const several = subject.scenarioIds.length > 1;
  const bisections = subject.bisections ?? 30;
  const basePasses = new Map(base.gates.map((g) => [g.id, g.pass]));

  /** `x` is a factor for `scale` and an offset for `shift`. */
  const pointAt = (c: FlipCandidate, x: number): EvaluationPoint => {
    if (c.kind === "model") return { inputs: { [c.handle]: x } };
    const moved = (value: number) =>
      c.mode === "scale" ? value * x : value + x;
    return {
      inputs: { [c.id]: moved(c.nominal) },
      // Every corner sees the same error in its own value.
      cornerInputs: Object.fromEntries(
        subject.scenarioIds
          .filter((id) => id !== subject.activeId)
          .map((id) => [id, { [c.id]: moved(c.nominalIn(id)) }]),
      ),
    };
  };
  type Hit = { x: number; summary: UnifiedEvalSummary };
  const flipped = (s: UnifiedEvalSummary) => s.pass !== base.pass;

  const search = function* (
    c: FlipCandidate,
    direction: 1 | -1,
  ): EvaluationPlan<Hit | "unresolved" | undefined> {
    const { nominal } = c;
    // Cover any stated range as well as the default span.
    const edge = c.range?.[direction > 0 ? 1 : 0];
    let at: (t: number) => number;
    if (c.mode === "scale") {
      // A negative value grows more negative as its factor rises.
      const growFactor = direction > 0 ? nominal > 0 : nominal < 0;
      let factor = growFactor ? maxFactor : 1 / maxFactor;
      if (edge !== undefined) {
        const f = edge / nominal;
        if (Number.isFinite(f) && f > 0)
          factor = growFactor ? Math.max(factor, f) : Math.min(factor, f);
      }
      at = (t) => Math.exp(Math.log(factor) * t);
    } else {
      const spanTo = edge === undefined ? 0 : edge - nominal;
      const span = c.shiftSpan
        ? direction * Math.max(c.shiftSpan, direction * spanTo)
        : spanTo;
      if (!span) return undefined;
      at = (t) => span * t;
    }
    let lo = 0;
    for (let i = 1; i <= SCAN_STEPS; i++) {
      // Quadratic spacing looks harder at small errors.
      const t = (i / SCAN_STEPS) ** 2;
      const [s] = yield [pointAt(c, at(t))];
      if (s.gates.some((g) => g.unresolved)) return "unresolved" as const;
      if (!flipped(s)) {
        lo = t;
        continue;
      }
      let hi = t;
      let found = s;
      for (let n = 0; n < bisections; n++) {
        const mid = (lo + hi) / 2;
        const [m] = yield [pointAt(c, at(mid))];
        if (flipped(m)) {
          hi = mid;
          found = m;
        } else lo = mid;
      }
      return { x: at(hi), summary: found };
    }
    return undefined;
  };

  const describe = (c: FlipCandidate, hit: Hit): AssumptionFlip => {
    const gate =
      hit.summary.gates.find((g) => basePasses.get(g.id) !== g.pass) ??
      hit.summary.gates[0];
    const assumed = c.nominalIn(gate.scenarioId);
    const value = c.mode === "scale" ? assumed * hit.x : assumed + hit.x;
    const delta = value - assumed;
    return {
      value,
      delta,
      changePct: c.mode === "scale" ? (hit.x - 1) * 100 : null,
      assumedText: c.show(assumed),
      valueText: c.show(value),
      deltaText: c.show(delta, true),
      gate: gate.label,
      scenario: gate.scenarioLabel,
    };
  };

  const word = base.pass ? "stops passing" : "starts to pass";
  const found: (FlipAssumption & { tightness: number })[] = [];
  const insensitive: DecisionFlipResult["insensitive"] = [];
  let tested = 0;
  for (const c of candidates) {
    const up = yield* search(c, 1);
    const down = yield* search(c, -1);
    if (up === "unresolved" || down === "unresolved") {
      untested.push({
        id: c.id,
        name: c.name,
        reason: "the model has no result when this moves",
      });
      continue;
    }
    tested++;
    if (!up && !down) {
      insensitive.push({
        id: c.id,
        name: c.name,
        span: c.range
          ? "its stated range and the default span"
          : c.mode === "scale"
            ? `×${formatCompactNumber(1 / maxFactor)} to ×${formatCompactNumber(maxFactor)}`
            : `±${MAX_SHIFT_K} K`,
      });
      continue;
    }
    const flips = {
      ...(up ? { up: describe(c, up) } : {}),
      ...(down ? { down: describe(c, down) } : {}),
    };
    const tightnessOf = (hit?: { x: number }) => {
      if (!hit) return Infinity;
      if (c.mode === "scale") return Math.abs(Math.log(hit.x));
      return Math.abs(hit.x) / c.readingSize;
    };
    const [tu, td] = [tightnessOf(up), tightnessOf(down)];
    const nearest = tu <= td ? flips.up! : flips.down!;
    const reachable =
      c.range &&
      [flips.up, flips.down].some(
        (f) => f && f.value >= c.range![0] && f.value <= c.range![1],
      );
    const verdict = !c.range
      ? "no-stated-range"
      : reachable
        ? "could-flip"
        : "holds";
    const change =
      nearest.changePct === null
        ? nearest.deltaText
        : `${formatCompactNumber(Math.abs(nearest.changePct))}% (${nearest.deltaText.replace(/^-/, "")})`;
    const direction = nearest.delta > 0 ? "higher" : "lower";
    found.push({
      id: c.id,
      name: c.name,
      kind: c.kind,
      ...(c.role ? { role: c.role } : {}),
      assumedText: nearest.assumedText,
      ...flips,
      verdict,
      ...(c.range ? { range: c.range } : {}),
      summary: `The design ${word} if ${c.name} is ${change.replace(/^-/, "")} ${direction} than ${c.kind === "input" ? "assumed" : "modelled"}: ${nearest.gate}${several ? ` (${nearest.scenario})` : ""}.${
        verdict === "could-flip"
          ? " Your stated range allows this."
          : verdict === "holds"
            ? " Your stated range rules this out."
            : ""
      }`,
      tightness: Math.min(tu, td),
    });
  }
  // What a stated range allows matters most; what it rules out matters least.
  const order = { "could-flip": 0, "no-stated-range": 1, holds: 2 };
  found.sort(
    (a, b) => order[a.verdict] - order[b.verdict] || a.tightness - b.tightness,
  );
  const assumptions = found
    .slice(0, limit)
    .map(({ tightness: _, ...assumption }) => assumption);
  return {
    decision: base.pass ? "passes" : "fails",
    summary: found.length
      ? found[0].summary
      : `No single assumption tested reverses the result: the design ${base.pass ? "passes" : "fails"} throughout.`,
    tested,
    assumptions,
    omitted: found.length - assumptions.length,
    insensitive,
    untested,
  };
}
