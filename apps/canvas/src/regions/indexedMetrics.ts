import { unitLabel } from "../notebook/math.ts";
import { scientificBinary } from "../notebook/scientific.ts";
import { measurementUnit, numericMeasurementText } from "./dataSources.ts";
import { Summary, type Value } from "./liveValues.ts";
import { checkColumn } from "./queryColumns.ts";
import {
  indexedMetricSchema,
  type IndexedMetric,
  type IndexedMetricResult,
} from "./indexedMetricSchema.ts";

export {
  indexedMetricOps,
  indexedMetricSchema,
  type IndexedMetric,
  type IndexedMetricResult,
} from "./indexedMetricSchema.ts";

export function validateIndexedMetric(metric: IndexedMetric, width: number) {
  if (
    !metric ||
    typeof metric !== "object" ||
    Array.isArray(metric) ||
    !indexedMetricSchema.oneOf.some(
      ({ properties, required }) =>
        (properties.op.enum as readonly string[]).includes(metric.op) &&
        Object.keys(metric).length === required.length &&
        required.every((key) => Object.hasOwn(metric, key)),
    )
  )
    throw Error("Choose a metric and provide only its required fields.");
  checkColumn(metric.column, width);
  if ("x" in metric) checkColumn(metric.x, width);
  if (metric.op === "interpolate" && !Number.isFinite(metric.at))
    throw Error("Choose a finite X value for interpolation.");
}

export function indexedMetricText(name: string, result: IndexedMetricResult) {
  if (result.value === null)
    throw Error(result.error ?? "No metric value is available.");
  return numericMeasurementText(name, result.value, result.unit || "1");
}

/** Use displayed values for the fit, including the intercept at displayed
 * X = 0. Slopes and areas combine units, so convert these to SI. */
export function metricUnit(metric: IndexedMetric, units: string[]) {
  if (metric.op === "count") return { unit: "", factor: 1 };
  const unit = units[metric.column];
  const y = measurementUnit(unit);
  const x = "x" in metric ? measurementUnit(units[metric.x]) : undefined;
  if (metric.op === "r2") return { unit: "", factor: 1 };
  if (
    y.absolute &&
    (metric.op === "rms" || metric.op === "sum" || metric.op === "integral")
  )
    throw Error(
      "Use temperature differences in K for products or sums of temperatures.",
    );
  if (metric.op === "slope" || metric.op === "integral") {
    const delta = (q: typeof y) => (q.absolute ? measurementUnit("K") : q);
    const combined = scientificBinary(
      metric.op === "slope" ? "/" : "*",
      delta(y),
      delta(x!),
    );
    return { unit: unitLabel(combined), factor: combined.value };
  }
  return { unit: metric.op === "stdev" && y.absolute ? "K" : unit, factor: 1 };
}

/** Welford's centered second moments. Shift the origin to the first pair
 * before updates to preserve small excursions on a large offset. */
class Moments {
  private x0 = 0;
  private y0 = 0;
  private sx = 0;
  private sy = 0;
  private mx = 0;
  private my = 0;
  private xx = 0;
  private yy = 0;
  private xy = 0;
  add(n: number, x: number, y: number) {
    if (n === 1) {
      this.x0 = x;
      this.y0 = y;
      return;
    }
    const xShift = x - this.x0,
      yShift = y - this.y0;
    // Track spreads in axis-relative units. A variance can overflow or
    // underflow even when the requested slope or deviation is finite.
    if (Math.abs(xShift) > 2 * this.sx) {
      const ratio = this.sx / Math.abs(xShift);
      this.sx = Math.abs(xShift);
      this.mx *= ratio;
      this.xx *= ratio * ratio;
      this.xy *= ratio;
    }
    if (Math.abs(yShift) > 2 * this.sy) {
      const ratio = this.sy / Math.abs(yShift);
      this.sy = Math.abs(yShift);
      this.my *= ratio;
      this.yy *= ratio * ratio;
      this.xy *= ratio;
    }
    const dx = xShift / (this.sx || 1) - this.mx;
    const dy = yShift / (this.sy || 1) - this.my;
    const w = (n - 1) / n;
    this.mx += dx / n;
    this.my += dy / n;
    this.xx += dx * w * dx;
    this.yy += dy * w * dy;
    this.xy += dx * w * dy;
  }
  result(op: "slope" | "intercept" | "r2" | "stdev", n: number) {
    if (n < 2) throw Error("At least two numeric observations are required.");
    if (op === "stdev") return this.sy * Math.sqrt(this.yy / (n - 1));
    if (
      !Number.isFinite(this.xx) ||
      !Number.isFinite(this.xy) ||
      !Number.isFinite(this.yy)
    )
      throw Error("The fit exceeds the numeric range.");
    if (!this.xx)
      throw Error("A linear fit needs at least two distinct X values.");
    if (op === "r2") {
      if (!this.yy) throw Error("R² is undefined for constant Y.");
      const r = this.xy / Math.sqrt(this.xx) / Math.sqrt(this.yy);
      return Math.min(1, r * r);
    }
    const slope = (this.xy / this.xx) * (this.sy / this.sx);
    return op === "slope"
      ? slope
      : this.y0 -
          this.x0 * slope +
          (this.my * this.sy - this.mx * this.sx * slope);
  }
}

