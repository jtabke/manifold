/** Decision flip analysis: how wrong must one assumption be to reverse the verdict?
 *
 * Nobody can list every effect a model leaves out. It is still possible to ask how
 * large an error would matter. This module moves each assumed input, and the
 * result of each equation, until the design stops passing (or starts to pass). An
 * equation's result stands for any physics missing from it: "loss may be 0.3 W
 * higher than modelled" holds whatever the extra loss is.
 *
 * It moves one assumption at a time and reports distances, not probabilities. */
import type { Quantity } from "../notebook/math.ts";
import { blueprintSpecReferences } from "./parametricBlueprint.ts";
import { conservationNetworkReferences } from "./conservationPorts.ts";
import { scenarioPage } from "./designScenarios.ts";
import { runPlan } from "./evaluationPlan.ts";
import {
  MAX_ASSUMPTIONS,
  MAX_SHIFT_K,
  flipPlan,
  untestableFlip,
  validateFlipLimits,
  type DecisionFlipResult,
  type FlipCandidate,
} from "./flipPlan.ts";
import type { Page, Region } from "./document.ts";
import { canVaryInput, proposeValue } from "./exploration.ts";
import { missionSpecReferences } from "./missionProfile.ts";
import {
  collectCornerOverrideIds,
  effectiveQuantityRole,
} from "./quantityRoles.ts";
import { responseQuantity } from "./responsePlot.ts";
import { formatCompactNumber } from "./solverMath.ts";
import { createUnifiedEvaluator } from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { displayWorksheetValue } from "./worksheetDisplayUnit.ts";
import {
  ancestors,
  invalidatedExternalOutputs,
  project,
  type Projection,
} from "./worksheetProjection.ts";

export type {
  AssumptionFlip,
  DecisionFlipResult,
  FlipAssumption,
} from "./flipPlan.ts";

export type DecisionFlipOptions = {
  allScenarios?: boolean;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  /** Design to judge, as input ID -> SI value. Defaults to the current design. */
  inputs?: Readonly<Record<string, number>>;
  /** Stated plausible range by region ID, in SI units. */
  ranges?: Readonly<Record<string, readonly [number, number]>>;
  /** Largest factor tried in each direction without a stated range (default 3). */
  maxFactor?: number;
  /** Also move the design's own choices (default false). */
  includeDecisions?: boolean;
  /** Assumptions returned, tightest first (1..64, default 12). */
  limit?: number;
};

/** Region IDs whose values reach at least one gate. */
function gateDrivers(page: Page, p: Projection, options: DecisionFlipOptions) {
  const roots = new Set<string>();
  for (const r of page.regions) {
    if (p.kinds[r.id] === "constraint") roots.add(r.id);
    for (const panel of r.liveView?.panels ?? []) {
      if (panel.kind === "blueprint" && options.includeGeometry !== false)
        for (const id of blueprintSpecReferences(panel.blueprint))
          roots.add(id);
      if (panel.kind === "mission" && options.includeTransient !== false)
        for (const id of missionSpecReferences(panel.mission)) roots.add(id);
    }
  }
  for (const net of page.networks ?? [])
    for (const id of conservationNetworkReferences(net)) roots.add(id);
  const drivers = new Set(roots);
  for (const id of roots) for (const a of ancestors(p, id)) drivers.add(a);
  // A closed loop carries its target back to every user of its input, and an
  // external tool carries its inputs to every user of its outputs.
  for (let grew = true; grew; ) {
    grew = false;
    for (const node of p.external?.nodes ?? []) {
      if (!node.outputs.some((id) => drivers.has(id))) continue;
      for (const id of node.upstream)
        if (!drivers.has(id)) {
          drivers.add(id);
          grew = true;
        }
    }
    for (const loop of page.closures ?? []) {
      if (loop.enabled === false || !drivers.has(loop.inputId)) continue;
      for (const id of [loop.targetId, ...ancestors(p, loop.targetId)])
        if (!drivers.has(id)) {
          drivers.add(id);
          grew = true;
        }
    }
  }
  return drivers;
}

/** Copy of the page in which each listed equation's result can be moved by an
 * added input, without changing any present value. */
