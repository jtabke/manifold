export const worksheetObject = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1, maxLength: 160 },
  },
  required: ["id"],
  additionalProperties: false,
};
export const targetInputs = {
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
export const candidateScope = {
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
export const candidateRobustness = {
  type: "object",
  description:
    "Compare the same independent, stratified uniform deviations across designs and cases. Include an exact exploration to assess the trial too. Read overall (pass, worst and limiting caseName across baseline, draws and any extremes), baseline, counts, percentiles, worst draw and paired driver flips in paged rows.",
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
export const candidateSearch = {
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
export const candidateDiscovery = {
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
};
export const candidateInteractions = {
  type: "object",
  description:
    "Search pairs of shared inputs for a change in leader, check or target missed by moving either input alone. Page findings.items and use each request as crossover for the map.",
  properties: {
    ...candidateScope.properties,
    pair: {
      type: "array",
      minItems: 2,
      maxItems: 2,
      uniqueItems: true,
      description:
        "Two saved IDs in candidates.ids, or one saved ID and trial with an exact exploration.",
      items: worksheetObject.properties.id,
    },
    output: worksheetObject.properties.id,
    outputUnit: { type: "string", maxLength: 160 },
    mode: { type: "string", enum: ["min", "max"] },
    target: { type: "number" },
  },
  required: ["plot", "caseIndex", "pair", "output", "mode"],
  additionalProperties: false,
};

export const candidateCombinations = {
  ...candidateInteractions,
  description:
    "Search combinations of shared inputs for a joint change. Page findings.items and inspect changes, baseline, combined, without and verifiedSubsets. Replay request as crossover, retaining held inputs.",
};

const crossoverAxis = {
  ...targetInputs.items,
  properties: {
    ...targetInputs.items.properties,
    samples: {
      type: "integer",
      minimum: 2,
      maximum: 5000,
      description:
        "Initial count on a sweep or axis length on a map. The product of map axis lengths must fit the budget for the selected cases and checks.",
    },
  },
  required: [...targetInputs.items.required, "unit", "samples"],
};

export const candidateCrossover = {
  type: "object",
  description:
    "Sweep a shared assumption across two designs, or include second to map two assumptions together. Bounds and held values use authored units. Target uses the displayed output unit. Case overrides take precedence. Page points.items and, on one-axis sweeps, events.items.",
  properties: {
    ...candidateInteractions.properties,
    ...crossoverAxis.properties,
    second: crossoverAxis,
    held: {
      type: "array",
      description:
        "Additional shared inputs fixed in every cell of this map. Use distinct IDs outside the two axes.",
      items: {
        type: "object",
        properties: {
          input: worksheetObject.properties.id,
          value: { type: "number" },
          unit: targetInputs.items.properties.unit,
        },
        required: ["input", "value", "unit"],
        additionalProperties: false,
      },
    },
  },
  required: [...candidateInteractions.required, ...crossoverAxis.required],
  anyOf: [{ not: { required: ["held"] } }, { required: ["second"] }],
  additionalProperties: false,
};

export const savedInvestigationRequest = {
  description:
    "Save a comparison, search, crossover or assumption check with saved scenario IDs. Run it via inspect_canvas.candidates.",
  anyOf: [
    candidateRobustness,
    candidateSearch,
    candidateDiscovery,
    candidateCrossover,
  ],
  properties: { pair: { items: { not: { const: "trial" } } } },
  not: { required: ["from"], properties: { from: { const: "trial" } } },
};
