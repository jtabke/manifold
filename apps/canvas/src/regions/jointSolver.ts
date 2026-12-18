/** Multi-Constraint Joint Inverse Solver ("Solve All") + Contradiction / Breakthrough Detector (IIS).
 * Uses damped Levenberg-Marquardt / Gauss-Newton feasibility projection over the
 * Unified Multi-Domain Constraint Evaluator (`unifiedSystem.ts`) to simultaneously
 * satisfy ALL worksheet constraints, 2D Blueprint clearances, State-Space ODE limits,
 * and operating corners with minimum displacement from the current design.
 *
 * When no feasible point exists inside bounds (a physical wall), automatically
 * computes pairwise constraint gradient cosines to surface the exact contradicting
 * constraint pair (IIS) and computes exact technology breakthrough thresholds. */
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { responseQuantity } from "./responsePlot.ts";
import { createUnifiedEvaluator, type UnifiedGate } from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { ancestors, project } from "./worksheetProjection.ts";

export type JointSolveRequest = {
  inputIds?: string[];
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  boundsScale?: number;
  bounds?: Record<string, [number, number]>;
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
};

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) < 1e-12) return "0";
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toFixed(0);
  if (abs >= 100) return n.toFixed(1);
  if (abs >= 10) return n.toFixed(2);
  return Number(n.toPrecision(3)).toString();
}

/** Solve symmetric positive-definite linear system A * x = b via Gaussian elimination with partial pivoting. */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const a = Math.abs(M[r][col]);
      if (a > maxAbs) {
        maxAbs = a;
        pivot = r;
      }
    }
    if (maxAbs < 1e-14) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-16) continue;
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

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

  const p = project(page);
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

  // Discover candidate editable decision variables
  let chosenIds: string[];
  if (req.inputIds && req.inputIds.length > 0) {
    for (const id of req.inputIds) {
      if (!canVaryInput(page, p, id)) {
        throw Error(`Joint solver input (${id}) must be an editable quantity.`);
      }
    }
    chosenIds = [...new Set(req.inputIds)].slice(0, 10);
  } else {
    const candidateSet = new Set<string>();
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
    ).slice(0, 8);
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

  const beforeEval = evaluator.evaluate();
  const beforePassCount = beforeEval.gates.filter((g) => g.pass).length;

  const uToOverrides = (u: number[]): Record<string, number> => {
    const ov: Record<string, number> = {};
    for (let j = 0; j < vars.length; j++) {
      ov[vars[j].id] = vars[j].x0 + u[j] * vars[j].scale;
    }
    return ov;
  };

  if (beforeEval.pass || vars.length === 0 || beforeEval.gates.length === 0) {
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
    };
  }

  // Damped Levenberg-Marquardt feasibility projection
  const n = vars.length;
  const eps = 0.008; // slight positive cushion so solution cleanly satisfies gates
  const reg = 2e-4;
  let u = new Array<number>(n).fill(0);
  let curEval = beforeEval;

  const merit = (ev: typeof beforeEval, uVec: number[]): number => {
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
  let iterations = 0;
  const h = 1e-4;

  // Store last gate Jacobian for IIS contradiction detection if solver hits a physical wall
  let lastGateGrads = new Map<string, number[]>();

  for (let iter = 0; iter < 28; iter++) {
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
    const JTJ: number[][] = Array.from({ length: n }, () =>
      new Array<number>(n).fill(0),
    );
    const rhs = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      let sumRhs = reg * u[i];
      for (let k = 0; k < m; k++) sumRhs += J[k][i] * r[k];
      rhs[i] = -sumRhs;
      for (let j = i; j < n; j++) {
        let sum = 0;
        for (let k = 0; k < m; k++) sum += J[k][i] * J[k][j];
        JTJ[i][j] = sum;
        JTJ[j][i] = sum;
      }
      JTJ[i][i] += lambda + reg;
    }

    const du = solveLinearSystem(JTJ, rhs);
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
          currentFormatted: `${fmtNum(dispCur)}${unitStr}`,
          requiredFormatted: `${fmtNum(dispReq)}${unitStr}`,
          requiredValue: reqVal,
          deltaPct,
          summary: `Breakthrough: ${st.name} ${deltaPct < 0 ? "≤" : "≥"} ${fmtNum(dispReq)}${unitStr} (${deltaPct >= 0 ? "+" : ""}${deltaPct.toFixed(0)}%) unlocks all gates`,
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
        currentFormatted: `${fmtNum(worstFail.limit)}${unitStr}`,
        requiredFormatted: `${fmtNum(worstFail.value)}${unitStr}`,
        requiredValue: worstFail.value,
        deltaPct,
        summary: `Or relax "${worstFail.label}" (${worstFail.scenarioLabel}) from ${fmtNum(worstFail.limit)}${unitStr} to ${fmtNum(worstFail.value)}${unitStr}`,
      });
    }
  }

  return {
    status: solved ? "solved" : "infeasible",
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
  };
}
