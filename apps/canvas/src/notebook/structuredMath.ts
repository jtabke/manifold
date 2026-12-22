/** Units-aware Complex, Vector, and Matrix engineering mathematics engine.
 * Preserves Manifold's exact SI dimensional invariants, finiteness checks,
 * and deep immutability without mutating or extending v1/v2/v3 scalar math. */
import { same, type Dimension, type Quantity } from "./math.ts";
import { canonicalUnit, scientificQuantity } from "./scientific.ts";
import { solveLinearSystem } from "../regions/solverMath.ts";

export const MAX_STRUCTURED_DIM = 64;

const scalarDimension: Dimension = Object.freeze<Dimension>([0, 0, 0, 0]);
const radDimension: Dimension = Object.freeze<Dimension>([
  0, 0, 0, 0, 0, 0, 0, 1,
]);
const ohmDimension: Dimension = Object.freeze<Dimension>([1, 2, -3, 0, -2]);
const inductanceDimension: Dimension = Object.freeze<Dimension>([
  1, 2, -2, 0, -2,
]);
const capacitanceDimension: Dimension = Object.freeze<Dimension>([
  -1, -2, 4, 0, 2,
]);
const hzDimension: Dimension = Object.freeze<Dimension>([0, 0, -1, 0]);
const radPerSDimension: Dimension = Object.freeze<Dimension>([
  0, 0, -1, 0, 0, 0, 0, 1,
]);

export type ComplexQuantity = Readonly<{
  kind: "complex";
  re: number;
  im: number;
  dimension: Dimension;
}>;

export type BodePoint = Readonly<{
  freqHz: number;
  magnitude: number;
  magnitudeDb: number;
  phaseDeg: number;
  complex: ComplexQuantity;
}>;

export type VectorQuantity = Readonly<{
  kind: "vector";
  values: readonly number[];
  dimension: Dimension;
}>;

export type MatrixQuantity = Readonly<{
  kind: "matrix";
  rows: number;
  cols: number;
  values: readonly (readonly number[])[];
  dimension: Dimension;
}>;

function checkFinite(value: number, label = "Value"): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    throw Error(`${label} must be a finite real number.`);
  return value;
}

function normalizeDimension(raw: readonly number[]): Dimension {
  const out = new Array<number>(Math.max(4, raw.length));
  for (let i = 0; i < out.length; i++) {
    const v = raw[i] ?? 0;
    out[i] = Math.abs(v) < 1e-12 ? 0 : v;
  }
  while (out.length > 4 && out[out.length - 1] === 0) out.pop();
  return Object.freeze([
    out[0] ?? 0,
    out[1] ?? 0,
    out[2] ?? 0,
    out[3] ?? 0,
    ...out.slice(4),
  ] as Dimension);
}

function addDimensions(
  a: Dimension,
  b: Dimension,
  sign: 1 | -1 = 1,
): Dimension {
  const raw = new Array<number>(8);
  for (let i = 0; i < 8; i++) raw[i] = (a[i] ?? 0) + sign * (b[i] ?? 0);
  return normalizeDimension(raw);
}

function scaleDimension(a: Dimension, factor: number): Dimension {
  if (factor === 0) return scalarDimension;
  const raw = new Array<number>(8);
  for (let i = 0; i < 8; i++) raw[i] = (a[i] ?? 0) * factor;
  return normalizeDimension(raw);
}

function resolveUnit(unit?: string): { scale: number; dimension: Dimension } {
  if (unit === undefined || unit === "" || unit === "1")
    return { scale: 1, dimension: scalarDimension };
  const trimmed = unit.trim();
  if (trimmed === "" || trimmed === "1")
    return { scale: 1, dimension: scalarDimension };
  if (trimmed === "F") return { scale: 1, dimension: capacitanceDimension };
  if (trimmed === "H") return { scale: 1, dimension: inductanceDimension };
  if (trimmed === "Ω") return { scale: 1, dimension: ohmDimension };
  const q = scientificQuantity(1, trimmed);
  if (q.absolute)
    throw Error(
      "Use temperature differences in K for structured quantities, not absolute Celsius or Fahrenheit.",
    );
  return {
    scale: checkFinite(q.value, `Unit scale (${trimmed})`),
    dimension: normalizeDimension(q.dimension),
  };
}

