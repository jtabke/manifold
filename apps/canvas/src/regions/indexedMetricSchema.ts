import { column, summaries } from "./querySchema.ts";

const single = [...summaries, "stdev", "rms"] as const;
const paired = ["slope", "intercept", "r2", "integral"] as const;
export const indexedMetricOps = [...single, ...paired, "interpolate"] as const;

/** Zero-based positions in the projected columns followed by formulas.
 * X and interpolation targets are in displayed units. */
export type IndexedMetric =
  | { op: (typeof single)[number]; column: number }
  | { op: (typeof paired)[number]; column: number; x: number }
  | { op: "interpolate"; column: number; x: number; at: number };
export type IndexedMetricResult = {
  value: number | null;
  unit: string;
  count: number;
  error?: string;
};

export const indexedMetricSchema = {
  oneOf: [
    { op: { type: "string", enum: single }, column },
    { op: { type: "string", enum: paired }, column, x: column },
    {
      op: { type: "string", enum: ["interpolate"] },
      column,
      x: column,
      at: { type: "number" },
    },
  ].map((properties) => ({
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  })),
};
