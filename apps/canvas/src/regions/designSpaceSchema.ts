const id = { type: "string", minLength: 1 };
export const architectureRoutesSchema = {
  type: "array",
  minItems: 1,
  description:
    "Route each exposed worksheet port target from a compatible source region. Use region IDs.",
  items: {
    type: "object",
    additionalProperties: false,
    required: ["target", "source"],
    properties: { target: id, source: id },
  },
};
const synthesisSchema = {
  type: "object",
  additionalProperties: false,
  required: ["budget"],
  description:
    "Generate new paths through worksheet components. Review synthesis.candidates before optimizing. This preview checks connections and system rules. Optimize candidates separately to test feasibility.",
  properties: {
    budget: {
      type: "integer",
      minimum: 1,
      description:
        "Topology exploration steps. Start with 256 and check truncated.",
    },
    targets: {
      type: "array",
      items: id,
      minItems: 1,
      uniqueItems: true,
      description:
        "Eligible input region IDs from options.synthesis.targets. Defaults to wired or explicitly typed inputs. Each candidate uses one or more selected inputs.",
    },
    required: {
      type: "array",
      items: id,
      uniqueItems: true,
      description:
        "Worksheet model IDs from options.synthesis.components which must all contribute to each candidate.",
    },
    typedOnly: {
      type: "boolean",
      description:
        "Require an explicit matching type at both ends of every new connection. Defaults to true when any eligible target has an explicit type.",
    },
  },
};
const architectureSearchSchema = {
  type: "object",
  description:
    "Explore combinations of model changes and optimize each design across all cases. Budget is per architecture. maxArchitectures includes the active design and unsuccessful attempts.",
  required: ["budget", "maxArchitectures"],
  additionalProperties: false,
  properties: {
    budget: { type: "integer", minimum: 1 },
    maxArchitectures: { type: "integer", minimum: 1 },
    independent: {
      type: "boolean",
      description:
        "Evaluate each move separately alongside the active system. For synthesized candidates supply only name and routes in each move. The default also explores combinations.",
    },
    stress: {
      type: "boolean",
      description: "Include the saved problem stress plan.",
    },
    moves: {
      type: "array",
      description:
        "Replace the discovered moves. Each move is a group of routes that are applied together. Use an empty list to evaluate only the active architecture.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "routes"],
        properties: { name: id, routes: architectureRoutesSchema },
      },
    },
  },
};
const separateReads = ["search", "synthesis", "understanding", "combinations"];
export const architectureQuerySchema = {
  type: "object",
  additionalProperties: false,
  required: ["problem"],
  description:
    "Discover options.system with models, ports, edges, current rules and issues, plus substitutes and scenario routes for a saved problem. Add routes to preview a proposal or scenario to compare an existing alternative against the active design. Optionally inspect a zero-based grid index. Use understanding to trace a study through worksheet equations, including those outside models. Use combinations to find joint changes to design variables. Use synthesis to generate systems or search to find the combined Pareto frontier. Each is a separate read.",
  properties: {
    problem: id,
    routes: architectureRoutesSchema,
    scenario: id,
    search: architectureSearchSchema,
    synthesis: synthesisSchema,
    combinations: {
      description:
        "Pass true to list variable IDs, bounds and capacities. Supply a plan to find changes meeting checks and goal limits across all cases, keeping the current system connections.",
      anyOf: [
        { type: "boolean", const: true },
        {
          type: "object",
          additionalProperties: false,
          required: ["budget"],
          properties: {
            budget: {
              type: "integer",
              minimum: 1,
              description:
                "Use at most capacity, or stressCapacity when stress is true.",
            },
            inputs: {
              type: "array",
              items: id,
              uniqueItems: true,
              minItems: 1,
              description:
                "Variable IDs to unlock from combinations.variables. Omit to unlock all.",
            },
            stress: {
              type: "boolean",
              description: "Include the saved stress plan.",
            },
          },
        },
      ],
    },
    understanding: {
      description:
        "Pass true to inspect the active worksheet dependencies of goals and requirements. To test one change, supply a node ID with an axis and a value in base units. Compare baseline and probe.after across cases without editing.",
      anyOf: [
        { type: "boolean", const: true },
        {
          type: "object",
          additionalProperties: false,
          required: ["input", "value"],
          properties: {
            input: id,
            value: {
              type: "number",
              description: "Input value in base units.",
            },
          },
        },
      ],
    },
    index: { type: "integer", minimum: 0 },
  },
  not: { required: ["routes", "scenario"] },
  allOf: [
    {
      anyOf: [
        { not: { required: ["index"] } },
        { required: ["routes"] },
        { required: ["scenario"] },
      ],
    },
    ...separateReads.map((key) => ({
      anyOf: [
        { not: { required: [key] } },
        {
          not: {
            anyOf: [
              "routes",
              "scenario",
              "index",
              ...separateReads.filter((other) => other !== key),
            ].map((other) => ({ required: [other] })),
          },
        },
      ],
    })),
  ],
};
const number = { type: "number" };
export const systemGraphHelp =
  "Inspect options.system for models, edges, issues and spec. Use setSystemGraph {problem,spec} to replace portTypes, relations and variables together. Use worksheet model IDs for model and other, region IDs for port and input. Two typed ports must match. The requires relation needs the other model active, excludes forbids both and alternative lists allowed replacements for model. Only use adjustable ports for conditional variables with base-unit bounds. Three empty arrays clear rules. Check variables on each search run. Replay compares matching variable sets.";
