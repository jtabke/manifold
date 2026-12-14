import { customVisualSchema, type CustomVisualSpec } from "./customVisual.ts";
import { column, liveQuerySchema, type LiveQuery } from "./querySchema.ts";

/** Source indices are resolved first. All other references are relative to
 * this projection, so a refresh can remap reordered source columns once. */
export type IndexedAnalysis = {
  columns: number[];
  derive?: LiveQuery["derive"];
  filters?: NonNullable<LiveQuery["filter"]>[];
  group?: LiveQuery["group"];
  visual?: CustomVisualSpec;
};

const shared = liveQuerySchema.properties;
const sequenceHelp =
  "A complete indexed formula can be rollingMean(c1, 5), rollingStdev(c1, 5), derivative(c1, c0) or cumulativeIntegral(c1, c0). Use a full trailing window or (Y, X) in source order before filtering. Missing inputs restart the sequence. Reference the result as a later column to compose transforms or arithmetic.";
export const indexedAnalysisSchema = {
  type: "object",
  properties: {
    columns: { type: "array", items: column, minItems: 1, uniqueItems: true },
    derive: { ...shared.derive, description: sequenceHelp },
    filters: { type: "array", items: shared.filter },
    group: shared.group,
    visual: customVisualSchema,
  },
  required: ["columns"],
  additionalProperties: false,
};
export const indexedAnalysisHelp =
  "Choose columns as an ordered list of distinct zero-based source indices. References c0, c1, ... and filter/group indices use this projected order, followed by earlier derive entries {name, formula}. Bracketed header units apply. All filters {column, op, value} must match. A group {by, column, op} returns grouping keys then one mean, sum, min, max or count of present values. Use by:[] for one total. Visual layers use zero-based final result columns. Rows and aggregates use the full local snapshot. Marks are sampled. Inspect membersOf to trace a summary to original rows. " +
  sequenceHelp;
