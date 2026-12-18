/** Hybrid Discrete-Catalog × Continuous-Sizing Trade Synthesizer.
 * Combines 1–2 imported CSV component catalogs (motors, cells, FETs, fans,
 * bearings, alloys, pumps) with continuous sizing variables. For every discrete
 * BOM combination, optimizes the continuous variables using Manifold's compiled
 * Float64 DAG kernel (with persistent sizing closures), evaluates all active
 * constraints, and extracts the buildable Pareto frontier. */
import { same, unitLabel, type Quantity } from "../notebook/math.ts";
import { compileDagKernel } from "./compiledKernel.ts";
import { measurementUnit, readCsv } from "./dataSources.ts";
import type { Page } from "./document.ts";
import { canVaryInput } from "./exploration.ts";
import { responseQuantity } from "./responsePlot.ts";
import {
  compileSizingClosures,
  convergeSizingClosures,
} from "./sizingClosure.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { createUnifiedEvaluator } from "./unifiedSystem.ts";
import {
  ancestors,
  project,
  worksheetProjection,
  type Projection,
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

const MAX_COMBOS = 64;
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
    !Array.isArray(spec.catalogs) ||
    spec.catalogs.length < 1 ||
    spec.catalogs.length > 2
  )
    throw Error("Synthesizer requires 1 or 2 CSV catalog sources.");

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
      spec.continuousInputIds.length > 4
    )
      throw Error("Synthesizer supports up to 4 continuous sizing inputs.");
    for (const id of spec.continuousInputIds) {
      if (!validId(id))
        throw Error("Use valid region IDs for continuousInputIds.");
      if (!structuralOnly && !page.regions.some((r) => r.id === id))
        throw Error(`Unknown continuous input region (${id}).`);
    }
  }
  if (spec.requirementIds !== undefined) {
    if (!Array.isArray(spec.requirementIds) || spec.requirementIds.length > 16)
      throw Error("Synthesizer supports up to 16 requirement constraints.");
    for (const id of spec.requirementIds) {
      if (!validId(id)) throw Error("Use valid region IDs for requirementIds.");
      if (!structuralOnly && !page.regions.some((r) => r.id === id))
        throw Error(`Unknown requirement region (${id}).`);
    }
  }
}

