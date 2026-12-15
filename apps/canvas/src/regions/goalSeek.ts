/** Invert the primary worksheet response on its authored domain.
 * The sampled curve locates candidates. Only re-evaluated assignments count. */
import { immutable } from "../notebook/immutable.ts";
import { calculate, unitLabel } from "../notebook/math.ts";
import type { Page, Plot, RegionSession } from "./document.ts";
import { proposeValue } from "./exploration.ts";
import { validBounds } from "./plotView.ts";
import { responseQuantity, sameResponseUnits } from "./responsePlot.ts";
import { preferredWorksheetUnit } from "./worksheetDisplayUnit.ts";
import { worksheetInputUnit } from "./worksheetInputUnit.ts";
import {
  affectedRows,
  ancestors,
  project,
  worksheetProjection,
  type Projection,
} from "./worksheetProjection.ts";

type GoalDomain = Pick<Plot, "input" | "output" | "low" | "high" | "view">;
type Sample = { x: number; y: number | null };
type Point = { x: number; y: number };
type Evaluate = (x: number) => number | null;
export type GoalSolution = Point & { text: string };

// Refine a local minimum or maximum once for the whole family of targets.
// A target can touch an extremum or cut a narrow valley twice between ticks.
function turningPoint(
  left: number,
  right: number,
  minimum: boolean,
  read: Evaluate,
): Point | undefined {
  const ratio = (Math.sqrt(5) - 1) / 2;
  let a = right - ratio * (right - left);
  let b = left + ratio * (right - left);
  let ya = read(a),
    yb = read(b);
  for (let i = 0; i < 96 && a < b; i++) {
    if (ya === null || yb === null) return;
    if (ya === yb) {
      // Center a flat extremum rather than walking to its rounded edge.
      left = a;
      right = b;
      a = right - ratio * (right - left);
      b = left + ratio * (right - left);
      ya = read(a);
      yb = read(b);
    } else if (minimum ? ya < yb : ya > yb) {
      right = b;
      b = a;
      yb = ya;
      a = right - ratio * (right - left);
      ya = read(a);
    } else {
      left = a;
      a = b;
      ya = yb;
      b = left + ratio * (right - left);
      yb = read(b);
    }
  }
  if (ya === null || yb === null) return;
  let best = (minimum ? ya <= yb : ya >= yb)
    ? { x: a, y: ya }
    : { x: b, y: yb };
  for (const x of [left, right, left + (right - left) / 2]) {
    const y = read(x);
    if (y !== null && (minimum ? y <= best.y : y >= best.y)) best = { x, y };
  }
  return best;
}

function samplesFor(plot: GoalDomain, offset: number, read: Evaluate) {
  const { low, high } = plot;
  const xs = new Set([low, high]);
  if (low < 0 && high > 0) xs.add(0);
  const log = plot.view?.xScale === "log" && low > offset;
  for (let i = 1; i < 128; i++) {
    const t = i / 128;
    const x = log
      ? offset +
        Math.exp((1 - t) * Math.log(low - offset) + t * Math.log(high - offset))
      : low + t * (high - low);
    if (x > low && x < high) xs.add(x);
  }
  const ticks = [...xs].sort((a, b) => a - b).map((x) => ({ x, y: read(x) }));
  // At domain edges a root can sit between the last valid sample and a gap.
  const samples: Sample[] = [];
  for (const [i, tick] of ticks.entries()) {
    const prior = ticks[i - 1];
    if (prior && (prior.y === null) !== (tick.y === null)) {
      const start = prior.y === null ? tick : prior;
      let inside = start;
      let outside = prior.y === null ? prior.x : tick.x;
      for (let step = 0; step < 64; step++) {
        const x = inside.x + (outside - inside.x) / 2;
        if (x === inside.x || x === outside) break;
        const y = read(x);
        if (y === null) outside = x;
        else inside = { x, y };
      }
      if (inside !== start) samples.push(inside);
    }
    samples.push(tick);
  }
  // Look just inside each endpoint to catch a turn in the first/last half bin.
  for (const [end, next] of [
    [ticks[0], ticks[1]],
    [ticks.at(-1)!, ticks.at(-2)!],
  ]) {
    if (end.y === null || next.y === null || end.y === next.y) continue;
    const near = read(end.x + (next.x - end.x) / 1024);
    const min = end.y < next.y;
    if (near === null || (min ? near >= end.y : near <= end.y)) continue;
    const point = turningPoint(
      Math.min(end.x, next.x),
      Math.max(end.x, next.x),
      min,
      read,
    );
    if (point && (min ? point.y < end.y : point.y > end.y)) samples.push(point);
  }
  for (let i = 1; i < ticks.length - 1; i++) {
    const a = ticks[i - 1],
      b = ticks[i],
      c = ticks[i + 1];
    if (a.y === null || b.y === null || c.y === null) continue;
    const min = b.y < a.y && b.y <= c.y;
    const max = b.y > a.y && b.y >= c.y;
    if (!min && !max) continue;
    const point = turningPoint(a.x, c.x, min, read);
    if (point && (min ? point.y < b.y : point.y > b.y)) samples.push(point);
  }
  return samples.sort((a, b) => a.x - b.x);
}

