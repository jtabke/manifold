/** Hybrid Discrete-Catalog × Continuous-Sizing Trade Synthesizer.
 * Combines 1–6 imported CSV component catalogs (motors, cells, FETs, fans,
 * bearings, alloys, pumps) with continuous sizing variables. For every discrete
 * BOM combination (up to 10,000, with stratified sampling above the cap),
 * optimizes the continuous variables using Manifold's compiled Float64 DAG
 * kernel (with persistent sizing closures), evaluates all active constraints,
 * and extracts the buildable Pareto frontier in O(N log N). */
import type { Quantity } from "../notebook/math.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import { readCsv } from "./dataSources.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { batched } from "./liveModels.ts";
import {
  effectiveQuantityRole,
  isRoleSolverAdjustable,
  regionByIdMap,
  resolveQuantityBounds,
} from "./quantityRoles.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import {
  PRIMES,
  displayQuantityMeta,
  haltonValue,
  paretoIndices2D,
} from "./solverMath.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { createUnifiedEvaluator } from "./unifiedSystem.ts";
import {
  ancestors,
  project,
  worksheetProjection,
} from "./worksheetProjection.ts";

export type CatalogSourceSpec = {
  datasetId: string;
  labelColumn?: string;
  columnBindings: Record<string, string>; // CSV column header -> worksheet input region ID
};

export type CatalogSynthesizerSpec = {
  objectiveId: string;
  objectiveMode: "min" | "max";
  secondaryId?: string;
  secondaryMode?: "min" | "max";
  catalogs: CatalogSourceSpec[];
  continuousInputIds?: string[];
  requirementIds?: string[];
  optimizeContinuous?: boolean;
  /** Enforce live 2D Blueprint clearances & State-Space transient ODE limits alongside worksheet checks (default true). */
  includeLiveConstraints?: boolean;
  /** Maximum number of discrete catalog combinations to evaluate (1..10000, default 10000). */
  maxCombos?: number;
};

export type SynthesizedBomRow = {
  id: string;
  label: string;
  parts: { datasetId: string; row: number; label: string }[];
  inputs: Record<string, number>; // SI values for both discrete + optimized continuous inputs
  continuousSummary: {
    id: string;
    name: string;
    value: number;
    displayValue: number;
    unit: string;
  }[];
  objective: number;
  objectiveDisplay: number;
  secondary: number;
  secondaryDisplay: number;
  pass: boolean;
  worstMargin: number;
  violatedCount: number;
  worstGateLabel?: string;
  outOfRegime?: string;
  pareto: boolean;
  rank: number;
};

export type CatalogSynthesizerEvaluation = {
  objectiveName: string;
  objectiveUnit: string;
  objectiveMode: "min" | "max";
  secondaryName: string;
  secondaryUnit: string;
  secondaryMode: "min" | "max";
  compiled: boolean;
  closedLoop: boolean;
  unifiedGates?: {
    worksheet: number;
    geometry: number;
    transient: number;
  };
  totalCombos: number;
  truncated: boolean;
  feasibleCount: number;
  paretoCount: number;
  best: SynthesizedBomRow | null;
  rows: SynthesizedBomRow[];
};

const MAX_COMBOS = 10000;
const validId = (s: unknown) =>
  typeof s === "string" && !!s.trim() && s.length <= 128;

export function synthesizerSpecReferences(
  spec: CatalogSynthesizerSpec,
): string[] {
  const refs: (string | undefined)[] = [
    spec.objectiveId,
    spec.secondaryId,
    ...(spec.continuousInputIds ?? []),
    ...(spec.requirementIds ?? []),
  ];
  for (const cat of spec.catalogs ?? []) {
    refs.push(cat.datasetId, ...Object.values(cat.columnBindings ?? {}));
  }
  return [...new Set(refs.filter((x): x is string => !!x))];
}

