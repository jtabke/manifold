import type { Quantity, Solved } from "../notebook/math.ts";
import { unscaleUnitValue } from "../notebook/scientific.ts";
import type { Page } from "./document.ts";
import { proposeValue } from "./exploration.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { ancestors, project, type Projection } from "./worksheetProjection.ts";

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

const shortNum = (n: number) => String(Number(n.toPrecision(6)));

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

export function validateSizingClosures(
  page: Page,
  closures: readonly SizingClosureLoop[],
  validId: (value: unknown) => boolean = (v) =>
    typeof v === "string" && /^[a-z][a-z0-9-]{0,99}$/.test(v),
): void {
  if (!Array.isArray(closures) || closures.length > 16)
    throw Error("Use up to 16 sizing closure loops.");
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
    if (!ancestors(projection, loop.targetId).includes(loop.inputId)) continue;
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

    for (let i = 0; i < c.maxIterations; i++) {
      params[c.inputName] = { ...c.initial, value: x };
      lastResult = solve(params);
      const out = lastResult.values.get(c.targetName);
      if (
        !out ||
        lastResult.errors.has(c.loop.targetId) ||
        !Number.isFinite(out.value) ||
        Math.abs(out.value) > 1e12 ||
        (positiveOnly && out.value < 0)
      ) {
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

    // Final residual check
    const finalOut = lastResult.values.get(c.targetName)?.value;
    const rel =
      finalOut !== undefined && Number.isFinite(finalOut)
        ? Math.abs(finalOut - x) / Math.max(1, Math.abs(x), Math.abs(finalOut))
        : Infinity;
    const ok = rel <= Math.max(c.tolerance * 20, 1e-2);
    return {
      result: lastResult,
      converged: ok,
      diverged: !ok,
      ...(!ok && { divergedLabel: `${c.targetName} ↔ ${c.inputName}` }),
    };
  }

  // Multi-loop lockstep damped fixed-point solver
  const maxIter = Math.max(...compiled.map((c) => c.maxIterations));
  let lastResult = solve(params);
  for (let i = 0; i < maxIter; i++) {
    lastResult = solve(params);
    let allConverged = true;
    for (const c of compiled) {
      const cur = params[c.inputName]?.value ?? c.initial.value;
      const out = lastResult.values.get(c.targetName);
      if (
        !out ||
        lastResult.errors.has(c.loop.targetId) ||
        !Number.isFinite(out.value) ||
        Math.abs(out.value) > 1e12
      ) {
        return {
          result: lastResult,
          converged: false,
          diverged: true,
          divergedLabel: `${c.targetName} ↔ ${c.inputName}`,
        };
      }
      const r = out.value - cur;
      const scale = Math.max(1, Math.abs(cur), Math.abs(out.value));
      if (Math.abs(r) > c.tolerance * scale) {
        allConverged = false;
        let nextX = cur + c.damping * r;
        if (c.initial.value > 0 && nextX <= 0)
          nextX = Math.max(1e-6, cur * 0.25);
        params[c.inputName] = { ...c.initial, value: nextX };
      }
    }
    if (allConverged) {
      return { result: lastResult, converged: true, diverged: false };
    }
  }

  return {
    result: lastResult,
    converged: false,
    diverged: true,
    divergedLabel: compiled
      .map((c) => `${c.targetName} ↔ ${c.inputName}`)
      .join(", "),
  };
}
