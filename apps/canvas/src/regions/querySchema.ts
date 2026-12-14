/** Shared serialized worksheet and indexed query vocabulary. */
export const comparisons = ["<", "<=", "=", "!=", ">=", ">"] as const;
export const summaries = ["mean", "sum", "min", "max", "count"] as const;
export const normalizations = ["minmax", "zscore"] as const;
export const joins = ["exact", "linear"] as const;
export type LiveQuery = {
  source: string;
  join?: {
    source: string;
    left: number;
    right: number;
    method: (typeof joins)[number];
  };
  model?: { column: number; input: string; output: string; unit?: string };
  derive?: { name: string; formula: string }[];
  normalize?: { column: number; method: (typeof normalizations)[number] };
  filter?: {
    column: number;
    op: (typeof comparisons)[number];
    value: number | string;
  };
  group?: { by: number[]; column: number; op: (typeof summaries)[number] };
  sort?: { column: number; descending?: boolean };
};

export const column = { type: "integer", minimum: 0 };
const label = { type: "string", pattern: "\\S" };
const record = <T extends Record<string, unknown>>(
  properties: T,
  required = Object.keys(properties),
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
export const liveQuerySchema = record(
  {
    source: label,
    join: record({
      source: label,
      left: column,
      right: column,
      method: { type: "string", enum: joins },
    }),
    model: record({ column, input: label, output: label, unit: label }, [
      "column",
      "input",
      "output",
    ]),
    derive: { type: "array", items: record({ name: label, formula: label }) },
    normalize: record({
      column,
      method: { type: "string", enum: normalizations },
    }),
    filter: record({
      column,
      op: { type: "string", enum: comparisons },
      value: { oneOf: [{ type: "number" }, { type: "string" }] },
    }),
    group: record({
      by: { type: "array", items: column, uniqueItems: true },
      column,
      op: { type: "string", enum: summaries },
    }),
    sort: record({ column, descending: { type: "boolean" } }, ["column"]),
  },
  ["source"],
);
