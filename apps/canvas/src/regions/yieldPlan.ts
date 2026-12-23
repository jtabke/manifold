/** Monte Carlo yield, for any evaluable model. The caller chooses what scatters. */
import type { EvaluationPlan, EvaluationPoint } from "./evaluationPlan.ts";
import { createSeededRng, sampleStandardNormal } from "./solverMath.ts";
import type { UnifiedEvalSummary, UnifiedGate } from "./unifiedSystem.ts";

export type UnifiedYieldGateStats = {
  id: string;
  domain: UnifiedGate["domain"];
  scenarioId: string;
  scenarioLabel: string;
  label: string;
  unit: string;
  limit: number;
  passCount: number;
  passPct: number;
  meanValue: number;
  meanMargin: number;
  stdMargin: number;
  minMargin: number;
  maxMargin: number;
  cpk: number | null;
};

export type UnifiedYieldFailureWitness = {
  sampleIndex: number;
  inputs: Record<string, number>;
  worstMargin: number;
  violatedCount: number;
  failedGates: {
    id: string;
    domain: UnifiedGate["domain"];
    scenarioId: string;
    label: string;
    value: number;
    limit: number;
    unit: string;
    margin: number;
    relMargin: number;
    message: string;
  }[];
};

export type UnifiedYieldResult = {
  samples: number;
  seed: number;
  /** Inputs that scattered, and (with `sigmaPct`) those left at stated values. */
  variedInputs: string[];
  heldFixed: { id: string; name: string; reason: string }[];
  passCount: number;
  failCount: number;
  yieldPct: number;
  cpk: number | null;
  limitingGateId: string | null;
  gates: UnifiedYieldGateStats[];
  worstFailure: UnifiedYieldFailureWitness | null;
  counts: UnifiedEvalSummary["counts"];
};

export type YieldSubject = {
  inputs: readonly {
    id: string;
    nominal: number;
    sigma?: number;
    low?: number;
    high?: number;
  }[];
  heldFixed: UnifiedYieldResult["heldFixed"];
  samples: number;
  seed: number;
  /** For each other corner: its own nominal, and its scatter relative to `base`. */
  cornerNominals: readonly {
    id: string;
    inputs: readonly {
      id: string;
      nominal: number;
      base: number;
      scale: number;
    }[];
  }[];
};

const BATCH = 250;

