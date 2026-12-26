/** Shared numerical, matrix, QMC/PRNG, Pareto, formatting, and display-unit helpers
 * used across Manifold's solver stack (acausalSolver, conservationPorts, multiFidelity,
 * bayesianAssimilation, jointSolver, sizingClosure, causalLevers, catalogSynthesizer,
 * unifiedStudy, and UI renderers). */
import { same, unitLabel, type Quantity } from "../notebook/math.ts";
import { measurementUnit } from "./dataSources.ts";
import type { Page } from "./document.ts";
import { responseQuantity } from "./responsePlot.ts";
import type { Projection } from "./worksheetProjection.ts";

/** First 16 prime bases for Halton quasi-Monte Carlo sequences. */
export const PRIMES = [
  2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53,
] as const;

/** Solve N×N linear system `A * x = b` via Gauss-Jordan elimination with partial pivoting.
 * Returns `null` if the system is singular (pivot < `pivotEps`) or yields non-finite values. */
export function solveLinearSystem(
  A: readonly (readonly number[])[],
  b: readonly number[],
  pivotEps = 1e-14,
): number[] | null {
  const n = b.length;
  if (n === 0) return [];
  if (A.length !== n || A.some((row) => row.length !== n)) return null;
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
    if (maxAbs < pivotEps || !Number.isFinite(maxAbs)) return null;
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
  const sol = M.map((row) => row[n]);
  return sol.every((v) => Number.isFinite(v)) ? sol : null;
}

/** Solve Tikhonov-regularized normal equations `(J^T J + mu * I) x = J^T rhs (+ rhsBias)`.
 * When `damping` is omitted, uses adaptive ridge damping `1e-6 * max(1, ||J||_F^2)`. */
export function solveDampedLinearSystem(
  J: readonly (readonly number[])[],
  rhs: readonly number[],
  damping?: number,
  rhsBias?: readonly number[],
  pivotEps = 1e-14,
): number[] | null {
  const m = J.length;
  if (m === 0) return [];
  const n = J[0].length;
  if (n === 0) return [];
  if (
    rhs.length !== m ||
    J.some((row) => row.length !== n) ||
    (rhsBias !== undefined && rhsBias.length !== n)
  )
    return null;
  const JTJ: number[][] = Array.from({ length: n }, () =>
    new Array<number>(n).fill(0),
  );
  const normalRhs = new Array<number>(n).fill(0);
  let frobSq = 0;
  for (let i = 0; i < n; i++) {
    let sumRhs = rhsBias ? rhsBias[i] : 0;
    for (let k = 0; k < m; k++) {
      const jki = J[k][i];
      sumRhs += jki * rhs[k];
      frobSq += jki * jki;
    }
    normalRhs[i] = sumRhs;
    for (let j = i; j < n; j++) {
      let sum = 0;
      for (let k = 0; k < m; k++) sum += J[k][i] * J[k][j];
      JTJ[i][j] = sum;
      JTJ[j][i] = sum;
    }
  }
  const mu = damping ?? 1e-6 * Math.max(1, frobSq);
  for (let i = 0; i < n; i++) JTJ[i][i] += mu;
  return solveLinearSystem(JTJ, normalRhs, pivotEps);
}

/** Invert an N×N matrix via single-pass Gauss-Jordan elimination with partial pivoting.
 * Returns `null` if the matrix is singular (pivot < `pivotEps`) or yields non-finite values. */
export function invertMatrix(
  A: readonly (readonly number[])[],
  pivotEps = 1e-14,
): number[][] | null {
  const n = A.length;
  if (n === 0) return [];
  if (A.some((row) => row.length !== n)) return null;
  const M: number[][] = A.map((row, i) => {
    const aug = new Array<number>(2 * n).fill(0);
    for (let j = 0; j < n; j++) aug[j] = row[j];
    aug[n + i] = 1;
    return aug;
  });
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
    if (maxAbs < pivotEps || !Number.isFinite(maxAbs)) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = M[col][col];
    for (let c = col; c < 2 * n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-16) continue;
      for (let c = col; c < 2 * n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  const inv: number[][] = new Array(n);
  for (let i = 0; i < n; i++) {
    const row = M[i].slice(n);
    if (!row.every((v) => Number.isFinite(v))) return null;
    inv[i] = row;
  }
  return inv;
}

/** Clamp a scalar value into `[lo, hi]`. */
export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Squared Euclidean norm `sum_i v_i^2`. */
export function vectorNormSq(v: readonly number[]): number {
  let sumSq = 0;
  for (let i = 0; i < v.length; i++) sumSq += v[i] * v[i];
  return sumSq;
}

/** Euclidean L2 norm `||v||_2`. */
export function vectorNorm(v: readonly number[]): number {
  return Math.sqrt(vectorNormSq(v));
}

/** Runtime type guard identifying a Manifold `Quantity` object. */
export function isQuantityValue(value: unknown): value is Quantity {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "value" in value &&
    typeof value.value === "number" &&
    "dimension" in value &&
    Array.isArray(value.dimension) &&
    value.dimension.length >= 4
  );
}

