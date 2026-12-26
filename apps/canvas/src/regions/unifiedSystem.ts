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
import {
  compileAndSolveConservationNetwork,
  conservationNetworkReferences,
  type ConservationNetworkSpec,
} from "./conservationPorts.ts";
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
  EXTERNAL_RESULT_MISSING,
  ancestors,
  invalidatedExternalOutputs,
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
  /** The gate could not be evaluated. It never counts as a pass. */
  unresolved?: true;
  /** Judged with an approximation of a slow model. A real run must confirm it. */
  approximate?: true;
  /** An upstream physics model breached its declared validity regime. Never counts as a pass. */
  outOfRegime?: string;
  message: string;
};

/** Ordering value for a gate with no result: worse than any real margin. */
const UNRESOLVED_MARGIN = -1e3;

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
  /** Evaluate trial inputs. A corner that defines its own value for an input keeps
   * that value, exactly as it will after the edit is committed; `cornerInputs`
   * (scenario ID -> input ID -> SI value) replaces it explicitly. */
  evaluate: (
    overrides?: Readonly<Record<string, number>>,
    cornerInputs?: Readonly<Record<string, Readonly<Record<string, number>>>>,
  ) => UnifiedEvalSummary;
};

type CompiledScenarioSlot = {
  id: string;
  label: string;
  page: Page;
  /** Inputs this corner sets itself, or that the active alternative owns. */
  pinnedIds: ReadonlySet<string>;
  projection: Projection;
  /** Checks, panels and networks that need a missing external result. */
  external?: {
    affects: (
      sourceIds: Iterable<string>,
      lost: ReadonlySet<string>,
    ) => boolean;
    checkIds: readonly string[];
  };
  reqIds: string[];
  kernel: CompiledDagKernel | null;
  closures: ReturnType<typeof compileSizingClosures>;
  fallbackSolver: ReturnType<typeof worksheetProjection.studySolver> | null;
  netRefIds: string[];
  netKernel: CompiledDagKernel | null;
  netFallbackSolver: ReturnType<typeof worksheetProjection.studySolver> | null;
  netAbsoluteTempIds: Set<string>;
  regimeKernel: CompiledDagKernel | null;
  regimeFallbackSolver: ReturnType<
    typeof worksheetProjection.studySolver
  > | null;
};

function solveSlotWithClosures(
  slot: CompiledScenarioSlot,
  ov: Readonly<Record<string, number>>,
  hasOv: boolean,
  solver: ReturnType<typeof worksheetProjection.studySolver>,
) {
  const p = slot.projection;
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
  return slot.closures.length
    ? convergeSizingClosures(slot.closures, qOverrides, solver).result
    : hasOv
      ? solver(qOverrides)
      : p.solved;
}

function normScale(limit: number, fallback = 1): number {
  const a = Math.abs(limit);
  return Number.isFinite(a) && a > 1e-6 ? a : fallback;
}

