/** Critique checks that need only gate results, for any evaluable model. See
 * `modelCritique.ts` for the worksheet and its graph-based checks. */
import type { EvaluationPlan } from "./evaluationPlan.ts";
import { formatCompactNumber } from "./solverMath.ts";
import type { UnifiedEvalSummary } from "./unifiedSystem.ts";

export const CRITIQUE_KINDS = [
  "not-repeatable",
  "external-result-missing",
  "substituted-tool",
  "one-sided-decision",
  "inert-decision",
  "open-loop",
  "outside-bounds",
  "at-bound",
  "corner-specific-decision",
  "inert-corner",
  "thin-margin",
  "roles-missing",
] as const;

export type CritiqueKind = (typeof CRITIQUE_KINDS)[number];

export type CritiqueFinding = {
  id: string;
  kind: CritiqueKind;
  severity: "warning" | "info";
  /** Worksheet region, gate or scenario this finding is about. */
  target: string;
  label: string;
  summary: string;
  suggestion: string;
};

export type ModelCritiqueReport = {
  /** True when there are no warnings. Not a claim of physical validity. */
  ok: boolean;
  checkedDecisions: number;
  /** Decisions left unprobed because the limit was reached. */
  skippedDecisions: number;
  findings: CritiqueFinding[];
};

const MAX_DECISIONS = 24;
export const EFFECT = 1e-7;

export const DEFAULT_THIN_MARGIN = 0.02;

export type CritiqueInput = {
  id: string;
  name: string;
  value: number;
  /** Declared range, if any. */
  low?: number;
  high?: number;
  /** Range to probe when the input is a decision. */
  probe: readonly [number, number];
  show: (value: number) => string;
};

export type CritiqueCorner = {
  id: string;
  label: string;
  /** Inputs this corner sets itself. */
  sets: readonly string[];
  /** Decisions it holds as an unintended copy of the design. */
  copies: readonly string[];
};

export type CritiqueSubject = {
  base: UnifiedEvalSummary;
  /** Inputs with a declared range. */
  ranged: readonly CritiqueInput[];
  decisions: readonly CritiqueInput[];
  /** The original scenario first. Empty for a single scenario. */
  corners: readonly CritiqueCorner[];
  thinMargin: number;
  /** Larger is better. Undefined when the objective has no value there. */
  objective?: {
    label: string;
    at: (inputs: Readonly<Record<string, number>>) => number | undefined;
  };
  /** Values that hold in every probe, such as a solver's proposal. */
  trial?: Readonly<Record<string, number>>;
  /** How to act on missing roles in this kind of model. */
  rolesHint: string;
};

type Effect = { improved: string[]; worsened: string[] };

function compareGates(base: UnifiedEvalSummary, next: UnifiedEvalSummary) {
  const byId = new Map(next.gates.map((g) => [g.id, g]));
  const effect: Effect = { improved: [], worsened: [] };
  for (const g of base.gates) {
    if (g.unresolved) continue;
    const n = byId.get(g.id);
    if (!n || !Number.isFinite(n.relMargin)) {
      // A gate that stops resolving opposes the move.
      effect.worsened.push(g.label);
      continue;
    }
    const delta = n.relMargin - g.relMargin;
    if (delta > EFFECT) effect.improved.push(g.label);
    else if (delta < -EFFECT) effect.worsened.push(g.label);
  }
  return effect;
}

const listLabels = (labels: readonly string[]) => {
  const unique = [...new Set(labels)];
  const shown = unique.slice(0, 3).join(", ");
  return unique.length > 3 ? `${shown} and ${unique.length - 3} more` : shown;
};

export const critiqueFinding = (
  f: Omit<CritiqueFinding, "id">,
): CritiqueFinding => ({ id: `critique:${f.kind}:${f.target}`, ...f });

export function finishCritique(
  findings: CritiqueFinding[],
  checkedDecisions: number,
  decisions: number,
): ModelCritiqueReport {
  findings.sort(
    (a, b) =>
      Number(a.severity === "info") - Number(b.severity === "info") ||
      CRITIQUE_KINDS.indexOf(a.kind) - CRITIQUE_KINDS.indexOf(b.kind),
  );
  return {
    ok: findings.every((f) => f.severity !== "warning"),
    checkedDecisions,
    skippedDecisions: decisions - checkedDecisions,
    findings,
  };
}

