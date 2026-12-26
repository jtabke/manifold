/** Test-Data Assimilation & Compiled Model Calibration Engine ("Calibrate to Reality").
 * Fits 1–4 unknown physical model parameters (e.g. R_th, R_ds, FM, Cd0, R_int)
 * directly to real bench or flight telemetry CSV rows using Levenberg-Marquardt
 * nonlinear least squares powered by Manifold's compiled Float64 DAG kernel
 * with exact forward-mode dual-number Jacobians.
 *
 * After calibrating parameters, re-evaluates ALL active constraints (worksheet,
 * 2D geometry, transient ODEs, and corners) to expose margin shifts under reality. */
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
import { createUnifiedEvaluator, type UnifiedGate } from "./unifiedSystem.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
} from "./worksheetProjection.ts";

export type ModelCalibrationRequest = {
  datasetId: string;
  xColumn: number | string;
  yColumn: number | string;
  inputId: string;
  outputId: string;
  fitInputIds?: string[];
};

export type CalibratedParameter = {
  id: string;
  name: string;
  before: number;
  after: number;
  displayBefore: number;
  displayAfter: number;
  unit: string;
  deltaPct: number;
};

export type CalibrationPoint = {
  row: number;
  x: number;
  measured: number;
  predictedBefore: number;
  predictedAfter: number;
  residualAfter: number;
};

export type CalibrationMarginShift = {
  id: string;
  domain: UnifiedGate["domain"];
  scenarioLabel: string;
  label: string;
  beforePass: boolean;
  afterPass: boolean;
  beforeMargin: number;
  afterMargin: number;
  flipped: boolean;
};

export type ModelCalibrationResult = {
  datasetId: string;
  datasetName: string;
  inputName: string;
  outputName: string;
  outputUnit: string;
  compiled: boolean;
  iterations: number;
  sampleCount: number;
  beforeRmse: number;
  afterRmse: number;
  beforeR2: number;
  afterR2: number;
  maxResidualAfter: number;
  inputs: Record<string, number>;
  parameters: CalibratedParameter[];
  points: CalibrationPoint[];
  marginImpact: CalibrationMarginShift[];
};

function parseNum(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = raw
    .trim()
    .replace(/,/g, "")
    .match(/^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/);
  if (!m) return null;
  const v = Number(m[0]);
  return Number.isFinite(v) ? v : null;
}

