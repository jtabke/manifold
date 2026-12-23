import {
  type ArchitectureMatrixSpec,
  type CrossoverSpec,
  validateCrossoverSpec,
  validateMatrixSpec,
} from "./architectureTrade.ts";
import {
  type MissionProfileSpec,
  missionSpecReferences,
  validateMissionSpec,
} from "./missionProfile.ts";
import {
  type BlueprintSpec,
  blueprintSpecReferences,
  validateBlueprintSpec,
} from "./parametricBlueprint.ts";
import {
  type CatalogSynthesizerSpec,
  synthesizerSpecReferences,
  validateSynthesizerSpec,
} from "./catalogSynthesizer.ts";
import {
  type ExternalComputeNodeSpec,
  externalNodeReferences,
  validateExternalNodeSpec,
} from "./externalCompute.ts";
import { sameJson } from "./immutableJson.ts";
import type { Page } from "./document.ts";
import { readCsv } from "./dataSources.ts";
import {
  type CustomVisualSpec,
  customVisualSchema,
  validateCustomVisual,
} from "./customVisual.ts";
import {
  type LiveQuery,
  liveQuerySchema,
  queryReferences,
  validateLiveQuery,
  describeLiveQuery,
} from "./liveTable.ts";

export type LivePanel = { id: string; title?: string; span?: number } & (
  | {
      kind: "value" | "plot" | "map" | "space" | "instruments" | "goal";
      source: string;
    }
  | { kind: "search"; source: string; entry?: string }
  | { kind: "crossover"; crossover: CrossoverSpec }
  | { kind: "matrix"; matrix: ArchitectureMatrixSpec }
  | { kind: "mission"; mission: MissionProfileSpec }
  | { kind: "blueprint"; blueprint: BlueprintSpec }
  | { kind: "synthesizer"; synthesizer: CatalogSynthesizerSpec }
  | { kind: "external"; external: ExternalComputeNodeSpec }
  | { kind: "custom"; query: LiveQuery; visual: CustomVisualSpec }
  | {
      kind: "table" | "scatter" | "line" | "bar";
      query: LiveQuery;
      x?: number;
      y?: number;
    }
);
export type LiveView = {
  title: string;
  width: number;
  height: number;
  columns: number;
  panels: LivePanel[];
  selection?: { id: string; row: number }[];
};

