/** Nonlinear Constitutive Laws, Damped Newton-Raphson MNA Solver, and Implicit
 * DAE Transient Integrator (BE-startup + Trapezoidal) for Manifold Conservation Networks.
 *
 * Pure numerical module (zero imports from `document.ts` or `conservationPorts.ts`)
 * so the conservation physics stack stays strictly acyclic.
 */
import { solveLinearSystem } from "./solverMath.ts";

export const STEFAN_BOLTZMANN = 5.670374419e-8; // W / (m^2 * K^4)

export type NonlinearLawEvaluated =
  | {
      type: "power-law";
      coeff: number;
      exponent: number;
    }
  | {
      type: "radiation";
      emissivity: number;
      areaM2: number;
      /** Kelvin offset applied to effort before T^4 (273.15 when temperatureUnit === "C", 0 for "K"). */
      kelvinOffset: number;
    }
  | {
      type: "diode";
      iSat: number;
      ideality: number;
      vThermal: number;
    }
  | {
      type: "temp-resistor";
      r0: number;
      alpha: number;
      refEffort: number;
    };

export type NonlinearFlowEval = {
  /** Flow entering port 0 (leaving node a into component, entering node b). */
  flow: number;
  /** Exact partial derivative df / d(e_a). */
  dFlowDea: number;
  /** Exact partial derivative df / d(e_b). */
  dFlowDeb: number;
};

/** Evaluate a nonlinear 2-port constitutive law and its exact analytic Jacobian. */
export function evaluateNonlinearLaw(
  law: NonlinearLawEvaluated,
  ea: number,
  eb: number,
): NonlinearFlowEval {
  const dE = ea - eb;
  switch (law.type) {
    case "power-law": {
      const { coeff, exponent } = law;
      // Smooth tiny regularization at dE = 0 so derivative stays finite even for exponent < 1 (e.g. turbulent orifice p = 0.5).
      const epsSq = 1e-24;
      const r = Math.sqrt(dE * dE + epsSq);
      const flow = coeff * dE * Math.pow(r, exponent - 1);
      const dfDdE =
        coeff *
        Math.pow(r, exponent - 1) *
        (1 + ((exponent - 1) * (dE * dE)) / (r * r));
      return { flow, dFlowDea: dfDdE, dFlowDeb: -dfDdE };
    }
    case "radiation": {
      const { emissivity, areaM2, kelvinOffset } = law;
      const k = emissivity * STEFAN_BOLTZMANN * areaM2;
      const ta = Math.max(1, ea + kelvinOffset);
      const tb = Math.max(1, eb + kelvinOffset);
      const ta3 = ta * ta * ta;
      const tb3 = tb * tb * tb;
      const flow = k * (ta3 * ta - tb3 * tb);
      const dFlowDea = ea + kelvinOffset > 1 ? 4 * k * ta3 : 0;
      const dFlowDeb = eb + kelvinOffset > 1 ? -4 * k * tb3 : 0;
      return { flow, dFlowDea, dFlowDeb };
    }
    case "diode": {
      const { iSat, ideality, vThermal } = law;
      const vtEff = Math.max(1e-6, ideality * vThermal);
      const arg = dE / vtEff;
      const maxArg = 40;
      let flow: number;
      let dfDdE: number;
      if (arg <= maxArg) {
        const expVal = Math.exp(Math.max(-80, arg));
        flow = iSat * (expVal - 1);
        dfDdE = (iSat * expVal) / vtEff;
      } else {
        // C1 linear continuation above maxArg prevents floating-point overflow during Newton steps
        const expMax = Math.exp(maxArg);
        const slope = (iSat * expMax) / vtEff;
        flow = iSat * (expMax - 1) + slope * (dE - maxArg * vtEff);
        dfDdE = slope;
      }
      // Tiny shunt conductance for numerical robustness when strongly reverse-biased
      const gLeak = 1e-12;
      return {
        flow: flow + gLeak * dE,
        dFlowDea: dfDdE + gLeak,
        dFlowDeb: -(dfDdE + gLeak),
      };
    }
    case "temp-resistor": {
      const { r0, alpha, refEffort } = law;
      const eAvg = 0.5 * (ea + eb);
      const rawFactor = 1 + alpha * (eAvg - refEffort);
      const minFactor = 0.05;
      const clamped = rawFactor < minFactor;
      const factor = clamped ? minFactor : rawFactor;
      const R = r0 * factor;
      const flow = dE / R;
      if (clamped) {
        const g = 1 / R;
        return { flow, dFlowDea: g, dFlowDeb: -g };
      }
      // dR/d(ea) = dR/d(eb) = 0.5 * r0 * alpha
      const dR = 0.5 * r0 * alpha;
      const invR = 1 / R;
      const invR2 = invR * invR;
      const dFlowDea = invR - dE * dR * invR2;
      const dFlowDeb = -invR - dE * dR * invR2;
      return { flow, dFlowDea, dFlowDeb };
    }
  }
}

