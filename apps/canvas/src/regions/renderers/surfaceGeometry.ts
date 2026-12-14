import type { SurfaceGrid } from "../surfaceStudy.ts";

/** Percent along a linear axis, stable even when high - low overflows. */
export function fraction(value: number, low: number, high: number) {
  const span = high - low;
  return low === high
    ? 0.5
    : Number.isFinite(span)
      ? (value - low) / span
      : (value / 2 - low / 2) / (high / 2 - low / 2);
}

/** March the four edges of each complete square. The asymptotic decider
 * resolves ambiguous saddles from the bilinear interpolant. Never join
 * contours across an unavailable observation. */
export function isolines(grid: SurfaceGrid, level: number) {
  const n = grid.xs.length;
  const step = 100 / (n - 1);
  let d = "";
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const k = j * n + i;
      const a = grid.items[k].value,
        b = grid.items[k + 1].value,
        c = grid.items[k + n + 1].value,
        e = grid.items[k + n].value;
      if (a === null || b === null || c === null || e === null) continue;
      const points: string[] = [];
      const cross = (u: number, v: number) => u >= level !== v >= level;
      const pos = (x: number, y: number) =>
        (i + x) * step + " " + (100 - (j + y) * step);
      if (cross(a, b)) points.push(pos(fraction(level, a, b), 0));
      if (cross(b, c)) points.push(pos(1, fraction(level, b, c)));
      if (cross(e, c)) points.push(pos(fraction(level, e, c), 1));
      if (cross(a, e)) points.push(pos(0, fraction(level, a, e)));
      if (points.length === 4) {
        const scale = Math.max(
          Math.abs(a),
          Math.abs(b),
          Math.abs(c),
          Math.abs(e),
        );
        const offset = (x: number) => x / scale - level / scale;
        if (offset(a) * offset(c) < offset(b) * offset(e))
          points.push(points.shift()!);
        d += "M" + points[2] + "L" + points[3];
      }
      if (points.length) d += "M" + points[0] + "L" + points[1];
    }
  return d;
}

const stops = [
  "#392454",
  "#494885",
  "#376993",
  "#25858b",
  "#38a991",
  "#8bca83",
  "#ecdf80",
];
export const ramp = "linear-gradient(90deg," + stops.join(",") + ")";
export function heatmapPaths(grid: SurfaceGrid) {
  const { min, max } = grid.summary;
  const paths = new Map<string, string>();
  let failures = "";
  const n = grid.xs.length;
  const step = 100 / (n - 1);
  for (let i = 0; i < grid.items.length; i++) {
    const p = grid.items[i];
    const x = i % n,
      y = Math.floor(i / n);
    const rect =
      "M" +
      (x - 0.5) * step +
      " " +
      (100 - (y + 0.5) * step) +
      "h" +
      step +
      "v" +
      step +
      "h-" +
      step +
      "Z";
    if (p.pass === false) failures += rect;
    if (p.value === null || min === null || max === null) continue;
    const bucket = Math.round(fraction(p.value, min, max) * 96);
    const color = stops[Math.floor(bucket / 16)];
    const fill =
      bucket % 16
        ? "color-mix(in srgb," +
          color +
          "," +
          stops[Math.floor(bucket / 16) + 1] +
          " " +
          ((bucket % 16) * 100) / 16 +
          "%)"
        : color;
    paths.set(fill, (paths.get(fill) ?? "") + rect);
  }
  return { paths, failures };
}