const idSchema = {
  type: "string",
  minLength: 1,
  maxLength: 128,
  pattern: "\\S",
};
const titleSchema = { ...idSchema, maxLength: 160 };
const index = { type: "integer", minimum: 0 };
const dimensions = {
  width: { type: "integer", minimum: 320 },
  height: { type: "integer", minimum: 220 },
  columns: { type: "integer", minimum: 1 },
};
const panelBase = {
  id: idSchema,
  title: titleSchema,
  span: dimensions.columns,
};
const panelSchema = (
  kinds: string[],
  properties: object,
  required: string,
) => ({
  type: "object",
  additionalProperties: false,
  required: ["id", "kind", required],
  properties: { ...panelBase, kind: { enum: kinds }, ...properties },
});
const crossoverSchema = {
  type: "object",
  additionalProperties: false,
  required: ["sweepId", "low", "high", "metricId", "series"],
  properties: {
    sweepId: idSchema,
    low: { type: "number" },
    high: { type: "number" },
    steps: { type: "integer", minimum: 5, maximum: 41 },
    metricId: idSchema,
    goalTarget: { type: "number" },
    higherIsBetter: { type: "boolean" },
    series: {
      type: "array",
      minItems: 2,
      maxItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label"],
        properties: {
          id: idSchema,
          label: titleSchema,
          problemId: idSchema,
          variant: {
            type: "object",
            additionalProperties: false,
            required: ["modelId", "variantId"],
            properties: { modelId: idSchema, variantId: idSchema },
          },
          overrides: {
            type: "object",
            additionalProperties: { type: "number" },
          },
        },
      },
    },
  },
};
const matrixSchema = {
  type: "object",
  additionalProperties: false,
  required: ["problemId"],
  properties: {
    problemId: idSchema,
    includeStudies: { type: "boolean" },
    includeVariants: { type: "boolean" },
    includeCatalog: { type: "boolean" },
  },
};
const missionSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    mode: { enum: ["aerospace", "state-space"] },
    problemId: idSchema,
    energyStore: { enum: ["battery", "fuel", "hybrid"] },
    massId: idSchema,
    payloadId: idSchema,
    capacityWhId: idSchema,
    fuelMassId: idSchema,
    hoverPowerId: idSchema,
    cruisePowerId: idSchema,
    cruiseSpeedId: idSchema,
    initialMassKg: { type: "number" },
    capacityWh: { type: "number" },
    fuelMassKg: { type: "number" },
    fuelLhvWhPerKg: { type: "number" },
    fuelEta: { type: "number" },
    nominalVoltageV: { type: "number" },
    internalResistanceOhm: { type: "number" },
    minVoltageV: { type: "number" },
    minSocPct: { type: "number" },
    ambientTempC: { type: "number" },
    maxTempC: { type: "number" },
    motorEta: { type: "number" },
    motorThermalMassJPerK: { type: "number" },
    motorCoolingWPerK: { type: "number" },
    segments: {
      type: "array",
      minItems: 0,
      maxItems: 16,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "kind"],
        properties: {
          id: idSchema,
          name: { ...idSchema, maxLength: 80 },
          kind: {
            enum: ["hover", "climb", "cruise", "drop", "return", "loiter"],
          },
          durationS: { type: "number" },
          distanceM: { type: "number" },
          speedMps: { type: "number" },
          powerId: idSchema,
          powerW: { type: "number" },
          powerScale: { type: "number" },
          payloadDropKg: { type: "number" },
          coolingFactor: { type: "number" },
        },
      },
    },
    states: {
      type: "array",
      minItems: 1,
      maxItems: 24,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "unit"],
        properties: {
          id: idSchema,
          name: { ...idSchema, maxLength: 64 },
          unit: { type: "string", maxLength: 24 },
          initial: { type: "number" },
          initialId: idSchema,
          min: { type: "number" },
          minId: idSchema,
          max: { type: "number" },
          maxId: idSchema,
          color: { type: "string", maxLength: 32 },
        },
      },
    },
    phases: {
      type: "array",
      minItems: 1,
      maxItems: 32,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name", "rates"],
        properties: {
          id: idSchema,
          name: { ...idSchema, maxLength: 80 },
          durationS: { type: "number" },
          durationId: idSchema,
          rates: {
            type: "object",
            additionalProperties: {
              type: "object",
              additionalProperties: false,
              properties: {
                rate: { type: "number" },
                rateId: idSchema,
                rateScale: { type: "number" },
                decay: { type: "number" },
                decayId: idSchema,
                eq: { type: "number" },
                eqId: idSchema,
                stepDelta: { type: "number" },
                stepDeltaId: idSchema,
                couplings: {
                  type: "array",
                  maxItems: 48,
                  items: {
                    type: "object",
                    additionalProperties: false,
                    required: ["stateId"],
                    properties: {
                      stateId: idSchema,
                      coeff: { type: "number" },
                      coeffId: idSchema,
                      power: { type: "number", minimum: -20, maximum: 20 },
                    },
                  },
                },
                clampMin: { type: "number" },
                clampMax: { type: "number" },
              },
            },
          },
        },
      },
    },
    exportBindings: {
      type: "array",
      maxItems: 24,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["regionId", "stateId"],
        properties: {
          regionId: idSchema,
          stateId: idSchema,
          metric: { enum: ["min", "max", "end", "delta"] },
        },
      },
    },
  },
};
const blueprintSchema = {
  type: "object",
  additionalProperties: false,
  required: ["preset"],
  properties: {
    preset: { enum: ["aircraft-top", "beam-section", "parametric"] },
    diskAreaId: idSchema,
    wingspanId: idSchema,
    ldId: idSchema,
    grossMassId: idSchema,
    payloadMassId: idSchema,
    rotorCount: { enum: [2, 4, 6] },
    fuselageWidthM: { type: "number" },
    fuselageLengthM: { type: "number" },
    wingspanM: { type: "number" },
    boxWidthM: { type: "number" },
    boxLengthM: { type: "number" },
    minClearanceM: { type: "number" },
    widthId: idSchema,
    heightId: idSchema,
    safetyFactorId: idSchema,
    wallFraction: { type: "number" },
    unitLabel: { type: "string", minLength: 1, maxLength: 24 },
    unitScale: { type: "number" },
    envelope: {
      type: "object",
      additionalProperties: false,
      properties: {
        width: { type: "number" },
        widthId: idSchema,
        height: { type: "number" },
        heightId: idSchema,
        label: titleSchema,
      },
    },
    shapes: {
      type: "array",
      minItems: 1,
      maxItems: 48,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "kind"],
        properties: {
          id: idSchema,
          label: titleSchema,
          kind: { enum: ["rect", "circle", "polygon"] },
          x: { type: "number" },
          xId: idSchema,
          y: { type: "number" },
          yId: idSchema,
          width: { type: "number" },
          widthId: idSchema,
          height: { type: "number" },
          heightId: idSchema,
          radius: { type: "number" },
          radiusId: idSchema,
          rotationDeg: { type: "number" },
          rotationDegId: idSchema,
          points: {
            type: "array",
            minItems: 3,
            maxItems: 64,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["x", "y"],
              properties: {
                x: { type: "number" },
                y: { type: "number" },
              },
            },
          },
          color: { type: "string", maxLength: 32 },
          role: { enum: ["part", "keepout", "obstacle"] },
          dragVarId: idSchema,
          dragProp: { enum: ["x", "y", "width", "height", "radius"] },
        },
      },
    },
    clearances: {
      type: "array",
      maxItems: 48,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "label", "aId", "bId"],
        properties: {
          id: idSchema,
          label: titleSchema,
          aId: idSchema,
          bId: idSchema,
          minGap: { type: "number" },
          minGapId: idSchema,
        },
      },
    },
  },
};
const synthesizerSchema = {
  type: "object",
  additionalProperties: false,
  required: ["objectiveId", "objectiveMode", "catalogs"],
  properties: {
    objectiveId: idSchema,
    objectiveMode: { enum: ["min", "max"] },
    secondaryId: idSchema,
    secondaryMode: { enum: ["min", "max"] },
    optimizeContinuous: { type: "boolean" },
    includeLiveConstraints: { type: "boolean" },
    maxCombos: { type: "integer", minimum: 1, maximum: 10000 },
    continuousInputIds: {
      type: "array",
      maxItems: 12,
      items: idSchema,
    },
    requirementIds: {
      type: "array",
      maxItems: 64,
      items: idSchema,
    },
    catalogs: {
      type: "array",
      minItems: 1,
      maxItems: 6,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["datasetId", "columnBindings"],
        properties: {
          datasetId: idSchema,
          labelColumn: { type: "string", minLength: 1, maxLength: 128 },
          columnBindings: {
            type: "object",
            additionalProperties: idSchema,
          },
        },
      },
    },
  },
};
const externalSchema = {
  type: "object",
  additionalProperties: false,
  required: ["adapterId", "adapterVersion", "inputBindings", "outputBindings"],
  properties: {
    adapterId: idSchema,
    adapterVersion: { ...idSchema, maxLength: 64 },
    inputBindings: {
      type: "object",
      additionalProperties: idSchema,
    },
    options: {
      type: "object",
    },
    outputBindings: {
      type: "object",
      additionalProperties: idSchema,
    },
    otherReceipts: { type: "array", maxItems: 32, items: { type: "object" } },
    cachedReceipt: {
      type: "object",
      additionalProperties: false,
      required: ["requestKey", "adapterDigest", "outputs", "executedAt"],
      properties: {
        requestKey: { ...idSchema, maxLength: 256 },
        adapterDigest: { ...idSchema, maxLength: 256 },
        outputs: {
          type: "object",
          additionalProperties: { type: "number" },
        },
        executedAt: idSchema,
        elapsedMs: { type: "number", minimum: 0 },
        backend: { ...idSchema, maxLength: 240 },
        substituted: { ...idSchema, maxLength: 240 },
      },
    },
  },
};
export const liveViewSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "width", "height", "columns", "panels"],
  properties: {
    title: titleSchema,
    ...dimensions,
    panels: {
      type: "array",
      items: {
        oneOf: [
          panelSchema(
            ["value", "plot", "map", "space", "instruments", "goal"],
            { source: idSchema },
            "source",
          ),
          panelSchema(
            ["search"],
            { source: idSchema, entry: idSchema },
            "source",
          ),
          panelSchema(
            ["crossover"],
            { crossover: crossoverSchema },
            "crossover",
          ),
          panelSchema(["matrix"], { matrix: matrixSchema }, "matrix"),
          panelSchema(["mission"], { mission: missionSchema }, "mission"),
          panelSchema(
            ["blueprint"],
            { blueprint: blueprintSchema },
            "blueprint",
          ),
          panelSchema(
            ["synthesizer"],
            { synthesizer: synthesizerSchema },
            "synthesizer",
          ),
          panelSchema(["external"], { external: externalSchema }, "external"),
          panelSchema(["table"], { query: liveQuerySchema }, "query"),
          {
            ...panelSchema(
              ["custom"],
              { query: liveQuerySchema, visual: customVisualSchema },
              "query",
            ),
            required: ["id", "kind", "query", "visual"],
          },
          panelSchema(
            ["scatter", "line", "bar"],
            { query: liveQuerySchema, x: index, y: index },
            "query",
          ),
        ],
      },
    },
    selection: {
      type: "array",
      uniqueItems: true,
      items: {
        type: "object",
        additionalProperties: false,
        properties: { id: idSchema, row: { type: "integer", minimum: 1 } },
        required: ["id", "row"],
      },
    },
  },
};
export const liveViewHelp =
  "A movable live view combines panels on the worksheet. Use region IDs for value (quantity, equation, check or note), plot IDs for plot, map, space (saved Design Space), instruments or goal, and CSV IDs in queries. A search panel takes a saved problem ID as source. Omit entry to start from current worksheet values or set entry to a saved discovery ID in that problem. Use $aliases from earlier saveEngineeringProblem and saveDiscovery creations for either ID. A goal panel solves for the plot input to reach a primary output target. A custom panel combines a query and a layered visual using zero-based columns of the query result. Map and instruments reference the plot's saved investigation. Tables and charts share a selection of original {id: CSV ID,row: one-based row number} records. Basic charts use distinct zero-based x and y columns of the final query result (defaults 0 and 1). Optional integer span sets a panel width in columns. Panel IDs are unique within the view. An empty panel list is valid. Reordering panels changes only presentation.";

