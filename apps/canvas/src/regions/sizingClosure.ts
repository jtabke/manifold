import type { Quantity, Solved } from "../notebook/math.ts";
import { unscaleUnitValue } from "../notebook/scientific.ts";
import type { Page } from "./document.ts";
import { proposeValue } from "./exploration.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { solveDampedLinearSystem, solveLinearSystem } from "./solverMath.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

/** Persistent closed-loop sizing constraint (inputId := targetId at fixed point)
 * stored on the Page so every live search map, tornado, pareto, catalog swap,
 * and crossover sweep automatically evaluates self-consistent converged physics. */
export type SizingClosureLoop = {
  id: string;
  name?: string;
  inputId: string;
  targetId: string;
  tolerance?: number;
  maxIterations?: number;
  damping?: number;
  enabled?: boolean;
};

export type CompiledSizingClosure = {
  loop: SizingClosureLoop;
  inputName: string;
  targetName: string;
  initial: Quantity;
  expectedTarget: Quantity;
  tolerance: number;
  maxIterations: number;
  damping: number;
};

export type SizingClosureRequest = {
  inputId: string;
  targetId: string;
  tolerance?: number;
  maxIterations?: number;
  damping?: number;
};

export type SizingClosureIteration = {
  iteration: number;
  input: number;
  output: number;
  residual: number;
};

export type SizingClosureResult = {
  inputId: string;
  targetId: string;
  inputName: string;
  targetName: string;
  unit: string;
  converged: boolean;
  initial: number;
  value: number;
  output: number;
  residual: number;
  formatted: string;
  nextText: string;
  iterations: SizingClosureIteration[];
};

export type CoupledClosureLoopInput = {
  inputId: string;
  targetId: string;
};

export type CoupledClosureOptions = {
  tolerance?: number;
  maxIterations?: number;
  damping?: number;
};

export type CoupledClosureVariableResult = {
  inputId: string;
  targetId: string;
  inputName: string;
  targetName: string;
  unit: string;
  initial: number;
  value: number;
  output: number;
  residual: number;
  formatted: string;
  nextText: string;
};

export type CoupledClosureIteration = {
  iteration: number;
  method: "newton" | "fixed-point";
  residualNorm: number;
  maxRelResidual: number;
  stepScale: number;
  values: Record<string, number>;
  residuals: Record<string, number>;
};

export type CoupledClosureResult = {
  converged: boolean;
  method: "newton" | "fixed-point" | "hybrid";
  iterations: CoupledClosureIteration[];
  residualNorm: number;
  maxRelResidual: number;
  variables: CoupledClosureVariableResult[];
  patches: { regionId: string; nextText: string }[];
};

const shortNum = (n: number) => String(Number(n.toPrecision(6)));

type MultiNewtonCoreResult<TExtra> = {
  converged: boolean;
  x: number[];
  outputs: number[];
  residuals: number[];
  residualNorm: number;
  maxRelResidual: number;
  usedNewton: boolean;
  usedFixedPoint: boolean;
  lastExtra?: TExtra;
  trace: {
    iteration: number;
    method: "newton" | "fixed-point";
    x: number[];
    residuals: number[];
    residualNorm: number;
    maxRelResidual: number;
    stepScale: number;
  }[];
};

