/** Programmatic canvas host. No DOM, browser persistence, or implicit network transport. */
import {
  executeExternalNodes,
  inspectExternalNodes,
  selectExternalNodes,
} from "./regions/externalNodeRun.ts";
import type { ModelHost } from "./regions/declaredModel.ts";
import {
  PYTHON_MODEL_ADAPTER,
  pythonModelNode,
  runPythonModelNode,
  type PythonModelNode,
} from "./regions/pythonModel.ts";
import * as f from "@manifold/foundation";
import {
  RegionSession,
  type ConservationNetworkSpec,
  type QuantitySpecEdit,
  type SizingClosureLoop,
  type SubsystemVariant,
} from "./regions/document.ts";
export {
  QUANTITY_ROLES,
  type QuantityRole,
  type QuantitySpec,
  type QuantitySpecEdit,
  type SizingClosureLoop,
  type SubsystemVariant,
} from "./regions/document.ts";
export {
  analyzeModelConsistency,
  type ModelConsistencyReport,
  type PhysicsDisagreement,
} from "./regions/modelConsistency.ts";
export {
  resolveConservationNetworkRefs,
  type ConservationLimitCheck,
  type ConservationLimitSpec,
  type ConservationPhaseSpec,
  type ConservationTransientSolution,
  type ConservationTransientSpec,
  type NonlinearLawSpec,
} from "./regions/conservationPorts.ts";
export type {
  JointSolveStatus,
  InfeasibilityProof,
  JointSearchSummary,
} from "./regions/jointSolver.ts";
import {
  runUnifiedStudy,
  type UnifiedStudyRequest,
  type UnifiedStudyResult,
} from "./regions/unifiedStudy.ts";
export type {
  UnifiedStudyOperation,
  UnifiedGatesRequest,
  UnifiedLeversRequest,
  UnifiedSolveRequest,
  UnifiedClosureLoopSpec,
  UnifiedClosuresRequest,
  UnifiedParetoInputSpec,
  UnifiedParetoObjectiveSpec,
  UnifiedParetoRequest,
  UnifiedParetoCandidate,
  UnifiedParetoExtreme,
  UnifiedParetoResult,
  UnifiedYieldDistributionSpec,
  UnifiedYieldRequest,
  UnifiedYieldGateStats,
  UnifiedYieldFailureWitness,
  UnifiedYieldResult,
  UnifiedVariantsRequest,
  UnifiedVariantRow,
  UnifiedVariantsResult,
  UnifiedBodeCoeff,
  UnifiedBodeRequest,
  UnifiedBodePoint,
  UnifiedBodeResult,
  UnifiedAcausalPin,
  UnifiedAcausalRequest,
  UnifiedUncertaintyRequest,
  UnifiedStudyRequest,
  UnifiedStudyResult,
} from "./regions/unifiedStudy.ts";
export {
  parseAcausalRelation,
  analyzeAcausalStructure,
  solveAcausalSystem,
  solvePageAcausal,
  type AcausalRelation,
  type AcausalPin,
  type AcausalBlock,
  type AcausalStructure,
  type AcausalSolveOptions,
  type AcausalPageSolveOptions,
  type AcausalSolveResult,
} from "./regions/acausalSolver.ts";
export {
  normalCdf,
  normalInvCdf,
  parseToleranceAnnotation,
  propagateUncertainty,
  solveReliableDesign,
  type InputUncertaintyDistribution,
  type InputUncertaintySpec,
  type VarianceContribution,
  type UncertainQuantitySummary,
  type GateDominantDriver,
  type UncertainGateSummary,
  type UncertaintyPropagationOptions,
  type UncertaintyPropagationResult,
  type ParsedToleranceAnnotation,
  type RbdoRequest,
  type RbdoVarChange,
  type RbdoMonteCarloSummary,
  type RbdoResult,
} from "./regions/uncertaintyEngine.ts";
export {
  PHYSICAL_DOMAINS,
  derivePhysicalBody,
  validateConservationNetwork,
  compileAndSolveConservationNetwork,
  materializeConservationNetwork,
  type PhysicalDomain,
  type ConservationPortSpec,
  type PhysicalBodySpec,
  type EffortSourceComponentSpec,
  type FlowSourceComponentSpec,
  type ResistorComponentSpec,
  type TransformerComponentSpec,
  type GroundComponentSpec,
  type ConservationComponentSpec,
  type ConservationConnection,
  type AutoSpatialCouplingSpec,
  type ConservationNetworkSpec,
  type DerivedPhysicalBody,
  type SolvedJunctionNode,
  type SolvedPort,
  type SolvedComponent,
  type SpatialClearanceResult,
  type SpatialThermalCoupling,
  type ConservationValidationSummary,
  type ConservationNetworkSolution,
  type MaterializedConservationNetwork,
} from "./regions/conservationPorts.ts";
export {
  analyzeBreakthroughRadar,
  synthesizeTopologies,
  type BreakthroughRadarRequest,
  type ConstraintShadowPrice,
  type TechnologyLeverShadowPrice,
  type BreakthroughRadarResult,
  type TopologySlotOption,
  type TopologySlot,
  type TopologyRule,
  type TopologyCrossoverSweep,
  type TopologySynthesisRequest,
  type TopologyCandidate,
  type TopologyRegimeInterval,
  type TopologyCrossoverPoint,
  type TopologyCrossoverResult,
  type TopologySynthesisResult,
} from "./regions/breakthroughRadar.ts";
import {
  ExternalComputeRegistry,
  createLocalBuiltinAdapters,
  createSubprocessPythonExecutor,
} from "./regions/externalCompute.ts";
import {
  runMultiFidelityOptimization,
  type ExternalComputeL2Config,
  type MultiFidelityDesignInput,
  type MultiFidelityGoal,
  type MultiFidelityResult,
  type RbfKernelKind,
} from "./regions/multiFidelity.ts";
import { registerSession } from "./headlessSessions.ts";
import { responseQuantity } from "./regions/responsePlot.ts";
import { worksheetInputUnit } from "./regions/worksheetInputUnit.ts";
import { project } from "./regions/worksheetProjection.ts";
export {
  fitDiscrepancySurrogate,
  runMultiFidelityOptimization,
  type RbfKernelKind,
  type DiscrepancySample,
  type RbfDiscrepancyOptions,
  type RbfDiscrepancyModel,
  type MultiFidelityGoal,
  type MultiFidelityDesignInput,
  type DirectOracleOutput,
  type MultiFidelityBaseOptions,
  type DirectMultiFidelityRequest,
  type ExternalComputeL2Constraint,
  type ExternalComputeL2Config,
  type PageMultiFidelityRequest,
  type MultiFidelityRequest,
  type MultiFidelityIterationRecord,
  type MultiFidelitySurrogateSummary,
  type MultiFidelityResult,
} from "./regions/multiFidelity.ts";

