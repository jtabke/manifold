/** Convert any manufacturer CSV datasheet table on the canvas into a live,
 * units-verified, compiled `interp(x, x1, y1, ...)` Manifold equation with
 * exact analytical derivatives and endpoint-preserving Douglas-Peucker
 * knot decimation (<= 16 knots). */
import { readCsv } from "./dataSources.ts";
import type { Page, Point } from "./document.ts";
import { freeRegionPosition, positions } from "./pageLayout.ts";
import { responseQuantity } from "./responsePlot.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import { project } from "./worksheetProjection.ts";

export type CsvCurveRequest = {
  datasetId: string;
  xColumn: number | string;
  yColumn: number | string;
  inputId: string;
  outputName?: string;
  xUnit?: string;
  yUnit?: string;
  maxKnots?: number;
  at?: Point;
};

export type CsvCurveResult = {
  page: Page;
  regionId: string;
  outputName: string;
  equationText: string;
  knotCount: number;
  xRange: [number, number];
  yRange: [number, number];
};

function parseNum(raw: string): number | null {
  const s = raw.trim().replace(/,/g, "");
  if (!s) return null;
  const m = s.match(/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function extractUnitFromHeader(header: string): string {
  const m = header.match(/\(([^()]+)\)\s*$/);
  return m ? m[1].trim() : "";
}

function sanitizeIdent(raw: string, fallback: string): string {
  const base = raw
    .replace(/\([^()]*\)/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^[^A-Za-z]+|_+$/g, "")
    .toLowerCase()
    .slice(0, 28);
  return base || fallback;
}

/** Endpoint-preserving Douglas-Peucker decimation down to at most `maxKnots` points. */
function decimateKnots(
  pts: readonly [number, number][],
  maxKnots: number,
): [number, number][] {
  if (pts.length <= maxKnots) return [...pts];
  const xSpan = Math.max(1e-12, pts[pts.length - 1][0] - pts[0][0]);
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const [, y] of pts) {
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  const ySpan = Math.max(1e-12, yMax - yMin);

  // Greedy max-deviation insertion starting from [0, n-1]
  const keep = new Set<number>([0, pts.length - 1]);
  while (keep.size < maxKnots) {
    const sortedIdx = [...keep].sort((a, b) => a - b);
    let bestIdx = -1;
    let bestErr = -1;
    for (let s = 0; s < sortedIdx.length - 1; s++) {
      const i0 = sortedIdx[s];
      const i1 = sortedIdx[s + 1];
      const [x0, y0] = pts[i0];
      const [x1, y1] = pts[i1];
      for (let i = i0 + 1; i < i1; i++) {
        const [x, y] = pts[i];
        const t = (x - x0) / Math.max(1e-12, x1 - x0);
        const yInterp = y0 + t * (y1 - y0);
        const err = Math.abs(y - yInterp) / ySpan + 1e-6 * ((x - x0) / xSpan);
        if (err > bestErr) {
          bestErr = err;
          bestIdx = i;
        }
      }
    }
    if (bestIdx === -1) break;
    keep.add(bestIdx);
  }
  return [...keep].sort((a, b) => a - b).map((i) => pts[i]);
}

function fmtKnot(n: number): string {
  if (Object.is(n, -0) || Math.abs(n) < 1e-14) return "0";
  return Number(n.toPrecision(6)).toString();
}

function formatWithUnit(n: number, unit: string): string {
  const s = fmtKnot(n);
  if (!unit || unit === "1") return s;
  return /[*\/]/.test(unit) ? `${s} (${unit})` : `${s} ${unit}`;
}

export function planCsvInterpCurve(
  page: Page,
  req: CsvCurveRequest,
): CsvCurveResult {
  const dataset = page.regions.find((r) => r.id === req.datasetId);
  if (!dataset?.data)
    throw Error("Choose an imported CSV table to build an interp() curve.");
  const table = readCsv(dataset.data);
  const colIndex = (col: number | string) => {
    if (typeof col === "number") {
      if (!Number.isInteger(col) || col < 0 || col >= table.headers.length)
        throw Error(`Column index ${col} is out of range.`);
      return col;
    }
    const lower = col.trim().toLowerCase();
    const idx = table.headers.findIndex(
      (h) => h.trim().toLowerCase() === lower,
    );
    if (idx === -1)
      throw Error(`Column "${col}" not found in ${dataset.data!.name}.`);
    return idx;
  };
  const xi = colIndex(req.xColumn);
  const yi = colIndex(req.yColumn);
  if (xi === yi) throw Error("Choose two distinct X and Y columns.");

  const p = project(page);
  const inputStmt = p.statements.get(req.inputId);
  const inputQty = responseQuantity(p, req.inputId);
  if (!inputStmt || inputStmt.anonymous || !inputQty) {
    throw Error(
      "Choose a resolved named worksheet variable as the curve input.",
    );
  }

  // Extract, sort, and deduplicate numeric (x, y) pairs
  const rawPairs: [number, number][] = [];
  for (const row of table.rows) {
    const xv = parseNum(row[xi] ?? "");
    const yv = parseNum(row[yi] ?? "");
    if (xv !== null && yv !== null) rawPairs.push([xv, yv]);
  }
  if (rawPairs.length < 2)
    throw Error("CSV columns need at least 2 numeric (x, y) data rows.");
  rawPairs.sort((a, b) => a[0] - b[0]);

  const deduped: [number, number][] = [];
  for (const [x, y] of rawPairs) {
    const last = deduped[deduped.length - 1];
    if (last && Math.abs(x - last[0]) <= 1e-12) {
      last[1] = (last[1] + y) / 2;
    } else {
      deduped.push([x, y]);
    }
  }
  if (deduped.length < 2)
    throw Error("CSV X column needs at least 2 distinct values.");

  const maxKnots = Math.max(2, Math.min(16, Math.round(req.maxKnots ?? 12)));
  const knots = decimateKnots(deduped, maxKnots);

  // Determine units: honor explicit request -> CSV header unit -> input variable unit
  const inputUnitInfo = worksheetInputUnit(inputStmt, inputQty);
  const headerXUnit = extractUnitFromHeader(table.headers[xi]);
  const xUnit =
    req.xUnit?.trim() ??
    (headerXUnit ||
      (inputUnitInfo.label && inputUnitInfo.label !== "1"
        ? inputUnitInfo.label
        : ""));
  const yUnit = req.yUnit?.trim() ?? extractUnitFromHeader(table.headers[yi]);

  // Choose collision-free output variable name
  const usedNames = new Set<string>(Object.keys(p.sources));
  for (const st of p.statements.values()) usedNames.add(st.name);
  const baseName = req.outputName?.trim()
    ? sanitizeIdent(req.outputName, "curve_y")
    : sanitizeIdent(`${table.headers[yi]}_curve`, "curve_y");
  let outputName = baseName;
  let suffix = 2;
  while (usedNames.has(outputName)) outputName = `${baseName}_${suffix++}`;

  const knotArgs = knots
    .map(([x, y]) => `${formatWithUnit(x, xUnit)}, ${formatWithUnit(y, yUnit)}`)
    .join(", ");
  const equationText = `${outputName} = interp(${inputStmt.name}, ${knotArgs})`;

  const next = structuredClone(page);
  const regionId = `r-${crypto.randomUUID()}`;
  const pos = positions(next);
  const dsPos = pos[dataset.id] ?? { x: 40, y: 120 };
  const anchor =
    req.at ??
    freeRegionPosition(
      { x: dsPos.x, y: dsPos.y + 340 },
      76,
      next.regions
        .filter((r) => pos[r.id])
        .map((r) => ({
          x: pos[r.id].x,
          y: pos[r.id].y,
          width: r.liveView ? r.liveView.width : 580,
          height: r.liveView ? r.liveView.height : r.data ? 320 : 72,
        })),
    );
  next.regions.push({
    id: regionId,
    text: equationText,
    mathVersion: 3,
    ...(yUnit && yUnit !== "1" ? { displayUnit: yUnit } : {}),
  });
  next.layout[regionId] = anchor;

  const after = project(next);
  const err = after.errors.get(regionId);
  if (err) {
    throw Error(`Generated interp() curve could not evaluate: ${err}`);
  }

  let yMin = Infinity;
  let yMax = -Infinity;
  for (const [, y] of knots) {
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }

  return {
    page: next,
    regionId,
    outputName,
    equationText,
    knotCount: knots.length,
    xRange: [knots[0][0], knots[knots.length - 1][0]],
    yRange: [yMin, yMax],
  };
}
