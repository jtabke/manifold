import { unitLabel } from "../notebook/math.ts";
import type { Page, Plot } from "./document.ts";
import { validBounds } from "./plotView.ts";
import {
  responseQuantity,
  sameResponseUnits,
  scaledResponsePlot,
} from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  ancestors,
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

type Pair = [number, number];
/** Persist physical input coordinates. Changing authored units keeps a
 * previously selected point on the same part of the response. */
export type SurfaceStudy = {
  input: string;
  xRange: Pair;
  yRange: Pair;
  resolution: number;
  contours: boolean;
  requirements?: string[];
  levels?: number[];
  point?: Pair;
};

const pair = {
  type: "array",
  items: { type: "number" },
  minItems: 2,
  maxItems: 2,
};
// At most one CSV-sized (10,000 observation) batch per live map.
export const surfaceStudySchema = {
  type: "object",
  additionalProperties: false,
  required: ["input", "xRange", "yRange", "resolution", "contours"],
  properties: {
    input: { type: "string", minLength: 1 },
    xRange: pair,
    yRange: pair,
    resolution: { type: "integer", minimum: 2, maximum: 100 },
    requirements: {
      type: "array",
      uniqueItems: true,
      items: { type: "string", minLength: 1 },
    },
    contours: { type: "boolean" },
    levels: {
      type: "array",
      minItems: 1,
      uniqueItems: true,
      items: { type: "number" },
    },
    point: pair,
  },
};
export const surfaceStudyHelp =
  "Design map of the primary equation. Use the plot input for x and choose a different assigned upstream quantity ID as input for y. Set xRange and yRange to increasing [low,high] in physical base units (base = displayed * scale + offset), resolution to 2–100 samples per axis, contours to true or false. Optional levels are distinct contour heights in physical base units. Omit for automatic spacing. Read contourLevels in output.unit. Optional point:[x,y] in base units pins a precise probe within the ranges. Omit point to track the current design within bounds. Items run left to right, lowest y first. Values use output.unit, null means unavailable. pass is null for unchecked or unresolved samples. By default only checks directly on the output contribute to pass. Set requirements to an explicit array of worksheet check IDs for combined pass. Read coverage and selectedChecks. A sampled map cannot certify an interval.";