export const systemSpecSchema = {
  type: "object",
  description:
    "Replace all port types, model relationships and conditional inputs in a saved problem. Three empty arrays clear the rules.",
  additionalProperties: false,
  required: ["portTypes", "relations", "variables"],
  properties: {
    portTypes: {
      type: "array",
      items: {
        type: "object",
        required: ["port", "type"],
        additionalProperties: false,
        properties: { port: id, type: id },
      },
    },
    relations: {
      type: "array",
      items: {
        type: "object",
        required: ["model", "kind", "other"],
        additionalProperties: false,
        properties: {
          model: id,
          kind: { enum: ["requires", "excludes", "alternative"] },
          other: id,
        },
      },
    },
    variables: {
      type: "array",
      description:
        "Model-specific input ranges for architecture search, in base units.",
      items: {
        type: "object",
        required: ["model", "input", "low", "high"],
        additionalProperties: false,
        properties: { model: id, input: id, low: number, high: number },
      },
    },
  },
};
const objective = {
  type: "object",
  additionalProperties: false,
  required: ["id", "mode"],
  properties: {
    id,
    mode: { enum: ["min", "max", "target"] },
    target: number,
  },
};
export const designLimitsSchema = {
  type: "object",
  description:
    "Objective ID to base-unit threshold. Floor for max, ceiling for min, maximum absolute deviation for target.",
  additionalProperties: number,
};
export const designStressSchema = {
  type: "object",
  description:
    "Independent uniform deviations added to each design in every case, in authored units. Optionally include every low/high corner.",
  additionalProperties: false,
  required: ["samples", "seed", "ranges"],
  properties: {
    samples: { type: "integer", minimum: 2 },
    seed: { type: "integer", minimum: 0, maximum: 4294967295 },
    corners: { type: "boolean" },
    ranges: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["input", "low", "high"],
        properties: {
          input: id,
          low: { type: "number", maximum: 0 },
          high: { type: "number", minimum: 0 },
          unit: { type: "string" },
        },
      },
    },
  },
};
export const problemInputsSchema = {
  type: "object",
  description:
    "Physical input values in base units keyed by every problem variable ID.",
  minProperties: 1,
  additionalProperties: number,
};
export const liveSourceOptionsSchema = {
  type: "object",
  description:
    "Override inferred constants, input ranges in base units and goal directions. Use IDs in inferredProblem.space.",
  additionalProperties: false,
  properties: {
    fixed: {
      type: "array",
      items: id,
      uniqueItems: true,
      description:
        "Replace the inferred list of fixed input IDs. Use [] to release inferred constants. Authored plot constants remain fixed. Leave at least one variable and omit fixed IDs from ranges, inputs and free.",
    },
    ranges: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "low", "high"],
        additionalProperties: false,
        properties: { id, low: number, high: number },
      },
    },
    modes: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "mode"],
        additionalProperties: false,
        properties: { id, mode: { enum: ["min", "max"] } },
      },
    },
  },
};
export const liveRequestSchema = {
  type: "object",
  description:
    "Probe a saved or inferred problem across all cases. Keep every input fixed except those listed in free. Budgets count candidate designs. Use the displayed axis inputs to seek a sampled score or worst check margin, preserving the remaining inputs and free IDs.",
  required: ["inputs", "free", "objective", "limits", "stress", "budget"],
  additionalProperties: false,
  properties: {
    inputs: problemInputsSchema,
    free: {
      type: "array",
      items: id,
      uniqueItems: true,
      description:
        "Variable IDs allowed to move within their bounds. Use [] to replay exact inputs.",
    },
    objective: {
      ...id,
      description: "Goal ID to optimize in its declared direction.",
    },
    limits: {
      ...designLimitsSchema,
      description:
        designLimitsSchema.description +
        " Replaces all saved limits for this preview.",
    },
    stress: {
      type: "boolean",
      description: "Use the problem's saved deviation plan.",
    },
    budget: {
      type: "integer",
      minimum: 1,
      description:
        "At most stressMaximum with stress, adaptiveMaximum otherwise.",
    },
  },
};
export const discoveryViewSchema = {
  type: "object",
  description:
    "Restore this branch with the live request. Use every input ID once in order, optional zoom ranges keyed by input ID and a complete optional pin in base units.",
  required: ["order", "focus"],
  additionalProperties: false,
  properties: {
    order: { type: "array", items: id, uniqueItems: true, minItems: 1 },
    focus: {
      type: "object",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: ["low", "high"],
        properties: { low: number, high: number },
      },
    },
    pin: problemInputsSchema,
    paused: { type: "boolean" },
    parent: {
      type: "object",
      additionalProperties: false,
      required: ["problem", "live"],
      description:
        "Source study, its request at branching time and optional source discovery ID. Recompute on the current worksheet.",
      properties: { problem: id, entry: id, live: liveRequestSchema },
    },
  },
};
export const liveDesignHelp =
  "For saved problems, inspect exploration.bounds and exploration.cases, plus exploration.overrides and exploration.branches with live:true or discovery:true. Case index 1 is space.cases[0], values in base units. Replay a ready branch with its saved live request and compare using branches[].replay.problem and replay.live, or review replay.issue. Inspect designExplorer:{problem,live:true} for liveRequest seeded from the worksheet, clamped to bounds. Review omittedInputs with suggested bounds in base units. To branch, add selected IDs to space.variables with reviewed bounds and steps, clear old dimensions, focus and grid selections, copy limits, cases, stress and system settings, and saveEngineeringProblem under a new name. Or use designExplorer:{source,sourceOptions?,live:true} with an input, equation, plot or worksheet model ID to get inferredProblem and liveRequest without saving. Review inferredProblem.space.constants. Use sourceOptions.fixed to replace inferred constants or [] to release them. Override variable ranges and goal modes using liveSourceOptionsSchema. Replace true with liveRequest to run. On source queries read relatedStudies. Replay relatedPreview:{problem,live} as designExplorer to test the same inputs under a saved plan. Check relatedPreview.issue if incompatible. Add discovery:true alongside a complete live request to inspect discovery.current, improvements, risks and untested axes. Replay exact findings via live.inputs with free:[] using the same objective, limits and stress. Compare risks[].inside, outside and optional rebalanced. Distance is a fraction of the input range, not probability. Review evaluations, budget and unresolved. attention.liveDesign.discovery is true when scanning. Replay attention.liveDesign using live and either problem or source with its sourceOptions. Keep live separate from adaptive and grid queries. Set inputs in base units and free to IDs allowed to rebalance, or [] to hold every input. Supply objective, limits (replace all preview limits), stress and budget. Replay each map cell using attention.liveDesign.field axes, size and budget. Read live.match, live.point.scores in goal order, live.point.pass and cases. For attention.liveDesign.adjusting, rank cells by that goal score or the minimum margin of that check across cases. Skip unresolved readings. Move only the held axes to the chosen cell and recheck at the probe budget. Use limits only for goals. Use pin as inputs with free:[] to compare. Trial controls are personal. Keep a reviewed passing point via keepProblemDesign with problem, live.point.inputs, name and the same stress flag. For an inferred trial, first saveEngineeringProblem with inferredProblem.space, reviewed limits, name and as:trial in the same batch, then keepProblemDesign with problem:$trial. Results are sampled.";
