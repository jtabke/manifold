/** Shadow-Price Breakthrough Radar & Automated Multi-Topology Architecture Synthesizer.
 *
 * 1. `analyzeBreakthroughRadar`:
 *    Solves the constrained NLP via `solveJointSystem`, computes exact KKT Lagrange
 *    multipliers / shadow prices (λ_i = ∂J* / ∂b_i) on every constraint across
 *    worksheet, 2D blueprint, and transient ODE domains via scaled least-squares KKT
 *    stationarity (`solveDampedLinearSystem`), and computes technology-lever shadow
 *    prices (∂J* / ∂p_k) via Envelope Theorem + finite-perturbation re-optimization.
 *
 * 2. `synthesizeTopologies` (re-exported from `./topologySynthesis.ts`):
 *    Enumerates grammar-defined multi-slot subsystem combinations obeying `requires`
 *    and `excludes` compatibility rules, optimizes continuous sizing inside each valid
 *    topology, extracts the Global Multi-Topology Pareto Frontier, and computes
 *    refined regime crossover intervals across any operating assumption. */
import { unitLabel } from "../notebook/math.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { solveJointSystem } from "./jointSolver.ts";
import { resolveQuantityBounds, regionByIdMap } from "./quantityRoles.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  displayQuantityMeta,
  formatCompactNumber,
  solveDampedLinearSystem,
} from "./solverMath.ts";
import { resolveSymbolReferenceStrict } from "./systemDslSymbols.ts";
import {
  applyNumericOverridesToPage,
  compileScalarEvaluator,
  discoverDesignInputIds,
  formatUnitSuffix,
} from "./topologySynthesis.ts";
import {
  createUnifiedEvaluator,
  type UnifiedEvalSummary,
  type UnifiedGate,
} from "./unifiedSystem.ts";
import { ancestors, project, type Projection } from "./worksheetProjection.ts";

export {
  synthesizeTopologies,
  type TopologyCandidate,
  type TopologyCrossoverPoint,
  type TopologyCrossoverResult,
  type TopologyCrossoverSweep,
  type TopologyRegimeInterval,
  type TopologyRule,
  type TopologySlot,
  type TopologySlotOption,
  type TopologySynthesisRequest,
  type TopologySynthesisResult,
} from "./topologySynthesis.ts";

// ============================================================================
// PUBLIC TYPES — SHADOW-PRICE BREAKTHROUGH RADAR
// ============================================================================

export type BreakthroughRadarRequest = {
  objective: string;
  objectiveMode: "min" | "max";
  designInputs?: string[];
  technologyParameters?: string[];
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  boundsScale?: number;
  perturbationFraction?: number;
};

export type ConstraintShadowPrice = {
  gateId: string;
  label: string;
  domain: string;
  active: boolean;
  margin: number;
  unit: string;
  shadowPrice: number;
  normalizedTaxPct: number;
  improvementFor10PctRelaxation: number;
  summary: string;
};

export type TechnologyLeverShadowPrice = {
  parameterId: string;
  name: string;
  unit: string;
  currentValue: number;
  sensitivity: number;
  elasticity: number;
  improvementFor10PctBreakthrough: number;
  summary: string;
};

export type BreakthroughRadarResult = {
  baselineObjective: number;
  optimalObjective: number;
  objectiveName: string;
  objectiveUnit: string;
  objectiveMode: "min" | "max";
  feasible: boolean;
  optimalInputs: Record<string, number>;
  constraintShadowPrices: ConstraintShadowPrice[];
  technologyLevers: TechnologyLeverShadowPrice[];
  topBottleneck: string;
};

// ============================================================================
// INTERNAL HELPERS
// ============================================================================

function gateReferenceScale(gate: UnifiedGate): number {
  const lim = Math.abs(gate.limit);
  if (Number.isFinite(lim) && lim > 1e-6) return lim;
  const val = Math.abs(gate.value);
  if (Number.isFinite(val) && val > 1e-6) return val;
  return 1;
}