function runMultiVariableNewton<TExtra>(
  xInit: number[],
  evalFn: (x: number[]) => { outputs: number[]; extra?: TExtra } | null,
  options: {
    tolerance: number;
    maxIterations: number;
    damping: number;
    positiveOnly?: boolean[];
  },
): MultiNewtonCoreResult<TExtra> {
  const n = xInit.length;
  const { tolerance, maxIterations, damping, positiveOnly } = options;
  let x = xInit.slice();
  let usedNewton = false;
  let usedFixedPoint = false;
  const trace: MultiNewtonCoreResult<TExtra>["trace"] = [];

  const evalF = (
    vec: number[],
  ): {
    outputs: number[];
    F: number[];
    norm: number;
    maxRel: number;
    extra?: TExtra;
  } | null => {
    const res = evalFn(vec);
    if (!res) return null;
    const F = new Array<number>(n);
    let normSq = 0;
    let maxRel = 0;
    for (let i = 0; i < n; i++) {
      const o = res.outputs[i];
      if (!Number.isFinite(o) || Math.abs(o) > 1e12) return null;
      const fi = o - vec[i];
      F[i] = fi;
      normSq += fi * fi;
      const rel = Math.abs(fi) / Math.max(1, Math.abs(vec[i]), Math.abs(o));
      if (rel > maxRel) maxRel = rel;
    }
    return {
      outputs: res.outputs,
      F,
      norm: Math.sqrt(normSq),
      maxRel,
      extra: res.extra,
    };
  };

  let cur = evalF(x);
  if (!cur) {
    return {
      converged: false,
      x,
      outputs: x.slice(),
      residuals: new Array<number>(n).fill(NaN),
      residualNorm: Infinity,
      maxRelResidual: Infinity,
      usedNewton,
      usedFixedPoint,
      trace,
    };
  }

  let converged = false;
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    if (cur.maxRel <= tolerance) {
      trace.push({
        iteration,
        method: usedNewton ? "newton" : "fixed-point",
        x: x.slice(),
        residuals: cur.F.slice(),
        residualNorm: cur.norm,
        maxRelResidual: cur.maxRel,
        stepScale: 0,
      });
      converged = true;
      break;
    }

    // Scaling vector for Armijo merit function psi(x) = 0.5 * sum_i (F_i / s_i)^2
    const scales = x.map((xi, i) =>
      Math.max(1, Math.abs(xi), Math.abs(cur!.outputs[i])),
    );
    const meritOf = (F: number[]) => {
      let s = 0;
      for (let i = 0; i < n; i++) {
        const r = F[i] / scales[i];
        s += r * r;
      }
      return 0.5 * s;
    };
    const curMerit = meritOf(cur.F);

    // Finite-difference Jacobian J_ij = dF_i / dx_j (central with one-sided fallback)
    const J: number[][] = Array.from({ length: n }, () =>
      new Array<number>(n).fill(0),
    );
    let jacOk = true;
    for (let j = 0; j < n; j++) {
      const h = 1e-6 * Math.max(1, Math.abs(x[j]));
      const xP = x.slice();
      xP[j] = x[j] + h;
      const xM = x.slice();
      xM[j] = x[j] - h;
      const eP = evalF(xP);
      const eM = positiveOnly?.[j] && xM[j] <= 0 ? null : evalF(xM);
      if (eP && eM) {
        for (let i = 0; i < n; i++) J[i][j] = (eP.F[i] - eM.F[i]) / (2 * h);
      } else if (eP) {
        for (let i = 0; i < n; i++) J[i][j] = (eP.F[i] - cur.F[i]) / h;
      } else if (eM) {
        for (let i = 0; i < n; i++) J[i][j] = (cur.F[i] - eM.F[i]) / h;
      } else {
        jacOk = false;
        break;
      }
    }

    let dx: number[] | null = null;
    if (jacOk) {
      const negF = cur.F.map((fi) => -fi);
      dx = solveLinearSystem(J, negF) ?? solveDampedLinearSystem(J, negF);
    }

    let stepAccepted = false;
    let stepMethod: "newton" | "fixed-point" = "newton";
    let acceptedScale = 0;

    // Armijo backtracking line search along Newton step
    if (dx) {
      let alpha = 1.0;
      for (let ls = 0; ls < 10; ls++) {
        const xCand = new Array<number>(n);
        let valid = true;
        for (let i = 0; i < n; i++) {
          const v = x[i] + alpha * dx[i];
          if (
            !Number.isFinite(v) ||
            Math.abs(v) > 1e12 ||
            (positiveOnly?.[i] && v <= 0)
          ) {
            valid = false;
            break;
          }
          xCand[i] = v;
        }
        if (valid) {
          const cand = evalF(xCand);
          if (cand) {
            const candMerit = meritOf(cand.F);
            // Armijo sufficient decrease (or strict tolerance satisfaction)
            if (
              cand.maxRel <= tolerance ||
              candMerit <= (1 - 2e-4 * alpha) * curMerit ||
              (ls >= 5 && candMerit < curMerit)
            ) {
              usedNewton = true;
              stepMethod = "newton";
              acceptedScale = alpha;
              trace.push({
                iteration,
                method: stepMethod,
                x: x.slice(),
                residuals: cur.F.slice(),
                residualNorm: cur.norm,
                maxRelResidual: cur.maxRel,
                stepScale: acceptedScale,
              });
              x = xCand;
              cur = cand;
              stepAccepted = true;
              break;
            }
          }
        }
        alpha *= 0.5;
      }
    }

    // Damped fixed-point fallback when Newton step is unavailable or rejected
    if (!stepAccepted) {
      let alpha = damping;
      for (let ls = 0; ls < 6; ls++) {
        const xCand = new Array<number>(n);
        let valid = true;
        for (let i = 0; i < n; i++) {
          let v = x[i] + alpha * cur.F[i];
          if (positiveOnly?.[i] && v <= 0) v = Math.max(1e-6, x[i] * 0.25);
          if (!Number.isFinite(v) || Math.abs(v) > 1e12) {
            valid = false;
            break;
          }
          xCand[i] = v;
        }
        if (valid) {
          const cand = evalF(xCand);
          if (cand && (meritOf(cand.F) < curMerit || ls === 5)) {
            usedFixedPoint = true;
            stepMethod = "fixed-point";
            acceptedScale = alpha;
            trace.push({
              iteration,
              method: stepMethod,
              x: x.slice(),
              residuals: cur.F.slice(),
              residualNorm: cur.norm,
              maxRelResidual: cur.maxRel,
              stepScale: acceptedScale,
            });
            x = xCand;
            cur = cand;
            stepAccepted = true;
            break;
          }
        }
        alpha *= 0.5;
      }
    }

    if (!stepAccepted) break;
    if (cur.maxRel <= tolerance) {
      converged = true;
      break;
    }
  }

  return {
    converged,
    x,
    outputs: cur.outputs,
    residuals: cur.F,
    residualNorm: cur.norm,
    maxRelResidual: cur.maxRel,
    usedNewton,
    usedFixedPoint,
    lastExtra: cur.extra,
    trace,
  };
}