export function* critiquePlan(
  subject: CritiqueSubject,
): EvaluationPlan<{ findings: CritiqueFinding[]; checkedDecisions: number }> {
  const { base, decisions, corners, objective } = subject;
  const trial = subject.trial ?? {};
  const findings: CritiqueFinding[] = [];
  const add = (f: Omit<CritiqueFinding, "id">) =>
    findings.push(critiqueFinding(f));

  if (base.gates.length > 0 && decisions.length === 0)
    add({
      kind: "roles-missing",
      severity: "info",
      target: "page",
      label: "Quantity roles",
      summary:
        "No input is marked as a decision, so missing trade-offs were not checked.",
      suggestion: subject.rolesHint,
    });

  // 1. Decisions: does the model contain a reason not to push each one?
  // Without a resolved gate there is nothing to judge a decision against.
  const probed = base.gates.some((g) => !g.unresolved)
    ? decisions.slice(0, MAX_DECISIONS)
    : [];
  const baseObjective = objective?.at(trial);
  for (const d of probed) {
    const x = d.value;
    const scale = Math.max(Math.abs(x), 1e-6);
    const [lo, hi] = d.probe;
    const probe = function* (
      limit: number,
    ): EvaluationPlan<Effect | undefined> {
      if (Math.abs(limit - x) <= 1e-6 * scale) return undefined;
      const effect: Effect = { improved: [], worsened: [] };
      const points = [0.05, 0.5, 1].map((f) => ({
        inputs: { ...trial, [d.id]: x + f * (limit - x) },
      }));
      const results = yield points;
      points.forEach(({ inputs }, i) => {
        const step = compareGates(base, results[i]);
        effect.improved.push(...step.improved);
        effect.worsened.push(...step.worsened);
        if (!objective || baseObjective === undefined) return;
        const o = objective.at(inputs);
        const tol = EFFECT * Math.max(1, Math.abs(baseObjective));
        if (o === undefined || o < baseObjective - tol)
          effect.worsened.push(objective.label);
        else if (o > baseObjective + tol) effect.improved.push(objective.label);
      });
      return effect;
    };
    const down = lo < x ? yield* probe(lo) : undefined;
    const up = hi > x ? yield* probe(hi) : undefined;
    if (![down, up].some((e) => e?.improved.length || e?.worsened.length)) {
      if (down || up)
        add({
          kind: "inert-decision",
          severity: "warning",
          target: d.id,
          label: d.name,
          summary: `Changing ${d.name} across its range affects no gate, so results give no guidance on it.`,
          suggestion: `Connect ${d.name} to the physics it changes, add the check it should satisfy, or stop treating it as a decision.`,
        });
    } else {
      const free = [
        { word: "Decreasing", effect: down },
        { word: "Increasing", effect: up },
      ].find((e) => e.effect?.improved.length && !e.effect.worsened.length);
      if (free)
        add({
          kind: "one-sided-decision",
          severity: "warning",
          target: d.id,
          label: d.name,
          summary: `${free.word} ${d.name} improves ${listLabels(free.effect!.improved)} and makes no gate worse anywhere in its range. A solver can exploit this for free.`,
          suggestion: `Ask what ${free.word.toLowerCase()} ${d.name} costs in reality (performance, mass, cost, manufacturability) and add that equation or limit.`,
        });
    }

    const tol = 1e-6 * Math.max(scale, hi - lo);
    const atLow = d.low !== undefined && Math.abs(x - d.low) <= tol;
    const atHigh = d.high !== undefined && Math.abs(x - d.high) <= tol;
    if (atLow || atHigh)
      add({
        kind: "at-bound",
        severity: "info",
        target: d.id,
        label: d.name,
        summary: `${d.name} = ${d.show(x)} sits on its ${atLow ? "lower" : "upper"} bound. The bound, not the physics, is choosing this value.`,
        suggestion: "Confirm the bound is a real limit, or model what sets it.",
      });
  }

  // 2. Any quantity with a declared range must be inside it.
  for (const r of subject.ranged) {
    const x = r.value;
    const tol = 1e-9 * Math.max(1e-6, Math.abs(x));
    if (
      (r.low === undefined || x >= r.low - tol) &&
      (r.high === undefined || x <= r.high + tol)
    )
      continue;
    const end = (v?: number) => (v === undefined ? "unbounded" : r.show(v));
    add({
      kind: "outside-bounds",
      severity: "warning",
      target: r.id,
      label: r.name,
      summary: `${r.name} = ${r.show(x)} is outside its declared range of ${end(r.low)} to ${end(r.high)}.`,
      suggestion:
        "Bring the value inside the range or justify a wider range before relying on the result.",
    });
  }

  // 3. Corners must change something, and must not hide a design choice.
  if (corners.length > 1) {
    const [original, ...others] = corners;
    const names = new Map(decisions.map((d) => [d.id, d.name]));
    const reference = new Map(
      base.gates
        .filter((g) => g.scenarioId === original.id)
        .map((g) => [g.baseId, g.relMargin]),
    );
    for (const corner of others) {
      const gates = base.gates.filter((g) => g.scenarioId === corner.id);
      if (
        gates.length > 0 &&
        corner.sets.length > 0 &&
        gates.every(
          (g) =>
            Math.abs((reference.get(g.baseId) ?? Infinity) - g.relMargin) <=
            EFFECT,
        )
      )
        add({
          kind: "inert-corner",
          severity: "warning",
          target: corner.id,
          label: corner.label,
          summary: `Corner "${corner.label}" gives the same result as "${original.label}" on every gate, so it tests nothing.`,
          suggestion:
            "Connect the inputs this corner changes to a checked result, or remove the corner.",
        });
      const copied = corner.copies.filter((id) => names.has(id));
      if (copied.length)
        add({
          kind: "corner-specific-decision",
          severity: "warning",
          target: corner.id,
          label: corner.label,
          summary: `"${corner.label}" keeps its own copy of ${listLabels(copied.map((id) => names.get(id)!))}. Changes to the original design will not reach it.`,
          suggestion:
            "If this is an operating corner of the same design, make it follow Original with inheritScenario. If it is a separate alternative, judge it on its own.",
        });
      for (const id of corner.sets) {
        const name = names.get(id);
        if (!name) continue;
        add({
          kind: "corner-specific-decision",
          severity: "warning",
          target: id,
          label: name,
          summary: `Corner "${corner.label}" sets its own value for decision ${name}. Changes to the original design will not reach that corner.`,
          suggestion:
            "Use one value in every corner unless this can really be adjusted in operation.",
        });
      }
    }
  }

  // 4. Gates that pass only just.
  for (const g of base.gates)
    if (g.pass && g.relMargin < subject.thinMargin)
      add({
        kind: "thin-margin",
        severity: "warning",
        target: g.id,
        label: g.label,
        summary: `${g.label}${corners.length > 1 ? ` (${g.scenarioLabel})` : ""} passes with ${formatCompactNumber(Math.max(0, g.relMargin) * 100)}% margin. Normal variation could fail it.`,
        suggestion:
          "Run yield or rbdo with realistic tolerances before accepting this design.",
      });
  return { findings, checkedDecisions: probed.length };
}