/** Discover un-varied upstream physical constants / assumptions not in `designInputSet`. */
function discoverTechnologyParameterIds(
  page: Page,
  p: Projection,
  objectiveId: string,
  liveReferencedIds: ReadonlySet<string>,
  designInputSet: ReadonlySet<string>,
): string[] {
  const candidateSet = new Set<string>();
  for (const a of ancestors(p, objectiveId)) candidateSet.add(a);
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
  for (const refId of liveReferencedIds) {
    candidateSet.add(refId);
    for (const a of ancestors(p, refId)) candidateSet.add(a);
  }

  const result: string[] = [];
  for (const id of candidateSet) {
    if (designInputSet.has(id)) continue;
    if (p.kinds[id] !== "quantity" || p.errors.has(id)) continue;
    const st = p.statements.get(id);
    if (!st || p.sources[st.name]?.length !== 1) continue;
    const q = responseQuantity(p, id);
    if (!q || !Number.isFinite(q.value)) continue;
    result.push(id);
    if (result.length >= 16) break;
  }
  return result;
}

type KktColumn = {
  kind: "gate" | "bound";
  gateId?: string;
  grad: number[];
};

/** Solve KKT stationarity `sum_k lambda_k * col_k = gradF` with non-negativity
 * constraints `lambda_k >= 0` via scaled `solveDampedLinearSystem` + active-set pruning. */
function solveNonNegativeKktMultipliers(
  gradF: readonly number[],
  columns: readonly KktColumn[],
): Map<string, number> {
  const result = new Map<string, number>();
  const n = gradF.length;
  if (n === 0 || columns.length === 0) return result;

  let bNormSq = 0;
  for (let j = 0; j < n; j++) bNormSq += gradF[j] * gradF[j];
  const bNorm = Math.sqrt(bNormSq);
  if (!Number.isFinite(bNorm) || bNorm < 1e-14) return result;

  const bHat = gradF.map((v) => v / bNorm);

  // Filter out near-zero gradient columns and normalize remaining columns
  const activeCols: { col: KktColumn; norm: number; unit: number[] }[] = [];
  for (const col of columns) {
    let normSq = 0;
    for (let j = 0; j < n; j++) normSq += col.grad[j] * col.grad[j];
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm) || norm < 1e-14) continue;
    activeCols.push({
      col,
      norm,
      unit: col.grad.map((v) => v / norm),
    });
  }
  if (!activeCols.length) return result;

  const kept = activeCols.map((_, idx) => idx);
  let lastSol: number[] | null = null;

  for (let pass = 0; pass <= activeCols.length; pass++) {
    const m = kept.length;
    if (m === 0) {
      lastSol = [];
      break;
    }
    // Build design matrix A (n x m) where column k is activeCols[kept[k]].unit
    const A: number[][] = Array.from({ length: n }, (_, row) =>
      kept.map((idx) => activeCols[idx].unit[row]),
    );
    const sol = solveDampedLinearSystem(A, bHat, 1e-10);
    if (!sol) {
      lastSol = null;
      break;
    }
    // Check dual feasibility: all lambda_k >= 0
    let minIdx = -1;
    let minVal = -1e-7;
    for (let k = 0; k < m; k++) {
      if (sol[k] < minVal) {
        minVal = sol[k];
        minIdx = k;
      }
    }
    if (minIdx === -1) {
      lastSol = sol;
      break;
    }
    // Prune the most negative multiplier (not binding in improving direction)
    kept.splice(minIdx, 1);
  }

  if (lastSol) {
    for (let k = 0; k < kept.length; k++) {
      const entry = activeCols[kept[k]];
      if (entry.col.kind !== "gate" || !entry.col.gateId) continue;
      const raw = (lastSol[k] * bNorm) / entry.norm;
      if (Number.isFinite(raw) && raw > 0) {
        result.set(entry.col.gateId, raw);
      }
    }
  }
  return result;
}

// ============================================================================
// SHADOW-PRICE BREAKTHROUGH RADAR
// ============================================================================

