/** Cross-Model Physics Consistency & Duplicate-Quantity Disagreement Detector.
 *
 * Detects when two models on the same page represent the same physical quantity
 * (e.g., a worksheet equation `t_junc` and a state-space ODE state `Junction`,
 * or a worksheet equation and a persisted conservation network node) yet either:
 *   1. Disagree numerically on steady-state equilibrium (`value-disagreement` / `network-disagreement`), or
 *   2. Respond differently to upstream physical parameters — e.g. widening the heatsink
 *      changes worksheet `t_junc` while having zero effect on the ODE (`sensitivity-disconnect`).
 */
import { same, unitLabel, type Quantity } from "../notebook/math.ts";
import {
  compileAndSolveConservationNetwork,
  conservationNetworkReferences,
} from "./conservationPorts.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import {
  evaluateMissionProfile,
  missionSpecReferences,
  type MissionProfileSpec,
} from "./missionProfile.ts";
import { responseQuantity } from "./responsePlot.ts";
import { formatCompactNumber } from "./solverMath.ts";
import {
  ancestors,
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

export type PhysicsDisagreementKind =
  | "value-disagreement"
  | "sensitivity-disconnect"
  | "network-disagreement";

export type PhysicsDisagreement = {
  id: string;
  kind: PhysicsDisagreementKind;
  severity: "warning" | "error";
  scenarioId: string;
  scenarioLabel: string;
  worksheetRegionId: string;
  worksheetSymbol: string;
  worksheetValue: number;
  otherSourceId: string;
  otherLabel: string;
  otherValue?: number;
  unit: string;
  disconnectedInputs?: { id: string; name: string }[];
  summary: string;
};

export type ModelConsistencyReport = {
  ok: boolean;
  checkedPairs: number;
  disagreements: PhysicsDisagreement[];
};

const CELSIUS_UNIT_RE = /^(?:°?c|degc)$/i;
const KELVIN_UNIT_RE = /^(?:k|kelvin)$/i;
const TEMP_UNIT_RE = /^(?:°?c|degc|k|kelvin)$/i;
const TEMP_DIMENSION: Quantity["dimension"] = [0, 0, 0, 1];

function normalizeTokens(raw: string): Set<string> {
  const cleaned = raw
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  const aliases: Record<string, string[]> = {
    t: ["temp", "temperature"],
    temp: ["temp", "temperature"],
    junc: ["junction", "temp"],
    junction: ["junction", "temp"],
    tj: ["junction", "temp"],
    soc: ["soc", "charge"],
    v: ["volt", "voltage"],
    volt: ["volt", "voltage"],
    voltage: ["volt", "voltage"],
    i: ["current"],
    p: ["power"],
  };
  for (const tok of rawTokens) {
    out.add(tok);
    for (const a of aliases[tok] ?? []) out.add(a);
  }
  return out;
}

function unitsCompatible(wsUnit: string, otherUnit: string): boolean {
  const a = wsUnit.trim();
  const b = otherUnit.trim();
  if (!a || a === "1" || !b || b === "1") return true;
  if (a.toLowerCase() === b.toLowerCase()) return true;
  if (TEMP_UNIT_RE.test(a) && TEMP_UNIT_RE.test(b)) return true;
  return false;
}

function toComparableNumber(q: Quantity, targetUnit: string): number {
  const target = targetUnit.trim();
  if (q.absolute) {
    return KELVIN_UNIT_RE.test(target) ? q.value : q.value - 273.15;
  }
  if (same(q.dimension, TEMP_DIMENSION) && CELSIUS_UNIT_RE.test(target)) {
    return q.value - 273.15;
  }
  return q.value;
}

function limitsMatch(
  boundQty: Quantity | undefined,
  otherLimit: number | undefined,
  otherUnit: string,
): boolean {
  if (boundQty === undefined || otherLimit === undefined) return false;
  const a = toComparableNumber(boundQty, otherUnit);
  if (!Number.isFinite(a) || !Number.isFinite(otherLimit)) return false;
  return (
    Math.abs(a - otherLimit) <=
    Math.max(0.5, 0.01 * Math.max(Math.abs(a), Math.abs(otherLimit)))
  );
}

function collectWorksheetCandidates(page: Page, p: Projection) {
  const constraintsBySubject = new Map<
    string,
    { maxQty?: Quantity; minQty?: Quantity; constraintId: string }
  >();
  for (const r of page.regions) {
    if (p.kinds[r.id] !== "constraint" || p.errors.has(r.id)) continue;
    const st = p.statements.get(r.id);
    const chk = p.solved.constraints.get(r.id);
    if (!st || !chk) continue;
    const subjId = p.bindings[r.id]?.[st.name] ?? p.sources[st.name]?.[0];
    if (!subjId) continue;
    const entry = constraintsBySubject.get(subjId) ?? { constraintId: r.id };
    if (st.relation === "<=" || st.relation === "<") entry.maxQty = chk.bound;
    if (st.relation === ">=" || st.relation === ">") entry.minQty = chk.bound;
    constraintsBySubject.set(subjId, entry);
  }

  const eqs: {
    id: string;
    name: string;
    qty: Quantity;
    unit: string;
    ancestors: Set<string>;
    tokens: Set<string>;
    limits?: { maxQty?: Quantity; minQty?: Quantity; constraintId: string };
  }[] = [];

  for (const r of page.regions) {
    if (p.kinds[r.id] !== "equation" || p.errors.has(r.id)) continue;
    const st = p.statements.get(r.id);
    const q = responseQuantity(p, r.id);
    if (!st || st.anonymous || !q || !Number.isFinite(q.value)) continue;
    const u = q.absolute ? "°C" : unitLabel(q);
    eqs.push({
      id: r.id,
      name: st.name,
      qty: q,
      unit: u === "1" ? "" : u,
      ancestors: new Set<string>(ancestors(p, r.id)),
      tokens: normalizeTokens(`${st.name} ${r.label ?? ""}`),
      limits: constraintsBySubject.get(r.id),
    });
  }
  return eqs;
}

function setsIntersect(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
): boolean {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

/** Audit a Manifold page for silent physics disagreements between duplicate models
 * (worksheet equations vs. state-space ODEs and worksheet equations vs. persisted
 * conservation networks). */
export function analyzeModelConsistency(
  page: Page,
  options: { allScenarios?: boolean } = {},
): ModelConsistencyReport {
  const useAllScenarios =
    options.allScenarios !== false && page.contexts.length > 1;
  const scenarios = useAllScenarios
    ? page.contexts
    : [page.contexts.find((c) => c.id === page.active) ?? page.contexts[0]];

  const missions: {
    regionId: string;
    panelId: string;
    title: string;
    spec: MissionProfileSpec;
    refs: Set<string>;
  }[] = [];
  for (const r of page.regions) {
    if (!r.liveView) continue;
    for (const panel of r.liveView.panels) {
      if (panel.kind === "mission" && panel.mission.mode === "state-space") {
        missions.push({
          regionId: r.id,
          panelId: panel.id,
          title: panel.title || r.liveView.title || "State-Space ODE",
          spec: panel.mission,
          refs: new Set(missionSpecReferences(panel.mission)),
        });
      }
    }
  }

  const networks = page.networks ?? [];
  const disagreements: PhysicsDisagreement[] = [];
  let checkedPairs = 0;

  // Track already-reported sensitivity disconnects across scenarios to avoid redundant noise
  const reportedDisconnects = new Set<string>();

  for (const ctx of scenarios) {
    const cPage = scenarioPage(page, ctx.id);
    const p = project(cPage);
    const wsCandidates = collectWorksheetCandidates(cPage, p);
    if (!wsCandidates.length) continue;

    const readVal = (
      id?: string,
      fallback?: number,
      targetUnit?: string,
    ): number => {
      if (id) {
        const q = responseQuantity(p, id);
        if (q && Number.isFinite(q.value)) {
          return targetUnit !== undefined
            ? toComparableNumber(q, targetUnit)
            : q.absolute
              ? q.value - 273.15
              : q.value;
        }
      }
      return fallback ?? 0;
    };

    // 1. Worksheet equations vs. State-Space ODE panels
    for (const ms of missions) {
      const odeRefsAndAncestors = new Set<string>();
      for (const ref of ms.refs) {
        odeRefsAndAncestors.add(ref);
        for (const a of ancestors(p, ref)) odeRefsAndAncestors.add(a);
      }

      let baseMissionEval: ReturnType<typeof evaluateMissionProfile> | null =
        null;
      try {
        baseMissionEval = evaluateMissionProfile(cPage, ms.spec);
      } catch {
        continue;
      }
      if (!baseMissionEval?.stateSpace) continue;

      for (const stSpec of ms.spec.states ?? []) {
        const stEval = baseMissionEval.stateSpace.states.find(
          (s) => s.id === stSpec.id,
        );
        if (!stEval) continue;
        const stTokens = normalizeTokens(`${stSpec.id} ${stSpec.name}`);

        for (const ws of wsCandidates) {
          if (!unitsCompatible(ws.unit, stSpec.unit)) continue;
          const sharedDriver = setsIntersect(ws.ancestors, odeRefsAndAncestors);
          const sameMax = limitsMatch(
            ws.limits?.maxQty,
            stSpec.max,
            stSpec.unit,
          );
          const sameMin = limitsMatch(
            ws.limits?.minQty,
            stSpec.min,
            stSpec.unit,
          );
          const tokenOverlap = setsIntersect(ws.tokens, stTokens);

          const isMatch =
            (sharedDriver && (sameMax || sameMin)) ||
            (sharedDriver && tokenOverlap) ||
            (tokenOverlap && (sameMax || sameMin));
          if (!isMatch) continue;

          checkedPairs++;
          const wsVal = toComparableNumber(ws.qty, stSpec.unit);
          const unitStr = stSpec.unit || ws.unit;

          // 1a. Analytical implied steady-state equilibrium check on ODE phases with decay > 0
          const equilibria: { phaseName: string; eqVal: number }[] = [];
          for (const ph of ms.spec.phases ?? []) {
            const rateSpec = ph.rates[stSpec.id];
            if (!rateSpec) continue;
            const decay = readVal(rateSpec.decayId, rateSpec.decay ?? 0);
            if (!(decay > 1e-9)) continue;
            const baseRate = readVal(rateSpec.rateId, rateSpec.rate ?? 0);
            const scale = rateSpec.rateScale ?? 1;
            const eqBase = readVal(
              rateSpec.eqId,
              rateSpec.eq ??
                readVal(stSpec.initialId, stSpec.initial ?? 0, stSpec.unit),
              stSpec.unit,
            );
            const impliedSs = eqBase + (baseRate * scale) / decay;
            if (Number.isFinite(impliedSs)) {
              equilibria.push({ phaseName: ph.name, eqVal: impliedSs });
            }
          }

          if (equilibria.length > 0) {
            // Compare against the closest phase steady-state; if even the closest phase disagrees,
            // the two models have incompatible physics!
            equilibria.sort(
              (a, b) => Math.abs(a.eqVal - wsVal) - Math.abs(b.eqVal - wsVal),
            );
            const closest = equilibria[0];
            const diff = Math.abs(closest.eqVal - wsVal);
            const tol = Math.max(1.0, 0.05 * Math.max(1, Math.abs(wsVal)));
            if (diff > tol) {
              disagreements.push({
                id: `consistency:ode-val:${ws.id}:${ms.regionId}:${stSpec.id}:${ctx.id}`,
                kind: "value-disagreement",
                severity: "warning",
                scenarioId: ctx.id,
                scenarioLabel: ctx.label,
                worksheetRegionId: ws.id,
                worksheetSymbol: ws.name,
                worksheetValue: wsVal,
                otherSourceId: `${ms.regionId}:${ms.panelId}:${stSpec.id}`,
                otherLabel: `${ms.title} · ${stSpec.name}`,
                otherValue: closest.eqVal,
                unit: unitStr,
                summary: `Physics disagreement (${ctx.label}): worksheet ${ws.name} = ${formatCompactNumber(wsVal)}${unitStr ? ` ${unitStr}` : ""} disagrees with ODE "${stSpec.name}" implied steady-state ${formatCompactNumber(closest.eqVal)}${unitStr ? ` ${unitStr}` : ""} (phase "${closest.phaseName}", peak ${formatCompactNumber(stEval.max)}${unitStr ? ` ${unitStr}` : ""}).`,
              });
            }
          }

          // 1b. Causal sensitivity disconnect check (only need to check once per pair on nominal scenario)
          const discKey = `${ws.id}::${ms.regionId}:${ms.panelId}:${stSpec.id}`;
          if (!reportedDisconnects.has(discKey)) {
            const upstreamEditable = [...ws.ancestors].filter((id) =>
              canVaryInput(cPage, p, id),
            );
            if (upstreamEditable.length > 0) {
              const solver = worksheetProjection.studySolver(cPage, [
                ws.id,
                ...upstreamEditable,
              ]);
              const disconnected: { id: string; name: string }[] = [];
              for (const uid of upstreamEditable) {
                const uStmt = p.statements.get(uid);
                const uQ = responseQuantity(p, uid);
                if (!uStmt || !uQ || !Number.isFinite(uQ.value)) continue;
                const delta = Math.abs(uQ.value) > 1e-9 ? uQ.value * 0.15 : 1.0;
                const testVal = uQ.value + delta;

                const solved = solver({
                  [uStmt.name]: { ...uQ, value: testVal },
                });
                const wsPert = solved.values.get(ws.name);
                if (!wsPert || !Number.isFinite(wsPert.value)) continue;
                const wsDelta = Math.abs(
                  toComparableNumber(wsPert, stSpec.unit) - wsVal,
                );
                if (wsDelta <= Math.max(1e-3, 1e-3 * Math.abs(wsVal))) continue;

                // Perturb the same parameter on the ODE
                try {
                  const odePert = evaluateMissionProfile(cPage, ms.spec, {
                    [uid]: testVal,
                  });
                  const stPert = odePert.stateSpace?.states.find(
                    (s) => s.id === stSpec.id,
                  );
                  if (!stPert) continue;
                  const odePeakDelta = Math.abs(stPert.max - stEval.max);
                  const odeEndDelta = Math.abs(stPert.end - stEval.end);
                  if (odePeakDelta < 1e-9 && odeEndDelta < 1e-9) {
                    disconnected.push({ id: uid, name: uStmt.name });
                  }
                } catch {
                  // Ignore evaluation error on out-of-range perturbation
                }
              }

              if (disconnected.length > 0) {
                reportedDisconnects.add(discKey);
                const names = disconnected.map((d) => d.name).join(", ");
                disagreements.push({
                  id: `consistency:ode-disc:${ws.id}:${ms.regionId}:${stSpec.id}`,
                  kind: "sensitivity-disconnect",
                  severity: "warning",
                  scenarioId: ctx.id,
                  scenarioLabel: ctx.label,
                  worksheetRegionId: ws.id,
                  worksheetSymbol: ws.name,
                  worksheetValue: wsVal,
                  otherSourceId: `${ms.regionId}:${ms.panelId}:${stSpec.id}`,
                  otherLabel: `${ms.title} · ${stSpec.name}`,
                  otherValue: stEval.max,
                  unit: unitStr,
                  disconnectedInputs: disconnected,
                  summary: `Uncoupled physics model: ${names} affect worksheet ${ws.name} but have zero effect on ODE "${stSpec.name}" (peak stays ${formatCompactNumber(stEval.max)}${unitStr ? ` ${unitStr}` : ""}). Derive both views from one conservation network or bind the ODE rates.`,
                });
              }
            }
          }
        }
      }
    }

    // 2. Worksheet equations vs. Persisted Conservation Networks
    for (const net of networks) {
      let sol;
      try {
        sol = compileAndSolveConservationNetwork(net, undefined, {
          page: cPage,
        });
      } catch {
        continue;
      }
      const netRefs = new Set<string>();
      for (const ref of conservationNetworkReferences(net)) {
        netRefs.add(ref);
        for (const a of ancestors(p, ref)) netRefs.add(a);
      }

      for (const lim of net.limits ?? []) {
        if ((lim.measure ?? "effort") !== "effort") continue;
        const portSol = sol.ports[lim.portRef];
        if (!portSol) continue;
        const limTokens = normalizeTokens(`${lim.id} ${lim.label} ${net.name}`);

        for (const ws of wsCandidates) {
          if (!unitsCompatible(ws.unit, portSol.effortUnit)) continue;
          const sharedDriver = setsIntersect(ws.ancestors, netRefs);
          const sameMax = limitsMatch(
            ws.limits?.maxQty,
            lim.max,
            portSol.effortUnit,
          );
          const sameMin = limitsMatch(
            ws.limits?.minQty,
            lim.min,
            portSol.effortUnit,
          );
          const tokenOverlap = setsIntersect(ws.tokens, limTokens);
          if (
            !(
              (sharedDriver && (sameMax || sameMin)) ||
              (sharedDriver && tokenOverlap)
            )
          ) {
            continue;
          }

          checkedPairs++;
          const wsVal = toComparableNumber(ws.qty, portSol.effortUnit);
          const netVal = portSol.effort;
          const diff = Math.abs(netVal - wsVal);
          const tol = Math.max(0.5, 0.02 * Math.max(1, Math.abs(wsVal)));
          if (diff > tol) {
            const unitStr = portSol.effortUnit || ws.unit;
            disagreements.push({
              id: `consistency:net-val:${ws.id}:${net.id}:${lim.id}:${ctx.id}`,
              kind: "network-disagreement",
              severity: "warning",
              scenarioId: ctx.id,
              scenarioLabel: ctx.label,
              worksheetRegionId: ws.id,
              worksheetSymbol: ws.name,
              worksheetValue: wsVal,
              otherSourceId: `network:${net.id}:${lim.portRef}`,
              otherLabel: `${net.name} · ${lim.label}`,
              otherValue: netVal,
              unit: unitStr,
              summary: `Physics disagreement (${ctx.label}): worksheet ${ws.name} = ${formatCompactNumber(wsVal)}${unitStr ? ` ${unitStr}` : ""} disagrees with conservation network "${net.name}" steady-state ${lim.label} = ${formatCompactNumber(netVal)}${unitStr ? ` ${unitStr}` : ""}.`,
            });
          }
        }
      }
    }
  }

  return {
    ok: disagreements.length === 0,
    checkedPairs,
    disagreements,
  };
}