function makeQuantity(value: number, dimension: Dimension): Quantity {
  return Object.freeze({
    value: checkFinite(value, "Quantity value"),
    dimension: normalizeDimension(dimension),
  });
}

function makeComplex(
  re: number,
  im: number,
  dimension: Dimension,
): ComplexQuantity {
  return Object.freeze({
    kind: "complex" as const,
    re: checkFinite(re, "Real part"),
    im: checkFinite(im, "Imaginary part"),
    dimension: normalizeDimension(dimension),
  });
}

function makeVector(
  values: readonly number[],
  dimension: Dimension,
): VectorQuantity {
  const copy = values.map((v, i) => checkFinite(v, `Vector entry [${i}]`));
  return Object.freeze({
    kind: "vector" as const,
    values: Object.freeze(copy),
    dimension: normalizeDimension(dimension),
  });
}

function makeMatrix(
  rows: number,
  cols: number,
  values: readonly (readonly number[])[],
  dimension: Dimension,
): MatrixQuantity {
  const frozenRows = values.map((row, r) =>
    Object.freeze(
      row.map((v, c) => checkFinite(v, `Matrix entry [${r}, ${c}]`)),
    ),
  );
  return Object.freeze({
    kind: "matrix" as const,
    rows,
    cols,
    values: Object.freeze(frozenRows),
    dimension: normalizeDimension(dimension),
  });
}

function requireMatchingDimensions(
  a: Dimension,
  b: Dimension,
  op: string,
): void {
  if (!same(a, b))
    throw Error(
      `Units do not match in ${op}: ${canonicalUnit(a)} vs ${canonicalUnit(b)}.`,
    );
}

// ============================================================================
// 1. Units-Aware Complex Physical Quantities
// ============================================================================

export function complexQuantity(
  re: number,
  im: number,
  unit?: string,
): ComplexQuantity {
  checkFinite(re, "Real part");
  checkFinite(im, "Imaginary part");
  const { scale, dimension } = resolveUnit(unit);
  return makeComplex(re * scale, im * scale, dimension);
}

export function polarQuantity(
  mag: number,
  angleRad: number,
  unit?: string,
): ComplexQuantity {
  checkFinite(mag, "Magnitude");
  checkFinite(angleRad, "Phase angle");
  const { scale, dimension } = resolveUnit(unit);
  const scaledMag = checkFinite(mag * scale, "Scaled magnitude");
  return makeComplex(
    scaledMag * Math.cos(angleRad),
    scaledMag * Math.sin(angleRad),
    dimension,
  );
}

export function fromRealQuantity(q: Quantity): ComplexQuantity {
  if (q.absolute)
    throw Error(
      "Use temperature differences in K for complex quantities, not absolute Celsius temperatures.",
    );
  return makeComplex(q.value, 0, q.dimension);
}

export function cadd(a: ComplexQuantity, b: ComplexQuantity): ComplexQuantity {
  requireMatchingDimensions(a.dimension, b.dimension, "cadd");
  return makeComplex(a.re + b.re, a.im + b.im, a.dimension);
}

export function csub(a: ComplexQuantity, b: ComplexQuantity): ComplexQuantity {
  requireMatchingDimensions(a.dimension, b.dimension, "csub");
  return makeComplex(a.re - b.re, a.im - b.im, a.dimension);
}

export function cmul(a: ComplexQuantity, b: ComplexQuantity): ComplexQuantity {
  const re = a.re * b.re - a.im * b.im;
  const im = a.re * b.im + a.im * b.re;
  return makeComplex(re, im, addDimensions(a.dimension, b.dimension, 1));
}