const sampleIndex = { type: "integer", minimum: 0 };
export const adaptivePreviewSchema = {
  type: "object",
  description:
    "Explore continuous bounds of a named problem or proposed space. Budget counts designs, each evaluated across all cases. Use adaptive sample indices here only. The grid selection stays unchanged.",
  additionalProperties: false,
  required: ["budget"],
  properties: {
    budget: { type: "integer", minimum: 1 },
    stress: {
      description:
        "Use true for the saved problem plan or provide a preview-only plan.",
      anyOf: [{ const: true }, designStressSchema],
    },
    levers: {
      description:
        "Test adding one eligible worksheet input at a time as a variable. Requires an active goal limit. Use true for defaults or specify inputs and trial ranges in base units.",
      anyOf: [
        { const: true },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            inputs: {
              type: "array",
              minItems: 1,
              uniqueItems: true,
              items: id,
            },
            fraction: {
              type: "number",
              exclusiveMinimum: 0,
              description:
                "Positive fractional change around current inputs without explicit ranges. Defaults to 0.1.",
            },
            ranges: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["input", "low", "high"],
                properties: { input: id, low: number, high: number },
                description:
                  "Increasing bounds in base units including the current value.",
              },
            },
          },
        },
      ],
    },
    improvements: {
      description:
        "If no sampled design meets every case and goal limit, test changes to one variable bound or deviation range at a time. Use true for defaults.",
      anyOf: [
        { const: true },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            expansion: {
              type: "number",
              minimum: 0,
              description:
                "Maximum outward change as a fraction of each variable span. Defaults to 0.1. Zero tests only active stress deviations.",
            },
            inputs: {
              type: "array",
              minItems: 1,
              uniqueItems: true,
              items: id,
              description:
                "Restrict the search to these variable or active stress input IDs.",
            },
          },
        },
      ],
    },
    selected: sampleIndex,
    reference: sampleIndex,
    selection: { type: "array", uniqueItems: true, items: sampleIndex },
  },
};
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
          samples: { type: "array", minItems: 2, items: number },
          steps: { type: "integer", minimum: 2 },
        },
      },
    },
    objective,
    objectives: { type: "array", items: objective },
    uncertainty: {
      type: "object",
      additionalProperties: false,
      required: ["samples", "seed", "ranges"],
      properties: {
        samples: { type: "integer", minimum: 2, maximum: 10000 },
        seed: { type: "integer", minimum: 0, maximum: 4294967295 },
        ranges: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["id", "low", "high"],
            properties: { id, low: number, high: number },
          },
        },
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
    focus: {
      type: "object",
      additionalProperties: false,
      required: ["view"],
      properties: {
        view: { enum: ["map", "tradeoffs", "linked", "overview"] },
        caseIndex: { type: "integer", minimum: 0 },
        check: id,
      },
    },
    selected: { type: "integer", minimum: 0 },
    reference: { type: "integer", minimum: 0 },
    selection: {
      type: "array",
      uniqueItems: true,
      items: { type: "integer", minimum: 0 },
    },
  },
};
export const designExplorerHelp =
  "Each goals[].bestMatch reports the leading matching index and score for that goal or null. Inspect it using adaptive.selected for adaptive previews. Use inspect_canvas with designExplorer:{options:true} for designOptions and suggested.space (replace true with an input or output ID, or an array of distinct input, output and requirement IDs to seed the search), designExplorer:{problem} for a named problem, designExplorer:{plot} for a saved plot study or designExplorer:{space} for a preview. Read baseline for the current worksheet across all cases and baseline.outsideBounds for inputs beyond the search ranges. If gridIssue is present, the grid was not run. For a problem or space add adaptive:{budget:128} to sample continuous bounds independently of grid steps. Choose a positive design count up to problems.items[].adaptiveMaximum. Increase budget on the same worksheet to continue a deterministic preview. Page samples.items including failures and boundary.items for samples between passing and failing designs. Read selected.origin and adaptive.coverage for per-axis gaps. Other combinations can remain untested. Set selected, reference and selection inside adaptive only, using indices from that run. Filters and case focus only affect inspection. For passesAll:true propose keepProblemDesign {problem,inputs,name} using the row’s exact input map, never its sample index. To rank by worst sampled outcomes across baseline, draws and optional corners, add adaptive.stress:true for the saved plan (budget up to stressMaximum) or supply a stress plan. Read selected.stress for baseline scores, draw and corner counts and limiting variations by goal. Read selected.witnesses for the authored offsets behind each limiting draw and corner. Inspect selected.neighbors for the nearest sampled changes in one input that switch matching in each direction under the current checks, limits and case focus. These do not establish tolerances. To keep with stress:true, first save the same plan on the problem. Grid uncertainty draws are separate. No preview proves feasibility between samples. Read problem.goals[].inputs and problem.requirements[].inputs for shared drivers. Add limits keyed by objective ID in base units (max floor, min ceiling, target maximum absolute error) and caseIndex (-1 all, 0 nominal, 1..N named). Named problems default to saved limits and case, others to no limits and all cases. Scores and feasibility follow this scope. Page matches.items, frontier.items, group.items and nearMisses.items with offset and limit. Read selected.cases and diagnosis. Only passesAll:true is eligible to keep. Inspect goals[].relief for a threshold that restores a match with other limits held. For an adaptive preview add adaptive.improvements:true or {expansion:0.1,inputs:[id]} to test one change at a time if no samples meet every check and limit across all cases. Inspect improvements.rows for variable bound extensions (base units) or narrower active stress deviations (authored units). Review before, after, matched, witness.inputs and witness.scores. Check improvements.partial for incomplete screening. To retain an alternative, save a new problem with the revised bounds or deviations and unchanged limits before keeping the exact witness with that plan. Use adaptive.levers:true or {inputs?,fraction?,ranges?} to screen additional worksheet variables against the same limits and cases. Inspect levers.partial, baseline and rows. Compare best, reset and nearest. For a reviewed match append {id:row.input,low:row.low,high:row.high,steps:3} to space.variables, omit selected, reference, selection, dimensions and focus. Save a separate problem with the same limits and stress, then use keepProblemDesign with exact matching inputs and stress:true if tested. Read capabilities.canvas.investigations.problems to save a named problem and its limits independently of plots. For a plot, copy problem.space, update selection with distinct matching grid indices or selected and reference for comparison, then propose setDesignSpace. Save the case in focus.caseIndex (omit for all). For local refinement inspect designSpace:{space,index} and copy refinements.local as described under designSpace. To save on a new plot, batch createPlot with the suggested.plot input and output and as:study and setDesignSpace with plot:$study. Use keepDesignPoint on the same plot to recheck and keep a design.";