function withModelErrors(
  page: Page,
  equations: readonly { id: string; handle: string; absolute: boolean }[],
): Page {
  const byId = new Map(equations.map((e, i) => [e.id, { ...e, i }]));
  const rewrite = (id: string, text: string) => {
    const eq = byId.get(id);
    const m = eq && /^(\s*[A-Za-z_]\w*\s*(?::=|=))([\s\S]*)$/.exec(text);
    return m
      ? `${m[1]} (${m[2].trim()}) ${eq.absolute ? "+" : "*"} flip_error_${eq.i}`
      : text;
  };
  const texts = (record: Record<string, string>) =>
    Object.fromEntries(
      Object.entries(record).map(([id, text]) => [id, rewrite(id, text)]),
    );
  const handles: Region[] = equations.map((e, i) => ({
    id: e.handle,
    text: `flip_error_${i} = ${e.absolute ? "0 K" : "1"}`,
    mathVersion: 3,
  }));
  return {
    ...page,
    regions: [
      ...page.regions.map((r) =>
        byId.has(r.id) ? { ...r, text: rewrite(r.id, r.text) } : r,
      ),
      ...handles,
    ],
    contexts: page.contexts.map((c) => ({
      ...c,
      base: texts(c.base),
      overrides: texts(c.overrides),
    })),
  };
}

function atDesign(page: Page, inputs: Readonly<Record<string, number>>): Page {
  const active = page.contexts.find((c) => c.id === page.active);
  const texts = new Map(
    Object.entries(inputs).map(([id, value]) => [
      id,
      proposeValue(page, id, value).text,
    ]),
  );
  if (!texts.size) return page;
  return {
    ...page,
    regions: page.regions.map((r) =>
      texts.has(r.id) && active?.overrides[r.id] === undefined
        ? { ...r, text: texts.get(r.id)! }
        : r,
    ),
    contexts: page.contexts.map((c) =>
      c === active
        ? {
            ...c,
            base: Object.fromEntries(
              Object.entries(c.base).filter(([id]) => !texts.has(id)),
            ),
            overrides: Object.fromEntries(
              Object.entries(c.overrides).map(([id, text]) => [
                id,
                texts.get(id) ?? text,
              ]),
            ),
          }
        : c,
    ),
  };
}