export function cdiv(a: ComplexQuantity, b: ComplexQuantity): ComplexQuantity {
  if (b.re === 0 && b.im === 0)
    throw Error("Division by zero in complex quotient.");
  // Smith's formula prevents unnecessary overflow/underflow for extreme SI magnitudes.
  let re: number;
  let im: number;
  if (Math.abs(b.re) >= Math.abs(b.im)) {
    const r = b.im / b.re;
    const denom = b.re + b.im * r;
    re = (a.re + a.im * r) / denom;
    im = (a.im - a.re * r) / denom;
  } else {
    const r = b.re / b.im;
    const denom = b.im + b.re * r;
    re = (a.re * r + a.im) / denom;
    im = (a.im * r - a.re) / denom;
  }
  return makeComplex(re, im, addDimensions(a.dimension, b.dimension, -1));
}

export function cneg(a: ComplexQuantity): ComplexQuantity {
  return makeComplex(-a.re, -a.im, a.dimension);
}

export function cconj(a: ComplexQuantity): ComplexQuantity {
  return makeComplex(a.re, -a.im, a.dimension);
}

export function cabs(a: ComplexQuantity): Quantity {
  return makeQuantity(Math.hypot(a.re, a.im), a.dimension);
}

export function carg(a: ComplexQuantity): Quantity {
  checkFinite(a.re, "Real part");
  checkFinite(a.im, "Imaginary part");
  if (a.re === 0 && a.im === 0)
    throw Error("Phase angle is undefined for a zero complex quantity.");
  return makeQuantity(Math.atan2(a.im, a.re), radDimension);
}

export function cpow(z: ComplexQuantity, integerExp: number): ComplexQuantity {
  if (!Number.isInteger(integerExp) || Math.abs(integerExp) > 64)
    throw Error("Complex power exponent must be an integer within [-64, 64].");
  const one = makeComplex(1, 0, scalarDimension);
  if (integerExp === 0) return one;
  const negative = integerExp < 0;
  let exp = Math.abs(integerExp);
  let base = z;
  let result = one;
  while (exp > 0) {
    if ((exp & 1) === 1) result = cmul(result, base);
    exp >>= 1;
    if (exp > 0) base = cmul(base, base);
  }
  return negative ? cdiv(one, result) : result;
}

export function cparallel(
  z1: ComplexQuantity,
  z2: ComplexQuantity,
): ComplexQuantity {
  requireMatchingDimensions(z1.dimension, z2.dimension, "cparallel");
  const z1Zero = z1.re === 0 && z1.im === 0;
  const z2Zero = z2.re === 0 && z2.im === 0;
  if (z1Zero && z2Zero) return makeComplex(0, 0, z1.dimension);
  if (z1Zero || z2Zero) return makeComplex(0, 0, z1.dimension);
  const sum = cadd(z1, z2);
  if (sum.re === 0 && sum.im === 0)
    throw Error(
      "Parallel combination is singular (zero sum / lossless parallel resonance).",
    );
  return cdiv(cmul(z1, z2), sum);
}

function angularFrequencyRadPerS(freq: Quantity): number {
  if (freq.absolute)
    throw Error("Frequency cannot be an absolute temperature.");
  const val = checkFinite(freq.value, "Frequency");
  if (val < 0) throw Error("Frequency must be non-negative.");
  if (same(freq.dimension, hzDimension)) return checkFinite(2 * Math.PI * val);
  if (same(freq.dimension, radPerSDimension)) return val;
  throw Error(
    `Frequency must have units of Hz (1/s) or rad/s, got ${canonicalUnit(freq.dimension)}.`,
  );
}

export function impedanceR(R: Quantity): ComplexQuantity {
  if (R.absolute) throw Error("Resistance cannot be an absolute temperature.");
  requireMatchingDimensions(R.dimension, ohmDimension, "impedanceR");
  return makeComplex(R.value, 0, ohmDimension);
}

export function impedanceL(
  L: Quantity,
  freqHzOrRadPerS: Quantity,
): ComplexQuantity {
  if (L.absolute) throw Error("Inductance cannot be an absolute temperature.");
  requireMatchingDimensions(L.dimension, inductanceDimension, "impedanceL");
  const omega = angularFrequencyRadPerS(freqHzOrRadPerS);
  return makeComplex(
    0,
    omega * checkFinite(L.value, "Inductance"),
    ohmDimension,
  );
}