/** Implicit / coupled fixed-point sizing closure (e.g. MTOW_guess = MTOW_calc)
 * solved cleanly over Manifold's strict DAG evaluator without introducing raw
 * equation cycles. Uses adaptive secant with damped fixed-point fallback. */
export function solveSizingClosure(
  page: Page,
  req: SizingClosureRequest,
): SizingClosureResult {
  const { inputId, targetId } = req;
  if (!inputId || !targetId || inputId === targetId)
    throw Error(
      "Choose distinct guess input and calculated balance output IDs.",
    );
  const tolerance = req.tolerance ?? 1e-4;
  const maxIterations = req.maxIterations ?? 24;
  const damping = req.damping ?? 0.65;
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 1)
    throw Error("Choose a positive closure tolerance up to 1.");
  if (
    !Number.isSafeInteger(maxIterations) ||
    maxIterations < 1 ||
    maxIterations > 40
  )
    throw Error("Use between 1 and 40 closure iterations.");
  if (!Number.isFinite(damping) || damping <= 0 || damping > 1)
    throw Error("Use a damping factor in (0, 1].");

  const base = project(page);
  const inputRegion = page.regions.find((r) => r.id === inputId);
  const inputStmt = base.statements.get(inputId);
  const targetStmt = base.statements.get(targetId);
  const inputQty = responseQuantity(base, inputId);
  const targetQty = responseQuantity(base, targetId);

  if (!inputRegion || !inputStmt || !inputQty)
    throw Error("Choose a numeric input quantity for the closure guess.");
  if (!targetStmt || !targetQty)
    throw Error("Choose a calculated numeric balance output for closure.");
  if (!ancestors(base, targetId).includes(inputId))
    throw Error(
      "The balance output must depend on the guess input to close a loop.",
    );
  if (!sameResponseUnits(inputQty, targetQty))
    throw Error(
      "Guess input and balance output must share the same physical dimensions.",
    );

  const unitMeta = worksheetInputUnit(inputStmt, inputQty);
  const { label: unit, scale, fromBase } = unitMeta;

  const evalAt = (baseVal: number): { outputBase: number; text: string } => {
    const proposal = proposeValue(page, inputId, baseVal);
    const nextText = proposal.text;
    const nextPage: Page = {
      ...page,
      regions: page.regions.map((r) =>
        r.id === inputId ? { ...r, text: nextText } : r,
      ),
    };
    const proj = project(nextPage);
    const outQty = responseQuantity(proj, targetId);
    if (!outQty || !Number.isFinite(outQty.value))
      throw Error(
        proj.errors.get(targetId) ??
          "Closure evaluation became unresolved at this guess.",
      );
    return { outputBase: outQty.value, text: nextText };
  };

  const toDisp = (baseVal: number) => fromBase(baseVal);
  const initialBase = inputQty.value;
  let x = initialBase;
  let prevX: number | undefined;
  let prevR: number | undefined;
  let lastText = inputRegion.text;
  let lastOutput = targetQty.value;
  let residual = lastOutput - x;
  const iterations: SizingClosureIteration[] = [];
  let converged = false;

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const { outputBase, text } = evalAt(x);
    lastOutput = outputBase;
    lastText = text;
    residual = outputBase - x;
    iterations.push({
      iteration,
      input: toDisp(x),
      output: toDisp(outputBase),
      residual: unscaleUnitValue(residual, scale),
    });
    const relTol = tolerance * Math.max(1, Math.abs(outputBase));
    if (Math.abs(residual) <= relTol) {
      converged = true;
      break;
    }
    if (iteration === maxIterations) break;

    let nextX: number;
    if (
      prevX !== undefined &&
      prevR !== undefined &&
      Math.abs(residual - prevR) > 1e-12
    ) {
      const secant = x - (residual * (x - prevX)) / (residual - prevR);
      const maxJump = Math.max(Math.abs(residual) * 3, Math.abs(x) * 0.5, 1);
      if (Number.isFinite(secant) && Math.abs(secant - x) <= maxJump) {
        nextX = secant;
      } else {
        nextX = x + damping * residual;
      }
    } else {
      nextX = x + damping * residual;
    }

    if (!Number.isFinite(nextX)) break;
    prevX = x;
    prevR = residual;
    x = nextX;
  }

  const finalDisp = toDisp(x);
  return {
    inputId,
    targetId,
    inputName: inputStmt.name || inputId,
    targetName: targetStmt.name || targetId,
    unit,
    converged,
    initial: toDisp(initialBase),
    value: finalDisp,
    output: toDisp(lastOutput),
    residual: unscaleUnitValue(residual, scale),
    formatted: (shortNum(finalDisp) + (unit ? " " + unit : "")).trim(),
    nextText: lastText,
    iterations,
  };
}