export function panelFor(page: Page, source: string): LivePanel {
  const id = crypto.randomUUID();
  if (page.problems?.some((p) => p.id === source))
    return { id, kind: "search", source };
  if (page.plots.some((p) => p.id === source))
    return { id, kind: "plot", source };
  const region = page.regions.find((r) => r.id === source);
  if (!region || region.liveView)
    throw Error("Choose a worksheet source or live plot.");
  return region.data
    ? { id, kind: "table", query: { source } }
    : { id, kind: "value", source };
}

export function viewFromSelection(
  page: Page,
  ids: readonly string[],
): LiveView {
  const panels: LivePanel[] = [];
  for (const id of new Set(ids)) {
    const region = page.regions.find((r) => r.id === id);
    if (region?.liveView) {
      for (const panel of region.liveView.panels)
        panels.push({ ...structuredClone(panel), id: crypto.randomUUID() });
      continue;
    }
    const plot = page.plots.find((p) => p.id === id);
    if (!region && !plot) continue;
    panels.push(panelFor(page, id));
    if (plot?.study?.space)
      panels.push({ id: crypto.randomUUID(), kind: "space", source: id });
    if (plot?.study?.surface)
      panels.push({ id: crypto.randomUUID(), kind: "map", source: id });
    if (plot?.study?.instruments)
      panels.push({ id: crypto.randomUUID(), kind: "instruments", source: id });
    if (region?.data) {
      const chart = region.csvView;
      if (
        chart &&
        (chart.kind === "line" ||
          chart.kind === "scatter" ||
          chart.kind === "bar") &&
        chart.yColumn !== undefined &&
        chart.xColumn !== chart.yColumn
      )
        panels.push({
          id: crypto.randomUUID(),
          kind: chart.kind,
          query: { source: id },
          x: chart.xColumn,
          y: chart.yColumn,
        });
    }
  }
  const multi = panels.length > 1;
  return {
    title: "Live view",
    width: multi ? 850 : 590,
    height: panels.length > 2 ? 580 : 390,
    columns: multi ? 2 : 1,
    panels,
  };
}

