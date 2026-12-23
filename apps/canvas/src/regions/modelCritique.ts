/** Model critique: checks whether a passing result deserves belief.
 *
 * A solver exploits whatever a model omits. This module cannot know which physics
 * is missing, but omissions leave structural traces that can be detected without
 * domain knowledge: a design choice with no downside, a computed quantity that
 * should feed back and does not, a choice that affects nothing, a corner that
 * changes nothing, a value outside its declared range, or a limit with no margin.
 * Findings are questions for an engineer, not proof that a model is wrong; an
 * empty report is not evidence of physical validity. */
import type { Quantity } from "../notebook/math.ts";
import { conservationNetworkReferences } from "./conservationPorts.ts";
import {
  DEFAULT_THIN_MARGIN,
  EFFECT,
  critiqueFinding,
  critiquePlan,
  finishCritique,
  type CritiqueFinding,
  type CritiqueInput,
  type ModelCritiqueReport,
} from "./critiquePlan.ts";
import { runPlan } from "./evaluationPlan.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { evaluateExternalNodeStatus } from "./externalComputeNode.ts";
import { liveViewReferences } from "./liveView.ts";
import { regionByIdMap, resolveQuantityBounds } from "./quantityRoles.ts";
import { responseQuantity } from "./responsePlot.ts";
import { formatCompactNumber } from "./solverMath.ts";
import { createUnifiedEvaluator } from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  externalReceiptFor,
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

export {
  CRITIQUE_KINDS,
  type CritiqueFinding,
  type CritiqueKind,
  type ModelCritiqueReport,
} from "./critiquePlan.ts";

export type ModelCritiqueOptions = {
  allScenarios?: boolean;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  /** Trial input values (region ID -> SI value), e.g. a solver's proposal. */
  inputs?: Readonly<Record<string, number>>;
  /** Extra inputs to treat as decisions, e.g. those a solver changed. */
  decisionIds?: readonly string[];
  objective?: { id: string; mode: "min" | "max" };
  /** Relative margin below which a passing gate counts as thin (default 0.02). */
  thinMargin?: number;
};

// Quantities that normally accumulate or feed back through a system: a larger
// battery adds mass, a loss adds load. Lengths, times and ratios usually do not.
const FEEDBACK_DIMENSIONS = new Map([
  ["1,0,0,0", "mass"],
  ["1,1,-2,0", "force"],
  ["1,2,-2,0", "energy"],
  ["1,2,-3,0", "power"],
]);

function feedbackKind(q: Quantity): string | undefined {
  const d = [...q.dimension];
  while (d.length > 4 && d[d.length - 1] === 0) d.pop();
  return FEEDBACK_DIMENSIONS.get(d.join(","));
}

/** Everything consumed by a check, panel, network, closure or other equation. */
function consumedRegionIds(page: Page, p: Projection): Set<string> {
  const used = new Set<string>();
  for (const r of page.regions) {
    if (r.liveView)
      for (const id of liveViewReferences(r.liveView)) used.add(id);
    if (p.kinds[r.id] === "equation" || p.kinds[r.id] === "constraint") {
      for (const id of ancestors(p, r.id)) if (id !== r.id) used.add(id);
      const st = p.statements.get(r.id);
      if (st && p.kinds[r.id] === "constraint") {
        const subject = p.bindings[r.id]?.[st.name] ?? p.sources[st.name]?.[0];
        if (subject) used.add(subject);
      }
    }
  }
  for (const net of page.networks ?? [])
    for (const id of conservationNetworkReferences(net)) used.add(id);
  for (const c of page.closures ?? [])
    if (c.enabled !== false) used.add(c.targetId);
  return used;
}