export type MnaLinearResistor = {
  nodeA: number;
  nodeB: number;
  conductance: number;
};

export type MnaNonlinearResistor = {
  id: string;
  nodeA: number;
  nodeB: number;
  law: NonlinearLawEvaluated;
};

export type MnaFlowSource = {
  id: string;
  nodeA: number;
  nodeB?: number;
  value: number;
};

export type MnaCapacitor = {
  id: string;
  nodeA: number;
  nodeB: number;
  capacitance: number;
  initialDeltaEffort?: number;
};

export type MnaAuxStamp =
  | {
      kind: "ground";
      id: string;
      auxIndex: number;
      nodeIndex: number;
      referenceValue: number;
    }
  | {
      kind: "effort-source";
      id: string;
      auxIndex: number;
      posNode: number;
      negNode?: number;
      value: number;
    }
  | {
      kind: "transformer";
      id: string;
      auxIndex: number;
      ratio: number;
      p1Pos: number;
      p1Neg?: number;
      p2Pos: number;
      p2Neg?: number;
    }
  | {
      kind: "inductor";
      id: string;
      auxIndex: number;
      nodeA: number;
      nodeB: number;
      inductance: number;
      initialFlow?: number;
    };

export type CompiledMnaSystem = {
  nNodes: number;
  size: number;
  linearResistors: readonly MnaLinearResistor[];
  nonlinearResistors: readonly MnaNonlinearResistor[];
  flowSources: readonly MnaFlowSource[];
  capacitors: readonly MnaCapacitor[];
  auxEntries: readonly MnaAuxStamp[];
};

type DynamicStepContext = {
  mode: "dc" | "be" | "trap";
  dt: number;
  prevEfforts: readonly number[];
  prevCapFlows: readonly number[];
  prevIndFlows: readonly number[];
  sourceScale?: Readonly<Record<string, number>>;
};