/** Simultaneous multi-variable damped Newton-Raphson solver for N coupled
 * nonlinear sizing closure loops F_i(x) = target_i(x) - x_i = 0.
 * Uses central finite-difference Jacobian, Gaussian elimination with partial
 * pivoting, Armijo backtracking line search, and damped fixed-point fallback. */
export function solveCoupledClosures(
  page: Page,
  loops: readonly CoupledClosureLoopInput[],
  options: CoupledClosureOptions = {},
): CoupledClosureResult {
  if (!Array.isArray(loops) || loops.length < 1 || loops.length > 32)
    throw Error("Provide between 1 and 32 coupled closure loops.");
  const tolerance = options.tolerance ?? 1e-6;
  const maxIterations = options.maxIterations ?? 30;
  const damping = options.damping ?? 0.65;
  if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 1)
    throw Error("Choose a positive closure tolerance up to 1.");
  if (
    !Number.isSafeInteger(maxIterations) ||
    maxIterations < 1 ||
    maxIterations > 60
  )
    throw Error("Use between 1 and 60 coupled closure iterations.");
  if (!Number.isFinite(damping) || damping <= 0 || damping > 1)
    throw Error("Use a damping factor in (0, 1].");

  const base = project(page);
  const inputIdSet = new Set<string>();
  for (const loop of loops) {
    if (!loop.inputId || !loop.targetId || loop.inputId === loop.targetId)
      throw Error(
        "Choose distinct guess input and calculated balance output IDs.",
      );
    if (inputIdSet.has(loop.inputId))
      throw Error(
        "Each guess input can appear in at most one coupled closure loop.",
      );
    inputIdSet.add(loop.inputId);
  }

  const defs = loops.map((loop) => {
    const inputRegion = page.regions.find((r) => r.id === loop.inputId);
    const inputStmt = base.statements.get(loop.inputId);
    const targetStmt = base.statements.get(loop.targetId);
    const inputQty = responseQuantity(base, loop.inputId);
    const targetQty = responseQuantity(base, loop.targetId);
    if (!inputRegion || !inputStmt || !inputQty)
      throw Error(
        `Choose a numeric input quantity for closure guess (${loop.inputId}).`,
      );
    if (!targetStmt || !targetQty)
      throw Error(
        `Choose a calculated numeric balance output (${loop.targetId}).`,
      );
    const targetAncestors = ancestors(base, loop.targetId);
    if (!targetAncestors.some((a) => inputIdSet.has(a)))
      throw Error(
        `Balance output (${loop.targetId}) must depend on at least one coupled closure input.`,
      );
    if (!sameResponseUnits(inputQty, targetQty))
      throw Error(
        `Guess input (${loop.inputId}) and balance output (${loop.targetId}) must share physical dimensions.`,
      );
    const unitMeta = worksheetInputUnit(inputStmt, inputQty);
    return {
      inputId: loop.inputId,
      targetId: loop.targetId,
      inputName: inputStmt.name || loop.inputId,
      targetName: targetStmt.name || loop.targetId,
      inputQty,
      unit: unitMeta.label,
      scale: unitMeta.scale,
      fromBase: unitMeta.fromBase,
      initialBase: inputQty.value,
    };
  });

  const boundIds = [...new Set(defs.flatMap((d) => [d.inputId, d.targetId]))];
  const solver = worksheetProjection.studySolver(page, boundIds);

  const evalFn = (x: number[]) => {
    const overrides: Record<string, Quantity> = {};
    for (let i = 0; i < defs.length; i++) {
      overrides[defs[i].inputName] = { ...defs[i].inputQty, value: x[i] };
    }
    const solved = solver(overrides);
    const outputs = new Array<number>(defs.length);
    for (let i = 0; i < defs.length; i++) {
      if (solved.errors.has(defs[i].targetId)) return null;
      const out = solved.values.get(defs[i].targetName);
      if (!out || !Number.isFinite(out.value)) return null;
      outputs[i] = out.value;
    }
    return { outputs, extra: solved };
  };

  const solvedCore = runMultiVariableNewton(
    defs.map((d) => d.initialBase),
    evalFn,
    { tolerance, maxIterations, damping },
  );

  const variables: CoupledClosureVariableResult[] = defs.map((d, i) => {
    const finalBase = solvedCore.x[i];
    const finalDisp = d.fromBase(finalBase);
    const outDisp = d.fromBase(solvedCore.outputs[i]);
    const resDisp = unscaleUnitValue(solvedCore.residuals[i], d.scale);
    const nextText = proposeValue(page, d.inputId, finalBase).text;
    return {
      inputId: d.inputId,
      targetId: d.targetId,
      inputName: d.inputName,
      targetName: d.targetName,
      unit: d.unit,
      initial: d.fromBase(d.initialBase),
      value: finalDisp,
      output: outDisp,
      residual: resDisp,
      formatted: (shortNum(finalDisp) + (d.unit ? " " + d.unit : "")).trim(),
      nextText,
    };
  });

  const iterations: CoupledClosureIteration[] = solvedCore.trace.map((t) => {
    const values: Record<string, number> = {};
    const residuals: Record<string, number> = {};
    for (let i = 0; i < defs.length; i++) {
      values[defs[i].inputId] = defs[i].fromBase(t.x[i]);
      residuals[defs[i].inputId] = unscaleUnitValue(
        t.residuals[i],
        defs[i].scale,
      );
    }
    return {
      iteration: t.iteration,
      method: t.method,
      residualNorm: t.residualNorm,
      maxRelResidual: t.maxRelResidual,
      stepScale: t.stepScale,
      values,
      residuals,
    };
  });

  const method: CoupledClosureResult["method"] =
    solvedCore.usedNewton && solvedCore.usedFixedPoint
      ? "hybrid"
      : solvedCore.usedNewton
        ? "newton"
        : "fixed-point";

  return {
    converged: solvedCore.converged,
    method,
    iterations,
    residualNorm: solvedCore.residualNorm,
    maxRelResidual: solvedCore.maxRelResidual,
    variables,
    patches: variables.map((v) => ({
      regionId: v.inputId,
      nextText: v.nextText,
    })),
  };
}

