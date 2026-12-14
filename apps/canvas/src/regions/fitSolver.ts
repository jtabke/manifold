/** Unweighted nonlinear least squares, with every trial evaluated on the
 * same observations. Only the current triangular factor is retained. */
type Predict = (x: number, parameters: readonly number[]) => number | null;
type Factor = Float64Array[];

// Reduce [Jacobian | residual] by Givens rotations as rows arrive. Reuse
// this operation to add the damping rows without forming normal equations.
function insert(r: Factor, row: Float64Array, start = 0) {
  for (let i = start; i < r.length; ++i) {
    if (!row[i]) continue;
    const a = r[i];
    const length = Math.hypot(a[i], row[i]);
    const c = a[i] / length;
    const s = row[i] / length;
    a[i] = length;
    for (let j = i + 1; j <= r.length; ++j) {
      const top = a[j],
        bottom = row[j];
      a[j] = c * top + s * bottom;
      row[j] = c * bottom - s * top;
    }
  }
}

function solveStep(r: Factor, scales: number[], damping: number) {
  const size = r.length;
  const rows = damping ? r.map((row) => row.slice()) : r;
  if (damping) {
    const row = new Float64Array(size + 1);
    for (let i = 0; i < size; i++) {
      row.fill(0);
      row[i] = Math.sqrt(damping) * (scales[i] || 1);
      insert(rows, row, i);
    }
  }
  const step = new Array<number>(size);
  for (let i = size - 1; i >= 0; --i) {
    const row = rows[i];
    let v = row[size];
    for (let j = i + 1; j < size; ++j) v -= row[j] * step[j];
    step[i] = v / row[i];
  }
  return step;
}

function finite(n: number | null): n is number {
  return n !== null && Number.isFinite(n);
}

const differenceScale = Math.cbrt(Number.EPSILON);
function gradient(
  predict: Predict,
  x: number,
  parameters: number[],
  value: number,
  row: Float64Array,
) {
  for (let j = 0; j < parameters.length; ++j) {
    const base = parameters[j];
    // A large constant term can swallow the relative perturbation,
    // especially as a fitted parameter approaches zero. Widen once
    // if the difference is within a few rounding units of the output.
    let h = (Math.abs(base) || 1) * differenceScale;
    const wider = Math.max(1, Math.abs(base)) / 256;
    for (;;) {
      const hi = base + h,
        lo = base - h;
      parameters[j] = hi;
      const right = finite(hi) ? predict(x, parameters) : null;
      parameters[j] = lo;
      const left = finite(lo) ? predict(x, parameters) : null;
      parameters[j] = base;
      if (
        h < wider &&
        value &&
        finite(right) &&
        finite(left) &&
        Math.max(Math.abs(right - value), Math.abs(left - value)) <=
          32 * Number.EPSILON * Math.abs(value)
      ) {
        h = wider;
        continue;
      }
      // A one-sided difference can still describe a valid model at a domain boundary.
      const slope =
        finite(right) && finite(left)
          ? (right - left) / (hi - lo)
          : finite(right)
            ? (right - value) / (hi - base)
            : finite(left)
              ? (value - left) / (base - lo)
              : NaN;
      if (!finite(slope)) return false;
      row[j] = slope;
      break;
    }
  }
  return true;
}

// Two-sided 95% Student critical value. Substituting t = sqrt(df) tan(theta)
// reduces the central probability to an integral of cos(theta)^(df-1).
function critical(df: number) {
  if (df >= 128) {
    // Cornish-Fisher expansion at the 97.5th normal percentile.
    const z = 1.959963984540054;
    return (
      z +
      (z ** 3 + z) / (4 * df) +
      (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2) +
      (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * df ** 3)
    );
  }
  function area(theta: number) {
    const sin = Math.sin(theta),
      cos = Math.cos(theta);
    let integral = df % 2 ? theta : sin;
    for (let k = df % 2 ? 2 : 3; k < df; k += 2)
      integral = ((k - 1) * integral + sin * cos ** (k - 1)) / k;
    return integral;
  }
  let low = 0,
    high = Math.PI / 2;
  const target = 0.95 * area(high);
  for (let i = 0; i < 50; i++) {
    const mid = (low + high) / 2;
    if (area(mid) < target) low = mid;
    else high = mid;
  }
  return Math.sqrt(df) * Math.tan((low + high) / 2);
}

function diagnostics(
  r: Factor,
  values: number[],
  norm: number,
  total: number,
  n: number,
  iterations: number,
  predict: Predict,
) {
  const df = n - values.length;
  const t = df ? critical(df) : 0;
  // For a local contrast g, Var(g) = sigma² ||R^-T g||². The curve
  // interval describes the fitted mean, excluding future observation noise.
  function standardError(g: Float64Array) {
    if (!df) return null;
    let length = 0;
    for (let i = 0; i < r.length; ++i) {
      for (let j = 0; j < i; ++j) g[i] -= r[j][i] * g[j];
      g[i] /= r[i][i];
      length = Math.hypot(length, g[i]);
    }
    const se = (norm / Math.sqrt(df)) * length;
    return finite(se) ? se : null;
  }
  function bounds(center: number, se: number | null): [number, number] | null {
    if (se === null) return null;
    const lo = center - t * se,
      hi = center + t * se;
    return finite(lo) && finite(hi) ? [lo, hi] : null;
  }
  const standardErrors = values.map((_, i) => {
    const g = new Float64Array(values.length);
    g[i] = 1;
    return standardError(g);
  });
  const ranges = values.map((value, i) => bounds(value, standardErrors[i]));
  const r2 = 1 - (norm / total) ** 2;
  return {
    values,
    standardErrors,
    lower: ranges.map((pair) => pair?.[0] ?? null),
    upper: ranges.map((pair) => pair?.[1] ?? null),
    rmse: norm / Math.sqrt(n),
    r2: total && finite(r2) ? r2 : null,
    iterations,
    interval(x: number): [number, number] | null {
      if (!df || !finite(x)) return null;
      const g = new Float64Array(values.length);
      const p = values.slice();
      const value = predict(x, p);
      if (!finite(value) || !gradient(predict, x, p, value, g)) return null;
      return bounds(value, standardError(g));
    },
  };
}

