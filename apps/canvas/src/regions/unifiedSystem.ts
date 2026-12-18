/** Unified Multi-Domain Engineering Constraint Evaluator.
 * Compiles ALL active constraints on a Manifold page into ONE continuous,
 * differentiable signed-margin vector across:
 *   1. Worksheet constraints (`<=`, `>=`, `<`, `>`) via Float64 DAG kernels
 *   2. Live 2D Parametric Blueprint clearances & envelope containment
 *   3. Live Multi-Phase State-Space & Mission ODE transient limits
 *   4. All saved operating corner scenarios (`page.contexts`)
 *
 * Used by the Joint Multi-Constraint Inverse Solver (`jointSolver.ts`),
 * Contradiction / Breakthrough Detector, and Hybrid BOM Synthesizer
 * (`catalogSynthesizer.ts`) so geometry clashes and transient overheating
 * automatically prune infeasible designs without manual syncing. */
import type { Quantity } from "../notebook/math.ts";
import { compileDagKernel, type CompiledDagKernel } from "./compiledKernel.ts";
import { scenarioPage } from "./designScenarios.ts";
import type { Page } from "./document.ts";
import {
  evaluateMissionProfile,
  missionSpecReferences,
  type MissionProfileSpec,
} from "./missionProfile.ts";
import {
  blueprintSpecReferences,
  evaluateBlueprint,
  type BlueprintSpec,
} from "./parametricBlueprint.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

export type UnifiedGateDomain = "worksheet" | "geometry" | "transient";

export type UnifiedGate = {
  id: string;
  baseId: string;
  domain: UnifiedGateDomain;
  scenarioId: string;
  scenarioLabel: string;
  sourceId: string;
  label: string;
  value: number;
  limit: number;
  unit: string;
  /** Signed margin in gate units (positive = pass, negative = fail). */
  margin: number;
  /** Dimensionless normalized margin (`margin / max(1, |limit|)`) for multi-domain optimization. */
  relMargin: number;
  pass: boolean;
  message: string;
};

export type UnifiedEvalOptions = {
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  requirementIds?: readonly string[];
  sweptIds?: ReadonlySet<string>;
};

export type UnifiedEvalSummary = {
  gates: UnifiedGate[];
  pass: boolean;
  worstMargin: number;
  violatedCount: number;
  violationSum: number;
  counts: {
    worksheet: number;
    geometry: number;
    transient: number;
    scenarios: number;
  };
};

export type UnifiedSystemEvaluator = {
  scenarioIds: string[];
  counts: {
    worksheet: number;
    geometryPanels: number;
    transientPanels: number;
    scenarios: number;
  };
  /** Upstream region IDs referenced by any geometry or transient panel. */
  liveReferencedIds: ReadonlySet<string>;
  evaluate: (
    overrides?: Readonly<Record<string, number>>,
  ) => UnifiedEvalSummary;
};

type CompiledScenarioSlot = {
  id: string;
  label: string;
  page: Page;
  projection: Projection;
  reqIds: string[];
  kernel: CompiledDagKernel | null;
  closures: ReturnType<typeof compileSizingClosures>;
  fallbackSolver: ReturnType<typeof worksheetProjection.studySolver> | null;
};

function normScale(limit: number, fallback = 1): number {
  const a = Math.abs(limit);
  return Number.isFinite(a) && a > 1e-6 ? a : fallback;
}