export function validateSizingClosures(
  page: Page,
  closures: readonly SizingClosureLoop[],
  validId: (value: unknown) => boolean = (v) =>
    typeof v === "string" && /^[a-z][a-z0-9-]{0,99}$/.test(v),
): void {
  if (!Array.isArray(closures) || closures.length > 32)
    throw Error("Use up to 32 sizing closure loops.");
  const regionIds = new Set(page.regions.map((r) => r.id));
  const seenIds = new Set<string>();
  const seenInputs = new Set<string>();
  const allowed = new Set([
    "id",
    "name",
    "inputId",
    "targetId",
    "tolerance",
    "maxIterations",
    "damping",
    "enabled",
  ]);
  for (const loop of closures) {
    if (
      !loop ||
      typeof loop !== "object" ||
      Array.isArray(loop) ||
      Object.keys(loop).some((k) => !allowed.has(k))
    )
      throw Error("Invalid sizing closure loop fields.");
    if (!validId(loop.id) || seenIds.has(loop.id))
      throw Error("Each sizing closure loop needs a unique valid ID.");
    seenIds.add(loop.id);
    if (
      loop.name !== undefined &&
      (typeof loop.name !== "string" ||
        !loop.name.trim() ||
        loop.name.length > 120 ||
        /[\u0000-\u001f\u007f]/.test(loop.name))
    )
      throw Error("Use a short printable name for a sizing closure loop.");
    if (
      !regionIds.has(loop.inputId) ||
      !regionIds.has(loop.targetId) ||
      loop.inputId === loop.targetId
    )
      throw Error(
        "Closure loops must connect two distinct worksheet regions on this page.",
      );
    if (seenInputs.has(loop.inputId))
      throw Error(
        "Each guess input can be driven by at most one closure loop.",
      );
    seenInputs.add(loop.inputId);
    if (
      loop.tolerance !== undefined &&
      (typeof loop.tolerance !== "number" ||
        !Number.isFinite(loop.tolerance) ||
        loop.tolerance <= 0 ||
        loop.tolerance > 1)
    )
      throw Error("Choose a positive closure tolerance up to 1.");
    if (
      loop.maxIterations !== undefined &&
      (!Number.isSafeInteger(loop.maxIterations) ||
        loop.maxIterations < 1 ||
        loop.maxIterations > 40)
    )
      throw Error("Use between 1 and 40 closure iterations.");
    if (
      loop.damping !== undefined &&
      (typeof loop.damping !== "number" ||
        !Number.isFinite(loop.damping) ||
        loop.damping <= 0 ||
        loop.damping > 1)
    )
      throw Error("Use a closure damping factor in (0, 1].");
    if (loop.enabled !== undefined && typeof loop.enabled !== "boolean")
      throw Error("Closure enabled flag must be boolean.");
  }
}

