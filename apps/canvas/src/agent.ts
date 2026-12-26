/** Versioned, JSON-facing automation contracts over the single headless owner. */
import {
  freeze,
  json,
  scalar,
  type ModelDefinition,
  type ProjectionResult,
} from "@manifold/foundation";
import {
  QUANTITY_ROLES,
  resolveConservationNetworkRefs,
  type ConservationNetworkSpec,
  type ExportDslOptions,
  type ExternalComputeL2Constraint,
  type HeadlessWorkspace,
  type ModelSource,
  type MultiFidelityDesignInput,
  type MultiFidelityGoal,
  type QuantitySpecEdit,
  type RbfKernelKind,
  type SubsystemTemplate,
  type SubsystemVariant,
  type UnifiedStudyRequest,
  type WorkspaceMultiFidelityRequest,
  type HeadlessTransactionEdits,
} from "./headless.ts";
import { sessionOf } from "./headlessSessions.ts";
import { dslOmissions } from "./regions/systemDslOmissions.ts";
import { MAX_DSL_BYTES } from "./regions/systemDsl.ts";
import {
  resolveArchitectureRoutes,
  resolveSystemSpec,
} from "./regions/architectureQuery.ts";
import {
  branchSearchFields,
  branchSearchRequired,
  branchSearchHelp,
  resolveBranchSearch,
} from "./regions/searchBranch.ts";
import { liveViewSchema, liveViewHelp } from "./regions/liveView.ts";
import { resolveLiveView } from "./regions/assistantLiveViews.ts";
import { greekLetters } from "./notebook/nameNotation.ts";
import { HeadlessError } from "./headlessErrors.ts";
import { modelFamilies } from "./regions/modelFamilies.ts";
import { sameJson } from "./regions/immutableJson.ts";
import {
  adaptivePreviewSchema,
  liveRequestSchema,
  discoveryViewSchema,
  liveSourceOptionsSchema,
  architectureQuerySchema,
  architectureRoutesSchema,
  systemSpecSchema,
  systemGraphHelp,
  designLimitsSchema,
  designStressSchema,
  problemInputsSchema,
  designSpaceSchema,
  designTradeoffsHelp,
} from "./regions/designSpaceSchema.ts";
import {
  resolveDesignSpace,
  resolveDesignStress,
  resolveProblemInputs,
  resolveLiveRequest,
  resolveDiscoveryView,
  resolveProblemLimits,
} from "./regions/designSpaceEdits.ts";
import type { Quantity } from "./notebook/math.ts";
import {
  functionsForVersion,
  scientificConstants,
  scientificUnits,
} from "./notebook/scientific.ts";
import { isQuantityValue } from "./regions/solverMath.ts";

export const AGENT_PROTOCOL_VERSION = 1;
const string = { type: "string", minLength: 1 };
const alias = { ...string, pattern: "^[A-Za-z][A-Za-z0-9_-]*$" };
const text = { ...string, maxLength: 5000 };
const position = {
  type: "object",
  properties: { x: { type: "number" }, y: { type: "number" } },
  required: ["x", "y"],
  additionalProperties: false,
};
const rowId = { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_-]{0,60}$" };
const modelPorts = {
  type: "array",
  items: rowId,
  uniqueItems: true,
  maxItems: 32,
};
const modelSource = {
  type: "object",
  properties: {
    rows: {
      type: "array",
      minItems: 1,
      maxItems: 32,
      items: {
        type: "object",
        properties: {
          id: rowId,
          text: { ...string, maxLength: 1200 },
          mathVersion: { enum: [2, 3] },
        },
        required: ["id", "text"],
        additionalProperties: false,
      },
    },
    inputs: modelPorts,
    outputs: { ...modelPorts, minItems: 1 },
  },
  required: ["rows", "inputs", "outputs"],
  additionalProperties: false,
};
const canvasCoordinate = { type: "number", minimum: -1e6, maximum: 1e6 };
const canvasPoint = {
  ...position,
  properties: { x: canvasCoordinate, y: canvasCoordinate },
};
const templateSymbol = {
  type: "string",
  pattern: "^[A-Za-z][A-Za-z0-9_]{0,59}$",
};
const subsystemVariantSchema = {
  type: "object",
  properties: {
    id: { ...string, maxLength: 99 },
    name: { ...string, maxLength: 80 },
    description: { type: "string", maxLength: 200 },
    equations: {
      type: "object",
      additionalProperties: text,
      minProperties: 1,
    },
  },
  required: ["id", "name", "equations"],
  additionalProperties: false,
};
const subsystemTemplateSchema = {
  type: "object",
  properties: {
    id: { ...string, maxLength: 200 },
    name: { ...string, maxLength: 80 },
    description: { type: "string", maxLength: 500 },
    inputs: {
      type: "array",
      maxItems: 32,
      items: {
        type: "object",
        properties: {
          symbol: templateSymbol,
          defaultText: text,
          displayUnit: { ...string, maxLength: 60 },
          label: { ...string, maxLength: 80 },
        },
        required: ["symbol", "defaultText"],
        additionalProperties: false,
      },
    },
    equations: {
      type: "array",
      maxItems: 32,
      items: {
        type: "object",
        properties: {
          symbol: templateSymbol,
          text,
          displayUnit: { ...string, maxLength: 60 },
          label: { ...string, maxLength: 80 },
        },
        required: ["symbol", "text"],
        additionalProperties: false,
      },
    },
    outputs: {
      type: "array",
      minItems: 1,
      maxItems: 32,
      items: templateSymbol,
      uniqueItems: true,
    },
    variants: {
      type: "array",
      maxItems: 12,
      items: subsystemVariantSchema,
    },
  },
  required: ["id", "name", "inputs", "equations", "outputs"],
  additionalProperties: false,
};
const quantitySpecEditSchema = {
  anyOf: [
    {
      type: "object",
      properties: {
        role: { anyOf: [{ enum: QUANTITY_ROLES }, { type: "null" }] },
        low: { anyOf: [{ type: "number" }, { type: "null" }] },
        high: { anyOf: [{ type: "number" }, { type: "null" }] },
        changeCost: { anyOf: [{ type: "number" }, { type: "null" }] },
      },
      additionalProperties: false,
    },
    { type: "null" },
  ],
};
const operations = {
  createEquation: { text, as: alias, at: position },
  updateEquation: { region: string, text },
  setQuantitySpec: { region: string, quantity: quantitySpecEditSchema },
  enableScientificMath: { region: string },
  enableScientificMathV3: { region: string },
  createNote: { text, as: alias, at: position },
  updateNote: { region: string, text },
  createPlot: {
    output: string,
    input: string,
    extraOutputs: { type: "array", items: string, uniqueItems: true },
    as: alias,
    at: position,
  },
  branchSearch: { ...branchSearchFields, as: alias },
  createLiveView: {
    view: liveViewSchema,
    as: alias,
    at: position,
    scope: string,
  },
  setLiveView: {
    id: string,
    view: liveViewSchema,
    preserveSelection: { type: "boolean" },
  },
  saveEngineeringProblem: {
    id: string,
    name: { ...string, maxLength: 160 },
    space: designSpaceSchema,
    limits: designLimitsSchema,
    stress: designStressSchema,
    as: alias,
  },
  saveDiscovery: {
    id: string,
    problem: string,
    name: { ...string, maxLength: 160 },
    live: liveRequestSchema,
    view: discoveryViewSchema,
    as: alias,
  },
  removeDiscovery: { problem: string, id: string },
  removeEngineeringProblem: { id: string },
  setDesignSpace: {
    plot: string,
    space: { anyOf: [designSpaceSchema, { type: "null" }] },
  },
  pinDesignSpace: {
    plot: string,
    readings: { type: "array", items: string, uniqueItems: true },
    at: position,
    as: alias,
  },
  keepProblemDesign: {
    problem: string,
    inputs: problemInputsSchema,
    stress: { type: "boolean" },
    name: { ...string, maxLength: 80 },
  },
  keepDesignPoint: {
    problem: string,
    plot: string,
    index: { type: "integer", minimum: 0 },
    name: { ...string, maxLength: 80 },
  },
  setSystemGraph: { problem: string, spec: systemSpecSchema },
  saveArchitecture: {
    problem: string,
    name: { ...string, maxLength: 80 },
    routes: { ...architectureRoutesSchema, minItems: 0 },
    inputs: problemInputsSchema,
    stress: { type: "boolean" },
    as: alias,
  },
  selectScenario: { scenario: string },
  createModel: { family: { enum: Object.keys(modelFamilies) }, as: alias },
  createReusableModel: {
    name: { ...string, maxLength: 160 },
    source: modelSource,
    at: canvasPoint,
    as: alias,
  },
  insertWorksheetComponent: {
    instance: string,
    revision: string,
    prefix: { ...string, pattern: "^[A-Za-z][A-Za-z0-9_]*$" },
    bindings: { type: "object", additionalProperties: string },
    at: canvasPoint,
    as: alias,
  },
  setModelInput: {
    model: string,
    input: string,
    value: { type: "number", minimum: -1e12, maximum: 1e12 },
  },
  createWorksheetModel: {
    name: { ...string, maxLength: 80 },
    members: { type: "array", items: string, minItems: 1, uniqueItems: true },
    inputs: { type: "array", items: string, uniqueItems: true },
    outputs: { type: "array", items: string, uniqueItems: true },
    folded: { type: "boolean" },
    at: canvasPoint,
    as: alias,
  },
  setModelVariants: {
    model: string,
    variants: {
      type: "array",
      maxItems: 12,
      items: subsystemVariantSchema,
    },
    activeVariant: string,
  },
  switchModelVariant: {
    model: string,
    variant: string,
  },
  setSizingClosure: {
    id: string,
    name: { ...string, maxLength: 120 },
    inputId: string,
    targetId: string,
    tolerance: { type: "number", exclusiveMinimum: 0, maximum: 1 },
    maxIterations: { type: "integer", minimum: 1, maximum: 40 },
    damping: { type: "number", exclusiveMinimum: 0, maximum: 1 },
    enabled: { type: "boolean" },
    as: alias,
  },
  removeSizingClosure: {
    id: string,
  },
  setConservationNetwork: {
    network: { type: "object" },
    as: alias,
  },
  removeConservationNetwork: {
    id: string,
  },
  instantiateScopedSubsystem: {
    template: subsystemTemplateSchema,
    prefix: { ...string, pattern: "^[A-Za-z][A-Za-z0-9_]{0,30}$" },
    name: { ...string, maxLength: 80 },
    bindings: { type: "object", additionalProperties: string },
    at: canvasPoint,
    folded: { type: "boolean" },
    as: alias,
  },
  syncScopedInstances: {
    template: subsystemTemplateSchema,
    instanceIds: { type: "array", items: string, uniqueItems: true },
    preserveInputOverrides: { type: "boolean" },
  },
  applyDslPatch: {
    source: { ...string, maxLength: MAX_DSL_BYTES },
  },
} as const;
const required = {
  createEquation: ["text"],
  updateEquation: ["region", "text"],
  setQuantitySpec: ["region", "quantity"],
  enableScientificMath: ["region"],
  enableScientificMathV3: ["region"],
  createNote: ["text"],
  updateNote: ["region", "text"],
  createPlot: ["output", "input"],
  branchSearch: branchSearchRequired,
  createLiveView: ["view"],
  setLiveView: ["id", "view"],
  saveEngineeringProblem: ["name", "space"],
  saveDiscovery: ["problem", "name", "live"],
  removeDiscovery: ["problem", "id"],
  removeEngineeringProblem: ["id"],
  setDesignSpace: ["plot", "space"],
  pinDesignSpace: ["plot"],
  keepProblemDesign: ["problem", "inputs", "name"],
  keepDesignPoint: ["index", "name"],
  setSystemGraph: ["problem", "spec"],
  saveArchitecture: ["problem", "name", "routes"],
  selectScenario: ["scenario"],
  createModel: ["family"],
  createReusableModel: ["name", "source", "at"],
  insertWorksheetComponent: ["instance", "revision", "prefix"],
  setModelInput: ["model", "input", "value"],
  createWorksheetModel: ["name", "members", "inputs", "outputs"],
  setModelVariants: ["model", "variants"],
  switchModelVariant: ["model", "variant"],
  setSizingClosure: ["inputId", "targetId"],
  removeSizingClosure: ["id"],
  setConservationNetwork: ["network"],
  removeConservationNetwork: ["id"],
  instantiateScopedSubsystem: ["template", "prefix"],
  syncScopedInstances: ["template"],
  applyDslPatch: ["source"],
} as const;

