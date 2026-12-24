import { shapeCapabilities } from "./guide.mjs";
import {
  worksheetObject,
  targetInputs,
  candidateScope,
  candidateRobustness,
  candidateSearch,
  candidateDiscovery,
  candidateCrossover,
  candidateInteractions,
  candidateCombinations,
} from "../../canvas/src/regions/candidateStudySchema.ts";
import {
  adaptivePreviewSchema,
  liveRequestSchema,
  liveSourceOptionsSchema,
  architectureQuerySchema,
  designLimitsSchema,
  designSpaceSchema,
} from "../../canvas/src/regions/designSpaceSchema.ts";
import { indexedFitSchema } from "../../canvas/src/regions/indexedFitSchema.ts";
import { indexedMetricSchema } from "../../canvas/src/regions/indexedMetricSchema.ts";
import { indexedAnalysisSchema } from "../../canvas/src/regions/indexedAnalysisSchema.ts";
import { CANVAS_PERMISSIONS, canvasToolAllowed } from "./canvas-settings.mjs";

const emptyParameters = {
  type: "object",
  properties: {},
  additionalProperties: false,
};
const jointTarget = {
  type: "object",
  description:
    "Search the listed inputs together at the worksheet or an exact exploration. With study, matched requires every selected case to meet all goals and saved requirements. Case overrides take precedence. Check worksheet results separately.",
  properties: {
    study: {
      type: "object",
      description:
        "Discover saved problems and Design Space plots in candidates.studies. Pass either ID in plot.",
      properties: {
        plot: { type: "string", minLength: 1, maxLength: 160 },
        cases: {
          type: "array",
          description:
            "Case indices to satisfy together. Use 0 for nominal and 1..N for named cases.",
          items: { type: "integer", minimum: 0 },
          minItems: 1,
          uniqueItems: true,
        },
      },
      required: ["plot", "cases"],
      additionalProperties: false,
    },
    goals: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        properties: {
          output: { type: "string", minLength: 1, maxLength: 160 },
          target: {
            type: "number",
            description: "Desired result in the output's displayed unit.",
          },
          unit: { type: "string", maxLength: 160 },
          mode: {
            type: "string",
            enum: ["target", "atLeast", "atMost"],
            description:
              "Default target permits an absolute tolerance. atLeast and atMost are inclusive bounds and take no tolerance.",
          },
          tolerance: {
            type: "number",
            exclusiveMinimum: 0,
            description: "Absolute tolerance in the output's displayed unit.",
          },
        },
        required: ["output", "target"],
        anyOf: [
          { not: { required: ["tolerance"] } },
          { properties: { mode: { const: "target" } } },
        ],
        additionalProperties: false,
      },
    },
    inputs: targetInputs,
  },
  required: ["goals", "inputs"],
  additionalProperties: false,
};
export function canvasTools(
  call,
  { images = true, permissions = "reviewed-edits" } = {},
) {
  if (!CANVAS_PERMISSIONS.includes(permissions))
    throw Error("Unknown canvas permission mode");
  return [
    {
      name: "inspect_workspace",
      label: "Inspect canvas",
      description:
        "Read the live worksheet, models, units, diagnostics, projections and checked result currency. Includes exact read-only references for objects and model inputs; copy their label and href into Markdown answer links rather than guessing IDs.",
      parameters: emptyParameters,
    },
    {
      name: "inspect_canvas",
      label: "Inspect canvas objects",
      description:
        "Read paged drawing marks, representation IDs/world geometry, groups, plots, cursor invocation point and current viewport. Read scenarios. Pass investigations:true for named investigations, availability and replay settings. Use candidates with distinct scenario ids for paged side-by-side values and margins, or compareScenarios with left and right scenario IDs. Read candidates.studies for stress cases. Use candidates.robustnessInputs for eligible inputs and outputs, then candidates.robustness for paired uncertainty comparisons on the same cases. Use candidates.robustSearch to optimize one design for the worst case across shared draws and optional endpoint tests. Pass options[].exploration back to preview the full design. Use candidates.assumptionDiscovery to test single bound changes and identify measurements that affect the outcome. Use candidates.crossoverOptions and candidates.crossover to find changes in the leading design, checks or target across an assumption range. Use candidates.interactions or candidates.combinations to discover joint changes. Read capabilities.canvas.crossover and capabilities.canvas.interactions. Add candidates.tradeSpace.scope and check for case results and check drivers. Add exploration.fromScenario to try a saved design. Discover numeric IDs in candidates.metrics.items. Add candidates.tradeSpace for coordinates, checks and the eligible Pareto frontier. An exact exploration joins the matrix and trade space as a trial. Read attention.candidateShelf for the visible selection. Pass tabIds with one or two IDs from attention.tabs to read or compare worksheet scopes or dashboard model IDs and connections. Read attention.presentation for zoom and model detail overrides. Read attention.theme for the personal theme. Only the user can change it in View → Theme. Pass inspector: {id} for source, direct substitutions, governing inputs, checks with signed margins, consumers and fold state. Use xray: {id} to trace inputs, equations, consumers, plots and checks through folded worksheet math. Pass plotModel: {plot} to preview createModelFromPlot, or modelControls: {model} to read adjustable inputs, values, units and suggested ranges. Pass exploration with a worksheet input ID, low and high in authored units and optional output equation ID, step and matching unit to sample the response. Add an in-range value and optional reference to compare downstream results and checks in exploration.trial.rows. Hold additional inputs with exploration.others, each with an input ID, value and optional reference in its own authored unit. Read attention.workspaceStyle and attention.exploration for the active Focus trial. Use trialTarget with an output equation ID and optional target in result display units to compare single-input solutions and checks at the worksheet or exact exploration. Read drivers[].pull for the input to preview and check matched before claiming a solution. Read attention.trialTarget for an open target. Discover editable drivers and study constants using jointTargetInputs with equation outputs and optional study plot. Use jointTarget with goals and input ranges for a simultaneous search. Add jointTarget.study with a saved plot and selected case indices to meet targets and requirements across those cases. Only listed inputs may move. Read attention.jointTarget to reproduce an open search. Add jointTarget.tradeoffs:true to test relaxing one of two or more goals after a miss. Use jointSensitivity to compare additional input groups against that search. Read attention.jointSensitivity for the open comparison. Use jointBoundary to sweep an input while retuning the others. Inspect any necessary bounds separately from sampled solutions. Read attention.jointBoundary and attention.boundaryPoint for the open profile and selection. Built-in chat offers this range for the user to open in Vary. Read worksheetModels[].appearance and pass exteriorSources: {model,kind} for eligible equation, response or artifact IDs. Pass layout: {} to preview organizeWorkspace or specify layout.scope (worksheet model ID) or layout.width (320–5000 canvas pixels). Read liveViews and pass liveView:{id} for its configuration and paged selection. Include panel to inspect values, units and paged rows. Include a one-based result row to page contributing source records. Pass investigation with a plot or CSV ID to read its views, selection, design map, components, designOptions, suggested.space, and saved Design Space results and rankings. Use problems:true to list named engineering problems. Use designExplorer with problem, plot or space to filter objectives and inspect shared inputs and matching designs. Add adaptive:{budget:128} to designExplorer with a problem or space to explore continuous bounds. Read capabilities.canvas.investigations.designExplorer for keepProblemDesign and designSpace for grid edits. Discover datasets, their csvView, and linked measurement sources. For indexedDatasets pass indexedCsv with dataset and optional zero-based columns for paged rows, or view for sampled points. Read indexedDatasets[].links for linked IDs, driver and its selection. Pass indexedCsv.analysis with a full analysis to preview, or true for the saved query. Both honor the peer filter when indexedCsv.filteredBy is present. For a saved analysis with model, use indexedCsv:{dataset,fit:true} to discover observation columns and adjustable parameters, then indexedCsv:{dataset,fit:{observed,parameters,unit?}} to preview a worksheet fit. Read capabilities.canvas.indexedFit before using applyIndexedFit. Read indexedDatasets[].bindings for live worksheet quantities. Include indexedCsv.metrics with an analysis to preview statistics or fits on filtered records including the active selection on its driver. Add membersOf for a grouped result row or buckets to sample visual marks. Pass csvChart with a dataset ID for paged chart values or histogram bins. For a histogram include csvBin with a zero-based bin index for paged one-based source rows. Pass measurement with a dataset ID and 1-based data row for numeric cells. Pass deletionIds to list objects that would block deleting those worksheet regions, drawings or live plots. At most 100 objects per page; use pagination.hasMore and offset to continue. Long strokes show 64 points and their full pointCount; use images for complete appearance. No edits or artifact execution.",
      parameters: {
        type: "object",
        properties: {
          offset: { type: "integer", minimum: 0 },
          limit: { type: "integer", minimum: 1, maximum: 100 },
          goal: {
            type: "object",
            description:
              "Read inverse response bounds and units for a plot. Include the output target in base units to find possible input settings. Optional near chooses the preferred input branch in base units. Read-only.",
            properties: {
              plot: { type: "string", minLength: 1, maxLength: 160 },
              target: { type: "number" },
              near: { type: "number" },
            },
            required: ["plot"],
            anyOf: [{ required: ["target"] }, { not: { required: ["near"] } }],
            additionalProperties: false,
          },
          relatedTo: {
            type: "string",
            minLength: 1,
            maxLength: 160,
            description:
              "Worksheet, plot, model or live view ID. Read relations.items to trace sources, dependents, shared output views, and containing models.",
          },
          liveView: {
            description:
              "Use id and panel for a search panel’s saved request, status, search.coordinates, search.sharedInputs and branch search.deltas. Supply coordinates to probe matching displayed axes, or sharedInputs to project shared model inputs across different displayed axes. Add levers:true to compute evaluated single-lever moves when a goal or check misses. Add analysis:true (and optional tolerancePct in (0, 50]) to compute case margin budgets, ranked sensitivity tornados, Pareto frontiers, component/architecture swaps, multi-variable optima, and ±% uncertainty audits. Replay inspect.args.designExplorer to evaluate it. Propose branchSearch with the source id and panel to place an independent alternative beside it.",
            type: "object",
            properties: {
              id: { type: "string", minLength: 1, maxLength: 160 },
              panel: { type: "string", minLength: 1, maxLength: 128 },
              row: { type: "integer", minimum: 1 },
              coordinates: {
                description:
                  "Search only. Use all displayed held axis IDs and base unit values within focus. Omit row and sharedInputs.",
                type: "object",
                minProperties: 1,
                maxProperties: 2,
                additionalProperties: { type: "number" },
              },
              sharedInputs: {
                description:
                  "Search only. Shared held input IDs and base unit values to project across plots with different displayed axes. Omit row and coordinates.",
                type: "object",
                minProperties: 1,
                additionalProperties: { type: "number" },
              },
              levers: {
                description:
                  "Search only. When true, compute evaluated single-lever moves for missed limits or failed checks.",
                type: "boolean",
              },
              analysis: {
                description:
                  "Search only. When true, compute case margin budget, sensitivity tornado, Pareto frontier, component swaps, and multi-variable optimum.",
                type: "boolean",
              },
              tolerancePct: {
                description:
                  "Search only. Positive percentage up to 50 for deterministic ±tolerance% uncertainty audit and measure-first ranking.",
                type: "number",
                exclusiveMinimum: 0,
                maximum: 50,
              },
              frontier: {
                description:
                  "Search only. True or {xAxis?, budget?} (budget 12..400) to run the multi-variable Pareto frontier solver and extract contrasting knee concepts.",
                anyOf: [
                  { type: "boolean" },
                  {
                    type: "object",
                    properties: {
                      xAxis: { type: "string", minLength: 1, maxLength: 160 },
                      budget: { type: "integer", minimum: 12, maximum: 400 },
                    },
                    additionalProperties: false,
                  },
                ],
              },
              catalog: {
                description:
                  "Search only. True (auto-discover matching CSV catalogs) or {options, optimizeContinuous?} to evaluate coupled discrete hardware/architecture options across all stress cases.",
                anyOf: [
                  { type: "boolean" },
                  {
                    type: "object",
                    properties: {
                      optimizeContinuous: { type: "boolean" },
                      options: {
                        type: "array",
                        minItems: 1,
                        maxItems: 24,
                        items: {
                          type: "object",
                          required: ["name", "overrides"],
                          properties: {
                            id: {
                              type: "string",
                              minLength: 1,
                              maxLength: 128,
                            },
                            name: {
                              type: "string",
                              minLength: 1,
                              maxLength: 160,
                            },
                            overrides: {
                              type: "object",
                              minProperties: 1,
                              additionalProperties: { type: "number" },
                            },
                          },
                          additionalProperties: false,
                        },
                      },
                    },
                    additionalProperties: false,
                  },
                ],
              },
              monteCarlo: {
                description:
                  "Search only. True or {samples?, sigmaPct?, seed?, robustOptimize?} to run real-time compiled Float64 Monte Carlo yield, Process Cpk, variance drivers (R^2), and 3-sigma Robust Optimization across all stress cases.",
                anyOf: [
                  { type: "boolean" },
                  {
                    type: "object",
                    properties: {
                      samples: {
                        type: "integer",
                        minimum: 100,
                        maximum: 20000,
                      },
                      sigmaPct: {
                        type: "number",
                        exclusiveMinimum: 0,
                        maximum: 40,
                      },
                      seed: { type: "integer" },
                      robustOptimize: { type: "boolean" },
                    },
                    additionalProperties: false,
                  },
                ],
              },
            },
            required: ["id"],
            anyOf: [
              { not: { required: ["coordinates"] } },
              {
                required: ["panel"],
                not: {
                  anyOf: [
                    { required: ["row"] },
                    { required: ["sharedInputs"] },
                  ],
                },
              },
            ],
            allOf: [
              {
                anyOf: [
                  { not: { required: ["sharedInputs"] } },
                  {
                    required: ["panel"],
                    not: {
                      anyOf: [
                        { required: ["row"] },
                        { required: ["coordinates"] },
                      ],
                    },
                  },
                ],
              },
              {
                anyOf: [
                  { not: { required: ["levers"] } },
                  { required: ["panel"], not: { required: ["row"] } },
                ],
              },
              {
                anyOf: [
                  { not: { required: ["analysis"] } },
                  { required: ["panel"], not: { required: ["row"] } },
                ],
              },
              {
                anyOf: [
                  { not: { required: ["tolerancePct"] } },
                  { required: ["panel"], not: { required: ["row"] } },
                ],
              },
              {
                anyOf: [
                  { not: { required: ["monteCarlo"] } },
                  { required: ["panel"], not: { required: ["row"] } },
                ],
              },
              {
                anyOf: [
                  { not: { required: ["frontier"] } },
                  { required: ["panel"], not: { required: ["row"] } },
                ],
              },
              {
                anyOf: [
                  { not: { required: ["catalog"] } },
                  { required: ["panel"], not: { required: ["row"] } },
                ],
              },
            ],
            additionalProperties: false,
          },
          sizingClosure: {
            description:
              "Solve an implicit fixed-point sizing closure (guess input = calculated balance output with matching physical dimensions) over the accepted worksheet without introducing raw equation cycles. Returns converged value, residual, iteration history, and proposed equation text.",
            type: "object",
            required: ["inputId", "targetId"],
            properties: {
              inputId: { type: "string", minLength: 1, maxLength: 160 },
              targetId: { type: "string", minLength: 1, maxLength: 160 },
              tolerance: { type: "number", exclusiveMinimum: 0, maximum: 1 },
              maxIterations: { type: "integer", minimum: 1, maximum: 40 },
              damping: { type: "number", exclusiveMinimum: 0, maximum: 1 },
            },
            additionalProperties: false,
          },
          closures: {
            const: true,
            description:
              "List persistent sizing closure loops saved on the page (active/paused fixed-point solver loops evaluated across search maps, tornados, frontiers, swaps, and crossover plots).",
          },
          physicsLibrary: {
            const: true,
            description:
              "List built-in starter scoped physics block templates available for instantiatePhysicsBlock.",
          },
          causalLevers: {
            type: "object",
            additionalProperties: false,
            required: ["target"],
            description:
              "Compiled auto-diff sensitivity X-ray & 1-variable 'Solve to Pass' solver for any resolved equation, constraint, or subsystem model ID. Set allScenarios: true to evaluate all saved corner scenarios and solve against the limiting worst corner.",
            properties: {
              target: { type: "string", minLength: 1, maxLength: 160 },
              targetValue: { type: "number" },
              limit: { type: "integer", minimum: 1, maximum: 12 },
              allScenarios: { type: "boolean" },
            },
          },
          jointSolve: {
            description:
              "Unified multi-domain Levenberg-Marquardt joint inverse solver across ALL active worksheet constraints, 2D Blueprint clearances, State-Space/Mission ODE transient limits, and operating corners. Pass true for automatic defaults, or an options object. Returns a minimum-displacement feasible input vector when solvable, or Irreducible Infeasible Set (IIS) contradicting constraint pairs and exact technology breakthrough thresholds when a physical wall is hit.",
            anyOf: [
              { const: true },
              {
                type: "object",
                additionalProperties: false,
                properties: {
                  inputIds: {
                    type: "array",
                    minItems: 1,
                    maxItems: 10,
                    items: { type: "string", minLength: 1, maxLength: 160 },
                  },
                  includeGeometry: { type: "boolean" },
                  includeTransient: { type: "boolean" },
                  allScenarios: { type: "boolean" },
                  boundsScale: { type: "number", minimum: 1.05, maximum: 25 },
                  bounds: {
                    type: "object",
                    additionalProperties: {
                      type: "array",
                      minItems: 2,
                      maxItems: 2,
                      items: { type: "number" },
                    },
                  },
                },
              },
            ],
          },
          calibrate: {
            type: "object",
            additionalProperties: false,
            required: [
              "datasetId",
              "xColumn",
              "yColumn",
              "inputId",
              "outputId",
            ],
            description:
              "Test-Data Assimilation ('Calibrate to Reality'): fits 1–4 physical worksheet parameters to measured CSV telemetry via compiled Float64 Levenberg-Marquardt nonlinear least squares, returning before/after RMSE & R², calibrated parameter values, residuals, and any constraint/clearance/transient margin flips.",
            properties: {
              datasetId: { type: "string", minLength: 1, maxLength: 160 },
              xColumn: {
                anyOf: [
                  { type: "integer", minimum: 0 },
                  { type: "string", minLength: 1, maxLength: 160 },
                ],
              },
              yColumn: {
                anyOf: [
                  { type: "integer", minimum: 0 },
                  { type: "string", minLength: 1, maxLength: 160 },
                ],
              },
              inputId: { type: "string", minLength: 1, maxLength: 160 },
              outputId: { type: "string", minLength: 1, maxLength: 160 },
              fitInputIds: {
                type: "array",
                minItems: 1,
                maxItems: 4,
                items: { type: "string", minLength: 1, maxLength: 160 },
              },
            },
          },
          architecture: architectureQuerySchema,
          worksheetComponents: {
            const: true,
            description:
              "Page reusable scalar model instances, revisions, prefix suggestions, input bindings and output symbols for insertWorksheetComponent.",
          },
          problems: {
            const: true,
            description:
              "Page named engineering problems, saved goals, limits, stress plans, availability, adaptiveMaximum, stressMaximum, investigation IDs and discoveries. Read discovery.view for axis order, focus, pin, pause state and parent reference. See capabilities.canvas.investigations.discoveryViewSchema to save a branch through saveDiscovery.",
          },
          investigations: {
            const: true,
            description:
              "List saved candidate investigations. For each ready item, pass ids and request under its mode to candidates to rerun against the current worksheet.",
          },
          investigation: { type: "string", minLength: 1, maxLength: 160 },
          designExplorer: {
            type: "object",
            description:
              "Use options:true to discover worksheet inputs, outputs and checks. Supply a saved problem ID, plot ID or proposed space to explore shared dependencies, possible relief and paged matching designs, frontier and near misses. Read baseline to check the current design across all cases. If gridIssue prevents a grid preview, use adaptive with a problem or space. Add adaptive.stress:true to evaluate the saved stress plan or supply a preview plan. Add adaptive.improvements:true to test changes to one bound or deviation range at a time when there are no all-case matches. Use problem and live:true for liveRequest, or source and live:true for inferredProblem and liveRequest without saving. Replay attention.liveDesign with live and either problem or source with its sourceOptions. Supply a live request to hold inputs and rebalance selected variables. Inspect live.point.pass and live.match before keeping. Check relatedStudies on inferred trials for applicable saved stress studies. Add discovery:true to the live request envelope for ranked changes and risks. Add adaptive.levers:true to screen additional worksheet variables against active goal limits. Check passesAll before keeping a design.",
            properties: {
              options: {
                description:
                  "Use true for setup options and a suggested space, or seed the suggestion with an input or output ID or an array of distinct input, output and check IDs.",
                anyOf: [
                  { const: true },
                  { type: "string", minLength: 1, maxLength: 160 },
                  {
                    type: "array",
                    minItems: 1,
                    uniqueItems: true,
                    items: { type: "string", minLength: 1, maxLength: 160 },
                  },
                ],
              },
              problem: { type: "string", minLength: 1, maxLength: 160 },
              plot: { type: "string", minLength: 1, maxLength: 160 },
              space: designSpaceSchema,
              source: {
                type: "string",
                minLength: 1,
                maxLength: 160,
                description:
                  "Input, equation, plot or worksheet model ID for an inferred live design.",
              },
              sourceOptions: liveSourceOptionsSchema,
              live: { anyOf: [{ const: true }, liveRequestSchema] },
              discovery: {
                const: true,
                description:
                  "Add to a complete live request for bounded improvement and fragility tests. Review discovery.improvements, risks, evaluations and untested inputs.",
              },
              adaptive: adaptivePreviewSchema,
              limits: {
                ...designLimitsSchema,
                description:
                  designLimitsSchema.description +
                  " Defaults to saved problem limits. Supply {} to clear.",
              },
              caseIndex: {
                type: "integer",
                minimum: -1,
                description:
                  "-1 for all cases, 0 for nominal, 1..N for a named case. Defaults to saved problem focus or all cases.",
              },
            },
            oneOf: [
              { required: ["options"], maxProperties: 1 },
              { required: ["problem"], not: { required: ["options"] } },
              { required: ["plot"], not: { required: ["options"] } },
              { required: ["space"], not: { required: ["options"] } },
              { required: ["source", "live"] },
            ],
            not: { required: ["plot", "adaptive"] },
            if: { required: ["live"] },
            then: {
              anyOf: [{ required: ["problem"] }, { required: ["source"] }],
              not: {
                anyOf: [
                  ["plot"],
                  ["space"],
                  ["adaptive"],
                  ["limits"],
                  ["caseIndex"],
                  ["options"],
                  ["problem", "sourceOptions"],
                ].map((required) => ({ required })),
              },
              if: { required: ["discovery"] },
              then: { properties: { live: { type: "object" } } },
            },
            else: {
              not: {
                anyOf: [
                  { required: ["source"] },
                  { required: ["sourceOptions"] },
                  { required: ["discovery"] },
                ],
              },
            },
            additionalProperties: false,
          },
          designSpace: {
            type: "object",
            description:
              "Preview a search in base units. Use a grid index for case margins and caseIndex for scoped counts. Read probe.vsHeld to compare with the held point.",
            properties: {
              space: designSpaceSchema,
              index: { type: "integer", minimum: 0 },
              caseIndex: {
                description:
                  "0 for nominal, 1..N for a named case, all for the full study. Defaults to the study focus.",
                anyOf: [{ type: "integer", minimum: 0 }, { const: "all" }],
              },
            },
            required: ["space"],
            additionalProperties: false,
          },
          indexedCsv: {
            type: "object",
            properties: {
              dataset: { type: "string", minLength: 1, maxLength: 160 },
              analysis: {
                anyOf: [{ const: true }, indexedAnalysisSchema],
                description:
                  "Use true to inspect the saved query, or supply a full analysis to preview it. Output columns index projected query results.",
              },
              fit: {
                anyOf: [{ const: true }, indexedFitSchema],
                description:
                  "Discover a saved model's inputs with true or preview a least-squares fit over the filtered and selected observations. Add curve:true to a preview for predictions between observations.",
              },
              curve: {
                const: true,
                description:
                  "With a fit preview, page model predictions and confidence bounds across the measured range.",
              },
              metrics: {
                type: "array",
                minItems: 1,
                items: indexedMetricSchema,
                description:
                  "Preview metrics on filtered, selected records before grouping. Requires analysis. Metric columns use projected and derived indices.",
              },
              membersOf: {
                type: "integer",
                minimum: 1,
                description:
                  "One-based result group whose contributing rows to inspect.",
              },
              valueOffset: {
                type: "integer",
                minimum: 0,
                description:
                  "Continue one long cell in UTF-16 code units, using a single column and limit 1.",
              },
              columns: {
                type: "array",
                maxItems: 100,
                minItems: 1,
                uniqueItems: true,
                items: { type: "integer", minimum: 0 },
              },
              view: {
                type: "object",
                properties: {
                  x: { type: "integer", minimum: 0 },
                  y: { type: "integer", minimum: 0 },
                  start: { type: "integer", minimum: 1 },
                  end: { type: "integer", minimum: 1 },
                },
                required: ["x", "y", "start", "end"],
                additionalProperties: false,
              },
              buckets: { type: "integer", minimum: 1, maximum: 100 },
            },
            required: ["dataset"],
            allOf: [
              {
                anyOf: [
                  { not: { required: ["curve"] } },
                  {
                    required: ["fit"],
                    properties: { fit: { type: "object" } },
                  },
                ],
              },
            ],
            anyOf: [
              {
                required: ["fit"],
                not: {
                  anyOf: [
                    { required: ["analysis"] },
                    { required: ["view"] },
                    { required: ["columns"] },
                    { required: ["valueOffset"] },
                    { required: ["membersOf"] },
                    { required: ["buckets"] },
                    { required: ["metrics"] },
                  ],
                },
              },
              {
                required: ["view"],
                not: {
                  anyOf: [
                    { required: ["columns"] },
                    { required: ["valueOffset"] },
                    { required: ["fit"] },
                    { required: ["metrics"] },
                    { required: ["analysis"] },
                    { required: ["membersOf"] },
                  ],
                },
              },
              {
                required: ["analysis"],
                not: {
                  anyOf: [
                    { required: ["view"] },
                    { required: ["fit"] },
                    { required: ["membersOf", "buckets"] },
                  ],
                },
              },
              {
                not: {
                  anyOf: [
                    { required: ["view"] },
                    { required: ["fit"] },
                    { required: ["metrics"] },
                    { required: ["buckets"] },
                    { required: ["membersOf"] },
                    { required: ["analysis"] },
                  ],
                },
              },
            ],
            additionalProperties: false,
          },
          csvChart: { type: "string", minLength: 1, maxLength: 160 },
          csvBin: { type: "integer", minimum: 0 },
          candidates: {
            type: "object",
            properties: {
              ids: {
                type: "array",
                description:
                  "Saved scenario IDs for comparison, in column order. Supply an exact exploration to also include the trial.",
                items: { type: "string", minLength: 1, maxLength: 160 },
                uniqueItems: true,
                minItems: 1,
              },
              robustnessInputs: {
                type: "object",
                description:
                  "Discover inputs and outputs for a saved study. Optionally select an output ID to inspect its unit and objective.",
                properties: {
                  plot: candidateScope.properties.plot,
                  output: worksheetObject.properties.id,
                },
                required: ["plot"],
                additionalProperties: false,
              },
              crossoverOptions: {
                type: "object",
                description:
                  "Discover shared assumptions and initial ranges for an output in a saved study.",
                properties: {
                  plot: candidateScope.properties.plot,
                  output: worksheetObject.properties.id,
                },
                required: ["plot", "output"],
                additionalProperties: false,
              },
              interactions: candidateInteractions,
              combinations: candidateCombinations,
              crossover: candidateCrossover,
              crossoverPoint: {
                type: "object",
                description:
                  "With crossover, request the replayable exploration of one sampled design. Pass the pair ID and the full points.items[].value in authored units. For a two-axis map also include the full points.items[].y.",
                properties: {
                  design: worksheetObject.properties.id,
                  value: { type: "number" },
                  y: { type: "number" },
                },
                required: ["design", "value"],
                additionalProperties: false,
              },
              robustness: candidateRobustness,
              robustSearch: candidateSearch,
              assumptionDiscovery: candidateDiscovery,
              tradeSpace: {
                type: "object",
                description:
                  "Choose distinct X and Y IDs from candidates.metrics.items and a preferred direction for each.",
                properties: {
                  x: { type: "string", minLength: 1, maxLength: 160 },
                  y: { type: "string", minLength: 1, maxLength: 160 },
                  xMode: { type: "string", enum: ["min", "max"] },
                  yMode: { type: "string", enum: ["min", "max"] },
                  scope: candidateScope,
                  check: {
                    type: "string",
                    minLength: 1,
                    maxLength: 160,
                    description:
                      "Requirement ID from the comparison's checks. Returns its editable upstream inputs in tradeSpace.drivers and displayed readings in points[].driverValues.",
                  },
                },
                required: ["x", "y", "xMode", "yMode"],
                additionalProperties: false,
              },
            },
            required: ["ids"],
            anyOf: [
              { not: { required: ["crossoverPoint"] } },
              {
                required: ["crossover"],
                properties: {
                  crossover: { required: ["second"] },
                  crossoverPoint: { required: ["y"] },
                },
              },
              {
                required: ["crossover"],
                properties: {
                  crossover: { not: { required: ["second"] } },
                  crossoverPoint: { not: { required: ["y"] } },
                },
              },
            ],
            additionalProperties: false,
          },
          answer: {
            type: "boolean",
            description:
              "Read the answer page: its text, choices, assumptions, checks and where each assumption changes the outcome.",
          },
          compareScenarios: {
            type: "object",
            properties: {
              left: { type: "string", minLength: 1, maxLength: 160 },
              right: { type: "string", minLength: 1, maxLength: 160 },
            },
            required: ["left", "right"],
            additionalProperties: false,
          },
          tabIds: {
            type: "array",
            minItems: 1,
            maxItems: 2,
            uniqueItems: true,
            items: { type: "string", minLength: 1, maxLength: 80 },
          },
          plotModel: {
            type: "object",
            properties: {
              plot: { type: "string", minLength: 1, maxLength: 160 },
            },
            required: ["plot"],
            additionalProperties: false,
          },
          trialTarget: {
            type: "object",
            description:
              "Solve for a displayed worksheet result by varying one input at a time. Include an exact exploration to start from a temporary trial. Omit target for the current result and inputs to discover every editable driver.",
            properties: {
              output: { type: "string", minLength: 1, maxLength: 160 },
              target: {
                type: "number",
                description: "Desired result in its displayed unit.",
              },
              near: {
                type: "number",
                description:
                  "Branch preference for drivers[].pull in the authored input unit. Requires a target and one explicit input whose range contains near. Defaults to the current trial input.",
              },
              unit: { type: "string", maxLength: 160 },
              inputs: targetInputs,
            },
            required: ["output"],
            additionalProperties: false,
          },
          jointTargetInputs: {
            type: "object",
            description:
              "List editable inputs driving these outputs or the saved study requirements. Read items, pagination and optional study with case overrides and constants.",
            properties: {
              outputs: {
                type: "array",
                minItems: 1,
                uniqueItems: true,
                items: { type: "string", minLength: 1, maxLength: 160 },
              },
              plot: { type: "string", minLength: 1, maxLength: 160 },
            },
            required: ["outputs"],
            additionalProperties: false,
          },
          jointTarget: {
            ...jointTarget,
            properties: {
              ...jointTarget.properties,
              tradeoffs: {
                const: true,
                description:
                  "For two or more goals, search after a miss for verified designs with one goal relaxed. Page tradeoffs.rows with top-level offset and limit. Replace the goal at row.output with row.goal to replay row.solution.",
              },
            },
            anyOf: [
              { not: { required: ["tradeoffs"] } },
              { properties: { goals: { minItems: 2 } } },
            ],
          },
          jointBoundary: {
            ...jointTarget,
            description:
              "Hold one free input at successive values while retuning the others for the same goals and optional study. Inspect any necessary bounds derived from equations separately from numerical matches. A step with excluded records a whole interval ruled out by retesting the equations. Use top-level offset and limit to page through points.",
            properties: {
              ...jointTarget.properties,
              inputs: { ...targetInputs, minItems: 2 },
              axis: {
                type: "string",
                minLength: 1,
                maxLength: 160,
                description:
                  "The stable input ID to sweep, chosen from inputs.",
              },
              samples: {
                type: "integer",
                minimum: 2,
                maximum: 100,
                description:
                  "Uniform sample count including both endpoints. Defaults to 9. The search can add points near transitions and known solutions.",
              },
            },
            required: [...jointTarget.required, "axis"],
          },
          jointSensitivity: {
            ...jointTarget,
            description:
              "Compare a jointTarget baseline with independently adding each group of editable inputs. Use one axis per group to compare single assumptions or several to vary them together. Reuse the same goals, ranges, study and exact exploration. Pages of groups are ranked independently.",
            properties: {
              ...jointTarget.properties,
              groups: {
                type: "array",
                minItems: 1,
                uniqueItems: true,
                items: targetInputs,
                description:
                  "Distinct groups of additional inputs from jointTargetInputs. Exclude inputs already free in the baseline. Use top-level offset and limit to page through groups.",
              },
            },
            required: [...jointTarget.required, "groups"],
          },
          exploration: {
            type: "object",
            properties: {
              fromScenario: {
                type: "string",
                minLength: 1,
                maxLength: 160,
                description:
                  "Seed the trial with the assignments of this scenario ID. Override individual values with value and others. The primary value must fit the range.",
              },
              input: { type: "string", minLength: 1, maxLength: 160 },
              output: { type: "string", minLength: 1, maxLength: 160 },
              low: { type: "number" },
              high: { type: "number" },
              step: { type: "number", exclusiveMinimum: 0 },
              unit: { type: "string", maxLength: 160 },
              value: {
                type: "number",
                description:
                  "Exact trial input within the range, in authored units.",
              },
              reference: {
                type: "number",
                description:
                  "Optional comparison input in the same units, even outside this range.",
              },
              others: {
                type: "array",
                description:
                  "Other assigned inputs held fixed during this sweep. IDs must be distinct. Use each input’s own authored unit. Omitted references use accepted values when comparing.",
                items: {
                  type: "object",
                  properties: {
                    input: { type: "string", minLength: 1, maxLength: 160 },
                    value: { type: "number" },
                    unit: { type: "string", maxLength: 160 },
                    reference: { type: "number" },
                    low: { type: "number" },
                    high: { type: "number" },
                    step: { type: "number", exclusiveMinimum: 0 },
                  },
                  required: ["input", "value"],
                  additionalProperties: false,
                },
              },
            },
            required: ["input", "low", "high"],
            additionalProperties: false,
          },
          modelControls: {
            type: "object",
            properties: {
              model: { type: "string", minLength: 1, maxLength: 160 },
            },
            required: ["model"],
            additionalProperties: false,
          },
          exteriorSources: {
            type: "object",
            properties: {
              model: { type: "string", minLength: 1, maxLength: 160 },
              kind: { enum: ["equation", "response", "artifact"] },
            },
            required: ["model", "kind"],
            additionalProperties: false,
          },
          authoring: {
            type: "object",
            description:
              "Preview your worksheet source and unit or variable completions, optionally replacing a region by ID. The UTF-16 caret offset defaults to the end. Does not read user drafts or change the worksheet.",
            properties: {
              id: worksheetObject.properties.id,
              text: { type: "string", minLength: 1, maxLength: 1200 },
              caret: { type: "integer", minimum: 0, maximum: 1200 },
            },
            required: ["text"],
            additionalProperties: false,
          },
          inspector: {
            ...worksheetObject,
            description:
              "Read the accepted source, direct bindings, governing inputs, downstream check margins and consumers. Page related rows with offset and limit.",
          },
          xray: {
            ...worksheetObject,
            properties: {
              ...worksheetObject.properties,
              direction: {
                type: "string",
                enum: ["upstream", "both", "downstream"],
                description:
                  "Worksheet rows only: return relationship lens levels, direct source IDs, shared flags and group membership.",
              },
            },
            description:
              "Trace a worksheet input, equation, check, plot or worksheet model by ID. Read xray.rows and follow xray.pagination with offset and limit. Leaves the user's view unchanged.",
          },
          layout: {
            type: "object",
            properties: {
              scope: { type: "string", minLength: 1, maxLength: 160 },
              width: { type: "number", minimum: 320, maximum: 5000 },
            },
            additionalProperties: false,
          },
          measurement: {
            type: "object",
            properties: {
              dataset: { type: "string", minLength: 1, maxLength: 160 },
              row: { type: "integer", minimum: 1 },
            },
            required: ["dataset", "row"],
            additionalProperties: false,
          },
          deletionIds: {
            type: "array",
            minItems: 1,
            maxItems: 128,
            uniqueItems: true,
            items: { type: "string", minLength: 1, maxLength: 160 },
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "inspect_plot",
      label: "Read plot data",
      description:
        "Read worksheet plot series and the actual sampled range (Response and Data), sourceIds (Equations), checkIds (Checks), or retained analysis/sampling outcomes and their evidence currency. Use compareSamples with two distinct zero-based indices from 0 to 80 for endpoint differences and slopes. Read settings for configurePlot. Read series[].mark and scenarioSeries for Designs. For live worksheet plots, offset and limit page outputOptions, measurementOptions, measured points, scenarioSeries and series with seriesPagination independently. Never runs a computation. Discover the ID with inspect_canvas.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", minLength: 1, maxLength: 160 },
          compareSamples: {
            type: "object",
            properties: {
              from: { type: "integer", minimum: 0, maximum: 80 },
              to: { type: "integer", minimum: 0, maximum: 80 },
            },
            required: ["from", "to"],
            additionalProperties: false,
          },
          offset: { type: "integer", minimum: 0 },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
    {
      name: "look_at_canvas",
      label: "Look at canvas",
      description:
        "Read a bounded image of the canvas viewport, one visible representation (id), or up to 16 visible representations in their canvas arrangement (ids). For object images, choose a white (default) or dark background. Excludes assistant/settings and page chrome. Images go to the configured provider. Read inspect_canvas for exact IDs and world coordinates.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", minLength: 1, maxLength: 160 },
          ids: {
            type: "array",
            minItems: 1,
            maxItems: 16,
            uniqueItems: true,
            items: { type: "string", minLength: 1, maxLength: 160 },
          },
          background: { type: "string", enum: ["white", "dark"] },
        },
        oneOf: [
          { required: ["id"] },
          { required: ["ids"] },
          {
            not: {
              anyOf: [
                { required: ["id"] },
                { required: ["ids"] },
                { required: ["background"] },
              ],
            },
          },
        ],
        additionalProperties: false,
      },
    },
    {
      name: "capabilities",
      label: "Read edit capabilities",
      description:
        "Read the schemas that most edits need, and the names of further operations and topics. Pass operations or topics for their details.",
      parameters: {
        type: "object",
        properties: {
          operations: {
            type: "array",
            maxItems: 12,
            items: { type: "string", maxLength: 80 },
          },
          topics: {
            type: "array",
            maxItems: 6,
            items: { type: "string", maxLength: 80 },
          },
          full: {
            type: "boolean",
            description: "The whole document, about 260 KB.",
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "prepare_edit",
      label: "Prepare canvas edit",
      description:
        "Validate 1–50 canvas edits against their expected document. Review edits mode stages a proposal; Edit without review mode applies it immediately, with Undo. Check the returned status. Pending proposals include review.changedIds, review.effectIds, impact (additional affected plots and worksheet models), diff and validation. Does not execute computations. Read capabilities for the exact batch schema first.",
      parameters: {
        type: "object",
        properties: {
          explanation: { type: "string", maxLength: 5000 },
          batch: {
            type: "object",
            properties: {
              expectedDocumentId: { type: "string" },
              edits: {
                type: "array",
                minItems: 1,
                maxItems: 50,
                items: { type: "object", additionalProperties: true },
              },
            },
            required: ["expectedDocumentId", "edits"],
            additionalProperties: false,
          },
        },
        required: ["explanation", "batch"],
        additionalProperties: false,
      },
    },
  ]
    .filter((tool) => images || tool.name !== "look_at_canvas")
    .filter((tool) => canvasToolAllowed(tool.name, permissions))
    .map((tool) => ({
      ...tool,
      async execute(_id, args, signal) {
        if (tool.name === "capabilities") {
          const full = await call(tool.name, {}, signal);
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(shapeCapabilities(full, args)),
              },
            ],
            details: {},
          };
        }
        const result = await call(tool.name, args, signal);
        if (tool.name === "look_at_canvas") {
          if (
            result?.mimeType !== "image/jpeg" ||
            typeof result.data !== "string" ||
            !result.data.length ||
            result.data.length > 1_500_000 ||
            !/^[A-Za-z0-9+/]+={0,2}$/.test(result.data)
          )
            throw Error("Invalid bounded canvas image");
          const { data, ...metadata } = result;
          return {
            content: [
              { type: "text", text: JSON.stringify(metadata) },
              { type: "image", data, mimeType: result.mimeType },
            ],
            details: metadata,
          };
        }
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          details: {},
        };
      },
    }));
}