/** Compile active Page.closures that apply to a solver run (skipping loops whose
 * inputId is explicitly swept as an independent design variable in `excludedIds`). */
export function compileSizingClosures(
  page: Page,
  projection: Projection,
  excludedIds: ReadonlySet<string> = new Set(),
): CompiledSizingClosure[] {
  const list = page.closures;
  if (!list?.length) return [];
  const activeInputs = new Set<string>(
    list
      .filter((l) => l.enabled !== false && !excludedIds.has(l.inputId))
      .map((l) => l.inputId),
  );
  const compiled: CompiledSizingClosure[] = [];
  for (const loop of list) {
    if (loop.enabled === false) continue;
    if (excludedIds.has(loop.inputId)) continue;
    const inputStmt = projection.statements.get(loop.inputId);
    const targetStmt = projection.statements.get(loop.targetId);
    if (!inputStmt || !targetStmt) continue;
    const initial = responseQuantity(projection, loop.inputId);
    const expectedTarget = responseQuantity(projection, loop.targetId);
    if (
      !initial ||
      !expectedTarget ||
      !sameResponseUnits(initial, expectedTarget)
    )
      continue;
    const targetAnc = ancestors(projection, loop.targetId);
    const hasDep =
      activeInputs.size <= 1
        ? targetAnc.includes(loop.inputId)
        : targetAnc.some((a) => activeInputs.has(a));
    if (!hasDep) continue;
    compiled.push({
      loop,
      inputName: inputStmt.name,
      targetName: targetStmt.name,
      initial,
      expectedTarget,
      tolerance: loop.tolerance ?? 1e-4,
      maxIterations: loop.maxIterations ?? 18,
      damping: loop.damping ?? 0.65,
    });
  }
  return compiled;
}

