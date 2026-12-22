/** Multi-Constraint Joint Inverse Solver ("Solve All") + Contradiction / Breakthrough Detector (IIS).
 * Uses damped Levenberg-Marquardt / Gauss-Newton feasibility projection over the
 * Unified Multi-Domain Constraint Evaluator (`unifiedSystem.ts`) to simultaneously
 * satisfy ALL worksheet constraints, 2D Blueprint clearances, State-Space ODE limits,
 * and operating corners with minimum displacement from the current design.
 *
 * When no feasible point exists inside bounds (a physical wall), automatically
 * computes pairwise constraint gradient cosines to surface the exact contradicting
 * constraint pair (IIS) and computes exact technology breakthrough thresholds. */
import { unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  formatCompactNumber,
  solveDampedLinearSystem,
  solveLinearSystem,
} from "./solverMath.ts";
import {
  createUnifiedEvaluator,
  type UnifiedEvalSummary,
  type UnifiedGate,
} from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
} from "./worksheetProjection.ts";

export type JointSolveRequest = {
  inputIds?: string[];
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  boundsScale?: number;
  bounds?: Record<string, [number, number]>;
  objectiveId?: string;
  objectiveMode?: "min" | "max";
  objectiveWeight?: number;
  maxIterations?: number;
};

export type JointVarChange = {
  id: string;
  name: string;
  currentValue: number;
  solvedValue: number;
  displayCurrent: number;
  displaySolved: number;
  unit: string;
  deltaPct: number;
  atBound: "low" | "high" | null;
};

export type JointGateComparison = {
  id: string;
  domain: UnifiedGate["domain"];
  scenarioId: string;
  scenarioLabel: string;
  label: string;
  unit: string;
  beforeValue: number;
  afterValue: number;
  limit: number;
  beforePass: boolean;
  afterPass: boolean;
  beforeMargin: number;
  afterMargin: number;
};

export type GateContradiction = {
  gateA: {
    id: string;
    label: string;
    domain: UnifiedGate["domain"];
    scenarioLabel: string;
  };
  gateB: {
    id: string;
    label: string;
    domain: UnifiedGate["domain"];
    scenarioLabel: string;
  };
  cosine: number;
  sharedDrivers: string[];
  summary: string;
};

export type BreakthroughThreshold = {
  kind: "parameter" | "requirement";
  id: string;
  label: string;
  currentFormatted: string;
  requiredFormatted: string;
  requiredValue: number;
  deltaPct: number;
  summary: string;
};

export type JointSolveResult = {
  status: "already-feasible" | "solved" | "infeasible";
  solved: boolean;
  iterations: number;
  beforePassCount: number;
  afterPassCount: number;
  totalGates: number;
  counts: {
    worksheet: number;
    geometry: number;
    transient: number;
    scenarios: number;
  };
  inputs: Record<string, number>;
  changes: JointVarChange[];
  gates: JointGateComparison[];
  contradictions: GateContradiction[];
  breakthroughs: BreakthroughThreshold[];
  objectiveBefore?: number;
  objectiveAfter?: number;
  objectiveDeltaPct?: number;
  objectiveUnit?: string;
};