export type AgentCapabilitiesOptions = {
  compact?: boolean;
  topic?: string;
  operation?: string;
};

const CAPABILITY_TOPIC_SUMMARIES: Record<string, string> = {
  study:
    "Composable multi-domain study engine (gates, levers, solve, closures, pareto, yield, bom, variants, bode, acausal, uncertainty, rbdo, radar, topologies, assimilate, conservation, consistency, critique, flip).",
  multiFidelity:
    "Trust-Region RBF L0+L2 multi-fidelity optimizer over explicit external compute adapters (CLI multi-fidelity --allow-execution).",
  dsl: "System DSL (.msys) export, build and atomic patching; export lists omitted content.",
  pythonModel:
    "Run the same checks on a plain Python function (CLI check-model).",
  ciCheck: "PR/CI gate checker for .manifold and .msys with optional yield.",
  worksheet:
    "Worksheet authoring, semantic @symbol addressing, quantity roles/bounds/changeCost (setQuantitySpec), notes, and compact inspection.",
  models:
    "Reusable scalar models, built-in model families, worksheet components, and explicit computation jobs.",
  liveViews:
    "Embedded LiveView cards (2D parametric blueprints, state-space ODEs, BOM synthesizers, crossover/matrix panels) and branchSearch.",
  designSpace:
    "Saved engineering problems, design grids, adaptive sampling, live discovery, stress plans, and tradeoff plots.",
  architecture:
    "System graph ports, route swaps, understanding/probe traces, architecture combinations, synthesis, and search.",
  scopedInstances:
    "Definition-linked subsystem templates, scoped instancing, polymorphic variants, and sizing closures.",
  mathematics:
    "Supported math versions (v1/v2/v3), built-in functions, physical constants, units, and Greek/subscript naming rules.",
};