export function validateSynthesizerSpec(
  page: Page,
  spec: CatalogSynthesizerSpec,
  structuralOnly = false,
) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec))
    throw Error("Provide a synthesizer configuration object.");
  const allowed = [
    "objectiveId",
    "objectiveMode",
    "secondaryId",
    "secondaryMode",
    "catalogs",
    "continuousInputIds",
    "requirementIds",
    "optimizeContinuous",
    "includeLiveConstraints",
    "maxCombos",
  ];
  if (Object.keys(spec).some((k) => !allowed.includes(k)))
    throw Error("Check the synthesizer fields.");
  if (!validId(spec.objectiveId))
    throw Error("Choose an objective region ID for the synthesizer.");
  if (!structuralOnly && !page.regions.some((r) => r.id === spec.objectiveId))
    throw Error("Choose an existing objective region for the synthesizer.");
  if (spec.objectiveMode !== "min" && spec.objectiveMode !== "max")
    throw Error("Choose 'min' or 'max' for objectiveMode.");
  if (spec.secondaryId !== undefined) {
    if (!validId(spec.secondaryId))
      throw Error("Use a valid region ID for secondaryId.");
    if (!structuralOnly && !page.regions.some((r) => r.id === spec.secondaryId))
      throw Error("Choose an existing region for secondaryId.");
  }
  if (
    spec.secondaryMode !== undefined &&
    spec.secondaryMode !== "min" &&
    spec.secondaryMode !== "max"
  )
    throw Error("Choose 'min' or 'max' for secondaryMode.");
  if (
    spec.optimizeContinuous !== undefined &&
    typeof spec.optimizeContinuous !== "boolean"
  )
    throw Error("Choose true or false for optimizeContinuous.");
  if (
    spec.includeLiveConstraints !== undefined &&
    typeof spec.includeLiveConstraints !== "boolean"
  )
    throw Error("Choose true or false for includeLiveConstraints.");
  if (
    spec.maxCombos !== undefined &&
    (!Number.isSafeInteger(spec.maxCombos) ||
      spec.maxCombos < 1 ||
      spec.maxCombos > MAX_COMBOS)
  )
    throw Error(`Use an integer maxCombos between 1 and ${MAX_COMBOS}.`);

  if (
    !Array.isArray(spec.catalogs) ||
    spec.catalogs.length < 1 ||
    spec.catalogs.length > 6
  )
    throw Error("Synthesizer requires 1 to 6 CSV catalog sources.");

  for (const cat of spec.catalogs) {
    if (!cat || typeof cat !== "object" || Array.isArray(cat))
      throw Error("Check synthesizer catalog source fields.");
    const cAllowed = ["datasetId", "labelColumn", "columnBindings"];
    if (Object.keys(cat).some((k) => !cAllowed.includes(k)))
      throw Error("Check synthesizer catalog source fields.");
    if (!validId(cat.datasetId))
      throw Error("Provide a valid CSV datasetId in synthesizer catalog.");
    if (!structuralOnly) {
      const ds = page.regions.find((r) => r.id === cat.datasetId);
      if (!ds?.data)
        throw Error(
          `Synthesizer catalog dataset (${cat.datasetId}) must be an existing CSV table.`,
        );
    }
    if (
      cat.labelColumn !== undefined &&
      (typeof cat.labelColumn !== "string" || !cat.labelColumn.trim())
    )
      throw Error("Use a nonempty CSV column header for labelColumn.");
    if (
      !cat.columnBindings ||
      typeof cat.columnBindings !== "object" ||
      Array.isArray(cat.columnBindings) ||
      !Object.keys(cat.columnBindings).length
    )
      throw Error("Map at least one CSV column to a worksheet input region.");
    for (const [col, targetId] of Object.entries(cat.columnBindings)) {
      if (!col.trim() || !validId(targetId))
        throw Error("Use valid CSV headers and worksheet region IDs.");
      if (!structuralOnly && !page.regions.some((r) => r.id === targetId))
        throw Error(
          `Catalog column '${col}' targets unknown worksheet region (${targetId}).`,
        );
    }
  }

  if (spec.continuousInputIds !== undefined) {
    if (
      !Array.isArray(spec.continuousInputIds) ||
      spec.continuousInputIds.length > 12
    )
      throw Error("Synthesizer supports up to 12 continuous sizing inputs.");
    for (const id of spec.continuousInputIds) {
      if (!validId(id))
        throw Error("Use valid region IDs for continuousInputIds.");
      if (!structuralOnly && !page.regions.some((r) => r.id === id))
        throw Error(`Unknown continuous input region (${id}).`);
    }
  }
  if (spec.requirementIds !== undefined) {
    if (!Array.isArray(spec.requirementIds) || spec.requirementIds.length > 64)
      throw Error("Synthesizer supports up to 64 requirement constraints.");
    for (const id of spec.requirementIds) {
      if (!validId(id)) throw Error("Use valid region IDs for requirementIds.");
      if (!structuralOnly && !page.regions.some((r) => r.id === id))
        throw Error(`Unknown requirement region (${id}).`);
    }
  }
}