export function solveJointSystem(
  page: Page,
  req: JointSolveRequest = {},
): JointSolveResult {
  const boundsScale = req.boundsScale ?? 3.0;
  if (
    typeof boundsScale !== "number" ||
    !Number.isFinite(boundsScale) ||
    boundsScale < 1.05 ||
    boundsScale > 25
  ) {
    throw Error("Use a finite boundsScale between 1.05 and 25.");
  }
  if (
    req.objectiveMode !== undefined &&
    req.objectiveMode !== "min" &&
    req.objectiveMode !== "max"
  ) {
    throw Error("Choose 'min' or 'max' for objectiveMode.");
  }
  const objectiveWeight = req.objectiveWeight ?? 1.0;
  if (
    typeof objectiveWeight !== "number" ||
    !Number.isFinite(objectiveWeight) ||
    objectiveWeight <= 0 ||
    objectiveWeight > 1e6
  ) {
    throw Error("Use a positive finite objectiveWeight up to 1e6.");
  }
  if (
    req.maxIterations !== undefined &&
    (!Number.isSafeInteger(req.maxIterations) ||
      req.maxIterations < 1 ||
      req.maxIterations > 200)
  ) {
    throw Error("Use an integer maxIterations between 1 and 200.");
  }
  if (req.bounds !== undefined) {
    if (
      !req.bounds ||
      typeof req.bounds !== "object" ||
      Array.isArray(req.bounds)
    ) {
      throw Error(
        "Joint solver bounds must be an object of [low, high] pairs.",
      );
    }
    for (const [key, pair] of Object.entries(req.bounds)) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "number" ||
        typeof pair[1] !== "number" ||
        !Number.isFinite(pair[0]) ||
        !Number.isFinite(pair[1]) ||
        pair[0] > pair[1]
      ) {
        throw Error(
          `Joint solver bounds for (${key}) must be finite [low, high] with low <= high.`,
        );
      }
    }
  }

  const p = project(page);
  const hasObjective = req.objectiveId !== undefined;
  let objectiveUnit = "";
  if (hasObjective) {
    const objId = req.objectiveId!;
    const objQ = responseQuantity(p, objId);
    if (!objQ || !Number.isFinite(objQ.value)) {
      throw Error(
        `Joint solver objective (${objId}) must be an existing finite numeric quantity.`,
      );
    }
    const ul = objQ.absolute ? "K" : unitLabel(objQ);
    objectiveUnit = ul === "1" ? "" : ul;
  }

  // First create unified evaluator to discover all constraints + live blueprint/mission bindings
  const prelim = createUnifiedEvaluator(page, {
    includeGeometry: req.includeGeometry !== false,
    includeTransient: req.includeTransient !== false,
    allScenarios: req.allScenarios !== false,
  });

  // Identify scenario-overridden environmental variables (e.g. t_amb) so multi-corner
  // solving & breakthrough probes optimize design parameters rather than changing the weather!
  const cornerOverrides = new Set<string>();
  if (req.allScenarios !== false && page.contexts.length > 1) {
    for (const ctx of page.contexts) {
      if (ctx.id === "original") continue;
      for (const k of Object.keys(ctx.overrides)) {
        cornerOverrides.add(k);
      }
    }
  }

  // Discover candidate editable decision variables (up to 32)
  let chosenIds: string[];
  if (req.inputIds && req.inputIds.length > 0) {
    for (const id of req.inputIds) {
      if (!canVaryInput(page, p, id)) {
        throw Error(`Joint solver input (${id}) must be an editable quantity.`);
      }
    }
    chosenIds = [...new Set(req.inputIds)].slice(0, 32);
  } else {
    const candidateSet = new Set<string>();
    // Upstream of objective if provided
    if (req.objectiveId) {
      candidateSet.add(req.objectiveId);
      for (const a of ancestors(p, req.objectiveId)) candidateSet.add(a);
    }
    // Upstream of all worksheet constraints
    for (const r of page.regions) {
      if (p.kinds[r.id] !== "constraint" || p.errors.has(r.id)) continue;
      const st = p.statements.get(r.id);
      const subjId = st
        ? (p.bindings[r.id]?.[st.name] ?? p.sources[st.name]?.[0])
        : undefined;
      for (const a of ancestors(p, r.id)) candidateSet.add(a);
      if (subjId) {
        candidateSet.add(subjId);
        for (const a of ancestors(p, subjId)) candidateSet.add(a);
      }
    }
    // Upstream of live geometry & transient panels
    for (const refId of prelim.liveReferencedIds) {
      candidateSet.add(refId);
      for (const a of ancestors(p, refId)) candidateSet.add(a);
    }
    const allEditable = [...candidateSet].filter((id) =>
      canVaryInput(page, p, id),
    );
    const designEditable = allEditable.filter((id) => !cornerOverrides.has(id));
    chosenIds = (
      designEditable.length > 0 ? designEditable : allEditable
    ).slice(0, 32);
  }

  const vars = chosenIds
    .map((id) => {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (!st || !q || !Number.isFinite(q.value)) return null;
      const u = worksheetInputUnit(st, q);
      const x0 = q.value;
      const scale = Math.max(Math.abs(x0), 1e-6);
      const custom = req.bounds?.[id];
      const lo = custom
        ? custom[0]
        : x0 > 0
          ? x0 / boundsScale
          : x0 - scale * (boundsScale - 1);
      const hi = custom
        ? custom[1]
        : x0 > 0
          ? x0 * boundsScale
          : x0 + scale * (boundsScale - 1);
      return {
        id,
        name: st.name,
        x0,
        scale,
        lo,
        hi,
        uLo: (lo - x0) / scale,
        uHi: (hi - x0) / scale,
        unit: u.label && u.label !== "1" ? u.label : "",
        fromBase: u.fromBase,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const sweptSet = new Set<string>(vars.map((v) => v.id));
  const evaluator = createUnifiedEvaluator(page, {
    includeGeometry: req.includeGeometry !== false,
    includeTransient: req.includeTransient !== false,
    allScenarios: req.allScenarios !== false,
    sweptIds: sweptSet,
  });

  // Compile fast objective evaluator when objectiveId is requested
  let evalObjective:
    | ((ov?: Readonly<Record<string, number>>) => number)
    | null = null;
  let objectiveBefore: number | undefined;
  if (hasObjective) {
    const objId = req.objectiveId!;
    const objClosures = compileSizingClosures(page, p, sweptSet);
    const objKernel = compileDagKernel(page, [objId], [], sweptSet, p);
    const objFallback = objKernel
      ? null
      : worksheetProjection.studySolver(page, [
          objId,
          ...sweptSet,
          ...objClosures.map((c) => c.loop.targetId),
        ]);
    const objStmt = p.statements.get(objId);
    evalObjective = (ov?: Readonly<Record<string, number>>): number => {
      const map = ov ? { ...ov } : {};
      if (objKernel) {
        const res = objKernel.evaluate(map);
        if (res.diverged) return NaN;
        const v = objKernel.valueOf(objId);
        return v !== undefined && Number.isFinite(v) ? v : NaN;
      }
      const qOverrides: Record<string, Quantity> = {};
      for (const [id, val] of Object.entries(map)) {
        const st = p.statements.get(id);
        const q = responseQuantity(p, id);
        if (st && q && Number.isFinite(val)) {
          qOverrides[st.name] = { ...q, value: val };
        }
      }
      const solved = objClosures.length
        ? convergeSizingClosures(objClosures, qOverrides, objFallback!).result
        : objFallback!(qOverrides);
      const qVal = objStmt ? solved.values.get(objStmt.name) : undefined;
      return qVal && Number.isFinite(qVal.value) ? qVal.value : NaN;
    };
    objectiveBefore = evalObjective();
  }

  const beforeEval = evaluator.evaluate();
  const beforePassCount = beforeEval.gates.filter((g) => g.pass).length;

  const uToOverrides = (u: number[]): Record<string, number> => {
    const ov: Record<string, number> = {};
    for (let j = 0; j < vars.length; j++) {
      ov[vars[j].id] = vars[j].x0 + u[j] * vars[j].scale;
    }
    return ov;
  };

  if (
    vars.length === 0 ||
    (!hasObjective && (beforeEval.pass || beforeEval.gates.length === 0))
  ) {
    return {
      status: beforeEval.pass ? "already-feasible" : "infeasible",
      solved: beforeEval.pass,
      iterations: 0,
      beforePassCount,
      afterPassCount: beforePassCount,
      totalGates: beforeEval.gates.length,
      counts: beforeEval.counts,
      inputs: {},
      changes: [],
      gates: beforeEval.gates.map((g) => ({
        id: g.id,
        domain: g.domain,
        scenarioId: g.scenarioId,
        scenarioLabel: g.scenarioLabel,
        label: g.label,
        unit: g.unit,
        beforeValue: g.value,
        afterValue: g.value,
        limit: g.limit,
        beforePass: g.pass,
        afterPass: g.pass,
        beforeMargin: g.margin,
        afterMargin: g.margin,
      })),
      contradictions: [],
      breakthroughs: [],
      ...(hasObjective && objectiveBefore !== undefined
        ? {
            objectiveBefore,
            objectiveAfter: objectiveBefore,
            objectiveDeltaPct: 0,
            objectiveUnit,
          }
        : {}),
    };
  }

  const n = vars.length;
  let u = new Array<number>(n).fill(0);
  let curEval: UnifiedEvalSummary = beforeEval;
  let iterations = 0;
  const h = 1e-4;
  let lastGateGrads = new Map<string, number[]>();
  let objectiveAfter: number | undefined = objectiveBefore;

  if (hasObjective && evalObjective && objectiveBefore !== undefined) {
    // Augmented Lagrangian + BFGS/Gauss-Newton Projected Levenberg-Marquardt
    // Constrained Nonlinear Optimizer across Math + 2D Blueprint + State-Space ODE + Corners!
    const objSign = (req.objectiveMode ?? "min") === "min" ? 1 : -1;
    const objScale = Math.max(1e-6, Math.abs(objectiveBefore));
    const w = objectiveWeight;
    const epsOpt = 2e-4; // small positive cushion so converged point cleanly satisfies all gates
    const maxIter = req.maxIterations ?? 48;

    const fNorm = (objVal: number) =>
      (objSign * (objVal - objectiveBefore!)) / objScale;

    let curObj = objectiveBefore;
    let bestFeasible: {
      u: number[];
      ev: UnifiedEvalSummary;
      obj: number;
    } | null = beforeEval.pass
      ? { u: u.slice(), ev: beforeEval, obj: objectiveBefore }
      : null;

    const recordFeasible = (
      uVec: number[],
      ev: UnifiedEvalSummary,
      objVal: number,
    ) => {
      if (!ev.pass || !Number.isFinite(objVal)) return;
      if (
        !bestFeasible ||
        objSign * objVal < objSign * bestFeasible.obj - 1e-12
      ) {
        bestFeasible = { u: uVec.slice(), ev, obj: objVal };
      }
    };

    const mult = new Map<string, number>();
    let rho = beforeEval.pass ? 25 * w : 80 * w;

    const almValue = (
      ev: UnifiedEvalSummary,
      objVal: number,
      rhoVal: number,
    ): number => {
      if (!Number.isFinite(objVal)) return Infinity;
      let total = w * fNorm(objVal);
      for (const g of ev.gates) {
        if (!Number.isFinite(g.relMargin)) return Infinity;
        const lam = mult.get(g.id) ?? 0;
        const ci = epsOpt - g.relMargin;
        const a = Math.max(0, lam + rhoVal * ci);
        total += (a * a - lam * lam) / (2 * rhoVal);
      }
      return total;
    };

    // BFGS curvature matrix B for objective (initialized to identity)
    const B: number[][] = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
    );
    let prevU: number[] | null = null;
    let prevGObj: number[] | null = null;
    let mu = 0.05;
    let curAlm = almValue(curEval, curObj, rho);
    let innerSinceOuter = 0;

    for (let iter = 0; iter < maxIter; iter++) {
      iterations = iter + 1;
      innerSinceOuter++;

      // Identify active/near-active gates for gradient computation
      const activeIndices: number[] = [];
      for (let i = 0; i < curEval.gates.length; i++) {
        const g = curEval.gates[i];
        const lam = mult.get(g.id) ?? 0;
        if (lam > 0 || g.relMargin < epsOpt + 0.08) {
          activeIndices.push(i);
        }
      }

      const m = activeIndices.length;
      const gObj = new Array<number>(n).fill(0);
      const gradMap = new Map<string, number[]>();
      const Jc: number[][] = Array.from({ length: m }, () =>
        new Array<number>(n).fill(0),
      );
      for (const gi of activeIndices) {
        gradMap.set(curEval.gates[gi].id, new Array<number>(n).fill(0));
      }

      for (let j = 0; j < n; j++) {
        const uP = u.slice();
        const uM = u.slice();
        uP[j] = Math.min(vars[j].uHi, u[j] + h);
        uM[j] = Math.max(vars[j].uLo, u[j] - h);
        const denom = uP[j] - uM[j];
        if (denom < 1e-12) continue;
        const ovP = uToOverrides(uP);
        const ovM = uToOverrides(uM);
        const objP = evalObjective(ovP);
        const objM = evalObjective(ovM);
        if (Number.isFinite(objP) && Number.isFinite(objM)) {
          gObj[j] = (fNorm(objP) - fNorm(objM)) / denom;
        }
        const evP = evaluator.evaluate(ovP);
        const evM = evaluator.evaluate(ovM);
        recordFeasible(uP, evP, objP);
        recordFeasible(uM, evM, objM);
        const mapP = new Map(evP.gates.map((g) => [g.id, g.relMargin]));
        const mapM = new Map(evM.gates.map((g) => [g.id, g.relMargin]));
        for (let k = 0; k < m; k++) {
          const g = curEval.gates[activeIndices[k]];
          const mp = mapP.get(g.id) ?? g.relMargin;
          const mm = mapM.get(g.id) ?? g.relMargin;
          const dmdu = (mp - mm) / denom;
          gradMap.get(g.id)![j] = dmdu;
          Jc[k][j] = -dmdu; // dc_k / du_j where c_k = epsOpt - relMargin_k
        }
      }
      lastGateGrads = gradMap;

      // Damped BFGS update for objective Hessian B using previous accepted step
      if (prevU && prevGObj) {
        const s = u.map((v, j) => v - prevU![j]);
        const y = gObj.map((v, j) => w * (v - prevGObj![j]));
        let sy = 0;
        let ss = 0;
        for (let j = 0; j < n; j++) {
          sy += s[j] * y[j];
          ss += s[j] * s[j];
        }
        if (ss > 1e-16) {
          const Bs = new Array<number>(n).fill(0);
          let sBs = 0;
          for (let i = 0; i < n; i++) {
            let sum = 0;
            for (let j = 0; j < n; j++) sum += B[i][j] * s[j];
            Bs[i] = sum;
            sBs += s[i] * sum;
          }
          // Powell damping keeps B strictly positive definite
          let yBar = y;
          let syBar = sy;
          if (sBs > 1e-14 && sy < 0.2 * sBs) {
            const theta = (0.8 * sBs) / (sBs - sy);
            yBar = y.map((yi, i) => theta * yi + (1 - theta) * Bs[i]);
            syBar = 0.2 * sBs;
          }
          if (syBar > 1e-14 && sBs > 1e-14) {
            for (let i = 0; i < n; i++) {
              for (let j = 0; j < n; j++) {
                B[i][j] += (yBar[i] * yBar[j]) / syBar - (Bs[i] * Bs[j]) / sBs;
              }
            }
          }
        }
      }

      // Assemble total ALM gradient and active constraint Gauss-Newton Hessian
      const aActive = activeIndices.map((gi) => {
        const g = curEval.gates[gi];
        const lam = mult.get(g.id) ?? 0;
        return Math.max(0, lam + rho * (epsOpt - g.relMargin));
      });
      const gTotal = new Array<number>(n).fill(0);
      for (let j = 0; j < n; j++) {
        let gSum = w * gObj[j];
        for (let k = 0; k < m; k++) {
          if (aActive[k] > 0) gSum += aActive[k] * Jc[k][j];
        }
        gTotal[j] = gSum;
      }

      // Active-set box bound projection: lock variables pinned at bounds pushing outward
      const freeIdx: number[] = [];
      let projGradSq = 0;
      for (let j = 0; j < n; j++) {
        const atLow = u[j] <= vars[j].uLo + 1e-9 && gTotal[j] > 0;
        const atHigh = u[j] >= vars[j].uHi - 1e-9 && gTotal[j] < 0;
        if (!atLow && !atHigh) {
          freeIdx.push(j);
          projGradSq += gTotal[j] * gTotal[j];
        }
      }
      const projGradNorm = Math.sqrt(projGradSq);

      const doOuterUpdate = () => {
        let maxViol = 0;
        for (const g of curEval.gates) {
          const ci = epsOpt - g.relMargin;
          const prevLam = mult.get(g.id) ?? 0;
          const nextLam = Math.min(1e6, Math.max(0, prevLam + rho * ci));
          if (nextLam > 0) mult.set(g.id, nextLam);
          else mult.delete(g.id);
          if (ci > maxViol) maxViol = ci;
        }
        if (maxViol > 5e-4) {
          rho = Math.min(1e6, rho * 4);
        }
        curAlm = almValue(curEval, curObj, rho);
        mu = 0.05;
        innerSinceOuter = 0;
        return maxViol;
      };

      if (freeIdx.length === 0 || projGradNorm < 1e-5) {
        const maxViol = doOuterUpdate();
        if (curEval.pass && maxViol <= 3e-4 && projGradNorm < 1e-4) {
          break;
        }
        if (freeIdx.length === 0) break;
        continue;
      }

      // Build reduced system on free variables: (B + rho * Jc_a^T Jc_a + mu * I) du_free = -gTotal_free
      const nf = freeIdx.length;
      const H: number[][] = Array.from({ length: nf }, () =>
        new Array<number>(nf).fill(0),
      );
      const rhs = new Array<number>(nf).fill(0);
      for (let fi = 0; fi < nf; fi++) {
        const i = freeIdx[fi];
        rhs[fi] = -gTotal[i];
        for (let fj = fi; fj < nf; fj++) {
          const j = freeIdx[fj];
          let sum = B[i][j];
          for (let k = 0; k < m; k++) {
            if (aActive[k] > 0) sum += rho * Jc[k][i] * Jc[k][j];
          }
          H[fi][fj] = sum;
          H[fj][fi] = sum;
        }
        H[fi][fi] += mu;
      }

      const duFree = solveLinearSystem(H, rhs);
      const du = new Array<number>(n).fill(0);
      if (duFree) {
        let dirDot = 0;
        for (let fi = 0; fi < nf; fi++) {
          du[freeIdx[fi]] = duFree[fi];
          dirDot += gTotal[freeIdx[fi]] * duFree[fi];
        }
        if (dirDot >= 0) {
          // Ensure strict descent
          for (let fi = 0; fi < nf; fi++) {
            du[freeIdx[fi]] = -gTotal[freeIdx[fi]] / (1 + mu);
          }
        }
      } else {
        for (let fi = 0; fi < nf; fi++) {
          du[freeIdx[fi]] = -gTotal[freeIdx[fi]] / (1 + mu);
        }
      }

      // Cap huge single steps in normalized coordinates for stability
      const duNorm = Math.sqrt(du.reduce((acc, v) => acc + v * v, 0));
      if (!Number.isFinite(duNorm)) {
        for (let j = 0; j < n; j++) du[j] = 0;
      } else if (duNorm > 2.5) {
        const s = 2.5 / duNorm;
        for (let j = 0; j < n; j++) du[j] *= s;
      }

      // Projected backtracking line search on Augmented Lagrangian
      let accepted = false;
      let stepScale = 1.0;
      for (let ls = 0; ls < 9; ls++) {
        const uCand = u.map((val, j) =>
          Math.max(vars[j].uLo, Math.min(vars[j].uHi, val + stepScale * du[j])),
        );
        const ovCand = uToOverrides(uCand);
        const candObj = evalObjective(ovCand);
        if (!Number.isFinite(candObj)) {
          stepScale *= 0.5;
          continue;
        }
        const candEv = evaluator.evaluate(ovCand);
        recordFeasible(uCand, candEv, candObj);
        const candAlm = almValue(candEv, candObj, rho);
        if (candAlm < curAlm - 1e-11) {
          prevU = u.slice();
          prevGObj = gObj.slice();
          u = uCand;
          curEval = candEv;
          curObj = candObj;
          curAlm = candAlm;
          mu = Math.max(1e-5, mu * 0.45);
          accepted = true;
          break;
        }
        stepScale *= 0.5;
      }

      if (!accepted) {
        mu = Math.min(1e6, mu * 6);
        if (mu >= 1e4) {
          const maxViol = doOuterUpdate();
          if (curEval.pass && maxViol <= 3e-4) break;
        }
      } else if (innerSinceOuter >= 7) {
        doOuterUpdate();
      }
    }

    // Prefer the strictly best feasible solution discovered during optimization
    if (
      bestFeasible &&
      (!curEval.pass || objSign * bestFeasible.obj < objSign * curObj - 1e-12)
    ) {
      u = bestFeasible.u;
      curEval = bestFeasible.ev;
      curObj = bestFeasible.obj;
    }
    objectiveAfter = curObj;
  } else {
    // Feasibility-only Damped Levenberg-Marquardt projection
    const eps = 0.008; // slight positive cushion so solution cleanly satisfies gates
    const reg = 2e-4;
    const maxIter = req.maxIterations ?? 28;

    const merit = (ev: UnifiedEvalSummary, uVec: number[]): number => {
      let violSq = 0;
      for (const g of ev.gates) {
        const def = eps - g.relMargin;
        if (def > 0) violSq += def * def;
      }
      let regSq = 0;
      for (let j = 0; j < n; j++) regSq += uVec[j] * uVec[j];
      return 0.5 * violSq + 0.5 * reg * regSq;
    };

    let curMerit = merit(curEval, u);
    let lambda = 0.05;

    for (let iter = 0; iter < maxIter; iter++) {
      if (curEval.pass) break;
      iterations = iter + 1;

      // Active gates: violating or within 2% of boundary
      const activeIndices: number[] = [];
      for (let i = 0; i < curEval.gates.length; i++) {
        if (curEval.gates[i].relMargin < eps + 0.02) activeIndices.push(i);
      }
      if (!activeIndices.length) break;

      // Build Jacobian J (m x n) of residual r_i = max(0, eps - relMargin_i) -> dr_i/du_j = -d(relMargin_i)/du_j
      const m = activeIndices.length;
      const r = activeIndices.map((gi) =>
        Math.max(0, eps - curEval.gates[gi].relMargin),
      );
      const J: number[][] = Array.from({ length: m }, () =>
        new Array<number>(n).fill(0),
      );
      const gradMap = new Map<string, number[]>();
      for (const gi of activeIndices) {
        gradMap.set(curEval.gates[gi].id, new Array<number>(n).fill(0));
      }

      for (let j = 0; j < n; j++) {
        const uPlus = u.slice();
        const uMinus = u.slice();
        uPlus[j] = Math.min(vars[j].uHi, u[j] + h);
        uMinus[j] = Math.max(vars[j].uLo, u[j] - h);
        const denom = uPlus[j] - uMinus[j];
        if (denom < 1e-12) continue;
        const evP = evaluator.evaluate(uToOverrides(uPlus));
        const evM = evaluator.evaluate(uToOverrides(uMinus));
        const mapP = new Map(evP.gates.map((g) => [g.id, g.relMargin]));
        const mapM = new Map(evM.gates.map((g) => [g.id, g.relMargin]));
        for (let k = 0; k < m; k++) {
          const g = curEval.gates[activeIndices[k]];
          const mp = mapP.get(g.id) ?? g.relMargin;
          const mm = mapM.get(g.id) ?? g.relMargin;
          const dmdu = (mp - mm) / denom;
          gradMap.get(g.id)![j] = dmdu;
          // Residual gradient only active when gate is currently below cushion
          J[k][j] = r[k] > 0 ? -dmdu : 0;
        }
      }
      lastGateGrads = gradMap;

      // Normal equations: (J^T J + (lambda + reg) I) du = -(J^T r + reg * u)
      const du = solveDampedLinearSystem(
        J,
        r.map((v) => -v),
        lambda + reg,
        u.map((v) => -reg * v),
      );
      if (!du) {
        lambda *= 10;
        if (lambda > 1e6) break;
        continue;
      }

      // Backtracking projected line search
      let accepted = false;
      let stepScale = 1.0;
      for (let ls = 0; ls < 7; ls++) {
        const uCand = u.map((val, j) =>
          Math.max(vars[j].uLo, Math.min(vars[j].uHi, val + stepScale * du[j])),
        );
        const candEval = evaluator.evaluate(uToOverrides(uCand));
        const candMerit = merit(candEval, uCand);
        if (candEval.pass || candMerit < curMerit - 1e-11) {
          u = uCand;
          curEval = candEval;
          curMerit = candMerit;
          lambda = Math.max(1e-5, lambda * 0.4);
          accepted = true;
          break;
        }
        stepScale *= 0.5;
      }
      if (!accepted) {
        lambda = Math.min(1e6, lambda * 5);
        if (lambda >= 1e5) break;
      }
    }
  }

  const finalOverrides = uToOverrides(u);
  const afterPassCount = curEval.gates.filter((g) => g.pass).length;
  const solved = curEval.pass;

  const changes: JointVarChange[] = vars.map((v, j) => {
    const solvedValue = finalOverrides[v.id];
    const dispCur = v.fromBase(v.x0);
    const dispSol = v.fromBase(solvedValue);
    const deltaPct =
      Math.abs(v.x0) > 1e-12
        ? ((solvedValue - v.x0) / Math.abs(v.x0)) * 100
        : 0;
    const atBound =
      Math.abs(u[j] - v.uLo) < 1e-4
        ? "low"
        : Math.abs(u[j] - v.uHi) < 1e-4
          ? "high"
          : null;
    return {
      id: v.id,
      name: v.name,
      currentValue: v.x0,
      solvedValue,
      displayCurrent: dispCur,
      displaySolved: dispSol,
      unit: v.unit,
      deltaPct,
      atBound,
    };
  });

  const beforeById = new Map(beforeEval.gates.map((g) => [g.id, g]));
  const gateComparisons: JointGateComparison[] = curEval.gates.map((g) => {
    const b = beforeById.get(g.id) ?? g;
    return {
      id: g.id,
      domain: g.domain,
      scenarioId: g.scenarioId,
      scenarioLabel: g.scenarioLabel,
      label: g.label,
      unit: g.unit,
      beforeValue: b.value,
      afterValue: g.value,
      limit: g.limit,
      beforePass: b.pass,
      afterPass: g.pass,
      beforeMargin: b.margin,
      afterMargin: g.margin,
    };
  });

  // Contradiction (IIS) & Breakthrough Detection when infeasible!
  const contradictions: GateContradiction[] = [];
  const breakthroughs: BreakthroughThreshold[] = [];

  if (!solved) {
    // Recompute gradients at final boundary point if needed
    const tightGates = curEval.gates.filter((g) => g.relMargin < 0.06);
    if (lastGateGrads.size === 0 && tightGates.length > 0) {
      for (const g of tightGates) lastGateGrads.set(g.id, new Array(n).fill(0));
      for (let j = 0; j < n; j++) {
        const uP = u.slice();
        const uM = u.slice();
        uP[j] = Math.min(vars[j].uHi, u[j] + h);
        uM[j] = Math.max(vars[j].uLo, u[j] - h);
        const denom = uP[j] - uM[j];
        if (denom < 1e-12) continue;
        const mapP = new Map(
          evaluator
            .evaluate(uToOverrides(uP))
            .gates.map((g) => [g.id, g.relMargin]),
        );
        const mapM = new Map(
          evaluator
            .evaluate(uToOverrides(uM))
            .gates.map((g) => [g.id, g.relMargin]),
        );
        for (const g of tightGates) {
          lastGateGrads.get(g.id)![j] =
            ((mapP.get(g.id) ?? g.relMargin) -
              (mapM.get(g.id) ?? g.relMargin)) /
            denom;
        }
      }
    }

    // 1. Pairwise gradient cosine contradiction detection (IIS)
    const normOf = (vec: number[]) =>
      Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
    for (let i = 0; i < tightGates.length; i++) {
      for (let k = i + 1; k < tightGates.length; k++) {
        const ga = tightGates[i];
        const gb = tightGates[k];
        if (ga.pass && gb.pass) continue;
        const va = lastGateGrads.get(ga.id);
        const vb = lastGateGrads.get(gb.id);
        if (!va || !vb) continue;
        const na = normOf(va);
        const nb = normOf(vb);
        if (na < 1e-9 || nb < 1e-9) continue;
        let dot = 0;
        const opposingVars: string[] = [];
        for (let j = 0; j < n; j++) {
          dot += va[j] * vb[j];
          if (va[j] * vb[j] < -1e-6 * na * nb) {
            opposingVars.push(vars[j].name);
          }
        }
        const cos = dot / (na * nb);
        if (cos < -0.35) {
          contradictions.push({
            gateA: {
              id: ga.id,
              label: ga.label,
              domain: ga.domain,
              scenarioLabel: ga.scenarioLabel,
            },
            gateB: {
              id: gb.id,
              label: gb.label,
              domain: gb.domain,
              scenarioLabel: gb.scenarioLabel,
            },
            cosine: cos,
            sharedDrivers: opposingVars,
            summary: `${ga.label} (${ga.scenarioLabel}) directly opposes ${gb.label} (${gb.scenarioLabel}) across ${opposingVars.join(", ") || "shared inputs"} (cos = ${cos.toFixed(2)})`,
          });
        }
      }
    }
    contradictions.sort((a, b) => a.cosine - b.cosine);

    // 2. Breakthrough Thresholds: probe design parameters beyond normal bounds or fixed inputs to see what unlocks feasibility!
    const allEditableIds = page.regions
      .filter((r) => canVaryInput(page, p, r.id) && !cornerOverrides.has(r.id))
      .map((r) => r.id);

    for (const id of allEditableIds) {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (!st || !q || !Number.isFinite(q.value) || q.value === 0) continue;
      const uConv = worksheetInputUnit(st, q);
      const curVal = finalOverrides[id] ?? q.value;
      const probeFactors = [0.7, 0.5, 0.35, 0.2, 0.1, 1.4, 2.0, 3.0, 5.0, 8.0];
      let bestFactor: number | null = null;
      let bestDist = Infinity;
      for (const f of probeFactors) {
        const testVal = curVal * f;
        const ev = evaluator.evaluate({ ...finalOverrides, [id]: testVal });
        if (ev.pass) {
          const dist = Math.abs(Math.log(f));
          if (dist < bestDist) {
            bestDist = dist;
            bestFactor = f;
          }
        }
      }
      if (bestFactor !== null) {
        // Binary search exact threshold between curVal and curVal * bestFactor
        let lo = curVal;
        let hi = curVal * bestFactor;
        for (let b = 0; b < 10; b++) {
          const mid = 0.5 * (lo + hi);
          const ev = evaluator.evaluate({ ...finalOverrides, [id]: mid });
          if (ev.pass) hi = mid;
          else lo = mid;
        }
        const reqVal = hi;
        const dispCur = uConv.fromBase(q.value);
        const dispReq = uConv.fromBase(reqVal);
        const unitStr =
          uConv.label && uConv.label !== "1" ? ` ${uConv.label}` : "";
        const deltaPct = ((reqVal - q.value) / Math.abs(q.value)) * 100;
        breakthroughs.push({
          kind: "parameter",
          id,
          label: st.name,
          currentFormatted: `${formatCompactNumber(dispCur)}${unitStr}`,
          requiredFormatted: `${formatCompactNumber(dispReq)}${unitStr}`,
          requiredValue: reqVal,
          deltaPct,
          summary: `Breakthrough: ${st.name} ${deltaPct < 0 ? "≤" : "≥"} ${formatCompactNumber(dispReq)}${unitStr} (${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(0)}%) unlocks all gates`,
        });
      }
    }
    breakthroughs.sort((a, b) => Math.abs(a.deltaPct) - Math.abs(b.deltaPct));

    // Also include minimum requirement relaxation for the worst failing gate
    const worstFail = curEval.gates
      .filter((g) => !g.pass)
      .sort((a, b) => a.relMargin - b.relMargin)[0];
    if (worstFail) {
      const unitStr = worstFail.unit ? ` ${worstFail.unit}` : "";
      const deltaPct =
        Math.abs(worstFail.limit) > 1e-9
          ? ((worstFail.value - worstFail.limit) / Math.abs(worstFail.limit)) *
            100
          : 0;
      breakthroughs.push({
        kind: "requirement",
        id: worstFail.id,
        label: worstFail.label,
        currentFormatted: `${formatCompactNumber(worstFail.limit)}${unitStr}`,
        requiredFormatted: `${formatCompactNumber(worstFail.value)}${unitStr}`,
        requiredValue: worstFail.value,
        deltaPct,
        summary: `Or relax "${worstFail.label}" (${worstFail.scenarioLabel}) from ${formatCompactNumber(worstFail.limit)}${unitStr} to ${formatCompactNumber(worstFail.value)}${unitStr}`,
      });
    }
  }

  const objectiveDeltaPct =
    hasObjective &&
    objectiveBefore !== undefined &&
    objectiveAfter !== undefined &&
    Number.isFinite(objectiveAfter)
      ? Math.abs(objectiveBefore) > 1e-12
        ? ((objectiveAfter - objectiveBefore) / Math.abs(objectiveBefore)) * 100
        : 0
      : undefined;
  const moved = u.some((v) => Math.abs(v) > 1e-6);
  const status: JointSolveResult["status"] = !solved
    ? "infeasible"
    : beforeEval.pass && !moved
      ? "already-feasible"
      : "solved";

  return {
    status,
    solved,
    iterations,
    beforePassCount,
    afterPassCount,
    totalGates: curEval.gates.length,
    counts: curEval.counts,
    inputs: finalOverrides,
    changes: changes.filter((c) => Math.abs(c.deltaPct) >= 0.05 || !solved),
    gates: gateComparisons,
    contradictions: contradictions.slice(0, 6),
    breakthroughs: breakthroughs.slice(0, 5),
    ...(hasObjective &&
    objectiveBefore !== undefined &&
    objectiveAfter !== undefined
      ? {
          objectiveBefore,
          objectiveAfter,
          objectiveDeltaPct: objectiveDeltaPct ?? 0,
          objectiveUnit,
        }
      : {}),
  };
}