function buildFullAgentCapabilities() {
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    stability: "experimental-repository-local",
    commands: [
      "capabilities",
      "create",
      "inspect",
      "worksheet",
      "worksheet-components",
      "architecture",
      "design-space",
      "study",
      "multi-fidelity",
      "dsl",
      "ci-check",
      "models",
      "model",
      "canvas",
      "external",
      "check-model",
      "edit",
      "validate",
      "diff",
      "compute",
    ],
    discovery: {
      study:
        "Use study FILE [--request FILE] (defaults to {gates:true}) or studyWorkspace(workspace, request) to run composable multi-domain studies: gates, levers, solve (global multistart LM/ALM with quantity-role enforcement, changeCost weighting, and proven-infeasible vs no-solution-found status), closures, pareto, yield, bom, variants, bode, acausal (bidirectional equation inversion), uncertainty (compiled FOSM + affine propagation), rbdo (reliability-based design optimization), radar (KKT shadow prices & technology levers), topologies (multi-topology synthesis & crossover regimes), assimilate (Bayesian parameter assimilation & missing-physics detection), conservation (typed multi-domain bond-graph network solver with storage, nonlinear laws, and transient DAE views), consistency (cross-model disagreement detection), flip (how wrong one assumption or one equation result must be to reverse the verdict; add solve to judge its proposal, and ranges in SI units to learn which flips are plausible), and critique (missing trade-offs, open loops, inert inputs or corners, out-of-range values and thin margins; attached to every solve unless critique:false). Critique findings are questions to resolve, not proof of a fault, and an empty report does not establish physical validity. Gates that need a missing or stale external result are unresolved and never pass. yield accepts sigmaPct to scatter every non-corner input or explicit distributions; heldFixed lists what was not varied. Set roles (decision, requirement, environment, uncertain, constant), physical bounds, and changeCost via setQuantitySpec or System DSL @role(...)/@bounds(...)/@cost(...). All ID fields accept @symbol, @subsystem.symbol, bare symbol names, or raw region IDs.",
      multiFidelity:
        "Use multi-fidelity FILE --request FILE --allow-execution [--output FILE] or optimizeMultiFidelityWorkspace(workspace, request) to run Trust-Region RBF multi-fidelity optimization combining Manifold's fast L0 worksheet model with a high-fidelity L2 external adapter (pure-TS or local Python worker including fea.plate_2d, cad.solid, circuit.ac, ode.rk45, materials.beam). Requires explicit allowExecution:true / --allow-execution, respects persisted quantity roles and bounds, and returns recommendedEdits for atomic application.",
      dsl: "Use dsl FILE --export [--include-ids] [--include-layout] or exportWorkspaceDsl(workspace, options) to export deterministic Git-diffable System DSL, dsl --from-dsl FILE --output FILE (createWorkspaceFromDsl) to build a new workspace, and dsl FILE --patch FILE --output FILE or the applyDslPatch edit operation to patch an existing workspace atomically.",
      pythonModel:
        "Use check-model FILE.py to read a function that describes itself, such as def evaluate(load: 'A' = 65, width: 'mm [40, 140]' = 84) -> {'temp': '°C <= 95'}, or check-model DECLARATION.json to validate a declaration {manifoldModel:1,name,python:{file,function},inputs:{name:{value,unit?,role?,range?}},gates:[{output,max?,min?,unit?,label?}],corners?:{id:{label?,inputs}}} without running it. After the user reviews the Python file and approves, add --allow-execution, with optional --python, --yield-sigma, --min-yield, --timeout-ms, --max-evaluations, --format markdown and --report FILE. The function takes named inputs or a dict of inputs, and optionally track(name,value), and returns a dict of numbers. Read pass, gates, critique, flip, yield, repeatable and notRun. Exit 0 pass, 3 fail, 4 the model could not run.",
      ciCheck:
        "Use ci-check FILE [--min-yield PCT] [--yield-sigma PCT] [--yield-samples N] [--report FILE] [--format json|markdown] or ciCheckWorkspace(workspace, options) to verify all multi-domain gates, validation status, and optional Monte Carlo yield on a .manifold or .msys file, list non-failing model critique findings, and emit a Markdown PR report (exit 0 on pass, 3 on failure).",
      scopedInstances:
        "Use instantiateScopedSubsystem {template,prefix,name?,bindings?,at?,folded?,as?} to stamp definition-linked prefixed subsystems (binding $alias.inputs.PORT and $alias.outputs.PORT), syncScopedInstances {template,instanceIds?,preserveInputOverrides?} to propagate template updates while preserving overrides/bindings/variants, workspace.scopedInstances(definitionId?) to inspect revision and drift status, plus createWorksheetModel, setModelVariants, switchModelVariant, setSizingClosure and removeSizingClosure.",
      symbolAddressing:
        "In editWorkspace ID fields and study requests, @symbol and @subsystem.symbol resolve strictly against live worksheet symbols (rejecting unknown or ambiguous symbols with INVALID_INPUT) alongside $alias references and raw IDs.",
      liveViews:
        liveViewHelp +
        " Inspect design-space FILE designViews for space and search panels, and worksheet FILE liveViews for all views. Use createLiveView {view,at?,scope?,as?} or replace the complete view including selection with setLiveView {id,view}. Use preserveSelection:true and omit view.selection to retain the current selection. Read problems[].discoveries for status, view and live. Replay a saved entry with --problem ID --live FILE --discovery or use --live-options for a worksheet seed. Repair missing or unavailable sources before replay. " +
        branchSearchHelp,
      views: ["full", "compact"],
      default: "full",
      compactCommands: [
        "capabilities",
        "inspect",
        "worksheet",
        "models",
        "model",
      ],
      regionFilter: "worksheet --region ID",
      reusableModels:
        "Use createReusableModel {name,source,at,as?} to publish a new scalar definition with a pinned instance. The alias names the instance. Supply 1–32 named assignments in source.rows [{id,text,mathVersion?}]. Omit mathVersion for historical v1 or specify 2 or 3 per row. List literal row IDs in inputs and at least one row ID in outputs. Use model FILE --model ID for authored source. After acceptance, inspect worksheet-components FILE for the current revision before placing. No checked computation runs during creation.",
      architectureQuerySchema,
      architecture:
        "Use architecture FILE --problem ID to discover options.ports, swaps and scenarios. " +
        systemGraphHelp +
        " Use --understand to trace goals and requirements through worksheet equations without manually defining models. Inspect understanding.groups and nodes, then --probe FILE with {input,value} for one node with an axis, in base units. Read changed nominal values in nodes[].preview. Compare understanding.baseline and probe.after across cases and inspect probe.overriddenCases. understanding.selectors and probe.selectors identify controlling min/max operand IDs per case." +
        " Use --combination-options for combinations.variables, capacity and stressCapacity. Use --combinations FILE with {budget,inputs?,stress?} to search simultaneous variable changes across cases and goal limits. inputs unlocks listed variable IDs, default all. Review combinations.alternatives[].changes and without for reset tests. Save a matching alternative with saveArchitecture, routes:[], exact point.inputs and the same stress setting." +
        " Inspect options.synthesis.targets and components. Use --synthesize FILE with {budget,targets?,required?,typedOnly?} to generate connections, starting with 256 exploration steps. Defaults include wired or typed targets and require typed connections if any eligible target has a type. Review synthesis.candidates, rejected and truncated. Pass reviewed candidates as moves containing only name and routes with independent:true to --search for separate optimization." +
        " Pass --routes FILE with a JSON array of {target,source} region IDs to preview changes or --scenario ID to compare a saved design. Check comparison.before, after and disconnected. For each grid index i, changes.states[i] encodes + gained, - lost, = passes both, . fails both, ? unresolved. Each changes.axes entry gives base values at floor(i/stride) % values.length. Add --index i to compare cases at that grid point in comparison.point. Grid counts consider saved requirements and cases without filters or stress sampling. For adaptive search inspect options.moves and options.capacity, or stressCapacity with a saved stress plan. Use --search FILE with {budget,maxArchitectures,stress?,moves?,independent?} separately from --routes, --scenario, --index, --synthesize, --understand, --probe, --combination-options and --combinations. Inspect search.runs, truncated and frontier. Use saveArchitecture {problem,name,routes,inputs?,stress?,as?} to save and activate the new scenario. For a frontier candidate use runs[row.run].routes, row.point.inputs and the same stress setting. Empty routes require inputs. selectScenario {scenario} switches to any existing ID including original.",
      worksheetComponents:
        "Use worksheet-components FILE for items with instance, revision, suggested prefix, outputs and per-input compatible worksheet choices. Inspect unavailable for exclusions and placed[].componentOrigin for historical revision and row IDs. insertWorksheetComponent {instance,revision,prefix,bindings?,at?,as?} creates a folded editable snapshot. Bindings map input port IDs to live worksheet IDs. Omitted ports keep current values, capture observations as values or bring linked models along. Later scalar model edits do not change the worksheet. With as:drive, use $drive.inputs.PORT and $drive.outputs.PORT in subsequent ID fields. Use design-space to explore the resulting worksheet.",
      problems:
        "Use design-space FILE to discover problems and worksheet options. saveEngineeringProblem {name,space,limits?,stress?,id?,as?} creates a named problem without a plot or replaces one by id. Omit id for creation, as only on create. Omitting stress or limits clears each omitted setting. Stress uses {ranges:[{input,low,high,unit?}],samples,seed,corners?} with additive deviations in authored input units. Limits use objective IDs and base-unit scores, minimum for max, maximum for min or absolute target error. Inspect with design-space FILE --problem ID for explorer matches under the saved limits and case, plus all-case results. keepDesignPoint {problem,index,name} rechecks all cases, independently of filters. removeEngineeringProblem {id} removes that definition and its investigations.",
      discoveries:
        "Inspect design-space FILE problems[].discoveries for saved requests, scenario, fingerprint and status. Use saveDiscovery {problem,name,live,view?,id?,as?} (as only on creation) to save or replace a request. Copy view for order, focus, pin, paused and parent {problem,entry?,live}. Omit view to clear it on replacement. Use removeDiscovery {problem,id} to delete it. Rerun a compatible request with --problem ID --live FILE --discovery. Review changes on stale entries and repair unavailable requests.",
      liveRequestSchema,
      discoveryViewSchema,
      liveSourceOptionsSchema,
      liveDesign:
        "For saved problems, inspect exploration.bounds and exploration.cases, plus exploration.overrides and exploration.branches with --live-options or --discovery. Case index 1 is space.cases[0], values in base units. Replay a ready branch with its saved live request and compare using branches[].replay.problem and replay.live, or review replay.issue. Use design-space FILE --problem ID --live-options for explorer.liveRequest seeded from clamped worksheet values. Or use --source ID [--source-options FILE] --live-options with an input, equation, plot or worksheet model for explorer.inferredProblem and explorer.liveRequest. Review space.constants. In --source-options use fixed to replace inferred constants ([] releases them), ranges for variable bounds and modes for goal directions. Repeat those options with --live FILE for the edited request. Inspect explorer.relatedStudies on inferred trials. Use explorer.relatedPreview.problem and its live request to check a compatible point under a saved plan. Add --discovery to --live FILE to inspect explorer.discovery.current, improvements, risks and untested axes. Replay exact findings using their inputs and free:[] with unchanged limits and stress. Compare risks[].inside, outside and optional rebalanced results. Review evaluations and unresolved probes before drawing conclusions. Probe a point with free:[] or allow variable IDs to move within bounds. Each request replaces preview limits. Inspect explorer.live.match, point.pass, point.scores and point.cases. Use keepProblemDesign with exact point.inputs, problem, name and matching stress flag after review. For a source, saveEngineeringProblem with inferredProblem.space and reviewed limits first, then use its alias in the same batch.",
      adaptivePreviewSchema,
      adaptive:
        "Use design-space FILE --problem ID --adaptive N [--stress] [--improvements [--expansion FRACTION] [--improvement-inputs ID,ID]] [--levers [--lever-options FILE]] [--index K] [--reference K] [--selection I,J] [--case N|all] [--offset N --limit N] to sample continuous bounds independently of grid spacing, saved grid indices and uncertainty draws. Add --stress for the saved stress plan up to problems[].stressMaximum. Scores then account for baseline, shared draws and optional corners. Read explorer.selected.witnesses for the authored offsets behind limiting draws and corners. Check explorer.selected.neighbors for the nearest observed single-input changes that switch matching in this view. Read explorer.selected.stress and include stress:true in keepProblemDesign to recheck that plan. N is a positive design budget subject to the evaluation and check limits. results stays null. Read explorer.goals[].bestMatch for the best matching index and score per goal or null. Use --index to inspect it. Use --improvements to test changes when no sample meets all cases, checks and goal limits. Specify --expansion as a fraction of variable span (default 0.1, zero for active stress changes only). Read explorer.improvements.rows for bounds in base units or deviations in authored units, with before, after, matched and witness. Check explorer.improvements.partial. Review and save changed settings as a new problem before keeping exact witness.inputs. Use --levers with an active goal limit to test adding worksheet inputs as variables. Optional --lever-options FILE accepts {inputs?,fraction?,ranges?} with ranges:[{input,low,high}] in base units. Inspect explorer.levers.partial, baseline and rows. Compare best, reset and nearest. For a reviewed match append {id:row.input,low:row.low,high:row.high,steps:3} to space.variables, omit selected, reference, selection, dimensions and focus. Save a separate problem with the same limits and stress before keeping exact matching inputs. Read explorer.adaptive for costs, maximum budget and per-axis coverage. Each gap describes one axis only. Use explorer.samples.items in sample order, explorer.selected for case details, and explorer.matches or explorer.frontier under the active filters. Sample indices are temporary. Review a candidate and use keepProblemDesign {problem,inputs,name} with its full inputs in base units to recheck all cases and save a scenario. Sampled results cannot establish optimality or infeasibility.",
      designSpace:
        "File CLI: design-space FILE lists plots, saved studies, scenarios, options.inputs, outputs and requirements. Use createPlot then setDesignSpace with plot ID and space in base units (base = displayed * scale + offset). Leave dimensions out on creation to capture them. Use null to remove only the search. design-space FILE --plot ID [--offset N --limit 1..100] [--index N] [--case N|all] returns suggested settings and results, including items in grid order, ranked feasible points and a detailed best point. Nominal plus every named case must pass all selected checks. Keep a reviewed results.ranked entry using keepDesignPoint {plot,index,name} with its zero-based grid index, not its rank. pinDesignSpace {plot,readings?,as?,at?} adds a linked view with optional worksheet IDs. keepDesignPoint rechecks the point and saves the variable assignments as a scenario without switching the active design. A bounded worksheet search has no checked computation receipt. " +
        designTradeoffsHelp,
      worksheetInputEdit: {
        inspect: "worksheet --region ID",
        operation: "updateEquation",
        details:
          "For an editable quantity, keep the input name and unit and submit the new assignment as text. Inspect the candidate for diagnostics before accepting it. Canvas drag ticks and transient previews are not part of the edit schema.",
      },
      details:
        "Omit --compact for full provenance, selectors and receipt keys; use model --model ID or worksheet --region ID to focus.",
    },
    execution: { explicit: true, sampling: false, arbitraryCode: false },
    mathematics: {
      defaultVersion: 3,
      supportedVersions: [1, 2, 3],
      historicalVersion: 1,
      functions: Object.keys(functionsForVersion(3)),
      constants: Object.keys(scientificConstants),
      nameNotation: {
        greekLetters,
        source:
          "Use case-sensitive ASCII names in equation text and references. Exact underscore-separated components render as Greek letters (sigma_tau, Delta_T); the first underscore starts a subscript. Bare pi remains a constant in v2/v3 and a literal name in v1. Formatting does not change identity or units.",
      },
      units: [...scientificUnits],
      unitEntry:
        "In v3, type 220 lb (mass, distinct from lbf) or 8 nmi. New worksheet edits store [lb] and [nmi] explicitly. Use brackets directly when a variable shares that name. Compare unrounded quantity and bound in base units. A constraint.boundary explains apparent ties.",
      realScalarsOnly: true,
      expressionTokens: 256,
      nesting: 32,
    },
    modelFamilies: Object.entries(modelFamilies).map(([id, family]) => ({
      id,
      label: family.label,
      inputs: Object.entries(family.definition.inputs).map(([id, input]) => {
        const node = (family.definition as ModelDefinition).nodes[input.node];
        return {
          id,
          label: input.label,
          ...(node.kind === "input"
            ? { unit: node.unit, defaultValue: node.default ?? null }
            : {}),
        };
      }),
      outputs: Object.entries(family.definition.outputs).map(
        ([id, output]) => ({ id, label: output.label }),
      ),
    })),
    validation: {
      clean:
        "No worksheet diagnostics, failed constraints, unresolved model inputs, or non-current discoverable computation requests. Not an engineering safety assessment.",
    },
    editSchema: {
      type: "object",
      properties: {
        expectedDocumentId: string,
        edits: {
          type: "array",
          maxItems: 1000,
          items: {
            oneOf: Object.entries(operations).map(
              ([operation, properties]) => ({
                type: "object",
                properties: { operation: { const: operation }, ...properties },
                required: [
                  "operation",
                  ...required[operation as keyof typeof required],
                ],
                ...(operation === "keepDesignPoint"
                  ? {
                      oneOf: [
                        { required: ["plot"] },
                        { required: ["problem"] },
                      ],
                    }
                  : operation === "saveArchitecture"
                    ? {
                        anyOf: [
                          { required: ["inputs"] },
                          {
                            properties: {
                              routes: { type: "array", minItems: 1 },
                            },
                            not: { required: ["stress"] },
                          },
                        ],
                      }
                    : operation === "saveEngineeringProblem" ||
                        operation === "saveDiscovery"
                      ? { not: { required: ["id", "as"] } }
                      : {}),
                additionalProperties: false,
              }),
            ),
          },
        },
      },
      required: ["expectedDocumentId", "edits"],
      additionalProperties: false,
    },
    aliases:
      "Optional 'as' names on creation. Refer to earlier creations with '$name' in region/model/plot/problem references, plot input and output IDs, design variable, objective and requirement IDs, and case or problem input keys. Component bindings, system graph IDs, architecture route targets and sources, and selectScenario accept aliases. Use $name.inputs.PORT and $name.outputs.PORT for a placed component. Names match [A-Za-z][A-Za-z0-9_-]* and must be unique per batch.",
  });
}

function buildCompactAgentCapabilities(
  full: ReturnType<typeof buildFullAgentCapabilities>,
) {
  return freeze({
    protocolVersion: full.protocolVersion,
    stability: full.stability,
    view: "compact" as const,
    commands: full.commands,
    execution: full.execution,
    validation: full.validation,
    aliases: full.aliases,
    operations: Object.keys(operations).map((name) => ({
      name,
      required: [...required[name as keyof typeof required]],
    })),
    topics: Object.entries(CAPABILITY_TOPIC_SUMMARIES).map(
      ([name, summary]) => ({ name, summary }),
    ),
    drillDown: {
      topic: "capabilities --topic <topic>",
      operation: "capabilities --operation <operation>",
      full: "capabilities",
    },
  });
}

