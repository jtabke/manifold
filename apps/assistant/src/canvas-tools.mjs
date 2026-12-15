import { designSpaceSchema } from "../../canvas/src/regions/designSpaceSchema.ts";
import { indexedFitSchema } from "../../canvas/src/regions/indexedFitSchema.ts";
import { indexedMetricSchema } from "../../canvas/src/regions/indexedMetricSchema.ts";
import { indexedAnalysisSchema } from "../../canvas/src/regions/indexedAnalysisSchema.ts";
import { CANVAS_PERMISSIONS, canvasToolAllowed } from "./canvas-settings.mjs";

const emptyParameters = {
  type: "object",
  properties: {},
  additionalProperties: false,
};
const worksheetObject = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1, maxLength: 160 },
  },
  required: ["id"],
  additionalProperties: false,
};
const targetInputs = {
  type: "array",
  minItems: 1,
  description:
    "Search only these distinct input IDs within their authored-unit ranges.",
  items: {
    type: "object",
    properties: {
      input: { type: "string", minLength: 1, maxLength: 160 },
      low: { type: "number" },
      high: { type: "number" },
      unit: { type: "string", maxLength: 160 },
    },
    required: ["input", "low", "high"],
    additionalProperties: false,
  },
};
const candidateScope = {
  type: "object",
  description:
    "Use a saved study from candidates.studies for exact candidate stress tests. Omit to check all worksheet constraints without stress cases.",
  properties: {
    plot: { type: "string", minLength: 1, maxLength: 160 },
    caseIndex: {
      description:
        "0 for nominal, 1..N for a named case, all for worst-case goals and all-case eligibility.",
      anyOf: [{ type: "integer", minimum: 0 }, { const: "all" }],
    },
  },
  required: ["plot", "caseIndex"],
  additionalProperties: false,
};
const candidateRobustness = {
  type: "object",
  description:
    "Compare the same independent, stratified uniform deviations across designs and cases. Include an exact exploration to assess the trial too. Read baseline, counts, percentiles, worst draw and paired driver flips in paged rows.",
  properties: {
    ...candidateScope.properties,
    output: {
      ...worksheetObject.properties.id,
      description:
        "Choose an output from robustnessInputs.outputs.items. Defaults to the saved study objective.",
    },
    ranges: {
      ...targetInputs,
      description:
        "Add deviations in authored units after applying case overrides. Choose distinct inputs from robustnessInputs.inputs.items. Every range must increase and include zero.",
      items: {
        ...targetInputs.items,
        properties: {
          ...targetInputs.items.properties,
          low: { type: "number", maximum: 0 },
          high: { type: "number", minimum: 0 },
        },
      },
    },
    corners: {
      type: "boolean",
      description:
        "Set true to test all combinations of low and high deviations. Off by default. Inspect rows[].corners separately from draws. Even passing every corner cannot certify the interior.",
    },
    samples: { type: "integer", minimum: 2, maximum: 10000 },
    seed: { type: "integer", minimum: 0, maximum: 4294967295 },
    target: {
      type: "object",
      description:
        "Optional inclusive threshold on the selected output in its displayed unit. Study requirements still apply.",
      properties: {
        value: { type: "number" },
        mode: { type: "string", enum: ["atLeast", "atMost"] },
        unit: { type: "string", maxLength: 160 },
      },
      required: ["value", "mode"],
      additionalProperties: false,
    },
  },
  required: ["plot", "caseIndex", "ranges", "samples", "seed"],
  additionalProperties: false,
};
const candidateSearch = {
  ...candidateRobustness,
  description:
    "Optimize a single fixed design against the baseline, shared draws and optional endpoints. Absolute nominal inputs may overlap the deviation ranges. Inspect paged options, verified worst readings, contributions and each option's exploration for replay.",
  properties: {
    ...candidateRobustness.properties,
    from: {
      ...worksheetObject.properties.id,
      description:
        "A saved ID in candidates.ids or trial with an exact exploration.",
    },
    inputs: {
      ...targetInputs,
      description:
        "Absolute nominal bounds for adjustable inputs in authored units. Use distinct IDs from robustnessInputs.inputs.items. Other inputs keep the selected design's assignments.",
    },
  },
  required: [...candidateRobustness.required, "from", "inputs"],
};
const jointTarget = {
  type: "object",
  description:
    "Search the listed inputs together at the worksheet or an exact exploration. With study, matched requires every selected case to meet all goals and saved requirements. Case overrides take precedence. Check worksheet results separately.",
  properties: {
    study: {
      type: "object",
      description:
        "Discover saved Design Space plots and their cases in candidates.studies.",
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
        "Read paged drawing marks, representation IDs/world geometry, groups, plots, cursor invocation point and current viewport. Read scenarios. Use candidates with distinct scenario ids for paged side-by-side values and margins, or compareScenarios with left and right scenario IDs. Read candidates.studies for stress cases. Use candidates.robustnessInputs for eligible inputs and outputs, then candidates.robustness for paired uncertainty comparisons on the same cases. Use candidates.robustSearch to optimize one design for the worst case across shared draws and optional endpoint tests. Pass options[].exploration back to preview the full design. Use candidates.assumptionDiscovery to test single bound changes and identify measurements that affect the outcome. Add candidates.tradeSpace.scope and check for case results and check drivers. Add exploration.fromScenario to try a saved design. Discover numeric IDs in candidates.metrics.items. Add candidates.tradeSpace for coordinates, checks and the eligible Pareto frontier. An exact exploration joins the matrix and trade space as a trial. Read attention.candidateShelf for the visible selection. Pass tabIds with one or two IDs from attention.tabs to read or compare worksheet scopes or dashboard model IDs and connections. Read attention.presentation for zoom and model detail overrides. Pass inspector: {id} for direct links and fold state. Use xray: {id} to trace inputs, equations, consumers, plots and checks through folded worksheet math. Pass plotModel: {plot} to preview createModelFromPlot, or modelControls: {model} to read adjustable inputs, values, units and suggested ranges. Pass exploration with a worksheet input ID, low and high in authored units and optional output equation ID, step and matching unit to sample the response. Add an in-range value and optional reference to compare downstream results and checks in exploration.trial.rows. Hold additional inputs with exploration.others, each with an input ID, value and optional reference in its own authored unit. Read attention.workspaceStyle and attention.exploration for the active Focus trial. Use trialTarget with an output equation ID and optional target in result display units to compare single-input solutions and checks at the worksheet or exact exploration. Read attention.trialTarget for an open target. Discover editable drivers and study constants using jointTargetInputs with equation outputs and optional study plot. Use jointTarget with goals and input ranges for a simultaneous search. Add jointTarget.study with a saved plot and selected case indices to meet targets and requirements across those cases. Only listed inputs may move. Read attention.jointTarget to reproduce an open search. Use jointSensitivity to compare additional input groups against that search. Read attention.jointSensitivity for the open comparison. Use jointBoundary to sweep an input while retuning the others. Inspect any necessary bounds separately from sampled solutions. Read attention.jointBoundary and attention.boundaryPoint for the open profile and selection. Built-in chat offers this range for the user to open in Vary. Read worksheetModels[].appearance and pass exteriorSources: {model,kind} for eligible equation, response or artifact IDs. Pass layout: {} to preview organizeWorkspace or specify layout.scope (worksheet model ID) or layout.width (320–5000 canvas pixels). Read liveViews and pass liveView:{id} for its configuration and paged selection. Include panel to inspect values, units and paged rows. Include a one-based result row to page contributing source records. Pass investigation with a plot or CSV ID to read its views, selection, design map, components, designOptions, suggested.space, and saved Design Space results and rankings. Read capabilities.canvas.investigations.designSpace for setDesignSpace and keepDesignPoint. Discover datasets, their csvView, and linked measurement sources. For indexedDatasets pass indexedCsv with dataset and optional zero-based columns for paged rows, or view for sampled points. Read indexedDatasets[].links for linked IDs, driver and its selection. Pass indexedCsv.analysis with a full analysis to preview, or true for the saved query. Both honor the peer filter when indexedCsv.filteredBy is present. For a saved analysis with model, use indexedCsv:{dataset,fit:true} to discover observation columns and adjustable parameters, then indexedCsv:{dataset,fit:{observed,parameters,unit?}} to preview a worksheet fit. Read capabilities.canvas.indexedFit before using applyIndexedFit. Read indexedDatasets[].bindings for live worksheet quantities. Include indexedCsv.metrics with an analysis to preview statistics or fits on filtered records including the active selection on its driver. Add membersOf for a grouped result row or buckets to sample visual marks. Pass csvChart with a dataset ID for paged chart values or histogram bins. For a histogram include csvBin with a zero-based bin index for paged one-based source rows. Pass measurement with a dataset ID and 1-based data row for numeric cells. Pass deletionIds to list objects that would block deleting those worksheet regions, drawings or live plots. At most 100 objects per page; use pagination.hasMore and offset to continue. Long strokes show 64 points and their full pointCount; use images for complete appearance. No edits or artifact execution.",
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
          liveView: {
            type: "object",
            properties: {
              id: { type: "string", minLength: 1, maxLength: 160 },
              panel: { type: "string", minLength: 1, maxLength: 128 },
              row: { type: "integer", minimum: 1 },
            },
            required: ["id"],
            additionalProperties: false,
          },
          investigation: { type: "string", minLength: 1, maxLength: 160 },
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
              robustness: candidateRobustness,
              robustSearch: candidateSearch,
              assumptionDiscovery: {
                ...candidateSearch,
                description:
                  "Check which single nominal bound changes yielded passing alternatives. Inspect reference and alternatives.items with replayable explorations. Read measurements.items for observed pass changes when scaling one deviation range on the fixed reference.",
                properties: {
                  ...candidateSearch.properties,
                  expansion: {
                    type: "number",
                    exclusiveMinimum: 0,
                    description:
                      "Maximum extra distance to probe beyond each nominal bound as a fraction of its range width. For 10–12 V, 0.1 allows an extra 0.2 V on one side at a time.",
                  },
                },
                required: [...candidateSearch.required, "expansion"],
              },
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
            additionalProperties: false,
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
          jointTarget,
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
          inspector: worksheetObject,
          xray: {
            ...worksheetObject,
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
        "Discover the supported edit operations and exact JSON batch schema.",
      parameters: emptyParameters,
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