export function liveViewReferences(view: LiveView) {
  return [
    ...new Set(
      view.panels.flatMap((p) => {
        if ("query" in p) return queryReferences(p.query);
        if (p.kind === "crossover")
          return [
            p.crossover.sweepId,
            p.crossover.metricId,
            ...p.crossover.series.flatMap((s) => [
              ...(s.problemId ? [s.problemId] : []),
              ...(s.variant ? [s.variant.modelId] : []),
              ...Object.keys(s.overrides ?? {}),
            ]),
          ];
        if (p.kind === "matrix") return [p.matrix.problemId];
        if (p.kind === "mission") return missionSpecReferences(p.mission);
        if (p.kind === "blueprint") return blueprintSpecReferences(p.blueprint);
        if (p.kind === "synthesizer")
          return synthesizerSpecReferences(p.synthesizer);
        if (p.kind === "external") return externalNodeReferences(p.external);
        return [p.source];
      }),
    ),
  ];
}

function fields(value: unknown, keys: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw Error("Check the live view fields.");
}
const validName = (s: unknown, max = 128) =>
  typeof s === "string" &&
  !!s.trim() &&
  s.length <= max &&
  !/[\x00-\x1f\x7f]/.test(s);
export function validateLiveView(
  page: Page,
  view: LiveView,
  structuralOnly = false,
  previous?: LiveView,
): void {
  fields(view, ["title", "panels", "width", "height", "columns", "selection"]);
  if (!validName(view.title, 160) || !Array.isArray(view.panels))
    throw Error("Give the live view a title and a list of panels.");
  for (const k of Object.keys(dimensions) as (keyof typeof dimensions)[]) {
    if (!Number.isSafeInteger(view[k]) || view[k] < dimensions[k].minimum)
      throw Error(
        "Use a whole width of at least 320, height of at least 220 and at least one column.",
      );
  }
  const prior = new Map(previous?.panels.map((p) => [p.id, p]));
  const used = new Set<string>(),
    sources = new Set<string>();
  for (const panel of view.panels) {
    const common = ["id", "title", "kind", "span"];
    fields(panel, [
      ...common,
      "source",
      "entry",
      "crossover",
      "matrix",
      "mission",
      "blueprint",
      "synthesizer",
      "external",
      "query",
      "x",
      "y",
      "visual",
    ]);
    if (
      !validName(panel.id) ||
      used.has(panel.id) ||
      (panel.title !== undefined && !validName(panel.title, 160))
    )
      throw Error("Use distinct panel IDs and nonempty panel titles.");
    if (
      panel.span !== undefined &&
      (!Number.isSafeInteger(panel.span) || panel.span < 1)
    )
      throw Error("Choose a positive whole number of columns for the panel.");
    used.add(panel.id);
    const priorPanel = prior.get(panel.id);
    if (panel.kind === "search") {
      fields(panel, [...common, "source", "entry"]);
      if (
        !validName(panel.source) ||
        !panel.source.startsWith("problem-") ||
        (panel.entry !== undefined &&
          (!validName(panel.entry) || !panel.entry.startsWith("discovery-")))
      )
        throw Error("Use a saved problem ID and optional discovery ID.");
      // A deleted source must not prevent reopening, resizing or repairing the card.
      if (
        structuralOnly ||
        (priorPanel?.kind === "search" &&
          priorPanel.source === panel.source &&
          priorPanel.entry === panel.entry)
      )
        continue;
      const problem = page.problems?.find((p) => p.id === panel.source);
      if (!problem) throw Error("Choose an existing problem for this search.");
      if (
        panel.entry !== undefined &&
        !problem.discoveries?.some((e) => e.id === panel.entry)
      )
        throw Error("Choose an existing discovery in this problem.");
    } else if (panel.kind === "crossover") {
      fields(panel, [...common, "crossover"]);
      validateCrossoverSpec(page, panel.crossover, structuralOnly);
    } else if (panel.kind === "matrix") {
      fields(panel, [...common, "matrix"]);
      validateMatrixSpec(page, panel.matrix, structuralOnly);
    } else if (panel.kind === "mission") {
      fields(panel, [...common, "mission"]);
      validateMissionSpec(page, panel.mission, structuralOnly);
    } else if (panel.kind === "blueprint") {
      fields(panel, [...common, "blueprint"]);
      validateBlueprintSpec(page, panel.blueprint, structuralOnly);
    } else if (panel.kind === "synthesizer") {
      fields(panel, [...common, "synthesizer"]);
      validateSynthesizerSpec(page, panel.synthesizer, structuralOnly);
    } else if (panel.kind === "external") {
      fields(panel, [...common, "external"]);
      validateExternalNodeSpec(page, panel.external, structuralOnly);
    } else if ("query" in panel) {
      const table = panel.kind === "table";
      const custom = panel.kind === "custom";
      if (!table && !custom && !["line", "scatter", "bar"].includes(panel.kind))
        throw Error("Choose a supported table or chart.");
      fields(panel, [
        ...common,
        "query",
        ...(custom ? ["visual"] : table ? [] : ["x", "y"]),
      ]);
      validateLiveQuery(
        page,
        panel.query,
        structuralOnly ||
          !!(
            priorPanel &&
            "query" in priorPanel &&
            sameJson(priorPanel.query, panel.query)
          ),
      );
      sources.add(panel.query.source);
      if (panel.query.join) sources.add(panel.query.join.source);
      if (custom) {
        validateCustomVisual(
          panel.visual,
          describeLiveQuery(page, panel.query).headers.length,
        );
      } else if (!table) {
        const { x = 0, y = 1 } = panel,
          count = describeLiveQuery(page, panel.query).headers.length;
        if (
          x === y ||
          ![x, y].every((i) => Number.isInteger(i) && i >= 0 && i < count)
        )
          throw Error("Choose two distinct result columns for the chart.");
      }
    } else {
      fields(panel, [...common, "source"]);
      if (!validName(panel.source)) throw Error("Choose a live panel source.");
      if (panel.kind === "value") {
        const r = page.regions.find((r) => r.id === panel.source);
        if (!r || r.data || r.liveView)
          throw Error("Choose a worksheet value or note.");
      } else {
        const plot = page.plots.find((p) => p.id === panel.source);
        if (
          !plot ||
          !["plot", "map", "space", "instruments", "goal"].includes(panel.kind)
        )
          throw Error("Choose a live plot.");
        if (
          !structuralOnly &&
          !(
            priorPanel &&
            "source" in priorPanel &&
            priorPanel.kind === panel.kind &&
            priorPanel.source === panel.source
          ) &&
          ((panel.kind === "space" && !plot.study?.space) ||
            (panel.kind === "map" && !plot.study?.surface) ||
            (panel.kind === "instruments" && !plot.study?.instruments))
        )
          throw Error("Save this investigation on the plot first.");
      }
    }
  }
  if (view.selection !== undefined) {
    if (!Array.isArray(view.selection))
      throw Error("Select source records by ID and row.");
    const seen = new Set<string>(),
      counts = new Map<string, number>();
    for (const s of view.selection) {
      fields(s, ["id", "row"]);
      if (!sources.has(s.id))
        throw Error("Select records from this view's sources.");
      if (!counts.has(s.id))
        counts.set(
          s.id,
          readCsv(page.regions.find((r) => r.id === s.id)!.data!).rows.length,
        );
      const key = s.id + ":" + s.row;
      if (
        !Number.isInteger(s.row) ||
        s.row < 1 ||
        s.row > counts.get(s.id)! ||
        seen.has(key)
      )
        throw Error("Choose distinct, existing source rows.");
      seen.add(key);
    }
  }
}