export type FullAgentCapabilities = ReturnType<
  typeof buildFullAgentCapabilities
>;
export type CompactAgentCapabilities = ReturnType<
  typeof buildCompactAgentCapabilities
>;
export type TopicAgentCapabilities = {
  readonly protocolVersion: number;
  readonly view: "topic";
  readonly topic: string;
  readonly summary: string;
  readonly details: unknown;
};
export type OperationAgentCapabilities = {
  readonly protocolVersion: number;
  readonly view: "operation";
  readonly operation: string;
  readonly required: readonly string[];
  readonly schema:
    | FullAgentCapabilities["editSchema"]["properties"]["edits"]["items"]["oneOf"][number]
    | undefined;
};
export type AgentCapabilitiesResult =
  | FullAgentCapabilities
  | CompactAgentCapabilities
  | TopicAgentCapabilities
  | OperationAgentCapabilities;

/** Progressive capability discovery.
 * - Default (no args): full backward-compatible JSON contract.
 * - `{ compact: true }`: ~3.5 KB summary index of commands, operations, and topics.
 * - `{ topic }`: focused documentation & schemas for one capability topic.
 * - `{ operation }`: full JSON schema for a single edit operation. */
export function agentCapabilities(options?: {
  compact?: false;
  topic?: undefined;
  operation?: undefined;
}): FullAgentCapabilities;
export function agentCapabilities(options: {
  compact: true;
  topic?: undefined;
  operation?: undefined;
}): CompactAgentCapabilities;
export function agentCapabilities(options: {
  topic: string;
  compact?: false;
  operation?: undefined;
}): TopicAgentCapabilities;
export function agentCapabilities(options: {
  operation: string;
  compact?: false;
  topic?: undefined;
}): OperationAgentCapabilities;
export function agentCapabilities(
  options?: AgentCapabilitiesOptions,
): AgentCapabilitiesResult;
export function agentCapabilities(
  options?: AgentCapabilitiesOptions,
): AgentCapabilitiesResult {
  const full = buildFullAgentCapabilities();
  if (!options) return full;
  const { compact, topic, operation } = options;
  const selected = [
    compact ? "compact" : "",
    topic ? "topic" : "",
    operation ? "operation" : "",
  ].filter(Boolean);
  if (selected.length === 0) return full;
  if (selected.length > 1) {
    invalid(
      "Specify at most one of compact, topic, or operation for capabilities discovery.",
    );
  }
  if (compact) {
    return buildCompactAgentCapabilities(full);
  }
  if (topic) {
    if (!Object.hasOwn(CAPABILITY_TOPIC_SUMMARIES, topic)) {
      invalid(
        `Unknown capability topic "${topic}". Choose one of: ${Object.keys(CAPABILITY_TOPIC_SUMMARIES).join(", ")}.`,
      );
    }
    const d = full.discovery;
    const topicPayload: Record<string, unknown> = {
      study: { study: d.study, symbolAddressing: d.symbolAddressing },
      multiFidelity: {
        multiFidelity: d.multiFidelity,
        execution: full.execution,
      },
      dsl: { dsl: d.dsl, symbolAddressing: d.symbolAddressing },
      ciCheck: { ciCheck: d.ciCheck },
      pythonModel: { pythonModel: d.pythonModel, execution: full.execution },
      worksheet: {
        symbolAddressing: d.symbolAddressing,
        worksheetInputEdit: d.worksheetInputEdit,
        views: d.views,
        compactCommands: d.compactCommands,
        regionFilter: d.regionFilter,
        details: d.details,
      },
      models: {
        reusableModels: d.reusableModels,
        worksheetComponents: d.worksheetComponents,
        modelFamilies: full.modelFamilies,
      },
      liveViews: { liveViews: d.liveViews },
      designSpace: {
        designSpace: d.designSpace,
        problems: d.problems,
        discoveries: d.discoveries,
        liveDesign: d.liveDesign,
        adaptive: d.adaptive,
        liveRequestSchema: d.liveRequestSchema,
        discoveryViewSchema: d.discoveryViewSchema,
        liveSourceOptionsSchema: d.liveSourceOptionsSchema,
        adaptivePreviewSchema: d.adaptivePreviewSchema,
      },
      architecture: {
        architecture: d.architecture,
        architectureQuerySchema: d.architectureQuerySchema,
      },
      scopedInstances: { scopedInstances: d.scopedInstances },
      mathematics: { mathematics: full.mathematics },
    };
    return freeze({
      protocolVersion: full.protocolVersion,
      view: "topic" as const,
      topic,
      summary: CAPABILITY_TOPIC_SUMMARIES[topic],
      details: topicPayload[topic],
    });
  }
  if (operation) {
    if (!Object.hasOwn(operations, operation)) {
      invalid(
        `Unknown edit operation "${operation}". Inspect capabilities --compact for the operation list.`,
      );
    }
    const opSchema = full.editSchema.properties.edits.items.oneOf.find(
      (item) => item.properties.operation.const === operation,
    );
    return freeze({
      protocolVersion: full.protocolVersion,
      view: "operation" as const,
      operation,
      required: [...required[operation as keyof typeof required]],
      schema: opSchema,
    });
  }
  return full;
}

function invalid(message: string): never {
  throw new HeadlessError("INVALID_INPUT", message);
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid("Expected an object");
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    invalid("Unknown field in edit payload");
}
function jsonSafe<T>(value: T): T {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return value;
  if (typeof value === "number")
    return (Number.isFinite(value) ? value : null) as T;
  if (Array.isArray(value))
    return value.map((item) =>
      item === undefined ? null : jsonSafe(item),
    ) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) out[k] = jsonSafe(v);
    }
    return out as T;
  }
  return null as T;
}
function resolveModelVariants(
  raw: unknown,
  resolveRef: (value: string) => string,
): SubsystemVariant[] {
  if (!Array.isArray(raw) || raw.length > 12)
    invalid("Expected an array of at most 12 subsystem variants");
  return raw.map((item) => {
    const v = record(item);
    keys(v, ["id", "name", "description", "equations"]);
    if (typeof v.id !== "string" || !v.id.trim() || v.id.length > 99)
      invalid("Each variant requires a non-empty id up to 99 characters");
    if (typeof v.name !== "string" || !v.name.trim() || v.name.length > 80)
      invalid("Each variant requires a name of 1–80 characters");
    if (
      v.description !== undefined &&
      (typeof v.description !== "string" || v.description.length > 200)
    )
      invalid("Variant description must be a string up to 200 characters");
    const rawEqs = record(v.equations);
    const entries = Object.entries(rawEqs);
    if (!entries.length)
      invalid(`Variant "${v.id}" must define at least one equation`);
    const equations: Record<string, string> = {};
    for (const [rawRegion, eqText] of entries) {
      if (!rawRegion.trim())
        invalid("Variant equation target must be nonempty");
      if (typeof eqText !== "string" || !eqText.trim() || eqText.length > 5000)
        invalid(
          "Variant equation text must be nonempty within 5,000 characters",
        );
      const regionId = resolveRef(rawRegion);
      if (Object.hasOwn(equations, regionId))
        invalid(`Duplicate equation target "${regionId}" in variant "${v.id}"`);
      equations[regionId] = eqText;
    }
    return {
      id: v.id,
      name: v.name,
      ...(v.description !== undefined
        ? { description: v.description as string }
        : {}),
      equations,
    };
  });
}
function validateSubsystemTemplate(raw: unknown): SubsystemTemplate {
  const t = record(raw);
  keys(t, [
    "id",
    "name",
    "description",
    "inputs",
    "equations",
    "outputs",
    "variants",
  ]);
  if (typeof t.id !== "string" || !t.id.trim() || t.id.length > 200)
    invalid("Subsystem template requires a non-empty id up to 200 characters");
  if (typeof t.name !== "string" || !t.name.trim() || t.name.length > 80)
    invalid("Subsystem template requires a name of 1–80 characters");
  if (
    t.description !== undefined &&
    (typeof t.description !== "string" || t.description.length > 500)
  )
    invalid("Subsystem template description must be up to 500 characters");
  if (!Array.isArray(t.inputs) || !Array.isArray(t.equations))
    invalid("Subsystem template requires inputs and equations arrays");
  const validateTemplateEntry = (
    item: unknown,
    kind: "input" | "equation",
    textKey: "defaultText" | "text",
  ) => {
    const entry = record(item);
    keys(entry, ["symbol", textKey, "displayUnit", "label"]);
    if (typeof entry.symbol !== "string" || !entry.symbol.trim())
      invalid(`Template ${kind} requires a symbol`);
    const body = entry[textKey];
    if (typeof body !== "string" || !body.trim() || body.length > 5000)
      invalid(`Template ${kind} requires non-empty ${textKey}`);
    if (
      entry.displayUnit !== undefined &&
      (typeof entry.displayUnit !== "string" ||
        !entry.displayUnit.trim() ||
        entry.displayUnit.length > 60)
    )
      invalid(`Template ${kind} displayUnit must be 1–60 characters`);
    if (
      entry.label !== undefined &&
      (typeof entry.label !== "string" ||
        !entry.label.trim() ||
        entry.label.length > 80)
    )
      invalid(`Template ${kind} label must be 1–80 characters`);
    return {
      symbol: entry.symbol,
      body,
      ...(entry.displayUnit !== undefined
        ? { displayUnit: entry.displayUnit }
        : {}),
      ...(entry.label !== undefined ? { label: entry.label } : {}),
    };
  };
  const inputs = t.inputs.map((item) => {
    const { body, ...rest } = validateTemplateEntry(
      item,
      "input",
      "defaultText",
    );
    return { ...rest, defaultText: body };
  });
  const equations = t.equations.map((item) => {
    const { body, ...rest } = validateTemplateEntry(item, "equation", "text");
    return { ...rest, text: body };
  });
  if (
    !Array.isArray(t.outputs) ||
    !t.outputs.length ||
    t.outputs.some((o) => typeof o !== "string" || !o.trim())
  )
    invalid("Subsystem template requires at least one output symbol");
  let variants: SubsystemTemplate["variants"];
  if (t.variants !== undefined) {
    variants = resolveModelVariants(t.variants, (sym) => sym);
  }
  return {
    id: t.id,
    name: t.name,
    ...(t.description !== undefined
      ? { description: t.description as string }
      : {}),
    inputs,
    equations,
    outputs: [...(t.outputs as string[])],
    ...(variants !== undefined ? { variants } : {}),
  };
}

/** Additional operations a host adds to the edit batch, inside its transaction. */
export type EditExtension = Readonly<{
  has: (operation: string) => boolean;
  /** Apply one edit; `aliases` holds earlier creations. Returns all aliases. */
  apply: (
    editor: HeadlessTransactionEdits,
    edit: Record<string, unknown>,
    aliases: ReadonlyMap<string, string>,
  ) => Readonly<Record<string, string>>;
}>;