export function impedanceC(
  C: Quantity,
  freqHzOrRadPerS: Quantity,
): ComplexQuantity {
  if (C.absolute) throw Error("Capacitance cannot be an absolute temperature.");
  requireMatchingDimensions(C.dimension, capacitanceDimension, "impedanceC");
  const omega = angularFrequencyRadPerS(freqHzOrRadPerS);
  const cVal = checkFinite(C.value, "Capacitance");
  if (omega === 0 || cVal === 0)
    throw Error(
      "Capacitive impedance is infinite at zero frequency or zero capacitance.",
    );
  return makeComplex(0, -1 / (omega * cVal), ohmDimension);
}

/** Evaluate continuous-time transfer function H(s) = N(s) / D(s) at s = j·2π·f.
 * `numCoeffs` and `denCoeffs` follow descending powers of `s` (MATLAB/SciPy convention):
 * `[c_n, c_{n-1}, ..., c_0]` represents `c_n s^n + ... + c_0`. */
export function bodeResponse(
  numCoeffs: readonly number[],
  denCoeffs: readonly number[],
  freqHz: number | Quantity,
): BodePoint {
  if (
    !Array.isArray(numCoeffs) ||
    numCoeffs.length < 1 ||
    numCoeffs.length > MAX_STRUCTURED_DIM
  )
    throw Error(
      `Numerator polynomial needs 1 to ${MAX_STRUCTURED_DIM} finite coefficients.`,
    );
  if (
    !Array.isArray(denCoeffs) ||
    denCoeffs.length < 1 ||
    denCoeffs.length > MAX_STRUCTURED_DIM
  )
    throw Error(
      `Denominator polynomial needs 1 to ${MAX_STRUCTURED_DIM} finite coefficients.`,
    );
  let omega: number;
  let fHz: number;
  if (typeof freqHz === "number") {
    fHz = checkFinite(freqHz, "Frequency (Hz)");
    if (fHz < 0) throw Error("Frequency must be non-negative.");
    omega = checkFinite(2 * Math.PI * fHz, "Angular frequency");
  } else {
    omega = angularFrequencyRadPerS(freqHz);
    fHz = omega / (2 * Math.PI);
  }

  const s = makeComplex(0, omega, scalarDimension);
  let num = makeComplex(0, 0, scalarDimension);
  for (let i = 0; i < numCoeffs.length; i++) {
    const c = checkFinite(numCoeffs[i], `Numerator coeff [${i}]`);
    num = cadd(cmul(num, s), makeComplex(c, 0, scalarDimension));
  }
  let den = makeComplex(0, 0, scalarDimension);
  for (let i = 0; i < denCoeffs.length; i++) {
    const c = checkFinite(denCoeffs[i], `Denominator coeff [${i}]`);
    den = cadd(cmul(den, s), makeComplex(c, 0, scalarDimension));
  }
  if (den.re === 0 && den.im === 0)
    throw Error("Transfer function has a pole at this frequency (D(jω) = 0).");

  const complex = cdiv(num, den);
  const magnitude = Math.hypot(complex.re, complex.im);
  const magnitudeDb = magnitude > 0 ? 20 * Math.log10(magnitude) : -Infinity;
  const phaseDeg = (Math.atan2(complex.im, complex.re) * 180) / Math.PI;
  return Object.freeze({
    freqHz: fHz,
    magnitude,
    magnitudeDb,
    phaseDeg,
    complex,
  });
}

// ============================================================================
// 2. Units-Aware Vector & Matrix Physical Quantities
// ============================================================================

export function vectorQuantity(
  values: readonly number[],
  unit?: string,
): VectorQuantity {
  if (
    !Array.isArray(values) ||
    values.length < 1 ||
    values.length > MAX_STRUCTURED_DIM
  )
    throw Error(`Vector length must be between 1 and ${MAX_STRUCTURED_DIM}.`);
  const { scale, dimension } = resolveUnit(unit);
  return makeVector(
    values.map((v, i) => checkFinite(v, `Vector entry [${i}]`) * scale),
    dimension,
  );
}

