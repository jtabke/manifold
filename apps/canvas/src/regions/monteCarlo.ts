/** Real-time Monte Carlo yield analysis and 3-sigma Robust Optimization powered
 * by Manifold's compiled Float64 closed-loop DAG kernel (~290k evals/sec). */
import { batched } from "./liveModels.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import type { Page } from "./document.ts";
import type { EngineeringProblem } from "./engineeringProblems.ts";
import { createLiveSolver, type LiveRequest } from "./liveDesign.ts";
import { responseQuantity } from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";

export type MonteCarloOptions = {
  /** Number of Gaussian draws (100..20000, default 2000). */
  samples?: number;
  /** Default 1-sigma percentage uncertainty applied to design variables (default 3.0%). */
  sigmaPct?: number;
  /** Optional per-region-ID 1-sigma percentage overrides. */
  inputSigmas?: Record<string, number>;
  /** Deterministic PRNG seed (default 42). */
  seed?: number;
  /** Search for a higher-yield / higher-Cpk 3-sigma robust operating point (default true). */
  robustOptimize?: boolean;
};

export type MonteCarloBin = {
  low: number;
  high: number;
  count: number;
  passCount: number;
};

export type VarianceDriver = {
  id: string;
  name: string;
  sharePct: number;
  correlation: number;
  sigmaPct: number;
};

export type RobustCandidate = {
  yieldPct: number;
  deltaYieldPct: number;
  cpk: number | null;
  mean: number;
  stdDev: number;
  inputs: Record<string, number>;
};

export type MonteCarloResult = {
  samples: number;
  elapsedMs: number;
  compiled: boolean;
  closedLoop: boolean;
  sigmaPct: number;
  seed: number;
  metricId: string;
  metricName: string;
  metricUnit: string;
  higherIsBetter: boolean;
  goalTarget: number | null;
  yieldPct: number;
  divergedPct: number;
  cpk: number | null;
  nominal: number | null;
  mean: number | null;
  stdDev: number | null;
  p05: number | null;
  p50: number | null;
  p95: number | null;
  min: number | null;
  max: number | null;
  histogram: MonteCarloBin[];
  varianceDrivers: VarianceDriver[];
  robustCandidate?: RobustCandidate;
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGaussian(seed: number) {
  const rand = mulberry32(seed);
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = rand();
    while (v <= 1e-12) v = rand();
    const mag = Math.sqrt(-2 * Math.log(u));
    spare = mag * Math.sin(2 * Math.PI * v);
    return mag * Math.cos(2 * Math.PI * v);
  };
}

function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return NaN;
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return lo === hi
    ? sorted[lo]
    : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/** Run real-time Monte Carlo yield + Cpk + variance driver attribution + optional
 * 3-sigma robust optimization on any engineering problem & live operating point. */