/** Untrusted JSON enters here. Every operation publishes through the existing transaction. */
export function editWorkspace(
  workspace: HeadlessWorkspace,
  payload: unknown,
  extension?: EditExtension,
) {
  try {
    json(payload);
  } catch {
    invalid("Expected a plain JSON edit payload with finite numbers");
  }
  const batch = record(payload);
  keys(batch, ["expectedDocumentId", "edits"]);
  if (
    typeof batch.expectedDocumentId !== "string" ||
    !batch.expectedDocumentId ||
    !Array.isArray(batch.edits) ||
    batch.edits.length > 1000
  )
    invalid(
      "Expected expectedDocumentId and an edits array of at most 1,000 operations",
    );
  const aliases = workspace.transaction(batch.expectedDocumentId, (editor) => {
    const aliases: Record<string, string> = Object.create(null);
    const target = (value: string) => {
      if (value.startsWith("$"))
        return (
          aliases[value.slice(1)] ??
          invalid(`Unknown or forward alias: ${value}`)
        );
      if (value.startsWith("@")) return editor.resolveSymbolStrict(value);
      return value;
    };
    const resolveBindings = (raw: unknown) =>
      raw === undefined
        ? {}
        : {
            bindings: Object.fromEntries(
              Object.entries(raw as Record<string, string>).map(
                ([port, source]) => [port, target(source)],
              ),
            ),
          };
    const registerPortAliases = (
      alias: unknown,
      placed: {
        inputs: Readonly<Record<string, string>>;
        outputs: Readonly<Record<string, string>>;
      },
    ) => {
      // Creation aliases cannot contain dots, so port paths never shadow
      // another creation, even if an input is also an output.
      if (!alias) return;
      for (const kind of ["inputs", "outputs"] as const)
        for (const [port, id] of Object.entries(placed[kind]))
          aliases[`${alias}.${kind}.${port}`] = id;
    };
    for (const raw of batch.edits as unknown[]) {
      const edit = record(raw);
      if (
        extension &&
        typeof edit.operation === "string" &&
        !Object.hasOwn(operations, edit.operation) &&
        extension.has(edit.operation)
      ) {
        Object.assign(
          aliases,
          extension.apply(editor, edit, new Map(Object.entries(aliases))),
        );
        continue;
      }
      if (
        typeof edit.operation !== "string" ||
        !Object.hasOwn(operations, edit.operation)
      )
        invalid("Unknown edit operation");
      const operation = edit.operation as keyof typeof operations;
      const properties = operations[operation] as Record<string, unknown>;
      keys(edit, ["operation", ...Object.keys(properties)]);
      for (const field of required[operation])
        if (!Object.hasOwn(edit, field)) invalid(`Missing ${field}`);
      for (const [field, value] of Object.entries(edit)) {
        if (field === "operation") continue;
        if (field === "value") {
          if (
            typeof value !== "number" ||
            !Number.isFinite(value) ||
            Math.abs(value) > 1e12
          )
            invalid("Expected a finite input within ±1e12");
        } else if (
          field === "preserveSelection" ||
          field === "preserveInputOverrides" ||
          field === "folded" ||
          field === "enabled"
        ) {
          if (typeof value !== "boolean")
            invalid(`Expected a boolean ${field} flag.`);
        } else if (field === "index") {
          if (
            typeof value !== "number" ||
            !Number.isSafeInteger(value) ||
            value < 0
          )
            invalid("Expected a nonnegative grid index");
        } else if (field === "maxIterations") {
          if (
            typeof value !== "number" ||
            !Number.isSafeInteger(value) ||
            value < 1 ||
            value > 40
          )
            invalid("Expected maxIterations to be an integer between 1 and 40");
        } else if (field === "tolerance" || field === "damping") {
          if (
            typeof value !== "number" ||
            !Number.isFinite(value) ||
            value <= 0 ||
            value > 1
          )
            invalid(`Expected ${field} to be a finite number in (0, 1]`);
        } else if (
          field === "extraOutputs" ||
          field === "readings" ||
          field === "outputs" ||
          field === "instanceIds"
        ) {
          if (
            !Array.isArray(value) ||
            value.some((v) => typeof v !== "string" || !v.length)
          )
            invalid(`Expected an array of nonempty IDs for ${field}`);
        } else if (field === "members") {
          if (
            !Array.isArray(value) ||
            !value.length ||
            value.some((v) => typeof v !== "string" || !v.length)
          )
            invalid("Expected a non-empty array of member IDs");
        } else if (field === "inputs" && operation === "createWorksheetModel") {
          if (
            !Array.isArray(value) ||
            value.some((v) => typeof v !== "string" || !v.length)
          )
            invalid("Expected an array of input region IDs");
        } else if (field === "source" && operation === "applyDslPatch") {
          if (typeof value !== "string" || !value.trim())
            invalid("Expected non-empty System DSL source");
        } else if (
          field === "source" ||
          field === "spec" ||
          field === "template" ||
          field === "network"
        ) {
          record(value);
        } else if (field === "routes" || field === "variants") {
          if (!Array.isArray(value)) invalid(`Expected an array for ${field}.`);
        } else if (field === "bindings") {
          if (
            Object.values(record(value)).some(
              (v) => typeof v !== "string" || !v,
            )
          )
            invalid("Bind each component input to a worksheet ID");
        } else if (
          field === "stress" &&
          (operation === "keepProblemDesign" ||
            operation === "saveArchitecture")
        ) {
          if (typeof value !== "boolean")
            invalid("Expected a boolean stress flag.");
        } else if (
          field === "stress" ||
          field === "live" ||
          field === "view" ||
          field === "limits" ||
          field === "inputs"
        ) {
          record(value);
        } else if (field === "space" || field === "quantity") {
          if (value !== null) record(value);
        } else if (field === "at") {
          const at = record(value);
          keys(at, ["x", "y"]);
          if (
            typeof at.x !== "number" ||
            typeof at.y !== "number" ||
            !Number.isFinite(at.x) ||
            !Number.isFinite(at.y)
          )
            invalid("Expected finite x/y coordinates");
        } else if (typeof value !== "string" || !value.length)
          invalid(`Expected nonempty ${field}`);
      }
      if (
        edit.as !== undefined &&
        (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(edit.as as string) ||
          Object.hasOwn(aliases, edit.as as string))
      )
        invalid("Invalid or duplicate creation alias");
      let created: string | undefined;
      const at = edit.at as { x: number; y: number } | undefined;
      switch (operation) {
        case "createEquation":
          created = editor.createEquation(edit.text as string, at);
          break;
        case "createNote":
          created = editor.createNote(edit.text as string, at);
          break;
        case "updateEquation":
          editor.updateEquation(
            target(edit.region as string),
            edit.text as string,
          );
          break;
        case "setQuantitySpec":
          editor.setQuantitySpec(
            target(edit.region as string),
            edit.quantity as QuantitySpecEdit | null,
          );
          break;
        case "enableScientificMathV3":
          editor.enableScientificMathV3(target(edit.region as string));
          break;
        case "enableScientificMath":
          editor.enableScientificMath(target(edit.region as string));
          break;
        case "updateNote":
          editor.updateNote(target(edit.region as string), edit.text as string);
          break;
        case "createPlot":
          created = editor.createPlot(
            target(edit.output as string),
            target(edit.input as string),
            (edit.extraOutputs as string[] | undefined)?.map(target),
            at,
          );
          break;
        case "branchSearch":
          created = editor.branchSearch(resolveBranchSearch(edit, target));
          break;
        case "createLiveView":
          created = editor.createLiveView(
            resolveLiveView(edit.view, target),
            at,
            edit.scope === undefined ? undefined : target(edit.scope as string),
          );
          break;
        case "setLiveView":
          editor.setLiveView(
            target(edit.id as string),
            resolveLiveView(edit.view, target),
            edit.preserveSelection as boolean | undefined,
          );
          break;
        case "saveEngineeringProblem": {
          if (edit.id && edit.as)
            invalid("Only a new problem can define an alias");
          const space = resolveDesignSpace(edit.space, target);
          if (!space) invalid("Provide a design space");
          created = editor.saveEngineeringProblem({
            ...(edit.id ? { id: target(edit.id as string) } : {}),
            name: edit.name as string,
            space,
            ...(edit.stress === undefined
              ? {}
              : { stress: resolveDesignStress(edit.stress, target) }),
            ...(edit.limits === undefined
              ? {}
              : { limits: resolveProblemLimits(edit.limits, target) }),
          });
          break;
        }
        case "saveDiscovery":
          if (edit.id && edit.as)
            invalid("Only a new discovery can define an alias");
          created = editor.saveDiscovery({
            problem: target(edit.problem as string),
            ...(edit.id !== undefined ? { id: target(edit.id as string) } : {}),
            name: edit.name as string,
            live: resolveLiveRequest(edit.live, target),
            ...(edit.view !== undefined && {
              view: resolveDiscoveryView(edit.view, target),
            }),
          });
          break;
        case "removeDiscovery":
          editor.removeDiscovery(
            target(edit.problem as string),
            target(edit.id as string),
          );
          break;
        case "removeEngineeringProblem":
          editor.removeEngineeringProblem(target(edit.id as string));
          break;
        case "setDesignSpace":
          editor.setDesignSpace(
            target(edit.plot as string),
            resolveDesignSpace(edit.space, target),
          );
          break;
        case "pinDesignSpace":
          created = editor.pinDesignSpace(
            target(edit.plot as string),
            (edit.readings as string[] | undefined)?.map(target),
            at,
          );
          break;
        case "keepProblemDesign":
          editor.keepProblemDesign(
            target(edit.problem as string),
            resolveProblemInputs(edit.inputs, target),
            edit.name as string,
            edit.stress as boolean | undefined,
          );
          break;
        case "keepDesignPoint":
          if (!!edit.plot === !!edit.problem)
            invalid("Choose either plot or problem.");
          if (edit.problem)
            editor.keepProblemPoint(
              target(edit.problem as string),
              edit.index as number,
              edit.name as string,
            );
          else
            editor.keepDesignPoint(
              target(edit.plot as string),
              edit.index as number,
              edit.name as string,
            );
          break;
        case "createReusableModel":
          created = editor.createReusableModel(
            edit.name as string,
            edit.source as ModelSource,
            at!,
          );
          break;
        case "setSystemGraph":
          editor.setSystemGraph(
            target(edit.problem as string),
            resolveSystemSpec(edit.spec, target),
          );
          break;
        case "saveArchitecture":
          created = editor.saveArchitecture({
            problem: target(edit.problem as string),
            name: edit.name as string,
            routes: resolveArchitectureRoutes(
              edit.routes,
              target,
              edit.inputs !== undefined,
            ),
            ...(edit.inputs !== undefined && {
              inputs: resolveProblemInputs(edit.inputs, target),
            }),
            ...(edit.stress !== undefined && {
              stress: edit.stress as boolean,
            }),
          });
          break;
        case "selectScenario":
          editor.selectScenario(target(edit.scenario as string));
          break;
        case "insertWorksheetComponent": {
          const placed = editor.insertWorksheetComponent({
            instance: target(edit.instance as string),
            revision: edit.revision as string,
            prefix: edit.prefix as string,
            ...(at && { at }),
            ...resolveBindings(edit.bindings),
          });
          created = placed.id;
          registerPortAliases(edit.as, placed);
          break;
        }
        case "createModel":
          created = editor.createModel(
            edit.family as keyof typeof modelFamilies,
          );
          break;
        case "setModelInput":
          editor.setModelInput(
            target(edit.model as string),
            edit.input as string,
            edit.value as number,
          );
          break;
        case "createWorksheetModel":
          created = editor.createWorksheetModel({
            name: edit.name as string,
            members: (edit.members as string[]).map(target),
            inputs: (edit.inputs as string[]).map(target),
            outputs: (edit.outputs as string[]).map(target),
            ...(edit.folded !== undefined
              ? { folded: edit.folded as boolean }
              : {}),
            ...(at ? { at } : {}),
          });
          break;
        case "setModelVariants":
          editor.setModelVariants(
            target(edit.model as string),
            resolveModelVariants(edit.variants, target),
            edit.activeVariant as string | undefined,
          );
          break;
        case "switchModelVariant":
          editor.switchModelVariant(
            target(edit.model as string),
            edit.variant as string,
          );
          break;
        case "setSizingClosure":
          created = editor.setSizingClosure({
            ...(edit.id !== undefined ? { id: target(edit.id as string) } : {}),
            ...(edit.name !== undefined ? { name: edit.name as string } : {}),
            inputId: target(edit.inputId as string),
            targetId: target(edit.targetId as string),
            ...(edit.tolerance !== undefined
              ? { tolerance: edit.tolerance as number }
              : {}),
            ...(edit.maxIterations !== undefined
              ? { maxIterations: edit.maxIterations as number }
              : {}),
            ...(edit.damping !== undefined
              ? { damping: edit.damping as number }
              : {}),
            ...(edit.enabled !== undefined
              ? { enabled: edit.enabled as boolean }
              : {}),
          });
          break;
        case "removeSizingClosure":
          editor.removeSizingClosure(target(edit.id as string));
          break;
        case "setConservationNetwork": {
          const rawNet = edit.network as ConservationNetworkSpec;
          const resolvedNet =
            rawNet && Array.isArray(rawNet.components)
              ? resolveConservationNetworkRefs(rawNet, target)
              : rawNet;
          created = editor.setConservationNetwork(resolvedNet);
          break;
        }
        case "removeConservationNetwork":
          editor.removeConservationNetwork(target(edit.id as string));
          break;
        case "instantiateScopedSubsystem": {
          const placed = editor.instantiateScopedSubsystem(
            validateSubsystemTemplate(edit.template),
            {
              prefix: edit.prefix as string,
              ...(edit.name !== undefined ? { name: edit.name as string } : {}),
              ...resolveBindings(edit.bindings),
              ...(at && { at }),
              ...(edit.folded !== undefined
                ? { folded: edit.folded as boolean }
                : {}),
            },
          );
          created = placed.modelId;
          registerPortAliases(edit.as, placed);
          break;
        }
        case "syncScopedInstances":
          editor.syncScopedInstances(validateSubsystemTemplate(edit.template), {
            ...(edit.instanceIds !== undefined
              ? {
                  instanceIds: (edit.instanceIds as string[]).map(target),
                }
              : {}),
            ...(edit.preserveInputOverrides !== undefined
              ? {
                  preserveInputOverrides:
                    edit.preserveInputOverrides as boolean,
                }
              : {}),
          });
          break;
        case "applyDslPatch":
          editor.applyDslPatch(edit.source as string);
          break;
      }
      if (created && edit.as) aliases[edit.as as string] = created;
    }
    return aliases;
  });
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    documentId: workspace.read().id,
    aliases: { ...aliases },
  });
}

