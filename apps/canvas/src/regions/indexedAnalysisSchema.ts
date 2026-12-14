import { customVisualSchema, type CustomVisualSpec } from "./customVisual.ts";
import { column, liveQuerySchema, type LiveQuery } from "./querySchema.ts";

/** Source indices are resolved first. All other references are relative to
 * this projection, so a refresh can remap reordered source columns once. */
export type IndexedAnalysis = {
  columns: number[];
  join?: NonNullable<LiveQuery["join"]> & { columns: number[] };
  model?: LiveQuery["model"];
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
    join: {
      ...shared.join,
      properties: {
        ...shared.join.properties,
        columns: {
          type: "array",
          items: column,
          minItems: 1,
          uniqueItems: true,
        },
      },
      required: [...shared.join.required, "columns"],
      description:
        "Use an indexed dataset region ID as source. Match projected left to raw right. Append raw lookup columns in order. Exact or linear matching uses unique, unit-compatible keys and preserves left records.",
    },
    model: {
      ...shared.model,
      description:
        "Use worksheet input and dependent output region IDs. Supply a projected or joined input column and optional unit for unlabeled data. Append the prediction before formulas.",
    },
    derive: { ...shared.derive, description: sequenceHelp },
    filters: { type: "array", items: shared.filter },
    group: shared.group,
    visual: customVisualSchema,
  },
  required: ["columns"],
  additionalProperties: false,
};
export const indexedAnalysisHelp =
  "Choose columns as an ordered list of distinct zero-based source indices. Column order is projection, join.columns, model prediction, then derive entries {name, formula}. Use these positions for c0, c1, ... and filter/group indices. Optional join:{source,left,right,method,columns} uses another indexed dataset ID, projected left key, raw right key and raw return columns. Use exact for unique matches or linear for interpolation between numeric keys. Read lookupRows for one-based contributing right records. Optional model:{column,input,output,unit?} evaluates a worksheet input and dependent equation by region ID at each projected or joined measurement. Supply unit only for an unlabeled column. Fixed model coefficients may use ready quantities from other analyses. Avoid circular dependencies through quantities or linked selections. Bracketed header units apply. All filters {column, op, value} must match. A group {by, column, op} returns grouping keys then one mean, sum, min, max or count of present values. Use by:[] for one total. Visual layers use zero-based final result columns. Rows and aggregates use the full local snapshot. Marks are sampled. Inspect membersOf to trace a summary to original rows. " +
  sequenceHelp;