function axis(p: Projection, id: string) {
  const quantity = responseQuantity(p, id);
  const s = p.statements.get(id);
  if (
    !quantity ||
    !s ||
    p.kinds[id] !== "quantity" ||
    p.sources[s.name]?.length !== 1
  )
    return;
  const unit = worksheetInputUnit(s, quantity);
  return {
    id,
    name: s.name,
    unit: unit.label,
    value: quantity.value,
    scale: unit.scale,
    offset: unit.toBase(0),
  };
}
// Prefer a physical input over a common conversion factor. Every input
// remains selectable and explicit saved choices always take precedence.
export function likelyConstant(name: string) {
  return /^(?:pound|lb_to_kg|kg_per_lb|mileNM|nmi_to_m|gravity|g0|pi|deg_to_rad)$/i.test(
    name,
  );
}
export function surfaceStudyOptions(page: Page, plot: Plot) {
  const p = project(page);
  const upstream = ancestors(p, plot.output);
  if (
    !responseQuantity(p, plot.output) ||
    !axis(p, plot.input) ||
    !upstream.includes(plot.input)
  )
    return [];
  return upstream
    .flatMap((id) => {
      const item = id !== plot.input && axis(p, id);
      return item ? [item] : [];
    })
    .sort(
      (a, b) => Number(likelyConstant(a.name)) - Number(likelyConstant(b.name)),
    );
}
export type StudyAxis = ReturnType<typeof surfaceStudyOptions>[number];
export function initialAxisRange(a: StudyAxis): Pair {
  const radius = Math.abs(a.value - a.offset) / 2 || a.scale;
  return [
    Math.max(-Number.MAX_VALUE, a.value - radius),
    Math.min(Number.MAX_VALUE, a.value + radius),
  ];
}
export function defaultSurfaceStudy(
  page: Page,
  plot: Plot,
): SurfaceStudy | undefined {
  const y = surfaceStudyOptions(page, plot)[0];
  if (!y) return;
  const { low, high } = scaledResponsePlot(page, plot);
  return {
    input: y.id,
    xRange: [low, high],
    yRange: initialAxisRange(y),
    resolution: 25,
    contours: true,
  };
}
function isPair(v: unknown): v is Pair {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1])
  );
}
function at(r: Pair, i: number, n: number) {
  return i === n - 1 ? r[1] : r[0] + (r[1] - r[0]) * (i / (n - 1));
}
export function validateSurfaceStudy(
  page: Page,
  plot: Plot,
  study: SurfaceStudy,
  structuralOnly = false,
) {
  if (
    !study ||
    typeof study !== "object" ||
    Array.isArray(study) ||
    Object.keys(study).some(
      (k) => !Object.hasOwn(surfaceStudySchema.properties, k),
    ) ||
    typeof study.contours !== "boolean"
  )
    throw Error("Choose a design map and contour setting.");
  const { input, xRange, yRange, resolution, point, levels } = study;
  if (
    levels !== undefined &&
    (!Array.isArray(levels) ||
      !levels.length ||
      !levels.every(Number.isFinite) ||
      new Set(levels).size !== levels.length)
  )
    throw Error(
      "Enter distinct numeric contour levels, separated by commas, or clear the field for automatic levels.",
    );
  if (
    typeof input !== "string" ||
    input === plot.input ||
    input === plot.output ||
    !page.regions.some((r) => r.id === input)
  )
    throw Error("Choose a different worksheet input for the vertical axis.");
  if (!Number.isInteger(resolution) || resolution < 2 || resolution > 100)
    throw Error(
      "Choose 2 to 100 samples per axis for up to 10,000 evaluations.",
    );
  for (const r of [xRange, yRange]) {
    if (
      !isPair(r) ||
      !validBounds(...r) ||
      Array.from(
        { length: resolution - 1 },
        (_, i) => at(r, i, resolution) < at(r, i + 1, resolution),
      ).includes(false)
    )
      throw Error(
        "Use increasing bounds with enough precision for every sample.",
      );
  }
  if (
    point !== undefined &&
    (!isPair(point) ||
      point[0] < xRange[0] ||
      point[0] > xRange[1] ||
      point[1] < yRange[0] ||
      point[1] > yRange[1])
  )
    throw Error("Place the probe inside both axis ranges.");
  if (study.requirements !== undefined) {
    const ids = new Set(page.regions.map((r) => r.id));
    if (
      !Array.isArray(study.requirements) ||
      new Set(study.requirements).size !== study.requirements.length ||
      study.requirements.some(
        (id) =>
          !ids.has(id) ||
          (!structuralOnly && project(page).kinds[id] !== "constraint"),
      )
    )
      throw Error("Choose distinct worksheet requirements for the map.");
  }
  if (structuralOnly) return;
  const y = surfaceStudyOptions(page, plot).find((a) => a.id === input);
  const x = axis(project(page), plot.input);
  if (!x || !y)
    throw Error(
      "Resolve both assigned inputs and their connection to the plotted equation.",
    );
  if (
    [x, y].some((a, i) =>
      (i ? yRange : xRange).some(
        (v) => !Number.isFinite((v - a.offset) / a.scale),
      ),
    )
  )
    throw Error("These bounds cannot be displayed in the input units.");
}