export function matrixQuantity(
  rows: readonly (readonly number[])[],
  unit?: string,
): MatrixQuantity {
  if (
    !Array.isArray(rows) ||
    rows.length < 1 ||
    rows.length > MAX_STRUCTURED_DIM
  )
    throw Error(
      `Matrix row count must be between 1 and ${MAX_STRUCTURED_DIM}.`,
    );
  const firstRow = rows[0];
  if (
    !Array.isArray(firstRow) ||
    firstRow.length < 1 ||
    firstRow.length > MAX_STRUCTURED_DIM
  )
    throw Error(
      `Matrix column count must be between 1 and ${MAX_STRUCTURED_DIM}.`,
    );
  const cols = firstRow.length;
  for (let r = 0; r < rows.length; r++) {
    if (!Array.isArray(rows[r]) || rows[r].length !== cols)
      throw Error("Matrix rows must all have the same length (rectangular).");
  }
  const { scale, dimension } = resolveUnit(unit);
  const scaled = rows.map((row, r) =>
    row.map(
      (v: number, c: number) =>
        checkFinite(v, `Matrix entry [${r}, ${c}]`) * scale,
    ),
  );
  return makeMatrix(rows.length, cols, scaled, dimension);
}

export function vadd(a: VectorQuantity, b: VectorQuantity): VectorQuantity {
  if (a.values.length !== b.values.length)
    throw Error(
      `Vector length mismatch in vadd: ${a.values.length} vs ${b.values.length}.`,
    );
  requireMatchingDimensions(a.dimension, b.dimension, "vadd");
  return makeVector(
    a.values.map((v, i) => v + b.values[i]),
    a.dimension,
  );
}

export function vsub(a: VectorQuantity, b: VectorQuantity): VectorQuantity {
  if (a.values.length !== b.values.length)
    throw Error(
      `Vector length mismatch in vsub: ${a.values.length} vs ${b.values.length}.`,
    );
  requireMatchingDimensions(a.dimension, b.dimension, "vsub");
  return makeVector(
    a.values.map((v, i) => v - b.values[i]),
    a.dimension,
  );
}

function isVectorQuantity(x: unknown): x is VectorQuantity {
  return (
    typeof x === "object" &&
    x !== null &&
    (x as { kind?: unknown }).kind === "vector"
  );
}

function isMatrixQuantity(x: unknown): x is MatrixQuantity {
  return (
    typeof x === "object" &&
    x !== null &&
    (x as { kind?: unknown }).kind === "matrix"
  );
}

function extractScalar(s: number | Quantity): {
  value: number;
  dimension: Dimension;
} {
  if (typeof s === "number")
    return { value: checkFinite(s, "Scalar"), dimension: scalarDimension };
  if (s.absolute)
    throw Error(
      "Use temperature differences in K when scaling structured quantities, not absolute Celsius temperatures.",
    );
  return {
    value: checkFinite(s.value, "Scalar quantity"),
    dimension: normalizeDimension(s.dimension),
  };
}

export function vscale(
  v: VectorQuantity,
  scalar: number | Quantity,
): VectorQuantity;
export function vscale(
  scalar: number | Quantity,
  v: VectorQuantity,
): VectorQuantity;
export function vscale(
  first: VectorQuantity | number | Quantity,
  second: VectorQuantity | number | Quantity,
): VectorQuantity {
  const vec = isVectorQuantity(first) ? first : (second as VectorQuantity);
  const rawScalar = isVectorQuantity(first)
    ? (second as number | Quantity)
    : (first as number | Quantity);
  const { value, dimension } = extractScalar(rawScalar);
  return makeVector(
    vec.values.map((x) => x * value),
    addDimensions(vec.dimension, dimension, 1),
  );
}

export function vdot(a: VectorQuantity, b: VectorQuantity): Quantity {
  if (a.values.length !== b.values.length)
    throw Error(
      `Vector length mismatch in vdot: ${a.values.length} vs ${b.values.length}.`,
    );
  let sum = 0;
  for (let i = 0; i < a.values.length; i++) sum += a.values[i] * b.values[i];
  return makeQuantity(sum, addDimensions(a.dimension, b.dimension, 1));
}