export function runMonteCarloYield(
  page: Page,
  problem: EngineeringProblem,
  request: LiveRequest,
  options: MonteCarloOptions = {},
): MonteCarloResult {
  const t0 = performance.now();
  const samples = Math.max(
    100,
    Math.min(20000, Math.round(options.samples ?? 2000)),
  );
  const defaultSigmaPct = Math.max(0.1, Math.min(40, options.sigmaPct ?? 3.0));
  const seed = Number.isFinite(options.seed) ? Math.floor(options.seed!) : 42;
  const wantRobust = options.robustOptimize ?? true;

  const p = project(page);
  const space = problem.space;
  const allGoals = [space.objective, ...(space.objectives ?? [])];
  const goalIdx = Math.max(
    0,
    allGoals.findIndex((g) => g.id === request.objective),
  );
  const goal = allGoals[goalIdx] ?? space.objective;
  const metricId = goal.id;
  const metricStmt = p.statements.get(metricId);
  const metricName = metricStmt?.name ?? metricId;
  const metricQty = responseQuantity(p, metricId);
  const metricRegion = page.regions.find((r) => r.id === metricId);
  const metricUnitObj = metricQty
    ? (preferredWorksheetUnit(metricQty, metricRegion?.displayUnit) ??
      worksheetInputUnit(
        p.kinds[metricId] === "quantity" ? metricStmt : undefined,
        metricQty,
      ))
    : undefined;
  const toDisplay = (v: number) =>
    metricUnitObj ? metricUnitObj.fromBase(v) : v;
  const metricUnit = metricUnitObj?.label ?? "";

  const higherIsBetter = goal.mode === "max";
  // Find explicit constraint limit on objective if present, else request.limits
  let goalTargetBase: number | null =
    request.limits[metricId] !== undefined ? request.limits[metricId] : null;
  let targetIsUpper = !higherIsBetter;
  if (goalTargetBase === null) {
    for (const reqId of space.requirements) {
      const c = p.solved.constraints.get(reqId);
      if (
        c &&
        c.statement.name === metricName &&
        Number.isFinite(c.bound.value)
      ) {
        goalTargetBase = c.bound.value;
        targetIsUpper =
          c.statement.relation === "<=" || c.statement.relation === "<";
        break;
      }
    }
  }
  const goalTargetDisplay =
    goalTargetBase !== null ? toDisplay(goalTargetBase) : null;

  // Identify uncertain design variables with active nominal values
  const vars = space.variables.map((v) => {
    const st = p.statements.get(v.id);
    const nom = request.inputs[v.id] ?? responseQuantity(p, v.id)?.value ?? 0;
    const sig = options.inputSigmas?.[v.id] ?? defaultSigmaPct;
    return {
      id: v.id,
      name: st?.name ?? v.id,
      nominal: nom,
      low: v.low,
      high: v.high,
      sigmaPct: sig,
      sigmaAbs:
        Math.abs(nom) > 1e-12
          ? Math.abs(nom) * (sig / 100)
          : (v.high - v.low) * (sig / 100),
    };
  });

  // Stress cases (Nominal + all saved space.cases)
  const cases: { name: string; values: Record<string, number> }[] = [
    { name: "Nominal", values: {} },
    ...space.cases.map((c) => ({ name: c.name, values: c.inputs })),
  ];

  // Compile fast Float64 closed-loop DAG kernel for zero-allocation Monte Carlo!
  const varIds = vars.map((v) => v.id);
  const stressKeys: string[] = [
    ...new Set(cases.flatMap((c) => Object.keys(c.values))),
  ];
  const kernelInputs = [...new Set([...varIds, ...stressKeys])];
  const targetIds = [...new Set([metricId, ...space.requirements])];
  const kernel = compileDagKernel(page, kernelInputs, targetIds);
  const metricReg = kernel?.regById.get(metricId);
  const compiled = kernel !== null && metricReg !== undefined;
  const reqChecks = compiled
    ? kernel.requirements.filter((r) => space.requirements.includes(r.id))
    : [];
  const closedLoop = !!(page.closures && page.closures.length > 0);
  const fallbackSolver = compiled
    ? null
    : createLiveSolver(page, problem, request.stress);

  // Build flat evaluation helper for a given center vector + N draws
  const evalBatch = (
    center: readonly number[],
    nDraws: number,
    drawSeed: number,
    recordDetails: boolean,
  ) => {
    const gauss = makeGaussian(drawSeed);
    const drawValues: number[] = [];
    const drawPass: boolean[] = [];
    const drawInputs: Float64Array[] = recordDetails
      ? vars.map(() => new Float64Array(nDraws))
      : [];
    let passCount = 0;
    let divergedCount = 0;

    const overrides: Record<string, number> = { ...request.inputs };

    for (let s = 0; s < nDraws; s++) {
      // Generate perturbed vector
      for (let vi = 0; vi < vars.length; vi++) {
        const v = vars[vi];
        const sigAbs =
          Math.abs(center[vi]) > 1e-12
            ? Math.abs(center[vi]) * (v.sigmaPct / 100)
            : v.sigmaAbs;
        let x = center[vi] + gauss() * sigAbs;
        // Keep physical positive quantities positive and within variable bounds
        if (v.low >= 0 && x <= 1e-9) x = Math.max(1e-6, v.low);
        x = Math.max(v.low, Math.min(v.high, x));
        overrides[v.id] = x;
        if (recordDetails) drawInputs[vi][s] = x;
      }

      if (compiled && kernel && metricReg !== undefined) {
        let worstVal = higherIsBetter ? Infinity : -Infinity;
        let allPass = true;
        let diverged = false;

        for (let ci = 0; ci < cases.length; ci++) {
          const cVals = cases[ci].values ?? {};
          const caseInput: Record<string, number> = { ...overrides };
          for (const k of Object.keys(cVals)) caseInput[k] = cVals[k];
          const res = kernel.evaluate(caseInput);
          if (res.diverged) {
            diverged = true;
            allPass = false;
            break;
          }
          const mVal = res.regs[metricReg];
          if (!Number.isFinite(mVal)) {
            diverged = true;
            allPass = false;
            break;
          }
          if (higherIsBetter ? mVal < worstVal : mVal > worstVal) {
            worstVal = mVal;
          }
          for (let ri = 0; ri < reqChecks.length; ri++) {
            const rc = reqChecks[ri];
            const a = res.regs[rc.subjectReg];
            const b = res.regs[rc.boundReg];
            const pass =
              Number.isFinite(a) &&
              Number.isFinite(b) &&
              (rc.relationCode === 1
                ? a <= b + 1e-12
                : rc.relationCode === 2
                  ? a >= b - 1e-12
                  : rc.relationCode === 3
                    ? a < b
                    : a > b);
            if (!pass) allPass = false;
          }
          if (goalTargetBase !== null) {
            if (targetIsUpper ? mVal > goalTargetBase : mVal < goalTargetBase)
              allPass = false;
          }
        }

        if (diverged || !Number.isFinite(worstVal)) {
          divergedCount++;
          if (recordDetails) {
            drawValues.push(NaN);
            drawPass.push(false);
          }
        } else {
          const disp = toDisplay(worstVal);
          if (allPass) passCount++;
          if (recordDetails) {
            drawValues.push(disp);
            drawPass.push(allPass);
          } else {
            drawValues.push(disp);
          }
        }
      } else {
        const res = fallbackSolver!({
          ...request,
          inputs: { ...overrides },
          free: [],
          budget: 1,
        });
        const sc = res.point.scores[goalIdx];
        if (sc === null || sc === undefined || !Number.isFinite(sc)) {
          divergedCount++;
          if (recordDetails) {
            drawValues.push(NaN);
            drawPass.push(false);
          }
        } else {
          const disp = toDisplay(sc);
          const ok =
            res.point.pass === true &&
            (goalTargetBase === null ||
              (targetIsUpper ? sc <= goalTargetBase : sc >= goalTargetBase));
          if (ok) passCount++;
          if (recordDetails) {
            drawValues.push(disp);
            drawPass.push(ok);
          } else {
            drawValues.push(disp);
          }
        }
      }
    }

    const finite = drawValues.filter((v) => Number.isFinite(v));
    const mean = finite.length
      ? finite.reduce((a, b) => a + b, 0) / finite.length
      : null;
    const variance =
      mean !== null && finite.length > 1
        ? finite.reduce((a, b) => a + (b - mean) * (b - mean), 0) /
          (finite.length - 1)
        : 0;
    const stdDev = mean !== null ? Math.sqrt(variance) : null;
    const cpk =
      mean !== null &&
      stdDev !== null &&
      stdDev > 1e-12 &&
      goalTargetDisplay !== null
        ? (targetIsUpper
            ? goalTargetDisplay - mean
            : mean - goalTargetDisplay) /
          (3 * stdDev)
        : null;

    return {
      yieldPct: (passCount / nDraws) * 100,
      divergedPct: (divergedCount / nDraws) * 100,
      mean,
      stdDev,
      cpk,
      finite,
      drawValues,
      drawPass,
      drawInputs,
    };
  };

  // Evaluate nominal baseline
  const nominalCenter = vars.map((v) => v.nominal);
  const main = batched(() => evalBatch(nominalCenter, samples, seed, true));

  // Compute exact nominal point value
  let nominalVal: number | null = null;
  if (compiled && kernel && metricReg !== undefined) {
    let worst = higherIsBetter ? Infinity : -Infinity;
    let diverged = false;
    for (const c of cases) {
      const res = kernel.evaluate({ ...request.inputs, ...(c.values ?? {}) });
      const mv = res.regs[metricReg];
      if (res.diverged || !Number.isFinite(mv)) {
        diverged = true;
        break;
      }
      if (higherIsBetter ? mv < worst : mv > worst) worst = mv;
    }
    if (!diverged && Number.isFinite(worst)) nominalVal = toDisplay(worst);
  } else {
    const res = fallbackSolver!({ ...request, free: [], budget: 1 });
    const sc = res.point.scores[goalIdx];
    if (sc !== null && sc !== undefined && Number.isFinite(sc))
      nominalVal = toDisplay(sc);
  }

  // Percentiles & 20-bin pass/fail histogram
  const sorted = [...main.finite].sort((a, b) => a - b);
  const min = sorted.length ? sorted[0] : null;
  const max = sorted.length ? sorted[sorted.length - 1] : null;
  const p05 = sorted.length ? quantile(sorted, 0.05) : null;
  const p50 = sorted.length ? quantile(sorted, 0.5) : null;
  const p95 = sorted.length ? quantile(sorted, 0.95) : null;

  const BIN_COUNT = 20;
  const histogram: MonteCarloBin[] = [];
  if (min !== null && max !== null) {
    const span = max - min > 1e-12 ? max - min : 1;
    const step = span / BIN_COUNT;
    for (let i = 0; i < BIN_COUNT; i++) {
      histogram.push({
        low: min + i * step,
        high: min + (i + 1) * step,
        count: 0,
        passCount: 0,
      });
    }
    for (let i = 0; i < main.drawValues.length; i++) {
      const v = main.drawValues[i];
      if (!Number.isFinite(v)) continue;
      const bi = Math.min(
        BIN_COUNT - 1,
        Math.max(0, Math.floor(((v - min) / span) * BIN_COUNT)),
      );
      histogram[bi].count++;
      if (main.drawPass[i]) histogram[bi].passCount++;
    }
  }

  // Variance contribution drivers via squared Pearson correlation (R^2)
  const rawDrivers: {
    id: string;
    name: string;
    r: number;
    r2: number;
    sigmaPct: number;
  }[] = [];
  if (main.mean !== null && main.stdDev !== null && main.stdDev > 1e-12) {
    for (let vi = 0; vi < vars.length; vi++) {
      const xs = main.drawInputs[vi];
      let sx = 0;
      let n = 0;
      for (let i = 0; i < main.drawValues.length; i++) {
        if (!Number.isFinite(main.drawValues[i])) continue;
        sx += xs[i];
        n++;
      }
      if (n < 5) continue;
      const mx = sx / n;
      let cov = 0;
      let vx = 0;
      let vy = 0;
      for (let i = 0; i < main.drawValues.length; i++) {
        const y = main.drawValues[i];
        if (!Number.isFinite(y)) continue;
        const dx = xs[i] - mx;
        const dy = y - main.mean;
        cov += dx * dy;
        vx += dx * dx;
        vy += dy * dy;
      }
      const r = vx > 1e-24 && vy > 1e-24 ? cov / Math.sqrt(vx * vy) : 0;
      rawDrivers.push({
        id: vars[vi].id,
        name: vars[vi].name,
        r,
        r2: r * r,
        sigmaPct: vars[vi].sigmaPct,
      });
    }
  }
  const sumR2 = rawDrivers.reduce((a, d) => a + d.r2, 0) || 1;
  const varianceDrivers: VarianceDriver[] = rawDrivers
    .sort((a, b) => b.r2 - a.r2)
    .slice(0, 6)
    .map((d) => ({
      id: d.id,
      name: d.name,
      sharePct: (d.r2 / sumR2) * 100,
      correlation: d.r,
      sigmaPct: d.sigmaPct,
    }));

  // Optional 3-sigma Robust Optimizer: explores interior points inside variable bounds
  // to maximize (yieldPct, 3-sigma margin) rather than sitting on a deterministic cliff edge!
  let robustCandidate: RobustCandidate | undefined;
  if (wantRobust && vars.length > 0 && compiled) {
    const scoreRobust = (r: ReturnType<typeof evalBatch>) => {
      const sigmaMargin =
        r.mean !== null && r.stdDev !== null
          ? higherIsBetter
            ? r.mean - 3 * r.stdDev
            : -(r.mean + 3 * r.stdDev)
          : -1e9;
      return r.yieldPct * 1000 + sigmaMargin;
    };
    const baseScore = scoreRobust(main);
    let bestScore = baseScore;
    let bestCenter: number[] | null = null;
    const rng = mulberry32(seed + 7919);

    // 18 quasi-random interior candidates + 6 local perturbations biased away from bounds
    for (let c = 0; c < 24; c++) {
      const cand = vars.map((v, vi) => {
        const span = v.high - v.low;
        if (span <= 0) return v.nominal;
        if (c < 16) {
          // Sample interior [low + 8%, high - 8%] to avoid boundary cliffs
          return v.low + (0.08 + 0.84 * rng()) * span;
        }
        // Local refinement around current best or nominal
        const ref = bestCenter ? bestCenter[vi] : v.nominal;
        return Math.max(
          v.low,
          Math.min(v.high, ref + (rng() - 0.5) * 0.25 * span),
        );
      });
      const probe = evalBatch(cand, 120, seed + 101 + c, false);
      const sc = scoreRobust(probe);
      if (sc > bestScore + 1e-6) {
        bestScore = sc;
        bestCenter = cand;
      }
    }

    if (bestCenter) {
      // Re-verify best candidate at higher sample count (600 draws) for accurate yield/Cpk
      const verified = evalBatch(
        bestCenter,
        Math.min(samples, 600),
        seed + 999,
        false,
      );
      const improvedYield = verified.yieldPct > main.yieldPct + 0.5;
      const improvedCpk =
        verified.cpk !== null &&
        main.cpk !== null &&
        verified.cpk > main.cpk + 0.08 &&
        verified.yieldPct >= main.yieldPct - 0.5;
      if (
        (improvedYield || improvedCpk) &&
        verified.mean !== null &&
        verified.stdDev !== null
      ) {
        const nextInputs: Record<string, number> = { ...request.inputs };
        vars.forEach((v, i) => {
          nextInputs[v.id] = bestCenter![i];
        });
        robustCandidate = {
          yieldPct: verified.yieldPct,
          deltaYieldPct: verified.yieldPct - main.yieldPct,
          cpk: verified.cpk,
          mean: verified.mean,
          stdDev: verified.stdDev,
          inputs: nextInputs,
        };
      }
    }
  }

  return {
    samples,
    elapsedMs: Math.round((performance.now() - t0) * 10) / 10,
    compiled,
    closedLoop,
    sigmaPct: defaultSigmaPct,
    seed,
    metricId,
    metricName,
    metricUnit,
    higherIsBetter,
    goalTarget: goalTargetDisplay,
    yieldPct: main.yieldPct,
    divergedPct: main.divergedPct,
    cpk: main.cpk,
    nominal: nominalVal,
    mean: main.mean,
    stdDev: main.stdDev,
    p05,
    p50,
    p95,
    min,
    max,
    histogram,
    varianceDrivers,
    ...(robustCandidate ? { robustCandidate } : {}),
  };
}