function assembleMnaResidualAndJacobian(
  sys: CompiledMnaSystem,
  x: readonly number[],
  ctx: DynamicStepContext,
): { J: number[][]; residual: number[] } {
  const { size } = sys;
  const J: number[][] = Array.from({ length: size }, () =>
    new Array<number>(size).fill(0),
  );
  const residual = new Array<number>(size).fill(0);

  // 1. Linear resistors (including virtual spatial thermal couplings)
  for (const r of sys.linearResistors) {
    const g = r.conductance;
    const f = g * (x[r.nodeA] - x[r.nodeB]);
    residual[r.nodeA] += f;
    residual[r.nodeB] -= f;
    J[r.nodeA][r.nodeA] += g;
    J[r.nodeA][r.nodeB] -= g;
    J[r.nodeB][r.nodeA] -= g;
    J[r.nodeB][r.nodeB] += g;
  }

  // 2. Nonlinear resistors
  for (const nr of sys.nonlinearResistors) {
    const ev = evaluateNonlinearLaw(nr.law, x[nr.nodeA], x[nr.nodeB]);
    residual[nr.nodeA] += ev.flow;
    residual[nr.nodeB] -= ev.flow;
    J[nr.nodeA][nr.nodeA] += ev.dFlowDea;
    J[nr.nodeA][nr.nodeB] += ev.dFlowDeb;
    J[nr.nodeB][nr.nodeA] -= ev.dFlowDea;
    J[nr.nodeB][nr.nodeB] -= ev.dFlowDeb;
  }

  // 3. Flow sources (scaled by phase sourceScale if present)
  for (const fs of sys.flowSources) {
    const scale = ctx.sourceScale?.[fs.id] ?? 1;
    const val = fs.value * scale;
    // Flow enters nodeA (+val) -> leaving nodeA is -val
    residual[fs.nodeA] -= val;
    if (fs.nodeB !== undefined) {
      residual[fs.nodeB] += val;
    }
  }

  // 4. Capacitors (open in DC; companion model in BE/Trapezoidal)
  if (ctx.mode !== "dc" && ctx.dt > 0) {
    const isTrap = ctx.mode === "trap";
    for (let ci = 0; ci < sys.capacitors.length; ci++) {
      const cap = sys.capacitors[ci];
      const gEq = (isTrap ? 2 : 1) * (cap.capacitance / ctx.dt);
      const prevDe = ctx.prevEfforts[cap.nodeA] - ctx.prevEfforts[cap.nodeB];
      const curDe = x[cap.nodeA] - x[cap.nodeB];
      const fCap = isTrap
        ? gEq * (curDe - prevDe) - ctx.prevCapFlows[ci]
        : gEq * (curDe - prevDe);
      residual[cap.nodeA] += fCap;
      residual[cap.nodeB] -= fCap;
      J[cap.nodeA][cap.nodeA] += gEq;
      J[cap.nodeA][cap.nodeB] -= gEq;
      J[cap.nodeB][cap.nodeA] -= gEq;
      J[cap.nodeB][cap.nodeB] += gEq;
    }
  }

  // 5. Aux branch variables (grounds, effort sources, transformers, inductors)
  let indIdx = 0;
  for (const entry of sys.auxEntries) {
    const k = entry.auxIndex;
    if (entry.kind === "ground") {
      residual[entry.nodeIndex] += x[k];
      J[entry.nodeIndex][k] += 1;
      residual[k] += x[entry.nodeIndex] - entry.referenceValue;
      J[k][entry.nodeIndex] += 1;
    } else if (entry.kind === "effort-source") {
      const scale = ctx.sourceScale?.[entry.id] ?? 1;
      const val = entry.value * scale;
      residual[entry.posNode] -= x[k];
      J[entry.posNode][k] -= 1;
      let dE = x[entry.posNode];
      J[k][entry.posNode] += 1;
      if (entry.negNode !== undefined) {
        residual[entry.negNode] += x[k];
        J[entry.negNode][k] += 1;
        dE -= x[entry.negNode];
        J[k][entry.negNode] -= 1;
      }
      residual[k] += dE - val;
    } else if (entry.kind === "transformer") {
      const r = entry.ratio;
      const f2 = x[k];
      residual[entry.p1Pos] += r * f2;
      J[entry.p1Pos][k] += r;
      if (entry.p1Neg !== undefined) {
        residual[entry.p1Neg] -= r * f2;
        J[entry.p1Neg][k] -= r;
      }
      residual[entry.p2Pos] -= f2;
      J[entry.p2Pos][k] -= 1;
      if (entry.p2Neg !== undefined) {
        residual[entry.p2Neg] += f2;
        J[entry.p2Neg][k] += 1;
      }
      const e1 =
        x[entry.p1Pos] - (entry.p1Neg !== undefined ? x[entry.p1Neg] : 0);
      const e2 =
        x[entry.p2Pos] - (entry.p2Neg !== undefined ? x[entry.p2Neg] : 0);
      residual[k] += e2 - r * e1;
      J[k][entry.p1Pos] -= r;
      if (entry.p1Neg !== undefined) J[k][entry.p1Neg] += r;
      J[k][entry.p2Pos] += 1;
      if (entry.p2Neg !== undefined) J[k][entry.p2Neg] -= 1;
    } else if (entry.kind === "inductor") {
      const curIndIdx = indIdx++;
      // Branch flow x[k] enters nodeA -> inductor -> leaves into nodeB
      residual[entry.nodeA] += x[k];
      residual[entry.nodeB] -= x[k];
      J[entry.nodeA][k] += 1;
      J[entry.nodeB][k] -= 1;

      const dE = x[entry.nodeA] - x[entry.nodeB];
      J[k][entry.nodeA] += 1;
      J[k][entry.nodeB] -= 1;
      if (ctx.mode === "dc" || ctx.dt <= 0) {
        // DC steady-state: dI/dt = 0 -> e_a - e_b = 0
        residual[k] += dE;
      } else if (ctx.mode === "be") {
        const rEq = entry.inductance / ctx.dt;
        residual[k] += dE - rEq * (x[k] - ctx.prevIndFlows[curIndIdx]);
        J[k][k] -= rEq;
      } else {
        const rEq = (2 * entry.inductance) / ctx.dt;
        const prevDe =
          ctx.prevEfforts[entry.nodeA] - ctx.prevEfforts[entry.nodeB];
        residual[k] += dE + prevDe - rEq * (x[k] - ctx.prevIndFlows[curIndIdx]);
        J[k][k] -= rEq;
      }
    }
  }

  return { J, residual };
}