export function vcross(a: VectorQuantity, b: VectorQuantity): VectorQuantity {
  if (a.values.length !== 3 || b.values.length !== 3)
    throw Error("Cross product is only defined for 3D vectors.");
  const [ax, ay, az] = a.values;
  const [bx, by, bz] = b.values;
  return makeVector(
    [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx],
    addDimensions(a.dimension, b.dimension, 1),
  );
}

export function vnorm(v: VectorQuantity): Quantity {
  return makeQuantity(Math.hypot(...v.values), v.dimension);
}

export function vunit(v: VectorQuantity): VectorQuantity {
  const n = Math.hypot(...v.values);
  if (n === 0 || !Number.isFinite(n))
    throw Error("Cannot normalize a zero or non-finite vector.");
  return makeVector(
    v.values.map((x) => x / n),
    scalarDimension,
  );
}

export function madd(a: MatrixQuantity, b: MatrixQuantity): MatrixQuantity {
  if (a.rows !== b.rows || a.cols !== b.cols)
    throw Error(
      `Matrix shape mismatch in madd: ${a.rows}x${a.cols} vs ${b.rows}x${b.cols}.`,
    );
  requireMatchingDimensions(a.dimension, b.dimension, "madd");
  const out = a.values.map((row, r) => row.map((v, c) => v + b.values[r][c]));
  return makeMatrix(a.rows, a.cols, out, a.dimension);
}

export function msub(a: MatrixQuantity, b: MatrixQuantity): MatrixQuantity {
  if (a.rows !== b.rows || a.cols !== b.cols)
    throw Error(
      `Matrix shape mismatch in msub: ${a.rows}x${a.cols} vs ${b.rows}x${b.cols}.`,
    );
  requireMatchingDimensions(a.dimension, b.dimension, "msub");
  const out = a.values.map((row, r) => row.map((v, c) => v - b.values[r][c]));
  return makeMatrix(a.rows, a.cols, out, a.dimension);
}

export function mscale(
  m: MatrixQuantity,
  scalar: number | Quantity,
): MatrixQuantity;
export function mscale(
  scalar: number | Quantity,
  m: MatrixQuantity,
): MatrixQuantity;
export function mscale(
  first: MatrixQuantity | number | Quantity,
  second: MatrixQuantity | number | Quantity,
): MatrixQuantity {
  const mat = isMatrixQuantity(first) ? first : (second as MatrixQuantity);
  const rawScalar = isMatrixQuantity(first)
    ? (second as number | Quantity)
    : (first as number | Quantity);
  const { value, dimension } = extractScalar(rawScalar);
  const out = mat.values.map((row) => row.map((x) => x * value));
  return makeMatrix(
    mat.rows,
    mat.cols,
    out,
    addDimensions(mat.dimension, dimension, 1),
  );
}

export function mtranspose(a: MatrixQuantity): MatrixQuantity {
  const out: number[][] = Array.from({ length: a.cols }, (_, c) =>
    Array.from({ length: a.rows }, (_, r) => a.values[r][c]),
  );
  return makeMatrix(a.cols, a.rows, out, a.dimension);
}

export function mmul(a: MatrixQuantity, b: MatrixQuantity): MatrixQuantity {
  if (a.cols !== b.rows)
    throw Error(
      `Matrix inner dimensions do not match in mmul: ${a.rows}x${a.cols} * ${b.rows}x${b.cols}.`,
    );
  const out: number[][] = Array.from({ length: a.rows }, (_, r) => {
    const row = new Array<number>(b.cols);
    for (let c = 0; c < b.cols; c++) {
      let sum = 0;
      for (let k = 0; k < a.cols; k++) sum += a.values[r][k] * b.values[k][c];
      row[c] = sum;
    }
    return row;
  });
  return makeMatrix(
    a.rows,
    b.cols,
    out,
    addDimensions(a.dimension, b.dimension, 1),
  );
}

export function mvec(a: MatrixQuantity, x: VectorQuantity): VectorQuantity {
  if (a.cols !== x.values.length)
    throw Error(
      `Matrix-vector dimension mismatch in mvec: ${a.rows}x${a.cols} * ${x.values.length}.`,
    );
  const out = new Array<number>(a.rows);
  for (let r = 0; r < a.rows; r++) {
    let sum = 0;
    for (let c = 0; c < a.cols; c++) sum += a.values[r][c] * x.values[c];
    out[r] = sum;
  }
  return makeVector(out, addDimensions(a.dimension, x.dimension, 1));
}