export function* yieldPlan(
  subject: YieldSubject,
): EvaluationPlan<UnifiedYieldResult> {
  const { samples, seed, heldFixed, cornerNominals } = subject;
  const rng = createSeededRng(seed);

  type GateAccum = {
    id: string;
    domain: UnifiedGate["domain"];
    scenarioId: string;
    scenarioLabel: string;
    label: string;
    unit: string;
    limit: number;
    n: number;
    passCount: number;
    meanVal: number;
    meanMargin: number;
    m2Margin: number;
    minMargin: number;
    maxMargin: number;
  };
  const accum = new Map<string, GateAccum>();

  let passCount = 0;
  let worstFailure: UnifiedYieldFailureWitness | null = null;
  let lastCounts: UnifiedEvalSummary["counts"] = {
    worksheet: 0,
    geometry: 0,
    transient: 0,
    scenarios: 0,
  };

  const points: EvaluationPoint[] = [];
  for (let i = 0; i < samples; i++) {
    const sample: Record<string, number> = {};
    for (const d of subject.inputs) {
      let val: number;
      if (d.sigma !== undefined) {
        val = d.nominal + sampleStandardNormal(rng) * d.sigma;
        if (d.low !== undefined && val < d.low) val = d.low;
        if (d.high !== undefined && val > d.high) val = d.high;
      } else {
        val = d.low! + rng() * (d.high! - d.low!);
      }
      sample[d.id] = val;
    }

    const cornerInputs = Object.fromEntries(
      cornerNominals.map((c) => [
        c.id,
        Object.fromEntries(
          c.inputs.map((d) => [
            d.id,
            d.nominal + (sample[d.id] - d.base) * d.scale,
          ]),
        ),
      ]),
    );
    points.push({ inputs: sample, cornerInputs });
  }
  const results: UnifiedEvalSummary[] = [];
  for (let i = 0; i < points.length; i += BATCH)
    results.push(...(yield points.slice(i, i + BATCH)));

  for (const [i, ev] of results.entries()) {
    const { inputs } = points[i];
    lastCounts = ev.counts;
    if (ev.pass) {
      passCount++;
    } else if (
      !worstFailure ||
      ev.worstMargin < worstFailure.worstMargin - 1e-12
    ) {
      worstFailure = {
        sampleIndex: i,
        inputs: { ...inputs },
        worstMargin: ev.worstMargin,
        violatedCount: ev.violatedCount,
        failedGates: ev.gates
          .filter((g) => !g.pass)
          .sort((a, b) => a.relMargin - b.relMargin)
          .map((g) => ({
            id: g.id,
            domain: g.domain,
            scenarioId: g.scenarioId,
            label: g.label,
            value: g.value,
            limit: g.limit,
            unit: g.unit,
            margin: g.margin,
            relMargin: g.relMargin,
            message: g.message,
          })),
      };
    }

    for (const g of ev.gates) {
      let acc = accum.get(g.id);
      if (!acc) {
        acc = {
          id: g.id,
          domain: g.domain,
          scenarioId: g.scenarioId,
          scenarioLabel: g.scenarioLabel,
          label: g.label,
          unit: g.unit,
          limit: g.limit,
          n: 0,
          passCount: 0,
          meanVal: 0,
          meanMargin: 0,
          m2Margin: 0,
          minMargin: Infinity,
          maxMargin: -Infinity,
        };
        accum.set(g.id, acc);
      }
      acc.n++;
      if (g.pass) acc.passCount++;
      const v = Number.isFinite(g.value) ? g.value : 0;
      acc.meanVal += (v - acc.meanVal) / acc.n;
      const m = Number.isFinite(g.margin) ? g.margin : -1e3;
      const delta = m - acc.meanMargin;
      acc.meanMargin += delta / acc.n;
      const delta2 = m - acc.meanMargin;
      acc.m2Margin += delta * delta2;
      if (m < acc.minMargin) acc.minMargin = m;
      if (m > acc.maxMargin) acc.maxMargin = m;
    }
  }

  const gateStats: UnifiedYieldGateStats[] = [...accum.values()].map((acc) => {
    const variance = acc.n > 1 ? acc.m2Margin / (acc.n - 1) : 0;
    const stdMargin = Math.sqrt(Math.max(0, variance));
    const cpk = stdMargin > 1e-12 ? acc.meanMargin / (3 * stdMargin) : null;
    return {
      id: acc.id,
      domain: acc.domain,
      scenarioId: acc.scenarioId,
      scenarioLabel: acc.scenarioLabel,
      label: acc.label,
      unit: acc.unit,
      limit: acc.limit,
      passCount: acc.passCount,
      passPct: (acc.passCount / Math.max(1, acc.n)) * 100,
      meanValue: acc.meanVal,
      meanMargin: acc.meanMargin,
      stdMargin,
      minMargin: Number.isFinite(acc.minMargin) ? acc.minMargin : 0,
      maxMargin: Number.isFinite(acc.maxMargin) ? acc.maxMargin : 0,
      cpk,
    };
  });

  gateStats.sort((a, b) => {
    const pDiff = a.passPct - b.passPct;
    if (Math.abs(pDiff) > 1e-9) return pDiff;
    const ca = a.cpk ?? Infinity;
    const cb = b.cpk ?? Infinity;
    return ca - cb;
  });

  let overallCpk: number | null = null;
  let limitingGateId: string | null = null;
  for (const g of gateStats) {
    if (g.cpk !== null && (overallCpk === null || g.cpk < overallCpk)) {
      overallCpk = g.cpk;
      limitingGateId = g.id;
    }
  }
  if (limitingGateId === null && gateStats.length > 0) {
    limitingGateId = gateStats[0].id;
  }

  return {
    samples,
    seed,
    variedInputs: subject.inputs.map((d) => d.id),
    heldFixed,
    passCount,
    failCount: samples - passCount,
    yieldPct: (passCount / samples) * 100,
    cpk: overallCpk,
    limitingGateId,
    gates: gateStats,
    worstFailure,
    counts: lastCounts,
  };
}