/** A copy binds to copied sources if both were in the duplication selection. */
export function remapLiveView(
  original: LiveView,
  mapping: ReadonlyMap<string, string> | ((id: string) => string),
) {
  const view = structuredClone(original);
  const next = (id: string) =>
    typeof mapping === "function" ? mapping(id) : (mapping.get(id) ?? id);
  for (const panel of view.panels) {
    if (panel.kind === "search") {
      // Worksheet copies keep their study. Agent aliases also resolve discovery IDs.
      if (typeof mapping === "function") {
        panel.source = next(panel.source);
        if (panel.entry !== undefined) panel.entry = next(panel.entry);
      }
    } else if (panel.kind === "crossover") {
      panel.crossover.sweepId = next(panel.crossover.sweepId);
      panel.crossover.metricId = next(panel.crossover.metricId);
      for (const s of panel.crossover.series) {
        if (s.problemId !== undefined && typeof mapping === "function")
          s.problemId = next(s.problemId);
        if (s.variant) s.variant.modelId = next(s.variant.modelId);
        if (s.overrides) {
          const mapped: Record<string, number> = {};
          for (const [k, v] of Object.entries(s.overrides)) mapped[next(k)] = v;
          s.overrides = mapped;
        }
      }
    } else if (panel.kind === "matrix") {
      if (typeof mapping === "function")
        panel.matrix.problemId = next(panel.matrix.problemId);
    } else if (panel.kind === "mission") {
      const m = panel.mission;
      if (m.problemId !== undefined && typeof mapping === "function")
        m.problemId = next(m.problemId);
      if (m.massId) m.massId = next(m.massId);
      if (m.payloadId) m.payloadId = next(m.payloadId);
      if (m.capacityWhId) m.capacityWhId = next(m.capacityWhId);
      if (m.fuelMassId) m.fuelMassId = next(m.fuelMassId);
      if (m.hoverPowerId) m.hoverPowerId = next(m.hoverPowerId);
      if (m.cruisePowerId) m.cruisePowerId = next(m.cruisePowerId);
      if (m.cruiseSpeedId) m.cruiseSpeedId = next(m.cruiseSpeedId);
      for (const s of m.segments ?? []) {
        if (s.powerId) s.powerId = next(s.powerId);
      }
      for (const st of m.states ?? []) {
        if (st.initialId) st.initialId = next(st.initialId);
        if (st.minId) st.minId = next(st.minId);
        if (st.maxId) st.maxId = next(st.maxId);
      }
      for (const ph of m.phases ?? []) {
        if (ph.durationId) ph.durationId = next(ph.durationId);
        for (const r of Object.values(ph.rates ?? {})) {
          if (r.rateId) r.rateId = next(r.rateId);
          if (r.decayId) r.decayId = next(r.decayId);
          if (r.eqId) r.eqId = next(r.eqId);
          if (r.stepDeltaId) r.stepDeltaId = next(r.stepDeltaId);
          for (const cp of r.couplings ?? []) {
            if (cp.coeffId) cp.coeffId = next(cp.coeffId);
          }
        }
      }
      for (const ex of m.exportBindings ?? []) {
        ex.regionId = next(ex.regionId);
      }
    } else if (panel.kind === "blueprint") {
      const b = panel.blueprint;
      if (b.diskAreaId) b.diskAreaId = next(b.diskAreaId);
      if (b.wingspanId) b.wingspanId = next(b.wingspanId);
      if (b.ldId) b.ldId = next(b.ldId);
      if (b.grossMassId) b.grossMassId = next(b.grossMassId);
      if (b.payloadMassId) b.payloadMassId = next(b.payloadMassId);
      if (b.widthId) b.widthId = next(b.widthId);
      if (b.heightId) b.heightId = next(b.heightId);
      if (b.safetyFactorId) b.safetyFactorId = next(b.safetyFactorId);
      if (b.envelope?.widthId) b.envelope.widthId = next(b.envelope.widthId);
      if (b.envelope?.heightId) b.envelope.heightId = next(b.envelope.heightId);
      for (const s of b.shapes ?? []) {
        if (s.xId) s.xId = next(s.xId);
        if (s.yId) s.yId = next(s.yId);
        if (s.widthId) s.widthId = next(s.widthId);
        if (s.heightId) s.heightId = next(s.heightId);
        if (s.radiusId) s.radiusId = next(s.radiusId);
        if (s.rotationDegId) s.rotationDegId = next(s.rotationDegId);
        if (s.dragVarId) s.dragVarId = next(s.dragVarId);
      }
      for (const c of b.clearances ?? []) {
        if (c.minGapId) c.minGapId = next(c.minGapId);
      }
    } else if (panel.kind === "synthesizer") {
      const syn = panel.synthesizer;
      syn.objectiveId = next(syn.objectiveId);
      if (syn.secondaryId) syn.secondaryId = next(syn.secondaryId);
      if (syn.continuousInputIds)
        syn.continuousInputIds = syn.continuousInputIds.map(next);
      if (syn.requirementIds) syn.requirementIds = syn.requirementIds.map(next);
      for (const cat of syn.catalogs) {
        cat.datasetId = next(cat.datasetId);
        const mapped: Record<string, string> = {};
        for (const [k, v] of Object.entries(cat.columnBindings)) {
          mapped[k] = next(v);
        }
        cat.columnBindings = mapped;
      }
    } else if (panel.kind === "external") {
      const ext = panel.external;
      const mappedInputs: Record<string, string> = {};
      for (const [port, id] of Object.entries(ext.inputBindings)) {
        mappedInputs[port] = next(id);
      }
      ext.inputBindings = mappedInputs;
      const mappedOutputs: Record<string, string> = {};
      for (const [port, id] of Object.entries(ext.outputBindings)) {
        mappedOutputs[port] = next(id);
      }
      ext.outputBindings = mappedOutputs;
    } else if ("source" in panel) panel.source = next(panel.source);
    else {
      const q = panel.query;
      q.source = next(q.source);
      if (q.join) q.join.source = next(q.join.source);
      if (q.model) {
        q.model.input = next(q.model.input);
        q.model.output = next(q.model.output);
      }
    }
  }
  for (const row of view.selection ?? []) row.id = next(row.id);
  return view;
}
