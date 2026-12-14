import { same, unitLabel, type Quantity } from "../notebook/math.ts";
import { measurementUnit } from "./dataSources.ts";
import { solveFit } from "./fitSolver.ts";
import type {
  FitCurvePoint,
  FitRequest,
  FitPoint,
  IndexedFitResult,
} from "./indexedFitSchema.ts";
import { prepareIndexedModel, type IndexedModel } from "./indexedModel.ts";
import { shown, toBase, type Value } from "./liveValues.ts";

/** Keep all usable pairs for the solver. The display is bounded independently
 * and retains the envelope of residuals across the observed X range. */
export function fitObservations(
  model: IndexedModel,
  column: number,
  units: string[],
  request: FitRequest,
) {
  const observed = measurementUnit(
    units[request.observed] || request.unit?.trim() || "",
  );
  if (
    !same(observed.dimension, model.result.dimension) ||
    !!observed.absolute !== !!model.result.absolute
  )
    throw Error("The observed column must match the model's output units.");
  const x: number[] = [],
    y: number[] = [],
    rows: number[] = [];
  const { parameters } = request;
  const xUnit = units[column],
    yUnit = unitLabel(model.result);
  const evaluate = prepareIndexedModel(model, xUnit);
  const overrides: Record<string, Quantity> = Object.create(null);
  const predict = (input: number, coefficients: readonly number[]) => {
    for (let i = 0; i < parameters.length; i++) {
      const { name, quantity, scale } = parameters[i];
      const value = coefficients[i] * scale + (quantity.absolute ? 273.15 : 0);
      if (!Number.isFinite(value)) return null;
      overrides[name] = { ...quantity, value };
    }
    return evaluate(input, overrides);
  };
  return {
    add(values: Value[], row: number) {
      const input = values[column],
        raw = values[request.observed];
      if (typeof input !== "number" || typeof raw !== "number") return;
      const output = shown({ ...observed, value: toBase(observed, raw) });
      if (output === null)
        throw Error("A measured output is outside the numeric range.");
      x.push(input);
      y.push(output);
      rows.push(row);
    },
    async finish(
      matched: number,
      checkpoint?: () => Promise<void>,
    ): Promise<IndexedFitResult> {
      const solved = await solveFit(
        x,
        y,
        parameters.map((p) => p.value),
        predict,
        checkpoint,
      );
      const { values, standardErrors, lower, upper, rmse, r2, iterations } =
        solved;
      function point(i: number): FitPoint {
        const predicted = predict(x[i], values);
        if (predicted === null)
          throw Error(
            "The fitted model does not resolve at all observed inputs.",
          );
        return {
          row: rows[i],
          x: x[i],
          observed: y[i],
          predicted,
          residual: y[i] - predicted,
          lower: null,
          upper: null,
        };
      }
      let points: FitPoint[];
      if (x.length <= 360) points = x.map((_, i) => point(i));
      else {
        let low = x[0],
          high = x[0];
        for (const v of x) {
          low = Math.min(low, v);
          high = Math.max(high, v);
        }
        const bins: {
          min: FitPoint;
          max: FitPoint;
          left: FitPoint;
          right: FitPoint;
        }[] = [];
        const scale = Math.max(Math.abs(low), Math.abs(high)) || 1;
        for (let i = 0; i < x.length; i++) {
          const p = point(i);
          const fraction =
            (p.x / scale - low / scale) / (high / scale - low / scale);
          const k = Number.isFinite(fraction)
            ? Math.max(0, Math.min(89, Math.floor(fraction * 90)))
            : 0;
          const bin = bins[k];
          if (!bin) bins[k] = { min: p, max: p, left: p, right: p };
          else {
            if (p.residual < bin.min.residual) bin.min = p;
            if (p.residual > bin.max.residual) bin.max = p;
            if (p.x < bin.left.x) bin.left = p;
            if (p.x > bin.right.x) bin.right = p;
          }
          if (checkpoint && i % 16384 === 0) await checkpoint();
        }
        points = [
          ...new Set(bins.flatMap((b) => [b.left, b.min, b.max, b.right])),
        ];
      }
      points.sort((a, b) => a.x - b.x || a.row - b.row);
      for (const p of points) {
        const interval = solved.interval(p.x);
        if (interval) [p.lower, p.upper] = interval;
      }
      // Evaluate the equation between measurements as well. These
      // predictions never enter the objective, residuals or sample count.
      const start = points[0].x,
        end = points[points.length - 1].x;
      const curve: FitCurvePoint[] = [];
      const segments = start === end ? 0 : 160;
      for (let i = 0; i <= segments; i++) {
        const t = segments ? i / segments : 0;
        const input = start * (1 - t) + end * t;
        if (curve.at(-1)?.x === input) continue;
        const predicted = predict(input, values);
        const band = predicted === null ? null : solved.interval(input);
        curve.push({
          x: input,
          predicted,
          lower: band?.[0] ?? null,
          upper: band?.[1] ?? null,
        });
        if (checkpoint && i % 32 === 0) await checkpoint();
      }
      return {
        parameters: parameters.map(({ id, name, unit, value }, i) => ({
          id,
          name,
          unit,
          initial: value,
          value: values[i],
          standardError: standardErrors[i],
          lower: lower[i],
          upper: upper[i],
        })),
        count: x.length,
        skipped: matched - x.length,
        rmse,
        r2,
        iterations,
        xUnit,
        yUnit,
        points,
        curve,
      };
    },
  };
}