export type WorkspaceMultiFidelityRequest = Readonly<{
  objective: string;
  designInputs: readonly MultiFidelityDesignInput[];
  goal?: MultiFidelityGoal;
  maxL2Evaluations?: number;
  initialAnchorPoints?: number;
  kernel?: RbfKernelKind;
  includeGeometry?: boolean;
  includeTransient?: boolean;
  allScenarios?: boolean;
  allowNonDecisionInputs?: boolean;
  l2Adapter: Omit<ExternalComputeL2Config, "registry"> &
    Readonly<{
      /** Optional pre-configured registry; if omitted, uses local built-in TS + local Python worker. */
      registry?: ExternalComputeRegistry;
      /** Transport override: "auto" (default), "builtin-ts", or "python". */
      transport?: "auto" | "builtin-ts" | "python";
      /** Optional Python executable override (default "python3"). */
      pythonExecutable?: string;
    }>;
}>;
export {
  detectModelDiscrepancy,
  assimilateBenchTelemetry,
  type ParameterPriorSpec,
  type BenchObservation,
  type BenchDatasetBinding,
  type BayesianAssimilationRequest,
  type ParameterPosterior,
  type DiscrepancyFinding,
  type ModelDiscrepancyReport,
  type BayesianAssimilationResult,
  type DiscrepancyInputMeta,
  type DiscrepancyAnalysisInput,
} from "./regions/bayesianAssimilation.ts";
import {
  buildPageFromDsl,
  exportPageToDsl,
  resolveSymbolReference,
  resolveSymbolReferenceStrict,
  type ExportDslOptions,
} from "./regions/systemDsl.ts";
export type {
  DslDiagnostic,
  DslNote,
  DslEquation,
  DslVariantEquation,
  DslVariant,
  DslSubsystem,
  DslCornerOverride,
  DslCorner,
  DslClosure,
  ParsedSystemDsl,
  ExportDslOptions,
  BuildPageFromDslResult,
  ApplyDslPatchResult,
} from "./regions/systemDsl.ts";
import {
  listScopedInstances,
  type InstantiateScopedSubsystemOptions,
  type ScopedInstanceInfo,
  type SubsystemTemplate,
  type SyncScopedInstancesOptions,
} from "./regions/scopedInstances.ts";
export type {
  SubsystemTemplateInput,
  SubsystemTemplateEquation,
  SubsystemTemplateVariant,
  SubsystemTemplate,
  InstantiateScopedSubsystemOptions,
  InstantiateScopedSubsystemResult,
  SyncScopedInstancesOptions,
  SyncScopedInstancesResult,
  ScopedInstanceInfo,
} from "./regions/scopedInstances.ts";
import { archive, decodeWorkspace } from "./regions/artifacts.ts";
import { canvasSchemas } from "./regions/app/canvasDocument.ts";
import { exportJsonCanvas } from "./regions/app/jsonCanvasExport.ts";
import { modelReference } from "./regions/modelCommands.ts";
import type { SearchBranch } from "./regions/searchBranch.ts";
export type { SearchBranch } from "./regions/searchBranch.ts";
import type { LiveView } from "./regions/liveView.ts";
export type { LiveView, LivePanel } from "./regions/liveView.ts";
import type { SystemSpec } from "./regions/systemGraph.ts";
export type { SystemSpec, SystemGraph } from "./regions/systemGraph.ts";
import type { ArchitectureRequest } from "./regions/designArchitecture.ts";
import {
  inspectArchitecture,
  type ArchitectureQuery,
} from "./regions/architectureQuery.ts";
export type {
  ArchitectureRoute,
  ArchitectureRequest,
} from "./regions/designArchitecture.ts";
export type {
  ArchitectureSearch,
  ArchitectureMove,
  ArchitectureSearchOptions,
  ArchitectureSearchResult,
} from "./regions/architectureSearch.ts";
export type {
  CombinationPlan,
  CombinationOptions,
  Combination,
  CombinationResult,
} from "./regions/designCombinations.ts";
export type {
  SynthesisPlan,
  SynthesisOptions,
  SynthesisCandidate,
  SynthesisResult,
} from "./regions/systemSynthesis.ts";
export type {
  ArchitectureQuery,
  SystemUnderstandingRequest,
} from "./regions/architectureQuery.ts";
export type {
  SystemUnderstanding,
  SystemNode,
} from "./regions/systemUnderstanding.ts";
import type { ModelSource } from "./regions/authoredModels.ts";
export type { ModelSource } from "./regions/authoredModels.ts";
import {
  discoverWorksheetComponents,
  type WorksheetComponentRequest,
} from "./regions/worksheetComponents.ts";
export type { WorksheetComponentRequest } from "./regions/worksheetComponents.ts";
export {
  MAX_STRUCTURED_DIM,
  complexQuantity,
  polarQuantity,
  fromRealQuantity,
  cadd,
  csub,
  cmul,
  cdiv,
  cneg,
  cconj,
  cabs,
  carg,
  cpow,
  cparallel,
  impedanceR,
  impedanceL,
  impedanceC,
  bodeResponse,
  vectorQuantity,
  matrixQuantity,
  vadd,
  vsub,
  vscale,
  vdot,
  vcross,
  vnorm,
  vunit,
  madd,
  msub,
  mscale,
  mtranspose,
  mmul,
  mvec,
  mdet,
  minv,
  mlinsolve,
  type ComplexQuantity,
  type VectorQuantity,
  type MatrixQuantity,
  type BodePoint,
} from "./notebook/structuredMath.ts";
export {
  EXTERNAL_COMPUTE_PROTOCOL_VERSION,
  ExternalComputeRegistry,
  createLocalBuiltinAdapters,
  createSubprocessPythonExecutor,
  validateAdapterSpec,
  validateExternalInputs,
  validateExternalOutputs,
  type ExternalPortSpec,
  type ExternalAdapterSpec,
  type ExternalComputeRequest,
  type ExternalComputeReceipt,
} from "./regions/externalCompute.ts";
import type { ModelFamily } from "./regions/modelFamilies.ts";
import {
  createHeadlessEdits,
  designSnapshot,
  inspectDesign,
  modelInfo,
  worksheetSnapshot,
  type DesignQuery,
  type DesignTarget,
  type HeadlessEdits,
  type WorksheetPosition,
} from "./headlessAuthoring.ts";
import type { DiscoverySettings } from "./regions/savedDiscovery.ts";
export type {
  SavedDiscovery,
  DiscoveryView,
  DiscoverySettings,
} from "./regions/savedDiscovery.ts";
import type { EngineeringProblemSettings } from "./regions/engineeringProblems.ts";
export type {
  EngineeringProblemSettings,
  EngineeringProblem,
} from "./regions/engineeringProblems.ts";
import type { DesignSpace } from "./regions/designSpaceInputs.ts";
export type { DesignStress } from "./regions/designStress.ts";
export type { LiveSourceOptions } from "./regions/liveDesignSource.ts";
export type { LiveDiscovery } from "./regions/liveDiscovery.ts";
export type { LiveRequest } from "./regions/liveDesign.ts";
export type { AdaptiveQuery } from "./regions/adaptiveQuery.ts";
export type { AdaptivePreview } from "./regions/adaptiveDesign.ts";
export { expandLever, type LeverOptions } from "./regions/designLevers.ts";
export {
  applyDesignChange,
  type DesignChange,
  type ImprovementOptions,
  type ImprovementRow,
} from "./regions/designImprovements.ts";
export type { DesignPreview } from "./regions/designSpaceStudy.ts";
export type { DesignSpace } from "./regions/designSpaceInputs.ts";
export type {
  DesignQuery,
  DesignTarget,
  HeadlessEdits,
  WorksheetPosition,
  WorksheetSnapshot,
} from "./headlessAuthoring.ts";
import type { ArtifactExecutor } from "./regions/artifactComputations.ts";
import { MODEL_OUTPUT_REQUEST } from "./regions/modelResults.ts";
import { HeadlessError, headlessOperation } from "./headlessErrors.ts";
export { HeadlessError, type HeadlessErrorCode } from "./headlessErrors.ts";