export type StudySample = {
  x: number;
  y: number;
  value: number | null;
  pass: boolean | null;
};
function sampleMap(page: Page, plot: Plot, study: SurfaceStudy) {
  const p = project(page),
    x = axis(p, plot.input)!,
    y = axis(p, study.input)!;
  const qx = responseQuantity(p, x.id)!,
    qy = responseQuantity(p, y.id)!,
    q = responseQuantity(p, plot.output)!;
  const statement = p.statements.get(plot.output)!;
  const pref = preferredWorksheetUnit(
    q,
    page.regions.find((r) => r.id === plot.output)?.displayUnit,
  );
  const output = {
    id: plot.output,
    name: statement.anonymous ? p.texts[plot.output] : statement.name,
    unit: pref?.label ?? unitLabel(q),
    scale: q.absolute ? 1 : (pref?.toBase(1) ?? 1),
    offset: q.absolute ? 273.15 : 0,
  };
  const available = page.regions
    .filter((r) => p.kinds[r.id] === "constraint")
    .map((r) => r.id);
  const checks =
    study.requirements ??
    [...p.statements].flatMap(([id, s]) =>
      p.kinds[id] === "constraint" && p.bindings[id]?.[s.name] === plot.output
        ? [id]
        : [],
    );
  const solve = worksheetProjection.studySolver(page, [plot.output, ...checks]);
  function read(
    a: number,
    b: number,
    details?: { id: string; pass: boolean | null }[],
  ): StudySample {
    const result = solve({
      [x.name]: { ...qx, value: a },
      [y.name]: { ...qy, value: b },
    });
    const raw = result.values.get(statement.name);
    const n =
      raw && !result.errors.has(plot.output) && sameResponseUnits(q, raw)
        ? (pref?.fromBase(raw.value) ??
          (raw.absolute ? raw.value - 273.15 : raw.value))
        : NaN;
    const value = Number.isFinite(n) ? n : null;
    let pass: boolean | null = checks.length && value !== null ? true : null;
    for (const id of checks) {
      const state = result.errors.has(id)
        ? undefined
        : result.constraints.get(id);
      details?.push({ id, pass: state?.pass ?? null });
      if (value !== null) {
        if (!state && pass !== false) pass = null;
        else if (state && !state.pass) pass = false;
      }
    }
    return { x: a, y: b, value, pass };
  }
  const { resolution: n } = study;
  const ticks = (range: Pair) =>
    Array.from({ length: n }, (_, i) => at(range, i, n));
  const xs = ticks(study.xRange),
    ys = ticks(study.yRange);
  const items = ys.flatMap((b) => xs.map((a) => read(a, b)));
  const values = items.flatMap((v) => (v.value === null ? [] : [v.value]));
  const failed = items.filter((v) => v.pass === false).length;
  const passed = items.filter((v) => v.pass === true).length;
  const summary = {
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null,
    failed,
    passed,
    unavailable: items.length - values.length,
    unresolved: checks.length ? values.length - passed - failed : 0,
  };
  const atPoint = (point: StudySample) => {
    const details: { id: string; pass: boolean | null }[] = [];
    read(point.x, point.y, details);
    return details;
  };
  return {
    x,
    y,
    output,
    checks,
    available,
    atPoint,
    items,
    summary,
    xs,
    ys,
    read,
  };
}
export type SurfaceGrid = ReturnType<typeof sampleMap>;
const recent = new WeakMap<Projection, { key: string; grid: SurfaceGrid }>();
/** Changing the selection, contour preference or inspected page never
 * requires recalculating the grid. Keep one derivation per live projection. */
export function surfaceGrid(page: Page, plot: Plot, study: SurfaceStudy) {
  validateSurfaceStudy(page, plot, study);
  const p = project(page);
  const key = JSON.stringify([
    plot.input,
    study.input,
    plot.output,
    study.xRange,
    study.yRange,
    study.resolution,
    study.requirements,
    page.regions.find((r) => r.id === plot.output)?.displayUnit,
  ]);
  const previous = recent.get(p);
  if (previous?.key === key) return previous.grid;
  const grid = sampleMap(page, plot, study);
  recent.set(p, { key, grid });
  return grid;
}
export function surfaceProbe(grid: SurfaceGrid, point?: Pair) {
  const { x, y, xs, ys, items, read } = grid;
  const a = point?.[0] ?? Math.max(xs[0], Math.min(xs.at(-1)!, x.value));
  const b = point?.[1] ?? Math.max(ys[0], Math.min(ys.at(-1)!, y.value));
  const col = xs.indexOf(a),
    row = ys.indexOf(b);
  const selected =
    col < 0 || row < 0 ? read(a, b) : items[row * xs.length + col];
  return { selected, col, row };
}
/** A custom isoline is a physical value, even when the display unit changes. */
export function contourLevels(grid: SurfaceGrid, levels?: number[]) {
  const {
    summary: { min, max },
    output,
  } = grid;
  if (levels) return levels.map((n) => (n - output.offset) / output.scale);
  if (min === null || max === null || min === max) return [];
  return [0.2, 0.4, 0.6, 0.8].map((t) => (1 - t) * min + t * max);
}
export function inspectSurfaceStudy(
  page: Page,
  plot: Plot,
  study: SurfaceStudy,
  offset = 0,
  limit = 25,
) {
  const grid = surfaceGrid(page, plot, study);
  const { x, y, output, summary, checks, items } = grid;
  const { selected } = surfaceProbe(grid, study.point);
  return {
    x,
    y,
    output,
    summary,
    checks,
    coverage: { included: checks.length, total: grid.available.length },
    selectedChecks: grid.atPoint(selected),
    contourLevels: study.contours ? contourLevels(grid, study.levels) : [],
    selected,
    items: items.slice(offset, offset + limit),
    pagination: {
      offset,
      limit,
      total: items.length,
      hasMore: offset + limit < items.length,
    },
  };
}