export async function solveFit(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  initial: number[],
  predict: Predict,
  checkpoint?: () => Promise<void>,
) {
  const n = x.length,
    size = initial.length;
  if (!size || !initial.every(finite))
    throw Error("Choose one or more parameters with finite initial values.");
  if (n !== y.length || n < size)
    throw Error(
      "The fit needs at least as many paired observations as parameters.",
    );
  let last = performance.now();
  await checkpoint?.();
  const stride = Math.max(1, Math.floor(2048 / size));
  let dataNorm = 0,
    total = 0,
    mean = 0;
  let values = initial.slice(),
    damping = 0,
    stopped = false;
  async function trialNorm(parameters: number[]) {
    if (!parameters.every(finite)) return Infinity;
    let length = 0;
    for (let i = 0; i < n; ++i) {
      if (checkpoint && i % stride === 0 && performance.now() - last > 500) {
        await checkpoint();
        last = performance.now();
      }
      const value = predict(x[i], parameters);
      if (!finite(value)) return Infinity;
      length = Math.hypot(length, y[i] - value);
    }
    return length;
  }
  for (let iterations = 0; iterations <= 100; ++iterations) {
    const r = Array.from({ length: size }, () => new Float64Array(size + 1));
    const row = new Float64Array(size + 1);
    let norm = 0;
    for (let i = 0; i < n; ++i) {
      if (checkpoint && i % stride === 0 && performance.now() - last > 500) {
        await checkpoint();
        last = performance.now();
      }
      if (iterations === 0) {
        if (!finite(x[i]) || !finite(y[i]))
          throw Error("Choose finite paired observations for the fit.");
        dataNorm = Math.hypot(dataNorm, y[i]);
        const delta = y[i] - y[0] - mean;
        mean += delta / (i + 1);
        total = Math.hypot(total, delta * Math.sqrt(i / (i + 1)));
      }
      const value = predict(x[i], values);
      if (!finite(value))
        throw Error(
          "The initial model is undefined for some observations. Adjust the starting values or filter those rows.",
        );
      if (!gradient(predict, x[i], values, value, row))
        throw Error(
          "Cannot evaluate the model near these parameters. Try different starting values.",
        );
      row[size] = y[i] - value;
      norm = Math.hypot(norm, row[size]);
      insert(r, row);
    }
    const scales = r.map((_, j) => {
      let scale = 0;
      for (let i = 0; i <= j; ++i) scale = Math.hypot(scale, r[i][j]);
      return scale;
    });
    if (!finite(norm) || !finite(total) || !scales.every(finite))
      throw Error("The fit exceeds numeric range. Try rescaling the data.");
    // Compare each pivot with its own column norm so changing physical
    // units alone cannot turn an identifiable parameter into a singular one.
    const singular = r.some(
      (a, i) => a[i] <= Math.sqrt(Number.EPSILON) * scales[i],
    );
    let optimality = 0;
    for (let j = 0; j < size && norm; ++j) {
      if (!scales[j]) continue;
      let cosine = 0;
      for (let i = 0; i <= j; ++i)
        cosine += (r[i][j] / scales[j]) * (r[i][size] / norm);
      optimality = Math.max(optimality, Math.abs(cosine));
    }
    if (
      stopped ||
      optimality <= 1e-9 ||
      (finite(dataNorm) && norm <= 4 * Number.EPSILON * dataNorm)
    ) {
      if (singular)
        throw Error(
          "The selected data cannot identify these parameters independently. Fit fewer parameters or try different starting values.",
        );
      return diagnostics(r, values, norm, total, n, iterations, predict);
    }
    // Try an undamped Gauss-Newton step first. If the linearization
    // overshoots or leaves the domain, shrink the step without losing rows.
    if (singular && !damping) damping = 1e-3;
    let accepted = false;
    while (damping <= 1e15) {
      const step = solveStep(r, scales, damping);
      const next = values.map((v, j) => v + step[j]);
      const nextNorm = await trialNorm(next);
      let predicted = 0;
      for (let i = 0; i < size; ++i) {
        let change = 0;
        for (let j = i; j < size; ++j) change += (r[i][j] * step[j]) / norm;
        predicted += change * ((2 * r[i][size]) / norm - change);
      }
      const actual = (1 - nextNorm / norm) * (1 + nextNorm / norm);
      if (actual > 0 && predicted > 0) {
        const ratio = actual / predicted;
        stopped = actual < 1e-12 && predicted < 1e-10 && damping < 1;
        damping =
          ratio > 0.75
            ? damping < 1e-5
              ? 0
              : damping / 5
            : ratio < 0.25
              ? damping
                ? damping * 4
                : 1e-3
              : damping;
        values = next;
        accepted = true;
        break;
      }
      if (
        !singular &&
        finite(nextNorm) &&
        predicted >= 0 &&
        predicted < 1e-12 &&
        damping < 1 &&
        actual >= -1e-12
      )
        return diagnostics(r, values, norm, total, n, iterations, predict);
      damping = damping ? damping * 10 : 1e-3;
    }
    if (!accepted) break;
  }
  throw Error(
    "The fit did not converge. Try different starting values or fit fewer parameters.",
  );
}