/** Run a composable multi-domain study and return a frozen, JSON-safe payload. */
export function studyWorkspace(
  workspace: HeadlessWorkspace,
  request?: unknown,
) {
  if (request !== undefined) {
    try {
      json(request);
    } catch {
      invalid("Expected a plain JSON study request with finite numbers");
    }
    record(request);
  }
  const result = workspace.study(request as UnifiedStudyRequest | undefined);
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    documentId: workspace.read().id,
    ...jsonSafe(result),
  });
}

/** Export a workspace as deterministic System DSL inside a frozen JSON-safe payload. */
export function exportWorkspaceDsl(
  workspace: HeadlessWorkspace,
  options?: { includeIds?: boolean; includeLayout?: boolean },
) {
  let opts: ExportDslOptions | undefined;
  if (options !== undefined) {
    const obj = record(options);
    keys(obj, ["includeIds", "includeLayout"]);
    if (obj.includeIds !== undefined && typeof obj.includeIds !== "boolean")
      invalid("Expected a boolean includeIds option");
    if (
      obj.includeLayout !== undefined &&
      typeof obj.includeLayout !== "boolean"
    )
      invalid("Expected a boolean includeLayout option");
    opts = {
      ...(obj.includeIds !== undefined
        ? { includeIds: obj.includeIds as boolean }
        : {}),
      ...(obj.includeLayout !== undefined
        ? { includeLayout: obj.includeLayout as boolean }
        : {}),
    };
  }
  const dsl = workspace.exportDsl(opts);
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    documentId: workspace.read().id,
    dsl,
    omitted: dslOmissions(
      sessionOf(workspace),
      workspace.models().map((model) => model.id),
    ),
  });
}

export type CiCheckOptions = {
  minYieldPct?: number;
  yieldSigmaPct?: number;
  yieldSamples?: number;
  yieldSeed?: number;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
};

function escapeMarkdownCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function formatCiNumber(value: number, signed = false): string {
  if (!Number.isFinite(value)) return "—";
  const rounded = Number(value.toPrecision(6));
  const prefix = signed && rounded > 0 ? "+" : "";
  return `${prefix}${rounded}`;
}

function formatCiMetric(value: number, unit: string, signed = false): string {
  const num = formatCiNumber(value, signed);
  return unit ? `${num} ${unit}` : num;
}

/** Headless CI PR verification gate: validation + multi-domain gates + optional Monte Carlo yield + Markdown PR report. */
export function ciCheckWorkspace(
  workspace: HeadlessWorkspace,
  options?: CiCheckOptions,
) {
  let minYieldPct: number | undefined;
  let yieldSigmaPct = 5;
  let yieldSamples = 500;
  let yieldSeed = 42;
  let includeGeometry = true;
  let includeTransient = true;
  let allScenarios = true;

  if (options !== undefined) {
    try {
      json(options);
    } catch {
      invalid(
        "Expected a plain JSON ci-check options object with finite numbers",
      );
    }
    const obj = record(options);
    keys(obj, [
      "minYieldPct",
      "yieldSigmaPct",
      "yieldSamples",
      "yieldSeed",
      "includeGeometry",
      "includeTransient",
      "allScenarios",
    ]);
    if (obj.minYieldPct !== undefined) {
      if (
        typeof obj.minYieldPct !== "number" ||
        !Number.isFinite(obj.minYieldPct) ||
        obj.minYieldPct < 0 ||
        obj.minYieldPct > 100
      )
        invalid("Expected minYieldPct to be a finite number in [0, 100]");
      minYieldPct = obj.minYieldPct;
    }
    if (obj.yieldSigmaPct !== undefined) {
      if (
        typeof obj.yieldSigmaPct !== "number" ||
        !Number.isFinite(obj.yieldSigmaPct) ||
        obj.yieldSigmaPct <= 0 ||
        obj.yieldSigmaPct > 100
      )
        invalid("Expected yieldSigmaPct to be a finite number in (0, 100]");
      yieldSigmaPct = obj.yieldSigmaPct;
    }
    if (obj.yieldSamples !== undefined) {
      if (
        typeof obj.yieldSamples !== "number" ||
        !Number.isSafeInteger(obj.yieldSamples) ||
        obj.yieldSamples < 10 ||
        obj.yieldSamples > 5000
      )
        invalid("Expected yieldSamples to be an integer between 10 and 5000");
      yieldSamples = obj.yieldSamples;
    }
    if (obj.yieldSeed !== undefined) {
      if (
        typeof obj.yieldSeed !== "number" ||
        !Number.isSafeInteger(obj.yieldSeed) ||
        obj.yieldSeed < 0 ||
        obj.yieldSeed > 2147483647
      )
        invalid("Expected yieldSeed to be an integer between 0 and 2147483647");
      yieldSeed = obj.yieldSeed;
    }
    if (obj.includeGeometry !== undefined) {
      if (typeof obj.includeGeometry !== "boolean")
        invalid("Expected a boolean includeGeometry option");
      includeGeometry = obj.includeGeometry;
    }
    if (obj.includeTransient !== undefined) {
      if (typeof obj.includeTransient !== "boolean")
        invalid("Expected a boolean includeTransient option");
      includeTransient = obj.includeTransient;
    }
    if (obj.allScenarios !== undefined) {
      if (typeof obj.allScenarios !== "boolean")
        invalid("Expected a boolean allScenarios option");
      allScenarios = obj.allScenarios;
    }
  }

  const validation = validateWorkspace(workspace);
  const studyRequest: UnifiedStudyRequest = {
    gates: {
      includeGeometry,
      includeTransient,
      allScenarios,
    },
    critique: { includeGeometry, includeTransient, allScenarios },
  };

  if (minYieldPct !== undefined) {
    studyRequest.yield = {
      sigmaPct: yieldSigmaPct,
      samples: yieldSamples,
      seed: yieldSeed,
      includeGeometry,
      includeTransient,
      allScenarios,
    };
  }

  const studyResult = workspace.study(studyRequest);
  const gates = jsonSafe(studyResult.gates!);
  const yieldResult = studyResult.yield ? jsonSafe(studyResult.yield) : null;
  const critique = jsonSafe(studyResult.critique!);
  const yieldPass =
    minYieldPct === undefined
      ? true
      : yieldResult !== null && yieldResult.yieldPct >= minYieldPct;
  const pass = validation.clean && gates.pass && yieldPass;
  const documentId = workspace.read().id;

  const totalGates = gates.gates.length;
  const passedGates = gates.gates.filter((g) => g.pass).length;
  const failedGates = gates.violatedCount;
  const summary = {
    status: pass ? ("PASS" as const) : ("FAIL" as const),
    totalGates,
    passedGates,
    failedGates,
    validationIssues: validation.issues.length,
    counts: gates.counts,
    worstMargin:
      gates.worstMargin !== null && Number.isFinite(gates.worstMargin)
        ? gates.worstMargin
        : null,
    minYieldPct: minYieldPct ?? null,
    yieldPct: yieldResult ? yieldResult.yieldPct : null,
    cpk: yieldResult ? yieldResult.cpk : null,
    yieldPass,
  };

  const lines: string[] = [
    `## Manifold CI Gate: **${summary.status}**`,
    "",
    `- **Document:** \`${documentId}\``,
    `- **Validation:** ${validation.clean ? "Clean (0 issues)" : `Failed (${validation.issues.length} issue${validation.issues.length === 1 ? "" : "s"})`}`,
    `- **Gates:** ${passedGates}/${totalGates} passed (${failedGates} failed) — Worksheet: ${gates.counts.worksheet}, Geometry: ${gates.counts.geometry}, Transient: ${gates.counts.transient}, Corners: ${gates.counts.scenarios}`,
  ];
  if (yieldResult !== null && minYieldPct !== undefined) {
    const cpkLabel =
      yieldResult.cpk !== null ? formatCiNumber(yieldResult.cpk) : "N/A";
    lines.push(
      `- **Monte Carlo Yield:** ${formatCiNumber(yieldResult.yieldPct)}% (threshold >= ${formatCiNumber(minYieldPct)}%, Cpk: ${cpkLabel}, ${yieldResult.samples} samples, ±${formatCiNumber(yieldSigmaPct)}% sigma) — **${yieldPass ? "PASS" : "FAIL"}**`,
    );
    if (yieldResult.heldFixed.length > 0)
      lines.push(
        `- **Held fixed in yield:** ${yieldResult.heldFixed.map((h) => escapeMarkdownCell(`${h.name} (${h.reason})`)).join(", ")}`,
      );
  }
  lines.push("");
  lines.push("### Multi-Domain Gates");
  lines.push("");
  if (gates.gates.length === 0) {
    lines.push("_No engineering gates defined._");
  } else {
    lines.push("| Gate | Domain | Corner | Value | Limit | Margin | Status |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- |");
    for (const gate of gates.gates) {
      const label = escapeMarkdownCell(gate.label);
      const domain = escapeMarkdownCell(gate.domain);
      const corner = escapeMarkdownCell(gate.scenarioLabel);
      const valueStr = escapeMarkdownCell(
        formatCiMetric(gate.value, gate.unit),
      );
      const limitStr = escapeMarkdownCell(
        formatCiMetric(gate.limit, gate.unit),
      );
      const marginStr = escapeMarkdownCell(
        formatCiMetric(gate.margin, gate.unit, true),
      );
      const statusStr = gate.pass ? "PASS" : "FAIL";
      lines.push(
        `| ${label} | ${domain} | ${corner} | ${valueStr} | ${limitStr} | ${marginStr} | ${statusStr} |`,
      );
    }
  }
  if (critique.findings.length > 0) {
    lines.push("");
    lines.push("### Model Critique");
    lines.push("");
    lines.push(
      "_Questions about the model, not gate failures. They do not change the result above._",
    );
    lines.push("");
    for (const finding of critique.findings) {
      lines.push(
        `- **${finding.kind}** ${escapeMarkdownCell(finding.summary)} ${escapeMarkdownCell(finding.suggestion)}`,
      );
    }
  }
  if (!validation.clean) {
    lines.push("");
    lines.push("### Validation Issues");
    lines.push("");
    for (const issue of validation.issues) {
      lines.push(
        `- \`${escapeMarkdownCell(issue.kind)}\` (${escapeMarkdownCell(issue.target)}): ${escapeMarkdownCell(issue.message)}`,
      );
    }
  }
  const markdown = lines.join("\n");

  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    documentId,
    pass,
    summary,
    validation,
    gates,
    yield: yieldResult,
    critique,
    markdown,
  });
}