export type {
  Command,
  Document,
  Json,
  Reference,
  Scope,
} from "@manifold/foundation";
export type { ModelFamily } from "./regions/modelFamilies.ts";
export type HeadlessOptions = Readonly<{
  /** Explicit opt-in for sampling. Omission disables the browser's HTTP transport. */
  artifactExecutor?: ArtifactExecutor;
}>;

function describeModel(session: RegionSession, item: string) {
  const document = session.document;
  const info = modelInfo(session, item);
  const project = (reference: f.Reference) =>
    f.project(
      document,
      reference,
      canvasSchemas,
      session.foundation.resources(),
    );
  const outputs = Object.entries(info.definition.outputs).map(
    ([id, output]) => {
      const reference = modelReference(document, item, f.modelPort(id));
      const projection = project(reference);
      let unit: string | null = null;
      if (
        projection.status === "resolved" &&
        projection.projection.type === "scalar"
      ) {
        f.scalar(projection.projection.value);
        unit = projection.projection.value.unit;
      }
      return { id, label: output.label, reference, unit, projection };
    },
  );
  const requests = [...document.items.entries()].flatMap(([, candidate]) => {
    const revision = f.current(document, candidate.id);
    if (
      !revision ||
      !["request@1", MODEL_OUTPUT_REQUEST].includes(revision.schema)
    )
      return [];
    const references = canvasSchemas
      .get(revision.schema)!
      .references(revision.body)
      .filter(
        (ref) =>
          ref.document === document.document &&
          ref.item === item &&
          ref.selection.kind === "follow",
      );
    if (!references.length) return [];
    const reference = modelReference(document, candidate.id);
    return [
      {
        id: candidate.id,
        label: candidate.label,
        reference,
        outputs: outputs
          .filter((output) =>
            references.some(
              (ref) =>
                f.canonical(ref.selector) ===
                f.canonical(output.reference.selector),
            ),
          )
          .map((output) => output.id),
        result: session.foundation.result(reference),
      },
    ];
  });
  return f.freeze({
    id: item,
    label: document.items.get(item)!.label,
    documentId: document.id,
    document: document.document,
    revisionId: info.revision.id,
    definitionRevisionId: info.definitionRevision.id,
    ...(info.source && { source: info.source }),
    inputs: Object.entries(info.definition.inputs).map(([id, input]) => {
      const node = info.definition.nodes[input.node];
      f.assert(
        node.kind === "input",
        "Model public input is not an input node",
      );
      return {
        id,
        label: input.label,
        unit: node.unit,
        defaultValue: node.default ?? null,
        binding: info.body.inputs[id] ?? null,
        numericEdit: { minimum: -1e12, maximum: 1e12, finite: true },
        projection: project(
          modelReference(document, item, f.modelNode([], input.node)),
        ),
      };
    }),
    outputs,
    requests,
  });
}