function displayMeta(
  page: Page,
  p: Projection,
  id: string,
): { name: string; unit: string; toDisp: (v: number) => number } {
  const st = p.statements.get(id);
  const q = responseQuantity(p, id);
  const name = st?.name || page.regions.find((r) => r.id === id)?.label || id;
  if (!q) return { name, unit: "", toDisp: (v) => v };
  const raw = page.regions.find((r) => r.id === id)?.displayUnit?.trim();
  if (raw) {
    try {
      const u = measurementUnit(raw);
      if (same(u.dimension, q.dimension)) {
        const scale = u.absolute ? 1 : u.value;
        const offset = u.absolute ? 273.15 : 0;
        return {
          name,
          unit: raw === "degC" ? "°C" : raw,
          toDisp: (v) => (v - offset) / scale,
        };
      }
    } catch {
      /* fallback */
    }
  }
  const ul = q.absolute ? "K" : unitLabel(q);
  return { name, unit: ul === "1" ? "" : ul, toDisp: (v) => v };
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
  const objMeta = displayMeta(page, p, spec.objectiveId);
  const secMeta = spec.secondaryId
    ? displayMeta(page, p, spec.secondaryId)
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

  // Cartesian product of 1-2 catalogs bounded to MAX_COMBOS
  type Combo = {
    parts: { datasetId: string; row: number; label: string }[];
    discreteInputs: Record<string, number>;
  };
  let combos: Combo[] = [{ parts: [], discreteInputs: {} }];
  let truncated = false;
  for (const catItems of parsedCatalogs) {
    const next: Combo[] = [];
    for (const prev of combos) {
      for (const item of catItems) {
        if (next.length >= MAX_COMBOS) {
          truncated = true;
          break;
        }
        next.push({
          parts: [
            ...prev.parts,
            { datasetId: item.datasetId, row: item.row, label: item.label },
          ],
          discreteInputs: { ...prev.discreteInputs, ...item.vals },
        });
      }
      if (truncated) break;
    }
    combos = next;
  }

  const discreteIdSet = new Set<string>(
    spec.catalogs.flatMap((c) => Object.values(c.columnBindings)),
  );
  const contDefs = (spec.continuousInputIds ?? [])
    .filter((id) => !discreteIdSet.has(id) && canVaryInput(page, p, id))
    .map((id) => {
      const st = p.statements.get(id)!;
      const q = responseQuantity(p, id)!;
      const u = worksheetInputUnit(st, q);
      const base = q.value;
      const positive = base > 0;
      return {
        id,
        name: st.name,
        base,
        lo: positive ? base * 0.25 : base - Math.max(1, Math.abs(base) * 2),
        hi: positive ? base * 3.0 : base + Math.max(1, Math.abs(base) * 2),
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

  const liveEval =
    spec.includeLiveConstraints !== false
      ? createUnifiedEvaluator(page, {
          includeGeometry: true,
          includeTransient: true,
          allScenarios: false,
          requirementIds: [], // worksheet reqs already evaluated by compiled kernel
          sweptIds: allSwept,
        })
      : null;
  const hasLiveGates =
    !!liveEval &&
    (liveEval.counts.geometryPanels > 0 || liveEval.counts.transientPanels > 0);
  let lastLiveCounts = { geometry: 0, transient: 0 };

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
  } | null => {
    let objVal: number | null = null;
    let secVal: number | undefined;
    let worstMargin = Infinity;
    let violatedCount = 0;
    let violationSum = 0;
    let worstGateLabel: string | undefined;

    if (kernel) {
      const res = kernel.evaluate(inputs);
      if (res.diverged) return null;
      const obj = kernel.valueOf(spec.objectiveId);
      if (obj == null || !Number.isFinite(obj)) return null;
      objVal = obj;
      secVal = spec.secondaryId ? kernel.valueOf(spec.secondaryId) : undefined;
      for (const cr of kernel.requirements) {
        const subj = res.regs[cr.subjectReg];
        const bnd = res.regs[cr.boundReg];
        if (!Number.isFinite(subj) || !Number.isFinite(bnd)) return null;
        const scale = Math.max(1e-6, Math.abs(bnd));
        const rawMargin =
          cr.relation === "<=" || cr.relation === "<" ? bnd - subj : subj - bnd;
        const relMargin = rawMargin / scale;
        if (relMargin < worstMargin) {
          worstMargin = relMargin;
          worstGateLabel = p.texts[cr.id] || p.statements.get(cr.id)?.name;
        }
        if (rawMargin < 0) {
          violatedCount++;
          violationSum += -relMargin;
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

    // Automatically enforce live 2D Blueprint clearances & State-Space transient limits!
    if (hasLiveGates && liveEval) {
      const liveRes = liveEval.evaluate(inputs);
      lastLiveCounts = {
        geometry: liveRes.counts.geometry,
        transient: liveRes.counts.transient,
      };
      for (const g of liveRes.gates) {
        if (g.relMargin < worstMargin) {
          worstMargin = g.relMargin;
          worstGateLabel = g.label;
        }
        if (!g.pass) {
          violatedCount++;
          violationSum += Math.max(0, -g.relMargin);
        }
      }
    }

    if (!Number.isFinite(worstMargin)) worstMargin = 1;
    return {
      objective: objVal,
      secondary:
        spec.secondaryId && secVal !== undefined && Number.isFinite(secVal)
          ? secVal
          : worstMargin,
      pass: violatedCount === 0,
      worstMargin,
      violatedCount,
      violationSum,
      ...(worstGateLabel ? { worstGateLabel } : {}),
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

  const rows: SynthesizedBomRow[] = [];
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

    rows.push({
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
      pareto: false,
      rank: 0,
    });
  }

  // Mark Pareto-optimal feasible rows (objective vs secondary metric)
  const feasible = rows.filter((r) => r.pass);
  const betterObj = (a: number, b: number) =>
    spec.objectiveMode === "min" ? a <= b : a >= b;
  const strictlyBetterObj = (a: number, b: number) =>
    spec.objectiveMode === "min" ? a < b - 1e-9 : a > b + 1e-9;
  const betterSec = (a: number, b: number) =>
    secMode === "min" ? a <= b : a >= b;
  const strictlyBetterSec = (a: number, b: number) =>
    secMode === "min" ? a < b - 1e-9 : a > b + 1e-9;

  for (const r of feasible) {
    const dominated = feasible.some(
      (other) =>
        other.id !== r.id &&
        betterObj(other.objective, r.objective) &&
        betterSec(other.secondary, r.secondary) &&
        (strictlyBetterObj(other.objective, r.objective) ||
          strictlyBetterSec(other.secondary, r.secondary)),
    );
    r.pareto = !dominated;
  }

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

  const paretoCount = feasible.filter((r) => r.pareto).length;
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
    best: feasible[0] ?? rows[0] ?? null,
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
    if (catalogs.length >= 2) break;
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

  const continuousInputIds = ancestors(p, objectiveRegion.id)
    .filter((id) => !boundDiscrete.has(id) && canVaryInput(page, p, id))
    .slice(0, 2);

  return {
    objectiveId: objectiveRegion.id,
    objectiveMode: "min",
    catalogs,
    ...(continuousInputIds.length ? { continuousInputIds } : {}),
    optimizeContinuous: true,
  };
}