/** Format a numeric scalar compactly for summaries, tables, and chart labels. */
export function formatCompactNumber(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) < 1e-12) return "0";
  const abs = Math.abs(n);
  if (abs >= 1000) return n.toFixed(0);
  if (abs >= 100) return n.toFixed(1);
  if (abs >= 10) return n.toFixed(2);
  return Number(n.toPrecision(3)).toString();
}

/** Van der Corput radical inverse in base `base` for Halton quasi-random sequences. */
export function haltonValue(index: number, base: number): number {
  let f = 1;
  let r = 0;
  let n = index;
  while (n > 0) {
    f /= base;
    r += f * (n % base);
    n = Math.floor(n / base);
  }
  return r;
}

/** Deterministic Mulberry32 PRNG returning numbers in [0, 1). */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller transform drawing one standard normal N(0, 1) variate from a uniform [0, 1) RNG. */
export function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Exact O(N log N) 2D sweep-line Pareto frontier extraction.
 * Returns indices into `items` in sorted non-dominated order (best `getA` first,
 * breaking ties by best `getB`). Equal-objective ties are preserved as mutually non-dominated. */
export function paretoIndices2D<T>(
  items: readonly T[],
  getA: (item: T) => number,
  modeA: "min" | "max",
  getB: (item: T) => number,
  modeB: "min" | "max",
  eps = 1e-9,
): Set<number> {
  const signA = modeA === "min" ? 1 : -1;
  const signB = modeB === "min" ? 1 : -1;
  const entries: { index: number; a: number; b: number }[] = [];
  for (let index = 0; index < items.length; index++) {
    const a = signA * getA(items[index]);
    const b = signB * getB(items[index]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      entries.push({ index, a, b });
    }
  }
  entries.sort((x, y) => x.a - y.a || x.b - y.b);

  const result = new Set<number>();
  const kept: (typeof entries)[number][] = [];
  let farHead = 0;
  let minPastB = Infinity;
  let minAllB = Infinity;
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    // Points with a < cur.a - eps strictly dominate cur in `a`, so any such point with b <= cur.b dominates cur.
    while (farHead < kept.length && kept[farHead].a < cur.a - eps) {
      if (kept[farHead].b < minPastB) minPastB = kept[farHead].b;
      farHead++;
    }
    const dominated = minPastB <= cur.b || minAllB < cur.b - eps;
    if (!dominated) {
      result.add(cur.index);
      kept.push(cur);
      if (cur.b < minAllB) minAllB = cur.b;
    }
  }
  return result;
}

/** Resolve display name, unit label, and SI-to-display converter for a worksheet quantity. */
export function displayQuantityMeta(
  page: Page,
  projection: Projection,
  id: string,
): { name: string; unit: string; toDisp: (v: number) => number } {
  const st = projection.statements.get(id);
  const q = responseQuantity(projection, id);
  const region = page.regions.find((r) => r.id === id);
  const name = st?.name || region?.label || id;
  if (!q) return { name, unit: "", toDisp: (v) => v };
  const raw = region?.displayUnit?.trim();
  if (raw) {
    try {
      const u = measurementUnit(raw);
      if (same(u.dimension, q.dimension) && !!u.absolute === !!q.absolute) {
        const scale = u.absolute ? 1 : u.value;
        const offset = u.absolute ? 273.15 : 0;
        return {
          name,
          unit: raw === "degC" ? "°C" : raw,
          toDisp: (v) => (v - offset) / scale,
        };
      }
    } catch {
      /* fall through to canonical SI unit */
    }
  }
  const ul = q.absolute ? "K" : unitLabel(q);
  return { name, unit: ul === "1" ? "" : ul, toDisp: (v) => v };
}