/** Fast per-point fixed-point convergence over a compiled DAG studySolver.
 * Mutates `params` in-place with the converged closure inputs and returns the
 * final `Solved` result plus convergence/divergence metadata. */
export function convergeSizingClosures(
  compiled: readonly CompiledSizingClosure[],
  params: Record<string, Quantity>,
  solve: (overrides: Record<string, Quantity>) => Solved,
): {
  result: Solved;
  converged: boolean;
  diverged: boolean;
  divergedLabel?: string;
} {
  if (!compiled.length) {
    return { result: solve(params), converged: true, diverged: false };
  }

  // Fast specialized secant + damped fixed-point for single loop (most common case)
  if (compiled.length === 1) {
    const c = compiled[0];
    const startVal = params[c.inputName]?.value ?? c.initial.value;
    const positiveOnly = c.initial.value > 0;
    let x = startVal;
    let prevX: number | undefined;
    let prevR: number | undefined;
    let lastResult = solve(params);
    const isValidOut = (
      res: Solved,
      out: Quantity | undefined,
    ): out is Quantity =>
      out !== undefined &&
      !res.errors.has(c.loop.targetId) &&
      Number.isFinite(out.value) &&
      Math.abs(out.value) <= 1e12 &&
      !(positiveOnly && out.value < 0);

    for (let i = 0; i < c.maxIterations; i++) {
      params[c.inputName] = { ...c.initial, value: x };
      lastResult = solve(params);
      const out = lastResult.values.get(c.targetName);
      if (!isValidOut(lastResult, out)) {
        return {
          result: lastResult,
          converged: false,
          diverged: true,
          divergedLabel: `${c.targetName} ↔ ${c.inputName}`,
        };
      }
      const r = out.value - x;
      const scale = Math.max(1, Math.abs(x), Math.abs(out.value));
      if (Math.abs(r) <= c.tolerance * scale) {
        params[c.inputName] = { ...c.initial, value: out.value };
        lastResult = solve(params);
        return { result: lastResult, converged: true, diverged: false };
      }

      let nextX: number;
      if (
        prevX !== undefined &&
        prevR !== undefined &&
        Math.abs(r - prevR) > 1e-12
      ) {
        const secant = x - (r * (x - prevX)) / (r - prevR);
        const maxJump = Math.max(Math.abs(r) * 3, Math.abs(x) * 0.6, 1);
        nextX =
          Number.isFinite(secant) && Math.abs(secant - x) <= maxJump
            ? secant
            : x + c.damping * r;
      } else {
        nextX = x + c.damping * r;
      }

      if (positiveOnly && nextX <= 0) {
        nextX = Math.max(1e-6, x * 0.25);
      }
      if (!Number.isFinite(nextX) || Math.abs(nextX) > 1e12) {
        return {
          result: lastResult,
          converged: false,
          diverged: true,
          divergedLabel: `${c.targetName} ↔ ${c.inputName}`,
        };
      }
      prevX = x;
      prevR = r;
      x = nextX;
    }

    // Final residual check at the final iterate
    params[c.inputName] = { ...c.initial, value: x };
    lastResult = solve(params);
    const finalOut = lastResult.values.get(c.targetName);
    const rel = isValidOut(lastResult, finalOut)
      ? Math.abs(finalOut.value - x) /
        Math.max(1, Math.abs(x), Math.abs(finalOut.value))
      : Infinity;
    const ok = rel <= Math.max(c.tolerance * 20, 1e-2);
    return {
      result: lastResult,
      converged: ok,
      diverged: !ok,
      ...(!ok && { divergedLabel: `${c.targetName} ↔ ${c.inputName}` }),
    };
  }

  // Multi-loop solver: fast lockstep fixed-point for easy systems, upgrading
  // automatically to simultaneous damped Newton-Raphson when sequential damping stalls!
  const maxIter = Math.max(...compiled.map((c) => c.maxIterations));
  const minTol = Math.min(...compiled.map((c) => c.tolerance));
  const avgDamp =
    compiled.reduce((acc, c) => acc + c.damping, 0) / compiled.length;
  const startVec = compiled.map(
    (c) => params[c.inputName]?.value ?? c.initial.value,
  );
  let bestVec = startVec.slice();
  let bestMaxRel = Infinity;
  let prevMaxRel = Infinity;
  let lastResult = solve(params);
  let stalled = false;

  const fastIters = Math.min(6, maxIter);
  for (let i = 0; i < fastIters; i++) {
    lastResult = solve(params);
    let allConverged = true;
    let maxRel = 0;
    const curVec = new Array<number>(compiled.length);
    const nextVec = new Array<number>(compiled.length);
    let evalBad = false;
    for (let k = 0; k < compiled.length; k++) {
      const c = compiled[k];
      const cur = params[c.inputName]?.value ?? c.initial.value;
      curVec[k] = cur;
      const out = lastResult.values.get(c.targetName);
      if (
        !out ||
        lastResult.errors.has(c.loop.targetId) ||
        !Number.isFinite(out.value) ||
        Math.abs(out.value) > 1e12
      ) {
        evalBad = true;
        break;
      }
      const r = out.value - cur;
      const scale = Math.max(1, Math.abs(cur), Math.abs(out.value));
      const rel = Math.abs(r) / scale;
      if (rel > maxRel) maxRel = rel;
      if (rel > c.tolerance) {
        allConverged = false;
        let nextX = cur + c.damping * r;
        if (c.initial.value > 0 && nextX <= 0)
          nextX = Math.max(1e-6, cur * 0.25);
        nextVec[k] = nextX;
      } else {
        nextVec[k] = cur;
      }
    }
    if (evalBad) {
      stalled = true;
      break;
    }
    if (maxRel < bestMaxRel) {
      bestMaxRel = maxRel;
      bestVec = curVec.slice();
    }
    if (allConverged) {
      return { result: lastResult, converged: true, diverged: false };
    }
    if (i >= 1 && maxRel >= prevMaxRel * 0.85) {
      stalled = true;
      break;
    }
    prevMaxRel = maxRel;
    for (let k = 0; k < compiled.length; k++) {
      params[compiled[k].inputName] = {
        ...compiled[k].initial,
        value: nextVec[k],
      };
    }
  }

  // Upgrade to simultaneous multi-variable damped Newton-Raphson!
  const newtonStart = stalled
    ? bestVec
    : compiled.map((c) => params[c.inputName]?.value ?? c.initial.value);
  const evalTargets = (vec: number[]) => {
    const trial: Record<string, Quantity> = { ...params };
    for (let k = 0; k < compiled.length; k++) {
      trial[compiled[k].inputName] = {
        ...compiled[k].initial,
        value: vec[k],
      };
    }
    const solved = solve(trial);
    const outputs = new Array<number>(compiled.length);
    for (let k = 0; k < compiled.length; k++) {
      const c = compiled[k];
      const out = solved.values.get(c.targetName);
      if (
        !out ||
        solved.errors.has(c.loop.targetId) ||
        !Number.isFinite(out.value) ||
        Math.abs(out.value) > 1e12
      ) {
        return null;
      }
      outputs[k] = out.value;
    }
    return { outputs, extra: solved };
  };

  const newtonRes = runMultiVariableNewton(newtonStart, evalTargets, {
    tolerance: minTol,
    maxIterations: Math.max(16, maxIter),
    damping: avgDamp,
    positiveOnly: compiled.map((c) => c.initial.value > 0),
  });

  for (let k = 0; k < compiled.length; k++) {
    params[compiled[k].inputName] = {
      ...compiled[k].initial,
      value: newtonRes.x[k],
    };
  }
  const finalResult = newtonRes.lastExtra ?? solve(params);
  if (
    newtonRes.converged ||
    newtonRes.maxRelResidual <= Math.max(minTol * 20, 1e-2)
  ) {
    return { result: finalResult, converged: true, diverged: false };
  }

  return {
    result: finalResult,
    converged: false,
    diverged: true,
    divergedLabel: compiled
      .map((c) => `${c.targetName} ↔ ${c.inputName}`)
      .join(", "),
  };
}