function solveSmallSystem(A: number[][], b: number[]): number[] | null {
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

function outputScale(
  page: Page,
  outputId: string,
  q: Quantity,
): {
  unit: string;
  toDisp: (v: number) => number;
  toSi: (d: number) => number;
} {
  const raw = page.regions.find((r) => r.id === outputId)?.displayUnit?.trim();
  if (raw) {
    try {
      const u = measurementUnit(raw);
      if (same(u.dimension, q.dimension)) {
        const scale = u.absolute ? 1 : u.value;
        const offset = u.absolute ? 273.15 : 0;
        return {
          unit: raw === "degC" ? "°C" : raw,
          toDisp: (v) => (v - offset) / scale,
          toSi: (d) => d * scale + offset,
        };
      }
    } catch {
      /* fallback */
    }
  }
  const ul = q.absolute ? "K" : unitLabel(q);
  return {
    unit: ul === "1" ? "" : ul,
    toDisp: (v) => v,
    toSi: (d) => d,
  };
}

export function calibrateModelToCsv(
  page: Page,
  req: ModelCalibrationRequest,
): ModelCalibrationResult {
  const dsRegion = page.regions.find((r) => r.id === req.datasetId);
  if (!dsRegion?.data) {
    throw Error(
      `Choose an existing CSV dataset to calibrate against (${req.datasetId}).`,
    );
  }
  const table = readCsv(dsRegion.data);
  const colIndex = (col: number | string, label: string): number => {
    if (typeof col === "number") {
      if (!Number.isInteger(col) || col < 0 || col >= table.headers.length)
        throw Error(`Choose a valid column index for ${label}.`);
      return col;
    }
    const idx = table.headers.indexOf(col);
    if (idx < 0)
      throw Error(`Column '${col}' not found in ${dsRegion.data!.name}.`);
    return idx;
  };
  const xIdx = colIndex(req.xColumn, "xColumn");
  const yIdx = colIndex(req.yColumn, "yColumn");
  if (xIdx === yIdx)
    throw Error("Choose two distinct CSV columns for xColumn and yColumn.");

  const p = project(page);
  if (!canVaryInput(page, p, req.inputId))
    throw Error("Choose an editable worksheet quantity for inputId.");
  const inStmt = p.statements.get(req.inputId)!;
  const inQty = responseQuantity(p, req.inputId)!;
  const inUnit = worksheetInputUnit(inStmt, inQty);

  const outStmt = p.statements.get(req.outputId);
  const outQty = responseQuantity(p, req.outputId);
  if (
    !outStmt ||
    !outQty ||
    p.kinds[req.outputId] !== "equation" ||
    p.errors.has(req.outputId)
  ) {
    throw Error("Choose a resolved computed equation for outputId.");
  }
  const outConv = outputScale(page, req.outputId, outQty);

  // Extract numeric measurement rows
  const samples: {
    row: number;
    xDisp: number;
    xSi: number;
    yDisp: number;
    ySi: number;
  }[] = [];
  for (let i = 0; i < table.rows.length; i++) {
    const xv = parseNum(table.rows[i][xIdx]);
    const yv = parseNum(table.rows[i][yIdx]);
    if (xv === null || yv === null) continue;
    samples.push({
      row: i + 1,
      xDisp: xv,
      xSi: inUnit.toBase(xv),
      yDisp: yv,
      ySi: outConv.toSi(yv),
    });
  }
  if (samples.length < 2) {
    throw Error(
      "Calibration requires at least 2 numeric measurement rows in the CSV dataset.",
    );
  }

  // Discover or validate fit parameters (1–4 editable upstream parameters distinct from sweep inputId)
  let fitIds: string[];
  if (req.fitInputIds && req.fitInputIds.length > 0) {
    if (req.fitInputIds.length > 4)
      throw Error("Calibrate at most 4 parameters simultaneously.");
    for (const id of req.fitInputIds) {
      if (id === req.inputId)
        throw Error("fitInputIds must not include the swept x-axis inputId.");
      if (!canVaryInput(page, p, id))
        throw Error(
          `Calibration parameter (${id}) must be an editable quantity.`,
        );
    }
    fitIds = [...new Set(req.fitInputIds)];
  } else {
    fitIds = ancestors(p, req.outputId)
      .filter((id) => id !== req.inputId && canVaryInput(page, p, id))
      .slice(0, 3);
    if (!fitIds.length) {
      throw Error(
        "No editable upstream parameters found to calibrate for this output.",
      );
    }
  }

  const params = fitIds.map((id) => {
    const st = p.statements.get(id)!;
    const q = responseQuantity(p, id)!;
    const u = worksheetInputUnit(st, q);
    const x0 = q.value;
    const scale = Math.max(Math.abs(x0), 1e-6);
    const lo = x0 > 0 ? x0 * 0.05 : x0 - scale * 5;
    const hi = x0 > 0 ? x0 * 10.0 : x0 + scale * 5;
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
      qty: q,
    };
  });

  const sweptSet = new Set<string>([req.inputId, ...fitIds]);
  const closures = compileSizingClosures(page, p, sweptSet);
  const kernel = compileDagKernel(page, [req.outputId], [], sweptSet, p);
  const fallbackSolver = kernel
    ? null
    : worksheetProjection.studySolver(page, [
        req.outputId,
        ...sweptSet,
        ...closures.map((c) => c.loop.targetId),
      ]);

  const evalOutput = (
    uVec: number[],
    xSi: number,
  ): { val: number; partials: number[] | null } | null => {
    const ov: Record<string, number> = { [req.inputId]: xSi };
    for (let j = 0; j < params.length; j++) {
      ov[params[j].id] = params[j].x0 + uVec[j] * params[j].scale;
    }
    if (kernel) {
      const grad = kernel.gradient(ov, req.outputId, fitIds);
      if (grad.diverged || !Number.isFinite(grad.value)) return null;
      return {
        val: grad.value,
        partials: params.map((pr) => (grad.partials[pr.id] ?? 0) * pr.scale),
      };
    }
    const qMap: Record<string, Quantity> = {
      [inStmt.name]: { ...inQty, value: xSi },
    };
    for (let j = 0; j < params.length; j++) {
      qMap[params[j].name] = {
        ...params[j].qty,
        value: ov[params[j].id],
      };
    }
    const solved = closures.length
      ? convergeSizingClosures(closures, qMap, fallbackSolver!).result
      : fallbackSolver!(qMap);
    const q = solved.values.get(outStmt.name);
    if (!q || !Number.isFinite(q.value)) return null;
    return { val: q.value, partials: null };
  };

  const predictAll = (uVec: number[]): number[] | null => {
    const preds: number[] = [];
    for (const s of samples) {
      const r = evalOutput(uVec, s.xSi);
      if (!r) return null;
      preds.push(r.val);
    }
    return preds;
  };

  const n = params.length;
  const m = samples.length;
  let u = new Array<number>(n).fill(0);
  const beforePreds = predictAll(u);
  if (!beforePreds)
    throw Error("Model could not be evaluated at the measured CSV points.");

  const sseOf = (preds: number[]) =>
    preds.reduce((acc, yp, i) => {
      const d = yp - samples[i].ySi;
      return acc + d * d;
    }, 0);

  let curPreds = beforePreds;
  let curSse = sseOf(curPreds);
  let lambda = 1e-2;
  let iterations = 0;
  const h = 1e-4;

  // Levenberg-Marquardt nonlinear least squares with analytical dual-number Jacobian!
  for (let iter = 0; iter < 25; iter++) {
    iterations = iter + 1;
    const J: number[][] = Array.from({ length: m }, () =>
      new Array<number>(n).fill(0),
    );
    const r = new Array<number>(m).fill(0);

    for (let i = 0; i < m; i++) {
      const ev = evalOutput(u, samples[i].xSi);
      if (!ev) break;
      r[i] = ev.val - samples[i].ySi;
      if (ev.partials) {
        for (let j = 0; j < n; j++) J[i][j] = ev.partials[j];
      } else {
        for (let j = 0; j < n; j++) {
          const uP = u.slice();
          const up = Math.min(params[j].uHi, u[j] + h);
          const dn = Math.max(params[j].uLo, u[j] - h);
          uP[j] = up - u[j] >= u[j] - dn ? up : dn;
          const evP = evalOutput(uP, samples[i].xSi);
          const denom = uP[j] - u[j];
          J[i][j] =
            evP && Math.abs(denom) > 1e-12 ? (evP.val - ev.val) / denom : 0;
        }
      }
    }

    const JTJ: number[][] = Array.from({ length: n }, () =>
      new Array<number>(n).fill(0),
    );
    const rhs = new Array<number>(n).fill(0);
    for (let a = 0; a < n; a++) {
      let sumR = 0;
      for (let i = 0; i < m; i++) sumR += J[i][a] * r[i];
      rhs[a] = -sumR;
      for (let b = a; b < n; b++) {
        let sum = 0;
        for (let i = 0; i < m; i++) sum += J[i][a] * J[i][b];
        JTJ[a][b] = sum;
        JTJ[b][a] = sum;
      }
      JTJ[a][a] += lambda * Math.max(1e-6, JTJ[a][a]) + 1e-8;
    }

    const du = solveSmallSystem(JTJ, rhs);
    if (!du) {
      lambda *= 10;
      if (lambda > 1e8) break;
      continue;
    }

    const uCand = u.map((val, j) =>
      Math.max(params[j].uLo, Math.min(params[j].uHi, val + du[j])),
    );
    const candPreds = predictAll(uCand);
    if (!candPreds) {
      lambda *= 10;
      continue;
    }
    const candSse = sseOf(candPreds);
    if (candSse < curSse - 1e-14) {
      const relImprove = (curSse - candSse) / Math.max(1e-12, curSse);
      u = uCand;
      curPreds = candPreds;
      curSse = candSse;
      lambda = Math.max(1e-6, lambda * 0.3);
      if (relImprove < 1e-7) break;
    } else {
      lambda *= 5;
      if (lambda > 1e8) break;
    }
  }

  const finalInputs: Record<string, number> = {};
  const calibratedParams: CalibratedParameter[] = params.map((pr, j) => {
    const after = pr.x0 + u[j] * pr.scale;
    finalInputs[pr.id] = after;
    const deltaPct =
      Math.abs(pr.x0) > 1e-12 ? ((after - pr.x0) / Math.abs(pr.x0)) * 100 : 0;
    return {
      id: pr.id,
      name: pr.name,
      before: pr.x0,
      after,
      displayBefore: pr.fromBase(pr.x0),
      displayAfter: pr.fromBase(after),
      unit: pr.unit,
      deltaPct,
    };
  });

  // Compute display-unit RMSE, R^2, and per-row residuals
  const yDispVals = samples.map((s) => s.yDisp);
  const yMean = yDispVals.reduce((a, b) => a + b, 0) / m;
  const ssTot = yDispVals.reduce((acc, y) => acc + (y - yMean) ** 2, 0);

  let ssBefore = 0;
  let ssAfter = 0;
  let maxRes = 0;
  const points: CalibrationPoint[] = samples.map((s, i) => {
    const pBef = outConv.toDisp(beforePreds[i]);
    const pAft = outConv.toDisp(curPreds[i]);
    const resBef = pBef - s.yDisp;
    const resAft = pAft - s.yDisp;
    ssBefore += resBef * resBef;
    ssAfter += resAft * resAft;
    maxRes = Math.max(maxRes, Math.abs(resAft));
    return {
      row: s.row,
      x: s.xDisp,
      measured: s.yDisp,
      predictedBefore: pBef,
      predictedAfter: pAft,
      residualAfter: resAft,
    };
  });

  const beforeRmse = Math.sqrt(ssBefore / m);
  const afterRmse = Math.sqrt(ssAfter / m);
  const beforeR2 = ssTot > 1e-12 ? 1 - ssBefore / ssTot : 1;
  const afterR2 = ssTot > 1e-12 ? 1 - ssAfter / ssTot : 1;

  // Evaluate impact of calibrated reality on ALL unified constraints & operating corners!
  const unified = createUnifiedEvaluator(page, {
    includeGeometry: true,
    includeTransient: true,
    allScenarios: true,
    sweptIds: new Set(fitIds),
  });
  const baseGates = unified.evaluate();
  const calGates = unified.evaluate(finalInputs);
  const baseById = new Map(baseGates.gates.map((g) => [g.id, g]));
  const marginImpact: CalibrationMarginShift[] = calGates.gates
    .map((g) => {
      const b = baseById.get(g.id) ?? g;
      return {
        id: g.id,
        domain: g.domain,
        scenarioLabel: g.scenarioLabel,
        label: g.label,
        beforePass: b.pass,
        afterPass: g.pass,
        beforeMargin: b.margin,
        afterMargin: g.margin,
        flipped: b.pass !== g.pass,
      };
    })
    .filter((s) => s.flipped || Math.abs(s.afterMargin - s.beforeMargin) > 1e-4)
    .slice(0, 8);

  return {
    datasetId: req.datasetId,
    datasetName: dsRegion.data.name,
    inputName: inStmt.name,
    outputName: outStmt.name,
    outputUnit: outConv.unit,
    compiled: !!kernel,
    iterations,
    sampleCount: m,
    beforeRmse,
    afterRmse,
    beforeR2,
    afterR2,
    maxResidualAfter: maxRes,
    inputs: finalInputs,
    parameters: calibratedParams,
    points,
    marginImpact,
  };
}