/** One verdict from a set of gates, for any kind of model. */
export function summarizeGates(
  gates: UnifiedGate[],
  counts: UnifiedEvalSummary["counts"],
): UnifiedEvalSummary {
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
  return {
    gates,
    pass: violatedCount === 0,
    worstMargin: Number.isFinite(worstMargin) ? worstMargin : 1,
    violatedCount,
    violationSum,
    counts,
  };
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

  const networks: readonly ConservationNetworkSpec[] = page.networks ?? [];
  const allNetRefs = new Set<string>();
  for (const net of networks) {
    for (const refId of conservationNetworkReferences(net)) {
      liveRefs.add(refId);
      allNetRefs.add(refId);
    }
  }
  const netRefIds = [...allNetRefs];

  const targetContexts = useAllScenarios
    ? page.contexts
    : [page.contexts.find((c) => c.id === page.active) ?? page.contexts[0]];

  // An edit made in an active alternative belongs to that alternative alone.
  const activeContext = page.contexts.find((c) => c.id === page.active);
  const ownedByActive = Object.keys({
    ...activeContext?.base,
    ...activeContext?.overrides,
  });
  const closureInputIds = new Set(
    (page.closures ?? [])
      .filter((c) => c.enabled !== false)
      .map((c) => c.inputId),
  );

  const slots: CompiledScenarioSlot[] = [];
  let wsCount = 0;

  for (const ctx of targetContexts) {
    const cPage = scenarioPage(page, ctx.id);
    const p = project(cPage);
    // A check on a live function counts even where the function fails now.
    const checked = (id: string) =>
      p.kinds[id] === "constraint" &&
      (!p.errors.has(id) ||
        (!!p.live && ancestors(p, id).some((a) => p.live!.has(a))));
    const reqIds = options.requirementIds?.length
      ? options.requirementIds.filter(checked)
      : cPage.regions.filter((r) => checked(r.id)).map((r) => r.id);

    if (slots.length === 0) wsCount = reqIds.length;

    // Checks lost to a missing external result are absent from `reqIds`.
    const external = p.external && {
      affects: (sourceIds: Iterable<string>, lost: ReadonlySet<string>) =>
        [...sourceIds].some(
          (id) => lost.has(id) || ancestors(p, id).some((a) => lost.has(a)),
        ),
      checkIds: cPage.regions
        .filter(
          (r) =>
            p.kinds[r.id] === "constraint" &&
            (!options.requirementIds?.length ||
              options.requirementIds.includes(r.id)),
        )
        .map((r) => r.id),
    };

    const swept = new Set<string>(options.sweptIds ?? []);
    if (!swept.size) {
      for (const r of cPage.regions) {
        // A closure drives its own input, so sweeping it would open the loop.
        if (
          p.kinds[r.id] === "quantity" &&
          !p.errors.has(r.id) &&
          !closureInputIds.has(r.id)
        ) {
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

    const regimeInputIds: string[] = [];
    if (p.live) {
      const seen = new Set<string>();
      for (const [, l] of p.live) {
        if (!l.fn.callRegimes) continue;
        for (const inId of l.inputs) {
          if (!seen.has(inId)) {
            seen.add(inId);
            regimeInputIds.push(inId);
          }
        }
      }
    }

    const kernel = reqIds.length
      ? compileDagKernel(cPage, subjectIds, reqIds, swept, p)
      : null;

    const fallbackSolver =
      !kernel && reqIds.length
        ? worksheetProjection.studySolver(cPage, [
            ...reqIds,
            ...subjectIds,
            ...regimeInputIds,
            ...swept,
            ...closures.map((c) => c.loop.targetId),
          ])
        : null;

    const netKernel = netRefIds.length
      ? compileDagKernel(cPage, netRefIds, [], swept, p)
      : null;
    const netFallbackSolver =
      !netKernel && netRefIds.length
        ? worksheetProjection.studySolver(cPage, [
            ...netRefIds,
            ...swept,
            ...closures.map((c) => c.loop.targetId),
          ])
        : null;
    const netAbsoluteTempIds = new Set<string>();
    for (const rid of netRefIds) {
      const q = responseQuantity(p, rid);
      if (q?.absolute) netAbsoluteTempIds.add(rid);
    }

    const missingRegimeInputIds = fallbackSolver
      ? []
      : regimeInputIds.filter(
          (id) => !kernel?.regById.has(id) && !netKernel?.regById.has(id),
        );
    const regimeKernel = missingRegimeInputIds.length
      ? compileDagKernel(cPage, missingRegimeInputIds, [], swept, p)
      : null;
    const regimeFallbackSolver =
      !regimeKernel && missingRegimeInputIds.length
        ? worksheetProjection.studySolver(cPage, [
            ...missingRegimeInputIds,
            ...swept,
            ...closures.map((c) => c.loop.targetId),
          ])
        : null;

    slots.push({
      id: ctx.id,
      label: ctx.label,
      page: cPage,
      pinnedIds:
        ctx.id === page.active
          ? new Set()
          : new Set([
              ...Object.keys(ctx.base),
              ...Object.keys(ctx.overrides),
              ...ownedByActive,
            ]),
      projection: p,
      ...(external && { external }),
      reqIds,
      kernel,
      closures,
      fallbackSolver,
      netRefIds,
      netKernel,
      netFallbackSolver,
      netAbsoluteTempIds,
      regimeKernel,
      regimeFallbackSolver,
    });
  }

  const evaluate = (
    overrides?: Readonly<Record<string, number>>,
    cornerInputs?: Readonly<Record<string, Readonly<Record<string, number>>>>,
  ): UnifiedEvalSummary => {
    const gates: UnifiedGate[] = [];
    const slotFallbackValues = new Map<string, ReadonlyMap<string, Quantity>>();
    const slotOverrides = new Map<string, Record<string, number>>();
    let worksheetN = 0;
    let geometryN = 0;
    let transientN = 0;

    for (const slot of slots) {
      const suffix = slots.length > 1 ? `@${slot.id}` : "";
      const p = slot.projection;
      const ov: Record<string, number> = {};
      for (const [id, v] of Object.entries(overrides ?? {}))
        if (!slot.pinnedIds.has(id)) ov[id] = v;
      Object.assign(ov, cornerInputs?.[slot.id]);
      slotOverrides.set(slot.id, ov);
      const hasOv = Object.keys(ov).length > 0;
      const runFallbackSolver = (
        solver: ReturnType<typeof worksheetProjection.studySolver>,
      ) => solveSlotWithClosures(slot, ov, hasOv, solver);

      // Results that no external run covers at these inputs. Everything that
      // depends on them is reported as unresolved instead of being evaluated.
      const lost = new Set(p.external?.missing);
      if (p.external) {
        const moved = Object.keys(ov).filter(
          (id) => ov[id] !== responseQuantity(p, id)?.value,
        );
        // A closure recomputes its input, which moves it unless the stored
        // value already balances and nothing else changed.
        for (const { loop, initial, expectedTarget } of slot.closures)
          if (
            moved.length > 0 ||
            Math.abs(expectedTarget.value - initial.value) >
              1e-4 * Math.max(1, Math.abs(initial.value))
          )
            moved.push(loop.inputId);
        for (const id of invalidatedExternalOutputs(p.external, moved))
          lost.add(id);
      }
      const needsRun = (ids: Iterable<string>) =>
        lost.size > 0 && !!slot.external?.affects(ids, lost);
      const unresolvedGate = (
        baseId: string,
        domain: UnifiedGateDomain,
        sourceId: string,
        label: string,
        reason: string = EXTERNAL_RESULT_MISSING,
      ) => {
        if (domain === "worksheet") worksheetN++;
        else if (domain === "geometry") geometryN++;
        else transientN++;
        gates.push({
          id: `${baseId}${suffix}`,
          baseId,
          domain,
          scenarioId: slot.id,
          scenarioLabel: slot.label,
          sourceId,
          label,
          value: NaN,
          limit: NaN,
          unit: "",
          margin: UNRESOLVED_MARGIN,
          relMargin: UNRESOLVED_MARGIN,
          pass: false,
          unresolved: true,
          message: `${label} is unresolved. ${reason}`,
        });
      };
      const unresolvedChecks = new Set(
        (slot.external?.checkIds ?? []).filter((id) => needsRun([id])),
      );
      for (const id of unresolvedChecks)
        unresolvedGate(`ws:${id}`, "worksheet", id, p.texts[id] || id);

      // 1. Worksheet Constraints
      if (slot.reqIds.length > 0) {
        if (slot.kernel) {
          const res = slot.kernel.evaluate(ov);
          for (let i = 0; i < slot.kernel.requirements.length; i++) {
            const cr = slot.kernel.requirements[i];
            if (unresolvedChecks.has(cr.id)) continue;
            const st = p.statements.get(cr.id);
            // Without a closure, rows that do not use a failed function are sound.
            const lostAll =
              res.diverged && (!res.external || slot.closures.length > 0);
            const subj = lostAll ? NaN : res.regs[cr.subjectReg];
            const bnd = lostAll ? NaN : res.regs[cr.boundReg];
            if (
              res.external &&
              !(Number.isFinite(subj) && Number.isFinite(bnd))
            ) {
              unresolvedGate(
                `ws:${cr.id}`,
                "worksheet",
                cr.id,
                p.texts[cr.id] || cr.id,
                res.divergedLabel,
              );
              continue;
            }
            const rawMargin =
              Number.isFinite(subj) && Number.isFinite(bnd)
                ? cr.relation === "<=" || cr.relation === "<"
                  ? bnd - subj
                  : subj - bnd
                : -1e3;
            const pass = !lostAll && rawMargin >= -1e-9;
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
          const solved = runFallbackSolver(slot.fallbackSolver);
          slotFallbackValues.set(slot.id, solved.values);

          for (const rid of slot.reqIds) {
            if (unresolvedChecks.has(rid)) continue;
            const st = p.statements.get(rid);
            const c = solved.constraints.get(rid);
            const actual = st ? solved.values.get(st.name) : undefined;
            if (!st || !c || !actual) {
              const errMsg =
                solved.errors.get(rid) ??
                ancestors(p, rid)
                  .map((a) => solved.errors.get(a))
                  .find(Boolean) ??
                "Constraint failed to evaluate.";
              unresolvedGate(
                `ws:${rid}`,
                "worksheet",
                rid,
                p.texts[rid] || rid,
                errMsg,
              );
              continue;
            }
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
        if (needsRun(blueprintSpecReferences(bp.spec))) {
          unresolvedGate(
            `geo:${bp.regionId}:${bp.panelId}:external`,
            "geometry",
            bp.regionId,
            bp.title,
          );
          continue;
        }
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
        } catch (err) {
          unresolvedGate(
            `geo:${bp.regionId}:${bp.panelId}:error`,
            "geometry",
            bp.regionId,
            bp.title,
            err instanceof Error ? err.message : String(err),
          );
        }
      }

      // 3. Live Multi-Phase State-Space & Mission ODE Transient Limits
      for (const ms of missions) {
        if (needsRun(missionSpecReferences(ms.spec))) {
          unresolvedGate(
            `ode:${ms.regionId}:${ms.panelId}:external`,
            "transient",
            ms.regionId,
            ms.title,
          );
          continue;
        }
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
        } catch (err) {
          unresolvedGate(
            `ode:${ms.regionId}:${ms.panelId}:error`,
            "transient",
            ms.regionId,
            ms.title,
            err instanceof Error ? err.message : String(err),
          );
        }
      }

      // 4. Persisted Multi-Domain Conservation Networks (steady-state + transient + spatial clearances)
      if (networks.length > 0) {
        let resolvedValues: Record<string, number> | undefined;
        if (slot.netRefIds.length > 0) {
          resolvedValues = {};
          if (slot.netKernel) {
            const res = slot.netKernel.evaluate(ov);
            if (!res.diverged) {
              for (const rid of slot.netRefIds) {
                const v = slot.netKernel.valueOf(rid);
                if (v !== undefined && Number.isFinite(v))
                  resolvedValues[rid] = v;
              }
            }
          } else if (hasOv && slot.netFallbackSolver) {
            const solved = runFallbackSolver(slot.netFallbackSolver);
            for (const rid of slot.netRefIds) {
              const st = p.statements.get(rid);
              const q = st ? solved.values.get(st.name) : undefined;
              if (q && Number.isFinite(q.value)) resolvedValues[rid] = q.value;
            }
          } else {
            for (const rid of slot.netRefIds) {
              const q = responseQuantity(p, rid);
              if (q && Number.isFinite(q.value)) resolvedValues[rid] = q.value;
            }
          }
        }

        for (const net of networks) {
          if (needsRun(conservationNetworkReferences(net))) {
            unresolvedGate(
              `net:${net.id}:external`,
              net.transient ? "transient" : "worksheet",
              `network:${net.id}`,
              net.name,
            );
            continue;
          }
          try {
            const sol = compileAndSolveConservationNetwork(net, undefined, {
              page: slot.page,
              resolvedValues,
              absoluteTempIds: slot.netAbsoluteTempIds,
            });
            for (const chk of sol.limitChecks) {
              if (chk.view === "transient" && !includeTransient) continue;
              const dom: UnifiedGateDomain =
                chk.view === "transient" ? "transient" : "worksheet";
              if (dom === "transient") transientN++;
              else worksheetN++;
              const op = chk.boundKind === "max" ? "≤" : "≥";
              gates.push({
                id: `net:${net.id}:${chk.id}${suffix}`,
                baseId: `net:${net.id}:${chk.id}`,
                domain: dom,
                scenarioId: slot.id,
                scenarioLabel: slot.label,
                sourceId: `network:${net.id}`,
                label: `${chk.label} ${op} ${chk.limit}${chk.unit ? ` ${chk.unit}` : ""}`,
                value: chk.value,
                limit: chk.limit,
                unit: chk.unit,
                margin: chk.margin,
                relMargin: chk.margin / normScale(chk.limit),
                pass: chk.pass,
                message: `${chk.label}: ${chk.value.toFixed(2)}${chk.unit ? ` ${chk.unit}` : ""} ${op} ${chk.limit}${chk.unit ? ` ${chk.unit}` : ""}`,
              });
            }
            if (includeGeometry) {
              for (const cl of sol.spatialClearances) {
                geometryN++;
                const gapMm = cl.gapM * 1000;
                const minMm = cl.minClearanceM * 1000;
                const marginMm = cl.marginM * 1000;
                gates.push({
                  id: `net:${net.id}:clr:${cl.fromComponentId}:${cl.toComponentId}${suffix}`,
                  baseId: `net:${net.id}:clr:${cl.fromComponentId}:${cl.toComponentId}`,
                  domain: "geometry",
                  scenarioId: slot.id,
                  scenarioLabel: slot.label,
                  sourceId: `network:${net.id}`,
                  label: `${net.name}: ${cl.fromComponentId}–${cl.toComponentId} clearance`,
                  value: gapMm,
                  limit: minMm,
                  unit: "mm",
                  margin: marginMm,
                  relMargin: marginMm / Math.max(1, minMm),
                  pass: cl.pass,
                  message: `Gap ${gapMm.toFixed(1)} mm vs min ${minMm.toFixed(1)} mm`,
                });
              }
            }
          } catch (err) {
            unresolvedGate(
              `net:${net.id}:error`,
              net.transient ? "transient" : "worksheet",
              `network:${net.id}`,
              net.name,
              err instanceof Error ? err.message : String(err),
            );
          }
        }
      }
    }

    for (const slot of slots) {
      const { live, externalRegimes } = slot.projection;
      const breachedByRow = new Map<string, string[]>();
      const addBreach = (id: string, text: string) => {
        const list = breachedByRow.get(id) ?? [];
        if (!list.includes(text)) list.push(text);
        breachedByRow.set(id, list);
      };
      // Check live functions at the evaluated trial values (falls back to projection values).
      if (live) {
        const trialOverrides = slotOverrides.get(slot.id) ?? {};
        const hasTrial = Object.keys(trialOverrides).length > 0;
        const needsRegimeEval = hasTrial || slot.closures.length > 0;
        let regimeFallbackValues: ReadonlyMap<string, Quantity> | undefined;
        if (needsRegimeEval) {
          if (slot.regimeKernel) {
            slot.regimeKernel.evaluate(trialOverrides);
          } else if (slot.regimeFallbackSolver) {
            regimeFallbackValues = solveSlotWithClosures(
              slot,
              trialOverrides,
              hasTrial,
              slot.regimeFallbackSolver,
            ).values;
          }
        }
        const wsFallbackValues = slotFallbackValues.get(slot.id);
        for (const [id, l] of live) {
          if (!l.fn.callRegimes) continue;
          const si = l.inputs.map((inId, idx): number => {
            if (Object.hasOwn(trialOverrides, inId))
              return trialOverrides[inId];
            if (slot.kernel?.regById.has(inId)) {
              return slot.kernel.valueOf(inId) ?? NaN;
            }
            const name = l.dependencies[idx];
            if (wsFallbackValues) {
              return wsFallbackValues.get(name)?.value ?? NaN;
            }
            if (networks.length > 0 && slot.netKernel?.regById.has(inId)) {
              return slot.netKernel.valueOf(inId) ?? NaN;
            }
            if (needsRegimeEval) {
              if (slot.regimeKernel?.regById.has(inId)) {
                return slot.regimeKernel.valueOf(inId) ?? NaN;
              }
              if (regimeFallbackValues) {
                return regimeFallbackValues.get(name)?.value ?? NaN;
              }
            }
            return slot.projection.solved.values.get(name)?.value ?? NaN;
          });
          if (si.some((v) => !Number.isFinite(v))) continue;
          try {
            for (const r of l.fn.callRegimes(si)) {
              if (!r.ok)
                addBreach(id, r.detail ? `${r.name} (${r.detail})` : r.name);
            }
          } catch {
            // Unresolved errors are handled separately.
          }
        }
      }
      if (externalRegimes) {
        for (const [id, list] of externalRegimes) {
          if (live?.has(id)) continue;
          for (const r of list) {
            if (!r.ok)
              addBreach(id, r.detail ? `${r.name} (${r.detail})` : r.name);
          }
        }
      }
      if (breachedByRow.size) {
        for (const g of gates) {
          if (g.scenarioId !== slot.id || g.unresolved) continue;
          const reasons: string[] = [];
          const checkIds =
            g.domain === "worksheet" && !g.sourceId.startsWith("network:")
              ? [g.sourceId, ...ancestors(slot.projection, g.sourceId)]
              : [...breachedByRow.keys()];
          for (const id of checkIds) {
            for (const text of breachedByRow.get(id) ?? [])
              if (!reasons.includes(text)) reasons.push(text);
          }
          if (reasons.length) {
            const summary = reasons.join("; ");
            g.outOfRegime = summary;
            g.pass = false;
            g.relMargin = Math.min(g.relMargin, -0.01);
            g.message = `Out of model regime: ${summary}`;
          }
        }
      }
      if (!live || ![...live.values()].some((l) => l.fn.approximate)) continue;
      for (const g of gates)
        if (
          g.scenarioId === slot.id &&
          (g.domain !== "worksheet" ||
            g.sourceId.startsWith("network:") ||
            ancestors(slot.projection, g.sourceId).some(
              (id) => live.get(id)?.fn.approximate,
            ))
        )
          g.approximate = true;
    }
    return summarizeGates(gates, {
      worksheet: worksheetN,
      geometry: geometryN,
      transient: transientN,
      scenarios: slots.length,
    });
  };

  return {
    scenarioIds: slots.map((s) => s.id),
    counts: {
      worksheet: wsCount,
      geometryPanels: blueprints.length,
      transientPanels:
        missions.length + networks.filter((n) => !!n.transient).length,
      scenarios: slots.length,
    },
    liveReferencedIds: liveRefs,
    evaluate,
  };
}