export const designTradeoffsHelp =
  "Add objectives:[{id,mode,target?}] after the primary objective, using distinct outputs. scores and worstCases include the primary first. Read paged frontier and caseFrontiers for nondominated points, best for the primary winner. Only the all-case frontier and ranked list establish eligibility. Optional focus:{view:map|tradeoffs|linked|overview,caseIndex?,check?} restores a chart with case 0 nominal, 1..N named, omitted for all. linked pairs map and tradeoffs (multiple objectives). For map or linked use check from requirements to see its signed margin without changing eligibility. A preview defaults to the held index and saved case scope. Read probe.summary, probe.selection and probe.pass in that scope, probe.vsHeld for changes from the held point, and probe.check and items[].check for a focused requirement. Set reference to grid index A and selected to B for comparison with signed B minus A deltas. Set selection to distinct grid indices for a brushed selection summary. Omit reference or selection to clear. Inspect comparison, selection and diagnosis (blockers, nearestPassing, nearMiss, sampled conflict). To try a fixed assumption, append a named case with its inputs and refresh dimensions. Inspect before proposing setDesignSpace. For finer sampling copy variables, selected and any returned reference and selection from refinements.adaptive or refinements.local (null if unavailable) into the same space, then inspect again. Optional variables[].samples are strictly increasing coordinates matching steps and both bounds. Optional uncertainty:{ranges:[{id,low,high}],samples:2..10000,seed:uint32} samples independent uniform fixed inputs for the selected point under nominal assumptions. Read uncertainty for pass counts and raw objective percentiles. Draws never change eligibility.";
export const designSpaceHelp =
  "Use inspect_canvas with investigation:plotID to discover designOptions, suggested.space and saved space. inspect_canvas with designSpace:{space,index?,caseIndex?} previews a grid point without edits. caseIndex is 0 for nominal, 1..N for a named case, or all. setDesignSpace {plot,space} replaces only this search (null removes it). Choose variables [{id,low,high,steps}] with inclusive bounds, requirements [constraint IDs] ([] means no checks), objective {id,mode:min|max|target,target?}, cases [{name,inputs:{inputID:number}}] for fixed-input overrides in addition to nominal. All values are physical base units, base = displayed * scale + offset. Optional constants:[input IDs] excludes those inputs from variables and case overrides. Other worksheet inputs stay fixed. pinDesignSpace takes plot and optional readings (worksheet IDs), at and as to create a linked panel. Omit dimensions on setup to capture units. selected is an optional zero-based grid index, first variable fastest. Use offset and limit for space.items and space.ranked. Rank by worst objective (absolute error for target) across cases. Only points passing all cases with resolved objective are eligible. keepDesignPoint {plot,index,name} rechecks the grid index and saves only variable assignments as a new scenario. Search covers sampled points only, never certifies an interval. " +
  designTradeoffsHelp;
