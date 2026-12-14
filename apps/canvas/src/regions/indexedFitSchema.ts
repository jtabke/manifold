import type { Quantity } from "../notebook/math.ts";
import { column } from "./querySchema.ts";

export type IndexedFitSpec = {
  observed: number;
  parameters: string[];
  unit?: string;
};

export const indexedFitSchema = {
  type: "object",
  properties: {
    observed: {
      ...column,
      description:
        "Measured output in the primary projection followed by joined columns, before prediction.",
    },
    parameters: {
      type: "array",
      items: { type: "string", pattern: "\\S" },
      minItems: 1,
      uniqueItems: true,
      description:
        "Assigned worksheet parameter region IDs from fit discovery.",
    },
    unit: {
      type: "string",
      pattern: "\\S",
      description: "Measurement unit for an unlabeled observed column.",
    },
  },
  required: ["observed", "parameters"],
  additionalProperties: false,
};

export type FitParameter = {
  id: string;
  name: string;
  value: number;
  unit: string;
};
export type FitEstimate = FitParameter & {
  initial: number;
  standardError: number | null;
  lower: number | null;
  upper: number | null;
};
export type FitPoint = {
  row: number;
  x: number;
  observed: number;
  predicted: number;
  residual: number;
  lower: number | null;
  upper: number | null;
};
export type FitCurvePoint = {
  x: number;
  predicted: number | null;
  lower: number | null;
  upper: number | null;
};
export type IndexedFitResult = {
  parameters: FitEstimate[];
  count: number;
  skipped: number;
  rmse: number;
  r2: number | null;
  iterations: number;
  xUnit: string;
  yUnit: string;
  points: FitPoint[];
  curve: FitCurvePoint[];
};

/** Private worker input. Only the worksheet host supplies quantities and scales. */
export type FitRequest = {
  observed: number;
  unit?: string;
  parameters: (FitParameter & { quantity: Quantity; scale: number })[];
};