/** Only public discovery snapshots are exposed, never persistent collection internals. */
export function inspectWorkspace(workspace: HeadlessWorkspace) {
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    documentId: workspace.read().id,
    document: workspace.read().document,
    worksheet: workspace.worksheet(),
    models: workspace.models().map((model) => ({
      ...model,
      requests: model.requests.map((request) => ({
        id: request.id,
        label: request.label,
        reference: request.reference,
        outputs: request.outputs,
        result: {
          status: request.result.status,
          ...("reason" in request.result
            ? { reason: request.result.reason }
            : {}),
          ...("job" in request.result ? { job: request.result.job } : {}),
          ...(request.result.receipt
            ? {
                receipt: {
                  id: request.result.receipt.id,
                  key: request.result.receipt.key,
                  outcome: request.result.receipt.outcome,
                  physicalValidity: request.result.receipt.physicalValidity,
                },
              }
            : {}),
        },
      })),
    })),
  });
}
export type AgentSnapshot = ReturnType<typeof inspectWorkspace>;

function compactProjection(result: ProjectionResult) {
  if (result.status !== "resolved") return result;
  if (result.projection.type === "scalar") {
    const value = result.projection.value;
    scalar(value);
    return {
      status: result.status,
      type: "scalar",
      value: value.value,
      unit: value.unit,
    };
  }
  return {
    status: result.status,
    type: result.projection.type,
    value: result.projection.value,
  };
}

/** Same worksheet facts, without dimension vectors or constraint expression trees. */
export function summarizeWorksheet(workspace: HeadlessWorkspace) {
  const worksheet = workspace.worksheet();
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    view: "compact" as const,
    documentId: worksheet.documentId,
    context: worksheet.context,
    ...(worksheet.numberFormat && { numberFormat: worksheet.numberFormat }),
    regions: worksheet.regions.map((region) => ({
      id: region.id,
      text: region.text,
      mathVersion: region.mathVersion,
      kind: region.kind,
      name: region.name,
      editable: region.editable,
      ...(region.displayUnit ? { displayUnit: region.displayUnit } : {}),
      ...(region.quantitySpec ? { quantitySpec: region.quantitySpec } : {}),
      ...(region.numberFormat && { numberFormat: region.numberFormat }),
      ...(region.equationDisplay
        ? { equationDisplay: region.equationDisplay }
        : {}),
      ...(region.equationWidth !== undefined
        ? { equationWidth: region.equationWidth }
        : {}),
      quantity: region.quantity
        ? {
            value: region.quantity.value,
            unit: region.quantity.unit,
            ...(region.quantity.absolute !== undefined
              ? { absolute: region.quantity.absolute }
              : {}),
          }
        : null,
      diagnostic: region.diagnostic,
      constraint: region.constraint
        ? {
            pass: region.constraint.pass,
            bound: region.constraint.bound.value,
            ...(region.constraint.boundary
              ? { boundary: region.constraint.boundary }
              : {}),
            unit: region.quantity?.unit ?? null,
          }
        : null,
    })),
  });
}

/** Opt-in compact discovery. Full inspectWorkspace contracts remain unchanged. No execution. */
export function summarizeWorkspace(workspace: HeadlessWorkspace) {
  const models = workspace.models();
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    view: "compact" as const,
    documentId: workspace.read().id,
    document: workspace.read().document,
    worksheet: summarizeWorksheet(workspace),
    models: models.map((model) => ({
      id: model.id,
      label: model.label,
      documentId: model.documentId,
      inputs: model.inputs.map((input) => ({
        id: input.id,
        label: input.label,
        unit: input.unit,
        defaultValue: input.defaultValue,
        binding: input.binding,
        numericEdit: input.numericEdit,
        projection: compactProjection(input.projection),
      })),
      outputs: model.outputs.map((output) => ({
        id: output.id,
        label: output.label,
        unit: output.unit,
        projection: compactProjection(output.projection),
      })),
      requests: model.requests.map((request) => ({
        id: request.id,
        label: request.label,
        outputs: request.outputs,
        result: {
          status: request.result.status,
          ...("reason" in request.result
            ? { reason: request.result.reason }
            : {}),
          ...("job" in request.result ? { job: request.result.job } : {}),
          ...(request.result.receipt
            ? {
                receipt: {
                  id: request.result.receipt.id,
                  outcome: request.result.receipt.outcome,
                  physicalValidity: request.result.receipt.physicalValidity,
                },
              }
            : {}),
        },
      })),
    })),
  });
}
export type CompactAgentSnapshot = ReturnType<typeof summarizeWorkspace>;

/** File admission has already succeeded; this reports content issues, not physical safety. */
export function validateWorkspace(workspace: HeadlessWorkspace) {
  const snapshot = inspectWorkspace(workspace);
  const issues: { kind: string; target: string; message: string }[] = [];
  for (const region of snapshot.worksheet.regions) {
    if (region.diagnostic)
      issues.push({
        kind: "worksheet-diagnostic",
        target: region.id,
        message: region.diagnostic,
      });
    else if (region.kind === "draft")
      issues.push({
        kind: "draft",
        target: region.id,
        message: "Incomplete mathematical source",
      });
    if (region.constraint?.pass === false)
      issues.push({
        kind: "constraint-failed",
        target: region.id,
        message: "Worksheet constraint does not hold",
      });
  }
  for (const model of snapshot.models) {
    for (const input of model.inputs)
      if (input.projection.status !== "resolved")
        issues.push({
          kind: "unresolved-input",
          target: `${model.id}/${input.id}`,
          message: `Input projection: ${input.projection.status}`,
        });
    for (const request of model.requests)
      if (request.result.status !== "current")
        issues.push({
          kind: "computation-not-current",
          target: request.id,
          message: `Computation: ${request.result.status}`,
        });
  }
  const consistency = workspace.study({ consistency: true }).consistency;
  const consistencyWarnings =
    consistency?.disagreements.map((d) => ({
      id: d.id,
      kind: d.kind,
      target: d.worksheetRegionId,
      otherTarget: d.otherSourceId,
      summary: d.summary,
    })) ?? [];
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    documentId: snapshot.documentId,
    admitted: true,
    physicalValidity: "not-assessed",
    clean: issues.length === 0,
    issues,
    ...(consistencyWarnings.length > 0 ? { consistencyWarnings } : {}),
  });
}

function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim())
    invalid(`Expected non-empty string for ${field}`);
  return value;
}