export function analyzeDecisionFlip(
  source: Page,
  options: DecisionFlipOptions = {},
): DecisionFlipResult {
  const { maxFactor, limit } = validateFlipLimits(options);
  for (const [id, range] of Object.entries(options.ranges ?? {}))
    if (
      !Array.isArray(range) ||
      range.length !== 2 ||
      !range.every(Number.isFinite) ||
      range[0] > range[1]
    )
      throw Error(`Use [low, high] in SI units for the range of ${id}.`);

  const page = atDesign(source, options.inputs ?? {});
  const p = project(page);
  const allScenarios =
    options.allScenarios !== false && page.contexts.length > 1;
  const evalOptions = {
    allScenarios,
    includeGeometry: options.includeGeometry,
    includeTransient: options.includeTransient,
  };
  const present = createUnifiedEvaluator(page, evalOptions).evaluate();
  const untestable = untestableFlip(present);
  if (untestable) return untestable;

  const scenarios = allScenarios
    ? page.contexts
    : page.contexts.filter((c) => c.id === page.active);
  const projections = new Map(
    scenarios.map((c) => [c.id, project(scenarioPage(page, c.id))]),
  );
  const quantityIn = (scenario: string, id: string): Quantity | undefined => {
    const sp = projections.get(scenario) ?? p;
    return responseQuantity(sp, id);
  };

  /** Text in the units the author used, as the worksheet shows it. */
  const show = (id: string, q: Quantity, difference = false) => {
    const st = p.statements.get(id)!;
    const displayUnit = page.regions.find((r) => r.id === id)?.displayUnit;
    if (difference && q.absolute) return `${formatCompactNumber(q.value)} K`;
    if (displayUnit || p.kinds[id] !== "quantity")
      return displayWorksheetValue(q, displayUnit, 4);
    const u = worksheetInputUnit(st, q);
    const label = u.label && u.label !== "1" ? ` ${u.label}` : "";
    return `${formatCompactNumber(u.fromBase(q.value))}${label}`;
  };

  // Collect assumptions that can reach a gate.
  const drivers = gateDrivers(page, p, options);
  const corners = collectCornerOverrideIds(page, allScenarios);
  const closureInputs = new Set(
    (page.closures ?? [])
      .filter((c) => c.enabled !== false)
      .map((c) => c.inputId),
  );
  const externalOutputs = new Set(
    p.external?.nodes.flatMap((n) => n.outputs) ?? [],
  );
  const untested: DecisionFlipResult["untested"] = [];
  const candidates: FlipCandidate[] = [];
  for (const r of page.regions) {
    const st = p.statements.get(r.id);
    const q = responseQuantity(p, r.id);
    if (!drivers.has(r.id) || !st || st.relation !== "=" || st.params) continue;
    const name = st.name;
    if (!name || st.anonymous) continue;
    const skip = (reason: string) => untested.push({ id: r.id, name, reason });
    const isInput = canVaryInput(page, p, r.id);
    const role = effectiveQuantityRole(r, corners);
    if (isInput && role === "decision" && !options.includeDecisions) continue;
    if (closureInputs.has(r.id)) continue;
    if (!q || !Number.isFinite(q.value)) {
      skip("has no value");
      continue;
    }
    if (role === "constant") {
      skip("marked as a constant");
      continue;
    }
    if (externalOutputs.has(r.id)) {
      skip("set by an external tool; see the equations that use it");
      continue;
    }
    if (isInput && invalidatedExternalOutputs(p.external, [r.id]).size > 0) {
      skip("feeds an external tool, which would have to run again");
      continue;
    }
    if (!isInput && p.kinds[r.id] !== "equation") {
      skip("is not a plain input or equation");
      continue;
    }
    const stated =
      options.ranges?.[r.id] ??
      (isInput &&
      role !== "decision" &&
      r.quantity?.low !== undefined &&
      r.quantity.high !== undefined
        ? ([r.quantity.low, r.quantity.high] as const)
        : undefined);
    if (Math.abs(q.value) <= 1e-12 && (!isInput || !stated)) {
      skip(
        isInput
          ? "is zero; state a range to test it"
          : "is zero, so a proportional error has no meaning",
      );
      continue;
    }
    candidates.push({
      id: r.id,
      name,
      kind: isInput ? "input" : "model",
      ...(role ? { role } : {}),
      handle: isInput ? r.id : `flip-error-${r.id}`,
      mode: q.absolute || Math.abs(q.value) <= 1e-12 ? "shift" : "scale",
      ...(stated ? { range: [stated[0], stated[1]] } : {}),
      nominal: q.value,
      shiftSpan: q.absolute ? MAX_SHIFT_K : 0,
      // In °C for temperatures, so that 5 K matters more at 20 °C than at 300 °C.
      readingSize: Math.max(
        Math.abs(q.absolute ? q.value - 273.15 : q.value),
        10,
      ),
      nominalIn: (scenario) => quantityIn(scenario, r.id)?.value ?? q.value,
      show: (value, difference) => show(r.id, { ...q, value }, difference),
    });
  }
  for (const c of candidates.splice(MAX_ASSUMPTIONS))
    untested.push({
      id: c.id,
      name: c.name,
      reason: `over the ${MAX_ASSUMPTIONS}-assumption limit`,
    });

  const trialPage = withModelErrors(
    page,
    candidates
      .filter((c) => c.kind === "model")
      .map((c) => ({
        id: c.id,
        handle: c.handle,
        absolute: c.mode === "shift",
      })),
  );
  const evaluator = createUnifiedEvaluator(trialPage, {
    ...evalOptions,
    sweptIds: new Set(candidates.map((c) => c.handle)),
  });
  const base = evaluator.evaluate();
  const basePasses = new Map(base.gates.map((g) => [g.id, g.pass]));
  if (
    present.gates.length !== base.gates.length ||
    present.gates.some((g) => basePasses.get(g.id) !== g.pass)
  )
    throw Error("Flip analysis could not reproduce the present result.");

  return runPlan(
    flipPlan({
      base,
      candidates,
      untested,
      scenarioIds: scenarios.map((c) => c.id),
      activeId: page.active,
      maxFactor,
      limit,
    }),
    (point) => evaluator.evaluate(point.inputs, point.cornerInputs),
  );
}