function prepare(
  page: Page,
  plot: GoalDomain,
  p: Projection,
  solve: ReturnType<typeof worksheetProjection.studySolver>,
) {
  const input = p.statements.get(plot.input),
    output = p.statements.get(plot.output);
  const x = responseQuantity(p, plot.input),
    y = responseQuantity(p, plot.output);
  if (
    !input ||
    !output ||
    !x ||
    !y ||
    p.kinds[plot.input] !== "quantity" ||
    p.kinds[plot.output] !== "equation" ||
    p.sources[input.name]?.length !== 1 ||
    !ancestors(p, plot.output).includes(plot.input)
  )
    throw Error(
      "Resolve the response equation and its assigned input before solving for a target.",
    );
  const from = worksheetInputUnit(input, x);
  const to = preferredWorksheetUnit(
    y,
    page.regions.find((r) => r.id === plot.output)?.displayUnit,
  );
  const read: Evaluate = (value) => {
    const result = solve({ [input.name]: { ...x, value } });
    const q = result.values.get(output.name);
    return q &&
      !result.errors.has(plot.output) &&
      sameResponseUnits(y, q) &&
      Number.isFinite(q.value)
      ? q.value
      : null;
  };
  const curve = immutable({
    samples: samplesFor(plot, from.toBase(0), read),
    currentX: x.value,
    currentY: y.value,
    inputName: input.name,
    outputName: output.anonymous ? p.texts[plot.output] : output.name,
    inputUnit: from.label,
    outputUnit: to?.label ?? unitLabel(y),
    inputScale: from.scale,
    inputOffset: from.toBase(0),
    outputScale: y.absolute ? 1 : (to?.toBase(1) ?? 1),
    outputOffset: y.absolute ? 273.15 : 0,
  });
  return { curve, read, from, input, x };
}

// A target gesture can compare several upstream inputs. Share one compiled
// equation and retain only the last sweep for each input of the active output.
const recent = new WeakMap<
  Projection,
  {
    output: string;
    solve: ReturnType<typeof worksheetProjection.studySolver>;
    drivers: Map<string, { key: string; model: ReturnType<typeof prepare> }>;
  }
>();
function modelFor(page: Page, plot: GoalDomain) {
  if (!validBounds(plot.low, plot.high))
    throw Error("Set finite increasing bounds for the plot input.");
  const p = project(page);
  let family = recent.get(p);
  if (!family || family.output !== plot.output) {
    family = {
      output: plot.output,
      solve: worksheetProjection.studySolver(page, [plot.output]),
      drivers: new Map(),
    };
    recent.set(p, family);
  }
  const key = JSON.stringify([
    plot.low,
    plot.high,
    plot.view?.xScale,
    page.regions.find((r) => r.id === plot.output)?.displayUnit,
  ]);
  const prior = family.drivers.get(plot.input);
  if (prior?.key === key) return prior.model;
  const model = prepare(page, plot, p, family.solve);
  family.drivers.set(plot.input, { key, model });
  return model;
}

export function goalCurve(page: Page, plot: GoalDomain) {
  return modelFor(page, plot).curve;
}

// A sign change can also bracket a singularity or a jump. Verify output error,
// not just input interval width. Use local response scale when targeting zero.
function crossing(a: Point, b: Point, target: number, read: Evaluate) {
  const increasing = b.y > a.y;
  const error = (p: Point) => Math.abs(p.y - target);
  let best = error(a) < error(b) ? a : b;
  const initialSpan = Math.abs(b.y - a.y);
  const tolerance = Math.max(
    Math.abs(target) * 1e-10,
    Math.abs(best.y) * Number.EPSILON * 256,
  );
  for (let i = 0; i < 80; i++) {
    // Try a secant step first, then bisect so flat slopes cannot stall.
    const delta = b.x - a.x;
    let x = a.x + delta / 2;
    if (i === 0) {
      const secant = a.x + delta * ((target - a.y) / (b.y - a.y));
      if (secant > a.x && secant < b.x) x = secant;
    }
    if (x === a.x || x === b.x) break;
    const y = read(x);
    if (y === null) return;
    const point = { x, y };
    if (y === target) return { x, y, tolerance };
    if (error(point) < error(best)) best = point;
    if (increasing ? y < target : y > target) a = point;
    else b = point;
  }
  // A jump can be small compared with an offset response (e.g. 1e10 +
  // floor(x) + x). Require substantial local convergence too, so the
  // sloping sections on either side cannot disguise the jump.
  if (error(best) <= tolerance && Math.abs(b.y - a.y) < initialSpan * 1e-6)
    return { ...best, tolerance };
}

