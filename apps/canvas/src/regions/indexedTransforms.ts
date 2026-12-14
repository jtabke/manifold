import { metricUnit } from "./indexedMetrics.ts";
import {
  finiteValue,
  Summary,
  type DerivedTransform,
  type Value,
} from "./liveValues.ts";
import { checkColumn } from "./queryColumns.ts";

/** Only entire indexed formulas get sequence semantics. Ordinary arithmetic
 * and embedded table expressions still use the worksheet parser. */
export function indexedTransform(
  formula: string,
  width: number,
): DerivedTransform | undefined {
  const text = formula.trim();
  const rolling =
    /^(rollingMean|rollingStdev)\s*\(\s*c(0|[1-9]\d*)\s*,\s*([1-9]\d*)\s*\)$/.exec(
      text,
    );
  if (rolling) {
    const column = Number(rolling[2]),
      size = Number(rolling[3]);
    const stdev = rolling[1] === "rollingStdev";
    checkColumn(column, width);
    if (!Number.isSafeInteger(size) || (stdev && size < 2))
      throw Error(
        "Choose a whole window size, at least two for sample deviation.",
      );
    return {
      columns: [column],
      prepare(units, index) {
        const window = rollingWindow(size, stdev);
        let initialized = false;
        return {
          compute(values) {
            const y = values[column];
            if (!initialized && typeof y === "number") {
              units[index] = metricUnit(
                { op: stdev ? "stdev" : "mean", column },
                units,
              ).unit;
              initialized = true;
            }
            return window(y);
          },
        };
      },
    };
  }
  const adjacent =
    /^(derivative|cumulativeIntegral)\s*\(\s*c(0|[1-9]\d*)\s*,\s*c(0|[1-9]\d*)\s*\)$/.exec(
      text,
    );
  if (adjacent) {
    const column = Number(adjacent[2]),
      x = Number(adjacent[3]);
    checkColumn(column, width);
    checkColumn(x, width);
    const integral = adjacent[1] === "cumulativeIntegral";
    return {
      columns: [column, x],
      prepare(units, index) {
        let factor: number | undefined,
          prevX: number | undefined,
          prevY = 0;
        let total = new Summary();
        return {
          compute(values) {
            const currentX = values[x],
              y = values[column];
            if (typeof currentX !== "number" || typeof y !== "number") {
              prevX = undefined;
              return null;
            }
            if (factor === undefined) {
              const unit = metricUnit(
                { op: integral ? "integral" : "slope", column, x },
                units,
              );
              units[index] = unit.unit;
              factor = unit.factor;
            }
            const lastX = prevX,
              lastY = prevY;
            prevX = currentX;
            prevY = y;
            if (lastX === undefined) {
              if (integral) total = new Summary();
              return integral ? 0 : null;
            }
            const dx = currentX - lastX;
            if (!integral)
              return dx ? finiteValue(((y - lastY) / dx) * factor) : null;
            total.add("sum", dx * (lastY / 2 + y / 2));
            const sum = total.result("sum");
            return sum === null ? null : finiteValue(sum * factor);
          },
        };
      },
    };
  }
  if (
    /\b(?:rollingMean|rollingStdev|derivative|cumulativeIntegral)\b/.test(text)
  )
    throw Error(
      "Use a whole formula such as rollingMean(c1, 5), rollingStdev(c1, 5), derivative(c1, c0) or cumulativeIntegral(c1, c0).",
    );
}

/** Combine the suffix of the previous block of N observations with the
 * prefix of the current block. This avoids subtracting a departing outlier
 * from a running variance. Each value is visited at most twice and storage
 * grows only as observations arrive. The array is reused in place. */
function rollingWindow(size: number, stdev: boolean) {
  const values: number[] = [],
    norms: number[] = [];
  let head = 0,
    base = 0,
    mean = 0,
    norm = 0,
    previousBase = 0;
  function add(value: number, count: number) {
    const delta = value - base - mean;
    mean += delta / count;
    if (stdev) norm = Math.hypot(norm, delta * Math.sqrt((count - 1) / count));
  }
  return (value: Value) => {
    if (typeof value !== "number") {
      values.length = norms.length = head = 0;
      return null;
    }
    if (head === size) {
      base = previousBase = values[size - 1];
      mean = norm = 0;
      for (let i = size - 1; i > 0; --i) {
        add(values[i], size - i);
        values[i] = mean;
        if (stdev) norms[i] = norm;
      }
      head = 0;
    }
    if (head === 0) {
      base = value;
      mean = norm = 0;
    }
    values[head++] = value;
    add(value, head);
    if (values.length < size) return null;
    const remaining = size - head;
    const delta = remaining ? previousBase - base + values[head] - mean : 0;
    if (!stdev) return finiteValue(base + (mean + delta * (remaining / size)));
    const combined = remaining
      ? Math.hypot(
          norm,
          norms[head],
          delta * Math.sqrt((remaining / size) * head),
        )
      : norm;
    return finiteValue(combined / Math.sqrt(size - 1));
  };
}