export function analyzeModelCritique(
  page: Page,
  options: ModelCritiqueOptions = {},
): ModelCritiqueReport {
  const allScenarios =
    options.allScenarios !== false && page.contexts.length > 1;
  const thin = options.thinMargin ?? DEFAULT_THIN_MARGIN;
  if (!Number.isFinite(thin) || thin < 0 || thin > 1)
    throw Error("Use a thinMargin between 0 and 1.");
  const p = project(page);
  const byId = regionByIdMap(page);
  const findings: CritiqueFinding[] = [];
  const add = (f: Omit<CritiqueFinding, "id">) =>
    findings.push(critiqueFinding(f));
  const nameOf = (id: string) =>
    p.statements.get(id)?.name || byId.get(id)?.label || id;

  const closureInputs = new Set(
    (page.closures ?? [])
      .filter((c) => c.enabled !== false)
      .map((c) => c.inputId),
  );
  const trial = { ...options.inputs };
  const evaluator = createUnifiedEvaluator(page, {
    includeGeometry: options.includeGeometry,
    includeTransient: options.includeTransient,
    allScenarios,
  });
  const base = evaluator.evaluate(trial);

  const objective = options.objective;
  const objectiveSolver = objective
    ? worksheetProjection.studySolver(page, [
        objective.id,
        ...page.regions
          .filter((r) => canVaryInput(page, p, r.id))
          .map((r) => r.id),
      ])
    : undefined;
  const objectiveAt = (inputs: Readonly<Record<string, number>>) => {
    if (!objective || !objectiveSolver) return undefined;
    const overrides: Record<string, Quantity> = {};
    for (const [id, value] of Object.entries(inputs)) {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (st && q) overrides[st.name] = { ...q, value };
    }
    const v = objectiveSolver(overrides).values.get(
      nameOf(objective.id),
    )?.value;
    return v === undefined || !Number.isFinite(v)
      ? undefined
      : objective.mode === "min"
        ? -v
        : v;
  };

  const explicitDecisions = page.regions
    .filter((r) => r.quantity?.role === "decision")
    .map((r) => r.id);
  const decisions = [
    ...new Set([...explicitDecisions, ...(options.decisionIds ?? [])]),
  ].filter((id) => canVaryInput(page, p, id) && !closureInputs.has(id));

  const critiqueInput = (id: string): CritiqueInput | undefined => {
    const st = p.statements.get(id);
    const q = responseQuantity(p, id);
    if (!st || !q || !Number.isFinite(q.value)) return undefined;
    const region = byId.get(id);
    const value = trial[id] ?? q.value;
    const { lo, hi } = resolveQuantityBounds(
      region,
      value,
      Math.max(Math.abs(value), 1e-6),
      2,
    );
    const u = worksheetInputUnit(st, q);
    return {
      id,
      name: nameOf(id),
      value,
      low: region?.quantity?.low,
      high: region?.quantity?.high,
      probe: [lo, hi],
      show: (v) =>
        `${formatCompactNumber(u.fromBase(v))}${u.label && u.label !== "1" ? ` ${u.label}` : ""}`,
    };
  };
  const inputsOf = (ids: readonly string[]) =>
    ids.flatMap((id) => critiqueInput(id) ?? []);
  const general = runPlan(
    critiquePlan({
      base,
      trial,
      decisions: inputsOf(decisions),
      ranged: inputsOf(
        page.regions
          .filter(
            (r) =>
              r.quantity?.low !== undefined || r.quantity?.high !== undefined,
          )
          .map((r) => r.id),
      ),
      corners: allScenarios
        ? page.contexts.map((c) => ({
            id: c.id,
            label: c.label,
            sets: Object.keys(c.overrides),
            copies: Object.keys(c.base).filter(
              (id) => !Object.hasOwn(c.overrides, id),
            ),
          }))
        : [],
      thinMargin: thin,
      ...(objective
        ? {
            objective: {
              label: `objective ${nameOf(objective.id)}`,
              at: objectiveAt,
            },
          }
        : {}),
      rolesHint:
        "Mark the quantities you are free to choose with setQuantitySpec or @role(decision), and give them bounds.",
    }),
    (point) => evaluator.evaluate(point.inputs, point.cornerInputs),
  );
  findings.push(...general.findings);

  // Open loops: a mass, force, energy or power that grows with an input of the
  // same kind but is used by nothing.
  const consumed = consumedRegionIds(page, p);
  if (objective) consumed.add(objective.id);
  for (const r of page.regions) {
    if (p.kinds[r.id] !== "equation" || p.errors.has(r.id)) continue;
    if (consumed.has(r.id)) continue;
    const q = responseQuantity(p, r.id);
    const kind = q && feedbackKind(q);
    const name = p.statements.get(r.id)?.name;
    if (!q || !kind || !name) continue;
    for (const inputId of ancestors(p, r.id)) {
      if (closureInputs.has(inputId) || !canVaryInput(page, p, inputId))
        continue;
      const iq = responseQuantity(p, inputId);
      const inputName = p.statements.get(inputId)?.name;
      if (!iq || !inputName || feedbackKind(iq) !== kind) continue;
      const bumped = worksheetProjection
        .studySolver(page, [r.id, inputId])({
          [inputName]: { ...iq, value: iq.value * 1.01 + 1e-9 },
        })
        .values.get(name)?.value;
      if (
        bumped === undefined ||
        !(bumped > q.value + EFFECT * Math.max(1e-6, Math.abs(q.value)))
      )
        continue;
      add({
        kind: "open-loop",
        severity: "warning",
        target: r.id,
        label: name,
        summary: `${name} (${kind}) grows with ${inputName}, but nothing uses it: ${inputName} stays at its typed value however large ${name} becomes.`,
        suggestion: `If ${name} is part of ${inputName}, write the balance equation and close it with setSizingClosure (or a DSL closure). Otherwise add a check on ${name}.`,
      });
      break;
    }
  }

  // External tools: no usable result, or a result from a stand-in.
  for (const r of page.regions)
    for (const panel of r.liveView?.panels ?? []) {
      if (panel.kind !== "external") continue;
      const label = panel.title ?? r.liveView!.title;
      const { state, currentKey } = evaluateExternalNodeStatus(
        page,
        panel.external,
        p,
      );
      if (state !== "current") {
        add({
          kind: "external-result-missing",
          severity: "warning",
          target: r.id,
          label,
          summary: `${label} (${panel.external.adapterId}) has no result for the present inputs. Everything that depends on it is unresolved.`,
          suggestion:
            "Run the external node again, or remove it and state your own estimate.",
        });
        continue;
      }
      const receipt = externalReceiptFor(panel.external, currentKey);
      if (receipt?.substituted)
        add({
          kind: "substituted-tool",
          severity: "warning",
          target: r.id,
          label,
          summary: `${label} used a stand-in: ${receipt.substituted}.`,
          suggestion:
            "Install the intended tool and run the node again before relying on the result.",
        });
    }

  return finishCritique(findings, general.checkedDecisions, decisions.length);
}
