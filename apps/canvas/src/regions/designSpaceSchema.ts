const id = { type: "string", minLength: 1 };
const number = { type: "number" };
export const designSpaceSchema = {
  type: "object",
  additionalProperties: false,
  required: ["variables", "objective", "requirements", "cases"],
  properties: {
    variables: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "low", "high", "steps"],
        properties: {
          id,
          low: number,
          high: number,
          steps: { type: "integer", minimum: 2 },
        },
      },
    },
    objective: {
      type: "object",
      additionalProperties: false,
      required: ["id", "mode"],
      properties: {
        id,
        mode: { enum: ["min", "max", "target"] },
        target: number,
      },
    },
    constants: { type: "array", uniqueItems: true, items: id },
    requirements: { type: "array", uniqueItems: true, items: id },
    cases: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "inputs"],
        properties: {
          name: id,
          inputs: {
            type: "object",
            minProperties: 1,
            additionalProperties: number,
          },
        },
      },
    },
    dimensions: { type: "object", additionalProperties: id },
    selected: { type: "integer", minimum: 0 },
  },
};
export const designSpaceHelp =
  "Use inspect_canvas with investigation:plotID to discover designOptions, suggested.space and saved space. inspect_canvas with designSpace:{space,index?} previews settings and an optional grid point without edits. setDesignSpace {plot,space} replaces only this search (null removes it). Choose variables [{id,low,high,steps}] with inclusive bounds, requirements [constraint IDs] ([] means no checks), objective {id,mode:min|max|target,target?}, cases [{name,inputs:{inputID:number}}] for fixed-input overrides in addition to nominal. All values are physical base units, base = displayed * scale + offset. Optional constants:[input IDs] excludes those inputs from variables and case overrides. Other worksheet inputs stay fixed. pinDesignSpace takes plot and optional readings (worksheet IDs), at and as to create a linked panel. Omit dimensions on setup to capture units. selected is an optional zero-based grid index, first variable fastest. Use offset and limit for space.items and space.ranked. Rank by worst objective (absolute error for target) across cases. Only points passing all cases with resolved objective are eligible. keepDesignPoint {plot,index,name} rechecks the grid index and saves only variable assignments as a new scenario. Search covers sampled points only, never certifies an interval.";