function normInf(vec: readonly number[]): number {
  let max = 0;
  for (let i = 0; i < vec.length; i++) {
    const a = Math.abs(vec[i]);
    if (!Number.isFinite(a)) return Infinity;
    if (a > max) max = a;
  }
  return max;
}

function norm2Sq(vec: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i];
  return sum;
}

/** Solve one MNA state (DC steady-state or one implicit transient timestep).
 * Uses exact 1-step linear solve when no nonlinear resistors are present, or
 * damped Newton-Raphson with backtracking line search otherwise. */
export function solveMnaState(
  sys: CompiledMnaSystem,
  ctx: DynamicStepContext,
  initialGuess?: readonly number[],
): { x: number[]; iterations: number; residualInf: number } {
  const { size } = sys;
  let x = initialGuess
    ? initialGuess.slice(0, size)
    : new Array<number>(size).fill(0);
  while (x.length < size) x.push(0);

  // Fast exact linear path when there are no nonlinear components
  if (sys.nonlinearResistors.length === 0) {
    const zero = new Array<number>(size).fill(0);
    const { J, residual } = assembleMnaResidualAndJacobian(sys, zero, ctx);
    const rhs = residual.map((v) => -v);
    const sol = solveLinearSystem(J, rhs);
    if (!sol) {
      throw Error(
        "Conservation network MNA system is singular: ensure every disconnected domain island has a ground reference and there are no conflicting effort sources or ungrounded loops.",
      );
    }
    const check = assembleMnaResidualAndJacobian(sys, sol, ctx);
    return { x: sol, iterations: 1, residualInf: normInf(check.residual) };
  }

  // Initialize node efforts near ground datum if no initial guess was supplied
  if (!initialGuess) {
    const groundRef = sys.auxEntries.find((e) => e.kind === "ground");
    if (groundRef && groundRef.kind === "ground") {
      for (let i = 0; i < sys.nNodes; i++) x[i] = groundRef.referenceValue;
    }
  }

  const maxIter = 50;
  const tol = 1e-10;
  let cur = assembleMnaResidualAndJacobian(sys, x, ctx);
  let curInf = normInf(cur.residual);
  let curSq = norm2Sq(cur.residual);

  for (let iter = 1; iter <= maxIter; iter++) {
    if (curInf <= tol) {
      return { x, iterations: iter - 1, residualInf: curInf };
    }
    const rhs = cur.residual.map((v) => -v);
    const dx = solveLinearSystem(cur.J, rhs);
    if (!dx) {
      throw Error(
        "Nonlinear conservation network Jacobian became singular during Newton-Raphson iteration.",
      );
    }

    // Backtracking line search on ||F(x)||_2^2
    let alpha = 1.0;
    let accepted = false;
    for (let ls = 0; ls < 16; ls++) {
      const xCand = x.map((v, i) => v + alpha * dx[i]);
      const cand = assembleMnaResidualAndJacobian(sys, xCand, ctx);
      const candSq = norm2Sq(cand.residual);
      const candInf = normInf(cand.residual);
      if (
        Number.isFinite(candSq) &&
        (candSq < curSq * (1 - 1e-4 * alpha) || candInf <= tol)
      ) {
        x = xCand;
        cur = cand;
        curSq = candSq;
        curInf = candInf;
        accepted = true;
        break;
      }
      alpha *= 0.5;
    }
    if (!accepted) {
      // Take damped step to avoid stalling on flat regions
      x = x.map((v, i) => v + 0.1 * dx[i]);
      cur = assembleMnaResidualAndJacobian(sys, x, ctx);
      curSq = norm2Sq(cur.residual);
      curInf = normInf(cur.residual);
    }
    if (curInf <= tol) {
      return { x, iterations: iter, residualInf: curInf };
    }
  }

  if (curInf > 1e-5) {
    throw Error(
      `Nonlinear conservation network Newton-Raphson did not converge (residual ${curInf.toExponential(2)}).`,
    );
  }
  return { x, iterations: maxIter, residualInf: curInf };
}

export type TransientPhaseInput = {
  id: string;
  name: string;
  durationS: number;
  sourceScale?: Readonly<Record<string, number>>;
};

export type TransientIntegrationResult = {
  times: number[];
  /** Node effort history: `nodeEfforts[nodeIndex][timeIndex]`. */
  nodeEfforts: number[][];
  /** Aux branch flow history: `auxFlows[auxOffset][timeIndex]`. */
  auxFlows: number[][];
  /** Capacitor flow history: `capFlows[capIndex][timeIndex]`. */
  capFlows: number[][];
  phaseBoundaries: {
    id: string;
    name: string;
    startS: number;
    endS: number;
  }[];
  maxStepResidual: number;
};

