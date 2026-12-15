// Bounded damped least squares on a unit box. The caller supplies output
// residuals as multiples of each goal's tolerance. Invalid samples are gaps.
type Point = { x: number[]; residual: number[] };
type Read = (x: number[]) => number[] | undefined;

function dot(a: number[], b: number[]) {
  let sum = 0;
  for (let j = 0; j < a.length; ++j) sum += a[j] * b[j];
  return sum;
}

const clamp = (v: number) => Math.max(0, Math.min(v, 1));
const delta = Math.cbrt(Number.EPSILON);

function jacobian({ x, residual }: Point, read: Read) {
  const work = x.slice();
  return x.map((v, i) => {
    const a = clamp(v - delta),
      b = clamp(v + delta);
    work[i] = a;
    const left = a === v ? residual : read(work);
    work[i] = b;
    const right = b === v ? residual : read(work);
    work[i] = v;
    // Use a one-sided difference beside a domain boundary.
    const span = (right ? b : v) - (left ? a : v);
    return residual.map((r, j) =>
      span ? ((right?.[j] ?? r) - (left?.[j] ?? r)) / span : 0,
    );
  });
}

// Conjugate gradients on the regularized normal system. Only multiply by
// J and its transpose, avoiding a dense square matrix of all free inputs.
function step({ x, residual }: Point, columns: number[][], damping: number) {
  const gradient = columns.map((col) => -dot(col, residual));
  const free = x.map(
    (v, i) => !((v === 0 && gradient[i] < 0) || (v === 1 && gradient[i] > 0)),
  );
  const r = gradient.map((g, i) => (free[i] ? g : 0));
  const d = r.slice(),
    change = x.map(() => 0);
  const initial = dot(r, r);
  let norm = initial;
  for (let k = 0; k < x.length && norm > initial * 1e-24; ++k) {
    const jd = residual.map((_, j) =>
      columns.reduce((s, c, i) => s + d[i] * c[j], 0),
    );
    const a = norm / (dot(jd, jd) + damping * dot(d, d));
    for (let i = 0; i < x.length; ++i) {
      if (!free[i]) continue;
      change[i] += a * d[i];
      r[i] -= a * (dot(columns[i], jd) + damping * d[i]);
    }
    const next = dot(r, r);
    for (let i = 0; i < x.length; ++i) d[i] = r[i] + (next / norm) * d[i];
    norm = next;
  }
  return x.map((v, i) => clamp(v + change[i]));
}

function refine(start: Point, read: Read) {
  let point = start,
    damping = 1e-5;
  let cost = dot(point.residual, point.residual);
  for (let i = 0; i < 32 && cost > 1e-16; ++i) {
    const columns = jacobian(point, read);
    const scale = columns.reduce((s, c) => Math.max(s, dot(c, c)), 0);
    if (!scale || !Number.isFinite(scale)) break;
    let improved = false;
    for (let attempt = 0; attempt < 8; ++attempt) {
      const x = step(point, columns, scale * damping);
      if (x.every((v, j) => v === point.x[j])) break;
      const residual = read(x);
      if (residual && dot(residual, residual) < cost) {
        point = { x, residual };
        cost = dot(residual, residual);
        damping = Math.max(1e-14, damping / 10);
        improved = true;
        break;
      }
      damping *= 10;
    }
    if (!improved) break;
  }
  return point;
}

/** Multiple starts let the same target expose distinct branches. Keep work
 * predictable for interactive previews, with no Cartesian product of inputs.
 * A local solve cannot establish infeasibility or enumerate all roots. */
export function jointSearch(
  current: number[],
  evaluate: Read,
  options?: { budget?: number; bands: number[] },
) {
  const seeds = [
    current.map(clamp),
    current.map(() => 0.5),
    current.map(() => 0),
    current.map(() => 1),
    current.map((_, j) => j % 2),
    current.map((_, j) => 1 - (j % 2)),
    ...Array.from({ length: 4 }, (_, i) =>
      current.map((_, j) => ((i + 1) * (j + 1) * 0.6180339887498949) % 1),
    ),
  ];
  // Normal problems get many restarts. Reserve enough evaluations for
  // at least four full gradients even on a very wide worksheet.
  const budget = Math.min(
    options?.budget ?? Infinity,
    1024 + 8 * current.length,
  );
  let evaluations = 0;
  const read: Read = (x) => {
    if (evaluations >= budget) return;
    ++evaluations;
    return evaluate(x);
  };
  const points: Point[] = [];
  for (const [index, seed] of seeds.entries()) {
    if (seeds.slice(0, index).some((s) => seed.every((v, i) => v === s[i])))
      continue;
    const residual = read(seed);
    if (!residual) continue;
    points.push(refine({ x: seed, residual }, read));
  }
  // Overlapping tolerance bands may be feasible even when the minimum
  // squared distance to their centers lies outside one of them. Refine
  // the best compromise once more, penalizing only out-of-band errors.
  const band = (i: number) => options?.bands[i] ?? 1;
  const feasible = (r: number[]) => r.every((v, i) => Math.abs(v) <= band(i));
  if (points.length && !points.some((p) => feasible(p.residual))) {
    const best = points.reduce((a, b) =>
      dot(a.residual, a.residual) <= dot(b.residual, b.residual) ? a : b,
    );
    const excess = (r: number, i: number) =>
      Math.sign(r) * Math.max(0, Math.abs(r) - band(i) * (1 - 1e-8));
    points.push(
      refine({ x: best.x, residual: best.residual.map(excess) }, (x) =>
        read(x)?.map(excess),
      ),
    );
  }
  // A one-sided bound has a flat feasible region. Pull a passing point
  // toward the current trial, keeping the feasible side of the bracket.
  // Re-read the original residuals: the excess pass used different units.
  if (options?.bands.includes(0)) {
    const start = seeds[0];
    const distance = (p: Point) =>
      p.x.reduce((sum, v, i) => sum + (v - start[i]) ** 2, 0);
    for (const point of points
      .slice()
      .sort((a, b) => distance(a) - distance(b))) {
      const r = read(point.x);
      if (!r || !feasible(r)) continue;
      if (distance(point) === 0) break;
      let near = start,
        far = point.x;
      for (let i = 0; i < 44 && evaluations < budget; i++) {
        const mid = near.map((v, j) => (v + far[j]) / 2);
        const trial = read(mid);
        if (trial && feasible(trial)) far = mid;
        else near = mid;
      }
      points.unshift({ x: far, residual: r });
      break;
    }
  }
  return { evaluations, candidates: points.map((p) => p.x) };
}