function validateMultiFidelityRequest(
  request: unknown,
): WorkspaceMultiFidelityRequest {
  try {
    json(request);
  } catch {
    invalid("Expected a plain JSON multi-fidelity request with finite numbers");
  }
  const rec = record(request);
  keys(rec, [
    "objective",
    "designInputs",
    "goal",
    "maxL2Evaluations",
    "initialAnchorPoints",
    "kernel",
    "includeGeometry",
    "includeTransient",
    "allScenarios",
    "allowNonDecisionInputs",
    "l2Adapter",
  ]);
  const objective = requireNonEmptyString(rec.objective, "objective");
  if (!Array.isArray(rec.designInputs) || rec.designInputs.length === 0)
    invalid("Expected a non-empty designInputs array");
  const designInputs: MultiFidelityDesignInput[] = rec.designInputs.map(
    (item) => {
      const inp = record(item);
      keys(inp, ["id", "min", "max", "initial"]);
      const id = requireNonEmptyString(inp.id, "designInputs[].id");
      for (const bound of ["min", "max", "initial"] as const) {
        const val = inp[bound];
        if (
          val !== undefined &&
          (typeof val !== "number" || !Number.isFinite(val))
        )
          invalid(`Expected finite number for designInputs[].${bound}`);
      }
      return {
        id,
        ...(inp.min !== undefined ? { min: inp.min as number } : {}),
        ...(inp.max !== undefined ? { max: inp.max as number } : {}),
        ...(inp.initial !== undefined
          ? { initial: inp.initial as number }
          : {}),
      };
    },
  );
  let goal: MultiFidelityGoal | undefined;
  if (rec.goal !== undefined) {
    if (rec.goal !== "minimize" && rec.goal !== "maximize")
      invalid('Expected goal to be "minimize" or "maximize"');
    goal = rec.goal;
  }
  let maxL2Evaluations: number | undefined;
  if (rec.maxL2Evaluations !== undefined) {
    if (
      typeof rec.maxL2Evaluations !== "number" ||
      !Number.isSafeInteger(rec.maxL2Evaluations) ||
      rec.maxL2Evaluations < 1
    )
      invalid("Expected maxL2Evaluations to be a positive integer");
    maxL2Evaluations = rec.maxL2Evaluations;
  }
  let initialAnchorPoints: number | undefined;
  if (rec.initialAnchorPoints !== undefined) {
    if (
      typeof rec.initialAnchorPoints !== "number" ||
      !Number.isSafeInteger(rec.initialAnchorPoints) ||
      rec.initialAnchorPoints < 0
    )
      invalid("Expected initialAnchorPoints to be a non-negative integer");
    initialAnchorPoints = rec.initialAnchorPoints;
  }
  let kernel: RbfKernelKind | undefined;
  if (rec.kernel !== undefined) {
    if (rec.kernel !== "multiquadric" && rec.kernel !== "tps")
      invalid('Expected kernel to be "multiquadric" or "tps"');
    kernel = rec.kernel;
  }
  for (const flag of [
    "includeGeometry",
    "includeTransient",
    "allScenarios",
    "allowNonDecisionInputs",
  ] as const) {
    if (rec[flag] !== undefined && typeof rec[flag] !== "boolean")
      invalid(`Expected boolean for ${flag}`);
  }

  const l2 = record(rec.l2Adapter);
  keys(l2, [
    "adapterId",
    "adapterVersion",
    "inputMap",
    "outputPort",
    "options",
    "constraints",
    "allowExecution",
    "timeoutMs",
    "transport",
  ]);
  const adapterId = requireNonEmptyString(l2.adapterId, "l2Adapter.adapterId");
  const outputPort = requireNonEmptyString(
    l2.outputPort,
    "l2Adapter.outputPort",
  );
  const adapterVersion =
    l2.adapterVersion !== undefined
      ? requireNonEmptyString(l2.adapterVersion, "l2Adapter.adapterVersion")
      : undefined;
  if (l2.allowExecution !== undefined && typeof l2.allowExecution !== "boolean")
    invalid("Expected boolean for l2Adapter.allowExecution");
  let timeoutMs: number | undefined;
  if (l2.timeoutMs !== undefined) {
    if (
      typeof l2.timeoutMs !== "number" ||
      !Number.isFinite(l2.timeoutMs) ||
      l2.timeoutMs <= 0
    )
      invalid("Expected positive finite number for l2Adapter.timeoutMs");
    timeoutMs = l2.timeoutMs;
  }
  let transport: "auto" | "builtin-ts" | "python" | undefined;
  if (l2.transport !== undefined) {
    if (
      l2.transport !== "auto" &&
      l2.transport !== "builtin-ts" &&
      l2.transport !== "python"
    )
      invalid(
        'Expected l2Adapter.transport to be "auto", "builtin-ts", or "python"',
      );
    transport = l2.transport;
  }
  const options = l2.options !== undefined ? record(l2.options) : undefined;

  const rawInputMap = record(l2.inputMap);
  const inputMap: Record<
    string,
    string | Quantity | number | readonly number[]
  > = {};
  for (const [port, val] of Object.entries(rawInputMap)) {
    if (!port.trim()) invalid("l2Adapter.inputMap keys must be non-empty");
    if (typeof val === "string") {
      if (!val.trim())
        invalid(`l2Adapter.inputMap["${port}"] string must be non-empty`);
      inputMap[port] = val;
    } else if (typeof val === "number") {
      if (!Number.isFinite(val))
        invalid(`l2Adapter.inputMap["${port}"] number must be finite`);
      inputMap[port] = val;
    } else if (Array.isArray(val)) {
      if (
        val.length === 0 ||
        val.some((n) => typeof n !== "number" || !Number.isFinite(n))
      )
        invalid(
          `l2Adapter.inputMap["${port}"] vector must be a non-empty array of finite numbers`,
        );
      inputMap[port] = val as readonly number[];
    } else if (isQuantityValue(val)) {
      keys(val as Record<string, unknown>, ["value", "dimension", "absolute"]);
      if (
        !Number.isFinite(val.value) ||
        val.dimension.some(
          (d) => typeof d !== "number" || !Number.isFinite(d),
        ) ||
        (val.absolute !== undefined && typeof val.absolute !== "boolean")
      )
        invalid(`l2Adapter.inputMap["${port}"] contains invalid Quantity`);
      inputMap[port] = val;
    } else {
      invalid(
        `l2Adapter.inputMap["${port}"] must be a symbol ref, finite number, numeric vector, or Quantity`,
      );
    }
  }

  let constraints: ExternalComputeL2Constraint[] | undefined;
  if (l2.constraints !== undefined) {
    if (!Array.isArray(l2.constraints))
      invalid("Expected l2Adapter.constraints to be an array");
    constraints = l2.constraints.map((item) => {
      const c = record(item);
      keys(c, ["outputPort", "relation", "bound", "l0ConstraintId", "label"]);
      const cPort = requireNonEmptyString(
        c.outputPort,
        "l2Adapter.constraints[].outputPort",
      );
      if (c.relation !== "<=" && c.relation !== ">=")
        invalid('Expected l2Adapter.constraints[].relation to be "<=" or ">="');
      let bound: number | string;
      if (typeof c.bound === "number") {
        if (!Number.isFinite(c.bound))
          invalid("Expected finite number for l2Adapter.constraints[].bound");
        bound = c.bound;
      } else if (typeof c.bound === "string" && c.bound.trim()) {
        bound = c.bound;
      } else {
        invalid(
          "Expected finite number or non-empty symbol ref for l2Adapter.constraints[].bound",
        );
      }
      const l0ConstraintId =
        c.l0ConstraintId !== undefined
          ? requireNonEmptyString(
              c.l0ConstraintId,
              "l2Adapter.constraints[].l0ConstraintId",
            )
          : undefined;
      const label =
        c.label !== undefined
          ? requireNonEmptyString(c.label, "l2Adapter.constraints[].label")
          : undefined;
      return {
        outputPort: cPort,
        relation: c.relation,
        bound,
        ...(l0ConstraintId !== undefined ? { l0ConstraintId } : {}),
        ...(label !== undefined ? { label } : {}),
      };
    });
  }

  return {
    objective,
    designInputs,
    ...(goal !== undefined ? { goal } : {}),
    ...(maxL2Evaluations !== undefined ? { maxL2Evaluations } : {}),
    ...(initialAnchorPoints !== undefined ? { initialAnchorPoints } : {}),
    ...(kernel !== undefined ? { kernel } : {}),
    ...(rec.includeGeometry !== undefined
      ? { includeGeometry: rec.includeGeometry as boolean }
      : {}),
    ...(rec.includeTransient !== undefined
      ? { includeTransient: rec.includeTransient as boolean }
      : {}),
    ...(rec.allScenarios !== undefined
      ? { allScenarios: rec.allScenarios as boolean }
      : {}),
    ...(rec.allowNonDecisionInputs !== undefined
      ? { allowNonDecisionInputs: rec.allowNonDecisionInputs as boolean }
      : {}),
    l2Adapter: {
      adapterId,
      ...(adapterVersion !== undefined ? { adapterVersion } : {}),
      inputMap,
      outputPort,
      ...(options !== undefined ? { options } : {}),
      ...(constraints !== undefined ? { constraints } : {}),
      ...(l2.allowExecution !== undefined
        ? { allowExecution: l2.allowExecution as boolean }
        : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(transport !== undefined ? { transport } : {}),
    },
  };
}

/** Run Trust-Region RBF multi-fidelity optimization (L0 worksheet + L2 external adapter).
 * Strictly requires `request.l2Adapter.allowExecution === true`. */
export async function optimizeMultiFidelityWorkspace(
  workspace: HeadlessWorkspace,
  request: unknown,
) {
  const validated = validateMultiFidelityRequest(request);
  const res = await workspace.optimizeMultiFidelity(validated);
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    documentId: workspace.read().id,
    ...res,
  });
}

export function compareWorkspaces(
  before: HeadlessWorkspace,
  after: HeadlessWorkspace,
) {
  const a = inspectWorkspace(before),
    b = inspectWorkspace(after);
  const left = before.designs(),
    right = after.designs();
  function changes<T extends { id: string }>(
    left: readonly T[],
    right: readonly T[],
  ) {
    const leftMap = new Map(left.map((item) => [item.id, item] as const));
    const rightMap = new Map(right.map((item) => [item.id, item] as const));
    const ids = new Set([...leftMap.keys(), ...rightMap.keys()]);
    const result: { id: string; before: T | null; after: T | null }[] = [];
    for (const id of ids) {
      const prev = leftMap.get(id) ?? null;
      const next = rightMap.get(id) ?? null;
      if (!sameJson(prev, next)) result.push({ id, before: prev, after: next });
    }
    return result;
  }
  // Projection provenance is useful for inspection, but revision-only changes are not consequences.
  const projection = (
    value: AgentSnapshot["models"][number]["outputs"][number]["projection"],
  ) =>
    value.status === "resolved"
      ? {
          status: value.status,
          type: value.projection.type,
          value: value.projection.value,
        }
      : value;
  const semanticModels = (snapshot: AgentSnapshot) =>
    snapshot.models.map((model) => ({
      id: model.id,
      label: model.label,
      ...(model.source && { source: model.source }),
      inputs: model.inputs.map((input) => ({
        ...input,
        projection: projection(input.projection),
      })),
      outputs: model.outputs.map((output) => ({
        id: output.id,
        label: output.label,
        unit: output.unit,
        projection: projection(output.projection),
      })),
      requests: model.requests.map((request) => ({
        id: request.id,
        label: request.label,
        outputs: request.outputs,
        result: {
          status: request.result.status,
          ...("reason" in request.result
            ? { reason: request.result.reason }
            : {}),
          ...(request.result.receipt
            ? {
                outcome: request.result.receipt.outcome,
                physicalValidity: request.result.receipt.physicalValidity,
              }
            : {}),
        },
      })),
    }));
  return freeze({
    protocolVersion: AGENT_PROTOCOL_VERSION,
    beforeDocumentId: a.documentId,
    afterDocumentId: b.documentId,
    sameDocument: a.document === b.document,
    ...(!sameJson(a.worksheet.numberFormat, b.worksheet.numberFormat) && {
      worksheetFormat: {
        before: a.worksheet.numberFormat ?? null,
        after: b.worksheet.numberFormat ?? null,
      },
    }),
    regions: changes(a.worksheet.regions, b.worksheet.regions),
    models: changes(semanticModels(a), semanticModels(b)),
    plots: changes(left.plots, right.plots),
    problems: changes(left.problems, right.problems),
    scenarios: changes(left.scenarios, right.scenarios),
    designViews: changes(left.designViews, right.designViews),
  });
}