function parseNumericCell(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = raw
    .trim()
    .replace(/,/g, "")
    .match(/^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export function evaluateCatalogSynthesizer(
  page: Page,
  spec: CatalogSynthesizerSpec,
  overrides?: Readonly<Record<string, number>>,
): CatalogSynthesizerEvaluation {
  const p = project(page);
  const objMeta = displayQuantityMeta(page, p, spec.objectiveId);
  const secMeta = spec.secondaryId
    ? displayQuantityMeta(page, p, spec.secondaryId)
    : {
        name: "Worst Margin",
        unit: "%",
        toDisp: (v: number) => v * 100,
      };
  const secMode: "min" | "max" = spec.secondaryId
    ? (spec.secondaryMode ?? "min")
    : "max";

  // Discover requirements if none specified: all resolved constraint regions
  const reqIds = spec.requirementIds?.length
    ? spec.requirementIds.filter((id) => p.kinds[id] === "constraint")
    : page.regions
        .filter((r) => p.kinds[r.id] === "constraint" && !p.errors.has(r.id))
        .map((r) => r.id);

  // Resolve discrete catalog entries with SI unit conversion via worksheetInputUnit
  const parsedCatalogs = spec.catalogs.map((cat) => {
    const region = page.regions.find((r) => r.id === cat.datasetId);
    if (!region?.data) throw Error(`CSV dataset ${cat.datasetId} is missing.`);
    const table = readCsv(region.data);
    const labelIdx = cat.labelColumn
      ? Math.max(0, table.headers.indexOf(cat.labelColumn))
      : 0;
    const bindings = Object.entries(cat.columnBindings)
      .map(([header, targetId]) => {
        const colIdx = table.headers.indexOf(header);
        const st = p.statements.get(targetId);
        const baseQ = responseQuantity(p, targetId);
        const unitConv = st && baseQ ? worksheetInputUnit(st, baseQ) : null;
        return { header, colIdx, targetId, unitConv };
      })
      .filter((b) => b.colIdx >= 0);

    const items = table.rows
      .map((row, rowIdx) => {
        const vals: Record<string, number> = {};
        let valid = bindings.length > 0;
        for (const b of bindings) {
          const parsed = parseNumericCell(row[b.colIdx]);
          if (parsed === null) {
            valid = false;
            break;
          }
          // Convert CSV display number to SI base units matching the bound worksheet quantity
          vals[b.targetId] = b.unitConv ? b.unitConv.toBase(parsed) : parsed;
        }
        const label =
          (row[labelIdx] ?? `Row ${rowIdx + 1}`).trim() || `Row ${rowIdx + 1}`;
        return valid
          ? { datasetId: cat.datasetId, row: rowIdx + 1, label, vals }
          : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    return items;
  });

  // Cartesian product of 1–6 catalogs bounded to maxCombos (with stratified sampling when exceeding budget)
  const comboCap = Math.min(
    MAX_COMBOS,
    Math.max(1, spec.maxCombos ?? MAX_COMBOS),
  );
  type CatalogItem = (typeof parsedCatalogs)[number][number];
  type Combo = {
    parts: { datasetId: string; row: number; label: string }[];
    discreteInputs: Record<string, number>;
  };

  const makeCombo = (picked: CatalogItem[]): Combo => {
    const parts = new Array<{ datasetId: string; row: number; label: string }>(
      picked.length,
    );
    const discreteInputs: Record<string, number> = {};
    for (let i = 0; i < picked.length; i++) {
      const it = picked[i];
      parts[i] = { datasetId: it.datasetId, row: it.row, label: it.label };
      for (const [k, v] of Object.entries(it.vals)) {
        discreteInputs[k] = v;
      }
    }
    return { parts, discreteInputs };
  };

  const dims = parsedCatalogs.map((c) => c.length);
  const anyEmpty = dims.some((d) => d === 0);
  let totalCartesian = anyEmpty ? 0 : 1;
  for (const d of dims) {
    if (totalCartesian > comboCap) {
      totalCartesian = comboCap + 1;
      break;
    }
    totalCartesian *= d;
  }

  const combos: Combo[] = [];
  let truncated = false;
  if (!anyEmpty && totalCartesian <= comboCap) {
    // Exact full Cartesian enumeration across all catalogs
    const k = parsedCatalogs.length;
    const idx = new Int32Array(k);
    const picked = new Array<CatalogItem>(k);
    while (true) {
      for (let c = 0; c < k; c++) picked[c] = parsedCatalogs[c][idx[c]];
      combos.push(makeCombo(picked));
      let pos = k - 1;
      while (pos >= 0) {
        idx[pos]++;
        if (idx[pos] < dims[pos]) break;
        idx[pos] = 0;
        pos--;
      }
      if (pos < 0) break;
    }
  } else if (!anyEmpty) {
    // Stratified multi-catalog sampling + deterministic quasi-random fill up to comboCap
    truncated = true;
    const k = parsedCatalogs.length;
    const strata = new Array<number>(k).fill(1);
    let prod = 1;
    while (true) {
      let bestC = -1;
      let bestRatio = Infinity;
      for (let c = 0; c < k; c++) {
        if (strata[c] >= dims[c]) continue;
        const nextProd = (prod / strata[c]) * (strata[c] + 1);
        if (nextProd <= comboCap) {
          const ratio = strata[c] / dims[c];
          if (ratio < bestRatio) {
            bestRatio = ratio;
            bestC = c;
          }
        }
      }
      if (bestC < 0) break;
      prod = (prod / strata[bestC]) * (strata[bestC] + 1);
      strata[bestC]++;
    }

    // Evenly spaced indices across each catalog's full range (endpoints included)
    const strataIndices: number[][] = dims.map((n, c) => {
      const m = strata[c];
      if (m >= n) return Array.from({ length: n }, (_, i) => i);
      if (m === 1) return [Math.floor((n - 1) / 2)];
      const arr: number[] = [];
      for (let i = 0; i < m; i++) {
        arr.push(Math.round((i * (n - 1)) / (m - 1)));
      }
      return arr;
    });

    const seen = new Set<string>();
    const idx = new Int32Array(k);
    const picked = new Array<CatalogItem>(k);
    while (combos.length < comboCap) {
      let key = "";
      for (let c = 0; c < k; c++) {
        const realIdx = strataIndices[c][idx[c]];
        picked[c] = parsedCatalogs[c][realIdx];
        key += (c > 0 ? "," : "") + realIdx;
      }
      if (!seen.has(key)) {
        seen.add(key);
        combos.push(makeCombo(picked));
      }
      let pos = k - 1;
      while (pos >= 0) {
        idx[pos]++;
        if (idx[pos] < strataIndices[pos].length) break;
        idx[pos] = 0;
        pos--;
      }
      if (pos < 0) break;
    }

    // Fill any remaining budget with deterministic Halton-sequence tuples across full catalogs
    if (combos.length < comboCap) {
      let step = 1;
      const maxTries = comboCap * 4;
      while (combos.length < comboCap && step <= maxTries) {
        let key = "";
        for (let c = 0; c < k; c++) {
          const u = haltonValue(step, PRIMES[c % PRIMES.length]);
          const realIdx = Math.min(dims[c] - 1, Math.floor(u * dims[c]));
          picked[c] = parsedCatalogs[c][realIdx];
          key += (c > 0 ? "," : "") + realIdx;
        }
        if (!seen.has(key)) {
          seen.add(key);
          combos.push(makeCombo(picked));
        }
        step++;
      }
    }
  }

  const byId = regionByIdMap(page);
  const discreteIdSet = new Set<string>(
    spec.catalogs.flatMap((c) => Object.values(c.columnBindings)),
  );
  const contDefs = (spec.continuousInputIds ?? [])
    .filter((id) => {
      if (discreteIdSet.has(id) || !canVaryInput(page, p, id)) return false;
      const role = effectiveQuantityRole(byId.get(id));
      return isRoleSolverAdjustable(role);
    })
    .map((id) => {
      const st = p.statements.get(id)!;
      const q = responseQuantity(p, id)!;
      const u = worksheetInputUnit(st, q);
      const base = q.value;
      const scale = Math.max(Math.abs(base), 1e-6);
      const bounds = resolveQuantityBounds(byId.get(id), base, scale, 3.0);
      const positive = base > 0;
      return {
        id,
        name: st.name,
        base,
        lo:
          bounds.source === "quantity"
            ? bounds.lo
            : positive
              ? base * 0.25
              : base - Math.max(1, Math.abs(base) * 2),
        hi:
          bounds.source === "quantity"
            ? bounds.hi
            : positive
              ? base * 3.0
              : base + Math.max(1, Math.abs(base) * 2),
        unit: u.label && u.label !== "1" ? u.label : "",
        fromBase: u.fromBase,
        qty: q,
      };
    });

  const allSwept = new Set<string>([
    ...discreteIdSet,
    ...contDefs.map((c) => c.id),
    ...Object.keys(overrides ?? {}),
  ]);
  const closures = compileSizingClosures(page, p, allSwept);
  const closedLoop = closures.length > 0;

  const targetIds = [
    spec.objectiveId,
    ...(spec.secondaryId ? [spec.secondaryId] : []),
  ];
  const kernel = compileDagKernel(page, targetIds, reqIds, allSwept, p);
  const fallbackSolver = kernel
    ? null
    : worksheetProjection.studySolver(page, [
        ...targetIds,
        ...reqIds,
        ...allSwept,
        ...closures.map((c) => c.loop.targetId),
      ]);

  const hasMultiCornerOrLive =
    page.contexts.length > 1 || (p.live?.size ?? 0) > 0;
  const liveEval =
    spec.includeLiveConstraints !== false
      ? createUnifiedEvaluator(page, {
          includeGeometry: true,
          includeTransient: true,
          allScenarios: page.contexts.length > 1,
          requirementIds: hasMultiCornerOrLive ? reqIds : [],
          sweptIds: allSwept,
        })
      : null;
  const hasLiveGates =
    !!liveEval &&
    (liveEval.counts.geometryPanels > 0 ||
      liveEval.counts.transientPanels > 0 ||
      hasMultiCornerOrLive);
  let lastLiveCounts = { geometry: 0, transient: 0 };

  // Precompute requirement labels outside the hot combo loop
  const kernelReqLabels = kernel
    ? kernel.requirements.map(
        (cr) => p.texts[cr.id] || p.statements.get(cr.id)?.name || cr.id,
      )
    : [];

  const evalPoint = (
    inputs: Record<string, number>,
  ): {
    objective: number;
    secondary: number;
    pass: boolean;
    worstMargin: number;
    violatedCount: number;
    violationSum: number;
    worstGateLabel?: string;
    outOfRegime?: string;
  } | null => {
    let objVal: number | null = null;
    let secVal: number | undefined;
    let worstMargin = Infinity;
    let violatedCount = 0;
    let violationSum = 0;
    let worstGateLabel: string | undefined;
    let outOfRegime: string | undefined;

    if (kernel) {
      const res = kernel.evaluate(inputs);
      if (res.diverged) return null;
      const obj = kernel.valueOf(spec.objectiveId);
      if (obj == null || !Number.isFinite(obj)) return null;
      objVal = obj;
      secVal = spec.secondaryId ? kernel.valueOf(spec.secondaryId) : undefined;
      if (!hasMultiCornerOrLive || !liveEval) {
        const reqs = kernel.requirements;
        for (let ri = 0; ri < reqs.length; ri++) {
          const cr = reqs[ri];
          const subj = res.regs[cr.subjectReg];
          const bnd = res.regs[cr.boundReg];
          if (!Number.isFinite(subj) || !Number.isFinite(bnd)) return null;
          const scale = Math.max(1e-6, Math.abs(bnd));
          const rawMargin =
            cr.relation === "<=" || cr.relation === "<"
              ? bnd - subj
              : subj - bnd;
          const relMargin = rawMargin / scale;
          if (relMargin < worstMargin) {
            worstMargin = relMargin;
            worstGateLabel = kernelReqLabels[ri];
          }
          const violated =
            cr.relation === "<" || cr.relation === ">"
              ? rawMargin <= 0
              : rawMargin < 0;
          if (violated) {
            violatedCount++;
            violationSum += Math.max(0, -relMargin);
          }
        }
      }
    } else {
      const qOverrides: Record<string, Quantity> = {};
      for (const [id, v] of Object.entries(inputs)) {
        const st = p.statements.get(id);
        const q = responseQuantity(p, id);
        if (st && q && Number.isFinite(v))
          qOverrides[st.name] = { ...q, value: v };
      }
      const solved = closedLoop
        ? convergeSizingClosures(closures, qOverrides, fallbackSolver!).result
        : fallbackSolver!(qOverrides);
      const objSt = p.statements.get(spec.objectiveId);
      const objQ = objSt ? solved.values.get(objSt.name) : undefined;
      if (!objQ || !Number.isFinite(objQ.value)) return null;
      objVal = objQ.value;
      const secSt = spec.secondaryId
        ? p.statements.get(spec.secondaryId)
        : null;
      const secQ = secSt ? solved.values.get(secSt.name) : undefined;
      secVal = secQ && Number.isFinite(secQ.value) ? secQ.value : undefined;

      if (!hasMultiCornerOrLive || !liveEval) {
        for (const rid of reqIds) {
          const st = p.statements.get(rid);
          const c = solved.constraints.get(rid);
          const actual = st ? solved.values.get(st.name) : undefined;
          if (!st || !c || !actual) continue;
          const scale = Math.max(1e-6, Math.abs(c.bound.value));
          const rawMargin =
            st.relation === "<=" || st.relation === "<"
              ? c.bound.value - actual.value
              : actual.value - c.bound.value;
          const relMargin = rawMargin / scale;
          if (relMargin < worstMargin) {
            worstMargin = relMargin;
            worstGateLabel = p.texts[rid] || st.name;
          }
          if (!c.pass) {
            violatedCount++;
            violationSum += Math.max(0, -relMargin);
          }
        }
      }
    }

    // Automatically enforce live 2D Blueprint clearances, State-Space transient limits,
    // all operating corners, and Python validity regimes!
    if (hasLiveGates && liveEval) {
      const liveRes = liveEval.evaluate(inputs);
      lastLiveCounts = {
        geometry: liveRes.counts.geometry,
        transient: liveRes.counts.transient,
      };
      const regimeReasons: string[] = [];
      for (const g of liveRes.gates) {
        if (g.outOfRegime && !regimeReasons.includes(g.outOfRegime))
          regimeReasons.push(g.outOfRegime);
        if (g.relMargin < worstMargin) {
          worstMargin = g.relMargin;
          worstGateLabel =
            liveRes.counts.scenarios > 1
              ? `${g.label} (${g.scenarioLabel})`
              : g.label;
        }
        if (!g.pass) {
          violatedCount++;
          violationSum += Math.max(0, -g.relMargin);
        }
      }
      if (regimeReasons.length) outOfRegime = regimeReasons.join("; ");
    }

    if (!Number.isFinite(worstMargin)) worstMargin = 1;
    return {
      objective: objVal,
      secondary:
        spec.secondaryId && secVal !== undefined && Number.isFinite(secVal)
          ? secVal
          : worstMargin,
      pass: violatedCount === 0 && !outOfRegime,
      worstMargin,
      violatedCount,
      violationSum,
      ...(worstGateLabel ? { worstGateLabel } : {}),
      ...(outOfRegime ? { outOfRegime } : {}),
    };
  };

  const doOpt = spec.optimizeContinuous !== false && contDefs.length > 0;
  const scoreFor = (r: NonNullable<ReturnType<typeof evalPoint>>): number => {
    const objTerm = spec.objectiveMode === "min" ? r.objective : -r.objective;
    const objMag = Math.max(1, Math.abs(r.objective));
    return r.pass
      ? objTerm
      : objTerm + (r.violatedCount * 10 + r.violationSum * 100) * objMag;
  };

  const rows = batched((): SynthesizedBomRow[] => {
    const evaluated: SynthesizedBomRow[] = [];
    for (let idx = 0; idx < combos.length; idx++) {
      const combo = combos[idx];
      const inputs: Record<string, number> = {
        ...(overrides ?? {}),
        ...combo.discreteInputs,
      };
      for (const cd of contDefs) {
        inputs[cd.id] = overrides?.[cd.id] ?? cd.base;
      }

      let bestEval = evalPoint(inputs);
      if (!bestEval) continue;
      let bestScore = scoreFor(bestEval);

      // Fast bounded coordinate pattern search over continuous sizing variables
      if (doOpt) {
        const steps = contDefs.map((cd) =>
          Math.max(1e-5, (cd.hi - cd.lo) * 0.18),
        );
        for (let round = 0; round < 5; round++) {
          let improved = false;
          for (let ci = 0; ci < contDefs.length; ci++) {
            const cd = contDefs[ci];
            const cur = inputs[cd.id];
            for (const dir of [-1, 1]) {
              const cand = Math.max(
                cd.lo,
                Math.min(cd.hi, cur + dir * steps[ci]),
              );
              if (Math.abs(cand - cur) < 1e-12) continue;
              inputs[cd.id] = cand;
              const ev = evalPoint(inputs);
              if (ev) {
                const sc = scoreFor(ev);
                if (sc < bestScore - 1e-12) {
                  bestScore = sc;
                  bestEval = ev;
                  improved = true;
                  break;
                }
              }
              inputs[cd.id] = cur;
            }
          }
          if (!improved) {
            for (let ci = 0; ci < steps.length; ci++) steps[ci] *= 0.45;
          }
        }
      }

      evaluated.push({
        id: `bom-${idx + 1}`,
        label: combo.parts.map((pt) => pt.label).join(" + "),
        parts: combo.parts,
        inputs: { ...inputs },
        continuousSummary: contDefs.map((cd) => ({
          id: cd.id,
          name: cd.name,
          value: inputs[cd.id],
          displayValue: cd.fromBase(inputs[cd.id]),
          unit: cd.unit,
        })),
        objective: bestEval.objective,
        objectiveDisplay: objMeta.toDisp(bestEval.objective),
        secondary: bestEval.secondary,
        secondaryDisplay: secMeta.toDisp(bestEval.secondary),
        pass: bestEval.pass,
        worstMargin: bestEval.worstMargin,
        violatedCount: bestEval.violatedCount,
        ...(bestEval.worstGateLabel
          ? { worstGateLabel: bestEval.worstGateLabel }
          : {}),
        ...(bestEval.outOfRegime ? { outOfRegime: bestEval.outOfRegime } : {}),
        pareto: false,
        rank: 0,
      });
    }
    return evaluated;
  });

  // Mark Pareto-optimal feasible rows in O(N log N) via 2D sweep-line (objective vs secondary metric)
  const feasible = rows.filter((r) => r.pass);
  const paretoSet = paretoIndices2D(
    feasible,
    (r) => r.objective,
    spec.objectiveMode,
    (r) => r.secondary,
    secMode,
  );
  for (const idx of paretoSet) {
    feasible[idx].pareto = true;
  }
  const bestFeasibleIdx = paretoSet.values().next().value;

  // Sort: feasible first, then best objective
  rows.sort((a, b) => {
    if (a.pass !== b.pass) return a.pass ? -1 : 1;
    if (!a.pass && a.violatedCount !== b.violatedCount)
      return a.violatedCount - b.violatedCount;
    return spec.objectiveMode === "min"
      ? a.objective - b.objective
      : b.objective - a.objective;
  });
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const paretoCount = paretoSet.size;
  return {
    objectiveName: objMeta.name,
    objectiveUnit: objMeta.unit,
    objectiveMode: spec.objectiveMode,
    secondaryName: secMeta.name,
    secondaryUnit: secMeta.unit,
    secondaryMode: secMode,
    compiled: !!kernel,
    closedLoop,
    ...(hasLiveGates
      ? {
          unifiedGates: {
            worksheet: reqIds.length,
            geometry: lastLiveCounts.geometry,
            transient: lastLiveCounts.transient,
          },
        }
      : {}),
    totalCombos: combos.length,
    truncated,
    feasibleCount: feasible.length,
    paretoCount,
    best:
      bestFeasibleIdx !== undefined
        ? feasible[bestFeasibleIdx]
        : (rows[0] ?? null),
    rows,
  };
}

/** Auto-discover a sensible Catalog × Continuous BOM Synthesizer spec from worksheet CSVs & equations. */
export function buildDefaultSynthesizerSpec(
  page: Page,
): CatalogSynthesizerSpec | null {
  const p = project(page);
  const csvRegions = page.regions.filter((r) => r.data);
  if (!csvRegions.length) return null;

  // Map lowercase symbol names -> editable input region IDs
  const inputByName = new Map<string, string>();
  for (const [id, st] of p.statements) {
    if (canVaryInput(page, p, id)) {
      inputByName.set(st.name.toLowerCase(), id);
    }
  }

  const catalogs: CatalogSourceSpec[] = [];
  for (const ds of csvRegions) {
    if (catalogs.length >= 6) break;
    const table = readCsv(ds.data!);
    if (!table.rows.length) continue;
    const bindings: Record<string, string> = {};
    for (const h of table.headers) {
      const clean = h
        .toLowerCase()
        .replace(/\([^)]*\)/g, "")
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "");
      if (!clean) continue;
      for (const [sym, id] of inputByName) {
        if (
          sym === clean ||
          clean.startsWith(sym + "_") ||
          sym.startsWith(clean)
        ) {
          bindings[h] = id;
          break;
        }
      }
    }
    if (Object.keys(bindings).length > 0) {
      catalogs.push({
        datasetId: ds.id,
        labelColumn: table.headers[0],
        columnBindings: bindings,
      });
    }
  }
  if (!catalogs.length) return null;

  const boundDiscrete = new Set(
    catalogs.flatMap((c) => Object.values(c.columnBindings)),
  );
  // Pick a downstream computed equation as objective
  const equations = page.regions.filter(
    (r) => p.kinds[r.id] === "equation" && !p.errors.has(r.id),
  );
  const objectiveRegion =
    equations.find((r) =>
      ancestors(p, r.id).some((a) => boundDiscrete.has(a)),
    ) ?? equations.at(-1);
  if (!objectiveRegion) return null;

  const byIdSuggest = regionByIdMap(page);
  const continuousInputIds = ancestors(p, objectiveRegion.id)
    .filter((id) => {
      if (boundDiscrete.has(id) || !canVaryInput(page, p, id)) return false;
      const role = effectiveQuantityRole(byIdSuggest.get(id));
      return isRoleSolverAdjustable(role);
    })
    .slice(0, 2);

  return {
    objectiveId: objectiveRegion.id,
    objectiveMode: "min",
    catalogs,
    ...(continuousInputIds.length ? { continuousInputIds } : {}),
    optimizeContinuous: true,
  };
}