/** One constant-space reducer per requested scalar. A missing observation
 * breaks a segment, even at a block boundary. A turn in X can yield several
 * distinct interpolated values, in which case no branch is chosen silently. */
export function createMetric(metric: IndexedMetric) {
  const { op, column } = metric;
  const stats = new Moments();
  const aggregate = new Summary();
  let count = 0,
    scale = 0,
    squares = 0;
  let prevX: number | undefined,
    prevY = 0;
  let interpolation: number | undefined,
    ambiguous = false;
  function hit(value: number) {
    if (interpolation !== undefined && interpolation !== value)
      ambiguous = true;
    interpolation = value;
  }
  function add(values: Value[]) {
    const y = values[column];
    if (op === "count") {
      if (y !== null) count++;
      return;
    }
    const x = "x" in metric ? values[metric.x] : 0;
    if (typeof y !== "number" || typeof x !== "number") {
      prevX = undefined;
      return;
    }
    count++;
    switch (op) {
      case "sum":
      case "mean":
      case "min":
      case "max":
        aggregate.add(op, y);
        return;
      case "stdev":
      case "slope":
      case "intercept":
      case "r2":
        stats.add(count, x, y);
        return;
      case "rms":
        if (Math.abs(y) > scale) {
          squares = squares * (scale / y) ** 2 + 1;
          scale = Math.abs(y);
        } else if (scale) squares += (y / scale) ** 2;
        return;
      case "integral":
        if (prevX !== undefined)
          aggregate.add("sum", (x - prevX) * (prevY / 2 + y / 2));
        break;
      case "interpolate": {
        const { at } = metric;
        if (x === at) hit(y);
        else if (
          prevX !== undefined &&
          ((prevX < at && at < x) || (x < at && at < prevX))
        ) {
          // Always interpolate from the lower end so the same segment
          // traversed in reverse cannot produce a spurious second branch.
          const lo = Math.min(prevX, x),
            hi = Math.max(prevX, x);
          const t = Number.isFinite(hi - lo)
            ? (at - lo) / (hi - lo)
            : (at / 2 - lo / 2) / (hi / 2 - lo / 2);
          hit(prevX < x ? (1 - t) * prevY + t * y : (1 - t) * y + t * prevY);
        }
      }
    }
    prevX = x;
    prevY = y;
  }
  function value() {
    if (op === "count") return count;
    if (!count) throw Error("No matching numeric observations.");
    switch (op) {
      case "stdev":
      case "slope":
      case "intercept":
      case "r2":
        return stats.result(op, count);
      case "rms":
        return scale * Math.sqrt(squares / count);
      case "integral":
        if (!aggregate.memberCount)
          throw Error(
            "Integration needs at least one pair of adjacent observations.",
          );
        return aggregate.result("sum");
      case "interpolate":
        if (ambiguous)
          throw Error("Several Y values match this X. Select a single branch.");
        if (interpolation === undefined)
          throw Error("X is outside the observed segments or in a gap.");
        return interpolation;
      default:
        return aggregate.result(op);
    }
  }
  function finish(units: string[]): IndexedMetricResult {
    let unit = "";
    try {
      // Derived columns may only establish their units partway through a scan.
      const output = metricUnit(metric, units);
      unit = output.unit;
      const v = value();
      if (v === null || !Number.isFinite(v * output.factor))
        throw Error("The result exceeds the numeric range.");
      return { value: v * output.factor, unit, count };
    } catch (e) {
      return { value: null, unit, count, error: (e as Error).message };
    }
  }
  return { add, finish };
}