function matrixMaxAbs(a: MatrixQuantity): number {
  let maxAbs = 0;
  for (let r = 0; r < a.rows; r++) {
    for (let c = 0; c < a.cols; c++) {
      const v = Math.abs(a.values[r][c]);
      if (v > maxAbs) maxAbs = v;
    }
  }
  return maxAbs;
}

export function mdet(a: MatrixQuantity): Quantity {
  if (a.rows !== a.cols)
    throw Error(
      `Determinant requires a square matrix, got ${a.rows}x${a.cols}.`,
    );
  const n = a.rows;
  const dim = scaleDimension(a.dimension, n);
  const scale = matrixMaxAbs(a);
  if (scale === 0) return makeQuantity(0, dim);

  // Scale entries to O(1) before LU elimination to preserve accuracy across extreme SI units.
  const M = a.values.map((row) => row.map((v) => v / scale));
  let sign = 1;
  let detScaled = 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const cand = Math.abs(M[r][col]);
      if (cand > maxAbs) {
        maxAbs = cand;
        pivot = r;
      }
    }
    if (maxAbs === 0) return makeQuantity(0, dim);
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
      sign = -sign;
    }
    const diag = M[col][col];
    detScaled *= diag;
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / diag;
      if (factor === 0) continue;
      for (let c = col + 1; c < n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  const det = sign * detScaled * Math.pow(scale, n);
  return makeQuantity(det, dim);
}

export function minv(a: MatrixQuantity): MatrixQuantity {
  if (a.rows !== a.cols)
    throw Error(
      `Matrix inverse requires a square matrix, got ${a.rows}x${a.cols}.`,
    );
  const n = a.rows;
  const scale = matrixMaxAbs(a);
  if (scale === 0) throw Error("Matrix is singular and cannot be inverted.");

  // Gauss-Jordan with partial pivoting on [A/scale | I], then rescale by 1/scale.
  const aug: number[][] = a.values.map((row, r) => [
    ...row.map((v) => v / scale),
    ...Array.from({ length: n }, (_, c) => (r === c ? 1 : 0)),
  ]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const cand = Math.abs(aug[r][col]);
      if (cand > maxAbs) {
        maxAbs = cand;
        pivot = r;
      }
    }
    if (maxAbs < 1e-14 || !Number.isFinite(maxAbs))
      throw Error(
        "Matrix is singular or ill-conditioned and cannot be inverted.",
      );
    if (pivot !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivot];
      aug[pivot] = tmp;
    }
    const diag = aug[col][col];
    for (let c = col; c < 2 * n; c++) aug[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (Math.abs(factor) < 1e-16) continue;
      for (let c = col; c < 2 * n; c++) aug[r][c] -= factor * aug[col][c];
    }
  }
  const inv = aug.map((row) => row.slice(n).map((v) => v / scale));
  return makeMatrix(n, n, inv, scaleDimension(a.dimension, -1));
}

export function mlinsolve(
  A: MatrixQuantity,
  b: VectorQuantity,
): VectorQuantity {
  if (A.rows !== A.cols)
    throw Error(
      `Linear solve requires a square coefficient matrix, got ${A.rows}x${A.cols}.`,
    );
  if (A.rows !== b.values.length)
    throw Error(
      `Linear solve dimension mismatch: ${A.rows}x${A.cols} matrix with length-${b.values.length} RHS.`,
    );
  const scale = matrixMaxAbs(A);
  if (scale === 0) throw Error("Coefficient matrix is singular in mlinsolve.");
  const aScaled = A.values.map((row) => row.map((v) => v / scale));
  const bScaled = b.values.map((v) => v / scale);
  const sol = solveLinearSystem(aScaled, bScaled);
  if (!sol)
    throw Error(
      "Coefficient matrix is singular or ill-conditioned in mlinsolve.",
    );
  return makeVector(sol, addDimensions(b.dimension, A.dimension, -1));
}