// Estimate the second-order rounding error at an extremum from its
// neighbors. A tangency such as (x²−2)²=0 has a nonzero residual at the
// best representable input. An absolute epsilon would lose small signals.
function contactTolerance(sample: Point, left?: Sample, right?: Sample) {
  const { x, y } = sample;
  const roundoff = (neighbor?: Sample) => {
    if (neighbor?.y == null || neighbor.x === x) return 0;
    const fraction = (Number.EPSILON * x) / (neighbor.x - x);
    const span = Math.abs(neighbor.y - y);
    return Number.isFinite(span)
      ? span * Math.min(1e-10, 16 * fraction ** 2)
      : 0;
  };
  return Math.max(
    Math.abs(y) * Number.EPSILON * 8,
    Math.min(roundoff(left), roundoff(right)),
  );
}

export function solveGoal(
  page: Page,
  plot: GoalDomain,
  target: number,
  near?: number,
) {
  if (
    !Number.isFinite(target) ||
    (near !== undefined && !Number.isFinite(near))
  )
    throw Error("Use a finite target and a finite input preference.");
  const { curve, read, input, from, x: original } = modelFor(page, plot);
  const anchor = near ?? curve.currentX;
  const chosen = Math.max(plot.low, Math.min(plot.high, anchor));
  // The user's preferred branch should not change numerical bracketing.
  // Include an exact point on a plateau to keep its nearest value.
  const samples =
    read(chosen) === target
      ? [...curve.samples, { x: chosen, y: target }].sort((a, b) => a.x - b.x)
      : curve.samples;
  const solutions: GoalSolution[] = [];
  const add = (
    x: number,
    tolerance = Math.abs(target) * Number.EPSILON * 32,
  ) => {
    // Verify the actual typed assignment, including scaled units, offsets and
    // legacy worksheet formatting. A rounded slider proposal may lose digits.
    let text = proposeValue(page, plot.input, x).text;
    const parse = () =>
      calculate([
        { id: plot.input, x: 0, y: 0, text, mathVersion: input.mathVersion },
      ]).values.get(input.name);
    let value = parse();
    if (value?.value !== x) {
      text = `${input.name} := ${from.fromBase(x)} ${from.suffix}`.trim();
      value = parse();
    }
    if (
      !value ||
      !sameResponseUnits(value, original) ||
      value.value < plot.low ||
      value.value > plot.high
    )
      return;
    const y = read(value.value);
    if (y === null || Math.abs(y - target) > tolerance) return;
    const last = solutions.at(-1);
    if (last?.x !== value.value) solutions.push({ x: value.value, y, text });
  };
  let previous: Point | undefined;
  let plateau: Point | undefined;
  for (const [index, { x, y }] of samples.entries()) {
    if (y === target) {
      if (!plateau || Math.abs(x - chosen) < Math.abs(plateau.x - chosen))
        plateau = { x, y };
    } else if (plateau) {
      add(plateau.x);
      plateau = undefined;
    }
    if (
      y !== null &&
      previous &&
      ((previous.y < target && y > target) ||
        (previous.y > target && y < target))
    ) {
      const root = crossing(previous, { x, y }, target, read);
      if (root) add(root.x, root.tolerance);
    }
    const next = samples[index + 1]?.y;
    if (y !== null && y !== target) {
      const lower = (v: number | null | undefined) => v == null || v < y;
      const higher = (v: number | null | undefined) => v == null || v > y;
      if (
        (y < target && lower(previous?.y) && lower(next)) ||
        (y > target && higher(previous?.y) && higher(next))
      ) {
        const tolerance = contactTolerance(
          { x, y },
          previous,
          samples[index + 1],
        );
        if (Math.abs(y - target) <= tolerance) add(x, tolerance);
      }
    }
    previous = y === null ? undefined : { x, y };
  }
  if (plateau) add(plateau.x);
  solutions.sort((a, b) => Math.abs(a.x - chosen) - Math.abs(b.x - chosen));
  return { target, solutions };
}

export function applyGoal(
  session: RegionSession,
  plotId: string,
  target: number,
  near?: number,
): GoalSolution {
  const page = session.state;
  const plot = page.plots.find((p) => p.id === plotId);
  if (!plot) throw Error("Choose an existing response plot.");
  const solution = solveGoal(page, plot, target, near).solutions[0];
  if (!solution)
    throw Error(
      "No matching input found in the plot range. Check the target or change the range.",
    );
  const before = project(page);
  if (before.texts[plot.input] === solution.text) return solution;
  return session.atomic((staged) => {
    const edit = staged.write(plot.input, solution.text);
    if (!edit.ok) throw Error(edit.error);
    const after = project(staged.state);
    if (
      responseQuantity(after, plot.input)?.value !== solution.x ||
      responseQuantity(after, plot.output)?.value !== solution.y ||
      [...affectedRows(after, [plot.input])].some(
        (id) => after.errors.has(id) && !before.errors.has(id),
      )
    )
      throw Error(
        "This input would break an affected calculation. Choose another solution.",
      );
    return solution;
  });
}