export type ModelDescription = ReturnType<typeof describeModel>;

/** Internal live-session adapter. Closing it never closes the canvas owner. */
export function bindLiveWorkspace(session: RegionSession) {
  return host(session, false);
}

export type HeadlessTransactionEdits = Readonly<
  HeadlessEdits & {
    resolveSymbol(ref: string): string | null;
    resolveSymbolStrict(ref: string): string;
  }
>;

/** Built-in adapters, plus the local Python worker when one is needed. Callers
 * must have explicit execution approval. */
async function localAdapterRegistry(options: {
  adapters: readonly { id: string; version: string }[];
  transport?: "auto" | "builtin-ts" | "python";
  pythonExecutable?: string;
  timeoutMs?: number;
}): Promise<ExternalComputeRegistry> {
  const registry = new ExternalComputeRegistry();
  for (const reg of createLocalBuiltinAdapters()) registry.register(reg);
  const transport = options.transport ?? "auto";
  const missing = options.adapters.some(
    (a) => registry.getSpec(a.id, a.version) === undefined,
  );
  if (transport !== "python" && !(transport === "auto" && missing))
    return registry;
  const urlModName = "node:url";
  const urlMod = (await import(/* @vite-ignore */ urlModName)) as {
    fileURLToPath?: (u: URL) => string;
  };
  if (typeof urlMod.fileURLToPath !== "function") {
    throw new HeadlessError(
      "UNSUPPORTED_CONTENT",
      "Local Python worker transport requires a Node.js host.",
    );
  }
  const bridge = createSubprocessPythonExecutor({
    workerScriptPath: urlMod.fileURLToPath(
      new URL("../external_compute.py", import.meta.url),
    ),
    pythonExecutable: options.pythonExecutable,
    defaultTimeoutMs: options.timeoutMs,
  });
  for (const reg of await bridge.createAdapterRegistrations({
    allowExecution: true,
  })) {
    const exists =
      registry.getSpec(reg.spec.id, reg.spec.version) !== undefined;
    if (transport === "python" && exists)
      registry.unregister(reg.spec.id, reg.spec.version);
    if (transport === "python" || !exists) registry.register(reg);
  }
  return registry;
}

export type ExternalNodeRunOptions = Readonly<{
  /** Live view region IDs or panel IDs, run even when current. By default, every
   * node without a current result runs. */
  nodes?: readonly string[];
  allowExecution: true;
  transport?: "auto" | "builtin-ts" | "python";
  pythonExecutable?: string;
  timeoutMs?: number;
  /** Finds the code for Python model blocks. The caller owns that process. */
  pythonModel?: (node: PythonModelNode) => Promise<{
    sha256: string;
    evaluate: ModelHost;
  }>;
}>;