export function analyzeBreakthroughRadar(
  page: Page,
  req: BreakthroughRadarRequest,
): BreakthroughRadarResult {
  if (!req || typeof req !== "object" || Array.isArray(req)) {
    throw Error("Provide a BreakthroughRadarRequest object.");
  }
  if (typeof req.objective !== "string" || !req.objective.trim()) {
    throw Error("Breakthrough radar requires an objective symbol reference.");
  }
  if (req.objectiveMode !== "min" && req.objectiveMode !== "max") {
    throw Error("Choose 'min' or 'max' for objectiveMode.");
  }
  const boundsScale = req.boundsScale ?? 3.0;
  if (
    typeof boundsScale !== "number" ||
    !Number.isFinite(boundsScale) ||
    boundsScale < 1.05 ||
    boundsScale > 25
  ) {
    throw Error("Use a finite boundsScale between 1.05 and 25.");
  }
  const perturbationFraction = req.perturbationFraction ?? 0.01;
  if (
    typeof perturbationFraction !== "number" ||
    !Number.isFinite(perturbationFraction) ||
    perturbationFraction < 1e-5 ||
    perturbationFraction > 0.25
  ) {
    throw Error("Use a finite perturbationFraction between 1e-5 and 0.25.");
  }

  const includeGeometry = req.includeGeometry !== false;
  const includeTransient = req.includeTransient !== false;
  const allScenarios = req.allScenarios !== false;

  const objectiveId = resolveSymbolReferenceStrict(page, req.objective);
  const p = project(page);
  const objQ = responseQuantity(p, objectiveId);
  if (!objQ || !Number.isFinite(objQ.value)) {
    throw Error(
      `Breakthrough radar objective (${req.objective}) must be a finite numeric quantity.`,
    );
  }
  const objMeta = displayQuantityMeta(page, p, objectiveId);
  const objUl = objQ.absolute ? "K" : unitLabel(objQ);
  const objectiveUnit = objUl === "1" ? "" : objUl;
  const objectiveName = objMeta.name;

  // Resolve explicit technology parameters first so auto-discovered design inputs exclude them
  const explicitTechIds: string[] = [];
  if (req.technologyParameters !== undefined) {
    if (!Array.isArray(req.technologyParameters)) {
      throw Error("technologyParameters must be an array of symbol refs.");
    }
    const seen = new Set<string>();
    for (const ref of req.technologyParameters) {
      const id = resolveSymbolReferenceStrict(page, ref);
      if (!seen.has(id)) {
        seen.add(id);
        explicitTechIds.push(id);
      }
    }
  }
  const explicitTechSet = new Set(explicitTechIds);

  const prelim = createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
  });

  // Resolve design inputs
  let designInputIds: string[];
  if (req.designInputs !== undefined && req.designInputs.length > 0) {
    const seen = new Set<string>();
    designInputIds = [];
    for (const ref of req.designInputs) {
      const id = resolveSymbolReferenceStrict(page, ref);
      if (!canVaryInput(page, p, id)) {
        throw Error(
          `Design input "${ref}" (${id}) must be an editable quantity.`,
        );
      }
      if (!seen.has(id)) {
        seen.add(id);
        designInputIds.push(id);
      }
    }
  } else {
    designInputIds = discoverDesignInputIds(
      page,
      p,
      objectiveId,
      prelim.liveReferencedIds,
      allScenarios,
      explicitTechSet,
    );
  }
  const designInputSet = new Set(designInputIds);

  // Compute baseline box bounds identically to solveJointSystem (respecting quantity.low/high)
  const regionById = regionByIdMap(page);
  const varSpecs = designInputIds
    .map((id) => {
      const st = p.statements.get(id);
      const q = responseQuantity(p, id);
      if (!st || !q || !Number.isFinite(q.value)) return null;
      const x0 = q.value;
      const scale = Math.max(Math.abs(x0), 1e-6);
      const { lo, hi } = resolveQuantityBounds(
        regionById.get(id),
        x0,
        scale,
        boundsScale,
      );
      return { id, name: st.name, x0, scale, lo, hi };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const originalBounds: Record<string, [number, number]> = {};
  for (const v of varSpecs) {
    originalBounds[v.id] = [v.lo, v.hi];
  }

  // Step 1: Solve constrained NLP to land at x*
  const solveRes = solveJointSystem(page, {
    inputIds: varSpecs.map((v) => v.id),
    objectiveId,
    objectiveMode: req.objectiveMode,
    includeGeometry,
    includeTransient,
    allScenarios,
    boundsScale,
    bounds: originalBounds,
    maxIterations: 80,
  });

  const baselineObjective = solveRes.objectiveBefore ?? objQ.value;
  const optimalInputs: Record<string, number> = {};
  for (const v of varSpecs) {
    optimalInputs[v.id] = solveRes.inputs[v.id] ?? v.x0;
  }

  // Resolve technology parameters (explicit or auto-discovered)
  const techIds =
    req.technologyParameters !== undefined
      ? explicitTechIds
      : discoverTechnologyParameterIds(
          page,
          p,
          objectiveId,
          prelim.liveReferencedIds,
          designInputSet,
        );

  const allSweptIds = new Set<string>([...designInputSet, ...techIds]);
  const evaluator = createUnifiedEvaluator(page, {
    includeGeometry,
    includeTransient,
    allScenarios,
    sweptIds: allSweptIds,
  });
  const evalObjective = compileScalarEvaluator(
    page,
    p,
    objectiveId,
    allSweptIds,
  );

  const optEval: UnifiedEvalSummary = evaluator.evaluate(optimalInputs);
  const evalOptObj = evalObjective(optimalInputs);
  const optimalObjective = Number.isFinite(evalOptObj)
    ? evalOptObj
    : (solveRes.objectiveAfter ?? baselineObjective);
  const feasible = optEval.pass;

  // Step 2: Identify active gates & compute exact gradients at x*
  const objSign = req.objectiveMode === "min" ? 1 : -1;
  const activeTol = 0.015;
  const activeGateIds = new Set<string>();
  for (const g of optEval.gates) {
    if (!g.pass || g.relMargin <= activeTol) {
      activeGateIds.add(g.id);
    }
  }

  const n = varSpecs.length;
  const relH =
    optEval.counts.geometry > 0 || optEval.counts.transient > 0 ? 1e-4 : 1e-5;

  // Compute gradients in scaled coordinates u_j = (x_j - x*_j) / s_j so all columns are well-conditioned
  const gradF = new Array<number>(n).fill(0);
  const gateGrads = new Map<string, number[]>();
  for (const gid of activeGateIds) {
    gateGrads.set(gid, new Array<number>(n).fill(0));
  }

  const varStepScale = varSpecs.map((v) =>
    Math.max(Math.abs(optimalInputs[v.id]), v.scale, 1e-6),
  );

  for (let j = 0; j < n; j++) {
    const v = varSpecs[j];
    const xStar = optimalInputs[v.id];
    const s = varStepScale[j];
    const dx = relH * s;
    const xPlus = Math.min(v.hi, xStar + dx);
    const xMinus = Math.max(v.lo, xStar - dx);
    const denom = xPlus - xMinus;
    if (denom < 1e-14) continue;

    const ovP = { ...optimalInputs, [v.id]: xPlus };
    const ovM = { ...optimalInputs, [v.id]: xMinus };
    const fP = evalObjective(ovP);
    const fM = evalObjective(ovM);
    if (Number.isFinite(fP) && Number.isFinite(fM)) {
      // Derivative with respect to dimensionless coordinate u_j = x_j / s_j
      gradF[j] = (objSign * (fP - fM) * s) / denom;
    }

    if (activeGateIds.size > 0) {
      const evP = evaluator.evaluate(ovP);
      const evM = evaluator.evaluate(ovM);
      const mapP = new Map(evP.gates.map((g) => [g.id, g.margin]));
      const mapM = new Map(evM.gates.map((g) => [g.id, g.margin]));
      for (const gid of activeGateIds) {
        const gBase = optEval.gates.find((g) => g.id === gid);
        const mP = mapP.get(gid) ?? gBase?.margin ?? 0;
        const mM = mapM.get(gid) ?? gBase?.margin ?? 0;
        // Raw margin derivative wrt dimensionless u_j = x_j / s_j
        gateGrads.get(gid)![j] = ((mP - mM) * s) / denom;
      }
    }
  }

  // Step 3: Assemble KKT columns (active gates + active non-redundant box bounds)
  const kktColumns: KktColumn[] = [];
  for (const gid of activeGateIds) {
    const grad = gateGrads.get(gid);
    if (grad) kktColumns.push({ kind: "gate", gateId: gid, grad });
  }

  // Add active box bounds as KKT columns unless an active gate is already collinear with e_j
  const boundTol = 1e-3;
  for (let j = 0; j < n; j++) {
    const v = varSpecs[j];
    const xStar = optimalInputs[v.id];
    const atLow = xStar <= v.lo + boundTol * v.scale;
    const atHigh = xStar >= v.hi - boundTol * v.scale;
    if (!atLow && !atHigh) continue;

    // Skip if an active worksheet/other gate already aligns solely with coordinate j
    let collinearWithGate = false;
    for (const col of kktColumns) {
      if (col.kind !== "gate") continue;
      let normSq = 0;
      for (let r = 0; r < n; r++) normSq += col.grad[r] * col.grad[r];
      const norm = Math.sqrt(normSq);
      if (norm > 1e-14 && Math.abs(col.grad[j]) / norm > 0.999) {
        collinearWithGate = true;
        break;
      }
    }
    if (collinearWithGate) continue;

    const boundGrad = new Array<number>(n).fill(0);
    // Margin for x >= lo is (x - lo) -> grad +e_j; margin for x <= hi is (hi - x) -> grad -e_j
    boundGrad[j] = atLow ? 1 : -1;
    kktColumns.push({ kind: "bound", grad: boundGrad });
  }

  const lambdas = solveNonNegativeKktMultipliers(gradF, kktColumns);

  // Build ConstraintShadowPrice list
  const objDenom = Math.max(Math.abs(optimalObjective), 1e-9);
  const objUnitStr = formatUnitSuffix(objectiveUnit);
  const constraintShadowPrices: ConstraintShadowPrice[] = optEval.gates.map(
    (g) => {
      const lam = lambdas.get(g.id) ?? 0;
      const isActive =
        activeGateIds.has(g.id) &&
        (lam > 1e-12 || !g.pass || g.relMargin <= 0.005);
      const shadowPrice = isActive ? lam : 0;
      const refScale = gateReferenceScale(g);
      const improvementFor10PctRelaxation = shadowPrice * 0.1 * refScale;
      const normalizedTaxPct =
        shadowPrice > 0 ? ((shadowPrice * refScale) / objDenom) * 100 : 0;
      const gateUnitStr = formatUnitSuffix(g.unit);

      let summary: string;
      if (!g.pass) {
        summary = `Violated constraint (${g.label}): margin ${formatCompactNumber(g.margin)}${gateUnitStr}; shadow price λ = ${formatCompactNumber(shadowPrice)}.`;
      } else if (isActive && shadowPrice > 0) {
        summary = `Active bottleneck (${g.label}): λ = ${formatCompactNumber(shadowPrice)}${objectiveUnit && g.unit ? ` ${objectiveUnit}/${g.unit}` : ""}; relaxing by 10% improves ${objectiveName} by ${formatCompactNumber(improvementFor10PctRelaxation)}${objUnitStr} (tax ${formatCompactNumber(normalizedTaxPct)}%).`;
      } else if (isActive) {
        summary = `On boundary (${g.label}): margin ${formatCompactNumber(g.margin)}${gateUnitStr}, negligible objective tax (λ ≈ 0).`;
      } else {
        summary = `Slack constraint (${g.label}): margin +${formatCompactNumber(g.margin)}${gateUnitStr} (shadow price 0).`;
      }

      return {
        gateId: g.id,
        label: g.label,
        domain: g.domain,
        active: isActive,
        margin: g.margin,
        unit: g.unit,
        shadowPrice,
        normalizedTaxPct,
        improvementFor10PctRelaxation,
        summary,
      };
    },
  );

  constraintShadowPrices.sort((a, b) => {
    const dTax = b.normalizedTaxPct - a.normalizedTaxPct;
    if (Math.abs(dTax) > 1e-9) return dTax;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.margin - b.margin;
  });

  // Step 4: Technology-Lever Shadow Prices (Envelope Theorem + Finite-Perturbation Re-Optimization)
  const optPage = applyNumericOverridesToPage(page, optimalInputs, false);
  const technologyLevers: TechnologyLeverShadowPrice[] = [];

  for (const paramId of techIds) {
    const st = p.statements.get(paramId);
    const q = responseQuantity(p, paramId);
    if (!st || !q || !Number.isFinite(q.value)) continue;
    const currentValue = q.value;
    const pMeta = displayQuantityMeta(page, p, paramId);
    const pUl = q.absolute ? "K" : unitLabel(q);
    const pUnit = pUl === "1" ? "" : pUl;

    const pScale = Math.max(Math.abs(currentValue), 1e-6);
    const envDp = 1e-5 * pScale;

    // Envelope Theorem: dJ*/dp = ∂f/∂p - objSign * sum_i (λ_i * ∂g_i/∂p)
    const ovPlusEnv = { ...optimalInputs, [paramId]: currentValue + envDp };
    const ovMinusEnv = { ...optimalInputs, [paramId]: currentValue - envDp };
    const fPEnv = evalObjective(ovPlusEnv);
    const fMEnv = evalObjective(ovMinusEnv);
    const dfdp =
      Number.isFinite(fPEnv) && Number.isFinite(fMEnv)
        ? (fPEnv - fMEnv) / (2 * envDp)
        : 0;

    let constraintTerm = 0;
    let maxDgdp = 0;
    if (lambdas.size > 0) {
      const evPEnv = evaluator.evaluate(ovPlusEnv);
      const evMEnv = evaluator.evaluate(ovMinusEnv);
      const mapP = new Map(evPEnv.gates.map((g) => [g.id, g.margin]));
      const mapM = new Map(evMEnv.gates.map((g) => [g.id, g.margin]));
      for (const [gid, lam] of lambdas.entries()) {
        const mP = mapP.get(gid);
        const mM = mapM.get(gid);
        if (mP === undefined || mM === undefined) continue;
        const dgdp = (mP - mM) / (2 * envDp);
        if (Math.abs(dgdp) > maxDgdp) maxDgdp = Math.abs(dgdp);
        constraintTerm += lam * dgdp;
      }
    }
    const envSensitivity = dfdp - objSign * constraintTerm;

    let sensitivity = envSensitivity;

    // Finite-perturbation re-optimization when feasible and parameter has non-zero impact
    const hasFirstOrderEffect =
      Math.abs(dfdp) * pScale > 1e-12 * objDenom || maxDgdp * pScale > 1e-12;
    if (
      feasible &&
      hasFirstOrderEffect &&
      perturbationFraction >= 2e-3 &&
      varSpecs.length > 0
    ) {
      const dp = perturbationFraction * pScale;
      try {
        const pagePlus = applyNumericOverridesToPage(
          optPage,
          { [paramId]: currentValue + dp },
          true,
        );
        const pageMinus = applyNumericOverridesToPage(
          optPage,
          { [paramId]: currentValue - dp },
          true,
        );
        const resPlus = solveJointSystem(pagePlus, {
          inputIds: varSpecs.map((v) => v.id),
          objectiveId,
          objectiveMode: req.objectiveMode,
          includeGeometry,
          includeTransient,
          allScenarios,
          boundsScale,
          bounds: originalBounds,
          maxIterations: 50,
        });
        const resMinus = solveJointSystem(pageMinus, {
          inputIds: varSpecs.map((v) => v.id),
          objectiveId,
          objectiveMode: req.objectiveMode,
          includeGeometry,
          includeTransient,
          allScenarios,
          boundsScale,
          bounds: originalBounds,
          maxIterations: 50,
        });
        if (
          resPlus.solved &&
          resMinus.solved &&
          resPlus.objectiveAfter !== undefined &&
          resMinus.objectiveAfter !== undefined &&
          Number.isFinite(resPlus.objectiveAfter) &&
          Number.isFinite(resMinus.objectiveAfter)
        ) {
          const fdSens =
            (resPlus.objectiveAfter - resMinus.objectiveAfter) / (2 * dp);
          if (Number.isFinite(fdSens)) {
            sensitivity = fdSens;
          }
        }
      } catch {
        // Fall back to Envelope Theorem sensitivity
      }
    }

    const elasticity =
      Math.abs(optimalObjective) > 1e-12
        ? (currentValue / optimalObjective) * sensitivity
        : 0;
    const step10 =
      Math.abs(currentValue) > 1e-12 ? 0.1 * Math.abs(currentValue) : 0.1;
    const improvementFor10PctBreakthrough = Math.abs(sensitivity) * step10;

    // Determine beneficial breakthrough direction
    const beneficialIncrease =
      req.objectiveMode === "min" ? sensitivity < 0 : sensitivity > 0;
    const verb = beneficialIncrease ? "Increasing" : "Reducing";
    const summary =
      Math.abs(sensitivity) < 1e-12
        ? `${pMeta.name} has negligible effect on optimal ${objectiveName} (elasticity 0).`
        : `${verb} ${pMeta.name} by 10% improves ${objectiveName} by ${formatCompactNumber(improvementFor10PctBreakthrough)}${objUnitStr} (elasticity ${elasticity >= 0 ? "+" : ""}${elasticity.toFixed(2)}).`;

    technologyLevers.push({
      parameterId: paramId,
      name: pMeta.name,
      unit: pUnit,
      currentValue,
      sensitivity,
      elasticity,
      improvementFor10PctBreakthrough,
      summary,
    });
  }

  technologyLevers.sort((a, b) => {
    const dElast = Math.abs(b.elasticity) - Math.abs(a.elasticity);
    if (Math.abs(dElast) > 1e-9) return dElast;
    return (
      b.improvementFor10PctBreakthrough - a.improvementFor10PctBreakthrough
    );
  });

  // Step 5: Identify top bottleneck across constraints and technology levers
  const topConstraint = constraintShadowPrices.find(
    (c) => c.active && (c.shadowPrice > 0 || !feasible),
  );
  const topLever = technologyLevers.find(
    (t) => Math.abs(t.sensitivity) > 1e-12,
  );

  let topBottleneck: string;
  if (!feasible) {
    const worstGate = [...optEval.gates].sort(
      (a, b) => a.relMargin - b.relMargin,
    )[0];
    topBottleneck = worstGate
      ? `Infeasible design: "${worstGate.label}" violated (margin ${formatCompactNumber(worstGate.margin)}${formatUnitSuffix(worstGate.unit)}).`
      : "Infeasible design within current bounds.";
  } else if (
    topConstraint &&
    (!topLever ||
      topConstraint.normalizedTaxPct >= Math.abs(topLever.elasticity) * 100)
  ) {
    topBottleneck = `Constraint "${topConstraint.label}" (tax ${formatCompactNumber(topConstraint.normalizedTaxPct)}%, λ = ${formatCompactNumber(topConstraint.shadowPrice)}): relaxing by 10% improves ${objectiveName} by ${formatCompactNumber(topConstraint.improvementFor10PctRelaxation)}${objUnitStr}.`;
  } else if (topLever) {
    topBottleneck = `Technology lever "${topLever.name}" (elasticity ${topLever.elasticity >= 0 ? "+" : ""}${topLever.elasticity.toFixed(2)}): ${topLever.summary}`;
  } else {
    topBottleneck =
      "No binding constraints or sensitive technology levers detected.";
  }

  return {
    baselineObjective,
    optimalObjective,
    objectiveName,
    objectiveUnit,
    objectiveMode: req.objectiveMode,
    feasible,
    optimalInputs,
    constraintShadowPrices,
    technologyLevers,
    topBottleneck,
  };
}