/** Integrate a compiled conservation network DAE across ordered duty-cycle phases
 * using 2 small Backward-Euler startup substeps at each phase edge followed by
 * 2nd-order A-stable Trapezoidal steps. Guarantees Kirchhoff conservation at every step. */
export function integrateMnaTransient(
  sys: CompiledMnaSystem,
  phases: readonly TransientPhaseInput[],
  initialState: {
    efforts: readonly number[];
    auxFlows: readonly number[];
  },
  stepsPerPhase = 40,
): TransientIntegrationResult {
  const nSteps = Math.max(4, Math.min(200, Math.round(stepsPerPhase)));
  const nCap = sys.capacitors.length;
  const indAuxIndices: number[] = [];
  for (const e of sys.auxEntries) {
    if (e.kind === "inductor") indAuxIndices.push(e.auxIndex);
  }

  let curEfforts = initialState.efforts.slice(0, sys.nNodes);
  let curAux = initialState.auxFlows.slice(0, sys.auxEntries.length);
  let curCapFlows = new Array<number>(nCap).fill(0);
  let curIndFlows = indAuxIndices.map(
    (auxIdx) => curAux[auxIdx - sys.nNodes] ?? 0,
  );
  let curX = [...curEfforts, ...curAux];

  const times: number[] = [0];
  const nodeEfforts: number[][] = Array.from({ length: sys.nNodes }, (_, i) => [
    curEfforts[i],
  ]);
  const auxFlows: number[][] = Array.from(
    { length: sys.auxEntries.length },
    (_, i) => [curAux[i]],
  );
  const capFlows: number[][] = Array.from({ length: nCap }, () => [0]);
  const phaseBoundaries: TransientIntegrationResult["phaseBoundaries"] = [];

  let t = 0;
  let maxStepResidual = 0;

  for (const phase of phases) {
    const startS = t;
    const dt = phase.durationS / nSteps;
    for (let step = 0; step < nSteps; step++) {
      // Use 2 Backward-Euler half-substeps on the very first step of each phase
      // to cleanly damp any discontinuous source jump without trapezoidal ringing.
      const substeps: { mode: "be" | "trap"; h: number }[] =
        step === 0
          ? [
              { mode: "be", h: dt * 0.5 },
              { mode: "be", h: dt * 0.5 },
            ]
          : [{ mode: "trap", h: dt }];

      for (const sub of substeps) {
        const res = solveMnaState(
          sys,
          {
            mode: sub.mode,
            dt: sub.h,
            prevEfforts: curEfforts,
            prevCapFlows: curCapFlows,
            prevIndFlows: curIndFlows,
            sourceScale: phase.sourceScale,
          },
          curX,
        );
        maxStepResidual = Math.max(maxStepResidual, res.residualInf);
        const nextEfforts = res.x.slice(0, sys.nNodes);
        const nextAux = res.x.slice(sys.nNodes);
        const nextCapFlows = new Array<number>(nCap);
        for (let ci = 0; ci < nCap; ci++) {
          const cap = sys.capacitors[ci];
          const prevDe = curEfforts[cap.nodeA] - curEfforts[cap.nodeB];
          const nextDe = nextEfforts[cap.nodeA] - nextEfforts[cap.nodeB];
          nextCapFlows[ci] =
            sub.mode === "trap"
              ? ((2 * cap.capacitance) / sub.h) * (nextDe - prevDe) -
                curCapFlows[ci]
              : (cap.capacitance / sub.h) * (nextDe - prevDe);
        }
        curEfforts = nextEfforts;
        curAux = nextAux;
        curCapFlows = nextCapFlows;
        curIndFlows = indAuxIndices.map(
          (auxIdx) => curAux[auxIdx - sys.nNodes] ?? 0,
        );
        curX = res.x;
      }

      t += dt;
      times.push(t);
      for (let i = 0; i < sys.nNodes; i++) nodeEfforts[i].push(curEfforts[i]);
      for (let i = 0; i < sys.auxEntries.length; i++)
        auxFlows[i].push(curAux[i]);
      for (let i = 0; i < nCap; i++) capFlows[i].push(curCapFlows[i]);
    }
    phaseBoundaries.push({
      id: phase.id,
      name: phase.name,
      startS,
      endS: t,
    });
  }

  return {
    times,
    nodeEfforts,
    auxFlows,
    capFlows,
    phaseBoundaries,
    maxStepResidual,
  };
}