function host(session: RegionSession, ownsSession = true) {
  let closed = false;
  let currentTransaction: { failure?: unknown } | undefined;
  function check() {
    if (closed)
      throw new HeadlessError(
        "WORKSPACE_CLOSED",
        "Headless workspace is closed",
      );
    if (currentTransaction) {
      const error = new HeadlessError(
        "OPERATION_REJECTED",
        "Use only the scoped editor inside a transaction",
        { operation: "transaction" },
      );
      currentTransaction.failure = error;
      throw error;
    }
  }
  function guard(expectedDocumentId: string) {
    check();
    if (
      typeof expectedDocumentId !== "string" ||
      expectedDocumentId !== session.document.id
    )
      throw new HeadlessError(
        "STALE_DOCUMENT",
        "Workspace changed; inspect it again before editing",
        {
          expectedDocumentId: expectedDocumentId ?? null,
          currentDocumentId: session.document.id,
        },
      );
  }
  function transaction<T>(
    expectedDocumentId: string,
    operation: (edits: HeadlessTransactionEdits) => T,
  ): T {
    guard(expectedDocumentId);
    const state: { failure?: unknown } = {};
    currentTransaction = state;
    try {
      return headlessOperation("transaction", () =>
        session.atomic((staged) => {
          let active = true;
          const txGuard = () => {
            if (!active)
              throw new HeadlessError(
                "OPERATION_REJECTED",
                "Transaction editor is closed",
                { operation: "transaction" },
              );
            if (state.failure) throw state.failure;
          };
          const onFailure = (error: unknown) => {
            state.failure = error;
          };
          const baseEdits = createHeadlessEdits(staged, txGuard, onFailure);
          const edits: HeadlessTransactionEdits = Object.freeze({
            ...baseEdits,
            resolveSymbol(ref: string): string | null {
              try {
                txGuard();
                return headlessOperation("resolveSymbol", () =>
                  resolveSymbolReference(staged.state, ref),
                );
              } catch (error) {
                onFailure(error);
                throw error;
              }
            },
            resolveSymbolStrict(ref: string): string {
              try {
                txGuard();
                return headlessOperation(
                  "resolveSymbol",
                  () => resolveSymbolReferenceStrict(staged.state, ref),
                  "INVALID_INPUT",
                );
              } catch (error) {
                onFailure(error);
                throw error;
              }
            },
          });
          registerSession(edits, staged);
          try {
            const value = operation(edits);
            if (
              value &&
              typeof (value as { then?: unknown }).then === "function"
            ) {
              // Observe rejection from an async callback; its leaked editor is closed below.
              void Promise.resolve(value).catch(() => {});
              throw new HeadlessError(
                "INVALID_INPUT",
                "Transaction callbacks must be synchronous",
                { operation: "transaction" },
              );
            }
            if (state.failure) throw state.failure;
            return value;
          } finally {
            active = false;
          }
        }),
      );
    } finally {
      currentTransaction = undefined;
    }
  }
  const edits = createHeadlessEdits(session, check);
  const workspace = Object.freeze({
    /** Immutable accepted document, including qualified references and retained revisions. */
    read() {
      check();
      return session.document;
    },
    /** Current heads only; retained historical revisions remain available through read(). */
    items() {
      check();
      return Object.freeze(
        [...session.document.items.entries()].map(([, item]) =>
          Object.freeze({
            ...item,
            revision: f.current(session.document, item.id),
          }),
        ),
      );
    },
    inspectModel(item: string) {
      check();
      return modelInfo(session, item);
    },
    /** Discover models without knowledge of internal schemas or request-ID conventions. */
    models() {
      check();
      return headlessOperation("models", () =>
        Object.freeze(
          [...session.document.items.entries()]
            .filter(
              ([, item]) =>
                f.current(session.document, item.id)?.schema ===
                "scalar-model-instance@1",
            )
            .map(([, item]) => describeModel(session, item.id)),
        ),
      );
    },
    describeModel(item: string) {
      check();
      return headlessOperation("describeModel", () =>
        describeModel(session, item),
      );
    },
    reference(item: string, selector: f.Json = f.wholeSelector) {
      check();
      return modelReference(session.document, item, selector);
    },
    project(target: f.Reference, context?: f.Context) {
      check();
      return headlessOperation("project", () =>
        f.project(
          session.document,
          target,
          canvasSchemas,
          session.foundation.resources(),
          context,
        ),
      );
    },
    /** Read checked retained evidence; this never starts an execution. */
    result(target: f.Reference, scope: f.Scope = "baseline") {
      check();
      return headlessOperation("result", () =>
        session.foundation.result(target, scope),
      );
    },
    /** One validated atomic publication. The document ID guards an operation reviewed by the caller. */
    apply(commands: readonly f.Command[], expectedDocumentId: string) {
      guard(expectedDocumentId);
      return headlessOperation("apply", () => session.applyCommands(commands));
    },
    worksheet() {
      check();
      return headlessOperation("worksheet", () => worksheetSnapshot(session));
    },
    architecture(query: ArchitectureQuery) {
      check();
      return headlessOperation("architecture", () =>
        f.freeze({
          documentId: session.document.id,
          ...inspectArchitecture(session.state, query),
        }),
      );
    },
    setSystemGraph(
      problem: string,
      spec: SystemSpec,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.setSystemGraph(problem, spec),
      );
    },
    saveArchitecture(request: ArchitectureRequest, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.saveArchitecture(request),
      );
    },
    selectScenario(scenario: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.selectScenario(scenario),
      );
    },
    worksheetComponents() {
      check();
      return headlessOperation("worksheetComponents", () =>
        f.freeze({
          documentId: session.document.id,
          ...discoverWorksheetComponents(session),
          placed: (session.state.models ?? []).flatMap(
            ({ id, name, inputs, outputs, componentOrigin }) =>
              componentOrigin
                ? [{ id, name, inputs, outputs, componentOrigin }]
                : [],
          ),
        }),
      );
    },
    createReusableModel(
      name: string,
      source: ModelSource,
      at: WorksheetPosition,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.createReusableModel(name, source, at),
      );
    },
    insertWorksheetComponent(
      request: WorksheetComponentRequest,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.insertWorksheetComponent(request),
      );
    },
    designs() {
      check();
      return headlessOperation("designs", () => designSnapshot(session));
    },
    designSpace(
      target?: DesignTarget,
      offset?: number,
      limit?: number,
      preview?: DesignQuery,
    ) {
      check();
      return headlessOperation("designSpace", () =>
        inspectDesign(session, target, offset, limit, preview),
      );
    },
    transaction,
    createEquation(
      text: string,
      expectedDocumentId: string,
      at?: WorksheetPosition,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.createEquation(text, at),
      );
    },
    updateEquation(item: string, text: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.updateEquation(item, text),
      );
    },
    setQuantitySpec(
      item: string,
      spec: QuantitySpecEdit | null,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.setQuantitySpec(item, spec),
      );
    },
    enableScientificMath(item: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.enableScientificMath(item),
      );
    },
    enableScientificMathV3(item: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.enableScientificMathV3(item),
      );
    },
    createNote(
      text: string,
      expectedDocumentId: string,
      at?: WorksheetPosition,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.createNote(text, at),
      );
    },
    updateNote(item: string, text: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.updateNote(item, text),
      );
    },
    createPlot(
      output: string,
      input: string,
      expectedDocumentId: string,
      extraOutputs?: readonly string[],
      at?: WorksheetPosition,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.createPlot(output, input, extraOutputs, at),
      );
    },
    branchSearch(request: SearchBranch, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.branchSearch(request),
      );
    },
    createLiveView(
      view: LiveView,
      expectedDocumentId: string,
      at?: WorksheetPosition,
      scope?: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.createLiveView(view, at, scope),
      );
    },
    setLiveView(
      id: string,
      view: LiveView,
      expectedDocumentId: string,
      preserveSelection?: boolean,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.setLiveView(id, view, preserveSelection),
      );
    },
    saveEngineeringProblem(
      settings: EngineeringProblemSettings,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.saveEngineeringProblem(settings),
      );
    },
    saveDiscovery(settings: DiscoverySettings, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.saveDiscovery(settings),
      );
    },
    removeDiscovery(problem: string, id: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.removeDiscovery(problem, id),
      );
    },
    removeEngineeringProblem(id: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.removeEngineeringProblem(id),
      );
    },
    keepProblemDesign(
      problem: string,
      inputs: Record<string, number>,
      name: string,
      expectedDocumentId: string,
      stress?: boolean,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.keepProblemDesign(problem, inputs, name, stress),
      );
    },
    keepProblemPoint(
      problem: string,
      index: number,
      name: string,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.keepProblemPoint(problem, index, name),
      );
    },
    setDesignSpace(
      plot: string,
      space: DesignSpace | null,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.setDesignSpace(plot, space),
      );
    },
    pinDesignSpace(
      plot: string,
      expectedDocumentId: string,
      readings?: readonly string[],
      at?: WorksheetPosition,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.pinDesignSpace(plot, readings, at),
      );
    },
    keepDesignPoint(
      plot: string,
      index: number,
      name: string,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.keepDesignPoint(plot, index, name),
      );
    },
    createModel(family: ModelFamily, expectedDocumentId: string) {
      guard(expectedDocumentId);
      return edits.createModel(family);
    },
    setModelInput(
      item: string,
      port: string,
      value: number,
      expectedDocumentId: string,
    ) {
      guard(expectedDocumentId);
      edits.setModelInput(item, port, value);
    },
    createWorksheetModel(
      spec: {
        name: string;
        members: string[];
        inputs: string[];
        outputs: string[];
        folded?: boolean;
        at?: WorksheetPosition;
      },
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.createWorksheetModel(spec),
      );
    },
    setModelVariants(
      modelId: string,
      variants: SubsystemVariant[],
      expectedDocumentId: string,
      activeVariant?: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.setModelVariants(modelId, variants, activeVariant),
      );
    },
    switchModelVariant(
      modelId: string,
      variantId: string,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.switchModelVariant(modelId, variantId),
      );
    },
    setSizingClosure(
      loop: Omit<SizingClosureLoop, "id"> & { id?: string },
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.setSizingClosure(loop),
      );
    },
    removeSizingClosure(id: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.removeSizingClosure(id),
      );
    },
    setConservationNetwork(
      spec: ConservationNetworkSpec,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.setConservationNetwork(spec),
      );
    },
    removeConservationNetwork(id: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.removeConservationNetwork(id),
      );
    },
    instantiateScopedSubsystem(
      template: SubsystemTemplate,
      options: InstantiateScopedSubsystemOptions,
      expectedDocumentId: string,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.instantiateScopedSubsystem(template, options),
      );
    },
    syncScopedInstances(
      template: SubsystemTemplate,
      expectedDocumentId: string,
      options?: SyncScopedInstancesOptions,
    ) {
      return transaction(expectedDocumentId, (edits) =>
        edits.syncScopedInstances(template, options),
      );
    },
    applyDslPatch(source: string, expectedDocumentId: string) {
      return transaction(expectedDocumentId, (edits) =>
        edits.applyDslPatch(source),
      );
    },
    /** Run composable multi-domain studies (gates, levers, solve, closures, pareto, yield, bom, variants, bode, acausal, uncertainty, rbdo, radar, topologies, assimilate, conservation). */
    study(request?: UnifiedStudyRequest): UnifiedStudyResult {
      check();
      return headlessOperation(
        "study",
        () => f.freeze(runUnifiedStudy(session.state, request)),
        "INVALID_INPUT",
      );
    },
    /** Run Trust-Region Surrogate-Corrected Multi-Fidelity Optimization (L0 analytical + L2 external adapter).
     * Strictly requires `l2Adapter.allowExecution === true`. */
    async optimizeMultiFidelity(
      request: WorkspaceMultiFidelityRequest,
    ): Promise<
      MultiFidelityResult & {
        recommendedEdits: readonly {
          region: string;
          symbol: string;
          text: string;
        }[];
      }
    > {
      check();
      if (!request || typeof request !== "object" || !request.l2Adapter) {
        throw new HeadlessError(
          "INVALID_INPUT",
          "Multi-fidelity request must include objective, designInputs, and l2Adapter.",
        );
      }
      if (request.l2Adapter.allowExecution !== true) {
        throw new HeadlessError(
          "OPERATION_REJECTED",
          `Explicit execution approval required (allowExecution: true) to invoke external L2 adapter "${request.l2Adapter.adapterId}".`,
        );
      }
      const registry =
        request.l2Adapter.registry ??
        (await localAdapterRegistry({
          adapters: [
            {
              id: request.l2Adapter.adapterId,
              version: request.l2Adapter.adapterVersion ?? "1.0.0",
            },
          ],
          transport: request.l2Adapter.transport,
          pythonExecutable: request.l2Adapter.pythonExecutable,
          timeoutMs: request.l2Adapter.timeoutMs,
        }));
      const {
        registry: _ignoredReg,
        transport: _ignoredTr,
        pythonExecutable: _ignoredPy,
        ...l2Rest
      } = request.l2Adapter;
      let mfResult: MultiFidelityResult;
      try {
        mfResult = await runMultiFidelityOptimization({
          page: session.state,
          objective: request.objective,
          designInputs: request.designInputs,
          ...(request.goal ? { goal: request.goal } : {}),
          ...(request.maxL2Evaluations !== undefined
            ? { maxL2Evaluations: request.maxL2Evaluations }
            : {}),
          ...(request.initialAnchorPoints !== undefined
            ? { initialAnchorPoints: request.initialAnchorPoints }
            : {}),
          ...(request.kernel ? { kernel: request.kernel } : {}),
          ...(request.includeGeometry !== undefined
            ? { includeGeometry: request.includeGeometry }
            : {}),
          ...(request.includeTransient !== undefined
            ? { includeTransient: request.includeTransient }
            : {}),
          ...(request.allScenarios !== undefined
            ? { allScenarios: request.allScenarios }
            : {}),
          ...(request.allowNonDecisionInputs !== undefined
            ? { allowNonDecisionInputs: request.allowNonDecisionInputs }
            : {}),
          l2Adapter: {
            ...l2Rest,
            registry,
            allowExecution: true,
          },
        });
      } catch (err) {
        throw new HeadlessError(
          "INVALID_INPUT",
          err instanceof Error ? err.message : String(err),
        );
      }

      // Compute exact unit-preserving recommended worksheet edits for bestInputs
      const proj = project(session.state);
      const recommendedEdits: {
        region: string;
        symbol: string;
        text: string;
      }[] = [];
      for (const [ref, baseVal] of Object.entries(mfResult.bestInputs)) {
        const rid = resolveSymbolReference(session.state, ref);
        if (!rid) continue;
        const st = proj.statements.get(rid);
        const q = responseQuantity(proj, rid);
        if (!st || !q || !Number.isFinite(baseVal)) continue;
        const u = worksheetInputUnit(st, q);
        const disp = u.fromBase(baseVal);
        const numStr = Number(disp.toPrecision(7)).toString();
        const suffix = u.suffix && u.suffix !== "1" ? ` ${u.suffix}` : "";
        recommendedEdits.push({
          region: rid,
          symbol: st.name,
          text: `${st.name} = ${numStr}${suffix}`,
        });
      }

      return f.freeze({
        ...mfResult,
        recommendedEdits,
      });
    },
    /** Saved external compute nodes and whether their results are current. Never executes. */
    externalNodes() {
      check();
      return headlessOperation("externalNodes", () =>
        f.freeze(inspectExternalNodes(session.state)),
      );
    },
    /** Run external compute nodes in dependency order and store their receipts in
     * one edit. Strictly requires `allowExecution: true`. */
    async runExternalNodes(options: ExternalNodeRunOptions) {
      check();
      if (options?.allowExecution !== true)
        throw new HeadlessError(
          "OPERATION_REJECTED",
          "Explicit execution approval required (allowExecution: true) to run external compute nodes.",
        );
      const page = session.state;
      const chosen = headlessOperation(
        "runExternalNodes",
        () => selectExternalNodes(page, options.nodes),
        "INVALID_INPUT",
      );
      const documentId = session.document.id;
      const findModel = (spec: Parameters<typeof pythonModelNode>[0]) => {
        const node = pythonModelNode(spec);
        if (!node) return undefined;
        if (!options.pythonModel)
          throw new HeadlessError(
            "OPERATION_REJECTED",
            `"${node.model}" is a Python model. Name the folder that holds it (CLI: --models FOLDER).`,
          );
        return options.pythonModel(node);
      };
      const registry = await localAdapterRegistry({
        adapters: chosen
          .filter((n) => n.adapterId !== PYTHON_MODEL_ADAPTER)
          .map((n) => ({
            id: n.adapterId,
            version: n.adapterVersion,
          })),
        transport: options.transport,
        pythonExecutable: options.pythonExecutable,
        timeoutMs: options.timeoutMs,
      });
      const run = await executeExternalNodes(
        page,
        chosen,
        async (request, outputs) => {
          const model = await findModel(request);
          return model
            ? runPythonModelNode(request, model.sha256, model.evaluate, outputs)
            : registry.execute(request, {
                allowExecution: true,
                ...(options.timeoutMs !== undefined
                  ? { timeoutMs: options.timeoutMs }
                  : {}),
              });
        },
        {
          skipCurrent: options.nodes === undefined,
          digestOf: async (id, version, nodeOptions) =>
            (await findModel({ adapterId: id, options: nodeOptions }))
              ?.sha256 ?? registry.digestOf(id, version),
        },
      );
      guard(documentId);
      headlessOperation("runExternalNodes", () =>
        session.atomic((staged) => {
          for (const [region, view] of run.views)
            staged.setLiveView(region, view);
        }),
      );
      return f.freeze({ documentId: session.document.id, runs: run.runs });
    },
    /** Export the current worksheet state to deterministic Declarative System DSL. */
    exportDsl(options?: ExportDslOptions): string {
      check();
      return headlessOperation("exportDsl", () =>
        exportPageToDsl(session.state, options),
      );
    },
    /** Resolve `@symbol`, `subsystem.symbol`, or raw region IDs to an exact region ID (or null if missing/ambiguous). */
    resolveSymbol(ref: string): string | null {
      check();
      return headlessOperation("resolveSymbol", () =>
        resolveSymbolReference(session.state, ref),
      );
    },
    /** Inspect definition-linked scoped subsystem instances and optional revision/drift status. */
    scopedInstances(
      definitionOrTemplate?: string | SubsystemTemplate,
    ): readonly ScopedInstanceInfo[] {
      check();
      return headlessOperation("scopedInstances", () =>
        f.freeze(listScopedInstances(session.state, definitionOrTemplate)),
      );
    },
    /** Explicit execution; returns the owner's cancellable job and completion promise. */
    compute(target: f.Reference, scope: f.Scope = "baseline") {
      check();
      return headlessOperation("compute", () => session.compute(target, scope));
    },
    undo(expectedDocumentId: string) {
      guard(expectedDocumentId);
      headlessOperation("undo", () => session.undo());
    },
    redo(expectedDocumentId: string) {
      guard(expectedDocumentId);
      headlessOperation("redo", () => session.redo());
    },
    /** Native canvas archive. No filesystem or browser-storage side effects. */
    export() {
      check();
      return headlessOperation("export", () =>
        archive(session.native(session.capture())),
      );
    },
    /** JSON Canvas 1.0 map of authored worksheet text. Not a native backup. */
    exportJsonCanvas() {
      check();
      return headlessOperation("exportJsonCanvas", () =>
        exportJsonCanvas(session.document),
      );
    },
    /** Cancels owned work. Idempotent; all other operations reject after closing. */
    dispose() {
      if (closed) return;
      check();
      closed = true;
      if (ownsSession) headlessOperation("dispose", () => session.dispose());
    },
  });
  return registerSession(workspace, session);
}