export function createUnifiedEvaluator(
  page: Page,
  options: UnifiedEvalOptions = {},
): UnifiedSystemEvaluator {
  const includeGeometry = options.includeGeometry !== false;
  const includeTransient = options.includeTransient !== false;
  const useAllScenarios =
    options.allScenarios === true && page.contexts.length > 1;

  const blueprints: {
    regionId: string;
    panelId: string;
    title: string;
    spec: BlueprintSpec;
  }[] = [];
  const missions: {
    regionId: string;
    panelId: string;
    title: string;
    spec: MissionProfileSpec;
  }[] = [];
  const liveRefs = new Set<string>();

  for (const r of page.regions) {
    if (!r.liveView) continue;
    for (const panel of r.liveView.panels) {
      if (includeGeometry && panel.kind === "blueprint") {
        blueprints.push({
          regionId: r.id,
          panelId: panel.id,
          title: panel.title || r.liveView.title || "Blueprint",
          spec: panel.blueprint,
        });
        for (const id of blueprintSpecReferences(panel.blueprint))
          liveRefs.add(id);
      } else if (includeTransient && panel.kind === "mission") {
        missions.push({
          regionId: r.id,
          panelId: panel.id,
          title: panel.title || r.liveView.title || "Duty Cycle",
          spec: panel.mission,
        });
        for (const id of missionSpecReferences(panel.mission)) liveRefs.add(id);
      }
    }
  }

  const targetContexts = useAllScenarios
    ? page.contexts
    : [page.contexts.find((c) => c.id === page.active) ?? page.contexts[0]];

  const slots: CompiledScenarioSlot[] = [];
  let wsCount = 0;

  for (const ctx of targetContexts) {
    const cPage = scenarioPage(page, ctx.id);
    const p = project(cPage);
    const reqIds = options.requirementIds?.length
      ? options.requirementIds.filter(
          (id) => p.kinds[id] === "constraint" && !p.errors.has(id),
        )
      : cPage.regions
          .filter((r) => p.kinds[r.id] === "constraint" && !p.errors.has(r.id))
          .map((r) => r.id);

    if (slots.length === 0) wsCount = reqIds.length;

    const swept = new Set<string>(options.sweptIds ?? []);
    if (!swept.size) {
      for (const r of cPage.regions) {
        if (p.kinds[r.id] === "quantity" && !p.errors.has(r.id)) {
          swept.add(r.id);
        }
      }
    }

    const closures = compileSizingClosures(cPage, p, swept);
    const subjectIds = reqIds
      .map((rid) => {
        const st = p.statements.get(rid);
        return st
          ? (p.bindings[rid]?.[st.name] ?? p.sources[st.name]?.[0])
          : undefined;
      })
      .filter((x): x is string => !!x);

    const kernel = reqIds.length
      ? compileDagKernel(cPage, subjectIds, reqIds, swept, p)
      : null;

    const fallbackSolver =
      !kernel && reqIds.length
        ? worksheetProjection.studySolver(cPage, [
            ...reqIds,
            ...subjectIds,
            ...swept,
            ...closures.map((c) => c.loop.targetId),
          ])
        : null;

    slots.push({
      id: ctx.id,
      label: ctx.label,
      page: cPage,
      projection: p,
      reqIds,
      kernel,
      closures,
      fallbackSolver,
    });
  }

  const evaluate = (
    overrides?: Readonly<Record<string, number>>,
  ): UnifiedEvalSummary => {
    const gates: UnifiedGate[] = [];
    const ov = overrides ? { ...overrides } : {};
    const hasOv = Object.keys(ov).length > 0;
    let worksheetN = 0;
    let geometryN = 0;
    let transientN = 0;

    for (const slot of slots) {
      const suffix = slots.length > 1 ? `@${slot.id}` : "";
      const p = slot.projection;

      // 1. Worksheet Constraints
      if (slot.reqIds.length > 0) {
        if (slot.kernel) {
          const res = slot.kernel.evaluate(ov);
          for (let i = 0; i < slot.kernel.requirements.length; i++) {
            const cr = slot.kernel.requirements[i];
            const st = p.statements.get(cr.id);
            const subj = res.diverged ? NaN : res.regs[cr.subjectReg];
            const bnd = res.diverged ? NaN : res.regs[cr.boundReg];
            const rawMargin =
              Number.isFinite(subj) && Number.isFinite(bnd)
                ? cr.relation === "<=" || cr.relation === "<"
                  ? bnd - subj
                  : subj - bnd
                : -1e3;
            const pass = !res.diverged && rawMargin >= -1e-9;
            const relMargin = rawMargin / normScale(bnd);
            const label = p.texts[cr.id] || st?.name || cr.id;
            worksheetN++;
            gates.push({
              id: `ws:${cr.id}${suffix}`,
              baseId: `ws:${cr.id}`,
              domain: "worksheet",
              scenarioId: slot.id,
              scenarioLabel: slot.label,
              sourceId: cr.id,
              label,
              value: subj,
              limit: bnd,
              unit: cr.unit === "1" ? "" : cr.unit,
              margin: rawMargin,
              relMargin,
              pass,
              message: pass
                ? `${label} satisfied (margin ${rawMargin.toPrecision(3)})`
                : `${label} violated by ${Math.abs(rawMargin).toPrecision(3)}`,
            });
          }
        } else if (slot.fallbackSolver) {
          const qOverrides: Record<string, Quantity> = {};
          if (hasOv) {
            for (const [id, v] of Object.entries(ov)) {
              const st = p.statements.get(id);
              const q = responseQuantity(p, id);
              if (st && q && Number.isFinite(v)) {
                qOverrides[st.name] = { ...q, value: v };
              }
            }
          }
          const solved = slot.closures.length
            ? convergeSizingClosures(
                slot.closures,
                qOverrides,
                slot.fallbackSolver,
              ).result
            : hasOv
              ? slot.fallbackSolver(qOverrides)
              : p.solved;

          for (const rid of slot.reqIds) {
            const st = p.statements.get(rid);
            const c = solved.constraints.get(rid);
            const actual = st ? solved.values.get(st.name) : undefined;
            if (!st || !c || !actual) continue;
            const rawMargin =
              st.relation === "<=" || st.relation === "<"
                ? c.bound.value - actual.value
                : actual.value - c.bound.value;
            const relMargin = rawMargin / normScale(c.bound.value);
            const label = p.texts[rid] || st.name || rid;
            worksheetN++;
            gates.push({
              id: `ws:${rid}${suffix}`,
              baseId: `ws:${rid}`,
              domain: "worksheet",
              scenarioId: slot.id,
              scenarioLabel: slot.label,
              sourceId: rid,
              label,
              value: actual.value,
              limit: c.bound.value,
              unit: "",
              margin: rawMargin,
              relMargin,
              pass: c.pass,
              message: c.pass
                ? `${label} satisfied`
                : `${label} violated by ${Math.abs(rawMargin).toPrecision(3)}`,
            });
          }
        }
      }

      // 2. Live 2D Parametric Blueprint Clearances & Envelope Checks
      for (const bp of blueprints) {
        try {
          const ev = evaluateBlueprint(
            slot.page,
            bp.spec,
            hasOv ? ov : undefined,
          );
          for (const chk of ev.checks) {
            // For "chk-box", value is utilization ratio <= limit (1.0); for all clearance checks, value >= limit
            const isUpperBound = chk.id === "chk-box";
            const margin = isUpperBound
              ? chk.limit - chk.value
              : chk.value - chk.limit;
            const scale = isUpperBound
              ? 1
              : Math.max(
                  1,
                  Math.abs(chk.limit),
                  ev.parametric?.unitLabel === "mm" ? 10 : 0.1,
                );
            const relMargin = margin / scale;
            geometryN++;
            gates.push({
              id: `geo:${bp.regionId}:${bp.panelId}:${chk.id}${suffix}`,
              baseId: `geo:${bp.regionId}:${bp.panelId}:${chk.id}`,
              domain: "geometry",
              scenarioId: slot.id,
              scenarioLabel: slot.label,
              sourceId: bp.regionId,
              label: chk.label,
              value: chk.value,
              limit: chk.limit,
              unit: chk.unit,
              margin,
              relMargin,
              pass: chk.pass,
              message: chk.message,
            });
          }
        } catch {
          // Skip misconfigured blueprint panel
        }
      }

      // 3. Live Multi-Phase State-Space & Mission ODE Transient Limits
      for (const ms of missions) {
        try {
          const ev = evaluateMissionProfile(
            slot.page,
            ms.spec,
            hasOv ? ov : undefined,
          );
          if (ev.mode === "state-space" && ev.stateSpace) {
            for (const st of ev.stateSpace.states) {
              if (st.maxLimit !== undefined) {
                const margin = st.maxLimit - st.max;
                const pass = margin >= -1e-9;
                transientN++;
                gates.push({
                  id: `ode:${ms.regionId}:${ms.panelId}:${st.id}:max${suffix}`,
                  baseId: `ode:${ms.regionId}:${ms.panelId}:${st.id}:max`,
                  domain: "transient",
                  scenarioId: slot.id,
                  scenarioLabel: slot.label,
                  sourceId: ms.regionId,
                  label: `Peak ${st.name} ≤ ${st.maxLimit}${st.unit}`,
                  value: st.max,
                  limit: st.maxLimit,
                  unit: st.unit,
                  margin,
                  relMargin: margin / normScale(st.maxLimit),
                  pass,
                  message: pass
                    ? `Peak ${st.name} ${st.max.toFixed(1)}${st.unit} ≤ ${st.maxLimit}${st.unit}`
                    : `Peak ${st.name} ${st.max.toFixed(1)}${st.unit} exceeds ${st.maxLimit}${st.unit}`,
                });
              }
              if (st.minLimit !== undefined) {
                const margin = st.min - st.minLimit;
                const pass = margin >= -1e-9;
                transientN++;
                gates.push({
                  id: `ode:${ms.regionId}:${ms.panelId}:${st.id}:min${suffix}`,
                  baseId: `ode:${ms.regionId}:${ms.panelId}:${st.id}:min`,
                  domain: "transient",
                  scenarioId: slot.id,
                  scenarioLabel: slot.label,
                  sourceId: ms.regionId,
                  label: `Min ${st.name} ≥ ${st.minLimit}${st.unit}`,
                  value: st.min,
                  limit: st.minLimit,
                  unit: st.unit,
                  margin,
                  relMargin: margin / normScale(st.minLimit, 10),
                  pass,
                  message: pass
                    ? `Min ${st.name} ${st.min.toFixed(1)}${st.unit} ≥ ${st.minLimit}${st.unit}`
                    : `Min ${st.name} ${st.min.toFixed(1)}${st.unit} below ${st.minLimit}${st.unit}`,
                });
              }
            }
          } else {
            // Aerospace transient checks
            const tMargin = ev.limits.maxTempC - ev.peakMotorTempC;
            transientN++;
            gates.push({
              id: `ode:${ms.regionId}:${ms.panelId}:temp${suffix}`,
              baseId: `ode:${ms.regionId}:${ms.panelId}:temp`,
              domain: "transient",
              scenarioId: slot.id,
              scenarioLabel: slot.label,
              sourceId: ms.regionId,
              label: `Peak Motor Temp ≤ ${ev.limits.maxTempC}°C`,
              value: ev.peakMotorTempC,
              limit: ev.limits.maxTempC,
              unit: "°C",
              margin: tMargin,
              relMargin: tMargin / normScale(ev.limits.maxTempC),
              pass: tMargin >= -1e-9,
              message: `Peak ${ev.peakMotorTempC.toFixed(1)}°C vs ${ev.limits.maxTempC}°C`,
            });
            if (ev.energyStore !== "fuel") {
              const socMargin = ev.minSocPct - ev.limits.minSocPct;
              transientN++;
              gates.push({
                id: `ode:${ms.regionId}:${ms.panelId}:soc${suffix}`,
                baseId: `ode:${ms.regionId}:${ms.panelId}:soc`,
                domain: "transient",
                scenarioId: slot.id,
                scenarioLabel: slot.label,
                sourceId: ms.regionId,
                label: `Min Reserve SoC ≥ ${ev.limits.minSocPct}%`,
                value: ev.minSocPct,
                limit: ev.limits.minSocPct,
                unit: "%",
                margin: socMargin,
                relMargin: socMargin / Math.max(10, ev.limits.minSocPct),
                pass: socMargin >= -1e-9,
                message: `Min SoC ${ev.minSocPct.toFixed(1)}% vs ${ev.limits.minSocPct}%`,
              });
              const vMargin = ev.minVoltageV - ev.limits.minVoltageV;
              transientN++;
              gates.push({
                id: `ode:${ms.regionId}:${ms.panelId}:volt${suffix}`,
                baseId: `ode:${ms.regionId}:${ms.panelId}:volt`,
                domain: "transient",
                scenarioId: slot.id,
                scenarioLabel: slot.label,
                sourceId: ms.regionId,
                label: `Min Bus Voltage ≥ ${ev.limits.minVoltageV}V`,
                value: ev.minVoltageV,
                limit: ev.limits.minVoltageV,
                unit: "V",
                margin: vMargin,
                relMargin: vMargin / normScale(ev.limits.minVoltageV),
                pass: vMargin >= -1e-9,
                message: `Min ${ev.minVoltageV.toFixed(1)}V vs ${ev.limits.minVoltageV}V`,
              });
            }
          }
        } catch {
          // Skip misconfigured mission panel
        }
      }
    }

    let worstMargin = Infinity;
    let violatedCount = 0;
    let violationSum = 0;
    for (const g of gates) {
      worstMargin = Math.min(worstMargin, g.relMargin);
      if (!g.pass) {
        violatedCount++;
        violationSum += Math.max(0, -g.relMargin);
      }
    }
    if (!Number.isFinite(worstMargin)) worstMargin = 1;

    return {
      gates,
      pass: violatedCount === 0,
      worstMargin,
      violatedCount,
      violationSum,
      counts: {
        worksheet: worksheetN,
        geometry: geometryN,
        transient: transientN,
        scenarios: slots.length,
      },
    };
  };

  return {
    scenarioIds: slots.map((s) => s.id),
    counts: {
      worksheet: wsCount,
      geometryPanels: blueprints.length,
      transientPanels: missions.length,
      scenarios: slots.length,
    },
    liveReferencedIds: liveRefs,
    evaluate,
  };
}