export type HeadlessWorkspace = ReturnType<typeof host>;

export function createHeadlessWorkspace(
  options: HeadlessOptions = {},
): HeadlessWorkspace {
  return headlessOperation("create", () =>
    host(
      new RegionSession(undefined, () => [], undefined, [], false, undefined, {
        artifactExecutor: options.artifactExecutor ?? null,
      }),
    ),
  );
}

/** Compile Declarative System DSL source into a live, evaluated HeadlessWorkspace. */
export function createWorkspaceFromDsl(
  source: string,
  options: HeadlessOptions = {},
): HeadlessWorkspace {
  return headlessOperation(
    "createFromDsl",
    () => {
      if (typeof source !== "string" || !source.trim()) {
        throw new HeadlessError(
          "INVALID_INPUT",
          "Provide non-empty System DSL source",
          { operation: "createFromDsl" },
        );
      }
      const { session: built } = buildPageFromDsl(source);
      try {
        return host(
          new RegionSession(
            built.state,
            () => [],
            built.document,
            [],
            false,
            undefined,
            { artifactExecutor: options.artifactExecutor ?? null },
          ),
        );
      } finally {
        built.dispose();
      }
    },
    "INVALID_INPUT",
  );
}

/** Same verification, migration and capacity policy as canvas Open; never executes on Open. */
export async function openHeadlessWorkspace(
  text: string,
  options: HeadlessOptions = {},
): Promise<HeadlessWorkspace> {
  let data: Awaited<ReturnType<typeof decodeWorkspace>>;
  try {
    data = await decodeWorkspace(text);
  } catch (cause) {
    throw new HeadlessError(
      "INVALID_WORKSPACE",
      cause instanceof Error ? cause.message : String(cause),
      { operation: "open" },
      { cause },
    );
  }
  if (data.sceneError)
    throw new HeadlessError("INVALID_WORKSPACE", data.sceneError, {
      operation: "open",
    });
  return headlessOperation(
    "open",
    () =>
      host(
        new RegionSession(
          data.page,
          () => [],
          data.document,
          data.artifacts,
          false,
          data.recovery,
          { artifactExecutor: options.artifactExecutor ?? null },
        ),
      ),
    "INVALID_WORKSPACE",
  );
}
